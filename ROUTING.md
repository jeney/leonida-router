# Routing design

Read this before writing solver code. Where it differs from the solver section of CLAUDE.md, this file wins.

## The problem

A travelling salesman path with quotas: choose which stops to visit and in what order. Minimise

    travel time + time at stops + trip fee for each time I leave the road

subject to: every mandatory stop is visited, every category quota is met, 15 full card sets are complete.

## Three classes of stop

- **Mandatory**: always in the route, wherever it is. All items of no-slack categories (33 of 33 underwater discoveries, 42 of 42 drones and so on), plus anything I pin.
- **Quota**: any N of M. The solver picks the cheapest N.
- **Bonus**: not needed. Off by default. Added only within a detour budget I set.

A quota item turns mandatory when no slack is left. Cards become mandatory once their set is chosen.

## The off-road rule

My rule: do not leave the road, unless the thing is next to something mandatory, where "next to" means time.

1. **Trips, not points.** Group off-road points into trips. A trip is: leave the car, do one or more points, come back (or end somewhere else). Its cost is a fixed entry cost (parking, getting a boat) + travel inside + return.
2. **The entry cost is paid once per trip.** If a mandatory stop already opens the trip, extra points there pay only their own added time.
3. **Extra time of a point or bundle** = best route with it - best route without it, including stop time.
4. An off-road quota item is allowed when either:
   - its trip is already open for a mandatory stop and its extra time is within the "nearby" budget (default 60 s), or
   - trips without a mandatory stop are switched on, and the trip's extra time **per item** beats the items it replaces.
5. If a quota cannot be met under these rules, do not relax them silently. Show the shortfall and the cheapest trips that fix it.

Test bundles together as well as one by one. Nine points on one island can each look too expensive alone and still be cheap as a group. A solver that only inserts single points misses this.

**Settings:** nearby budget in seconds; optional trips on/off; trip fee (how much I dislike leaving the car, in seconds).

## Pipeline

1. **Time matrix.** Dijkstra on the time-weighted road graph from every stop. Directed if one-way data is ever added.
2. **Trips.** Group off-road points by walking or boat time, not by straight-line distance.
3. **First route.** Mandatory stops first, then fill quotas by cheapest extra time (points and bundles).
4. **Improve.** Adaptive large neighbourhood search: repeatedly remove part of the route (random, one area, the most expensive stops, one whole trip, one whole card set) and rebuild it by regret insertion. Accept with simulated annealing. Between rounds use Or-opt and 2-opt.
5. **Card sets.** Include a move that swaps a skipped set for a chosen one. There are only 816 ways to skip 3 of 18, so also check the best 20 by estimate with full solves.
6. **Polish the order.** With the chosen stops fixed, this is a normal travelling salesman problem. Use LKH (check its licence terms: free for academic and non-commercial use) or OR-Tools. Turn a free start and end into a tour by adding a dummy stop with zero cost to all others.
7. **Report quality.** Show the best time, the spread across at least 5 seeds and, if available, a lower bound. Say "best found".

The answer is only as good as the travel times. Calibrating with real timed drives matters more than a cleverer solver.

## Not one giant loop

- Solve one global plan, then cut it into sessions of 45 to 60 minutes, by area.
- Choose cuts where the next leg is long. A taxi skip, or simply driving, starts the next session.
- Do not force a route to end where it started.
- **Replan** from the current position after a skip, a chase, or finishing a stop. Keep the stops chosen by the global plan unless replacing them saves more than 60 s, so that the plan does not jump around.

## Police

Tag each stop with a risk: `none`, `low` (gunshots or trespassing might be reported), `high` (robberies).

- Default: collection sessions contain only `none` and `low`.
- `high` stops go in separate crime sessions. A chase ends at an unknown place, so the leg after a robbery cannot be planned exactly. Model it as an escape time (setting, start with 240 s) and then replan from where I am.
- One robbery may be added as the **last** stop of a collection session.
- In crime sessions, avoid returning to the area just robbed. Send the next target to another area.
- Include a "Lost the cops, replan" button.

## Phases

- **During the story (now): corridor mode.** I enter where I am and where I am going. The app offers stops that add at most X seconds (default 60) to that drive. The drive itself is free because I was making it anyway.
- **Between story parts:** one mandatory-heavy or card-set session at a time. Robberies as they open.
- **After the story:** crime sessions first, because the money lines and the all-or-nothing robbery lines are there. Then area sweeps with every category combined. Then single-place activities.
- **Never routed:** vehicles, animals and weapons. Show them as "spotted something?" counters.

Combining categories in an area sweep is the biggest saving. Do not plan one category at a time.

## Extra tests

- An optional point beside a mandatory island stop is chosen. The same point on an island with nothing else is not, while optional trips are off.
- A bundle of points on one island is chosen as a group when its time per item is lower, even if each point alone would be rejected.
- Replanning after a chase never drops a mandatory stop.
