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
    optional_trips: bool = False
    nearby_s: float = 60
    taxi: bool = False


def prepare(data: dict, o: Options) -> dict:
    """Apply switches, progress and the off-road rule. Shortfalls are reported, never hidden."""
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
    units = defaultdict(set)
    for t in pool:
        units[t["group"]].add(t["unit"])
    places = defaultdict(int)
    for t in pool:
        places[t["unit"]] += 1
    if o.car_only:
        ok = [t for t in pool if t["car"]]
    elif o.optional_trips:
        ok = pool
    else:
        # Off-road rule: an off-road quota item needs a mandatory stop on the same trip.
        def must(t):
            return len(units[t["group"]]) <= need[t["group"]] or cats[t["cat"]]["class"] in ("card_sets", "mandatory_after_choice")
        def forced(t):  # must be done, and there is no spot for it on the road
            return must(t) and not any(u["unit"] == t["unit"] and not u["off"] for u in pool)
        ok = [t for t in pool if not t["off"] or forced(t)]
        have = {t["id"] for t in ok}
        anchors = {t["site"] for t in ok if t["off"]}
        rest = [t for t in pool if t["id"] not in have]
        grew = True
        while grew and anchors:
            grew = False
            a = np.fromiter(anchors, int)
            for t in list(rest):
                if 2 * float(T[t["site"], a].min()) + t["stop"] <= o.nearby_s:
                    ok.append(t); rest.remove(t); anchors.add(t["site"]); grew = True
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
    ok.sort(key=lambda t: t["id"])
    return {"tasks": ok, "need": need, "short": short}


def _clusters(tasks, T):
    """Off-road tasks that belong to one trip (within 90 s of each other)."""
    clu = [-1] * len(tasks)
    off = [i for i, t in enumerate(tasks) if t["off"]]
    n = 0
    for i in off:
        if clu[i] >= 0:
            continue
        stack, clu[i] = [i], n
        while stack:
            a = stack.pop()
            for b in off:
                if clu[b] < 0 and T[tasks[a]["site"], tasks[b]["site"]] <= 90:
                    clu[b] = n
                    stack.append(b)
        n += 1
    return clu, n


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
    clu, nc = _clusters(tasks, T)
    S = len(data["sites"])
    st = o.start if o.start is not None else np.zeros(S)
    en = o.end if o.end is not None else np.zeros(S)
    pos = {t["id"]: i for i, t in enumerate(tasks)}
    ini = [pos[i] for i in (init or []) if i in pos]
    L = [f"{S} {len(tasks)} {len(groups)} {len(units)} {nc} {secs} {bound_s} {t0} {seeds} {threads} {seed} {len(ini)}",
         " ".join(str(prob["need"][g]) for g in groups)]
    L += [f"{t['site']} {t['stop']} {gi[t['group']]} {ui[t['unit']]} {clu[i]} {st[t['site']]:.3f} {en[t['site']]:.3f}"
          for i, t in enumerate(tasks)]
    L.append(" ".join(map(str, ini)))
    r = subprocess.run([access.binary("search"), str(matrix_path or paths.BUILD / "matrix.f32")], input="\n".join(L),
                       capture_output=True, text=True, check=True).stdout.split()
    k = int(r[4])
    return {"order": [tasks[int(i)]["id"] for i in r[6 + k:]], "total": float(r[0]), "stops": float(r[1]),
            "bound": float(r[2]) if float(r[2]) >= 0 else None, "moves": int(r[3]),
            "spread": [float(x) for x in r[5:5 + k]], "short": prob["short"]}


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
