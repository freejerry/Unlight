# Acceptance on MySQL/PostgreSQL: sqlite3.connect of a stage database
# (/tmp/accept/<N>/app/server/data/game_dev2.db) goes to that stage's server database through
# `unlight-admin sql-bridge`, which translates the SQLite statements like the servers do.
import json, os, re, subprocess, sqlite3, threading

_KIND = os.environ.get("ACC_DB", "sqlite")
_BASE = os.environ.get("ACC_DB_BASE", "")
_ADMIN = os.environ.get("ACC_ADMIN", "/tmp/accept/unlight-admin")
_STAGE = re.compile(r"/tmp/accept/([^/]+)/app/server/data/game_dev2\.db")
_real_connect = sqlite3.connect


def _rust_serves(stage):
    # only while the stage's Rust services run on the server database (not while run.py stages it)
    needle = f"/tmp/accept/{stage}/"
    for pid in os.listdir("/proc"):
        if pid.isdigit():
            try:
                cmd = open(f"/proc/{pid}/cmdline", "rb").read().replace(b"\0", b" ").decode("utf-8", "replace")
            except OSError:
                continue
            if "unlight-accept --service" in cmd and needle in cmd:
                return True
    return False


def stage_url(path):
    m = _STAGE.search(str(path))
    if not m or _KIND == "sqlite" or not _rust_serves(m.group(1)):
        return None
    return f"{_BASE}/ul_acc_{re.sub(r'[^a-zA-Z0-9]', '_', m.group(1))}"


def _enc(v):
    if isinstance(v, bool):
        return int(v)
    if isinstance(v, float):
        return {"f": v}
    if isinstance(v, (bytes, bytearray, memoryview)):
        return {"b": bytes(v).hex()}
    return v


def _dec(v):
    if isinstance(v, dict):
        if "f" in v:
            return float(v["f"])
        if "b" in v:
            return bytes.fromhex(v["b"])
        if "t" in v:
            return bytes.fromhex(v["t"]).decode("utf-8", "surrogateescape")
    return v


class _Bridge:
    def __init__(self, url):
        self.p = subprocess.Popen([_ADMIN, "--db", url, "sql-bridge"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, text=True, encoding="utf-8")
        self.lock = threading.Lock()

    def run(self, sql, params):
        with self.lock:
            self.p.stdin.write(json.dumps({"sql": sql, "params": [_enc(p) for p in params]}) + "\n")
            self.p.stdin.flush()
            r = json.loads(self.p.stdout.readline())
        if "error" in r:
            raise sqlite3.OperationalError(r["error"])
        return r

    def close(self):
        try:
            self.p.stdin.close()
            self.p.wait(5)
        except Exception:
            self.p.kill()


class Cursor:
    def __init__(self, conn):
        self.connection, self._rows, self.rowcount, self.lastrowid, self.description = conn, [], -1, None, None
        self.arraysize = 1

    def execute(self, sql, params=()):
        if isinstance(params, dict):
            raise NotImplementedError("named parameters")
        r = self.connection._bridge.run(sql, list(params))
        f = self.connection.row_factory
        rows = [tuple(_dec(v) for v in row) for row in r["rows"]]
        self.description = tuple((c, None, None, None, None, None, None) for c in r["cols"]) or None
        self._rows = [f(self, row) for row in rows] if f else rows
        self.rowcount, self.lastrowid = r["rowcount"], r["lastrowid"]
        return self

    def executemany(self, sql, seq):
        n = 0
        for p in seq:
            self.execute(sql, p)
            n += max(self.rowcount, 0)
        self.rowcount = n
        return self

    def fetchone(self):
        return self._rows.pop(0) if self._rows else None

    def fetchall(self):
        rows, self._rows = self._rows, []
        return rows

    def fetchmany(self, size=None):
        size = size or self.arraysize
        rows, self._rows = self._rows[:size], self._rows[size:]
        return rows

    def __iter__(self):
        while self._rows:
            yield self._rows.pop(0)

    def close(self):
        pass


class Connection:
    def __init__(self, url):
        self._bridge, self.row_factory, self.isolation_level, self.text_factory = _Bridge(url), None, "", str

    def cursor(self):
        return Cursor(self)

    def execute(self, sql, params=()):
        return Cursor(self).execute(sql, params)

    def executemany(self, sql, seq):
        return Cursor(self).executemany(sql, seq)

    def commit(self):
        pass

    def rollback(self):
        pass

    def close(self):
        self._bridge.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def connect(database, *args, **kwargs):
    url = stage_url(database)
    if url is None:
        return _real_connect(database, *args, **kwargs)
    return Connection(url)


sqlite3.connect = connect
