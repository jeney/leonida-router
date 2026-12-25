"""Counts against game totals and the markdown report. Targets are never lowered."""


def tally(pins, tasks, groups, cats, dive):
    rows = []
    for cid, c in cats.items():
        ts = [t for t in tasks if t["cat"] == cid and t["on"]]
        gs = [g for g in groups if g["cat"] == cid]
        def can(sel):
            u = {}
            for t in sel:
                u.setdefault(t["group"], set()).add(t["unit"])
            return sum(min(len(u.get(g["id"], ())), g["need"]) for g in gs)
        need = sum(g["need"] for g in gs)
        rows.append({"id": cid, "label": c["label"], "class": c["class"], "need": c.get("need"), "game_total": c.get("game_total"),
                     "unit": c.get("unit", ""), "pins": sum(cid in p["cats"] for p in pins), "places": len(ts),
                     "things": len({t["unit"] for t in ts}), "missing": need - can(ts) if cid != "cards" else None,
                     "missing_car": need - can([t for t in ts if t["car"]]) if cid != "cards" else None,
                     "dive": sum(cid in p["cats"] for p in dive), "now": c.get("available_now", True), "note": c.get("note")})
    return rows


def _t(rows, cols):
    out = ["| " + " | ".join(h for h, _ in cols) + " |", "|" + "---|" * len(cols)]
    out += ["| " + " | ".join("" if f(r) is None else str(f(r)) for _, f in cols) + " |" for r in rows]
    return "\n".join(out)


def markdown(rep, cfg) -> str:
    g, d, s = rep["graph"], rep["dedupe"], rep["scope"]
    L = ["# Build report", "", rep["attribution"], "", f"Source commit: `{rep['source'].get('commit', 'unknown')}`", "",
         "## Road graph", "",
         f"- Main network: {g['main_share_before']:.1%} of road points before linking, {g['main_share_final']:.1%} after "
         f"{g['snap_links']:,} end snaps and {g['gap_links']} gap links.",
         f"- Highway crossings flagged: {g['crossings_flagged']}. Treated as bridges: {g['overrides']['overpass']} "
         "(ramps nearby). The rest stay junctions. This is an inference; correct it in `data/overrides/graph.json`.",
         f"- Other links flagged: {g['links_to_review']}.",
         f"- Contracted graph: {rep['contracted']['nodes']:,} nodes, {rep['contracted']['edges']:,} edges. "
         f"{rep['sites']} sites, longest trip {rep['max_minutes']} min, {rep['unreachable_pairs']} unreachable pairs.", "",
         "## Categories", "", "`things` = what the game counts, `places` = spots where they can be done. `missing` = short of the target.", "",
         _t(rep["categories"], [("category", lambda r: r["label"]), ("need / game", lambda r: f"{r['need']} / {r['game_total']} {r['unit']}"),
                                ("pins", lambda r: r["pins"]), ("things", lambda r: r["things"]), ("places", lambda r: r["places"]),
                                ("missing", lambda r: r["missing"]), ("missing, car only", lambda r: r["missing_car"]),
                                ("now", lambda r: "yes" if r["now"] else "later")]), ""]
    L += [f"- **{r['label']}**: {r['note']}" for r in rep["categories"] if r.get("note")]
    L += ["", "## Card sets", "", _t(rep["tasks"]["card_sets"], [
        ("set", lambda r: r["name"]), ("size", lambda r: r["size"]), ("pins", lambda r: r["pins"]),
        ("people", lambda r: f"{r['people']} / {r['people_expected']}"), ("cards located", lambda r: r["cards_found"]),
        ("no known spot", lambda r: r["missing"] or ""), ("spare pins", lambda r: r["spare_pins"])]), "",
        "## Scope and dedupe", "", f"- {d['pins_in']} pins -> {d['points_out']} points.",
        f"- Descriptions trimmed for possible story text: {s['descriptions_scrubbed']}.",
        "- Left out: " + ", ".join(f"{x['kind']}/{x['type']} ({x['pins']})" for x in s["dropped_types_in_used_kinds"]) + ".",
        f"- Excluded as `dive`: {len(rep['excluded_dive'])}. Inside a military base (off): {len(rep['military'])}.", ""]
    return "\n".join(L) + "\n"
