"""Road graph from roads.json.

roads.json is not a connected graph: lines often stop near each other without
sharing a vertex. This module
  1. densifies every line and merges identical vertices (real junctions),
  2. snaps each road end to other roads within snap_end_units,
  3. links small dry gaps between a component and the main network.
Every added link is recorded so it can be reviewed on the debug map.
There is no fallback: a pair that is not connected has no edge.
"""
from collections import defaultdict
from dataclasses import dataclass, field
import math

import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

U = 32.0  # metres per map unit
KINDS = ["highway", "main", "street", "minor", "snap", "gap"]
K_SNAP, K_GAP = 4, 5


@dataclass
class Graph:
    xy: np.ndarray                 # (N,2) float64 map units
    eu: np.ndarray                 # (E,) int
    ev: np.ndarray
    elen: np.ndarray               # metres
    ekind: np.ndarray              # index into KINDS
    node_roads: list               # node -> set of road ids
    road_kind: list                # road id -> kind name
    road_ends: set                 # node ids that are a road end
    end_dir: dict = field(default_factory=dict)  # road end node -> outward unit vector
    links: list = field(default_factory=list)
    rejected_gaps: list = field(default_factory=list)
    comp: np.ndarray | None = None
    main: int = -1

    def times(self, speeds: dict, snap_mps: float, gap_mps: float) -> np.ndarray:
        sp = np.array([speeds["highway"], speeds["main"], speeds["street"], speeds["minor"], snap_mps, gap_mps],
                      float)
        return self.elen / sp[self.ekind]

    def csr(self, weights=None) -> csr_matrix:
        n = len(self.xy)
        w = self.elen if weights is None else weights
        w = np.maximum(w, 1e-3)
        m = csr_matrix((w, (self.eu, self.ev)), shape=(n, n))
        # csr_matrix sums duplicate (u,v) entries; fine for connectivity. Step 2 builds
        # its own time-weighted matrix with min over parallel edges.
        return m.maximum(m.T)

    def components(self):
        n_comp, lab = connected_components(self.csr(), directed=False)
        self.comp = lab
        self.main = int(np.bincount(lab).argmax())
        return n_comp, lab


def build_base(features, densify: float) -> Graph:
    key_to_node: dict[tuple, int] = {}
    xy: list[tuple] = []
    node_roads: list[set] = []
    eu, ev, elen, ekind = [], [], [], []
    road_kind, road_ends, end_dir = [], set(), {}

    def node(p, rid):
        k = (round(p[0], 3), round(p[1], 3))
        j = key_to_node.get(k)
        if j is None:
            j = len(xy)
            key_to_node[k] = j
            xy.append(p)
            node_roads.append(set())
        node_roads[j].add(rid)
        return j

    for rid, f in enumerate(features):
        kind = f["properties"]["kind"]
        road_kind.append(kind)
        kc = KINDS.index(kind)
        coords = [(float(c[0]), float(c[1])) for c in f["geometry"]["coordinates"]]
        prev = node(coords[0], rid)
        road_ends.add(prev)
        if len(coords) > 1:
            end_dir.setdefault(prev, _unit(coords[1], coords[0]))
        pa = coords[0]
        for pb in coords[1:]:
            d = math.dist(pa, pb)
            if d == 0:
                continue
            steps = max(1, math.ceil(d / densify))
            for t in range(1, steps + 1):
                q = (pa[0] + (pb[0] - pa[0]) * t / steps, pa[1] + (pb[1] - pa[1]) * t / steps)
                cur = node(q, rid)
                if cur != prev:
                    eu.append(prev); ev.append(cur); elen.append(d / steps * U); ekind.append(kc)
                prev = cur
            pa = pb
        road_ends.add(prev)
        if len(coords) > 1:
            end_dir.setdefault(prev, _unit(coords[-2], coords[-1]))

    return Graph(np.array(xy, float), np.array(eu), np.array(ev), np.array(elen, float),
                 np.array(ekind, np.int8), node_roads, road_kind, road_ends, end_dir)


