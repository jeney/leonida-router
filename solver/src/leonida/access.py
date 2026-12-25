"""How each site is reached, and the travel-time matrix between sites.

A raster (8 m cells) of land and water gives the quickest way from the main road
network to every site: on foot with short swims, or by boat. Times are halved into
"half" costs, paid once on arrival and once on leaving, so points on one trip share
the entry cost. No straight-line fallback anywhere.
"""
import json
import os
import struct
import subprocess

import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

from . import paths

U = 32.0
PRIMARY = ["drive_by", "short_walk", "swim", "boat", "dive"]
EXTRA = ["interior", "climb"]
X0, Y0, X1, Y1 = 170, 210, 640, 785  # raster window, map units


def binary(name):
    b = paths.BUILD / "bin" / name
    src = paths.SOLVER / "cpp" / f"{name}.cpp"
    if not b.exists() or b.stat().st_mtime < src.stat().st_mtime:
        subprocess.run(["make", "-s", "-C", str(paths.SOLVER / "cpp")], check=True, stderr=subprocess.DEVNULL)
    return str(b)


def raster_access(sites_xy, g, water, cfg):
    a, cost = cfg["access"], cfg["cost"]
    k = a["grid_px_per_unit"]
    w, h = (X1 - X0) * k, (Y1 - Y0) * k
    xs = X0 + (np.arange(w) + .5) / k
    ys = Y0 + (np.arange(h) + .5) / k
    land = water.is_land(*np.meshgrid(xs, ys)).astype(np.uint8)
    main = np.where(g.comp == g.main)[0]

    def cell(xy):
        c = np.floor((np.asarray(xy) - [X0, Y0]) * k).astype(int)
        return np.clip(c[:, 1], 0, h - 1) * w + np.clip(c[:, 0], 0, w - 1)
    mc = cell(g.xy[main])
    land.reshape(-1)[mc] = 1  # roads and bridges are dry
    uc, first = np.unique(mc, return_index=True)
    sc = cell(sites_xy)
    S = len(sites_xy)
    fi, fo = paths.BUILD / "access.in", paths.BUILD / "access.out"
    with open(fi, "wb") as f:
        f.write(struct.pack("<4i6f", w, h, len(uc), S, U / k, cost["walk_mps"], a["swim_mps"], cost["boat_mps"],
                            a["direct_walk_max_s"], a["direct_boat_max_s"]))
        f.write(land.tobytes())
        for arr in (uc, main[first], sc):
            f.write(arr.astype(np.int32).tobytes())
    subprocess.run([binary("access"), str(fi), str(fo), str(max(1, (os.cpu_count() or 2) // 2))], check=True)
    raw = fo.read_bytes()
    rec = np.dtype([("t", "<f4"), ("wet", "<f4"), ("node", "<i4")])
    foot = np.frombuffer(raw, rec, S)
    boat = np.frombuffer(raw, rec, S, S * 12)
    dw = np.frombuffer(raw, "<f4", S * S, 2 * S * 12).reshape(S, S)
    db = np.frombuffer(raw, "<f4", S * S, 2 * S * 12 + 4 * S * S).reshape(S, S)
    fi.unlink(); fo.unlink()
    return foot, boat, dw, db


def site_access(sites, g, water, cfg):
    """Fill mode, half, node for every site. Returns the direct (no car) times."""
    a, cost = cfg["access"], cfg["cost"]
    xy = np.array([[s["x"], s["y"]] for s in sites])
    foot, boat, dw, db = raster_access(xy, g, water, cfg)
    main = np.where(g.comp == g.main)[0]
    near_d, near_j = cKDTree(g.xy[main]).query(xy)
    for i, s in enumerate(sites):
        d = float(near_d[i]) * U
        if d <= a["drive_by_max_m"]:
            s.update(mode="drive_by", half=d / cost["walk_mps"], node=int(main[near_j[i]]), wet=0, off=d)
            continue
        t, wet = float(foot["t"][i]), float(foot["wet"][i])
        tb = cost["boat_get_s"] / 2 + float(boat["t"][i])
        if wet <= a["swim_max_wet_m"] and t <= tb:
            off = (t - wet / a["swim_mps"]) * cost["walk_mps"] + wet
            mode = "swim" if wet > 15 else "short_walk"
            s.update(mode=mode, half=t, node=int(foot["node"][i]), wet=wet, off=off)
        else:
            s.update(mode="boat", half=tb, node=int(boat["node"][i]), wet=float(boat["wet"][i]),
                     off=float(boat["t"][i]) * cost["boat_mps"])
        s["offroad"] = s["mode"] != "short_walk" or s["off"] > a["offroad_walk_m"]
        if s["offroad"]:
            s["half"] += cost["trip_fee_s"] / 2
    for s in sites:
        s.setdefault("offroad", False)
    n = g.xy[[s["node"] for s in sites]]
    back = np.linalg.norm(n[:, None] - n[None], axis=2) * U  # the car or boat waits where I left it
    isboat = np.array([s["mode"] == "boat" for s in sites])
    direct = dw + back / cost["walk_mps"]
    both = isboat[:, None] & isboat[None]
    direct = np.where(both, np.minimum(direct, db + back / cost["boat_mps"]), direct)
    return np.minimum(direct, direct.T)


def contract(g, keep: set):
    """Collapse chains of the main network into edges between junctions and site nodes."""
    m = np.where((g.comp[g.eu] == g.main) & (g.eu != g.ev))[0]
    adj = {}
    for e in m:
        u, v = int(g.eu[e]), int(g.ev[e])
        rec = (float(g.elen[e]), int(g.ekind[e]))
        for p, q in ((u, v), (v, u)):
            old = adj.setdefault(p, {}).get(q)
            if old is None or rec < old:
                adj[p][q] = rec
    real = {u for u, nb in adj.items() if len(nb) != 2 or u in keep or len({k for _, k in nb.values()}) > 1}
    ids = {u: i for i, u in enumerate(sorted(real))}
    edges = []
    for u in sorted(real):
        for v, (ln, kind) in adj[u].items():
            chain, prev, cur, tot = [u], u, v, ln
            while cur not in ids:
                chain.append(cur)
                nxt = next(q for q in adj[cur] if q != prev)
                tot += adj[cur][nxt][0]
                prev, cur = cur, nxt
            chain.append(cur)
            if (u, chain[1]) <= (cur, chain[-2]) and u != cur:
                edges.append((ids[u], ids[cur], tot, kind, chain))
    return sorted(real), ids, edges


def speeds(cfg):
    sp, gr = cfg["cost"]["speed_mps"], cfg["graph"]
    return np.array([sp["highway"], sp["main"], sp["street"], sp["minor"], gr["snap_link_speed_mps"],
                     gr["gap_link_speed_mps"]], float)


def matrix(sites, nodes, ids, edges, direct, cfg):
    sp = speeds(cfg)
    best = {}
    for a, b, ln, k, _ in edges:
        t = max(ln / sp[k], 1e-4)
        key = (min(a, b), max(a, b))
        best[key] = min(t, best.get(key, 9e9))
    e = np.array([(a, b, t) for (a, b), t in best.items()])
    n = len(nodes)
    G = csr_matrix((e[:, 2], (e[:, 0].astype(int), e[:, 1].astype(int))), (n, n))
    sn = np.array([ids[s["node"]] for s in sites])
    un, inv = np.unique(sn, return_inverse=True)
    D = dijkstra(G, directed=False, indices=un)[:, un][inv][:, inv]
    half = np.array([s["half"] for s in sites])
    T = np.minimum(D + half[:, None] + half[None], direct)
    T = np.minimum(T, T.T)
    np.fill_diagonal(T, 0)
    return T.astype(np.float32)


def load_overrides(path=None) -> dict:
    path = path or (paths.OVERRIDES / "access.json")
    return json.loads(path.read_text()).get("points", {}) if path.exists() else {}
