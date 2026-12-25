"""Counts against game totals, quota checks, and the markdown report.

Differences are reported, never guessed away. Targets are never lowered.
"""
from collections import Counter, defaultdict

CAR = {"drive_by", "short_walk"}
NOT_PIN_UNITS = {"sets", "golds", "playlists"}


def _car(p):
    return p["access"] in CAR and p["car_reachable"]


def tally(pins, points, dive, cats, cfg):
    rows, acc = [], defaultdict(Counter)
    for cid, c in cats.items():
        cp = [p for p in points if cid in p["cats"]]
        for p in cp:
            acc[cid][p["access"]] += 1
        avail = [p for p in cp if p["military"] is None]
        car = [p for p in avail if _car(p)]
        row = {
            "id": cid, "label": c["label"], "class": c["class"], "need": c.get("need"),
            "game_total": c.get("game_total"), "unit": c.get("unit", "items"),
            "pins": sum(cid in p["cats"] for p in pins),
            "points": len(cp) + sum(cid in p["cats"] for p in dive),
            "dive_excluded": sum(cid in p["cats"] for p in dive),
            "military_pending": sum(p["military"] is not None for p in cp),
            "available": len(avail), "car_reachable": len(car),
            "available_now": c.get("available_now", True), "enabled": c.get("enabled", True),
            "note": c.get("note"), "display": c.get("display"),
        }
        comparable = row["unit"] not in NOT_PIN_UNITS and "shares_pins_with" not in c and not c.get("bonus")
        target = c.get("expected_spots") or c.get("game_total")
        if comparable and target:
            row["diff_vs_game"] = row["points"] - target
            if c.get("expected_spots"):
                row["compare_note"] = f"compared with {target} spots, not {c.get('game_total')} completions"
        if comparable and c.get("need") and not c.get("expected_spots"):
            row["missing_now"] = max(0, c["need"] - row["available"])
            row["missing_car_only"] = max(0, c["need"] - row["car_reachable"])
        rows.append(row)

    sets = []
    card_cat = next((c for c in cats.values() if c["class"] == "card_sets"), None)
    if card_cat:
        for typ, s in card_cat["sets"].items():
            cp = [p for p in points if p["type"] == typ]
            avail = [p for p in cp if p["military"] is None]
            sets.append({"type": typ, "name": s["name"], "size": s["size"],
                         "pins": sum(p["type"] == typ for p in pins),
                         "points": len(cp) + sum(p["type"] == typ for p in dive),
                         "diff_vs_game": len(cp) + sum(p["type"] == typ for p in dive) - s["size"],
                         "available": len(avail), "car_reachable": sum(_car(p) for p in avail)})
        complete = sum(s["available"] >= s["size"] for s in sets)
        complete_car = sum(s["car_reachable"] >= s["size"] for s in sets)
        for r in rows:
            if r["id"] == card_cat["id"]:
                r["sets_with_enough_points"] = complete
                r["sets_with_enough_car_points"] = complete_car
                r["missing_now"] = max(0, card_cat["need"] - complete)
                r["missing_car_only"] = max(0, card_cat["need"] - complete_car)
        unknown = [p for p in points if p["kind"] == "card" and p["type"] not in card_cat["sets"]]
        if unknown:
            sets.append({"type": "(unknown set)", "points": len(unknown)})
    return {"categories": rows, "card_sets": sets, "access": acc}


def _t(rows, cols):
    out = ["| " + " | ".join(h for h, _ in cols) + " |", "|" + "---|" * len(cols)]
    for r in rows:
        out.append("| " + " | ".join("" if f(r) is None else str(f(r)) for _, f in cols) + " |")
    return "\n".join(out)


