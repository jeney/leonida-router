/** Everything the worker does, without worker plumbing, so tests can call it. */
import { Graph, unpack } from './graph';
import { prepare, type World } from './plan';
import { Search } from './search';
import type { Cost, Fixes, GraphFile, Group, Leg, Line, Mode, Options, Points, Route, Site, Start, Task, Trip } from './types';

export const NO_FIXES: Fixes = { stops: {}, access: {}, noboat: [], boat_s: null, pins: {}, mine: [] };

export class Engine {
  T!: Float32Array; S!: number; g: Graph; private cls: Map<string, string>; private by = new Map<string, number>(); private half: number[] = [];
  private base: Float32Array; private orig: { sites: Site[]; tasks: Task[]; groups: Group[]; boat_s: number }; private f = NO_FIXES; private bent = new Set<number>();
  constructor(public p: Points, graph: GraphFile, matrix: ArrayBuffer) {
    if (graph.build !== p.build) throw new Error('files come from different builds');
    this.orig = { sites: p.sites, tasks: p.tasks, groups: p.groups, boat_s: p.cost.boat_get_s }; this.base = unpack(matrix, p.sites.length); this.g = new Graph(graph, p, p.cost);
    this.cls = new Map(p.cats.map(c => [c.id, c.class])); this.fix(NO_FIXES);
  }
  /** Apply my corrections: moved pins, missing boats, time to get a boat, stop times, ways to get there. */
  fix(f: Fixes) {
    const { p, g, orig } = this, n = orig.sites.length, cost = p.cost, changed = new Set<number>(), gone = new Set<number>(); this.f = f; this.bent.clear();
    cost.boat_get_s = f.boat_s ?? orig.boat_s;
    p.sites = orig.sites.map(s => [...s] as Site); p.tasks = orig.tasks;
    const no = new Set(f.noboat), fee = (cost.trip_fee_s ?? 0) / 2; // same as in access.py
    if (no.size || f.boat_s !== null) for (const [k, ways] of Object.entries(g.f.sail)) {
      const i = +k, s = p.sites[i], best = ways.filter(w => !no.has(w[0])).reduce<[number, number, number] | null>((a, w) => (a && a[1] <= w[1] ? a : w), null);
      if (!best) { gone.add(i); continue; }
      if (best[0] !== s[6]) this.bent.add(i); s[6] = best[0]; s[3] = best[2]; s[2] = cost.boat_get_s / 2 + best[1] + fee; changed.add(i);
    }
    const own = p.sets.map(x => ({ x, n: f.mine.filter(m => m.set === x.id).length })).filter(q => q.n && q.x.missing), card = orig.tasks.find(t => t.c === 'cards');
    p.groups = [...orig.groups, ...own.map(q => ({ id: `card:${q.x.id}:mine`, cat: 'cards', set: q.x.id, need: Math.min(q.n, q.x.missing) }))];
    const mine = f.mine.filter(m => own.some(q => q.x.id === m.set)).map((m): Task => ({ id: m.id, n: m.n, c: 'cards', g: `card:${m.set}:mine`, u: m.id, s: -1, t: card!.t, car: 1, off: 0, on: 1, tags: ['drive_by'], x: m.x, y: m.y }));
    const all = mine.length ? [...orig.tasks, ...mine] : orig.tasks, pins: [string, { x: number; y: number }][] = [...Object.entries(f.pins).filter(([id]) => orig.tasks.some(t => t.id === id)), ...mine.map(m => [m.id, m] as [string, Task])];
    if (pins.length || gone.size) {
      const at = new Map(pins.map(([id, q], k) => { const e = g.enter(q.x, q.y), near = e.seeds[0][1] <= e.seeds[1][1] ? e.seeds[0] : e.seeds[1]; p.sites.push([q.x, q.y, near[1], near[0], 0, e.m > 25 ? 'short_walk' : 'drive_by']); changed.add(n + k); return [id, n + k]; }));
      p.tasks = all.map(t => { const s = at.get(t.id); return s !== undefined ? { ...t, s, x: p.sites[s][0], y: p.sites[s][1], off: 0, car: 1, tags: [p.sites[s][5], ...t.tags.slice(1)] } : gone.has(t.s) ? { ...t, on: 0 } : t; });
    }
    const S = (this.S = p.sites.length); let T = this.base;
    if (changed.size) {
      T = new Float32Array(S * S); for (let i = 0; i < n; i++) T.set(this.base.subarray(i * n, i * n + n), i * S);
      for (const i of changed) { const s = p.sites[i]; g.run([[s[3], 0]]); for (let j = 0; j < S; j++) T[i * S + j] = T[j * S + i] = i === j ? 0 : g.dist[p.sites[j][3]] + s[2] + p.sites[j][2]; }
      const gap = (a: number, b: number) => Math.hypot(g.nx[2 * a] - g.nx[2 * b], g.nx[2 * a + 1] - g.nx[2 * b + 1]) * 32 / cost.boat_mps;
      for (const [i, j, t] of g.f.direct) if (changed.has(i) || changed.has(j)) { const v = t + Math.max(0, gap(p.sites[i][3], p.sites[j][3]) - gap(orig.sites[i][3], orig.sites[j][3])); if (v < T[i * S + j]) T[i * S + j] = T[j * S + i] = v; }
    }
    this.T = T; this.by = new Map(p.tasks.map((t, i) => [t.id, i])); this.half = p.sites.map(s => s[2]); this.drawn.clear();
  }
  world(taxi = false): World {
    let T = this.T;
    if (taxi) { const { S, half } = this, j = this.p.cost.taxi_flat_s + this.p.cost.taxi_get_car_s; T = T.slice(); for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) if (a !== b) T[a * S + b] = Math.min(T[a * S + b], j + half[a] + half[b]); }
    const tasks = this.p.tasks.map(t => {
      const a = this.f.access[t.id], s = this.f.stops[t.c]; if (a === undefined && s === undefined) return t;
      const wet = a === 'swim' || a === 'boat'; return { ...t, t: s ?? t.t, ...(a ? { car: wet || a === 'dive' ? 0 : 1, off: wet ? 1 : 0, tags: [a, ...t.tags.slice(1)] } : {}) };
    });
    return { T, S: this.S, tasks, groups: this.p.groups, cls: this.cls, half: this.half };
  }
  private from(o: Options) { const st = o.start && this.g.times(o.start); if (o.taxi && st) st.forEach((v, i) => (st[i] = Math.min(v, this.p.cost.taxi_flat_s + this.p.cost.taxi_get_car_s + this.half[i]))); return st; }
  route(o: Options, mode: Mode): Route {
    const w = this.world(o.taxi), prep = prepare(w, o), st = this.from(o), en = o.end && this.g.times(o.end);
    const s = new Search(w.T, this.S, prep, st, mode.kind === 'full' || mode.kind === 'session' ? null : en); let added: number | undefined;
    if (mode.kind === 'full') { if (mode.init?.length) { s.warm(mode.init); s.anneal(mode.ms * 0.75, 8); } else { s.greedy(); s.anneal(mode.ms * 0.75, 40); } s.sweep(mode.ms * 0.25); }
    else if (mode.kind === 'session') {
      const need = new Map(this.p.cats.map(c => [c.id, c.need ?? 1])), size = new Map(this.p.sets.map(x => [x.id, x.size])), setOf = new Map(this.p.groups.map(g => [g.id, g.set]));
      const tk = new Map(prep.tasks.map(t => [t.id, t]));
      s.session(mode.minutes * 60, id => { const t = tk.get(id)!, set = setOf.get(t.g); return 1 / (set ? need.get(t.c)! * size.get(set)! : need.get(t.c)!); });
    } else if (mode.kind === 'onway' && o.start && o.end) { s.direct = this.drive(o.start, o.end).t; s.onway(mode.limit, mode.cap); added = s.o.length ? s.L - s.direct : 0; }
    else if (mode.kind === 'given' && !s.load(mode.order)) s.warm(mode.order);
    let order = s.ids();
    if (o.loot) order = this.withFence(order, w, st);
    return { ...this.legs(order, w, st, o), short: prep.short, added, kinds: prep.kinds };
  }
  private asked(o: Options, order: string[]) { const w = this.world(o.taxi), prep = prepare(w, o), s = new Search(w.T, this.S, prep, this.from(o), null); return s.load(order.filter(i => this.p.tasks[this.by.get(i)!]?.c !== 'fences')) ? { s, prep } : null; }
  /** Why something is in the route or not: seconds compared with the next best choice. */
  why(o: Options, order: string[], id: string): { s: number; other: string } | null {
    const q = this.asked(o, order); if (!q) return null; const t = q.prep.tasks.findIndex(x => x.id === id); if (t < 0) return null;
    const r = q.s.why(t); return { s: r.s, other: r.other < 0 ? '' : q.prep.tasks[r.other].id };
  }
  /** Every island and remote area, visited or not, and what the visit costs. Areas inside a larger one are left out. */
  trips(o: Options, order: string[]): Trip[] {
    const q = this.asked(o, order); if (!q) return []; const ts = q.prep.tasks, out: Trip[] = [], seen = new Set<number>();
    const isle = (m: number[]) => m.every(t => ts[t].off);
    const ord = q.s.cm.map((_, i) => i).sort((a, b) => +isle(q.s.cm[b]) - +isle(q.s.cm[a]) || q.s.cm[b].length - q.s.cm[a].length);
    for (const c of ord) {
      const m = q.s.cm[c]; if (m.some(t => seen.has(t))) continue; m.forEach(t => seen.add(t));
      const r = q.s.trip(c); out.push({ ids: m.map(t => ts[t].id), used: r.used.map(t => ts[t].id), needed: m.filter(t => q.prep.kinds[ts[t].id] === 'needed').map(t => ts[t].id), s: r.s, off: isle(m) });
    }
    return out;
  }
  /** A fence stop, only while carrying loot and only when the detour is small. */
  private withFence(order: string[], w: World, st: Float64Array | null) {
    const S = this.S, site = (i: number) => this.p.tasks[this.by.get(order[i])!].s; let bc = 120, bf = '', bi = 0;
    for (const t of w.tasks) if (t.c === 'fences') for (let i = 0; i <= Math.min(6, order.length); i++) {
      const a = i ? w.T[site(i - 1) * S + t.s] : st ? st[t.s] : 0, b = i < order.length ? w.T[t.s * S + site(i)] : 0;
      const d = i < order.length ? (i ? w.T[site(i - 1) * S + site(i)] : st ? st[site(0)] : 0) : 0;
      if (a + b - d < bc) { bc = a + b - d; bf = t.id; bi = i; }
    }
    return bf ? [...order.slice(0, bi), bf, ...order.slice(bi)] : order;
  }
  private legs(order: string[], w: World, st: Float64Array | null, o: Options) {
    const out: Leg[] = []; let total = 0, prev = -1; const sites = this.p.sites;
    order.forEach(id => {
      const t = w.tasks[this.by.get(id)!], s = sites[t.s], travel = prev < 0 ? (st ? st[t.s] : 0) : w.T[prev * this.S + t.s]; let mode = s[5];
      const base = prev < 0 ? travel : this.T[prev * this.S + t.s]; if (o.taxi && travel < base - 1) mode = 'taxi';
      out.push({ id, travel, stop: t.t, mode }); total += travel + t.t;
      prev = t.s;
    });
    return { legs: out, total, lines: this.lines(order, o.start, o.end, 30) };
  }
  /** The way from the road to a site: a walk, a swim, or a walk to a boat and the trip on water. */
  private way(i: number): Line['pts'] {
    const s = this.p.sites[i], q = this.g.f.ways[i], out: Line['pts'] = []; if (this.bent.has(i)) { const b = this.p.boats[s[6]!]; return [[b[1], b[2]], [s[0], s[1]]]; } if (!q) return [[s[0], s[1]]];
    let x = 0, y = 0; for (let k = 0; k < q.length; k += 2) { x += q[k]; y += q[k + 1]; out.push([x / 100, y / 100]); } out.push([s[0], s[1]]); return out;
  }
  private path(a: number | { x: number; y: number } | null, b: number | { x: number; y: number }): Omit<Line, 'leg'>[] {
    if (a === null) return [];
    if (typeof b !== 'number') return this.path(b, a as number).reverse().map(l => ({ ...l, pts: l.pts.slice().reverse() }));
    const s = this.p.sites, B = s[b], off = (i: number): Line['off'] => (s[i][5] === 'boat' || s[i][5] === 'swim' ? 'wet' : 'foot');
    if (typeof a !== 'number') { const e = this.g.enter(a.x, a.y); this.g.run(e.seeds, B[3]); return [{ off: (a as Start).isle ? 'wet' : 'foot', pts: [[a.x, a.y], e.p] }, { off: '', pts: [e.p, ...this.g.line(-1, B[3]).pts] }, { off: off(b), pts: this.way(b) }]; }
    const A = s[a], same = A[3] === B[3], drive = same ? { pts: [] as Line['pts'] } : this.g.line(A[3], B[3]);
    // walked or sailed straight from one stop to the next
    if (same || this.T[a * this.S + b] < this.g.dist[B[3]] + A[2] + B[2] - 1) return [{ off: off(b), pts: [[A[0], A[1]], [B[0], B[1]]] }];
    return [{ off: off(a), pts: this.way(a).reverse() }, { off: '', pts: drive.pts }, { off: off(b), pts: this.way(b) }];
  }
  private drawn = new Map<string, Omit<Line, 'leg'>[]>();
  /** Lines for a whole route. Remembered per pair of stops, because most legs stay the same after a tick. */
  lines(order: string[], start: Options['start'], end: Options['end'], max = Infinity): Line[] {
    const out: Line[] = []; let prev = -1;
    order.slice(0, max).forEach((id, leg) => {
      const s = this.p.tasks[this.by.get(id)!].s; if (s === prev) return; const k = `${prev}:${s}`;
      let l = prev < 0 ? this.path(start, s) : this.drawn.get(k); if (!l) this.drawn.set(k, (l = this.path(prev, s)));
      for (const x of l) if (x.pts.length > 1) out.push({ ...x, leg }); prev = s;
    });
    if (end && prev >= 0 && order.length <= max) for (const x of this.path(prev, end)) if (x.pts.length > 1) out.push({ ...x, leg: order.length });
    return out;
  }
  /** Direct drive between two positions, with metres per road kind (for calibration). */
  drive(a: { x: number; y: number }, b: { x: number; y: number }) {
    const ea = this.g.enter(a.x, a.y), eb = this.g.enter(b.x, b.y); this.g.run(ea.seeds);
    const [n, extra] = eb.seeds.reduce((q, s) => (this.g.dist[s[0]] + s[1] < this.g.dist[q[0]] + q[1] ? s : q));
    return { t: this.g.dist[n] + extra, km: this.g.line(-1, n).km };
  }
  /** Time to finish every card set from the current progress. */
  setTimes(o: Options, ms = 60) {
    return Object.fromEntries(this.p.sets.map(x => { const w = this.world(), p = prepare(w, { ...o, cats: ['cards'], sets: [x.id] }), s = new Search(w.T, this.S, p, null, null); s.greedy(); s.anneal(ms, 30); return [x.id, { s: s.L, left: s.o.length }]; }));
  }
  retime(cost: Cost, progress?: (f: number) => void) { const { p, orig } = this; p.cost = { ...cost }; p.sites = orig.sites; this.g.speed(p.cost); this.base = this.g.matrix(progress); this.fix(this.f); return this.base; }
}
