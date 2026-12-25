/** Files written by `leonida publish`. Field names are short because there are many tasks. */
export interface Task {
  id: string; n: string; c: string; g: string; u: string; s: number; t: number;
  car: number; off: number; on: number; tags: string[]; x: number; y: number; d?: string; h?: string;
}
export interface Group { id: string; cat: string; set: string | null; need: number }
export interface Cat {
  id: string; label: string; class: string; need?: number; game_total?: number; unit?: string; note?: string;
  stop_s: number; display?: string; bonus?: boolean; now: boolean; std: boolean; /** likely open early in the story; I can change it */ ready?: boolean;
}
export interface CardSet { id: string; name: string; size: number; missing: number }
export type Site = [x: number, y: number, half: number, node: number, offroad: number, mode: string, pickup?: number];
/** One drawn piece of a leg: on the road, on foot, or on the water. */
export interface Line { leg: number; off: '' | 'foot' | 'wet'; pts: [number, number][] }
export interface Cost {
  speed_mps: Record<'highway' | 'main' | 'street' | 'minor', number>; walk_mps: number; boat_mps: number; boat_get_s: number;
  taxi_flat_s: number; taxi_get_car_s: number; trip_fee_s?: number;
}
export interface Points {
  build: string; attribution: string; sites: Site[]; boats: [string, number, number][]; tasks: Task[]; groups: Group[]; cats: Cat[]; sets: CardSet[];
  rank: { alone_s: Record<string, number>; skip: string[]; chosen: string[] } | null; cost: Cost; link_mps: [number, number];
}
export interface GraphFile { build: string; nodes: number[]; edges: number[][]; ways: Record<string, number[]>; /** boat sites: [pickup, seconds one way, road node] for every pickup */ sail: Record<string, [number, number, number][]>; direct: [number, number, number][] }
export interface PlanFile { name: string; label: string; order: string[]; total: number; stops: number; order_gap?: number }

/** On an island: whether a boat is at hand, and which sites are on the same land. */
export interface Start { x: number; y: number; boat?: boolean; isle?: number[] }
export type Kind = 'needed' | 'replaceable' | 'not_needed';
/** An island or remote area, and what the route does with it. */
export interface Trip { ids: string[]; used: string[]; needed: string[]; /** seconds the whole visit costs, or would add */ s: number; off: boolean }
/** My own changes to the map data. */
export interface Fixes { stops: Record<string, number>; access: Record<string, string>; noboat: number[]; boat_s: number | null; pins: Record<string, { x: number; y: number }>; mine: Mine[] }
/** A card I placed myself, because the map data has no place for it. */
export interface Mine { id: string; set: string; n: string; x: number; y: number }
export interface Options {
  cats: string[]; sets: string[]; done: string[]; skip: string[];
  start: Start | null; end: { x: number; y: number } | null;
  car_only: boolean; taxi: boolean; loot: boolean;
}
export interface Leg { id: string; travel: number; stop: number; mode: string }
export interface Short { missing: number; cheapest: string[] }
export interface Route { legs: Leg[]; total: number; short: Record<string, Short>; lines: Line[]; added?: number; kinds: Record<string, Kind> }
export type Mode =
  | { kind: 'full'; ms: number; init?: string[] }
  | { kind: 'session'; minutes: number }
  | { kind: 'onway'; limit: number; cap: number }
  | { kind: 'given'; order: string[] };
