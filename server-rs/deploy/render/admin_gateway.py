#!/usr/bin/env python3
"""The frontend's gateway (serve.py --gateway-only) with the admin console's additions.

serve.py is taken unchanged from the frontend branch at a pinned commit (see Dockerfile); this file
changes the app serve.py builds, then runs serve.py's own main():

- /admin/api/ is forwarded to the console's API (unlight-adminweb) on a loopback port. With
  ACCESS_TEAM_DOMAIN and ACCESS_AUD set, a call must carry a valid Cloudflare Access token for the
  console's Access application (Cf-Access-Jwt-Assertion, forwarded by the console's Pages function); the
  verified e-mail and the container's own ADMIN_TOKEN (start.sh makes one at start) are added here, so
  no secret is shared with Cloudflare. Without those settings the caller's own token is passed on.
- GET /admin/public/news.xml is forwarded too: the published news file, read by the game site.
- The WebSocket relay (/socket/{port}) is the same as serve.py's, plus the console's blocking list
  (decided 2026-12-12: players are blocked here, the game's logic is not changed). Every 30 seconds the
  list is read from the API: a blocked IP gets no socket; a socket whose first command is a `negotiation`
  (every service but Auth: `uid`, the player id, unencrypted) or whose Auth `auth_start` (the account
  name, sent before any session key) names a blocked player is closed before the command reaches the
  game; sockets of players blocked later are closed at the next read of the list. The player id and IP
  of each negotiation are reported back, because behind this relay the game sees every player at
  127.0.0.1.

    python3 admin_gateway.py <serve.py arguments> [--admin-api http://127.0.0.1:12300]
"""

import asyncio
import os
import struct
import sys
import time
from contextlib import suppress

from aiohttp import ClientError, ClientSession, ClientTimeout, WSCloseCode, WSMsgType, web

import serve

ADMIN_API = "http://127.0.0.1:12300"
FORWARD_REQUEST = ("Accept", "Content-Type", "X-Admin-Token", "X-Admin-Email")
ACCESS_TEAM = os.environ.get("ACCESS_TEAM_DOMAIN", "").strip().removeprefix("https://").rstrip("/")
ACCESS_AUD = os.environ.get("ACCESS_AUD", "").strip()
_jwks = None
FORWARD_RESPONSE = ("Content-Type", "Content-Disposition")
MAX_BODY = 48 * 1024 * 1024  # a master data CSV (M11) is up to 16 MB, more as JSON
AUTH_PORT = 12001
CMD_AUTH_START = 1
CMD_AUTH_WEB_RESUME = 11
CMD_NEGOTIATION = 0
REFRESH_SECONDS = 30
INSPECT_MAX = 64 * 1024


def access_email(token):
    """The e-mail of a valid Access token for the console's application, else None."""
    global _jwks
    import jwt  # PyJWT, only needed with Access settings
    if _jwks is None:
        _jwks = jwt.PyJWKClient(f"https://{ACCESS_TEAM}/cdn-cgi/access/certs", cache_keys=True, lifespan=600)
    try:
        key = _jwks.get_signing_key_from_jwt(token)
        claims = jwt.decode(token, key.key, algorithms=["RS256"], audience=ACCESS_AUD, issuer=f"https://{ACCESS_TEAM}",
                            leeway=60, options={"require": ["exp", "iat", "aud", "iss"]})
    except jwt.PyJWTError:
        return None
    email = claims.get("email")
    return email if isinstance(email, str) and email else None


