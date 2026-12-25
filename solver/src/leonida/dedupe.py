"""Merge duplicate pins. Community data has duplicates and mistakes.

Rules, inside one (kind, type) group:
  1. Same specific name and within name_radius -> same thing.
  2. A pin with a generic name within radius of any other pin -> same thing.
  3. Different specific names are never merged automatically, only reported.
Manual overrides (data/overrides/dedupe.json) win over the rules.
"""
import json
import math
import re
import unicodedata
from collections import defaultdict

import numpy as np
from scipy.spatial import cKDTree

from . import paths

DEFAULT_RADIUS = 0.15      # map units (about 5 m)
NAME_RADIUS = 1.0          # map units (about 32 m)
GENERIC_NAMES = {
    "cocaine flamingo", "luxury watch", "book swap", "unique playlist", "basketball hoop",
    "meditation spot", "target deck", "magazine", "comics", "card", "collectible card",
}


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", s.lower()).strip()


def specific_key(pin: dict) -> str | None:
    """A name that identifies one thing, or None if the name is generic."""
    name = _norm(pin.get("name", ""))
    if pin["kind"] == "card":
        if ":" in name:
            return name.split(":", 1)[1].strip() or None
        return None
    if pin["kind"] == "hoop":
        m = re.match(r"hoop (\d+)", name)
        return m.group(1) if m else None
    if pin["kind"] == "flamingo":
        return None
    base = re.sub(r"\s*\(.*?\)\s*", " ", name).strip()
    if not base or base in GENERIC_NAMES or base == _norm(pin.get("type", "")):
        return None
    return name


class _UF:
    def __init__(self, n):
        self.p = list(range(n))

    def find(self, a):
        while self.p[a] != a:
            self.p[a] = self.p[self.p[a]]
            a = self.p[a]
        return a

    def union(self, a, b):
        a, b = self.find(a), self.find(b)
        if a != b:
            self.p[max(a, b)] = min(a, b)


def load_overrides(path=None) -> dict:
    path = path or (paths.OVERRIDES / "dedupe.json")
    if not path.exists():
        return {"merge": [], "keep_apart": [], "drop": []}
    data = json.loads(path.read_text())
    return {k: data.get(k, []) for k in ("merge", "keep_apart", "drop")}


