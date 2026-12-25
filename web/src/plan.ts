/** Same rules as solver/src/leonida/plan.py. Keep the two in step: tests/fixtures.json is solved by both. */
import type { Group, Kind, Options, Short, Task } from './types';

export interface World { T: Float32Array; S: number; tasks: Task[]; groups: Group[]; cls: Map<string, string>; half: ArrayLike<number> }
export interface Prepared { tasks: Task[]; need: Map<string, number>; short: Record<string, Short>; kinds: Record<string, Kind> }

const add = <K, V>(m: Map<K, Set<V>>, k: K, v: V) => { const s = m.get(k); if (s) s.add(v); else m.set(k, new Set([v])); };

export function prepare(w: World, o: Pick<Options, 'cats' | 'sets' | 'done' | 'skip' | 'car_only'>): Prepared {
  const cats = new Set(o.cats), sets = new Set(o.sets), done = new Set(o.done), skip = new Set(o.skip);
  const doneUnits = new Set(w.tasks.filter(t => done.has(t.id)).map(t => t.u));
  const got = new Map<string, Set<string>>();
  for (const t of w.tasks) if (doneUnits.has(t.u)) add(got, t.g, t.u);
  const need = new Map<string, number>();
  for (const g of w.groups) if (cats.has(g.cat) && (g.set === null || sets.has(g.set))) need.set(g.id, Math.max(0, g.need - (got.get(g.id)?.size ?? 0)));
  const pool = w.tasks.filter(t => (need.get(t.g) ?? 0) > 0 && t.on && !doneUnits.has(t.u) && !skip.has(t.id) && !t.tags.includes('dive'));
  // Islands and remote areas are not blocked: the search decides trip by trip.
  const ok = o.car_only ? pool.filter(t => t.car) : pool.slice();
  const left = new Map<string, Set<string>>(), ids = new Set(ok.map(t => t.id));
  for (const t of ok) add(left, t.g, t.u);
  const short: Record<string, Short> = {};
  for (const [g, n] of need) {
    const miss = n - (left.get(g)?.size ?? 0);
    if (miss > 0) short[g] = { missing: miss, cheapest: pool.filter(t => t.g === g && !ids.has(t.id) && !left.get(g)?.has(t.u)).sort((a, b) => w.half[a.s] - w.half[b.s]).slice(0, miss).map(t => t.id) };
  }
  ok.sort((a, b) => (a.id < b.id ? -1 : 1));
  // needed: no way to the target without it. replaceable: counts, another could be used. not needed: target met or not asked for.
  const spots = new Map<string, number>(), kinds: Record<string, Kind> = {}; for (const t of ok) spots.set(t.u, (spots.get(t.u) ?? 0) + 1);
  for (const t of w.tasks) { const n = need.get(t.g) ?? 0; kinds[t.id] = !ids.has(t.id) || doneUnits.has(t.u) || n <= 0 ? 'not_needed' : left.get(t.g)!.size <= n && spots.get(t.u) === 1 ? 'needed' : 'replaceable'; }
  return { tasks: ok, need, short, kinds };
}

/** Islands and remote areas: groups of tasks the search may add or drop as one trip. Same as areas() in plan.py. */
export function areas(tasks: Task[], T: Float32Array, S: number, most = 60): number[][] {
  const by = new Map<number, number[]>(); tasks.forEach((t, i) => { const l = by.get(t.s); if (l) l.push(i); else by.set(t.s, [i]); });
  const sites = [...by.keys()].sort((a, b) => a - b), off = sites.filter(s => by.get(s)!.some(i => tasks[i].off)), found = new Map<string, number[]>();
  const linked = (ss: number[], limit: number, least: number) => {
    let left = ss.slice();
    while (left.length) {
      const q = [left.shift()!];
      for (let k = 0; k < q.length; k++) { const row = q[k] * S, rest: number[] = []; for (const b of left) (T[row + b] <= limit ? q : rest).push(b); left = rest; }
      const m = q.flatMap(s => by.get(s)!).sort((a, b) => a - b);
      if (m.length >= least && m.length <= most && m.length < tasks.length) { const key = m.join(); if (!found.has(key)) found.set(key, m); }
    }
  };
  for (const l of [40, 90]) linked(off, l, 1);
  for (const l of [60, 100, 150, 240]) linked(sites, l, 2);
  return [...found.values()];
}
