"""The local API: token, origin, validation."""
import json
import threading
import time
import urllib.error
import urllib.request

import pytest

from leonida import build, paths, serve

pytestmark = pytest.mark.skipif(not (paths.BUILD / "data.pkl").exists(), reason="build-data not run")
PAGE = "https://page.example"


@pytest.fixture(scope="module")
def url():
    s = serve.make_server(build.load(), {PAGE}, port=0, tok="secret")
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{s.server_port}"
    s.shutdown()


def call(url, body=None, tok="secret", origin=PAGE):
    h = {"Authorization": f"Bearer {tok}", "Origin": origin}
    r = urllib.request.Request(url, headers=h, data=None if body is None else json.dumps(body).encode())
    try:
        with urllib.request.urlopen(r, timeout=20) as a:
            return a.status, json.loads(a.read()), a.headers
    except urllib.error.HTTPError as e:
        return e.code, {}, e.headers


def test_auth_origin_and_validation(url):
    assert call(url + "/health")[0] == 200
    assert call(url + "/health", tok="wrong")[0] == 401
    code, _, h = call(url + "/health", origin="https://evil.example")
    assert code == 403 and "Access-Control-Allow-Origin" not in h
    for bad in ({"cmd": "x"}, {"start": {"x": 1}}, {"start": {"x": "1", "y": 2}}, {"done": "abc"}, {"seconds": 1e9}, [1], {"cats": [1]}):
        assert call(url + "/solve", bad)[0] == 400
    assert call(url + "/solve", {"done": ["x" * 119] * 2999})[0] in (413, 400)


def test_solve_from_position(url):
    code, j, _ = call(url + "/solve", {"cats": ["flamingos"], "start": {"x": 500, "y": 480}, "seconds": 1})
    assert code == 202
    for _ in range(80):
        _, r, _ = call(f"{url}/job/{j['job']}")
        if r["state"] != "running":
            break
        time.sleep(0.25)
    assert r["state"] == "done" and len(r["order"]) > 50
