"""Which tasks may be used, which groups are still open, and calling the C++ search.

web/src/plan.ts holds the same rules for the quick replan. Keep the two in step;
tests/fixtures are solved by both.
"""
import json
import os
import subprocess
from collections import defaultdict
from dataclasses import dataclass, field

import numpy as np

from . import access, paths


@dataclass
class Options:
    cats: set                       # categories switched on
    sets: list | None = None        # chosen card sets; None = all
    done: set = field(default_factory=set)
    start: np.ndarray | None = None  # seconds from the start to every site
    end: np.ndarray | None = None
    car_only: bool = False
    taxi: bool = False


def prepare(data: dict, o: Options) -> dict:
    """Apply switches and progress. Shortfalls are reported, never hidden.

    Islands and remote areas are not blocked: the search decides trip by trip."""
    T, cats = data["T"], data["cats"]
    done_units = {t["unit"] for t in data["tasks"] if t["id"] in o.done}
    got = defaultdict(set)
    for t in data["tasks"]:
        if t["unit"] in done_units:
            got[t["group"]].add(t["unit"])
    need = {}
    for g in data["groups"]:
        if g["cat"] in o.cats and (g["set"] is None or o.sets is None or g["set"] in o.sets):
            need[g["id"]] = max(0, g["need"] - len(got[g["id"]]))
    pool = [t for t in data["tasks"] if need.get(t["group"], 0) > 0 and t["on"] and t["unit"] not in done_units
            and "dive" not in t.get("tags", ())]
    ok = [t for t in pool if t["car"]] if o.car_only else pool
    left = defaultdict(set)
    for t in ok:
        left[t["group"]].add(t["unit"])
    short = {}
    for g, n in need.items():
        miss = n - len(left[g])
        if miss > 0:
            ids = {t["id"] for t in ok}
            extra = sorted((t for t in pool if t["group"] == g and t["id"] not in ids and t["unit"] not in left[g]),
                           key=lambda t: data["sites"][t["site"]]["half"])
            short[g] = {"missing": miss, "cheapest": [t["id"] for t in extra[:miss]]}
    ok = sorted(ok, key=lambda t: t["id"])
    return {"tasks": ok, "need": need, "short": short, "kind": kinds(data["tasks"], ok, need, left, done_units)}


def kinds(tasks, ok, need, left, done_units) -> dict:
    """needed: the target cannot be reached without it. replaceable: it counts, another could be used.
    not_needed: the target is met, or nothing asks for it (a card of a set that is not collected)."""
    spots = defaultdict(int)
    for t in ok:
        spots[t["unit"]] += 1
    usable = {t["id"] for t in ok}
    out = {}
    for t in tasks:
        n = need.get(t["group"], 0)
        if t["id"] not in usable or t["unit"] in done_units or n <= 0:
            out[t["id"]] = "not_needed"
        else:
            out[t["id"]] = "needed" if len(left[t["group"]]) <= n and spots[t["unit"]] == 1 else "replaceable"
    return out


def areas(tasks, T, most=60) -> list[list[int]]:
    """Islands and remote areas: groups of tasks the search may add or drop as one trip.

    Off-road tasks close to each other form a trip (an island). Any tasks far from everything
    else form a remote area, also when a road leads there. web/src/plan.ts does the same."""
    if not tasks:
        return []
    by = defaultdict(list)
    for i, t in enumerate(tasks):
        by[t["site"]].append(i)
    sites = sorted(by)
    off = [s for s in sites if any(tasks[i]["off"] for i in by[s])]
    found = {}

    def linked(ss, limit, least):
        left = dict.fromkeys(ss)
        while left:
            q = [next(iter(left))]
            del left[q[0]]
            for a in q:
                for b in [b for b in left if T[a, b] <= limit]:
                    del left[b]
                    q.append(b)
            m = sorted(i for s in q for i in by[s])
            if least <= len(m) <= most and len(m) < len(tasks):
                found.setdefault(tuple(m))
    for limit in (40, 90):
        linked(off, limit, 1)
    for limit in (60, 100, 150, 240):
        linked(sites, limit, 2)
    return [list(m) for m in found]


