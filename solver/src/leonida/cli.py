"""Command line: leonida fetch | build-data | solve | publish | serve."""
import argparse
import json
import sys

PAGE = "https://jeney.github.io"


def main(argv=None):
    ap = argparse.ArgumentParser(prog="leonida", description="Leonida Router local solver")
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch", help="download the CC BY 4.0 map data")
    f.add_argument("--ref", help="commit to pin (default: current main)")
    sub.add_parser("build-data", help="tasks, road graph, travel-time matrix, report, debug map")
    s = sub.add_parser("solve", help="deep plans; Ctrl+C keeps the checkpoint, running again resumes")
    s.add_argument("--plan", action="append", help="preset name (default: all)")
    s.add_argument("--time", choices=["quick", "good", "long", "overnight"], default="quick", help="time per plan")
    s.add_argument("--sets", action="store_true", help="rank the card sets and choose the best 15 of 18")
    s.add_argument("--list", action="store_true")
    sub.add_parser("publish", help="write the files for the web page")
    v = sub.add_parser("serve", help="local API for deep replans")
    v.add_argument("--port", type=int, default=8377)
    v.add_argument("--origin", action="append", help=f"allowed page (default {PAGE})")
    a = ap.parse_args(argv)

    if a.cmd == "fetch":
        from .fetch import fetch
        print(json.dumps(fetch(a.ref), indent=2))
    elif a.cmd == "build-data":
        from . import build, paths
        rep = build.run()
        print(f"{rep['sites']} sites, main network {rep['graph']['main_share_final']:.1%}")
        print(f"report:    {paths.BUILD / 'report.md'}\ndebug map: {paths.BUILD / 'debug_map.html'}")
    elif a.cmd == "solve":
        from . import build, deep, plan
        data = build.load()
        P = deep.presets(data)
        if a.list:
            print("\n".join(f"{k:18s} {v['label']}" for k, v in P.items()))
            return 0
        if bad := set(a.plan or []) - set(P):
            ap.error(f"unknown plan {sorted(bad)}")
        if a.sets or not plan.saved_plan("sets"):
            r = deep.rank_sets(data)
            print("skip:", ", ".join(r["skip"]))
        chosen = plan.saved_plan("sets")["chosen"]
        for name in a.plan or P:
            deep.run(data, name, P[name]["label"], plan.Options(cats=P[name]["cats"], sets=chosen, optional_trips=P[name].get("optional_trips", False)), deep.LIMITS[a.time])
    elif a.cmd == "publish":
        from . import build, publish
        print(json.dumps(publish.run(build.load()), indent=1))
    elif a.cmd == "serve":
        from . import serve
        serve.run(a.origin or [PAGE], a.port)
    return 0


if __name__ == "__main__":
    sys.exit(main())
