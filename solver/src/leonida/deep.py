"""Deep plans: many seeds in parallel, rounds with checkpoints, resumable.

Every round starts from the best route so far and from scratch, writes a checkpoint and
can be stopped with Ctrl+C. Results are the best found, never claimed to be optimal.
"""
import itertools
import json
import time
from concurrent.futures import ThreadPoolExecutor

from . import paths, plan

LIMITS = {"quick": 20, "good": 120, "long": 1800, "overnight": 8 * 3600}
CPUS = max(1, (plan.os.cpu_count() or 2) - 2)


def presets(data) -> dict:
    now = plan.default_cats(data)
    P = {"everything": {"label": "Everything you need", "cats": now},
         "calm": {"label": "Calm collecting run", "cats": now & {"cards", "flamingos", "waink", "reading", "styles", "playlists",
                                                                  "meditations", "hoops"}}}
    for c in ("flamingos", "waink", "reading", "styles", "hoops", "stunts", "drones"):
        P[c] = {"label": data["cats"][c]["label"], "cats": {c}}
    return P


def rank_sets(data, secs=2.0, final_s=20.0, log=print) -> dict:
    """Time for each set alone, then the best 15 of 18 inside the full route.

    A set with a card that has no known spot cannot be finished, so it is always skipped.
    20 combinations get a full solve: the best 10 by time alone (the 15 fastest sets come first)
    and the best 10 by what a set adds to the full route. The fastest full route wins."""
    path = paths.BUILD / "plans" / "sets.json"
    sets = [s["id"] for s in data["card_sets"]]
    lacking = {s["id"]: s["missing"] for s in data["card_sets"] if s["missing"]}
    can = [s for s in sets if s not in lacking]
    need = next(c["need"] for c in data["cats"].values() if c.get("class") == "card_sets")
    if len(can) < need:
        raise SystemExit(f"only {len(can)} card sets can be finished, {need} are needed")
    base = plan.default_cats(data)

    def solve(ss, t, seed=1, init=None, cats=None):
        o = plan.Options(cats=cats or base, sets=list(ss))
        return plan.search(data, plan.prepare(data, o), o, secs=t, threads=1, seeds=1, seed=seed, init=init, t0=15 if init else 40)

    with ThreadPoolExecutor(CPUS) as ex:
        alone = dict(zip(sets, ex.map(lambda s: solve([s], secs, cats={"cards"})["total"], sets)))
        whole = min(ex.map(lambda k: solve(can, final_s, seed=k), range(1, CPUS + 1)), key=lambda r: r["total"])
        less = ex.map(lambda s: solve([x for x in can if x != s], final_s, init=whole["order"]), can)
        adds = {s: whole["total"] - r["total"] for s, r in zip(can, less)}
        combos = list(itertools.combinations(can, need))
        by_alone, by_adds = (sorted(combos, key=lambda c, v=v: sum(v[s] for s in c)) for v in (alone, adds))
        tried = list(dict.fromkeys(by_alone[:10] + by_adds))[:20]
        jobs = [(i, k) for i in range(len(tried)) for k in range(3)]
        done = list(ex.map(lambda j: solve(tried[j[0]], final_s, seed=j[1] + 1, init=whole["order"] if j[1] else None), jobs))
        total = {}
        for (i, _), r in zip(jobs, done):
            if i not in total or r["total"] < total[i]["total"]:
                total[i] = r
        # the leaders are close together: search them longer before choosing
        lead = sorted(total, key=lambda i: total[i]["total"])[:5]
        jobs = [(i, k) for i in lead for k in range(max(2, CPUS // 5 * 2))]
        for (i, _), r in zip(jobs, ex.map(lambda j: solve(tried[j[0]], final_s * 1.5, seed=j[1] + 9, init=total[j[0]]["order"]), jobs)):
            if r["total"] < total[i]["total"]:
                total[i] = r
    order = sorted(total, key=lambda i: total[i]["total"])
    skip = lambda i: [s for s in sets if s not in tried[i]]
    out = {"alone_s": alone, "adds_s": adds, "skip": skip(order[0]), "chosen": list(tried[order[0]]), "cards_without_spot": lacking,
           "fastest_alone": {"skip": skip(0), "total_s": total[0]["total"]}, "tried": [{"skip": skip(i), "total_s": total[i]["total"]} for i in order]}
    for t in out["tried"]:
        log(f"{t['total_s'] / 60:7.1f} min without {', '.join(t['skip'])}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, indent=1))
    return out


def run(data, name: str, label: str, o: plan.Options, budget: float, log=print, stop=None) -> dict:
    prob = plan.prepare(data, o)
    path = paths.BUILD / "plans" / f"{name}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    key = {"cats": sorted(o.cats), "sets": sorted(o.sets or []), "ids": len(prob["tasks"]), "need": sum(prob["need"].values()),
           "matrix": round(float(data["T"].sum()), 0)}
    old = plan.saved_plan(name)
    best = old if old and old.get("key") == key else None
    if best:
        log(f"{name}: resuming from {best['total'] / 60:.1f} min")
    t0, k = time.time(), (best or {}).get("rounds", 0)
    per = min(60.0, max(1.0, budget / 4))
    if best is None and old:
        start = old["order"]  # another matrix or set of targets, but still a good first guess
    else:
        start = None
    try:
        while time.time() - t0 < budget - 0.5 or best is None:
            cold = best is None or k % 4 == 3
            r = plan.search(data, prob, o, secs=per, seed=k + 1, t0=40 if cold else (12, 5, 2)[k % 3], init=(start if k == 0 else None) if cold else best["order"])
            k += 1
            if best is None or r["total"] < best["total"] - 1e-3:
                best = {**r, "key": key, "name": name, "label": label}
            best["rounds"] = k
            path.write_text(json.dumps(best))
            log(f"{name}: round {k}, best found {best['total'] / 60:.1f} min ({len(best['order'])} stops)")
            if stop and stop():
                break
    except KeyboardInterrupt:
        log(f"{name}: stopped, checkpoint kept")
        if best is None:
            raise
    b = plan.search(data, prob, o, secs=0.2, threads=1, seeds=1, bound_s=min(20, budget / 6 + 1), t0=0.2, init=best["order"])
    if b["total"] <= best["total"]:
        best.update({x: b[x] for x in ("order", "total", "stops")})
    if b["bound"]:
        travel = best["total"] - best["stops"]
        best["bound"] = b["bound"]
        best["order_gap"] = max(0.0, travel / max(b["bound"], 1e-9) - 1) if travel else 0.0
    assert abs(plan.cost(data, best["order"], o) - best["total"]) < 1, "route time does not add up"
    path.write_text(json.dumps(best))
    return best
