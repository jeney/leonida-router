"""Shared cases for the Python and TypeScript planners. Run after build-data and publish."""
import hashlib
import json

import island_cases

from leonida import build, paths, plan, position, scope

d = build.load()
cfg = scope.load_config()
chosen = plan.saved_plan("sets")["chosen"]
base = plan.default_cats(d)
by = {}
for t in d["tasks"]:
    by.setdefault(t["cat"], []).append(t["id"])
some = [i for c in ("cards", "flamingos", "hoops", "reading") for i in by[c][::3]]
CASES = {
    "flamingos": dict(cats={"flamingos"}),
    "flamingos-car": dict(cats={"flamingos"}, car_only=True),
    "hoops-from-key-lento": dict(cats={"hoops"}, start=(437.0, 700.4)),
    "one-set": dict(cats={"cards"}, sets=["backyard-wrestling"]),
    "everything": dict(cats=base, sets=chosen),
    "everything-after-progress": dict(cats=base | {"stickups"}, sets=chosen, done=set(some), start=(305.8, 379.8)),
}
out = []
for name, c in CASES.items():
    st = c.pop("start", None)
    c.setdefault("sets", [s["id"] for s in d["card_sets"]])
    o = plan.Options(**c, start=position.from_point(d, *st, cfg) if st else None)
    p = plan.prepare(d, o)
    r = plan.search(d, p, o, secs=4 if len(p["tasks"]) > 500 else 1.5)
    ids = [t["id"] for t in p["tasks"]]
    out.append({"name": name, "cats": sorted(o.cats), "sets": o.sets, "done": sorted(o.done), "car_only": o.car_only,
                "start": st and {"x": st[0], "y": st[1]}, "pool": len(ids), "pool_sha": hashlib.sha256("\n".join(ids).encode()).hexdigest(),
                "short": {k: v["missing"] for k, v in p["short"].items()}, "deep_s": round(r["total"], 1), "stops_s": round(r["stops"], 1)})
(paths.ROOT / "web" / "tests" / "fixtures.json").write_text(json.dumps(out, indent=1))

(paths.ROOT / "web" / "tests" / "islands.json").write_text(json.dumps(
    [{**{k: c[k] for k in ("name", "ids", "group", "need", "far", "goes", "avoids", "stop")}, "T": c["T"].round(4).tolist(), "best": round(island_cases.brute(c), 3)} for c in island_cases.CASES]))
