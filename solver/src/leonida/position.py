"""Seconds from any map position to every site. web/src/graph.ts does the same."""
import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra

from .access import U, speeds


def from_point(data, x, y, cfg) -> np.ndarray:
    sp, cost = speeds(cfg), cfg["cost"]
    best = None
    for a, b, ln, k, ch in data["edges"]:
        d = np.hypot(ch[:, 0] - x, ch[:, 1] - y)
        i = int(d.argmin())
        if best is None or d[i] < best[0]:
            f = i / max(1, len(ch) - 1)
            best = (float(d[i]), a, b, ln / sp[k], f)
    d, a, b, t, f = best
    m = d * U
    enter = min(m / cost["walk_mps"], cost["boat_get_s"] + m / cost["boat_mps"])
    n = len(data["nodes"])
    e = {}
    for p, q, ln, k, _ in data["edges"]:
        key = (min(p, q), max(p, q))
        e[key] = min(ln / sp[k], e.get(key, 9e9))
    arr = np.array([(p, q, w) for (p, q), w in e.items()] + [(n, a, max(1e-4, t * f)), (n, b, max(1e-4, t * (1 - f)))])
    G = csr_matrix((arr[:, 2], (arr[:, 0].astype(int), arr[:, 1].astype(int))), (n + 1, n + 1))
    D = dijkstra(G, directed=False, indices=n)
    s = data["sites"]
    out = enter + D[[data["ids"][q["node"]] for q in s]] + np.array([q["half"] for q in s])
    near = np.hypot([q["x"] - x for q in s], [q["y"] - y for q in s]) * U
    return np.where(near < 60, np.minimum(out, near / cost["walk_mps"]), out)