def dedupe(pins: list[dict], radius_by_cat: dict[str, float] | None = None,
           overrides: dict | None = None, position_cats: set[str] | None = None) -> tuple[list[dict], dict]:
    """position_cats: categories where names are unreliable and only distance decides."""
    radius_by_cat = radius_by_cat or {}
    position_cats = position_cats or set()
    n_in = len(pins)
    ov = overrides or {"merge": [], "keep_apart": [], "drop": []}
    drop = set(ov["drop"])
    apart = {frozenset(p) for p in ov["keep_apart"] if len(p) == 2}
    pins = sorted((p for p in pins if p["id"] not in drop), key=lambda p: p["id"])
    idx = {p["id"]: i for i, p in enumerate(pins)}
    uf = _UF(len(pins))
    notes = {"same_name_far_apart": [], "close_different_names": [], "possible_duplicates": [],
             "keep_apart_violated": [], "unknown_override_ids": [], "merged_different_names": [],
             "close_in_other_group": []}

    groups = defaultdict(list)
    for i, p in enumerate(pins):
        groups[(p["kind"], p["type"])].append(i)

    for (kind, typ), members in groups.items():
        gcats = pins[members[0]]["cats"]
        r = max([radius_by_cat.get(c, DEFAULT_RADIUS) for c in gcats] or [DEFAULT_RADIUS])
        by_position = any(c in position_cats for c in gcats)
        xy = np.array([[pins[i]["x"], pins[i]["y"]] for i in members])
        keys = [specific_key(pins[i]) for i in members]
        if by_position:
            for a, b in sorted(cKDTree(xy).query_pairs(r)):
                ia, ib = members[a], members[b]
                pair = (pins[ia]["id"], pins[ib]["id"])
                if frozenset(pair) in apart:
                    continue
                uf.union(ia, ib)
                if keys[a] and keys[b] and keys[a] != keys[b]:
                    notes["merged_different_names"].append(
                        {"ids": pair, "dist_m": round(float(math.dist(xy[a], xy[b])) * 32, 1)})
            continue
        tree = cKDTree(xy)
        for a, b in sorted(tree.query_pairs(max(NAME_RADIUS, 3 * r))):
            ia, ib = members[a], members[b]
            d = float(math.dist(xy[a], xy[b]))
            ka, kb = keys[a], keys[b]
            pair = (pins[ia]["id"], pins[ib]["id"])
            if frozenset(pair) in apart:
                continue
            if ka is not None and ka == kb and d <= NAME_RADIUS:
                uf.union(ia, ib)
            elif (ka is None or kb is None) and d <= r:
                uf.union(ia, ib)
            elif ka is not None and kb is not None and ka != kb and d <= r:
                notes["close_different_names"].append({"ids": pair, "dist_m": round(d * 32, 1)})
            elif (ka is None or kb is None) and d <= 3 * r:
                notes["possible_duplicates"].append({"ids": pair, "dist_m": round(d * 32, 1)})
        by_key = defaultdict(list)
        for m, k in zip(members, keys):
            if k is not None:
                by_key[k].append(m)
        for k, ms in by_key.items():
            for a in range(len(ms)):
                for b in range(a + 1, len(ms)):
                    d = math.dist((pins[ms[a]]["x"], pins[ms[a]]["y"]), (pins[ms[b]]["x"], pins[ms[b]]["y"]))
                    if d > NAME_RADIUS:
                        notes["same_name_far_apart"].append(
                            {"ids": (pins[ms[a]]["id"], pins[ms[b]]["id"]), "name": pins[ms[a]]["name"],
                             "dist_m": round(d * 32)})

    for grp in ov["merge"]:
        known = [g for g in grp if g in idx]
        notes["unknown_override_ids"] += [g for g in grp if g not in idx and g not in drop]
        for g in known[1:]:
            uf.union(idx[known[0]], idx[g])

    clusters = defaultdict(list)
    for i in range(len(pins)):
        clusters[uf.find(i)].append(i)

    out = []
    for root, ms in sorted(clusters.items()):
        mp = [pins[i] for i in ms]
        ids = [p["id"] for p in mp]
        for pair in apart:
            if pair <= set(ids):
                notes["keep_apart_violated"].append(sorted(pair))
        named = [p for p in mp if specific_key(p) is not None] or mp
        head = named[0]
        flags = {}
        for p in mp:
            flags.update(p.get("flags", {}))
        cats = sorted({c for p in mp for c in p["cats"]})
        out.append({
            "id": head["id"], "kind": head["kind"], "type": head["type"], "name": head.get("name", ""),
            "x": round(float(np.mean([p["x"] for p in mp])), 4),
            "y": round(float(np.mean([p["y"] for p in mp])), 4),
            "area": head.get("area"), "region": head.get("region"), "edition": head.get("edition"),
            "cats": cats, "flags": flags,
            "description": max((p.get("description", "") for p in mp), key=len),
            "sources": ids,
        })
    # same kind, different type (e.g. two card sets) on one spot: report only
    by_kind = defaultdict(list)
    for i, p in enumerate(pins):
        by_kind[p["kind"]].append(i)
    for kind, ms in by_kind.items():
        r = max(radius_by_cat.get(c, DEFAULT_RADIUS) for c in pins[ms[0]]["cats"]) if pins[ms[0]]["cats"] else DEFAULT_RADIUS
        xy = np.array([[pins[i]["x"], pins[i]["y"]] for i in ms])
        for a, b in sorted(cKDTree(xy).query_pairs(r)):
            pa, pb = pins[ms[a]], pins[ms[b]]
            if pa["type"] != pb["type"]:
                notes["close_in_other_group"].append({"ids": (pa["id"], pb["id"]), "types": (pa["type"], pb["type"]),
                                                      "dist_m": round(float(math.dist(xy[a], xy[b])) * 32, 1)})
    report = {"pins_in": n_in, "dropped_by_override": n_in - len(pins),
              "points_out": len(out), **notes}
    return out, report
