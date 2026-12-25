import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { prepare } from '../src/plan';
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
    const all = [...E.g.times(start.x, start.y)].sort((a, b) => a - b);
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
    const before = pool(o); expect(before).toContain(a); E.setStops({}, { [a]: 'dive', [b]: 'boat' });
    try { expect(pool(o)).not.toContain(a); expect(pool({ ...o, car_only: true })).not.toContain(b); expect(pool({ ...o, optional_trips: true })).toContain(b); } finally { E.setStops({}); }
    expect(pool(o)).toEqual(before);
  });
});
