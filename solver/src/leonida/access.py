"""First guess of how each point is reached. Not verified in game.

Primary access (one of): drive_by, short_walk, swim, boat, dive.
Extra tags: interior, climb.  Corrections live in data/overrides/access.json and
are applied last, keyed by any source pin id, so data updates do not erase them.
"""
import json

import numpy as np
from scipy.spatial import cKDTree

from . import paths

U = 32.0
PRIMARY = ["drive_by", "short_walk", "swim", "boat", "dive"]
EXTRA = ["interior", "climb"]


def guess_access(points, g, water, acfg: dict, k: int = 2000) -> None:
    main_nodes = np.where(g.comp == g.main)[0]
    mt = cKDTree(g.xy[main_nodes])
    all_t = cKDTree(g.xy)
    max_dry = acfg["max_dry_wet_m"] / U
    for p in points:
        q = np.array([p["x"], p["y"]])
        ds, js = mt.query(q, k=k)
        nodes = g.xy[main_nodes[js]]
        wet = water.wet_units_many(q, nodes)
        dry = np.where(wet <= max_dry)[0]
        p["in_water"] = not bool(water.is_land(q[0], q[1]))
        z_wet = int(np.argmin(wet + ds * 1e-3))
        if len(dry):
            z = int(dry[0])
            p["road_node"] = int(main_nodes[js[z]])
            p["off_m"] = round(float(ds[z]) * U)
            p["wet_m"] = round(float(wet[z]) * U)
            p["car_reachable"] = True
        else:
            p["road_node"] = int(main_nodes[js[z_wet]])
            p["off_m"] = round(float(ds[z_wet]) * U)
            p["wet_m"] = round(float(wet[z_wet]) * U)
            p["car_reachable"] = False
        # nearest road of any component: an island with its own roads?
        d_any, j_any = all_t.query(q, k=1)
        c_any = int(g.comp[j_any])
        p["island_comp"] = None
        if c_any != g.main and water.wet_units(q, g.xy[j_any]) <= max_dry and d_any < ds[0] + 1:
            p["island_comp"] = c_any

        f = p.get("flags", {})
        if f.get("desc_dive"):
            acc = "dive"
        elif p["car_reachable"]:
            acc = "drive_by" if p["off_m"] <= acfg["drive_by_max_m"] else "short_walk"
        elif p["island_comp"] is not None:
            acc = "boat"
        elif p["wet_m"] <= acfg["swim_max_wet_m"]:
            acc = "swim"
        else:
            acc = "boat"
        tags = [acc]
        if f.get("desc_interior"):
            tags.append("interior")
        if f.get("desc_climb"):
            tags.append("climb")
        p["access"] = acc
        p["tags"] = tags
        p["far_walk"] = bool(p["car_reachable"] and p["off_m"] > acfg["far_walk_m"])
        p["access_source"] = "guess"


def apply_access_overrides(points, path=None) -> list[str]:
    path = path or (paths.OVERRIDES / "access.json")
    if not path.exists():
        return []
    data = json.loads(path.read_text()).get("points", {})
    by_src = {s: p for p in points for s in p["sources"]}
    unknown = []
    for pid, fix in data.items():
        p = by_src.get(pid)
        if p is None:
            unknown.append(pid)
            continue
        acc = fix.get("access")
        if acc in PRIMARY:
            p["access"] = acc
        extra = [t for t in fix.get("extra", []) if t in EXTRA]
        p["tags"] = [p["access"]] + extra if "extra" in fix else [p["access"]] + [t for t in p["tags"] if t in EXTRA]
        p["access_source"] = "manual"
    return unknown
