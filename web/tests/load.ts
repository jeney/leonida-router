import { readFileSync } from 'node:fs';
import { Engine } from '../src/engine';
import type { Options, Points } from '../src/types';
const f = (n: string) => new URL(`../public/data/${n}`, import.meta.url);
export const json = <T>(n: string): T => JSON.parse(readFileSync(f(n), 'utf8'));
export const engine = () => { const b = readFileSync(f('matrix.bin')); return new Engine(json<Points>('points.json'), json('graph.json'), b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); };
export const opts = (o: Partial<Options>): Options => ({ cats: [], sets: [], done: [], skip: [], start: null, end: null, car_only: false, optional_trips: false, nearby_s: 60, taxi: false, loot: false, ...o });
