# Leonida Router

Plans fast GTA 6 completion runs: choose **which** collectibles and activities to do (quotas such as "any 100 of 125") **and** the order, by travel time, and replan from wherever you end up.

Two parts:

- `web/`: a static page you can deploy (from step 3 onward; not built yet).
- `solver/`: a local Python/C++ solver that is never deployed.

Scope decisions live in [`config/scope.json`](config/scope.json). The routing design is in [`ROUTING.md`](ROUTING.md).

## Status

**Step 1 of 9 is done:** data download, scope filter, dedupe, road graph and a debug map.

## Data and credit

Map data: [Open GTA 6 Map](https://github.com/fbritoferreira/gta6) by fbritoferreira and contributors, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
**This project changed the data:** it filtered it to the categories in scope, removed duplicate pins, trimmed descriptions, and joined the road lines into a routable graph with added links.

This repository does not contain the raw data. `leonida fetch` downloads it, and `solver/data/raw/SOURCE.json` records the commit it came from.
There are no game screenshots or tiles here. Maps are drawn only from the vector data (land, roads, rails).
Grand Theft Auto and its map art belong to Rockstar Games and Take-Two Interactive. This is an unofficial fan tool.

## Solver: setup

Needs Python 3.12+ and [uv](https://docs.astral.sh/uv/).

```sh
cd solver
uv venv && uv pip install -e '.[dev]'
.venv/bin/leonida fetch --ref "$(python -c 'import json;print(json.load(open("data/raw/SOURCE.json"))["commit"])')"
.venv/bin/leonida build-data
.venv/bin/pytest
```

`build-data` writes to `solver/build/`:

| file | what |
|---|---|
| `debug_map.html` | open it in a browser. Shows road networks, added links (red = review), gaps that were not linked, and every point coloured by how it is reached. Click anything for details. |
| `report.md` / `report.json` | pin counts compared with game totals, quota shortfalls, dedupe notes, scope decisions |
| `points.json` | in-scope points after dedupe, with access guess, nearest road node and site |
| `graph.npz`, `links.json` | the road graph and every link that was added |

## Your corrections

All correction files are in `solver/data/overrides/`. They are kept apart from the data, so a data update never erases them:

- `graph.json`: fix road links (overpass, remove a link, add a link). The debug map gives the exact line to paste.
- `dedupe.json`: merge, keep apart, or drop pins.
- `access.json`: correct how a point is reached.
- `restricted.json`: confirm or reject military-base suggestions.

## Licence

No licence has been chosen yet for the code. The map data stays under CC BY 4.0, as described above.
