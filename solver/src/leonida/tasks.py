"""Points -> tasks. A task is one thing to do at one place for one category.

group: a quota (need N different units). unit: one thing the game counts; several tasks
with the same unit are alternatives, and doing one is enough.
"""
import json
import re

from . import cards, paths
from .dedupe import _norm


def _title(name, titles):
    n = _norm(name)
    for t, rx in titles.items():
        if re.search(_norm(rx) if rx.isascii() else rx, n) or re.search(rx, name.lower()):
            return t
    return None


def build(points: list[dict], cats: dict) -> tuple[list[dict], list[dict], dict]:
    titles = json.loads((paths.ROOT / "config" / "titles.json").read_text())
    titles.pop("_comment", None)
    groups, rep = cards.assign(points, cats["cards"])
    tasks, dropped, taken = [], [], set()
    for p in sorted(points, key=lambda p: p["id"]):
        for cid in p["cats"]:
            c = cats[cid]
            by = c.get("units", "pin")
            tid = p["id"] if p["id"] not in taken else f"{p['id']}#{cid}"
            if by == "card":
                if "group" not in p:
                    dropped.append({"id": p["id"], "cat": cid, "why": "spare card spot"})
                    continue
                gid, unit = p["group"], p["unit"]
            else:
                gid, unit = cid, tid
                if by == "name":
                    unit = f"{cid}:{_norm(p['name'])}"
                elif by == "title" and p["kind"] != "bookswap":
                    t = _title(p["name"], titles)
                    if t is None:
                        dropped.append({"id": p["id"], "cat": cid, "why": "not a counted title"})
                        continue
                    unit = f"{cid}:{_norm(t)}"
                for g in c.get("groups", []):
                    if re.search(g["name"], p["name"]):
                        gid = f"{cid}:{g['id']}"
                        break
            taken.add(tid)
            tasks.append({"id": tid, "point": p["id"], "cat": cid, "group": gid, "unit": unit, "stop": c["stop_s"]})
    for cid, c in cats.items():
        if cid == "cards" or c.get("bonus"):
            continue
        for g in c.get("groups") or [{"id": None, "need": c["need"]}]:
            gid = f"{cid}:{g['id']}" if g["id"] else cid
            groups.append({"id": gid, "cat": cid, "set": None, "need": g["need"]})
    units = {}
    for t in tasks:
        units.setdefault(t["cat"], set()).add(t["unit"])
    return tasks, groups, {"card_sets": rep, "dropped": dropped, "units": {k: len(v) for k, v in units.items()}}
