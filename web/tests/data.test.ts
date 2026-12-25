import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse, preview, toMap } from '../src/importer';
import { fitSpeeds } from '../src/learn';
import { clean, exportText, fresh, importText } from '../src/store';
import type { Points } from '../src/types';
const P = JSON.parse(readFileSync('public/data/points.json', 'utf8')) as Points;
const of = (c: string) => P.tasks.filter(t => t.c === c);
const back = (t: { x: number; y: number }) => ({ x: t.x * 32 - 16384, y: 16384 - t.y * 32 });
const file = (items: unknown[], categories: unknown[] = []) => JSON.stringify({ format: 'save-garage-progress', version: 1, items, categories });
describe('save import', () => {
  const [h1, h2] = of('hoops');
  it('converts coordinates', () => expect(toMap(-16384, 16384)).toEqual({ x: 0, y: 0 }));
  it('ticks exactly the pins that are done', () => { const v = preview(file([{ category: 'hoops', name: 'A', done: true, ...back(h1) }, { category: 'hoops', name: 'B', done: false, ...back(h2) }]), P, {}); expect(v.tick.map(m => m.task)).toEqual([h1.id]); });
  it('changes nothing the second time', () => { const f = file([{ category: 'hoops', name: 'A', done: true, ...back(h1) }]); expect(preview(f, P, { [h1.id]: 1 })).toMatchObject({ tick: [], unsure: [], unmatched: [], onlyMine: [] }); });
  it('reports, and does not remove, my own ticks', () => expect(preview(file([{ category: 'hoops', name: 'A', done: false, ...back(h1) }]), P, { [h1.id]: 1 }).onlyMine).toEqual([h1.id]));
  it('drops categories out of scope and never shows operation names', () => { const v = preview(file([{ category: 'vehicles', name: 'SECRET', done: true }, { category: 'story', name: 'SECRET', done: true }, { category: 'gang-operations', name: 'SECRET', done: true }, { category: 'robberies', name: 'SECRET', done: true }]), P, {}); expect(JSON.stringify(v)).not.toContain('SECRET'); expect(v.unmatched).toHaveLength(2); });
  it('refuses other files', () => { for (const t of ['x', '[]', 'null', '{"format":"save-garage-progress","version":2,"items":[],"categories":[]}']) expect(() => parse(t)).toThrow(); expect(() => parse('x'.repeat(5e6 + 1))).toThrow('too large'); });
  it('ignores prototype keys', () => expect(parse(file([{ category: '__proto__', name: 'a', done: true }, { category: 'constructor', name: 'a', done: true }])).rows).toEqual([]));
});
describe('progress file', () => {
  it('round trips without the solver token', () => { const s = fresh(); s.done[of('hoops')[0].id] = 5; s.solver = { url: 'https://a.example', token: 'tok-123' }; const t = exportText(s); expect(t).not.toContain('tok-123'); expect(importText(t, P, s).done).toEqual(s.done); });
  it('drops unknown ids and bad values', () => { const s = clean({ done: { nope: 1, [of('hoops')[0].id]: 'x' }, nearby_s: 'x', pos: { x: 'a' }, evil: 1 } as never, P); expect(s.done.nope).toBeUndefined(); expect(typeof s.nearby_s).toBe('number'); expect(s.pos).toBeNull(); expect('evil' in s).toBe(false); });
});
it('fits speeds towards real drives', () => { const std = [42, 30, 20, 13]; const drives = [{ label: 'a', km: [5000, 0, 0, 0], s: 100 }, { label: 'b', km: [8000, 0, 0, 0], s: 160 }]; const v = fitSpeeds(drives, std); expect(v[0]).toBeGreaterThan(42); expect(v.every(x => x > 0)).toBe(true); });
