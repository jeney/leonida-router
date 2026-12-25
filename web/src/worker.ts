import { Engine } from './engine';
import type { Cost, Fixes, Mode, Options, Points } from './types';

let E: Engine;
const get = async (n: string) => { const r = await fetch(`${import.meta.env.BASE_URL}data/${n}`); if (!r.ok) throw new Error(`${n}: ${r.status}`); return r; };
export type Ask =
  | { k: 'init'; fixes: Fixes; speeds: Record<string, number> } | { k: 'fix'; fixes: Fixes }
  | { k: 'route'; o: Options; mode: Mode } | { k: 'sets'; o: Options } | { k: 'lines'; order: string[]; start: Options['start']; end: Options['end'] }
  | { k: 'why'; o: Options; order: string[]; id: string } | { k: 'trips'; o: Options; order: string[] }
  | { k: 'drive'; a: { x: number; y: number }; b: { x: number; y: number } } | { k: 'speeds'; speeds: Record<string, number> };

let base: Cost;
const speeds = (s: Record<string, number>, id: number) => E.retime({ ...base, speed_mps: { ...base.speed_mps, ...s } }, f => postMessage({ id, progress: f }));
async function run(m: Ask, id: number) {
  switch (m.k) {
    case 'init': {
      const [p, g, b] = await Promise.all([get('points.json').then(r => r.json() as Promise<Points>), get('graph.json').then(r => r.json()), get('matrix.bin').then(r => r.arrayBuffer())]);
      E = new Engine(p, g, b); base = { ...p.cost }; E.fix(m.fixes); if (Object.keys(m.speeds).length) speeds(m.speeds, id); return { sites: p.sites, tasks: p.tasks, groups: p.groups };
    }
    case 'route': return E.route(m.o, m.mode);
    case 'lines': return E.lines(m.order, m.start, m.end);
    case 'sets': return E.setTimes(m.o);
    case 'fix': E.fix(m.fixes); return { sites: E.p.sites, tasks: E.p.tasks, groups: E.p.groups };
    case 'why': return E.why(m.o, m.order, m.id);
    case 'trips': return E.trips(m.o, m.order);
    case 'drive': return E.drive(m.a, m.b);
    case 'speeds': speeds(m.speeds, id); return true;
  }
}
let queue: Promise<unknown> = Promise.resolve();
onmessage = (e: MessageEvent<{ id: number; m: Ask }>) => {
  const { id, m } = e.data;
  queue = queue.then(() => run(m, id)).then(r => postMessage({ id, r }), err => postMessage({ id, err: String(err?.message ?? err) }));
};