def with_taxi(data, cost):
    half = np.array([s["half"] for s in data["sites"]])
    jump = cost["taxi_flat_s"] + cost["taxi_get_car_s"]
    return np.minimum(data["T"], jump + half[:, None] + half[None]).astype(np.float32)


def search(data, prob, o: Options, secs=5.0, seeds=None, threads=None, seed=1, bound_s=0.0, t0=40.0, init=None,
           matrix_path=None) -> dict:
    """Best route found for a prepared problem."""
    tasks = prob["tasks"]
    threads = threads or max(1, (os.cpu_count() or 2) - 2)
    seeds = seeds or threads
    if not tasks:
        return {"order": [], "total": 0.0, "stops": 0.0, "bound": None, "spread": [0.0], "short": prob["short"]}
    groups = sorted({t["group"] for t in tasks})
    units = sorted({t["unit"] for t in tasks})
    gi, ui = {g: i for i, g in enumerate(groups)}, {u: i for i, u in enumerate(units)}
    T = data["T"]
    trips = areas(tasks, T)
    S = len(data["sites"])
    st = o.start if o.start is not None else np.zeros(S)
    en = o.end if o.end is not None else np.zeros(S)
    pos = {t["id"]: i for i, t in enumerate(tasks)}
    ini = [pos[i] for i in (init or []) if i in pos]
    L = [f"{S} {len(tasks)} {len(groups)} {len(units)} {len(trips)} {secs} {bound_s} {t0} {seeds} {threads} {seed} {len(ini)}",
         " ".join(str(prob["need"][g]) for g in groups)]
    L += [f"{t['site']} {t['stop']} {gi[t['group']]} {ui[t['unit']]} {st[t['site']]:.3f} {en[t['site']]:.3f}"
          for i, t in enumerate(tasks)]
    L += [f"{len(m)} " + " ".join(map(str, m)) for m in trips]
    L.append(" ".join(map(str, ini)))
    r = subprocess.run([access.binary("search"), str(matrix_path or paths.BUILD / "matrix.f32")], input="\n".join(L),
                       capture_output=True, text=True, check=True).stdout.split()
    k = int(r[4])
    chosen = [tasks[int(i)] for i in r[6 + k:]]
    check(chosen, prob)
    return {"order": [t["id"] for t in chosen], "total": float(r[0]), "stops": float(r[1]),
            "bound": float(r[2]) if float(r[2]) >= 0 else None, "moves": int(r[3]),
            "spread": [float(x) for x in r[5:5 + k]], "short": prob["short"]}


def check(chosen, prob):
    """Every target is met exactly (or as far as spots exist), and nothing is counted twice."""
    have, there = defaultdict(set), defaultdict(set)
    for t in chosen:
        have[t["group"]].add(t["unit"])
    for t in prob["tasks"]:
        there[t["group"]].add(t["unit"])
    assert len(chosen) == sum(map(len, have.values())), "a thing is in the route twice"
    bad = {g: (len(have[g]), n) for g, n in prob["need"].items() if len(have[g]) != min(n, len(there[g]))}
    assert not bad, f"targets missed: {bad}"


def cost(data, order, o: Options) -> float:
    """Independent check of a route's time."""
    by = {t["id"]: t for t in data["tasks"]}
    s = [by[i]["site"] for i in order]
    if not s:
        return 0.0
    c = sum(float(data["T"][a, b]) for a, b in zip(s, s[1:])) + sum(by[i]["stop"] for i in order)
    return c + (float(o.start[s[0]]) if o.start is not None else 0) + (float(o.end[s[-1]]) if o.end is not None else 0)


def default_cats(data, available_only=True) -> set:
    return {c for c, v in data["cats"].items() if v.get("enabled", True) and not v.get("bonus")
            and (v.get("available_now", True) or not available_only)}


def saved_plan(name: str) -> dict | None:
    p = paths.BUILD / "plans" / f"{name}.json"
    return json.loads(p.read_text()) if p.exists() else None
