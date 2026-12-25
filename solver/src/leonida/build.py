"""build-data: raw data -> in-scope points + road graph + report + debug map."""
import json
from collections import Counter, defaultdict

import numpy as np
from scipy.spatial import cKDTree

from . import access, dedupe, debugmap, geo, graph, paths, report, scope

SITE_RADIUS = 0.3  # map units (about 10 m): one stop, travel paid once


def _load_raw():
    missing = [n for n in paths.RAW_FILES if not (paths.RAW / f"{n}.json").exists()]
    if missing:
        raise SystemExit(f"Missing raw data {missing}. Run: leonida fetch")
    return {n: json.loads((paths.RAW / f"{n}.json").read_text()) for n in paths.RAW_FILES}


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
            lim = r * 3 if p["flags"].get("desc_hideout") else r
            if d <= lim:
                p["hideout_of"] = gangs[j]["id"]
    for p in points:
        src = set(p["sources"])
        if src & rejected:
            p["military"] = None
        elif src & confirmed:
            p["military"] = "confirmed"
        elif p["flags"].get("military_suggested"):
            p["military"] = "suggested"
        else:
            p["military"] = None


def _sites(points):
    xy = np.array([[p["x"], p["y"]] for p in points])
    uf = dedupe._UF(len(points))
    for a, b in cKDTree(xy).query_pairs(SITE_RADIUS):
        uf.union(a, b)
    roots = {}
    for i, p in enumerate(points):
        p["site"] = roots.setdefault(uf.find(i), len(roots))
    return len(roots)


def run(cfg_path=None) -> dict:
    cfg = scope.load_config(cfg_path)
    raw = _load_raw()
    src_meta = json.loads((paths.RAW / "SOURCE.json").read_text()) if (paths.RAW / "SOURCE.json").exists() else {}

    pins, scope_rep = scope.filter_scope(raw["locations"], cfg)
    cats = {c["id"]: c for c in scope.all_categories(cfg)}
    radius = {cid: c["dedupe_radius"] for cid, c in cats.items() if "dedupe_radius" in c}
    by_pos = {cid for cid, c in cats.items() if c.get("dedupe_by") == "position"}
    points, dedupe_rep = dedupe.dedupe(pins, radius, dedupe.load_overrides(), by_pos)

    print("water mask ...")
    water = geo.WaterMask(raw["land"], cfg["graph"]["water_raster_px_per_unit"])
    print("road graph ...")
    gov_path = paths.OVERRIDES / "graph.json"
    gov = json.loads(gov_path.read_text()) if gov_path.exists() else {}
    g = graph.build_graph(raw["roads"]["features"], water, cfg["graph"], gov)
    comps = graph.component_table(g, water)
    print("access ...")
    access.guess_access(points, g, water, cfg["access"])
    unknown_access = access.apply_access_overrides(points)
    _restricted(points, cfg)

    dive = [p for p in points if p["access"] == "dive"]
    points = [p for p in points if p["access"] != "dive"]
    n_sites = _sites(points)

    for p in points:
        p["available_now"] = all(cats[c].get("available_now", True) for c in p["cats"])
        p["enabled"] = p["military"] is None

    tallies = report.tally(pins, points, dive, cats, cfg)
    rep = {
        "source": src_meta, "attribution": paths.ATTRIBUTION,
        "scope": scope_rep, "dedupe": dedupe_rep, "graph": g.stats,
        "components": comps, "categories": tallies["categories"], "card_sets": tallies["card_sets"],
        "excluded_dive": [{"id": p["id"], "kind": p["kind"], "name": p["name"]} for p in dive],
        "military_suggested": [{"id": p["id"], "kind": p["kind"], "name": p["name"]}
                               for p in points if p["military"] == "suggested"],
        "hideout_points": dict(Counter(p["kind"] for p in points if p.get("hideout_of"))),
        "access": {k: dict(v) for k, v in tallies["access"].items()},
        "sites": n_sites, "points": len(points),
        "unknown_access_override_ids": unknown_access,
        "links_review": [l for l in g.links if l["review"] and not l.get("override")],
    }

    paths.BUILD.mkdir(parents=True, exist_ok=True)
    graph.save(g, paths.BUILD / "graph.npz")
    (paths.BUILD / "points.json").write_text(json.dumps(
        {"attribution": paths.ATTRIBUTION, "points": points}, ensure_ascii=False, indent=0))
    (paths.BUILD / "links.json").write_text(json.dumps(
        {"links": g.links, "rejected_gaps": g.rejected_gaps}, indent=0))
    (paths.BUILD / "report.json").write_text(json.dumps(rep, ensure_ascii=False, indent=1, default=str))
    (paths.BUILD / "report.md").write_text(report.markdown(rep, cfg))
    debugmap.write(paths.BUILD / "debug_map.html", raw, g, points, dive, rep)
    return rep