def admin_proxy(base, token):
    async def proxy(request):
        if request.method not in ("GET", "POST"):
            raise web.HTTPMethodNotAllowed(request.method, ["GET", "POST"])
        if ACCESS_TEAM and ACCESS_AUD:
            jwt_text = request.headers.get("Cf-Access-Jwt-Assertion", "")
            loop = asyncio.get_running_loop()
            email = await loop.run_in_executor(None, access_email, jwt_text) if jwt_text else None
            if not email:
                return web.json_response({"error": "請先通過 Cloudflare Access 登入"}, status=401, headers={"Cache-Control": "no-store"})
            headers = {k: request.headers[k] for k in ("Accept", "Content-Type") if k in request.headers}
            headers.update({"X-Admin-Token": token, "X-Admin-Email": email})
        else:
            headers = {k: request.headers[k] for k in FORWARD_REQUEST if k in request.headers}
        body = await request.read() if request.method == "POST" else None
        if body and len(body) > MAX_BODY:
            raise web.HTTPRequestEntityTooLarge(MAX_BODY, len(body))
        url = base + request.rel_url.path_qs
        try:
            async with ClientSession(timeout=ClientTimeout(total=120)) as session:
                async with session.request(request.method, url, headers=headers, data=body) as r:
                    data = await r.read()
                    out = {k: r.headers[k] for k in FORWARD_RESPONSE if k in r.headers}
                    out["Cache-Control"] = "no-store"
                    return web.Response(status=r.status, body=data, headers=out)
        except OSError:
            return web.json_response({"error": "管理 API 未啟動"}, status=503, headers={"Cache-Control": "no-store"})
    return proxy


def news_proxy(base):
    async def news(request):
        try:
            async with ClientSession(timeout=ClientTimeout(total=10)) as session:
                async with session.get(base + "/admin/public/news.xml") as r:
                    data = await r.read()
                    headers = {"Cache-Control": r.headers.get("Cache-Control", "no-store")}
                    if "Content-Type" in r.headers:
                        headers["Content-Type"] = r.headers["Content-Type"]
                    return web.Response(status=r.status, body=data, headers=headers)
        except OSError:
            return web.Response(status=503, headers={"Cache-Control": "no-store"})
    return news


def client_ip(request):
    """The browser's address: Cloudflare's header in front of Render, else the first X-Forwarded-For."""
    for header in ("CF-Connecting-IP", "True-Client-IP"):
        value = request.headers.get(header, "").strip()
        if value:
            return value
    forwarded = request.headers.get("X-Forwarded-For", "")
    if forwarded.strip():
        return forwarded.split(",")[0].strip()
    return request.remote or ""


class Frames:
    """Parse a length-prefixed command stream without forwarding partial frames."""

    def __init__(self, prefix=2):
        self.buf = b""
        self.prefix = prefix

    def feed(self, data):
        """Complete frames as (cmd, body, raw bytes); a partial frame stays in buf."""
        self.buf += data
        out = []
        while len(self.buf) >= self.prefix:
            length = int.from_bytes(self.buf[:self.prefix], "big")
            end = self.prefix + length
            if len(self.buf) < end + 1:
                break
            raw, self.buf = self.buf[:end + 1], self.buf[end + 1:]
            payload = raw[self.prefix:end]
            cmd = struct.unpack(">H", payload[:2])[0] if len(payload) >= 2 else None
            out.append((cmd, payload[2:], raw))
        return out

    def overflow(self):
        return len(self.buf) > INSPECT_MAX


def auth_start_name(body):
    """The `name` field of auth_start: u16 length, bytes."""
    if len(body) < 2:
        return None
    n = struct.unpack(">H", body[:2])[0]
    return body[2:2 + n] if len(body) >= 2 + n else None


class Conn:
    def __init__(self, ip, socket):
        self.ip, self.socket, self.uid = ip, socket, None

    async def kick(self):
        with suppress(Exception):
            await self.socket.close(code=WSCloseCode.POLICY_VIOLATION)


