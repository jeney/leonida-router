"""Search, quotas, the off-road rule and replanning."""
import itertools

import numpy as np
import pytest

from leonida import build, paths, plan


def world(xy, groups, need, stop=0, units=None, off=(), cls=None, mandatory=()):
    """Tiny data set: tasks at xy, straight-line times."""
    xy = np.array(xy, float)
    T = np.linalg.norm(xy[:, None] - xy[None], axis=2).astype(np.float32)
    cats = {g: {"class": (cls or {}).get(g, "quota")} for g in need}
    tasks = [{"id": f"t{i}", "cat": g, "group": g, "unit": (units or {}).get(i, f"t{i}"), "stop": stop, "site": i, "off": i in off,
              "car": i not in off, "on": True} for i, g in enumerate(groups)]
    return {"T": T, "cats": cats, "tasks": tasks, "groups": [{"id": g, "cat": g, "set": None, "need": n} for g, n in need.items()],
            "sites": [{"half": 0}] * len(xy)}


def solve(d, tmp_path, secs=0.15, **kw):
    d["T"].tofile(tmp_path / "m.f32")
    o = plan.Options(cats=set(d["cats"]), **kw)
    p = plan.prepare(d, o)
    r = plan.search(d, p, o, secs=secs, seeds=4, threads=4, bound_s=1, matrix_path=tmp_path / "m.f32")
    assert abs(plan.cost(d, r["order"], o) - r["total"]) < 0.02
    return r


def brute(d, o):
    best = 1e18
    need = {g["id"]: g["need"] for g in d["groups"]}
    T = d["T"].astype(float)
    for sub in itertools.product(*[itertools.combinations([t for t in d["tasks"] if t["group"] == g], n) for g, n in need.items()]):
        ts = [t for s in sub for t in s]
        if len({t["unit"] for t in ts}) < len(ts):
            continue
        for q in itertools.permutations([t["site"] for t in ts]):
            c = sum(T[a, b] for a, b in zip(q, q[1:])) + sum(t["stop"] for t in ts)
            if o.start is not None:
                c += o.start[q[0]]
            best = min(best, c)
    return best


@pytest.mark.parametrize("seed", range(8))
def test_equals_brute_force(seed, tmp_path):
    R = np.random.default_rng(seed)
    n = 9
    g = ["a"] * 5 + ["b"] * 4
    d = world(R.uniform(0, 1000, (n, 2)), g, {"a": 3, "b": 3}, stop=7, units={0: "same", 1: "same"} if seed % 2 else None)
    o = plan.Options(cats={"a", "b"}, start=R.uniform(0, 500, n) if seed > 3 else None)
    r = solve(d, tmp_path, start=o.start)
    assert r["total"] == pytest.approx(brute(d, o), abs=0.05)
    assert r["bound"] <= r["total"] - r["stops"] + 0.05


def test_quota_not_slower_than_all_and_free_start_not_slower(tmp_path):
    xy = np.random.default_rng(3).uniform(0, 1000, (40, 2))
    part, full = (solve(world(xy, ["a"] * 40, {"a": k}), tmp_path) for k in (25, 40))
    assert part["total"] <= full["total"]
    start = np.linalg.norm(xy - [0, 0], axis=1)
    assert part["total"] <= solve(world(xy, ["a"] * 40, {"a": 25}), tmp_path, start=start)["total"]


def test_impossible_quota_is_reported_not_lowered(tmp_path):
    r = solve(world([[0, 0], [1, 0], [5, 5]], ["a"] * 3, {"a": 5}), tmp_path)
    assert r["short"]["a"]["missing"] == 2 and len(r["order"]) == 3


# off-road: 0 is mandatory on an island, 1 beside it, 2-4 on another island, 5-9 on the road
OFF = [[0, 500], [5, 500], [500, 0], [502, 0], [504, 0]] + [[1000 + 90 * i, 1000] for i in range(5)]


