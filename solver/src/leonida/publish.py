"""Write the files the web page needs into web/public/data."""
import hashlib
import json

import numpy as np

from . import access, paths, plan, scope

PLACE_KINDS = {"shop", "food", "hotel", "transport", "leisure", "civic", "nature", "building"}


def simplify(pts, tol):
    """Douglas-Peucker."""
    pts = np.asarray(pts, float)
    keep = np.zeros(len(pts), bool)
    keep[[0, -1]] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        p, q = pts[a], pts[b]
        v = q - p
        n = np.hypot(*v)
        w = pts[a + 1:b] - p
        d = np.abs(v[0] * w[:, 1] - v[1] * w[:, 0]) / n if n > 1e-9 else np.hypot(w[:, 0], w[:, 1])
        i = int(d.argmax())
        if d[i] > tol:
            i += a + 1
            keep[i] = True
            stack += [(a, i), (i, b)]
    return pts[keep]


def flat(pts):
    """[x0, y0, dx, dy, ...] in 1/100 map unit."""
    q = np.round(np.asarray(pts) * 100).astype(int)
    return np.concatenate([q[:1], np.diff(q, axis=0)]).ravel().tolist()


def _dump(name, obj):
    s = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    (paths.WEB_DATA / name).write_text(s)
    return len(s)


def run(data) -> dict:
    cfg = scope.load_config()
    raw = {n: json.loads((paths.RAW / f"{n}.json").read_text()) for n in ("land", "rails", "roads")}
    extra = {n: json.loads((paths.RAW / f"{n}.json").read_text()) for n in ("places", "districts")}
    src = json.loads((paths.RAW / "SOURCE.json").read_text())
    out = paths.WEB_DATA
    (out / "plans").mkdir(parents=True, exist_ok=True)
    T = data["T"]
    S = len(T)
    tri = T[np.triu_indices(S, 1)]
    q = np.where(np.isfinite(tri), np.minimum(np.round(tri * 10), 65534), 65535).astype("<u2")
    (out / "matrix.bin").write_bytes(q.tobytes())

    pts = {p["id"]: p for p in data["points"]}
    tasks = []
    for t in data["tasks"]:
        p = pts[t["point"]]
        r = {"id": t["id"], "n": p["name"], "c": t["cat"], "g": t["group"], "u": t["unit"], "s": t["site"], "t": t["stop"],
             "car": int(t["car"]), "off": int(t["off"]), "on": int(t["on"]), "tags": p["tags"], "x": round(p["x"], 2), "y": round(p["y"], 2)}
        if p["description"]:
            r["d"] = p["description"]
        if p.get("hideout_of"):
            r["h"] = p["hideout_of"]
        tasks.append(r)
    early = {c["id"]: c.get("open_early", True) for c in cfg["categories"]}  # only a first guess for "what I can do now"
    keep = ("id", "label", "class", "need", "game_total", "unit", "note", "stop_s", "display", "bonus")
    cats = [{**{k: c[k] for k in keep if c.get(k) is not None}, "now": c.get("available_now", True), "std": c.get("enabled", True), "ready": early.get(c["id"], True)} for c in data["cats"].values()]
    rank = plan.saved_plan("sets")
    build_id = hashlib.sha256(q.tobytes() + json.dumps(tasks).encode()).hexdigest()[:12]
    sizes = {"points.json": _dump("points.json", {
        "build": build_id, "attribution": paths.ATTRIBUTION, "commit": src["commit"],
        "sites": [[round(s["x"], 2), round(s["y"], 2), round(s["half"], 1), data["ids"][s["node"]], int(s["offroad"]), s["mode"], *([s["pickup"]] if "pickup" in s else [])] for s in data["sites"]],
        "boats": [[b["name"], b["x"], b["y"]] for b in access.load_boats()], "tasks": tasks, "groups": data["groups"], "cats": cats, "sets": [{k: s[k] for k in ("id", "name", "size", "missing")} for s in data["card_sets"]],
        "rank": rank, "cost": cfg["cost"], "link_mps": [cfg["graph"]["snap_link_speed_mps"], cfg["graph"]["gap_link_speed_mps"]]})}
    d = data["direct"]
    i, j = np.where(np.triu(np.isfinite(d), 1))
    sizes["graph.json"] = _dump("graph.json", {
        "build": build_id, "nodes": np.round(data["node_xy"] * 100).astype(int).ravel().tolist(),
        "edges": [[a, b, round(ln, 1), k, *flat(simplify(ch, 0.03))] for a, b, ln, k, ch in data["edges"]],
        "ways": {i: flat(simplify(s["way"], 0.12)) for i, s in enumerate(data["sites"]) if s.get("offroad") and len(s.get("way", ())) > 1},
        "sail": {i: [[k, t, data["ids"][n]] for t, k, n in s["sail"] if n in data["ids"]] for i, s in enumerate(data["sites"]) if s["mode"] == "boat"},
        "direct": [[int(a), int(b), round(float(d[a, b]), 1)] for a, b in zip(i, j)]})
    sizes["base.json"] = _dump("base.json", {
        "land": [[flat(simplify(r, 0.03)) for r in poly if len(r) > 3] for poly in raw["land"]],
        "rails": [flat(simplify(f["geometry"]["coordinates"], 0.05)) for f in raw["rails"]["features"]],
        "districts": [{"n": x["name"], "x": x["x"], "y": x["y"]} for x in extra["districts"]],
        "places": [[p["name"], round(p["x"], 1), round(p["y"], 1), p.get("area") or ""] for p in extra["places"] if p["kind"] in PLACE_KINDS]})
    index = []
    for f in (out / "plans").glob("*.json"):
        f.unlink()  # old plans; the checkpoints stay in build/plans
    for f in sorted((paths.BUILD / "plans").glob("*.json")):
        pl = json.loads(f.read_text())
        if "order" not in pl:
            continue
        _dump(f"plans/{f.name}", {k: pl.get(k) for k in ("name", "label", "order", "total", "stops", "bound", "order_gap", "spread", "short", "rounds", "key")})
        index.append({k: pl.get(k) for k in ("name", "label", "total", "order_gap")} | {"stops": len(pl["order"])})
    _dump("plans/index.json", {"build": build_id, "plans": index})
    return {"build": build_id, "matrix.bin": len(q) * 2, **sizes, "plans": len(index)}
