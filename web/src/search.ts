/** Quota path search, the quick version of solver/cpp/search.cpp: same moves, same costs, one core, about 2 seconds. */
import { areas, type Prepared } from './plan';

export class Search {
  n: number; L = 0; o: number[] = []; pos: Int32Array; private at: Int32Array; private cnt: Int32Array; private inG: number[][];
  private site: Int32Array; private grp: Int32Array; private unit: Int32Array; private stop: Float64Array;
  private st: Float64Array; private en: Float64Array; private need: Int32Array; private near: Int32Array[] = []; private sel: number[] = [];
  cm: number[][] = []; private isin: Uint8Array[] = []; private byUnit: number[][]; private byGroup: number[][]; private seed: number;

  constructor(private T: Float32Array, private S: number, private p: Prepared, st?: ArrayLike<number> | null, en?: ArrayLike<number> | null, seed = 1) {
    const ts = p.tasks, n = (this.n = ts.length), gi = new Map<string, number>(), ui = new Map<string, number>();
    const idx = (m: Map<string, number>, k: string) => { let i = m.get(k); if (i === undefined) m.set(k, (i = m.size)); return i; };
    this.seed = seed * 2654435761 >>> 0 || 1;
    this.site = Int32Array.from(ts, t => t.s); this.grp = Int32Array.from(ts, t => idx(gi, t.g)); this.unit = Int32Array.from(ts, t => idx(ui, t.u));
    this.stop = Float64Array.from(ts, t => t.t); this.st = Float64Array.from(ts, t => (st ? st[t.s] : 0)); this.en = Float64Array.from(ts, t => (en ? en[t.s] : 0));
    this.pos = new Int32Array(n).fill(-1); this.at = new Int32Array(ui.size).fill(-1); this.cnt = new Int32Array(gi.size); this.inG = [...gi].map(() => []);
    this.byUnit = [...ui].map(() => []); this.byGroup = [...gi].map(() => []);
    for (let i = 0; i < n; i++) { this.byUnit[this.unit[i]].push(i); this.byGroup[this.grp[i]].push(i); }
    this.need = new Int32Array(gi.size);
    for (const [g, i] of gi) {
      const u = new Set(this.byGroup[i].map(t => this.unit[t])).size, k = (this.need[i] = Math.min(p.need.get(g)!, u));
      for (const t of this.byGroup[i]) if (u > k || this.byUnit[this.unit[t]].length > 1) this.sel.push(t);
    }
    this.cm = areas(ts, T, S); this.isin = this.cm.map(m => { const f = new Uint8Array(n); for (const t of m) f[t] = 1; return f; });
    const K = Math.min(16, n - 1), ds = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) ds[j] = this.d(i, j);
      const best: number[] = [];
      for (let j = 0; j < n; j++) {
        if (j === i || (best.length === K && ds[j] >= ds[best[K - 1]])) continue;
        let k = best.length; while (k > 0 && ds[best[k - 1]] > ds[j]) k--;
        best.splice(k, 0, j); if (best.length > K) best.pop();
      }
      this.near.push(Int32Array.from(best.length ? best : [i]));
    }
  }

  private rnd() { let s = this.seed; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.seed = s >>> 0; return this.seed / 4294967296; }
  private ri(k: number) { return (this.rnd() * k) | 0; }
  private d(a: number, b: number) { return this.T[this.site[a] * this.S + this.site[b]]; }
  /** Edge from the task before to the task after; -1 is the start or the end. */
  private lk(x: number, y: number) { return x < 0 ? (y < 0 ? 0 : this.st[y]) : y < 0 ? this.en[x] : this.d(x, y); }
  private a(i: number) { return i < 0 || i >= this.o.length ? -1 : this.o[i]; }
  private put(t: number) { this.at[this.unit[t]] = t; const g = this.grp[t]; this.cnt[g]++; this.inG[g].push(t); }
  private del(t: number) { this.at[this.unit[t]] = -1; const g = this.grp[t]; this.cnt[g]--; const l = this.inG[g]; l[l.indexOf(t)] = l[l.length - 1]; l.pop(); this.pos[t] = -1; }
  private re(i: number, j: number) { for (let k = i; k < j; k++) this.pos[this.o[k]] = k; }
  private ins(t: number, i: number) { const x = this.a(i - 1), y = this.a(i); return this.lk(x, t) + this.lk(t, y) - this.lk(x, y) + this.stop[t]; }
  private gain(i: number) { const x = this.a(i - 1), y = this.a(i + 1), t = this.o[i]; return this.lk(x, t) + this.lk(t, y) - this.lk(x, y) + this.stop[t]; }
  insert(t: number, i: number) { this.L += this.ins(t, i); this.o.splice(i, 0, t); this.put(t); this.re(i, this.o.length); }
  remove(i: number) { this.L -= this.gain(i); const t = this.o[i]; this.o.splice(i, 1); this.del(t); this.re(i, this.o.length); }
  total() { let s = 0; for (let i = 0; i <= this.o.length; i++) s += this.lk(this.a(i - 1), this.a(i)); for (const t of this.o) s += this.stop[t]; return this.o.length ? s : 0; }
  best(t: number): [number, number] { let c = Infinity, b = 0; for (let i = 0; i <= this.o.length; i++) { const v = this.ins(t, i); if (v < c) { c = v; b = i; } } return [c, b]; }
  set(o: number[]) { this.o = []; this.pos.fill(-1); this.at.fill(-1); this.cnt.fill(0); this.inG.forEach(l => (l.length = 0)); for (const t of o) { this.pos[t] = this.o.length; this.o.push(t); this.put(t); } this.L = this.total(); }
  /** Take over a finished order as it is. False when it does not fit the targets any more. */
  load(ids: string[]) {
    const m = new Map(this.p.tasks.map((t, i) => [t.id, i])), o: number[] = [], u = new Set<number>(), c = new Int32Array(this.need.length);
    for (const id of ids) { const t = m.get(id); if (t === undefined || u.has(this.unit[t])) return false; u.add(this.unit[t]); c[this.grp[t]]++; o.push(t); }
    if (c.some((x, g) => x !== this.need[g])) return false; this.set(o); return true;
  }
  free(t: number) { return this.pos[t] < 0 && this.at[this.unit[t]] < 0 && this.cnt[this.grp[t]] < this.need[this.grp[t]]; }

  private bestNear(t: number): [number, number] { let c = Infinity, b = -1; for (const q of this.near[t]) { const p = this.pos[q]; if (p >= 0) for (let i = p; i <= p + 1; i++) { const v = this.ins(t, i); if (v < c) { c = v; b = i; } } } return b < 0 ? this.best(t) : [c, b]; }
  /** Fill missing targets, cheapest first; `ban` marks tasks that may not be used. */
  fill(ban?: Uint8Array, quick = false) {
    for (;;) {
      let bc = Infinity, bt = -1, bi = 0;
      for (let g = 0; g < this.need.length; g++) if (this.cnt[g] < this.need[g]) for (const t of this.byGroup[g]) if (!ban?.[t] && this.at[this.unit[t]] < 0) { const [v, i] = quick ? this.bestNear(t) : this.best(t); if (v < bc) { bc = v; bt = t; bi = i; } }
      if (bt < 0) return; this.insert(bt, bi);
    }
  }
  /** Leave an island or remote area completely and fill the targets elsewhere. What only this area has comes back. */
  drop(c: number) {
    const m = this.cm[c].filter(t => this.pos[t] >= 0); if (!m.length) return false;
    for (const t of m) this.remove(this.pos[t]); this.fill(this.isin[c], true); this.fill(); return true;
  }
  /** Go there for everything useful, in place of the most expensive items elsewhere. */
  visit(c: number) {
    let any = false;
    for (const x of this.cm[c]) {
      if (this.pos[x] >= 0 || this.at[this.unit[x]] >= 0) continue;
      let y = -1, bg = -Infinity; for (const t of this.inG[this.grp[x]]) if (!this.isin[c][t]) { const v = this.gain(this.pos[t]); if (v > bg) { bg = v; y = t; } }
      if (y < 0) continue; this.remove(this.pos[y]); this.insert(x, this.best(x)[1]); any = true;
    }
    return any;
  }
  /** Try every area once in both directions; tidy up the order before judging. */
  sweep(ms: number) {
    const t0 = performance.now(); if (!this.sel.length) return; const each = Math.max(2, Math.min(25, ms / Math.max(1, 2 * this.cm.length)));
    const ids = this.cm.map((_, i) => i); for (let i = ids.length - 1; i > 0; i--) { const j = this.ri(i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    for (const c of ids) for (const way of [0, 1]) {
      if (performance.now() - t0 > ms) return; const keep = this.o.slice(), l = this.L;
      if (!(way ? this.drop(c) : this.visit(c))) continue; this.anneal(each, 2); if (this.L >= l - 1e-6) this.set(keep);
    }
  }
  /** Start from a known order: keep what is still wanted, aim it at the start, then fill the gaps. */
  warm(ids: string[]) {
    const m = new Map(this.p.tasks.map((t, i) => [t.id, i])), o: number[] = [], u = new Set<number>(), c = new Int32Array(this.need.length);
    for (const id of ids) { const t = m.get(id); if (t === undefined || u.has(this.unit[t]) || c[this.grp[t]] >= this.need[this.grp[t]]) continue; u.add(this.unit[t]); c[this.grp[t]]++; o.push(t); }
    let best = o, bl = Infinity;
    const near = o.map((_, i) => i).sort((a, b) => this.st[o[a]] - this.st[o[b]]).slice(0, 12);
    for (const k of near) for (const q of [[...o.slice(k), ...o.slice(0, k).reverse()], [...o.slice(0, k + 1).reverse(), ...o.slice(k + 1)], [...o.slice(k), ...o.slice(0, k)], o]) {
      let s = this.lk(-1, q[0]); for (let i = 1; i <= q.length; i++) s += this.lk(q[i - 1], i < q.length ? q[i] : -1);
      if (s < bl) { bl = s; best = q; }
    }
    this.set(best);
    this.fill();
  }
  greedy(first = -1) {
    this.set([]);
    for (let cur = -1; ;) {
      let b = -1, bd = Infinity;
      if (cur < 0 && first >= 0) b = first; else for (let t = 0; t < this.n; t++) if (this.free(t)) { const v = this.lk(cur, t); if (v < bd) { bd = v; b = t; } }
      if (b < 0) break; this.insert(b, this.o.length); cur = b;
    }
  }

  anneal(ms: number, T0: number, T1 = 0.2) {
    const t0 = performance.now(), { near, sel } = this; let best = this.o.slice(), bl = this.L, T = T0;
    if (this.o.length < 2) ms = sel.length ? Math.min(ms, 40) : 0;
    const ok = (e: number) => e <= 0 || this.rnd() < Math.exp(-e / T);
    for (let k = 0; ; k++) {
      if ((k & 255) === 0) { const f = (performance.now() - t0) / Math.max(ms, 1e-6); if (f >= 1) break; T = T0 * Math.pow(T1 / T0, f); }
      const o = this.o, m = o.length, r = this.rnd(); if (!m) break;
      if (r < 0.42 && m > 2) {
        let i = this.ri(m), j: number;
        if (this.rnd() < 0.05) { if (this.rnd() < 0.5) { j = i; i = 0; } else j = m - 1; }
        else {
          const x = o[i]; j = this.pos[near[x][this.ri(near[x].length)]]; if (j < 0) continue;
          if (j < i) [i, j] = [j, i];
          if (this.rnd() < 0.5) i++; else j--;
        }
        if (i >= j) continue;
        const x = this.a(i - 1), y = this.a(j + 1), e = this.lk(x, o[j]) + this.lk(o[i], y) - this.lk(x, o[i]) - this.lk(o[j], y);
        if (ok(e)) { for (let p = i, q = j; p < q; p++, q--) { const t = o[p]; o[p] = o[q]; o[q] = t; } this.re(i, j + 1); this.L += e; }
      } else if ((r < 0.75 || !sel.length) && m > 2) {
        const len = 1 + this.ri(Math.min(3, m - 1)), i = this.ri(m - len + 1), a = o[i], b = o[i + len - 1], nb = near[this.rnd() < 0.5 ? a : b];
        let j = this.pos[nb[this.ri(nb.length)]]; if (j < 0) continue; if (this.rnd() < 0.5) j++;
        if (j >= i && j <= i + len) continue;
        const rv = this.rnd() < 0.5, x = this.a(j - 1), z = this.a(j), h = rv ? b : a, t = rv ? a : b, l = this.a(i - 1), rr = this.a(i + len);
        const e = this.lk(l, rr) - this.lk(l, a) - this.lk(b, rr) - this.lk(x, z) + this.lk(x, h) + this.lk(t, z);
        if (ok(e)) { const s = o.splice(i, len); if (rv) s.reverse(); o.splice(j > i ? j - len : j, 0, ...s); this.re(Math.min(i, j), Math.max(i + len, j)); this.L += e; }
      } else if (sel.length && (r < 0.9995 || !this.cm.length)) {
        const x = sel[this.ri(sel.length)]; if (this.pos[x] >= 0) continue;
        let y = this.at[this.unit[x]];
        if (y < 0) { const l = this.inG[this.grp[x]]; if (!l.length) continue; let bg = -Infinity; for (let q = 0; q < 3; q++) { const c = l[this.ri(l.length)], v = this.gain(this.pos[c]); if (v > bg) { bg = v; y = c; } } }
        const py = this.pos[y], g = this.gain(py), l = this.a(py - 1), rr = this.a(py + 1);
        let bc = this.lk(l, x) + this.lk(x, rr) - this.lk(l, rr) + this.stop[x], bi = py;
        for (const q of near[x]) { const p = this.pos[q]; if (p < 0) continue; for (let i = p; i <= p + 1; i++) if (i !== py && i !== py + 1) { const c = this.ins(x, i); if (c < bc) { bc = c; bi = i > py ? i - 1 : i; } } }
        if (ok(bc - g)) { this.remove(py); this.insert(x, bi); }
      } else if (this.cm.length) {
        const c = this.ri(this.cm.length), keep = o.slice(), kl = this.L;
        if ((this.rnd() < 0.5 ? this.drop(c) : this.visit(c)) && !ok(this.L - kl)) this.set(keep);
      }
      if (this.L < bl - 1e-7) { bl = this.L; best = this.o.slice(); }
    }
    this.set(best);
  }
  ids() { return this.o.map(t => this.p.tasks[t].id); }

  /** "I have N seconds": fill the time with what gains most per second. */
  session(budget: number, value: (id: string) => number, rounds = 6) {
    const val = this.p.tasks.map(t => value(t.id)); let best: number[] = [], bv = -1;
    const firsts = this.near.map((_, i) => i).sort((a, b) => this.st[a] - this.st[b] || val[b] / (this.stop[b] + 20) - val[a] / (this.stop[a] + 20)).slice(0, rounds);
    for (const f of [-1, ...firsts]) {
      this.set([]); if (f >= 0 && this.ins(f, 0) <= budget) this.insert(f, 0);
      for (let pass = 0; pass < 3; pass++) {
        for (;;) {
          let br = 0, bt = -1, bi = 0;
          for (let t = 0; t < this.n; t++) if (this.free(t)) { const [c, i] = this.best(t); if (this.L + c <= budget && val[t] / (c + 1) > br) { br = val[t] / (c + 1); bt = t; bi = i; } }
          if (bt < 0) break; this.insert(bt, bi);
        }
        const s = this.sel; this.sel = []; const cm = this.cm; this.cm = []; this.anneal(60, 5); this.sel = s; this.cm = cm;
      }
      const v = this.o.reduce((s, t) => s + val[t], 0); if (v > bv) { bv = v; best = this.o.slice(); }
    }
    this.set(best);
  }
  /** From A to B: stops that alone add at most `limit` to the direct drive, cheapest first, until `cap` is used up. */
  onway(limit: number, cap: number) {
    this.set([]);
    const alone = (t: number) => this.st[t] + this.en[t] + this.stop[t] - this.direct, near = this.p.tasks.map((_, t) => t).filter(t => alone(t) <= limit);
    for (;;) {
      let bc = limit, bt = -1, bi = 0;
      for (const t of near) if (this.free(t)) { const [c, i] = this.o.length ? this.best(t) : [alone(t), 0]; if (c <= bc && (this.o.length ? this.L - this.direct : 0) + c <= cap) { bc = c; bt = t; bi = i; } }
      if (bt < 0) return; this.insert(bt, bi);
    }
  }
  direct = 0;
  /** What one choice is worth: seconds the route gains by using this item rather than the next best one (chosen),
   *  or seconds it would lose by using it (not chosen). `other` is the item it is compared with. */
  why(t: number): { s: number; other: number } {
    const keep = this.o.slice(), l = this.L; let other = -1;
    if (this.pos[t] >= 0) {
      const ban = new Uint8Array(this.n); ban[t] = 1; const had = new Set(this.o); this.remove(this.pos[t]); this.fill(ban); other = this.o.find(x => !had.has(x)) ?? -1;
      if (other < 0) { this.set(keep); return { s: Infinity, other }; }
    } else {
      const u = this.at[this.unit[t]], g = this.grp[t]; let bg = -Infinity; this.insert(t, this.best(t)[1]);
      if (u >= 0) other = u; else for (const y of this.inG[g]) if (y !== t) { const v = this.gain(this.pos[y]); if (v > bg) { bg = v; other = y; } }
      if (other >= 0) this.remove(this.pos[other]);
    }
    this.tidy(); const s = this.L - l; this.set(keep); return { s, other };
  }
  /** Cost of a whole visit: what the route saves without it (or, if it is not visited, what going there adds). */
  trip(c: number): { s: number; used: number[] } {
    const keep = this.o.slice(), l = this.L, used = this.cm[c].filter(t => this.pos[t] >= 0);
    if (used.length) { for (const t of used) this.remove(this.pos[t]); const s = l - this.L; this.set(keep); return { s, used }; }
    const any = this.visit(c); this.tidy(); const s = any ? this.L - l : Infinity; this.set(keep); return { s, used };
  }
  /** Quick, repeatable clean-up of the order: move single stops while that helps. */
  private tidy() { for (let pass = 0; pass < 2; pass++) for (const t of this.o.slice()) { const p = this.pos[t], g = this.gain(p); let bc = g - 1e-6, bi = -1; for (const q of this.near[t]) { const i0 = this.pos[q]; if (i0 >= 0) for (let i = i0; i <= i0 + 1; i++) if (i !== p && i !== p + 1) { const v = this.ins(t, i); if (v < bc) { bc = v; bi = i; } } } if (bi >= 0) { this.remove(p); this.insert(t, bi > p ? bi - 1 : bi); } } }
}