def test_optional_point_needs_a_mandatory_trip(tmp_path):
    d = world(OFF, ["m"] + ["q"] * 9, {"m": 1, "q": 4}, off=range(5))
    r = solve(d, tmp_path)
    assert "t0" in r["order"] and "t1" in r["order"]
    assert not {"t2", "t3", "t4"} & set(r["order"])
    assert "t1" not in solve(world(OFF, ["m"] + ["q"] * 9, {"m": 1, "q": 4}, off=range(5)), tmp_path, car_only=True)["order"]


def test_bundle_taken_as_a_group_when_trips_allowed(tmp_path):
    xy = [[600, 0], [601, 0], [602, 0], [0, 0], [0, 400], [0, 800], [0, 1200]]
    d = world(xy, ["q"] * 7, {"q": 4}, off=range(3))
    r = solve(d, tmp_path, optional_trips=True)
    assert {"t0", "t1", "t2"} <= set(r["order"])


BUILT = paths.BUILD / "data.pkl"


@pytest.fixture(scope="module")
def data():
    return build.load()


@pytest.mark.skipif(not BUILT.exists(), reason="build-data not run")
class TestReal:

    def test_scope_and_matrix(self, data):
        out = {"underwater", "treasure", "doubloon", "bridge", "knife", "event", "easteregg", "vehicle", "weapon", "hunting"}
        assert not [p for p in data["points"] if p["kind"] in out or "dive" in p["tags"]]
        T = data["T"]
        assert np.isfinite(T).all() and (T == T.T).all() and (np.diag(T) == 0).all()

    def test_chase_replan(self, data):
        """Tick a card, a flamingo and a robbery, continue from another county."""
        cats = plan.default_cats(data) | {"stickups"}
        done = {next(t["id"] for t in data["tasks"] if t["cat"] == c) for c in ("cards", "flamingos", "stickups")}
        far = max(range(len(data["sites"])), key=lambda s: data["T"][data["tasks"][0]["site"], s])
        o = plan.Options(cats=cats, done=done, start=data["T"][far])
        p = plan.prepare(data, o)
        r = plan.search(data, p, o, secs=2)
        assert not done & set(r["order"])
        site = {t["id"]: t["site"] for t in data["tasks"]}
        near = np.quantile([data["T"][far, t["site"]] for t in p["tasks"]], 0.05)
        assert data["T"][far, site[r["order"][0]]] <= near  # starts among the nearest 5% of stops
        need = sum(p["need"].values()) - sum(v["missing"] for v in r["short"].values())
        assert len(r["order"]) == need
        units = {t["id"]: t["unit"] for t in data["tasks"]}
        assert len({units[i] for i in r["order"]}) == need  # never two spots of one thing

    def test_car_only_and_off_switches(self, data):
        o = plan.Options(cats={"flamingos"}, car_only=True)
        p = plan.prepare(data, o)
        assert all(t["car"] and t["cat"] == "flamingos" for t in p["tasks"])
        assert p["short"]["flamingos"]["missing"] > 0 and p["short"]["flamingos"]["cheapest"]


def test_boats_start_at_a_known_pickup_and_robberies_are_on():
    from leonida import access, build, plan
    d, boats = build.load(), access.load_boats()
    wet = [s for s in d["sites"] if s["mode"] == "boat"]
    assert wet and all(0 <= s["pickup"] < len(boats) for s in wet)
    for s in wet:
        b = boats[s["pickup"]]
        gap = min(((s["way"] - [b["x"], b["y"]]) ** 2).sum(1)) ** .5
        assert gap < 4, "the way passes the place where the boat lies"
        assert abs(s["way"][-1][0] - s["x"]) < .5 and abs(s["way"][-1][1] - s["y"]) < .5
    on = plan.default_cats(d)
    assert {"bank_jobs", "bank_vaults", "stickups", "smash", "payday", "gangs"} <= on and "target_decks" not in on
