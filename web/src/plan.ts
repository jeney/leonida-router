/** Same rules as solver/src/leonida/plan.py. Keep the two in step: tests/fixtures.json is solved by both. */
import type { Group, Options, Short, Task } from './types';

export interface World { T: Float32Array; S: number; tasks: Task[]; groups: Group[]; cls: Map<string, string>; half: ArrayLike<number> }
export interface Prepared { tasks: Task[]; need: Map<string, number>; short: Record<string, Short> }

const add = <K, V>(m: Map<K, Set<V>>, k: K, v: V) => { const s = m.get(k); if (s) s.add(v); else m.set(k, new Set([v])); };

export function prepare(w: World, o: Pick<Options, 'cats' | 'sets' | 'done' | 'skip' | 'car_only' | 'optional_trips' | 'nearby_s'>): Prepared {
  const { T, S } = w, cats = new Set(o.cats), sets = new Set(o.sets), done = new Set(o.done), skip = new Set(o.skip);
  const doneUnits = new Set(w.tasks.filter(t => done.has(t.id)).map(t => t.u));
  const got = new Map<string, Set<string>>();
  for (const t of w.tasks) if (doneUnits.has(t.u)) add(got, t.g, t.u);
  const need = new Map<string, number>();
  for (const g of w.groups) if (cats.has(g.cat) && (g.set === null || sets.has(g.set))) need.set(g.id, Math.max(0, g.need - (got.get(g.id)?.size ?? 0)));
  const pool = w.tasks.filter(t => (need.get(t.g) ?? 0) > 0 && t.on && !doneUnits.has(t.u) && !skip.has(t.id) && !t.tags.includes('dive'));
  const units = new Map<string, Set<string>>();
  for (const t of pool) add(units, t.g, t.u);

  let ok: Task[];
  if (o.car_only) ok = pool.filter(t => t.car);
  else if (o.optional_trips) ok = pool.slice();
  else {
    // Off-road rule: an off-road quota item needs a mandatory stop on the same trip.
    const onRoad = new Set(pool.filter(t => !t.off).map(t => t.u));
    const always = (t: Task) => ['card_sets', 'mandatory_after_choice'].includes(w.cls.get(t.c) ?? '');
    const forced = (t: Task) => (units.get(t.g)!.size <= need.get(t.g)! || always(t)) && !onRoad.has(t.u);
    ok = pool.filter(t => !t.off || forced(t));
    const have = new Set(ok), anchors = new Set(ok.filter(t => t.off).map(t => t.s));
    let rest = pool.filter(t => !have.has(t)), grew = true;
    while (grew && anchors.size) {
      grew = false;
      rest = rest.filter(t => {
        let m = Infinity;
        for (const a of anchors) m = Math.min(m, T[t.s * S + a]);
        if (2 * m + t.t > o.nearby_s) return true;
        ok.push(t); anchors.add(t.s); grew = true; return false;
      });
    }
  }
  const left = new Map<string, Set<string>>(), ids = new Set(ok.map(t => t.id));
  for (const t of ok) add(left, t.g, t.u);
  const short: Record<string, Short> = {};
  for (const [g, n] of need) {
    const miss = n - (left.get(g)?.size ?? 0);
    if (miss > 0) short[g] = { missing: miss, cheapest: pool.filter(t => t.g === g && !ids.has(t.id) && !left.get(g)?.has(t.u)).sort((a, b) => w.half[a.s] - w.half[b.s]).slice(0, miss).map(t => t.id) };
  }
  ok.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { tasks: ok, need, short };
}