class Guard:
    """The blocking list, the open sockets, and the player ids seen per IP."""

    def __init__(self, base, token):
        self.base, self.token = base, token
        self.ips, self.ids, self.names = set(), set(), set()
        self.open = set()
        self.seen = {}

    def blocked(self, conn):
        return conn.ip in self.ips or (conn.uid is not None and conn.uid in self.ids)

    async def refresh(self):
        headers = {"X-Admin-Token": self.token} if self.token else {}
        seen, self.seen = self.seen, {}
        try:
            async with ClientSession(timeout=ClientTimeout(total=10)) as session:
                if seen:
                    report = [{"player_id": uid, "ip": ip} for (uid, ip) in seen]
                    async with session.post(self.base + "/admin/internal/seen", json=report, headers=headers) as r:
                        await r.read()
                # who is connected now: the console only fixes an avatar while its player is offline
                open_ids = sorted({c.uid for c in self.open if c.uid is not None})
                async with session.post(self.base + "/admin/internal/open", json={"player_ids": open_ids}, headers=headers) as r:
                    await r.read()
                async with session.get(self.base + "/admin/internal/bans", headers=headers) as r:
                    if r.status != 200:
                        return
                    data = await r.json()
        except (OSError, asyncio.TimeoutError, ValueError, ClientError):
            return
        self.ips = set(data.get("ips", []))
        self.ids = {p["id"] for p in data.get("players", [])}
        self.names = {p["name"].encode() for p in data.get("players", []) if p.get("name")}
        for conn in list(self.open):
            if self.blocked(conn):
                await conn.kick()

    async def loop(self):
        while True:
            try:
                await self.refresh()
            except Exception as error:  # keep the list; the game keeps running either way
                print(f"admin guard: {error!r}", file=sys.stderr)
            await asyncio.sleep(REFRESH_SECONDS)


GUARD = None


def guarded_relay_handler(relay_ports, origins, server_offset, backend_host=serve.HOST):
    """serve.relay_handler with the blocking list: the same checks, relay and close handshake."""
    async def relay(request):
        port = int(request.match_info["port"])
        if port not in relay_ports:
            raise web.HTTPNotFound()
        if request.headers.get("Origin") not in origins:
            raise web.HTTPForbidden()
        ip = client_ip(request)
        if GUARD and ip in GUARD.ips:
            raise web.HTTPForbidden()

        socket = web.WebSocketResponse(max_msg_size=1024 * 1024)
        if not socket.can_prepare(request).ok:
            raise web.HTTPBadRequest()
        try:
            reader, writer = await asyncio.wait_for(
                asyncio.open_connection(backend_host, port + server_offset), timeout=3
            )
        except (OSError, TimeoutError) as error:
            raise web.HTTPServiceUnavailable() from error

        conn = Conn(ip, socket)
        frames = Frames()
        auth_replies = Frames(4) if port == AUTH_PORT and GUARD else None
        # Auth carries the account name in auth_start; the others start with negotiation(uid).
        inspecting = True

        def checked(data):
            """The bytes to send upstream now, or None to close. Nothing of a frame is sent
            before the whole frame has been checked, so splitting a frame cannot slip past."""
            nonlocal inspecting
            if not inspecting or GUARD is None:
                return data
            parsed = frames.feed(data)
            if port != AUTH_PORT and parsed:
                # The other services start with negotiation(uid): decide on it, then hand over
                # everything held back and relay the rest unchecked.
                cmd, body, _ = parsed[0]
                inspecting = False
                if cmd == CMD_NEGOTIATION and len(body) >= 4:
                    conn.uid = struct.unpack(">i", body[:4])[0]
                    GUARD.seen[(conn.uid, ip)] = time.time()
                    if conn.uid in GUARD.ids:
                        return None
                rest, frames.buf = frames.buf, b""
                return b"".join(raw for _, _, raw in parsed) + rest
            out = b""
            for cmd, body, raw in parsed:
                if cmd == CMD_AUTH_START and auth_start_name(body) in GUARD.names:
                    return None
                out += raw
            if frames.overflow():
                return None
            return out

        async def forward_to_browser():
            while data := await reader.read(65536):
                if auth_replies is None:
                    await socket.send_bytes(data)
                    continue
                for cmd, body, raw in auth_replies.feed(data):
                    if cmd == CMD_AUTH_WEB_RESUME and len(body) >= 8:
                        status, uid = struct.unpack(">II", body[:8])
                        if status == 0:
                            conn.uid = uid
                            if GUARD.blocked(conn):
                                return
                            GUARD.seen[(uid, ip)] = time.time()
                    await socket.send_bytes(raw)
                if auth_replies.overflow():
                    return

        async def forward_to_upstream():
            async for message in socket:
                if message.type != WSMsgType.BINARY:
                    break
                data = checked(message.data)
                if data is None:
                    break
                if data:
                    writer.write(data)
                    await writer.drain()

        if GUARD:
            GUARD.open.add(conn)
        try:
            await socket.prepare(request)
            pipes = (asyncio.create_task(forward_to_browser()), asyncio.create_task(forward_to_upstream()))
            close_code = WSCloseCode.OK
            try:
                await asyncio.wait(pipes, return_when=asyncio.FIRST_COMPLETED)
            finally:
                for pipe in pipes:
                    pipe.cancel()
                for pipe in pipes:
                    try:
                        await pipe
                    except asyncio.CancelledError:
                        pass
                    except OSError:
                        close_code = WSCloseCode.INTERNAL_ERROR
            # Stop both forwarding tasks before completing the WebSocket close handshake.
            await socket.close(code=close_code)
        finally:
            if GUARD:
                GUARD.open.discard(conn)
            writer.close()
            with suppress(OSError):
                await writer.wait_closed()
        return socket
    return relay


