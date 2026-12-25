"""Command line: leonida fetch | build-data | solve | publish."""
import argparse
import json
import sys


def main(argv=None):
    ap = argparse.ArgumentParser(prog="leonida", description="Leonida Router local solver")
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch", help="download the CC BY 4.0 map data")
    f.add_argument("--ref", help="commit to pin (default: current main)")
    sub.add_parser("build-data", help="scope filter, dedupe, road graph, access guesses, debug map")
    sub.add_parser("solve", help="(step 6)")
    sub.add_parser("publish", help="(step 2)")
    a = ap.parse_args(argv)

    if a.cmd == "fetch":
        from .fetch import fetch
        print(json.dumps(fetch(a.ref), indent=2))
    elif a.cmd == "build-data":
        from . import build, paths
        rep = build.run()
        g = rep["graph"]
        print(f"points {rep['points']} at {rep['sites']} sites; main network {g['main_share_final']:.1%}; "
              f"{g['links_to_review']} links to review")
        print(f"report:    {paths.BUILD / 'report.md'}")
        print(f"debug map: {paths.BUILD / 'debug_map.html'}")
    else:
        print(f"'{a.cmd}' is not built yet.", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