def _unit(a, b):
    """Unit vector from a to b."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    n = math.hypot(dx, dy) or 1.0
    return (dx / n, dy / n)


def _add_edges(g: Graph, rows):
    if not rows:
        return
    a = np.array(rows, float)
    g.eu = np.concatenate([g.eu, a[:, 0].astype(int)])
    g.ev = np.concatenate([g.ev, a[:, 1].astype(int)])
    g.elen = np.concatenate([g.elen, a[:, 2]])
    g.ekind = np.concatenate([g.ekind, a[:, 3].astype(np.int8)])


def _on_highway_interior(g: Graph, j: int) -> bool:
    return any(g.road_kind[r] == "highway" for r in g.node_roads[j]) and j not in g.road_ends


def snap_ends(g: Graph, radius: float, water, wet_flag_m: float = 6.0) -> int:
    tree = cKDTree(g.xy)
    rows, seen, onto_highway = [], set(), []
    for e in sorted(g.road_ends):
        mine = g.node_roads[e]
        best: dict[int, tuple[float, int]] = {}
        for j in tree.query_ball_point(g.xy[e], radius):
            if j == e:
                continue
            for r in g.node_roads[j] - mine:
                d = math.dist(g.xy[e], g.xy[j])
                if d < best.get(r, (9e9,))[0]:
                    best[r] = (d, j)
        for r, (d, j) in best.items():
            pair = (min(e, j), max(e, j))
            if pair in seen:
                continue
            seen.add(pair)
            rows.append((e, j, max(d * U, 0.1), K_SNAP))
            reasons = []
            wet = water.wet_units(g.xy[e], g.xy[j]) * U
            if wet >= wet_flag_m:
                reasons.append(f"{wet:.0f} m over water")
            g.links.append({"type": "snap", "a": int(e), "b": int(j), "m": round(d * U, 1),
                            "wet_m": round(wet, 1), "review": reasons})
            my_kinds = {g.road_kind[x] for x in mine}
            if "highway" not in my_kinds and g.road_kind[r] == "highway" and j not in g.road_ends:
                onto_highway.append(len(g.links) - 1)
    _add_edges(g, rows)
    _flag_overpasses(g, onto_highway)
    return len(rows)


def _flag_overpasses(g: Graph, idx: list[int], near: float = 0.8, min_angle_deg: float = 50) -> None:
    """A road that stops on both sides of a highway, each end snapped onto it, is
    probably a bridge over (or tunnel under) the highway, not a junction."""
    cand = []
    for i in idx:
        l = g.links[i]
        e, j = l["a"], l["b"]
        dv = g.end_dir.get(e)
        hv = _highway_dir(g, j)
        if dv is None or hv is None:
            continue
        cosang = abs(dv[0] * hv[0] + dv[1] * hv[1])
        if cosang < math.cos(math.radians(min_angle_deg)):
            side = math.copysign(1, hv[0] * (g.xy[e][1] - g.xy[j][1]) - hv[1] * (g.xy[e][0] - g.xy[j][0]))
            cand.append((i, e, j, dv, side))
    if not cand:
        return
    t = cKDTree([g.xy[c[2]] for c in cand])
    for a, b in t.query_pairs(near):
        ia, ea, ja, da, sa = cand[a]
        ib, eb, jb, db, sb = cand[b]
        if sa != sb and (da[0] * db[0] + da[1] * db[1]) < -0.5:
            msg = "road continues on the other side of a highway: probably an overpass, not a junction"
            for i in (ia, ib):
                if msg not in g.links[i]["review"]:
                    g.links[i]["review"].append(msg)


def _highway_dir(g: Graph, j: int):
    if not hasattr(g, "_adj"):
        n = len(g.xy)
        m = csr_matrix((np.ones(len(g.eu)), (g.eu, g.ev)), shape=(n, n))
        g._adj = (m + m.T).tocsr()
    nb = g._adj.indices[g._adj.indptr[j]:g._adj.indptr[j + 1]]
    nb = [k for k in nb if any(g.road_kind[r] == "highway" for r in g.node_roads[k] & g.node_roads[j])]
    if len(nb) >= 2:
        return _unit(g.xy[nb[0]], g.xy[nb[1]])
    if len(nb) == 1:
        return _unit(g.xy[j], g.xy[nb[0]])
    return None


def link_gaps(g: Graph, water, max_units: float, max_wet_m: float, min_nodes: int,
              report_max_units: float, max_rounds: int = 12) -> int:
    total = 0
    for _ in range(max_rounds):
        _, lab = g.components()
        counts = np.bincount(lab)
        main_nodes = np.where(lab == g.main)[0]
        tree = cKDTree(g.xy[main_nodes])
        rows, rejected = [], []
        for c in np.where(counts >= min_nodes)[0]:
            if c == g.main:
                continue
            ii = np.where(lab == c)[0]
            d, j = tree.query(g.xy[ii], k=1)
            order = np.argsort(d)[:25]  # best few candidates, pick the driest acceptable one
            chosen = None
            best_seen = None
            for z in order:
                if d[z] > max(max_units, report_max_units):
                    break
                a, b = int(ii[z]), int(main_nodes[j[z]])
                wet = water.wet_units(g.xy[a], g.xy[b]) * U
                cand = (float(d[z]), a, b, wet)
                if best_seen is None:
                    best_seen = cand
                if d[z] <= max_units and wet <= max_wet_m:
                    chosen = cand
                    break
            if chosen:
                dist, a, b, wet = chosen
                rows.append((a, b, dist * U, K_GAP))
                reasons = []
                if wet > 0:
                    reasons.append(f"{wet:.0f} m over water")
                if _on_highway_interior(g, b) or _on_highway_interior(g, a):
                    reasons.append("touches the middle of a highway: may join roads at different heights")
                if dist > 1.5:
                    reasons.append(f"long link ({dist * U:.0f} m)")
                g.links.append({"type": "gap", "a": a, "b": b, "m": round(dist * U, 1), "wet_m": round(wet, 1),
                                "component_nodes": int(counts[c]), "review": reasons})
            elif best_seen:
                dist, a, b, wet = best_seen
                why = []
                if dist > max_units:
                    why.append(f"gap {dist * U:.0f} m > {max_units * U:.0f} m")
                if wet > max_wet_m:
                    why.append(f"{wet:.0f} m over water")
                rejected.append({"a": a, "b": b, "m": round(dist * U, 1), "wet_m": round(wet, 1),
                                 "component_nodes": int(counts[c]), "why": why})
        g.rejected_gaps = rejected
        if not rows:
            break
        _add_edges(g, rows)
        total += len(rows)
    g.components()
    return total


def component_table(g: Graph, water, top: int = 40) -> list[dict]:
    lab = g.comp
    n = np.bincount(lab)
    length = np.bincount(lab[g.eu], weights=g.elen, minlength=len(n))
    main_nodes = np.where(lab == g.main)[0]
    tree = cKDTree(g.xy[main_nodes])
    rows = []
    for c in np.argsort(-length)[:top]:
        ii = np.where(lab == c)[0]
        cx, cy = g.xy[ii].mean(0)
        row = {"comp": int(c), "nodes": int(n[c]), "road_km": round(float(length[c]) / 1000, 2),
               "centre": [round(float(cx), 1), round(float(cy), 1)], "main": bool(c == g.main)}
        if c != g.main:
            d, j = tree.query(g.xy[ii], k=1)
            z = int(np.argmin(d))
            row["gap_m"] = round(float(d[z]) * U)
            row["gap_wet_m"] = round(water.wet_units(g.xy[ii[z]], g.xy[main_nodes[j[z]]]) * U)
            row["likely_island"] = row["gap_wet_m"] > 30
        rows.append(row)
    return rows


def auto_overpasses(g: Graph, radius: float) -> list:
    """Decide the flagged crossings. The data has no heights, so this is an inference:
    where ramps (roads that meet a highway at a shallow angle) are near, the highway is
    grade separated and the crossing road passes over or under it."""
    ramps = []
    for l in g.links:
        if l["type"] != "snap":
            continue
        dv = g.end_dir.get(l["a"])
        hv = _highway_dir(g, l["b"]) if l["b"] not in g.road_ends else None
        if dv and hv and abs(dv[0] * hv[0] + dv[1] * hv[1]) > math.cos(math.radians(40)):
            ramps.append(g.xy[l["b"]])
    flagged = [l for l in g.links if any("overpass" in r for r in l["review"])]
    if not ramps or not flagged:
        return []
    t = cKDTree(ramps)
    out = []
    for l in flagged:
        q = g.xy[l["b"]]
        if t.query(q)[0] <= radius and all(math.dist(q, p) > 0.8 for p in out):
            out.append([float(q[0]), float(q[1])])
    return out


def apply_overrides(g: Graph, ov: dict, near: float = 0.4) -> dict:
    """Manual fixes keyed by map coordinates (node ids change between builds).
    junction:    [x, y] at a highway crossing: keep it as a junction.
    overpass:    [x, y] at a highway crossing: drop the snaps there onto the highway and
                 join the two road ends to each other instead (a bridge or tunnel).
    remove_link: [x, y] near the middle of an added link: delete it.
    add_link:    [x1, y1, x2, y2]: join the nearest nodes (driveable, gap speed).
    """
    done = {"overpass": 0, "remove_link": 0, "add_link": 0, "not_found": []}
    tree = cKDTree(g.xy)
    kill = set()

    def mid(l):
        return (g.xy[l["a"]] + g.xy[l["b"]]) / 2

    for q in ov.get("remove_link", []):
        hits = [i for i, l in enumerate(g.links) if math.dist(mid(l), q) <= near and i not in kill]
        if not hits:
            done["not_found"].append(["remove_link", q]); continue
        i = min(hits, key=lambda i: math.dist(mid(g.links[i]), q))
        kill.add(i); g.links[i]["override"] = "removed"; done["remove_link"] += 1
    rows = []
    for q in ov.get("overpass", []):
        hits = [i for i, l in enumerate(g.links) if l["type"] == "snap" and i not in kill
                and math.dist(g.xy[l["b"]], q) <= near * 2 and any("overpass" in r for r in l["review"])]
        if len(hits) < 2:
            done["not_found"].append(["overpass", q]); continue
        hits = sorted(hits, key=lambda i: math.dist(g.xy[g.links[i]["b"]], q))[:2]
        a, b = g.links[hits[0]]["a"], g.links[hits[1]]["a"]
        for i in hits:
            kill.add(i); g.links[i]["override"] = "removed (overpass)"
        d = math.dist(g.xy[a], g.xy[b]) * U
        rows.append((a, b, d, K_SNAP))
        g.links.append({"type": "snap", "a": int(a), "b": int(b), "m": round(d, 1), "wet_m": 0.0,
                        "review": [], "override": "overpass bridge"})
        done["overpass"] += 1
    for q in ov.get("add_link", []):
        _, a = tree.query(q[:2]); _, b = tree.query(q[2:4])
        d = math.dist(g.xy[a], g.xy[b]) * U
        rows.append((int(a), int(b), d, K_GAP))
        g.links.append({"type": "gap", "a": int(a), "b": int(b), "m": round(d, 1), "wet_m": 0.0,
                        "review": [], "override": "added"})
        done["add_link"] += 1
    if kill:
        bad = {(g.links[i]["a"], g.links[i]["b"]) for i in kill}
        bad |= {(b, a) for a, b in bad}
        keep = np.array([not (k >= K_SNAP and (u, v) in bad) for u, v, k in zip(g.eu, g.ev, g.ekind)])
        g.eu, g.ev, g.elen, g.ekind = g.eu[keep], g.ev[keep], g.elen[keep], g.ekind[keep]
    _add_edges(g, rows)
    g.components()
    return done


def build_graph(features, water, gcfg: dict, overrides: dict | None = None) -> Graph:
    g = build_base(features, gcfg["densify_units"])
    g.stats = {"nodes": len(g.xy), "road_edges": int(len(g.eu))}
    g.components()
    g.stats["components_before"] = int(g.comp.max() + 1)
    g.stats["main_share_before"] = float(np.mean(g.comp == g.main))
    g.stats["snap_links"] = snap_ends(g, gcfg["snap_end_units"], water)
    g.components()
    g.stats["components_after_snap"] = int(g.comp.max() + 1)
    g.stats["main_share_after_snap"] = float(np.mean(g.comp == g.main))
    g.stats["gap_links"] = link_gaps(g, water, gcfg["gap_max_units"], gcfg["gap_max_wet_m"],
                                     gcfg["gap_min_component_nodes"], gcfg["gap_report_max_units"])
    ov = dict(overrides or {})
    junction = ov.get("junction", [])
    auto = [q for q in auto_overpasses(g, gcfg.get("ramp_search_units", 0))
            if all(math.dist(q, j) > 1 for j in junction + ov.get("overpass", []))]
    ov["overpass"] = ov.get("overpass", []) + auto
    g.stats["crossings_flagged"] = sum(any("overpass" in r for r in l["review"]) for l in g.links) // 2
    g.stats["overrides"] = apply_overrides(g, ov)
    g.stats["components_final"] = int(g.comp.max() + 1)
    g.stats["main_share_final"] = float(np.mean(g.comp == g.main))
    g.stats["links_to_review"] = sum(1 for l in g.links if l["review"] and not l.get("override"))
    return g


def save(g: Graph, path):
    np.savez_compressed(path, xy=g.xy.astype(np.float32), eu=g.eu.astype(np.int32), ev=g.ev.astype(np.int32),
                        elen=g.elen.astype(np.float32), ekind=g.ekind, comp=g.comp.astype(np.int32),
                        main=np.int32(g.main))
