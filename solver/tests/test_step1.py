"""Step 1 tests: scope filter, dedupe, graph linking, and the built output."""
import json
import math

import numpy as np
import pytest

from leonida import cards, dedupe, geo, graph, paths, scope

CFG = scope.load_config()


def pin(id, kind, type, x, y, name="", desc=""):
    return {"id": id, "kind": kind, "type": type, "x": x, "y": y, "name": name, "description": desc}


# ---------- scope ----------

def test_excluded_kinds_never_kept():
    raw = [pin("a", k, "T", 1, 1) for k in
           ["vehicle", "underwater", "treasure", "doubloon", "bridge", "knife", "event", "easteregg", "weapon", "hunting"]]
    raw += [pin("p", "basejump", "Parachuting", 1, 1), pin("s", "fence", "Pay 'n' Spray", 1, 1)]
    kept, _ = scope.filter_scope(raw, CFG)
    assert kept == []


def test_robbery_descriptions_dropped_and_story_scrubbed():
    raw = [pin("b", "bank", "Bank", 1, 1, "Some Bank", "Has a vault. Opens after mission X."),
           pin("f", "flamingo", "Cocaine Flamingo", 1, 1, "", "On the roof. Unlocks in chapter 4.")]
    kept, _ = scope.filter_scope(raw, CFG)
    b, f = kept
    assert b["description"] == "" and b["flags"].get("large_bank")
    assert set(b["cats"]) == {"bank_jobs", "bank_vaults"}
    assert f["description"] == "On the roof."


def test_military_from_description_not_name():
    raw = [pin("m", "magazine", "Magazine", 1, 1, "A Military Memoir", ""),
           pin("n", "magazine", "Magazine", 2, 2, "Plain", "Inside the military base.")]
    kept, _ = scope.filter_scope(raw, CFG)
    assert not kept[0]["flags"].get("military_suggested")
    assert kept[1]["flags"].get("military_suggested")


# ---------- dedupe ----------

def _scoped(raw):
    return scope.filter_scope(raw, CFG)[0]


def test_generic_flamingo_pins_merge_within_radius():
    raw = [pin("f1", "flamingo", "Cocaine Flamingo", 300, 300, "Cocaine Flamingo"),
           pin("f2", "flamingo", "Cocaine Flamingo", 300.2, 300, "Cocaine Flamingo"),
           pin("f3", "flamingo", "Cocaine Flamingo", 305, 300, "Cocaine Flamingo")]
    out, _ = dedupe.dedupe(_scoped(raw), {"flamingos": 0.3})
    assert len(out) == 2
    assert sorted(out[0]["sources"]) == ["f1", "f2"]


def _card(id, name, x):
    return pin(id, "card", "Backyard Wrestling card", x, 300, f"Backyard Wrestling card: {name}")


def test_card_pins_become_cards():
    """Same person = alternative spots; spelling variants join; three colours = three cards."""
    pts = _scoped([_card("c1", "Katie K", 300), _card("c2", "Katie K (Standard)", 340), _card("c3", "L.Heavy", 310),
                   _card("c4", "L. Heavy (Standard)", 320)])
    cat = {"id": "cards", "sets": {"Backyard Wrestling card": {"name": "BW", "size": 2, "persons": 2, "triples": 0}}}
    groups, rep = cards.assign(pts, cat)
    assert rep[0]["cards_found"] == 2 and len(groups) == 2
    u = {p["id"]: p["unit"] for p in pts}
    assert u["c1"] == u["c2"] != u["c3"] == u["c4"]
    pts = _scoped([_card("a", "Bo (Gold)", 1), _card("b", "Bo (Silver)", 2), _card("c", "Bo", 3), _card("d", "Bo", 4), _card("e", "Al", 5)])
    cat["sets"]["Backyard Wrestling card"].update(size=4, triples=1)
    groups, rep = cards.assign(pts, cat)
    assert rep[0]["cards_found"] == 4 and rep[0]["missing"] == 0


def test_named_things_far_apart_are_kept():
    raw = [pin("h1", "hoop", "Basketball hoop", 300, 300, "Hoop 5 - X"),
           pin("h2", "hoop", "Basketball hoop", 300.05, 300, "Hoop 6 - X"),
           pin("h3", "hoop", "Basketball hoop", 310, 300, "Hoop 5 - X")]
    out, rep = dedupe.dedupe(_scoped(raw))
    assert len(out) == 3
    assert rep["same_name_far_apart"] and rep["close_different_names"]


