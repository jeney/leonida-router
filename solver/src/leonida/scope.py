"""Scope filter: keep only pins that belong to a version-1 category.

Everything else (vehicles, animals, weapons, story, easter eggs, special
transport, ...) is dropped here, before anything is stored or logged.
"""
import json
import re
from collections import Counter

from . import paths

# Fields kept from the source. Screenshots and source URLs are dropped.
KEEP_FIELDS = ("approx", "id", "kind", "type", "name", "x", "y", "area", "region", "edition", "confidence")


def load_config(path=None) -> dict:
    return json.loads((path or paths.CONFIG).read_text())


def all_categories(cfg) -> list[dict]:
    return [dict(c, bonus=False) for c in cfg["categories"]] + \
           [dict(c, bonus=True, need=0, game_total=None, **{"class": "bonus"}) for c in cfg.get("bonus", [])]


def _sentence_split(text: str) -> list[str]:
    return [s for s in re.split(r"(?<=[.!?])\s+", text.strip()) if s]


def scrub_description(text: str, words: list[str]) -> tuple[str, bool]:
    """Remove sentences that may carry story or unlock information."""
    if not text:
        return "", False
    keep, removed = [], False
    for s in _sentence_split(text):
        low = s.lower()
        if any(w in low for w in words):
            removed = True
        else:
            keep.append(s)
    return " ".join(keep), removed


def _matches(pin: dict, rule: dict) -> bool:
    if pin["kind"] != rule["kind"]:
        return False
    if "types" in rule and pin["type"] not in rule["types"]:
        return False
    if pin["type"] in rule.get("exclude_types", []):
        return False
    if "name" in rule and not re.search(rule["name"], pin.get("name", "")):
        return False
    if "name_not" in rule and re.search(rule["name_not"], pin.get("name", "")):
        return False
    if "flag" in rule and not pin.get("flags", {}).get(rule["flag"]):
        return False
    return True


def _source_flags(raw: dict) -> dict:
    """Flags that need the original description, computed before it is dropped."""
    text = (raw.get("description") or "").lower()
    flags = {}
    if raw["kind"] == "bank" and "vault" in text:
        flags["large_bank"] = True
    for w in ("underwater", "scuba", "seabed", "sea bed", "sea floor", "seafloor", "dive "):
        if w in text:
            flags["desc_dive"] = True
    if "inside" in text or "interior" in text:
        flags["desc_interior"] = True
    if any(w in text for w in ("roof", "climb", "ladder")):
        flags["desc_climb"] = True
    if "hideout" in text:
        flags["desc_hideout"] = True
    if "island" in text:
        flags["desc_island"] = True
    return flags


def filter_scope(raw_pins: list[dict], cfg: dict) -> tuple[list[dict], dict]:
    """Return (in-scope pins, report). Each pin gets 'cats': list of category ids."""
    cats = all_categories(cfg)
    excluded = cfg["excluded"]
    hard_out = set(excluded["special_transport"]) | set(excluded["spoiler_kinds"])
    used_kinds = {r["kind"] for c in cats for r in c["match"]}
    robbery_kinds = {r["kind"] for c in cats if c.get("robbery_like") for r in c["match"]}
    scrub_words = cfg["spoiler_scrub"]["words"]
    military = cfg["restricted"]["military_keywords"]

    pins, scrubbed = [], 0
    unmatched_types = Counter()
    edition_pins = 0
    for raw in raw_pins:
        kind = raw.get("kind")
        if kind in hard_out or kind not in used_kinds:
            continue  # dropped before anything else; not counted
        pin = {k: raw.get(k) for k in KEEP_FIELDS if raw.get(k) is not None}
        pin["x"] = float(raw["x"]); pin["y"] = float(raw["y"])
        pin["flags"] = _source_flags(raw)
        text = raw.get("description") or ""
        if any(w in text.lower() for w in military):  # description only, not names (book titles)
            pin["flags"]["military_suggested"] = True
        if kind in robbery_kinds:
            # Spoiler rule: for gang operations and robberies keep only place, type and done.
            desc = ""
        else:
            desc, removed = scrub_description(text, scrub_words)
            scrubbed += removed
        pin["description"] = desc
        pin["cats"] = [c["id"] for c in cats if any(_matches(pin, r) for r in c["match"])]
        if not pin["cats"]:
            unmatched_types[(kind, raw.get("type"))] += 1
            continue
        if raw.get("edition"):
            edition_pins += 1
        pins.append(pin)

    report = {
        "kept_pins": len(pins),
        "descriptions_scrubbed": scrubbed,
        "dropped_types_in_used_kinds": [
            {"kind": k, "type": t, "pins": n} for (k, t), n in sorted(unmatched_types.items())],
        "dropped_kinds": sorted({r.get("kind") for r in raw_pins} - used_kinds - set(excluded["spoiler_kinds"])),
        "edition_only_pins": edition_pins,
    }
    return pins, report
