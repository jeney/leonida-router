/** Progress and settings, kept in this browser. */
import type { Mine, Points } from './types';
/** boat: whether I have one, asked when the position is on an island */
export interface Pos { x: number; y: number; label: string; boat?: boolean }
export type Show = 'route' | 'also' | 'all';
/** My own corrections of how a spot is reached. Kept apart from the map data, so data updates do not erase them. */
export const TAGS = ['drive_by', 'short_walk', 'swim', 'boat', 'dive'] as const;
export type Tag = (typeof TAGS)[number];
export interface State {
  v: 1; done: Record<string, number>; imported: Record<string, 1>; skip: string[]; on: Record<string, boolean>; now: Record<string, boolean>; sets: string[] | null; pos: Pos | null;
  car_only: boolean; nearby_s: number; taxi: boolean; loot: boolean; counts: Record<string, number>; stops: Record<string, number>; speeds: Record<string, number>;
  log: { id: string; t: number; travel: number; from: string }[]; drives: { label: string; s: number; km: number[] }[]; money: Record<string, number>; solver: { url: string; token: string }; access: Record<string, Tag>;
  /** kinds picked for this route, empty = all */ pick: string[]; now_only: boolean; /** single things I cannot do yet */ later: string[]; noboat: string[]; boat_s: number | null; pins: Record<string, { x: number; y: number }>; mine: Mine[]; show: Show;
}
const KEY = 'leonida-router';
export const FORMAT = 'leonida-router-progress';
export const fresh = (): State => ({ v: 1, done: {}, imported: {}, skip: [], on: {}, now: {}, sets: null, pos: null, car_only: false, nearby_s: 60, taxi: false, loot: false, counts: {}, stops: {}, speeds: {}, log: [], drives: [], money: {}, solver: { url: '', token: '' }, access: {}, pick: [], now_only: false, later: [], noboat: [], boat_s: null, pins: {}, mine: [], show: 'route' });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const map = <T>(v: unknown, ok: (x: unknown) => x is T, keys?: Set<string>) => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([k, x]) => k.length <= 120 && k !== '__proto__' && ok(x) && (!keys || keys.has(k))).slice(0, 5000)) as Record<string, T> : {});
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const bool = (x: unknown): x is boolean => typeof x === 'boolean';
const strs = (v: unknown, ok: Set<string>) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && ok.has(x)) : []);

/** Rebuild a state from anything: unknown fields and ids are dropped. */
export function clean(raw: unknown, p: Points): State {
  const s = fresh(); if (!isObj(raw)) return s;
  if (Array.isArray(raw.mine)) s.mine = raw.mine.filter(m => isObj(m) && typeof m.id === 'string' && /^mine-[a-z0-9]{1,20}$/.test(m.id) && num(m.x) && num(m.y) && m.x < 1024 && m.y < 1024 && p.sets.some(x => x.id === m.set)).slice(0, 100).map(m => ({ id: m.id, set: m.set, n: String(m.n ?? '').slice(0, 80), x: m.x, y: m.y }));
  const ids = new Set([...p.tasks, ...s.mine].map(t => t.id)), cats = new Set(p.cats.map(c => c.id)), sets = new Set(p.sets.map(x => x.id));
  s.done = map(raw.done, num, ids); s.imported = map(raw.imported, (x): x is 1 => x === 1, ids); s.skip = strs(raw.skip, ids); s.later = strs(raw.later, ids); s.pick = strs(raw.pick, cats); s.noboat = strs(raw.noboat, new Set(p.boats.map(b => b[0])));
  s.pins = map(raw.pins, (q): q is { x: number; y: number } => isObj(q) && num(q.x) && num(q.y) && q.x < 1024 && q.y < 1024, ids); if (num(raw.boat_s)) s.boat_s = Math.min(3600, raw.boat_s); if (raw.show === 'also' || raw.show === 'all') s.show = raw.show;
  s.on = map(raw.on, bool, cats); s.now = map(raw.now, bool, cats); s.counts = map(raw.counts, num, cats); s.stops = map(raw.stops, num, cats); s.speeds = map(raw.speeds, (x): x is number => num(x) && x >= 1 && x <= 200, new Set(['highway', 'main', 'street', 'minor']));
  s.access = map(raw.access, (x): x is Tag => TAGS.includes(x as Tag), ids); s.money = map(raw.money, num);
  if (Array.isArray(raw.sets)) s.sets = strs(raw.sets, sets);
  if (isObj(raw.pos) && num(raw.pos.x) && num(raw.pos.y)) s.pos = { x: raw.pos.x, y: raw.pos.y, label: String(raw.pos.label ?? '').slice(0, 120), ...(bool(raw.pos.boat) ? { boat: raw.pos.boat } : {}) };
  for (const k of ['car_only', 'taxi', 'loot', 'now_only'] as const) if (bool(raw[k])) s[k] = raw[k];
  if (num(raw.nearby_s)) s.nearby_s = Math.min(3600, raw.nearby_s);
  if (Array.isArray(raw.log)) s.log = raw.log.filter(l => isObj(l) && ids.has(l.id as string) && num(l.t) && num(l.travel)).slice(-3000).map(l => ({ id: l.id, t: l.t, travel: l.travel, from: String(l.from ?? '') }));
  if (Array.isArray(raw.drives)) s.drives = raw.drives.filter(d => isObj(d) && num(d.s) && Array.isArray(d.km) && d.km.length === 4 && d.km.every(num)).slice(-200).map(d => ({ label: String(d.label ?? '').slice(0, 200), s: d.s, km: d.km }));
  if (isObj(raw.solver)) s.solver = { url: String(raw.solver.url ?? '').slice(0, 200), token: String(raw.solver.token ?? '').slice(0, 200) };
  return s;
}
export function load(p: Points): State { try { return clean(JSON.parse(localStorage.getItem(KEY) ?? 'null'), p); } catch { return fresh(); } }
export function save(s: State) { localStorage.setItem(KEY, JSON.stringify(s)); }
/** The export leaves out the solver address and token. */
export const exportText = (s: State) => JSON.stringify({ format: FORMAT, version: 1, exportedAt: new Date().toISOString(), state: { ...s, solver: undefined } });
export function importText(text: string, p: Points, keep: State): State {
  if (text.length > 5e6) throw new Error('The file is too large.');
  let d: unknown; try { d = JSON.parse(text); } catch { throw new Error('This is not a JSON file.'); }
  if (!isObj(d) || d.format !== FORMAT || d.version !== 1) throw new Error('This is not a Leonida Router progress file.');
  return { ...clean(d.state, p), solver: keep.solver };
}

/** The last routes with the settings they belong to: the same settings show the same route again, also after a reload. */
const PLANS = 'leonida-router-plans';
export function known(key: string): string[] | null { try { const l = JSON.parse(localStorage.getItem(PLANS) ?? '[]') as { key: string; order: string[] }[]; const q = l.find(x => x.key === key)?.order; return Array.isArray(q) ? q : null; } catch { return null; } }
export function latest(): string[] { try { return (JSON.parse(localStorage.getItem(PLANS) ?? '[]') as { order: string[] }[])[0]?.order ?? []; } catch { return []; } }
export function remember(key: string, order: string[]) {
  let l: { key: string; order: string[] }[] = []; try { l = JSON.parse(localStorage.getItem(PLANS) ?? '[]'); } catch { /* start again */ }
  l = [{ key, order }, ...l.filter(x => x.key !== key)].slice(0, 12); while (l.length) { try { return localStorage.setItem(PLANS, JSON.stringify(l)); } catch { l.pop(); } }
}