def markdown(rep, cfg) -> str:
    g = rep["graph"]
    L = ["# Build report (step 1)", "",
         rep["attribution"], "",
         f"Source commit: `{rep['source'].get('commit', 'unknown')}`", ""]
    L += ["## Road graph", "",
          f"- Nodes after densify: {g['nodes']:,}; road edges {g['road_edges']:,}",
          f"- Components before linking: {g['components_before']:,}, main network share {g['main_share_before']:.1%}",
          f"- End snaps (≤ {cfg['graph']['snap_end_units'] * 32:.0f} m): {g['snap_links']:,} -> "
          f"main share {g['main_share_after_snap']:.1%}",
          f"- Gap links (≤ {cfg['graph']['gap_max_units'] * 32:.0f} m, ≤ {cfg['graph']['gap_max_wet_m']} m wet): "
          f"{g['gap_links']} -> main share {g['main_share_final']:.1%}, {g['components_final']:,} components",
          f"- **Links flagged for review: {g['links_to_review']}** (red on the debug map)",
          f"- Your overrides applied (`solver/data/overrides/graph.json`): {g['overrides']}", ""]
    big = [c for c in rep["components"] if not c["main"]][:15]
    L += ["Largest networks not joined to the main one:", "",
          _t(big, [("km of road", lambda r: r["road_km"]), ("centre (map units)", lambda r: r["centre"]),
                   ("gap to main (m)", lambda r: r.get("gap_m")), ("gap over water (m)", lambda r: r.get("gap_wet_m")),
                   ("looks like island", lambda r: "yes" if r.get("likely_island") else "")]), ""]
    L += ["## Categories: data vs game", "",
          "`points` = after dedupe. `diff` = points minus game total (or expected spots). "
          "`missing` = how many short of the target; targets are never lowered.", "",
          _t(rep["categories"], [
              ("category", lambda r: r["label"]), ("class", lambda r: r["class"]),
              ("need / game", lambda r: f"{r['need']} / {r['game_total']}" + (f" {r['unit']}" if r['unit'] != 'items' else "")),
              ("pins", lambda r: r["pins"]), ("points", lambda r: r["points"]),
              ("diff", lambda r: r.get("diff_vs_game")), ("dive out", lambda r: r["dive_excluded"] or ""),
              ("military?", lambda r: r["military_pending"] or ""),
              ("car ok", lambda r: r["car_reachable"]),
              ("missing", lambda r: r.get("missing_now")), ("missing car-only", lambda r: r.get("missing_car_only")),
              ("now", lambda r: "yes" if r["available_now"] else "later"),
          ]), ""]
    for r in rep["categories"]:
        extra = [x for x in (r.get("display"), r.get("compare_note"), r.get("note")) if x]
        if extra:
            L.append(f"- **{r['label']}**: " + " ".join(extra))
    L += ["", "## Card sets", "",
          _t(rep["card_sets"], [("set", lambda r: r.get("name", r["type"])), ("size", lambda r: r.get("size")),
                                ("pins", lambda r: r.get("pins")), ("points", lambda r: r["points"]),
                                ("diff", lambda r: r.get("diff_vs_game")),
                                ("car ok", lambda r: r.get("car_reachable"))]), ""]
    d = rep["dedupe"]
    def by_kind(items):
        c = Counter(i["ids"][0].rsplit("-", 1)[0] for i in items)
        return ", ".join(f"{k} {n}" for k, n in c.most_common()) or "none"
    L += ["## Dedupe", "",
          f"- {d['pins_in']} pins -> {d['points_out']} points ({d['dropped_by_override']} dropped by override)",
          "- Cards are merged by position only (16 m inside a set): their names are unreliable, the same name "
          "appears kilometres apart and different names share one spot. "
          f"Merged despite different names: {len(d['merged_different_names'])}. "
          f"**{sum(1 for x in rep['card_sets'] if (x.get('diff_vs_game') or 0) > 0)} of 18 sets have more card locations than cards**; the data does not say which are real.",
          f"- Pins of different types on one spot (e.g. two card sets, kept both): {len(d['close_in_other_group'])}",
          f"- Same name, far apart (kept both; normal for arcade titles and magazine issues): "
          f"{len(d['same_name_far_apart'])} ({by_kind(d['same_name_far_apart'])})",
          f"- Close together, different names (kept both; normal for races and drone trials sharing a start): "
          f"{len(d['close_different_names'])} ({by_kind(d['close_different_names'])})",
          f"- Possible duplicates just outside the radius: {len(d['possible_duplicates'])}",
          "- Fix any of these in `solver/data/overrides/dedupe.json`.", ""]
    s = rep["scope"]
    L += ["## Scope", "",
          f"- Kept {s['kept_pins']} pins. Descriptions with possible story text trimmed: {s['descriptions_scrubbed']}.",
          "- Types dropped inside used kinds: " + ", ".join(f"{x['kind']}/{x['type']} ({x['pins']})"
                                                           for x in s["dropped_types_in_used_kinds"]),
          f"- Excluded as `dive`: {len(rep['excluded_dive'])}",
          f"- Military base, waiting for your confirmation (switched off): {len(rep['military_suggested'])} "
          + "; ".join(f"{m['kind']} '{m['name']}' ({m['id']})" for m in rep["military_suggested"]),
          f"- Points joined to a gang hideout: {rep['hideout_points']}",
          f"- Points: {rep['points']} at {rep['sites']} sites (a site is one stop).", ""]
    L += ["## Access guesses (not verified in game)", "",
          _t([{"id": k, **v} for k, v in rep["access"].items()],
             [("category", lambda r: r["id"])] + [(a, (lambda a: lambda r: r.get(a, ""))(a))
                                                  for a in ("drive_by", "short_walk", "swim", "boat")]), ""]
    return "\n".join(L) + "\n"
