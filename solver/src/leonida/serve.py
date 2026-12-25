"""Small local API for deep replans. Listens on 127.0.0.1 only.

Reach it from other devices with `tailscale serve` (tailnet only, never Funnel).
Every request needs the token; only the configured page origins are allowed; input is
checked field by field and never reaches a shell.
"""
import hmac
import json
import os
import secrets
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import build, paths, plan, position, scope

MAX_BODY = 200_000
FIELDS = {"done", "start", "cats", "sets", "car_only", "optional_trips", "nearby_s", "seconds", "init"}


def token() -> str:
    p = paths.SOLVER / ".token"
    if not p.exists():
        fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(secrets.token_urlsafe(24))
    return p.read_text().strip()


def check(body, data) -> dict:
    """Validated request or ValueError."""
    if not isinstance(body, dict) or set(body) - FIELDS:
        raise ValueError("unknown fields")
    known = {t["id"] for t in data["tasks"]}

    def ids(name, allowed, limit=3000):
        v = body.get(name, [])
        if not isinstance(v, list) or len(v) > limit or not all(isinstance(x, str) and len(x) <= 120 for x in v):
            raise ValueError(name)
        return [x for x in v if x in allowed]

    def num(v, lo, hi, name):
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi:
            raise ValueError(name)
        return float(v)
    r = {"done": set(ids("done", known)), "init": ids("init", known), "start": None,
         "cats": set(ids("cats", {c for c, v in data["cats"].items() if not v.get("bonus")}, 60)),
         "sets": ids("sets", {s["id"] for s in data["card_sets"]}, 18) if "sets" in body else None,
         "nearby_s": num(body.get("nearby_s", 60), 0, 3600, "nearby_s"), "seconds": num(body.get("seconds", 20), 1, 600, "seconds")}
    for b in ("car_only", "optional_trips"):
        if not isinstance(body.get(b, False), bool):
            raise ValueError(b)
        r[b] = body.get(b, False)
    s = body.get("start")
    if s is not None:
        if not isinstance(s, dict) or set(s) != {"x", "y"}:
            raise ValueError("start")
        r["start"] = (num(s["x"], 0, 1024, "x"), num(s["y"], 0, 1024, "y"))
    return r


def make_server(data, origins, port=8377, tok=None):
    cfg, tok = scope.load_config(), tok or token()
    jobs, order, busy = {}, [], threading.Lock()

    def work(jid, r):
        with busy:  # one deep search at a time
            try:
                o = plan.Options(cats=r["cats"], sets=r["sets"], done=r["done"], car_only=r["car_only"], optional_trips=r["optional_trips"],
                                 nearby_s=r["nearby_s"], start=position.from_point(data, *r["start"], cfg) if r["start"] else None)
                res = plan.search(data, plan.prepare(data, o), o, secs=r["seconds"], init=r["init"] or None, t0=12 if r["init"] else 40)
                jobs[jid] = {"state": "done", **{k: res[k] for k in ("order", "total", "stops", "short")}}
            except Exception as e:
                print("job failed:", e)
                jobs[jid] = {"state": "error"}

    class H(BaseHTTPRequestHandler):
        timeout = 20

        def reply(self, code, obj=None):
            b = json.dumps(obj or {}).encode()
            self.send_response(code)
            if self.headers.get("Origin") in origins:
                self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
                self.send_header("Access-Control-Allow-Methods", "GET, POST")
                self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)

        def allowed(self):
            o = self.headers.get("Origin")
            if o is not None and o not in origins:
                self.reply(403)
                return False
            if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), f"Bearer {tok}".encode()):
                self.reply(401)
                return False
            return True

        def do_OPTIONS(self):
            self.reply(204 if self.headers.get("Origin") in origins else 403)

        def do_GET(self):
            if not self.allowed():
                return
            if self.path == "/health":
                return self.reply(200, {"ok": True, "tasks": len(data["tasks"])})
            j = jobs.get(self.path.removeprefix("/job/"))
            self.reply(200 if j else 404, j)

        def do_POST(self):
            if not self.allowed():
                return
            n = self.headers.get("Content-Length", "")
            if self.path != "/solve" or not n.isdigit() or int(n) > MAX_BODY:
                return self.reply(413 if n.isdigit() and int(n) > MAX_BODY else 400)
            try:
                r = check(json.loads(self.rfile.read(int(n))), data)
            except (ValueError, UnicodeDecodeError):
                return self.reply(400, {"error": "bad request"})
            if sum(v["state"] == "running" for v in jobs.values()) >= 3:
                return self.reply(429)
            jid = uuid.uuid4().hex
            jobs[jid] = {"state": "running"}
            order.append(jid)
            while len(order) > 50:
                jobs.pop(order.pop(0), None)
            threading.Thread(target=work, args=(jid, r), daemon=True).start()
            self.reply(202, {"job": jid})

        def log_message(self, *a):
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), H)


def run(origins, port):
    s = make_server(build.load(), set(origins), port)
    print(f"solver on http://127.0.0.1:{port}\nallowed pages: {', '.join(sorted(origins))}\ntoken: {token()}")
    try:
        s.serve_forever()
    except KeyboardInterrupt:
        pass
