import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { NO_FIXES } from '../src/engine';
import { prepare } from '../src/plan';
import { Search } from '../src/search';
import islands from './islands.json';
import type { PlanFile } from '../src/types';
import cases from './fixtures.json';
import { engine, json, opts } from './load';

const E = engine(), tasks = new Map(E.p.tasks.map(t => [t.id, t])), chosen = E.p.rank!.chosen;
const basic = E.p.cats.filter(c => c.now && !c.bonus).map(c => c.id);

describe('same rules and close results as the local solver', () => {
  for (const c of cases) it(c.name, () => {
    const o = opts(c as never), p = prepare(E.world(), o), ids = p.tasks.map(t => t.id);
    expect(ids.length).toBe(c.pool);
    expect(createHash('sha256').update(ids.join('\n')).digest('hex')).toBe(c.pool_sha);
    expect(Object.fromEntries(Object.entries(p.short).map(([k, v]) => [k, v.missing]))).toEqual(c.short);
    const cold = E.route(o, { kind: 'full', ms: 1900 }).total;
    const plan = json<PlanFile>('plans/everything.json');
    const warm = c.pool > 500 ? E.route(o, { kind: 'full', ms: 1900, init: plan.order }).total : cold;
    const travel = c.deep_s - c.stops_s, pct = (t: number) => (100 * (t - c.deep_s)) / travel;
    console.log(`${c.name}: deep ${(c.deep_s / 60).toFixed(1)} min; quick ${(warm / 60).toFixed(1)} (${pct(warm).toFixed(1)}% more travel), from scratch ${pct(cold).toFixed(1)}%`);
    expect(pct(warm)).toBeLessThan(8);
  }, 30000);
});

describe('replanning', () => {
  it('chase: ticked things are gone and the route starts at the new place', () => {
    const done = ['cards', 'flamingos', 'stickups'].map(c => E.p.tasks.find(t => t.c === c)!.id), start = { x: 305.8, y: 379.8 };
    const r = E.route(opts({ cats: [...basic, 'stickups'], sets: chosen, done, start }), { kind: 'full', ms: 1000, init: json<PlanFile>('plans/everything.json').order });
    const units = r.legs.map(l => tasks.get(l.id)!.u);
    for (const d of done) expect(units).not.toContain(tasks.get(d)!.u);
    expect(new Set(units).size).toBe(units.length);
    const all = [...E.g.times(start)].sort((a, b) => a - b);
    expect(r.legs[0].travel).toBeLessThan(all[Math.floor(all.length * 0.05)]); // among the nearest 5% of places
    expect(r.lines[0].pts[0]).toEqual([start.x, start.y]);
  }, 20000);
  it('switched-off categories, skipped things and dive points never appear', () => {
    const skip = E.p.tasks.filter(t => t.c === 'hoops').slice(0, 5).map(t => t.id);
    const r = E.route(opts({ cats: ['hoops'], skip }), { kind: 'full', ms: 300 });
    expect(r.legs.every(l => tasks.get(l.id)!.c === 'hoops' && !skip.includes(l.id) && !tasks.get(l.id)!.tags.includes('dive'))).toBe(true);
    expect(r.legs.length).toBe(90);
  });
  it('sessions fit the time, "on my way" stops are cheap', () => {
    const start = { x: 503, y: 489 }, s = E.route(opts({ cats: basic, sets: chosen, start }), { kind: 'session', minutes: 45 });
    expect(s.total).toBeLessThanOrEqual(45 * 60 + 1); expect(s.legs.length).toBeGreaterThan(10);
    const end = { x: 437, y: 700 }, w = E.route(opts({ cats: basic, sets: chosen, start, end }), { kind: 'onway', limit: 60, cap: 600 });
    expect(w.legs.length).toBeGreaterThan(5); expect(w.added!).toBeLessThanOrEqual(601);
    console.log(`session: ${s.legs.length} things; on my way: ${w.legs.length} stops, +${(w.added! / 60).toFixed(0)} min`);
  }, 30000);
  it('a fence is added only while carrying loot', () => {
    const o = { cats: ['hoops'], start: { x: 503, y: 489 } }, has = (loot: boolean) => E.route(opts({ ...o, loot }), { kind: 'full', ms: 200 }).legs.some(l => tasks.get(l.id)!.c === 'fences');
    expect(has(false)).toBe(false); expect(has(true)).toBe(true);
  });
  it('the matrix computed in the browser equals the published one', () => {
    const old = E.T.slice(), t = performance.now(), T = E.retime(E.p.cost); let worst = 0;
    for (let i = 0; i < T.length; i += 7) worst = Math.max(worst, Math.abs(T[i] - old[i]));
    console.log(`matrix in ${((performance.now() - t) / 1000).toFixed(1)} s, largest difference ${worst.toFixed(2)} s`);
    expect(worst).toBeLessThan(1);
  }, 60000);
});

