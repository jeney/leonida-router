/** Better guesses from play: stop times from the gaps between ticks, speeds from timed drives. */
import type { State } from './store';
import type { Points } from './types';

/** Median stop time per category from ticks made in route order. Breaks and chases are ignored. */
export function stopTimes(s: State, p: Points, min = 4) {
  const cat = new Map(p.tasks.map(t => [t.id, t])), base = new Map(p.cats.map(c => [c.id, c.stop_s])), by = new Map<string, number[]>();
  for (let i = 1; i < s.log.length; i++) {
    const a = s.log[i - 1], b = s.log[i], t = cat.get(b.id)!, gap = (b.t - a.t) / 1000, now = s.stops[t.c] ?? base.get(t.c)!;
    if (b.from !== a.id || gap < 2 || gap > 3 * (b.travel + now) + 240) continue;
    const l = by.get(t.c) ?? []; l.push(Math.max(1, gap - b.travel)); by.set(t.c, l);
  }
  return [...by].filter(([, l]) => l.length >= min).map(([c, l]) => { l.sort((x, y) => x - y); return { cat: c, n: l.length, now: s.stops[c] ?? base.get(c)!, better: Math.round(l[l.length >> 1]) }; }).filter(x => Math.abs(x.better - x.now) > Math.max(2, 0.15 * x.now));
}
/** Speeds that fit timed drives best, pulled towards the current guesses where the drives say little. */
export function fitSpeeds(drives: { s: number; km: number[] }[], v0: number[]) {
  const A = v0.map(() => [0, 0, 0, 0]), b = [0, 0, 0, 0], k = 0.02 * drives.length + 0.05; // unknown: slowness factor per road kind
  for (const d of drives) { const q = d.km.map((m, i) => m / v0[i] / d.s); for (let i = 0; i < 4; i++) { b[i] += q[i]; for (let j = 0; j < 4; j++) A[i][j] += q[i] * q[j]; } }
  for (let i = 0; i < 4; i++) { A[i][i] += k; b[i] += k; }
  for (let i = 0; i < 4; i++) for (let r = 0; r < 4; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = 0; c < 4; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  return v0.map((v, i) => Math.round((v / Math.min(4, Math.max(0.25, b[i] / A[i][i]))) * 10) / 10);
}
