"""Exercise the opt-in Match relay without starting the original Ruby services."""

import asyncio
import unittest
from json import JSONDecoder
from pathlib import Path
from tempfile import TemporaryDirectory

from aiohttp.test_utils import TestClient, TestServer

from serve import HOST, ROOT, client_config, create_app


ORIGIN = f"http://{HOST}:4330"


def aliases(script):
    entries, _ = JSONDecoder().raw_decode(script.split("socketProxy:", 1)[1].split(".concat(", 1)[1])
    return {(entry["host"], entry["port"]): entry["logicalPort"] for entry in entries}


class MatchChannelGatewayTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.assets = Path(temporary.name)

    def gateway(self, offset=0, **options):
        if options.get("native"):
            return create_app(None, None, None, 4330, offset, **options)
        return create_app(self.assets / "client.swf", self.assets, self.assets, 4330, offset, **options)

    async def test_default_preserves_the_original_player_and_relay_ports(self):
        async with TestClient(TestServer(self.gateway())) as client:
            async with client.get("/player.js") as response:
                self.assertEqual(await response.read(), (ROOT / "player.js").read_bytes())
            for port in (12010, 12016, 12080):
                async with client.get(f"/socket/{port}", headers={"Origin": ORIGIN}) as response:
                    self.assertEqual(response.status, 404)
            async with client.get("/socket/12004", headers={"Origin": ORIGIN}) as response:
                self.assertEqual(response.status, 400)  # An allowlisted route requires WebSocket upgrade.

    async def test_opt_in_adds_only_authored_aliases_and_preserves_client_config(self):
        async with TestClient(TestServer(self.gateway(8920, match_channel=True))) as client:
            async with client.get("/player.js") as response:
                self.assertEqual(response.content_type, "text/javascript")
                self.assertEqual(aliases(await response.text()), {
                    (HOST, 20924): 12004, (HOST, 20930): 12010,
                    ("0.0.0.0", 20936): 12016, (HOST, 21000): 12080,
                })
            async with client.get("/public/config.xml") as response:
                self.assertEqual(await response.read(), client_config(8920, False))
            for port in (12011, 12050, 20936):
                async with client.get(f"/socket/{port}", headers={"Origin": ORIGIN}) as response:
                    self.assertEqual(response.status, 404)
        async with TestClient(TestServer(self.gateway(match_channel=True))) as client:
            async with client.get("/player.js") as response:
                self.assertEqual(aliases(await response.text()), {
                    (HOST, 12010): 12010, ("0.0.0.0", 12016): 12016, (HOST, 12080): 12080,
                })

    async def test_match_peers_relay_to_loopback_with_the_offset_and_check_origin(self):
        async def exchange(reader, writer):
            try:
                writer.write((await reader.readexactly(4))[::-1])
                await writer.drain()
            finally:
                writer.close()
                await writer.wait_closed()

        for logical_port in (12010, 12016, 12080):
            peer = await asyncio.start_server(exchange, HOST, 0)
            async with peer:
                offset = peer.sockets[0].getsockname()[1] - logical_port
                path = f"/socket/{logical_port}"
                async with TestClient(TestServer(self.gateway(offset, match_channel=True))) as client:
                    async with client.get(path, headers={"Origin": "https://elsewhere.invalid"}) as response:
                        self.assertEqual(response.status, 403)
                    async with client.ws_connect(path, origin=ORIGIN) as socket:
                        await socket.send_bytes(b"echo")
                        self.assertEqual(await socket.receive_bytes(timeout=3), b"ohce")

    async def test_native_advertises_only_the_opt_in_local_relay(self):
        for enabled in (False, True):
            async with TestClient(TestServer(self.gateway(8920, native=True, match_channel=enabled))) as client:
                async with client.get("/api/match-channel-config") as response:
                    self.assertEqual(response.status, 200 if enabled else 404)
                    if enabled:
                        self.assertEqual(await response.json(), {"serverOffset": 8920})
                        self.assertEqual(response.headers["Cache-Control"], "no-store")
                for path in ("/match-data.js", "/match-duel-reward.js"):
                    async with client.get(path) as response:
                        self.assertEqual(response.status, 200)
                for port in (12010, 12016, 12080):
                    async with client.get(f"/socket/{port}", headers={"Origin": ORIGIN}) as response:
                        self.assertEqual(response.status, 400 if enabled else 404)
                for port in (12011, 12050, 20936):
                    async with client.get(f"/socket/{port}", headers={"Origin": ORIGIN}) as response:
                        self.assertEqual(response.status, 404)

    def test_flag_rejects_incompatible_modes_and_unusable_aliases(self):
        for options in ({"direct_sockets": True}, {"preview_origin": "https://example.invalid"}):
            with self.assertRaisesRegex(ValueError, "loopback WebSocket gateway"):
                self.gateway(match_channel=True, **options)
        with self.assertRaisesRegex(ValueError, "collide"):
            self.gateway(16, match_channel=True)
        with self.assertRaisesRegex(ValueError, "ports must be between 1 and 65535"):
            self.gateway(65536 - 12080, match_channel=True)


if __name__ == "__main__":
    unittest.main()
