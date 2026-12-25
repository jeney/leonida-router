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
         "everything-trips": {"label": "Everything you need, off-road trips allowed", "cats": now, "optional_trips": True},
         "calm": {"label": "Calm collecting run", "cats": now & {"cards", "flamingos", "waink", "reading", "styles", "playlists",
                                                                  "meditations", "hoops"}}}
    for c in ("flamingos", "waink", "reading", "styles", "hoops", "stunts", "drones"):
        P[c] = {"label": data["cats"][c]["label"], "cats": {c}}
    return P


def rank_sets(data, secs=2.0, final_s=14.0) -> dict:
    """Time to finish each set alone, and the best 15 of 18 as one combined route.

    A set with a card that has no known spot cannot be finished, so it is skipped first."""
    path = paths.BUILD / "plans" / "sets.json"
    sets = [s["id"] for s in data["card_sets"]]
    lacking = {s["id"]: s["missing"] for s in data["card_sets"] if s["missing"]}
    base = plan.default_cats(data)

    def solve(ss, t, seed=1, init=None, cats=None):
        o = plan.Options(cats=cats or base, sets=list(ss))
        return plan.search(data, plan.prepare(data, o), o, secs=t, threads=1, seeds=1, seed=seed, init=init)

    with ThreadPoolExecutor(CPUS) as ex:
        alone = dict(zip(sets, ex.map(lambda s: solve([s], secs, cats={"cards"})["total"], sets)))
        forced = tuple(sorted(lacking, key=lambda s: -lacking[s])[:3])
        rest = [s for s in sets if s not in forced]
        combos = [forced + c for c in itertools.combinations(rest, 3 - len(forced))]
        if len(combos) > 20:  # estimate first, solve the best 20 properly
            est = lambda c: sum(alone[s] for s in c)
            combos = sorted(combos, key=est, reverse=True)[:20]
        kept = lambda c: [s for s in sets if s not in c]
        first = list(ex.map(lambda c: solve(kept(c), final_s), combos))
        top = sorted(range(len(combos)), key=lambda i: first[i]["total"])[:4]
        jobs = [(i, k) for i in top for k in range(max(1, CPUS // 4))]
        again = list(ex.map(lambda j: (j[0], solve(kept(combos[j[0]]), final_s, seed=j[1] + 2)), jobs))
    total = {i: r["total"] for i, r in enumerate(first)}
    for i, r in again:
        total[i] = min(total[i], r["total"])
    order = sorted(total, key=total.get)
    out = {"alone_s": alone, "skip": list(combos[order[0]]), "chosen": kept(combos[order[0]]), "cards_without_spot": lacking,
           "tried": [{"skip": list(combos[i]), "total_s": total[i]} for i in order]}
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
    try:
        while time.time() - t0 < budget - 0.5 or best is None:
            cold = best is None or k % 4 == 3
            r = plan.search(data, prob, o, secs=per, seed=k + 1, t0=40 if cold else 12, init=None if cold else best["order"])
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
