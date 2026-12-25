"""Small worlds with islands and a remote area by road. Solved by both planners.

Island A (closer) has a card and a flamingo, island B a hoop. The mainland has the rest."""
import itertools

import numpy as np

MAIN = [("f", 0, 0), ("f", 40, 0), ("f", 80, 0), ("h", 20, 10), ("h", 60, 10), ("h", 100, 10)]


def case(name, extra, need, goes, avoids, stops=None):
    pts = MAIN + extra
    xy = np.array([p[1:3] for p in pts], float)
    T = np.linalg.norm(xy[:, None] - xy[None], axis=2)
    ids = [f"m{i}" for i in range(len(MAIN))] + [p[3] for p in extra]
    return {"name": name, "ids": ids, "group": [p[0] for p in pts], "need": need, "T": T, "stop": [(stops or {}).get(i, 5) for i in ids],
            "far": [i >= len(MAIN) for i in range(len(pts))], "goes": goes, "avoids": avoids}


A = [("c", 50, 300, "A-card"), ("f", 55, 302, "A-flamingo")]
B = [("h", 50, -600, "B-hoop")]
CASES = [
    case("nothing needed: neither island", A + B, {"f": 3, "h": 3}, [], ["A-card", "A-flamingo", "B-hoop"]),
    case("one flamingo short: A, without the card", A + B, {"f": 4, "h": 3}, ["A-flamingo"], ["A-card", "B-hoop"]),
    case("one hoop short: B, although A is closer", A + B, {"f": 3, "h": 4}, ["B-hoop"], ["A-card", "A-flamingo"]),
    case("flamingo on A or B, nothing else there: the shorter trip", A + [("f", 50, -600, "B-flamingo")], {"f": 4, "h": 3}, ["A-flamingo"], ["B-flamingo", "A-card"]),
    case("flamingo on A or B, B also saves a far hoop: B", A + [("f", 50, -400, "B-flamingo"), ("h", 52, -402, "B-hoop"), ("h", 900, 0, "far-hoop")],
         {"f": 4, "h": 4}, ["B-flamingo", "B-hoop"], ["A-flamingo", "far-hoop", "A-card"]),
    case("card set chosen: A, and its flamingo saves a detour", A + [("f", 400, 0, "far-flamingo")] + B, {"f": 4, "h": 3, "c": 1}, ["A-card", "A-flamingo"], ["far-flamingo", "B-hoop"]),
    case("card set chosen: A, but its flamingo takes too long", A + [("f", 130, 0, "near-flamingo")], {"f": 4, "h": 3, "c": 1}, ["A-card", "near-flamingo"], ["A-flamingo"], {"A-flamingo": 200}),
    case("a whole trip replaces several cheap-looking items", [("f", 50 + i, 500, f"A{i}") for i in range(4)] + [("f", 80 + 230 * k, 0, f"road{k}") for k in range(1, 5)],
         {"f": 7, "h": 3}, ["A0", "A1", "A2", "A3"], ["road4"]),
]


def brute(c):
    """Best possible total, by trying every choice and order (dynamic programming over subsets)."""
    n, T = len(c["ids"]), c["T"]
    best = 1e18
    pick = [list(itertools.combinations([i for i in range(n) if c["group"][i] == g], k)) for g, k in c["need"].items()]
    for sel in itertools.product(*pick):
        s = [i for q in sel for i in q]
        m = len(s)
        D = T[np.ix_(s, s)]
        dp = np.full((1 << m, m), 1e18)
        for i in range(m):
            dp[1 << i, i] = 0
        for mask in range(1, 1 << m):
            for j in range(m):
                if mask >> j & 1 and mask != 1 << j:
                    dp[mask, j] = (dp[mask ^ (1 << j)] + D[:, j]).min()
        best = min(best, dp[-1].min() + sum(c["stop"][i] for i in s))
    return float(best)