describe('access corrections', () => {
  it('a hoop marked as diving leaves the pool, one marked as boat is off-road, and removal restores both', () => {
    const [a, b] = E.p.tasks.filter(t => t.c === 'hoops' && t.on && !t.off).map(t => t.id), o = opts({ cats: ['hoops'] }), pool = (x: typeof o) => prepare(E.world(), x).tasks.map(t => t.id);
    const before = pool(o); expect(before).toContain(a); E.fix({ ...NO_FIXES, access: { [a]: 'dive', [b]: 'boat' } });
    try { expect(pool(o)).not.toContain(a); expect(pool({ ...o, car_only: true })).not.toContain(b); expect(pool(o)).toContain(b); } finally { E.fix(NO_FIXES); }
    expect(pool(o)).toEqual(before);
  });
});

describe('whole trips to islands and remote areas', () => {
  for (const c of islands) for (const off of [1, 0]) it(`${c.name} (${off ? 'island' : 'by road'})`, () => {
    const n = c.ids.length, T = Float32Array.from(c.T.flat()), tasks = c.ids.map((id, i) => ({ id, n: id, c: c.group[i], g: c.group[i], u: id, s: i, t: c.stop[i], car: 1, off: off && c.far[i] ? 1 : 0, on: 1, tags: ['drive_by'], x: 0, y: 0 }));
    const w = { T, S: n, tasks, groups: Object.entries(c.need).map(([id, need]) => ({ id, cat: id, set: null, need: need as number })), cls: new Map(), half: new Array(n).fill(0) };
    const p = prepare(w, opts({ cats: ['f', 'h', 'c'] })); let best = Infinity, ids: string[] = [];
    for (let seed = 1; seed <= 3; seed++) { const s = new Search(T, n, p, null, null, seed); s.greedy(); s.anneal(150, 40); s.sweep(50); if (s.L < best) { best = s.L; ids = s.ids(); } }
    expect(best).toBeCloseTo(c.best, 1); for (const i of c.goes) expect(ids).toContain(i); for (const i of c.avoids) expect(ids).not.toContain(i);
  });
});
describe('boats', () => {
  it('without a boat at one pickup, another one is used and nothing gets faster', () => {
    const i = E.p.sites.findIndex(s => s[5] === 'boat'), k = E.p.sites[i][6]!, T0 = E.T, S0 = E.S, half = E.p.sites[i][2];
    try { E.fix({ ...NO_FIXES, noboat: [k] }); expect(E.p.sites[i][6]).not.toBe(k); expect(E.p.sites[i][2]).toBeGreaterThanOrEqual(half - 0.2); for (let j = 0; j < S0; j++) expect(E.T[i * S0 + j]).toBeGreaterThan(T0[i * S0 + j] - 0.5); }
    finally { E.fix(NO_FIXES); }
  });
  it('the time to get a boat counts, and going back to the standard restores the matrix', () => {
    const i = E.p.sites.findIndex(s => s[5] === 'boat'), j = E.p.sites.findIndex(s => s[5] === 'drive_by'), t = E.T[i * E.S + j]; E.fix({ ...NO_FIXES, boat_s: 105 }); expect(E.T[i * E.S + j]).toBeCloseTo(t + 30, 0); E.fix(NO_FIXES); expect(E.T[i * E.S + j]).toBe(t);
  });
  it('a set with a missing card needs the card I placed', () => {
    const x = E.p.sets.find(q => q.missing); if (!x) return; const o = opts({ cats: ['cards'], sets: [x.id] }), n = E.route(o, { kind: 'full', ms: 100 }).legs.length;
    E.fix({ ...NO_FIXES, mine: [{ id: 'mine-a', set: x.id, n: 'My card', x: 503, y: 489 }] }); const r = E.route(o, { kind: 'full', ms: 100 }); E.fix(NO_FIXES); expect(r.legs.length).toBe(n + 1); expect(r.kinds['mine-a']).toBe('needed'); expect(r.short).toEqual({});
  });
  it('a moved pin moves only that point', () => {
    const t = E.p.tasks.find(q => q.c === 'cards')!; E.fix({ ...NO_FIXES, pins: { [t.id]: { x: 503, y: 489 } } }); const m = E.p.tasks.find(q => q.id === t.id)!;
    expect([m.x, m.y]).toEqual([503, 489]); expect(E.T[m.s * E.S + m.s]).toBe(0); expect([...E.T.subarray(m.s * E.S, m.s * E.S + E.S)].every(Number.isFinite)).toBe(true); E.fix(NO_FIXES); expect(E.p.tasks.find(q => q.id === t.id)).toBe(t);
  });
});
