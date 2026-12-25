/** Everything the worker does, without worker plumbing, so tests can call it. */
import { Graph, unpack } from './graph';
import { prepare, type World } from './plan';
import { Search } from './search';
import type { Cost, GraphFile, Leg, Line, Mode, Options, Points, Route } from './types';

export class Engine {
  T: Float32Array; S: number; g: Graph; private cls: Map<string, string>; private by: Map<string, number>; private half: number[];
  constructor(public p: Points, graph: GraphFile, matrix: ArrayBuffer, private stops: Record<string, number> = {}) {
    if (graph.build !== p.build) throw new Error('files come from different builds');
    this.S = p.sites.length; this.T = unpack(matrix, this.S); this.g = new Graph(graph, p, p.cost);
    this.cls = new Map(p.cats.map(c => [c.id, c.class])); this.by = new Map(p.tasks.map((t, i) => [t.id, i])); this.half = p.sites.map(s => s[2]);
  }
  private access: Record<string, string> = {};
  setStops(s: Record<string, number>, access: Record<string, string> = {}) { this.stops = s; this.access = access; }
  world(taxi = false): World {
    let T = this.T;
    if (taxi) { const { S, half } = this, j = this.p.cost.taxi_flat_s + this.p.cost.taxi_get_car_s; T = T.slice(); for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) if (a !== b) T[a * S + b] = Math.min(T[a * S + b], j + half[a] + half[b]); }
    const tasks = this.p.tasks.map(t => {
      const a = this.access[t.id], s = this.stops[t.c]; if (a === undefined && s === undefined) return t;
      const wet = a === 'swim' || a === 'boat'; return { ...t, t: s ?? t.t, ...(a ? { car: wet || a === 'dive' ? 0 : 1, off: wet ? 1 : 0, tags: [a, ...t.tags.slice(1)] } : {}) };
    });
    return { T, S: this.S, tasks, groups: this.p.groups, cls: this.cls, half: this.half };
  }
  route(o: Options, mode: Mode): Route {
    const w = this.world(o.taxi), prep = prepare(w, o);
    const st = o.start && this.g.times(o.start.x, o.start.y), en = o.end && this.g.times(o.end.x, o.end.y);
    if (o.taxi && st) st.forEach((v, i) => (st[i] = Math.min(v, this.p.cost.taxi_flat_s + this.p.cost.taxi_get_car_s + this.half[i])));
    const s = new Search(w.T, this.S, prep, st, mode.kind === 'full' || mode.kind === 'session' ? null : en); let added: number | undefined;
    if (mode.kind === 'full') { if (mode.init?.length) { s.warm(mode.init); s.anneal(mode.ms, 8); } else { s.greedy(); s.anneal(mode.ms, 40); } }
    else if (mode.kind === 'session') {
      const need = new Map(this.p.cats.map(c => [c.id, c.need ?? 1])), size = new Map(this.p.sets.map(x => [x.id, x.size])), setOf = new Map(this.p.groups.map(g => [g.id, g.set]));
      const tk = new Map(prep.tasks.map(t => [t.id, t]));
      s.session(mode.minutes * 60, id => { const t = tk.get(id)!, set = setOf.get(t.g); return 1 / (set ? need.get(t.c)! * size.get(set)! : need.get(t.c)!); });
    } else if (mode.kind === 'onway' && o.start && o.end) { s.direct = this.drive(o.start, o.end).t; s.onway(mode.limit, mode.cap); added = s.o.length ? s.L - s.direct : 0; }
    else if (mode.kind === 'given') s.warm(mode.order);
    let order = s.ids();
    if (o.loot) order = this.withFence(order, w, st);
    return { ...this.legs(order, w, st, o), short: prep.short, added };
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
    const s = this.p.sites[i], q = this.g.f.ways[i], out: Line['pts'] = []; if (!q) return [[s[0], s[1]]];
    let x = 0, y = 0; for (let k = 0; k < q.length; k += 2) { x += q[k]; y += q[k + 1]; out.push([x / 100, y / 100]); } out.push([s[0], s[1]]); return out;
  }
  private path(a: number | { x: number; y: number } | null, b: number | { x: number; y: number }): Omit<Line, 'leg'>[] {
    if (a === null) return [];
    if (typeof b !== 'number') return this.path(b, a as number).reverse().map(l => ({ ...l, pts: l.pts.slice().reverse() }));
    const s = this.p.sites, B = s[b], off = (i: number): Line['off'] => (s[i][5] === 'boat' || s[i][5] === 'swim' ? 'wet' : 'foot');
    if (typeof a !== 'number') { const e = this.g.enter(a.x, a.y); this.g.run(e.seeds, B[3]); return [{ off: 'foot', pts: [[a.x, a.y], e.p] }, { off: '', pts: [e.p, ...this.g.line(-1, B[3]).pts] }, { off: off(b), pts: this.way(b) }]; }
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
  retime(cost: Cost, progress?: (f: number) => void) { this.p.cost = cost; this.g.speed(cost); this.drawn.clear(); this.T = this.g.matrix(progress); return this.T; }
}
