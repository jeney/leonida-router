"""Turn card pins into cards.

A card is a person plus a colour variant. A set has a fixed number of people; each
has one standard card or three colour variants ("triples"). Pins of the same card are
alternative spots: collect any one.
"""
import re
from collections import Counter, defaultdict
from difflib import SequenceMatcher

from .dedupe import _norm

ALIASES = {"deep red": "red", "maroon": "red", "navy blue": "blue", "light blue": "blue", "dusty pink": "pink",
           "bright orange": "orange"}
NOT_COLOURS = {"standard", "rookie", "hotshot rookie", "signed", "primo", "underdog", ""}


def parse(name: str) -> tuple[str, str]:
    """(person key, colour). Person is '' when the pin does not say who it is."""
    n = _norm(name.split("·")[0])
    if ":" not in n:
        return "", ""
    n = n.rsplit(":", 1)[1]
    m = re.search(r"\((.*?)\)", n)
    colour = m.group(1).strip() if m else ""
    colour = ALIASES.get(colour, colour)
    person = re.sub(r"\(.*?\)", "", n)
    person = re.sub(r"^\s*the ", "", person)
    return re.sub(r"[^a-z0-9]", "", person), ("" if colour in NOT_COLOURS else colour)


def _merge_people(counts: Counter, target: int) -> dict[str, str]:
    """Join spelling variants, closest first, until the set has its known number of people."""
    alias = {k: k for k in counts}
    live = set(counts)
    while len(live) > target:
        best = max(((0.9 if a.startswith(b) or b.startswith(a) else SequenceMatcher(None, a, b).ratio(), a, b) for a in live for b in live if a < b), default=None)
        if best is None or best[0] < 0.7:
            break
        _, a, b = best
        keep, lose = (a, b) if counts[a] >= counts[b] else (b, a)
        for k, v in alias.items():
            if v == lose:
                alias[k] = keep
        live.discard(lose)
    return alias


def assign(points: list[dict], card_cat: dict) -> tuple[list[dict], list[dict]]:
    """Sets p['unit'] and p['group'] on card points; returns (groups, per-set report)."""
    groups, report = [], []
    for typ, s in card_cat["sets"].items():
        sid = re.sub(r"[^a-z0-9]+", "-", _norm(s["name"])).strip("-")
        pts = [p for p in points if p["kind"] == "card" and p["type"] == typ]
        parsed = {p["id"]: parse(p["name"]) for p in pts}
        counts = Counter(k for k, _ in parsed.values() if k)
        alias = _merge_people(counts, s["persons"])
        people = defaultdict(list)
        unnamed = []
        for p in pts:
            k, col = parsed[p["id"]]
            if not k:  # some pins carry only the person's name
                bare, bare_col = parse("x: " + p["name"].split("·")[0])
                near = max(set(alias.values()), key=lambda a: SequenceMatcher(None, a, bare).ratio(), default=None)
                if near and SequenceMatcher(None, near, bare).ratio() > 0.85:
                    k, col, alias[bare] = bare, bare_col, near
            (people[alias[k]].append((p, col)) if k else unnamed.append(p))
        # who has three variants: people with colour evidence first
        rank = sorted(people, key=lambda k: (-len({c for _, c in people[k] if c}), -len(people[k]), k))
        triples = set(rank[: s["triples"]])
        sizes = s.get("sizes", {})  # people with another number of cards than one or three
        have = 0

        def group(gid, need, members):
            nonlocal have
            units = {u for _, u in members}
            got = min(need, len(units))
            have += got
            if got <= 0:
                return
            groups.append({"id": gid, "cat": card_cat["id"], "set": sid, "need": got})
            for p, u in members:
                p["group"], p["unit"] = gid, u

        for k, lst in sorted(people.items()):
            base = f"card:{sid}:{k}"
            if k not in triples:
                group(base, 1, [(p, base) for p, _ in lst])
                continue
            by_col = defaultdict(list)
            for p, c in lst:
                by_col[c].append(p)
            plain = by_col.pop("", [])
            cols = sorted(by_col, key=lambda c: -len(by_col[c]))[:sizes.get(k, 3)]
            for c in cols:
                group(f"{base}:{c}", 1, [(p, f"{base}:{c}") for p in by_col[c]])
            missing = sizes.get(k, 3) - len(cols)
            if missing and plain:
                group(f"{base}:other", missing, [(p, p["id"]) for p in plain])
        if have < s["size"] and unnamed:
            group(f"card:{sid}:unnamed", s["size"] - have, [(p, p["id"]) for p in unnamed])
        spare = [p["id"] for p in pts if "group" not in p]
        report.append({"id": sid, "name": s["name"], "size": s["size"], "pins": len(pts), "people": len(people),
                       "people_expected": s["persons"], "cards_found": have, "missing": s["size"] - have,
                       "spare_pins": len(spare), "triples": sorted(triples)})
    return groups, report
