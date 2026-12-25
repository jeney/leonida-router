# Leonida Router

Plans fast GTA 6 completion runs: choose **which** collectibles and activities to do (quotas such as "any 100 of 125") **and** the order, by travel time, and replan from wherever you end up.

Two parts:

- `web/`: a static page, live at **<https://jeney.github.io/leonida-router/>**. Works on a phone, offline after the first load, with no server and no account.
- `solver/`: a local Python/C++ solver that is never deployed.

Scope decisions live in [`config/scope.json`](config/scope.json). The routing design is in [`ROUTING.md`](ROUTING.md).

## The page

- **Full plan** (opens first): the whole route on the map and as a list, cut into parts of about an hour. Pick one or several kinds, and see which islands, areas and card sets are left out and what they would cost. On a phone the list is a sheet you pull up.
- **Next stops**: say where you are (tap the map or search a place), tick or skip stops. Every tick replans from there in about 2 seconds. Also "I have some time" and "On my way to a place".
- **Progress**: every category with its target and an on/off switch, card sets, and "Only what I can do now". Tick single points or everything in view.
- **Settings**: car only, taxi, boats, stop times, driving speeds from timed drives, progress file, Save Garage import (not tested with a real file), your own solver.
- **Map**: show only this route, also what could replace something, or everything. Tap a point to see why it is in the route or not, or to move a wrong pin. Tap a boat to say there is none.

### How it chooses

Every point is **needed** (no other way to reach the target), **replaceable**, or **not needed**, worked out again after each tick. An island or remote area counts as one trip: it stays only if something there is needed, or if the whole trip is faster than what it replaces. Both searches add and remove such areas as a whole; `solver/tests/island_cases.py` holds small cases that are checked against every possible route.

Progress stays in your browser. Routes are the best found, not proven optimal. Times are estimates until you calibrate them.

```sh
cd web
npm ci
npm run dev                  # development
npx vitest run               # rules and planner, compared with the local solver
npx vite build && npx playwright test   # real browser (npx playwright install chromium first)
```

Each push to `main` that changes `web/` deploys it to GitHub Pages.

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

## Solver: plans

```sh
.venv/bin/leonida solve --list                          # ready-made plans
.venv/bin/leonida solve --plan everything --time good   # quick | good | long | overnight; stops and resumes
.venv/bin/leonida solve --sets                          # card set ranking and the best 15 of 18
.venv/bin/leonida publish                               # write matrix, points and plans to web/public/data/
.venv/bin/python tests/make_fixtures.py                 # refresh the cases shared with the page's tests
```

## Solver: connect it to the page (optional)

The page can ask your computer for a deeper route. Without it, the page works the same.

1. `.venv/bin/leonida serve` listens on 127.0.0.1:8377 only, and creates a token in `solver/.token` (never committed).
2. `tailscale serve --bg 8377` gives it an HTTPS address that only your own Tailscale devices can reach. Do not use Funnel. `tailscale serve reset` undoes it.
3. In the page: Settings, "Your own solver". Paste the `https://….ts.net` address and the token.

Only the deployed page's address may call it (`--origin` changes that).

## Your corrections

`config/boats.json` lists where a boat can be taken. Boat trips start and end there.

All correction files are in `solver/data/overrides/`. They are kept apart from the data, so a data update never erases them:

- `graph.json`: fix road links (overpass, remove a link, add a link). The debug map gives the exact line to paste.
- `dedupe.json`: merge, keep apart, or drop pins.
- `cards.json`: names and places of cards that the map data lacks, each with its source. Estimated places say so.
- `access.json`: correct how a point is reached.
- `restricted.json`: confirm or reject military-base suggestions.

## Licence

No licence has been chosen yet for the code. The map data stays under CC BY 4.0, as described above.
