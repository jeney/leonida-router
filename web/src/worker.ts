import { Engine } from './engine';
import type { Cost, Mode, Options, Points } from './types';

let E: Engine;
const get = async (n: string) => { const r = await fetch(`${import.meta.env.BASE_URL}data/${n}`); if (!r.ok) throw new Error(`${n}: ${r.status}`); return r; };
export type Ask =
  | { k: 'init'; stops: Record<string, number>; access: Record<string, string>; speeds: Record<string, number> }
  | { k: 'route'; o: Options; mode: Mode } | { k: 'sets'; o: Options } | { k: 'lines'; order: string[]; start: Options['start']; end: Options['end'] } | { k: 'stops'; stops: Record<string, number>; access: Record<string, string> }
  | { k: 'drive'; a: { x: number; y: number }; b: { x: number; y: number } } | { k: 'speeds'; speeds: Record<string, number> };

let base: Cost;
const speeds = (s: Record<string, number>, id: number) => E.retime({ ...base, speed_mps: { ...base.speed_mps, ...s } }, f => postMessage({ id, progress: f }));
async function run(m: Ask, id: number) {
  switch (m.k) {
    case 'init': {
      const [p, g, b] = await Promise.all([get('points.json').then(r => r.json() as Promise<Points>), get('graph.json').then(r => r.json()), get('matrix.bin').then(r => r.arrayBuffer())]);
      E = new Engine(p, g, b); E.setStops(m.stops, m.access); base = p.cost; if (Object.keys(m.speeds).length) speeds(m.speeds, id); return true;
    }
    case 'route': return E.route(m.o, m.mode);
    case 'lines': return E.lines(m.order, m.start, m.end);
    case 'sets': return E.setTimes(m.o);
    case 'stops': E.setStops(m.stops, m.access); return true;
    case 'drive': return E.drive(m.a, m.b);
    case 'speeds': speeds(m.speeds, id); return true;
  }
}
let queue: Promise<unknown> = Promise.resolve();
onmessage = (e: MessageEvent<{ id: number; m: Ask }>) => {
  const { id, m } = e.data;
  queue = queue.then(() => run(m, id)).then(r => postMessage({ id, r }), err => postMessage({ id, err: String(err?.message ?? err) }));
};
