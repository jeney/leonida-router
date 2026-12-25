"""build-data: raw data -> tasks, sites, road graph, travel-time matrix, report, debug map."""
import json
import pickle

import numpy as np
from scipy.spatial import cKDTree

from . import access, debugmap, dedupe, geo, graph, paths, report, scope, tasks as tasks_mod

SITE_RADIUS = 0.3  # map units (about 10 m): one stop, travel paid once


def _load_raw():
    missing = [n for n in paths.RAW_FILES if not (paths.RAW / f"{n}.json").exists()]
    if missing:
        raise SystemExit(f"Missing raw data {missing}. Run: leonida fetch")
    return {n: json.loads((paths.RAW / f"{n}.json").read_text()) for n in paths.RAW_FILES}


def _card_fixes(locations):
    """Names and positions of cards that the map data lacks (data/overrides/cards.json)."""
    path = paths.OVERRIDES / "cards.json"
    ov = json.loads(path.read_text()) if path.exists() else {"rename": {}, "add": []}
    known = {p["id"] for p in locations}
    if lost := set(ov["rename"]) - known:
        raise SystemExit(f"cards.json names pins that are gone: {sorted(lost)}")
    fixed = [{**p, **{k: v for k, v in ov["rename"].get(p["id"], {}).items() if k in ("type", "name")}} for p in locations]
    return fixed + [{"kind": "card", "approx": True, **{k: v for k, v in a.items() if k != "source"}} for a in ov["add"]]


def _restricted(points, cfg):
    path = paths.OVERRIDES / "restricted.json"
    ov = json.loads(path.read_text()) if path.exists() else {}
    confirmed, rejected = set(ov.get("military_confirmed", [])), set(ov.get("military_rejected", []))
    gangs = [p for p in points if p["kind"] == "gang"]
    r = cfg["restricted"]["gang_hideout_radius_units"]
    if gangs:
        gt = cKDTree([[p["x"], p["y"]] for p in gangs])
        for p in points:
            if p["kind"] == "gang":
                continue
            d, j = gt.query([p["x"], p["y"]])
            if d <= (r * 3 if p["flags"].get("desc_hideout") else r):
                p["hideout_of"] = gangs[j]["id"]
    for p in points:
        src = set(p["sources"])
        p["military"] = (None if src & rejected else "confirmed" if src & confirmed else
                         "suggested" if p["flags"].get("military_suggested") else None)


def _sites(points):
    """Leader clustering: every point is within SITE_RADIUS of its site (no long chains)."""
    sites = []
    for p in sorted(points, key=lambda p: p["id"]):
        for i, s in enumerate(sites):
            if (s["x"] - p["x"]) ** 2 + (s["y"] - p["y"]) ** 2 <= SITE_RADIUS ** 2:
                p["site"] = i
                break
        else:
            p["site"] = len(sites)
            sites.append({"x": p["x"], "y": p["y"]})
    return sites


def run(cfg_path=None) -> dict:
    cfg = scope.load_config(cfg_path)
    raw = _load_raw()
    src = paths.RAW / "SOURCE.json"
    src_meta = json.loads(src.read_text()) if src.exists() else {}
    paths.BUILD.mkdir(parents=True, exist_ok=True)

    pins, scope_rep = scope.filter_scope(_card_fixes(raw["locations"]), cfg)
    cats = {c["id"]: c for c in scope.all_categories(cfg)}
    radius = {cid: c["dedupe_radius"] for cid, c in cats.items() if "dedupe_radius" in c}
    points, dedupe_rep = dedupe.dedupe(pins, radius, dedupe.load_overrides())
    over = access.load_overrides()
    by_src = {s: p for p in points for s in p["sources"]}
    unknown = [k for k in over if k not in by_src]
    fixes = {by_src[k]["id"]: v for k, v in over.items() if k in by_src}
    dive = [p for p in points if fixes.get(p["id"], {}).get("access", "dive" if p["flags"].get("desc_dive") else "") == "dive"]
    dive_ids = {p["id"] for p in dive}
    points = [p for p in points if p["id"] not in dive_ids]
    _restricted(points, cfg)
    tasks, groups, task_rep = tasks_mod.build(points, cats)
    used = {t["point"] for t in tasks}
    points = [p for p in points if p["id"] in used]
    sites = _sites(points)

    print("road graph ...")
    water = geo.WaterMask(raw["land"], cfg["graph"]["water_raster_px_per_unit"])
    gov = paths.OVERRIDES / "graph.json"
    g = graph.build_graph(raw["roads"]["features"], water, cfg["graph"], json.loads(gov.read_text()) if gov.exists() else {})
    print("access and travel-time matrix ...")
    direct = access.site_access(sites, g, water, cfg)
    nodes, ids, edges = access.contract(g, {s["node"] for s in sites} | {n for s in sites for _, _, n in s.get("sail", ())})
    T = access.matrix(sites, nodes, ids, edges, direct, cfg)

    by_id = {p["id"]: p for p in points}
    for p in points:
        s = sites[p["site"]]
        p["access"] = fixes.get(p["id"], {}).get("access", s["mode"])
        ex = [e for e, f in (("interior", "desc_interior"), ("climb", "desc_climb")) if p["flags"].get(f)]
        p["tags"] = [p["access"]] + fixes.get(p["id"], {}).get("extra", ex)
        p["off_m"], p["wet_m"], p["road_node"] = round(s["off"]), round(s["wet"]), s["node"]
    for t in tasks:
        p = by_id[t["point"]]
        t.update(site=p["site"], off=bool(sites[p["site"]]["offroad"]), car=p["access"] in ("drive_by", "short_walk"),
                 on=p["military"] is None)

    data = {"sites": sites, "points": points, "tasks": tasks, "groups": groups, "cats": cats, "nodes": nodes,
            "node_xy": g.xy[nodes], "ids": ids, "edges": [(a, b, ln, k, g.xy[ch]) for a, b, ln, k, ch in edges],
            "direct": direct, "T": T, "card_sets": task_rep["card_sets"]}
    with open(paths.BUILD / "data.pkl", "wb") as f:
        pickle.dump(data, f)
    T.tofile(paths.BUILD / "matrix.f32")
    rep = {"source": src_meta, "attribution": paths.ATTRIBUTION, "scope": scope_rep, "dedupe": dedupe_rep,
           "graph": g.stats, "components": graph.component_table(g, water), "tasks": task_rep,
           "categories": report.tally(pins, tasks, groups, cats, dive), "excluded_dive": sorted(dive_ids),
           "military": sorted(p["id"] for p in points if p["military"]), "unknown_access_ids": unknown,
           "contracted": {"nodes": len(nodes), "edges": len(edges)}, "sites": len(sites),
           "unreachable_pairs": int(np.isinf(T).sum()), "max_minutes": round(float(T.max()) / 60, 1)}
    (paths.BUILD / "points.json").write_text(json.dumps({"attribution": paths.ATTRIBUTION, "points": points}, ensure_ascii=False))
    (paths.BUILD / "report.json").write_text(json.dumps(rep, ensure_ascii=False, indent=1, default=str))
    (paths.BUILD / "report.md").write_text(report.markdown(rep, cfg))
    debugmap.write(paths.BUILD / "debug_map.html", raw, g, points, cats, rep)
    return rep


def load() -> dict:
    p = paths.BUILD / "data.pkl"
    if not p.exists():
        raise SystemExit("No built data. Run: leonida build-data")
    with open(p, "rb") as f:  # written by this program on this computer
        return pickle.load(f)