def test_dedupe_overrides():
    raw = [pin("w1", "watch", "Luxury Watch", 300, 300), pin("w2", "watch", "Luxury Watch", 300.05, 300),
           pin("w3", "watch", "Luxury Watch", 320, 300)]
    out, _ = dedupe.dedupe(_scoped(raw), overrides={"merge": [], "keep_apart": [["w1", "w2"]], "drop": ["w3"]})
    assert sorted(p["id"] for p in out) == ["w1", "w2"]


def test_dedupe_is_idempotent():
    raw = [pin(f"f{i}", "flamingo", "Cocaine Flamingo", 300 + (i % 3) * 0.1, 300 + i, "") for i in range(12)]
    once, _ = dedupe.dedupe(_scoped(raw), {"flamingos": 0.3})
    again = [dict(p, flags={}, cats=p["cats"]) for p in once]
    twice, _ = dedupe.dedupe(again, {"flamingos": 0.3})
    assert len(once) == len(twice)


# ---------- graph ----------

def _square_land(x0, y0, x1, y1):
    return [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]]


def _road(coords, kind="street"):
    return {"type": "Feature", "properties": {"kind": kind}, "geometry": {"type": "LineString", "coordinates": coords}}


def test_snap_joins_nearby_ends_on_land():
    water = geo.WaterMask(_square_land(0, 0, 100, 100), 4)
    roads = [_road([[10, 10], [20, 10]]), _road([[20.1, 10], [30, 10]])]
    g = graph.build_graph(roads, water, CFG["graph"])
    assert g.stats["components_final"] == 1 and g.stats["snap_links"] == 1


def test_no_link_across_water():
    land = _square_land(0, 0, 40, 100) + _square_land(45, 0, 100, 100)  # 5 units = 160 m of water
    water = geo.WaterMask(land, 4)
    roads = [_road([[10, 10], [39, 10]]), _road([[46, 10], [80, 10]])]
    g = graph.build_graph(roads, water, CFG["graph"])
    assert g.stats["components_final"] == 2
    # and a gap that is short but wet is not linked either
    land2 = _square_land(0, 0, 39.8, 100) + _square_land(40.6, 0, 100, 100)
    g2 = graph.build_graph([_road([[10, 10], [39.7, 10]]), _road([[40.7, 10], [80, 10]])],
                           geo.WaterMask(land2, 8), CFG["graph"])
    assert g2.stats["components_final"] == 2


def test_dry_gap_is_linked_and_overpass_flagged():
    water = geo.WaterMask(_square_land(0, 0, 100, 100), 4)
    roads = [_road([[10, 10], [30, 10]]), _road([[31, 10], [50, 10]])]  # 32 m dry gap
    g = graph.build_graph(roads, water, CFG["graph"])
    assert g.stats["components_final"] == 1 and g.stats["gap_links"] == 1
    # a street broken on both sides of a highway, both ends snapped onto it
    roads = [_road([[50, 0], [50, 100]], "highway"), _road([[40, 50], [49.9, 50]]), _road([[50.1, 50], [60, 50]])]
    g = graph.build_graph(roads, water, CFG["graph"])
    flagged = [l for l in g.links if any("overpass" in r for r in l["review"])]
    assert len(flagged) >= 2
    # override turns it into a bridge: the street sides join each other, not the highway
    g = graph.build_graph(roads, water, CFG["graph"], {"overpass": [[50, 50]]})
    assert g.stats["overrides"]["overpass"] == 1


# ---------- built output (run `leonida build-data` first) ----------

BUILT = paths.BUILD / "points.json"


@pytest.mark.skipif(not BUILT.exists(), reason="build-data not run")
def test_built_points_respect_scope():
    pts = json.loads(BUILT.read_text())["points"]
    out = set(CFG["excluded"]["special_transport"]) | set(CFG["excluded"]["spoiler_kinds"]) | {
        "vehicle", "weapon", "hunting", "event", "easteregg"}
    assert not [p for p in pts if p["kind"] in out]
    assert not [p for p in pts if "dive" in p["tags"]]
    assert all(p["cats"] for p in pts)
    robbery = {"gang", "bank", "payday", "smash", "store"}
    assert all(p["description"] == "" for p in pts if p["kind"] in robbery)
    assert "CC BY 4.0" in json.loads(BUILT.read_text())["attribution"]
