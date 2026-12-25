/** Reads the progress file that Save Garage exports (format "save-garage-progress", version 1).
 *  Untrusted input: size limit, strict fields, everything out of scope is dropped before it is kept or shown. */
import type { Points, Task } from './types';
type Row = { cat: string; name: string; group: string; done: boolean; x?: number; y?: number };
export interface Match { row: string; cat: string; task: string; name: string; sure: boolean }
export interface Preview { tick: Match[]; unsure: Match[]; unmatched: { cat: string; name: string }[]; counts: Record<string, { done: number; total: number }>; onlyMine: string[] }

/** Save Garage category -> ours. Anything not listed here is ignored. */
const ITEMS: Record<string, string[]> = {
  'stunt-jumps': ['stunts'], hoops: ['hoops'], 'base-jumps': ['stunts'], meditations: ['meditations'], races: ['races'], 'race-challenges': ['race_golds'], 'shooting-ranges': ['ranges'],
  'drone-routes': ['drones'], pool: ['pool'], 'mini-golf': ['minigolf'], 'arcade-games': ['videogames'], 'gang-operations': ['gangs'], robberies: ['bank_jobs', 'payday', 'smash', 'stickups'],
};
const COUNTS: Record<string, string> = { cards: 'cards', magazines: 'reading', bookswaps: 'reading', watches: 'styles', magazinestyles: 'styles', waink: 'waink', playlists: 'playlists' };
const shownName = (r: Row) => (r.cat === 'gang-operations' ? 'A gang operation' : r.cat === 'robberies' ? 'A robbery' : r.name);
export const toMap = (gx: number, gy: number) => ({ x: (gx + 16384) / 32, y: (16384 - gy) / 32 });
const words = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => !['the', 'meditation', 'base', 'jump', 'top', 'fun', 'drones', 'range', 'opponent', 'pool', 'bank', 'trial', 'spot', 'golf', 'adventure', 'raceway', ''].includes(w));
const like = (a: string, b: string) => { const A = new Set(words(a)), B = new Set(words(b)); if (!A.size || !B.size) return 0; let k = 0; for (const w of A) if (B.has(w)) k++; return (2 * k) / (A.size + B.size); };

export function parse(text: string): { rows: Row[]; counts: Preview['counts'] } {
  if (text.length > 5e6) throw new Error('The file is too large.');
  let d: any; try { d = JSON.parse(text); } catch { throw new Error('This is not a JSON file.'); }
  if (d?.format !== 'save-garage-progress' || d.version !== 1 || !Array.isArray(d.items) || !Array.isArray(d.categories)) throw new Error('This is not a Save Garage progress file (version 1).');
  if (d.items.length > 10000 || d.categories.length > 200) throw new Error('The file has too many entries.');
  const rows: Row[] = [], counts: Preview['counts'] = {}, str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 160) : '');
  const n = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e5;
  for (const i of d.items) {
    if (typeof i !== 'object' || i === null || !Object.hasOwn(ITEMS, str(i.category)) || typeof i.done !== 'boolean') continue;
    // Names of operations and robberies can give the story away: they are used for matching, never shown.
    rows.push({ cat: i.category, name: str(i.name), group: str(i.group), done: i.done, ...(n(i.x) && n(i.y) ? toMap(i.x, i.y) : {}) });
  }
  for (const c of d.categories) if (typeof c === 'object' && c !== null && Object.hasOwn(COUNTS, str(c.id)) && n(c.done) && n(c.total) && c.done >= 0) {
    const k = COUNTS[c.id], o = (counts[k] ??= { done: 0, total: 0 }); o.done += c.done; o.total += c.total;
  }
  return { rows, counts };
}

export function preview(text: string, p: Points, done: Record<string, number>): Preview {
  const { rows, counts } = parse(text), out: Preview = { tick: [], unsure: [], unmatched: [], counts, onlyMine: [] }, used = new Set<string>();
  const pick = (r: Row, t: Task, sure: boolean) => { used.add(t.id); if (r.done) { if (!done[t.id]) (sure ? out.tick : out.unsure).push({ row: shownName(r), cat: r.cat, task: t.id, name: t.n, sure }); } else if (done[t.id] && sure) out.onlyMine.push(t.id); };
  // with coordinates: nearest pin of that kind, closest pairs first
  const kind = (t: Task, r: Row) => ITEMS[r.cat].includes(t.c) && (r.cat !== 'stunt-jumps' || t.id.startsWith('stunt')) && (r.cat !== 'base-jumps' || t.id.startsWith('base'));
  const placed = rows.filter(r => r.x !== undefined), pairs: [number, Row, Task][] = [];
  for (const r of placed) for (const t of p.tasks) if (kind(t, r)) { const d = Math.hypot(t.x - r.x!, t.y - r.y!); if (d < 6) pairs.push([d, r, t]); }
  pairs.sort((a, b) => a[0] - b[0]); const taken = new Set<Row>();
  for (const [d, r, t] of pairs) if (!taken.has(r) && !used.has(t.id)) { taken.add(r); pick(r, t, d <= 1.5); }
  for (const r of placed) if (!taken.has(r) && r.done) out.unmatched.push({ cat: r.cat, name: shownName(r) });
  // by name. A range counts only when every course there has gold.
  let named = rows.filter(r => r.x === undefined);
  const range = new Map<string, Row>(); for (const r of named) if (r.cat === 'shooting-ranges') { const k = r.name.split(',')[0]; const o = range.get(k); if (o) o.done &&= r.done; else range.set(k, { ...r, name: k }); }
  named = [...named.filter(r => r.cat !== 'shooting-ranges'), ...range.values()];
  const best = named.map(r => { const c = p.tasks.filter(t => kind(t, r)).map(t => [like(r.name, t.n), t] as const).sort((a, b) => b[0] - a[0]); return { r, s: c[0]?.[0] ?? 0, t: c[0]?.[1], second: c.find(x => x[1].u !== c[0][1].u)?.[0] ?? 0 }; }).sort((a, b) => b.s - a.s);
  for (const { r, s, t, second } of best) {
    if (t && s >= 0.6 && !used.has(t.id) && s > second) pick(r, t, s >= 0.99);
    else if (r.done) out.unmatched.push({ cat: r.cat, name: shownName(r) });
  }
  return out;
}
