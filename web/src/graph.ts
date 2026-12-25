/** Road graph in the browser: times from any position, road lines for drawing, new matrix after speed changes. */
import type { Cost, GraphFile, Points, Start } from './types';

const U = 32;
export class Graph {
  n: number; nx: Float32Array; private head: Int32Array; private adj: Int32Array; private to: Int32Array; w: Float32Array;
  dist: Float64Array; private from: Int32Array;
  constructor(public f: GraphFile, private p: Points, public cost: Cost) {
    this.n = f.nodes.length / 2; this.nx = Float32Array.from(f.nodes, v => v / 100);
    const E = f.edges.length; this.w = new Float32Array(E); this.head = new Int32Array(this.n + 1); this.adj = new Int32Array(2 * E); this.to = new Int32Array(2 * E);
    for (const e of f.edges) { this.head[e[0] + 1]++; this.head[e[1] + 1]++; }
    for (let i = 0; i < this.n; i++) this.head[i + 1] += this.head[i];
    const at = this.head.slice();
    f.edges.forEach((e, i) => { this.adj[at[e[0]]] = i; this.to[at[e[0]]++] = e[1]; this.adj[at[e[1]]] = i; this.to[at[e[1]]++] = e[0]; });
    this.dist = new Float64Array(this.n); this.from = new Int32Array(this.n); this.speed(cost);
  }
  speed(cost: Cost) {
    this.cost = cost; const s = cost.speed_mps, v = [s.highway, s.main, s.street, s.minor, ...this.p.link_mps];
    this.f.edges.forEach((e, i) => (this.w[i] = Math.max(e[2] / v[e[3]], 1e-4)));
  }
  /** Dijkstra from seeds [node, seconds]. Fills dist and from. */
  run(seeds: [number, number][], stopAt = -1) {
    const { dist, from, head, adj, to, w } = this; dist.fill(Infinity); from.fill(-1);
    const hn: number[] = [], hd: number[] = [];
    const push = (n: number, d: number) => { let i = hn.length; hn.push(n); hd.push(d); while (i) { const p = (i - 1) >> 1; if (hd[p] <= d) break; hn[i] = hn[p]; hd[i] = hd[p]; i = p; } hn[i] = n; hd[i] = d; };
    for (const [n, d] of seeds) if (d < dist[n]) { dist[n] = d; push(n, d); }
    while (hn.length) {
      const u = hn[0], du = hd[0], ln = hn.pop()!, ld = hd.pop()!, m = hn.length;
      if (m) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= m) break; if (c + 1 < m && hd[c + 1] < hd[c]) c++; if (hd[c] >= ld) break; hn[i] = hn[c]; hd[i] = hd[c]; i = c; } hn[i] = ln; hd[i] = ld; }
      if (du > dist[u]) continue; if (u === stopAt) return;
      for (let k = head[u]; k < head[u + 1]; k++) { const v = to[k], d = du + w[adj[k]]; if (d < dist[v]) { dist[v] = d; from[v] = adj[k]; push(v, d); } }
    }
  }
  geom(e: number, rev = false): [number, number][] {
    const q = this.f.edges[e], out: [number, number][] = []; let x = 0, y = 0;
    for (let i = 4; i < q.length; i += 2) { x += q[i]; y += q[i + 1]; out.push([x / 100, y / 100]); }
    return rev ? out.reverse() : out;
  }
  /** Nearest road point: metres away, and seeds for run(). */
  enter(x: number, y: number) {
    let bd = Infinity, be = 0, bf = 0, bp: [number, number] = [x, y];
    this.f.edges.forEach((e, i) => {
      let px = e[4] / 100, py = e[5] / 100; const segs = (e.length - 6) / 2;
      const near = Math.hypot(px - x, py - y); if (near - e[2] / U - 1 > bd) return;
      for (let k = 6, s = 0; k < e.length; k += 2, s++) {
        const qx = px + e[k] / 100, qy = py + e[k + 1] / 100, dx = qx - px, dy = qy - py, l = dx * dx + dy * dy;
        const f = l ? Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / l)) : 0, d = Math.hypot(px + f * dx - x, py + f * dy - y);
        if (d < bd) { bd = d; be = i; bf = (s + f) / segs; bp = [px + f * dx, py + f * dy]; } px = qx; py = qy;
      }
    });
    const e = this.f.edges[be], m = bd * U, c = this.cost, t = Math.min(m / c.walk_mps, c.boat_get_s + m / c.boat_mps);
    return { m, t, p: bp, seeds: [[e[0], t + this.w[be] * bf], [e[1], t + this.w[be] * (1 - bf)]] as [number, number][] };
  }
  /** Seconds from a position to every site. On an island it matters whether a boat is at hand. */
  times(o: Start) {
    const { x, y } = o, e = this.enter(x, y), c = this.cost, isle = new Set(o.isle ?? []), sea = o.isle ? e.m / (o.boat ? c.boat_mps : 1.5) : e.t;
    this.run(e.seeds.map(([n, t]) => [n, t - e.t + sea] as [number, number]));
    return Float64Array.from(this.p.sites, (s, i) => {
      const t = this.dist[s[3]] + s[2], d = Math.hypot(s[0] - x, s[1] - y) * U; if (d < 60 || isle.has(i)) return Math.min(t, (d < 60 ? d : 1.2 * d) / c.walk_mps);
      return o.boat && s[5] === 'boat' ? Math.min(t, (1.3 * d) / c.boat_mps) : t; // straight to the next island
    });
  }
  /** Road line between two nodes (or from the last run() when from is -1), plus metres per road kind. */
  line(a: number, b: number) {
    if (a >= 0) this.run([[a, 0]], b);
    const km = [0, 0, 0, 0], parts: [number, number][][] = [];
    for (let v = b; this.from[v] >= 0;) { const e = this.from[v], q = this.f.edges[e], u = q[0] === v ? q[1] : q[0]; parts.push(this.geom(e, q[1] !== v)); km[Math.min(3, q[3])] += q[2]; v = u; }
    return { pts: parts.reverse().flat(), km };
  }
  /** Whole matrix with the current speeds. Takes several seconds, so report progress. */
  matrix(progress?: (f: number) => void) {
    const s = this.p.sites, S = s.length, T = new Float32Array(S * S), by = new Map<number, number[]>();
    s.forEach((q, i) => { const l = by.get(q[3]); if (l) l.push(i); else by.set(q[3], [i]); });
    let k = 0;
    for (const [node, list] of by) {
      this.run([[node, 0]]);
      for (const i of list) for (let j = 0; j < S; j++) T[i * S + j] = i === j ? 0 : this.dist[s[j][3]] + s[i][2] + s[j][2];
      if (progress && ++k % 40 === 0) progress(k / by.size);
    }
    for (const [i, j, t] of this.f.direct) if (t < T[i * S + j]) T[i * S + j] = T[j * S + i] = t;
    return T;
  }
}
export function unpack(buf: ArrayBuffer, S: number) {
  const q = new Uint16Array(buf), T = new Float32Array(S * S); let k = 0;
  if (q.length !== (S * (S - 1)) / 2) throw new Error('matrix does not match the points');
  for (let i = 0; i < S; i++) for (let j = i + 1; j < S; j++, k++) T[i * S + j] = T[j * S + i] = q[k] === 65535 ? Infinity : q[k] / 10;
  return T;
}