def main():
    global GUARD
    base = ADMIN_API
    argv = sys.argv[1:]
    if "--admin-api" in argv:
        i = argv.index("--admin-api")
        base = argv[i + 1].rstrip("/")
        del argv[i:i + 2]
    sys.argv[1:] = argv
    GUARD = Guard(base, os.environ.get("ADMIN_TOKEN", ""))
    original = serve.create_gateway_app

    async def start_guard(app):
        app["guard"] = asyncio.create_task(GUARD.loop())

    async def stop_guard(app):
        app["guard"].cancel()
        with suppress(asyncio.CancelledError):
            await app["guard"]

    async def fluid2_session(request):
        origin = request.headers.get("Origin")
        if not origin or origin not in os.environ.get("ALLOWED_ORIGIN", "").split():
            return web.Response(status=403, headers={"Cache-Control": "no-store"})
        if request.content_type != "application/json":
            return web.Response(status=415, headers={"Cache-Control": "no-store"})
        try:
            body = await request.content.readexactly(2049)
            return web.Response(status=413, headers={"Cache-Control": "no-store"})
        except asyncio.IncompleteReadError as error:
            body = error.partial
        headers = {"Content-Type": "application/json"}
        cookie = request.cookies.get("__Host-unlight-fluid2")
        if cookie:
            headers["Cookie"] = f"__Host-unlight-fluid2={cookie}"
        try:
            addr = os.environ.get("UNLIGHT_WEB_SESSION_ADDR", "127.0.0.1:12301")
            async with ClientSession(timeout=ClientTimeout(total=5)) as upstream:
                async with upstream.post(f"http://{addr}/api/fluid2/session", data=body, headers=headers) as result:
                    response = web.Response(status=result.status, body=await result.read(),
                                            headers={"Cache-Control": "no-store",
                                                     "Content-Type": "application/json"})
                    if "Set-Cookie" in result.headers:
                        response.headers["Set-Cookie"] = result.headers["Set-Cookie"]
                    return response
        except (ClientError, TimeoutError):
            return web.Response(status=503, headers={"Cache-Control": "no-store"})

    def create_gateway_app(*args, **kwargs):
        app = original(*args, **kwargs)
        app._client_max_size = MAX_BODY  # aiohttp's 1 MB default would refuse master data uploads
        app.router.add_route("*", "/admin/api/{tail:.*}", admin_proxy(base, os.environ.get("ADMIN_TOKEN", "")))
        app.router.add_get("/admin/public/news.xml", news_proxy(base))
        app.router.add_post("/api/fluid2/session", fluid2_session)
        app.on_startup.append(start_guard)
        app.on_cleanup.append(stop_guard)
        return app

    serve.relay_handler = guarded_relay_handler
    serve.create_gateway_app = create_gateway_app
    serve.main()


if __name__ == "__main__":
    main()
