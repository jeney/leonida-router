import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import './style.css';
import { preview } from './importer';
import { fitSpeeds, stopTimes } from './learn';
import { color, MapView, type Base, type Look } from './map';
import { clean, exportText, fresh, importText, known, latest, load, remember, save, TAGS, type Pos, type Show, type State, type Tag } from './store';
import type { Cat, Fixes, GraphFile, Leg, Line, Mode, Options, PlanFile, Points, Route, Site, Task, Trip } from './types';
import type { Ask } from './worker';

// ---------- small helpers ----------
type Kid = Node | string | null | false | undefined;
function h(tag: string, props: Record<string, unknown> = {}, ...kids: Kid[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'c') e.style.setProperty('--c', v as string);
    else if (k === 'checked' || k === 'value' || k === 'disabled' || k === 'selected') (e as never as Record<string, unknown>)[k] = v;
    else e.setAttribute(k, String(v));
  }
  e.append(...kids.filter((x): x is Node | string => !!x || x === '')); return e;
}
const $ = (id: string) => document.getElementById(id)!;
const mins = (s: number) => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
const how: Record<string, string> = { drive_by: 'drive', short_walk: 'drive, then walk', swim: 'drive, then swim', boat: 'by boat', taxi: 'taxi' };
const btn = (text: string, on: () => void, cls = '') => h('button', { onclick: on, class: cls, type: 'button' }, text);

const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const waiting = new Map<number, { ok: (r: never) => void; no: (e: Error) => void; p?: (f: number) => void }>(); let nextId = 1;
w.onmessage = e => { const q = waiting.get(e.data.id); if (!q) return; if (e.data.progress !== undefined) return q.p?.(e.data.progress); waiting.delete(e.data.id); e.data.err ? q.no(new Error(e.data.err)) : q.ok(e.data.r as never); };
w.onerror = e => { for (const q of waiting.values()) q.no(new Error(e.message || 'The planner stopped.')); waiting.clear(); };
const ask = <T>(m: Ask, p?: (f: number) => void) => new Promise<T>((ok, no) => { const id = nextId++; waiting.set(id, { ok: ok as never, no, p }); w.postMessage({ id, m }); });

const fixes = (s = S): Fixes => ({ stops: s.stops, access: s.access, noboat: s.noboat.map(n => P.boats.findIndex(b => b[0] === n)).filter(i => i >= 0), boat_s: s.boat_s, pins: s.pins, mine: s.mine });
/** Send my corrections to the planner and take over the changed places. */
const tell = () => ask<Places>({ k: 'fix', fixes: fixes() }).then(took);
interface Places { sites: Site[]; tasks: Task[]; groups: Points['groups'] }
function took(r: Places) { P.sites = r.sites; P.tasks = r.tasks; P.groups = r.groups; groupSet = new Map(P.groups.map(x => [x.id, x.set])); T = new Map(P.tasks.map(t => [t.id, t])); areaMemo.clear(); if (route?.legs.some(l => !T.has(l.id))) route = null; draw(); pins(); boats(); }

// ---------- state ----------
let P: Points, S: State, base: Base, map: MapView, T: Map<string, Task>, plans: Map<string, PlanFile>, route: Route | null = null, tab = 'plan', only = '', G: GraphFile;
let mode: { k: 'full' | 'session' | 'onway'; minutes: number; to: Pos | null } = { k: 'full', minutes: 45, to: null }, busy = 0, error = '', deeper: { route: Route; order: string[]; saves: number } | null = null, deepNote = '';
const undo: { s: string; what: string }[] = []; let placing: ((p: Pos) => void) | null = null;
const cat = (id: string) => P.cats.find(c => c.id === id)!;
const isNow = (c: Cat, s = S) => !s.now_only || (s.now[c.id] ?? c.ready ?? c.now), isOn = (c: Cat, s = S) => !c.bonus && (s.on[c.id] ?? c.std) && isNow(c, s);
const picked = (c: Cat, s = S) => isOn(c, s) && (!s.pick.length || s.pick.includes(c.id));
const chosen = (s = S) => s.sets ?? P.rank?.chosen ?? P.sets.slice(0, 15).map(x => x.id);
const robbery = new Set(['bank_jobs', 'bank_vaults', 'payday', 'smash', 'stickups', 'gangs']);
const CALM = new Set(['cards', 'flamingos', 'waink', 'reading', 'styles', 'playlists', 'meditations', 'hoops']);
const opts = (s = S): Options => ({ cats: P.cats.filter(c => picked(c, s)).map(c => c.id), sets: chosen(s), done: Object.keys(s.done), skip: s.now_only ? [...s.skip, ...s.later] : s.skip, start: s.pos && { x: s.pos.x, y: s.pos.y, ...(landOf(s.pos) ? { boat: !!s.pos.boat, isle: landOf(s.pos)! } : {}) }, end: mode.k === 'onway' && mode.to ? { x: mode.to.x, y: mode.to.y } : null, car_only: s.car_only, taxi: s.taxi, loot: s.loot });
/** The same settings give the same key, and the same key gives the same route. */
const keyOf = (s = S) => { const o = opts(s), f = fixes(s), sort = (q: string[]) => [...q].sort(), ent = (q: object) => Object.entries(q).sort(([x], [y]) => (x < y ? -1 : 1)); return JSON.stringify([P.build, sort(o.cats), sort(o.sets), sort(o.done), sort(o.skip), o.start && [o.start.x, o.start.y, o.start.boat ?? 0], o.car_only, o.taxi, o.loot, ent(f.stops), ent(f.access), f.noboat, f.boat_s, ent(f.pins), f.mine, ent(s.speeds)]); };

// ---------- islands ----------
let lands: { box: number[]; rings: [number, number][][]; main: boolean }[] | null = null;
const inside = (x: number, y: number, rings: [number, number][][]) => { let c = false; for (const q of rings) for (let i = 0, j = q.length - 1; i < q.length; j = i++) if (q[i][1] > y !== q[j][1] > y && x < ((q[j][0] - q[i][0]) * (y - q[i][1])) / (q[j][1] - q[i][1]) + q[i][0]) c = !c; return c; };
function landAt(x: number, y: number) {
  if (!lands) {
    lands = base.land.map(poly => { const rings = poly.map(f => { const o: [number, number][] = []; let u = 0, v = 0; for (let i = 0; i < f.length; i += 2) { u += f[i]; v += f[i + 1]; o.push([u / 100, v / 100]); } return o; }), xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1]); return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], rings, main: false }; });
    // land that the road network reaches is not an island
    const N = G.nodes.length / 2, up = Int32Array.from({ length: N }, (_, i) => i), top = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }; for (const e of G.edges) up[top(e[0])] = top(e[1]);
    const size = new Map<number, number>(); for (let i = 0; i < N; i++) size.set(top(i), (size.get(top(i)) ?? 0) + 1); const big = [...size].sort((p, q) => q[1] - p[1])[0][0];
    for (let i = 0; i < N; i++) if (top(i) === big) { const u = G.nodes[2 * i] / 100, v = G.nodes[2 * i + 1] / 100; for (const l of lands) if (!l.main && u >= l.box[0] && u <= l.box[2] && v >= l.box[1] && v <= l.box[3] && inside(u, v, l.rings)) { l.main = true; break; } }
  }
  return lands.find(l => x >= l.box[0] && x <= l.box[2] && y >= l.box[1] && y <= l.box[3] && inside(x, y, l.rings));
}
const isleMemo = new Map<string, number[] | null>();
/** Null on the mainland. On an island: the places on the same land. On open water: none. */
function landOf(p: { x: number; y: number }): number[] | null {
  const k = `${p.x},${p.y},${P.sites.length}`; let r = isleMemo.get(k); if (r !== undefined) return r;
  const l = landAt(p.x, p.y); let near = Infinity; if (!l) for (let i = 0; i < G.nodes.length; i += 2) near = Math.min(near, Math.hypot(G.nodes[i] / 100 - p.x, G.nodes[i + 1] / 100 - p.y));
  r = l?.main || near < 3 ? null : l ? P.sites.flatMap((s, i) => (inside(s[0], s[1], l.rings) ? [i] : [])) : []; isleMemo.set(k, r); return r;
}
/** Set where I am. On an island the route depends on whether I have a boat, so ask. */
function goTo(p: Pos) {
  if (!landOf(p)) return change('', () => { S.pos = { x: p.x, y: p.y, label: p.label }; });
  const d = $('dlg') as HTMLDialogElement, set = (boat: boolean) => () => { d.close(); change('', () => { S.pos = { x: p.x, y: p.y, label: p.label, boat }; }); };
  d.replaceChildren(h('h3', {}, landAt(p.x, p.y) ? 'You are on an island' : 'You are on the water'), h('p', {}, 'Do you have a boat there?'), h('div', { class: 'row' }, btn('Yes, I have a boat', set(true), 'go'), btn('No boat', set(false)))); d.showModal();
}

/** Every change goes through here, so every change can be undone. */
function change(what: string, f: () => void, replan = true) {
  undo.push({ s: JSON.stringify(S), what }); if (undo.length > 60) undo.shift();
  f(); save(S); if (what) toast(what, true); refresh(replan);
}
function undoLast() { const u = undo.pop(); if (!u) return; const sp = JSON.stringify(S.speeds); S = clean(JSON.parse(u.s), P); save(S); $('toast').className = ''; tell(); if (sp !== JSON.stringify(S.speeds)) ask({ k: 'speeds', speeds: S.speeds }); refresh(true); }
let toastT = 0;
function toast(t: string, canUndo = false) { const e = $('toast'); e.replaceChildren(h('span', {}, t), canUndo ? btn('Undo', undoLast) : ''); e.className = 'on'; clearTimeout(toastT); toastT = window.setTimeout(() => (e.className = ''), 7000); }
function refresh(replan: boolean) { draw(); pins(); boats(); map.here(S.pos); if (replan) plan(); }
const doneUnits = () => new Set(Object.keys(S.done).map(i => T.get(i)?.u));
function pins() {
  const u = doneUnits(), open = tab === 'plan' && partOpen >= 0 && full && full.r === route ? full.parts[partOpen].stops.flatMap(x => x.legs) : route?.legs ?? [], inR = new Set(open.map(l => l.id)), kinds = route?.kinds ?? {};
  const look = (t: Task): Look | null => {
    if (!t.on || (only && t.c !== only)) return null; if (inR.has(t.id)) return kinds[t.id] === 'needed' ? 'needed' : 'used'; if (u.has(t.u)) return only || S.show === 'all' ? 'done' : null;
    if (partOpen >= 0 && tab === 'plan') return null; if (only) return isOn(cat(t.c)) && kinds[t.id] !== 'not_needed' ? 'spare' : 'no';
    if (S.show === 'route') return null; if (kinds[t.id] === 'replaceable' || kinds[t.id] === 'needed') return 'spare'; return S.show === 'all' && (cat(t.c).bonus || isNow(cat(t.c))) ? 'no' : null;
  };
  map.pins(P.tasks.flatMap(t => { const l = look(t); return l ? [{ t, l }] : []; }));
}
/** Known places to get a boat. With "This route" only the ones the route uses. */
function boats() { const use = usedBoats(); map.boats(P.boats.flatMap((b, i) => (S.show !== 'route' || use.has(i) ? [{ i, name: b[0], x: b[1], y: b[2], off: S.noboat.includes(b[0]), used: use.has(i) }] : [])), boatBox); }
const usedBoats = () => new Set((route?.legs ?? []).flatMap(l => { const s = P.sites[T.get(l.id)?.s ?? -1]; return s?.[5] === 'boat' && s[6] !== undefined ? [s[6]] : []; }));
function boatBox(i: number) {
  const name = P.boats[i][0], no = S.noboat.includes(name), d = $('dlg') as HTMLDialogElement;
  d.replaceChildren(h('h3', {}, name), h('p', {}, no ? 'You marked this place: no boat here.' : usedBoats().has(i) ? 'Known place for a boat. The route uses it.' : 'Known place for a boat. The route does not use it.'), h('div', { class: 'row' }, btn(no ? 'There is a boat here' : 'No boat here', () => { d.close(); change(no ? `${name}: boat is back` : `${name}: no boat`, () => { S.noboat = no ? S.noboat.filter(x => x !== name) : [...S.noboat, name]; tell(); }); }, no ? 'go' : ''), btn('Close', () => d.close(), 'plain'))); d.showModal();
}
let groupSet: Map<string, string | null>; const setOf = (t: Task) => groupSet.get(t.g);

/** Counted things done per category; card sets count when complete. */
function progress(c: Cat) {
  const u = doneUnits(), per = new Map<string, Set<string>>(); for (const t of P.tasks) if (t.c === c.id && u.has(t.u)) { if (!per.has(t.g)) per.set(t.g, new Set()); per.get(t.g)!.add(t.u); }
  const all = [...per.values()].reduce((s, x) => s + x.size, 0);
  if (c.id !== 'cards') return { done: all, need: c.need ?? 0, all };
  const by = setProgress(per); return { done: P.sets.filter(x => by.get(x.id)! >= x.size).length, need: c.need!, all };
}
function setProgress(per?: Map<string, Set<string>>) {
  if (!per) { per = new Map(); const u = doneUnits(); for (const t of P.tasks) if (t.c === 'cards' && u.has(t.u)) { if (!per.has(t.g)) per.set(t.g, new Set()); per.get(t.g)!.add(t.u); } }
  const by = new Map(P.sets.map(x => [x.id, 0])); for (const g of P.groups) if (g.set) by.set(g.set, by.get(g.set)! + Math.min(g.need, per.get(g.id)?.size ?? 0)); return by;
}

// ---------- planning ----------
let planT = 0, planNo = 0;
function plan(delay = 250, longer = 0) {
  clearTimeout(planT); const no = ++planNo; deeper = null; deepNote = '';
  planT = window.setTimeout(async () => {
    if (mode.k === 'onway' && (!S.pos || !mode.to)) { route = null; draw(); return showRoute(); }
    busy = no; error = ''; draw();
    const key = keyOf(), one = S.pick.length === 1 ? S.pick[0] : same(S.pick, calm()) ? 'calm' : S.pick.length ? '' : 'everything';
    if (mode.k === 'full' && one && !plans.has(one) && READY.has(one)) { const f = await fetch(`${import.meta.env.BASE_URL}data/plans/${one}.json`).then(r => r.json() as Promise<PlanFile>).catch(() => null); if (f) plans.set(one, f); if (no !== planNo) return; }
    // the saved deep plan is the answer for the standard settings, my own last answer for all others
    const deepOne = plans.get(one), std = { ...fresh(), pick: S.pick, pos: null }, saved = known(key) ?? (deepOne && key === keyOf(std) ? deepOne.order : null);
    const m: Mode = mode.k === 'full' ? (saved && !longer ? { kind: 'given', order: saved } : { kind: 'full', ms: longer || 1800, init: [...(saved ?? latest()), ...(plans.get('everything')?.order ?? [])] }) : mode.k === 'session' ? { kind: 'session', minutes: mode.minutes } : { kind: 'onway', limit: S.nearby_s, cap: 600 };
    try {
      let r = await ask<Route>({ k: 'route', o: opts(), mode: m }); if (no !== planNo) return;
      if (longer && saved) { const old = await ask<Route>({ k: 'route', o: opts(), mode: { kind: 'given', order: saved } }); if (no !== planNo) return; toast(old.total - r.total > 1 ? `Found a route that is ${mins(old.total - r.total)} shorter` : 'Nothing shorter found'); if (old.total <= r.total) r = old; }
      route = r; if (mode.k === 'full') remember(key, r.legs.filter(l => T.get(l.id)?.c !== 'fences').map(l => l.id));
    } catch (e) { if (no !== planNo) return; error = (e as Error).message; }
    busy = 0; draw(); pins(); boats(); showRoute(); if (mode.k === 'full' && S.solver.url && S.solver.token) deep(no);
  }, delay);
}
const READY = new Set(['calm', 'flamingos', 'waink', 'reading', 'styles', 'hoops', 'stunts', 'drones']), calm = () => P.cats.filter(c => CALM.has(c.id) && isOn(c)).map(c => c.id), same = (a: string[], b: string[]) => a.length === b.length && a.every(x => b.includes(x));
/** Neighbouring legs at the same place are one stop. */
interface Stop { legs: Leg[]; first: number; travel: number; time: number }
function stopsOf(r: Route) { const out: Stop[] = []; let s = -1; r.legs.forEach((l, i) => { const x = T.get(l.id)!.s; if (x !== s) out.push({ legs: [], first: i, travel: l.travel, time: l.travel }); const o = out[out.length - 1]; o.legs.push(l); o.time += l.stop; s = x; }); return out; }
const wayTo = (l: Leg, before?: Leg) => {
  const s = P.sites[T.get(l.id)!.s], p = before && P.sites[T.get(before.id)!.s];
  if (l.mode !== 'boat' || s[6] === undefined) return (p?.[5] === 'boat' ? 'boat back, then ' : '') + (how[l.mode] ?? '');
  return p?.[5] === 'boat' && p[6] === s[6] ? 'stay in the boat' : `drive, then boat from ${P.boats[s[6]][0]}`;
};
function showRoute(fit = true) {
  if (tab === 'plan') return showPlan(fit);
  const st = route ? stopsOf(route).slice(0, 5) : [];
  map.route(route?.lines ?? [], i => ({ c: '#ff7a66', o: Math.max(0.12, 1 - i * 0.06) }), st.map((x, i) => { const t = T.get(x.legs[0].id)!; return { id: t.id, at: t, n: i + 1, c: color(t.c), label: `Stop ${i + 1}: ${t.n}` }; }), detail);
  if (fit && route?.legs.length) map.fit([...(S.pos ? [S.pos] : []), ...st.map(x => T.get(x.legs[0].id)!)], pad());
}

// ---------- the local solver, optional ----------
async function solver(path: string, body?: unknown) {
  const r = await fetch(S.solver.url.replace(/\/+$/, '') + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${S.solver.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(r.status === 401 ? 'wrong token' : `answer ${r.status}`); return r.json();
}
async function deep(no: number) {
  const o = opts(); if (S.skip.length || o.taxi || o.loot || Object.keys(S.stops).length || Object.keys(S.speeds).length || Object.keys(S.access).length || S.noboat.length || S.boat_s !== null || Object.keys(S.pins).length || S.mine.length || o.start?.isle || o.skip.length) { deepNote = 'Deep solver not used: it does not know your skips, taxi, loot, pins, boats or changed times.'; return draw(); }
  try {
    deepNote = 'Deep solver is working…'; draw();
    const { job } = await solver('/solve', { done: o.done, start: o.start, cats: o.cats, sets: o.sets, car_only: o.car_only, seconds: 20, init: route?.legs.map(l => l.id) ?? [] });
    for (let i = 0; i < 60 && no === planNo; i++) {
      await new Promise(r => setTimeout(r, 1500)); const j = await solver(`/job/${encodeURIComponent(job)}`); if (j.state === 'running') continue; if (no !== planNo) return;
      if (j.state !== 'done' || !Array.isArray(j.order)) throw new Error('no result');
      const r = await ask<Route>({ k: 'route', o, mode: { kind: 'given', order: j.order.filter((x: unknown) => typeof x === 'string' && T.has(x)) } }), saves = (route?.total ?? 0) - r.total;
      deepNote = saves > 5 ? '' : 'Deep solver: nothing faster found.'; if (saves > 5) deeper = { route: r, order: r.legs.map(l => l.id), saves }; return draw();
    }
  } catch (e) { if (no === planNo) { deepNote = `Deep solver not reached (${(e as Error).message}). The quick route works without it.`; draw(); } }
}

// ---------- actions ----------
function tick(ids: string[], from?: string) {
  if (from !== 'area') $('view').scrollTop = 0;
  const t = T.get(ids[ids.length - 1])!, prev = S.log.at(-1)?.id ?? '', leg = route?.legs[0];
  change(ids.length > 1 ? `${ids.length} ticked` : `${t.n} ticked`, () => {
    const now = Date.now(); for (const i of ids) { S.done[i] = now; delete S.imported[i]; }
    // learn only from the first stop of the route, ticked from the stop before it
    if (ids.length === 1) { S.log.push({ id: t.id, t: now, travel: leg?.id === t.id ? leg.travel : 0, from: leg?.id === t.id && S.pos?.label === (T.get(prev)?.n ?? '') ? prev : '' }); S.log = S.log.slice(-3000); }
    if (from !== 'area') S.pos = { x: t.x, y: t.y, label: t.n, ...(landOf(t) ? { boat: P.sites[t.s]?.[5] === 'boat' || !!S.pos?.boat } : {}) };
  });
}
function place(title: string, f: (p: Pos) => void) {
  const box = h('input', { id: 'q', type: 'search', placeholder: 'Place, shop or district', autocomplete: 'off' }) as HTMLInputElement, hits = h('div', { class: 'hits' }), d = $('dlg') as HTMLDialogElement;
  const pick = (p: Pos) => { d.close(); f(p); }, all: Pos[] = [...base.districts.map(x => ({ x: x.x, y: x.y, label: x.n })), ...base.places.map(q => ({ x: q[1], y: q[2], label: q[3] ? `${q[0]}, ${q[3]}` : q[0] }))];
  const find = () => { const q = box.value.trim().toLowerCase(); hits.replaceChildren(...(q ? all.filter(p => p.label.toLowerCase().includes(q)) : all).slice(0, 10).map(p => btn(p.label, () => pick(p)))); };
  const last = S.log.at(-1); box.addEventListener('input', find); find();
  d.replaceChildren(h('h3', {}, title), h('div', { class: 'row' }, btn('Tap the map', () => { d.close(); tapMap(title, f); }, 'go'), last && T.has(last.id) ? btn(`Last stop: ${T.get(last.id)!.n}`, () => { const t = T.get(last.id)!; pick({ x: t.x, y: t.y, label: t.n }); }) : ''), box, hits, btn('Cancel', () => d.close(), 'plain')); d.showModal();
}
function tapMap(what: string, f: (p: Pos) => void) { const was = document.body.dataset.sheet!; sheet('peek'); placing = p => { sheet(was); f(p); }; document.body.classList.add('placing'); toast(`Tap the map: ${what}`); clearTimeout(toastT); }
const here = () => place('Where are you?', goTo);
const areaName = (id: string) => { const t = T.get(id); return !t ? '' : t.n.includes(areaOf(t)) ? t.n : `${t.n} (${areaOf(t)})`; };
/** One sentence on why something is in the route or not. */
async function about(t: Task): Promise<string> {
  const c = cat(t.c), r = route, set = P.sets.find(x => x.id === setOf(t)), k = r?.kinds[t.id]; if (!r || doneUnits().has(t.u)) return '';
  if (c.bonus) return 'A bonus stop. It is added when you carry loot and it is close.'; if (!isNow(c) || (S.now_only && S.later.includes(t.id))) return 'Available later.'; if (S.skip.includes(t.id)) return 'You skipped this one.';
  if (!isOn(c)) return 'Not needed: this kind is switched off.'; if (S.pick.length && !S.pick.includes(t.c)) return 'Not one of the kinds you picked for this route.'; if (set && !chosen().includes(set.id)) return `Not needed: ${set.name} is not one of your ${chosen().length} card sets.`;
  const inR = r.legs.some(l => l.id === t.id); if (!inR && r.legs.some(l => T.get(l.id)?.u === t.u)) return 'Not needed: another spot of the same thing is in the route.';
  if (k === 'needed') return `Needed for ${set ? set.name : c.label}: there is no other way to reach the target.`; if (k !== 'replaceable') return S.car_only && !t.car ? 'Skipped: it cannot be reached by car.' : 'Not needed: the target is already met.'; if (mode.k !== 'full') return 'Counts for the target, but another one could be used.';
  const q = await ask<{ s: number; other: string } | null>({ k: 'why', o: opts(), order: r.legs.map(l => l.id), id: t.id }).catch(() => null), one = lower(kindOf(t)); if (!q) return '';
  if (inR) return !q.other || !Number.isFinite(q.s) ? `Needed for ${set ? set.name : c.label}.` : q.s < 5 ? `Could be replaced by ${areaName(q.other)} in about the same time.` : `Saves ${mins(q.s)} compared with the next ${one}: ${areaName(q.other)}.`;
  return q.s < 5 ? `Not in the route, but it would take about the same time${q.other ? ` as ${areaName(q.other)}` : ''}.` : `Skipped: ${mins(q.s)} extra${q.other ? `, even without ${areaName(q.other)}` : ''}.`;
}
function detail(id: string) {
  const t = T.get(id)!, c = cat(t.c), done = doneUnits().has(t.u), d = $('dlg') as HTMLDialogElement, act = (f: () => void) => () => { d.close(); f(); }, why = h('p', { class: 'why', id: 'why' }, '…'), own = S.mine.some(m => m.id === id);
  about(t).then(x => { why.textContent = x; why.hidden = !x; });
  const others = P.tasks.filter(x => x.u === t.u && x.id !== t.id).length, set = P.sets.find(x => x.id === setOf(t)), same = P.tasks.filter(x => x.s === t.s && x.id !== t.id && x.on && isOn(cat(x.c)) && !doneUnits().has(x.u));
  d.replaceChildren(h('h3', {}, t.n), h('p', { class: 'soft' }, [set ? `${c.label}: ${set.name}` : c.label, how[S.access[id] ?? t.tags[0]] ?? 'under water', ...t.tags.slice(1)].join(' · ')), why, t.d ? h('p', {}, t.d) : '', others ? h('p', { class: 'soft' }, `${others} other ${others > 1 ? 'spots count' : 'spot counts'} as the same thing.`) : '', t.h ? h('p', { class: 'soft' }, 'Inside a gang hideout: do both in one visit.') : '',
    h('div', { class: 'row' }, done ? btn('Not done', act(() => change(`${t.n} unticked`, () => { for (const x of P.tasks) if (x.u === t.u) { delete S.done[x.id]; delete S.imported[x.id]; } }))) : btn('Done', act(() => tick([id])), 'go'), !done && btn('Skip', act(() => skip(id))), btn("I'm here", act(() => goTo({ x: t.x, y: t.y, label: t.n }))),
      S.now_only && !done && btn(S.later.includes(id) ? 'I can do it now' : 'Not available yet', act(() => change('', () => { S.later = S.later.includes(id) ? S.later.filter(x => x !== id) : [...S.later, id]; })))),
    h('label', { class: 'sw' }, 'Way to get there', h('select', { id: 'access', style: 'width:auto', onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; d.close(); change('Way to get there corrected', () => { if (v === '') delete S.access[id]; else S.access[id] = v as Tag; tell(); }); } }, h('option', { value: '', selected: !S.access[id] }, 'as on the map'), ...TAGS.map(x => h('option', { value: x, selected: S.access[id] === x }, x === 'dive' ? 'diving (leave out)' : how[x])))),
    h('div', { class: 'row' }, own ? btn('Remove my pin', act(() => change('Pin removed', () => { S.mine = S.mine.filter(m => m.id !== id); delete S.done[id]; tell(); }))) : btn('Pin is wrong: move it', act(() => tapMap(`the right place of ${t.n}`, p => change('Pin moved', () => { S.pins[id] = { x: +p.x.toFixed(2), y: +p.y.toFixed(2) }; tell(); })))), !!S.pins[id] && btn('Back to the old place', act(() => change('Pin moved back', () => { delete S.pins[id]; tell(); })))),
    same.length ? h('div', {}, h('p', { class: 'soft' }, 'At the same place:'), ...same.map(x => h('div', { class: 'row' }, h('span', { class: 'grow' }, `${x.n} (${cat(x.c).label})`), btn('Done', act(() => tick([x.id])))))) : '', btn('Close', () => d.close(), 'plain')); d.showModal();
}
const skip = (id: string) => change(`${T.get(id)!.n} skipped`, () => { S.skip.push(id); });
function confirmBox(text: string, yes: string, f: () => void) { const d = $('dlg') as HTMLDialogElement; d.replaceChildren(h('p', {}, text), h('div', { class: 'row' }, btn(yes, () => { d.close(); f(); }, 'go'), btn('Cancel', () => d.close()))); d.showModal(); }

// ---------- views ----------
function draw() {
  $('tabs').replaceChildren(...([['plan', 'Full plan'], ['route', 'Next stops'], ['things', 'Progress'], ['more', 'Settings']] as const).map(([k, l]) => h('button', { role: 'tab', type: 'button', 'aria-selected': String(tab === k), onclick: () => { const was = tab; tab = k; if (k !== 'things') only = ''; if (document.body.dataset.sheet === 'peek') sheet('half'); draw(); if (was !== k) { if (was === 'plan' || k === 'plan') showRoute(); pins(); } $('view').scrollTop = 0; } }, l)));
  $('sum').textContent = busy ? 'Planning…' : !route?.legs.length ? '' : mode.k === 'onway' ? `${route.legs.length} stops add ${mins(route.added ?? 0)}` : `${route.legs.length} things, about ${mins(route.total)}`;
  for (const b of $('show').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === S.show));
  const v = $('view'), y = v.scrollTop; v.replaceChildren(...(tab === 'route' ? routeView() : tab === 'plan' ? planView() : tab === 'things' ? thingsView() : moreView()).filter(Boolean) as Node[]); v.scrollTop = y;
}
let shown = 25;
/** Choose one or several kinds for this route. None chosen means everything. */
let allKinds = false; const FIRST = ['cards', 'flamingos'];
function chips(): Kid {
  const chip = (l: string, on: boolean, f: () => string[], c?: string) => h('button', { class: 'chip', type: 'button', c, 'aria-pressed': String(on), onclick: () => { S.pick = f(); save(S); partOpen = -1; shown = 25; draw(); plan(); } }, l), all = P.cats.filter(c => isOn(c));
  return h('div', { class: 'chips', id: 'chips', role: 'group', 'aria-label': 'Kinds in this route' }, chip('Everything', !S.pick.length, () => []), chip('Collecting only', same(S.pick, calm()), calm), ...all.filter(c => allKinds || FIRST.includes(c.id) || (S.pick.includes(c.id) && !same(S.pick, calm()))).map(c => chip(c.label, S.pick.includes(c.id), () => (S.pick.includes(c.id) ? S.pick.filter(x => x !== c.id) : [...S.pick, c.id]), color(c.id))), btn(allKinds ? 'Fewer kinds' : 'More kinds', () => { allKinds = !allKinds; draw(); }, 'chip plain'));
}
const rules = () => [h('label', { class: 'sw' }, 'Only what I can do now', sw(S.now_only, v => change('', () => { S.now_only = v; }), 'now_only')), h('label', { class: 'sw' }, 'Car only: no boat, no swimming', sw(S.car_only, v => change('', () => { S.car_only = v; }), 'car_only'))];
function routeView(): Kid[] {
  const seg = (k: typeof mode.k, l: string) => h('option', { value: k, selected: mode.k === k }, l), r = route, lost = Object.entries(r?.short ?? {});
  const bar = h('div', { class: 'where' }, h('span', { class: 'soft' }, 'From'), h('b', {}, S.pos?.label || 'anywhere'), btn(S.pos ? 'Elsewhere' : 'Set', here));
  const pick = h('div', { class: 'row' }, h('select', { id: 'mode', class: 'grow', 'aria-label': 'Kind of route', onchange: (e: Event) => { mode.k = (e.target as HTMLSelectElement).value as never; shown = 25; draw(); plan(0); } }, seg('full', 'Fastest full route'), seg('session', 'I have some time'), seg('onway', 'On my way to a place')),
    mode.k === 'session' && h('input', { id: 'minutes', type: 'number', min: 5, max: 600, value: mode.minutes, 'aria-label': 'Minutes', onchange: (e: Event) => { mode.minutes = Math.min(600, Math.max(5, +(e.target as HTMLInputElement).value || 45)); plan(0); } }), mode.k === 'session' && 'min',
    mode.k === 'onway' && btn(mode.to ? `To ${mode.to.label}` : 'Choose where to', () => place('Where are you going?', p => { mode.to = p; draw(); plan(0); })));
  const loot = P.cats.some(c => robbery.has(c.id) && isOn(c)) && h('label', { class: 'sw' }, 'Carrying loot (add a fence if it is close)', sw(S.loot, v => change('', () => { S.loot = v; }), 'loot'));
  const plain = mode.k === 'full', out: Kid[] = [bar, !plain && pick], more: Kid[] = [h('h2', {}, 'Change this route'), plain && pick, chips(), loot];
  if (error) out.push(h('div', { class: 'warn' }, `No route: ${error}`));
  if (mode.k === 'onway' && !(S.pos && mode.to)) return [...out, h('p', { class: 'wait' }, 'Set where you are and where you are going.')];
  if (!r) return [...out, h('p', { class: 'wait' }, busy ? 'The first plan takes a few seconds.' : 'No route yet.'), ...more];
  if (deeper) out.push(h('div', { class: 'warn' }, `The deep solver found a route that saves ${mins(deeper.saves)}. `, btn('Use it', () => { route = deeper!.route; remember(keyOf(), deeper!.order); deeper = null; draw(); showRoute(); }, 'go')));
  if (!r.legs.length) return [...out, h('p', { class: 'wait' }, mode.k === 'full' ? 'Nothing left in the kinds you chose.' : 'Nothing fits. Try more time, or more kinds.'), ...more];
  const st = stopsOf(r), big = st.slice(0, 5), rest = st.slice(5, shown); let at = big.reduce((q, x) => q + x.time, 0);
  if (deepNote) out.push(h('p', { class: 'soft' }, deepNote));
  big.forEach((x, i) => {
    const l = x.legs[0], t = T.get(l.id)!, set = P.sets.find(q => q.id === setOf(t)), many = x.legs.length > 1, before = i ? big[i - 1].legs[0] : undefined;
    out.push(h('section', { class: 'stop', c: color(t.c) }, h('div', { class: 'num' }, String(i + 1)), h('div', {}, h('h3', {}, many ? `${x.legs.length} things at one place` : t.n), h('div', { class: 'leg' }, h('b', {}, !i && !S.pos ? 'Start here' : x.travel < 5 ? 'Right here' : `${mins(x.travel)}, ${wayTo(l, before)}`), ` · ${areaOf(t)}${many ? '' : ` · ${set ? set.name + ' card' : kindOf(t)}`}${mode.k === 'full' && !many && r.kinds[t.id] === 'needed' ? ' · needed' : ''}`), !many && t.d && i < 2 ? h('p', { class: 'soft' }, t.d) : ''),
      many ? h('div', { class: 'acts' }, ...x.legs.map(q => h('div', { class: 'item' }, h('button', { class: 'name', type: 'button', onclick: () => detail(q.id) }, `${kindOf(T.get(q.id)!)}: ${T.get(q.id)!.n}`), btn('Done', () => tick([q.id])))), btn('All done', () => tick(x.legs.map(q => q.id)), i ? '' : 'go'), btn('Skip all', () => change(`${x.legs.length} skipped`, () => { S.skip.push(...x.legs.map(q => q.id)); }))) : h('div', { class: 'acts' }, btn('Done', () => tick([l.id]), i ? '' : 'go'), btn('Skip', () => skip(l.id)), btn('Details', () => detail(l.id), 'plain'))));
  });
  out.push(...more);
  if (rest.length) out.push(h('h2', {}, 'After that'), ...rest.map(x => { at += x.time; return row(x, `in ${mins(at)}`); }));
  if (st.length > shown) out.push(btn(`Show ${Math.min(60, st.length - shown)} more`, () => { shown += 60; draw(); }));
  if (S.skip.length) out.push(h('div', { class: 'row' }, btn(`Bring back ${S.skip.length} skipped`, () => change('Skipped things are back', () => { S.skip = []; }))));
  if (mode.k === 'full' && lost.length) out.push(missing(lost));
  return out;
}
const missing = (lost: [string, Route['short'][string]][]) => h('div', { class: 'warn' }, h('b', {}, 'Some targets cannot be met with these settings'), ...lost.map(([g, s]) => h('p', {}, `${groupName(g)}: ${s.missing} missing. ${s.cheapest.length ? 'Closest: ' + s.cheapest.slice(0, 3).map(i => T.get(i)!.n + ` (${how[T.get(i)!.tags[0]]})`).join(', ') + '.' : 'No other spot is known.'}`)));
const ONE: Record<string, string> = { cards: 'Card', flamingos: 'Flamingo', waink: 'WAiNK scan', reading: 'Reading', styles: 'Style', meditations: 'Meditation', playlists: 'Playlist poster', hoops: 'Hoop', stunts: 'Jump', gangs: 'Gang operation', bank_jobs: 'Bank job', bank_vaults: 'Bank vault', payday: 'Payday loan job', smash: "Smash 'n' grab", stickups: 'Stick up', races: 'Race', race_golds: 'Race challenge gold', drones: 'Drone trial', ranges: 'Shooting range golds', target_decks: 'Target deck', pool: 'Pool', minigolf: 'Mini golf', videogames: 'Video game', fences: 'Fence' };
const lower = (s: string) => (s.startsWith('WAiNK') ? s : s.toLowerCase());
const kindOf = (t: Task) => ONE[t.c] ?? cat(t.c).label;
const row = (x: Stop, right: string, no?: number) => { const t = T.get(x.legs[0].id)!; return h('button', { class: 'later', type: 'button', c: color(t.c), onclick: () => { map.fit([t], pad()); detail(t.id); } }, no ? h('b', {}, String(no)) : h('i'), h('span', {}, t.n, h('small', {}, `${kindOf(t)}, ${areaOf(t)}${x.legs.length > 1 ? `, and ${x.legs.length - 1} more here` : ''}`)), h('small', {}, right)); };

// ---------- the whole route, cut into parts of about an hour ----------
interface Part { stops: Stop[]; n: number; time: number; at: number; name: string; from: number; to: number }
const areaMemo = new Map<number, string>();
/** Name of the neighbourhood: that of the closest known place. */
function areaOf(t: Task) { let a = areaMemo.get(t.s); if (a === undefined) { let b = Infinity; a = ''; for (const q of base.places) if (q[3] && !/^Leonida$|County/.test(q[3].split(',')[0])) { const d = (q[1] - t.x) ** 2 + (q[2] - t.y) ** 2; if (d < b) { b = d; a = q[3].split(',')[0]; } } areaMemo.set(t.s, a); } return a; }
function partsOf(r: Route): Part[] {
  const out: Part[] = []; let cur: Stop[] = [], time = 0, at = 0;
  const close = () => { if (!cur.length) return; const c = new Map<string, number>(); for (const x of cur) { const a = areaOf(T.get(x.legs[0].id)!); c.set(a, (c.get(a) ?? 0) + x.legs.length); } const last = cur[cur.length - 1];
    out.push({ stops: cur, n: cur.reduce((q, x) => q + x.legs.length, 0), time, at, name: [...c].sort((a, b) => b[1] - a[1]).slice(0, 2).map(q => q[0]).join(', '), from: cur[0].first, to: last.first + last.legs.length - 1 }); at += time; cur = []; time = 0; };
  for (const x of stopsOf(r)) { if (time > 75 * 60 || (time > 50 * 60 && x.travel > 60)) close(); cur.push(x); time += x.time; } close(); return out;
}
const RAMP = ['#ff7a66', '#ffb35c', '#ffe27a', '#a8e08a', '#6fe0c8', '#7fc4ff', '#a99bff', '#e08cf0'], partColor = (i: number) => RAMP[i % RAMP.length];
let partOpen = -1, full: { r: Route; lines: Line[]; parts: Part[] } | null = null, planShown = 40;
async function showPlan(fit = true) {
  const r = route; if (!r?.legs.length) return void map.route([], () => ({ c: '', o: 1 }), [], detail);
  if (full?.r !== r) {
    const o = opts(), parts = partsOf(r), ls = await ask<Line[]>({ k: 'lines', order: r.legs.map(l => l.id), start: o.start, end: o.end }).catch(() => [] as Line[]);
    if (route !== r || tab !== 'plan') return; full = { r, lines: ls, parts };
  }
  const { lines: ls, parts } = full, of = (leg: number) => { let i = parts.findIndex(p => leg <= p.to); return i < 0 ? parts.length - 1 : i; }, sel = parts[partOpen];
  const marks = sel ? sel.stops.map((x, i) => { const t = T.get(x.legs[0].id)!; return { id: t.id, at: t, n: i + 1, c: color(t.c), label: `Stop ${i + 1}: ${t.n}` }; }) : parts.map((p, i) => { const t = T.get(p.stops[0].legs[0].id)!; return { id: String(i), at: t, n: i + 1, c: partColor(i), label: `Part ${i + 1}: ${p.name}` }; });
  map.route(sel ? [...ls.filter(l => of(l.leg) === partOpen), ...ls.filter(l => of(l.leg) !== partOpen)] : ls, leg => { const i = of(leg); return { c: partColor(i), o: !sel ? 0.9 : i === partOpen ? 1 : 0.1 }; }, marks, id => (sel ? detail(id) : openPart(+id)), true); pins();
  if (fit) map.fit((sel ? sel.stops : stopsOf(r)).map(x => T.get(x.legs[0].id)!), pad());
}
function openPart(i: number) { if (document.body.dataset.sheet !== 'half') sheet('half'); partOpen = partOpen === i ? -1 : i; planShown = 40; draw(); showPlan(); document.getElementById(`part-${i}`)?.scrollIntoView({ block: 'start' }); }
function planView(): Kid[] {
  const r = route; const lost = Object.entries(r?.short ?? {}); if (!r?.legs.length) return [chips(), ...rules(), error ? h('div', { class: 'warn' }, `No route: ${error}`) : '', h('p', { class: 'wait' }, busy ? 'The first plan takes a few seconds.' : 'Nothing left in the kinds you chose.')];
  const parts = full?.r === r ? full.parts : partsOf(r), drive = r.legs.reduce((q, l) => q + l.travel, 0), by = new Map<string, { n: number; s: number }>();
  if (partOpen >= parts.length) partOpen = -1;
  for (const l of r.legs) { const c = T.get(l.id)!.c, o = by.get(c) ?? { n: 0, s: 0 }; o.n++; o.s += l.stop; by.set(c, o); }
  const text = () => parts.map((p, i) => `PART ${i + 1}: ${p.name} (${p.n} things, ${mins(p.time)})\n` + p.stops.map((x, k) => `${k + 1}. [ ] ${x.legs.map(l => { const t = T.get(l.id)!; return `${kindOf(t)}: ${t.n}`; }).join(' + ')} (${areaOf(T.get(x.legs[0].id)!)}${x.travel < 5 ? '' : `, ${mins(x.travel)} ${wayTo(x.legs[0], k ? p.stops[k - 1].legs[0] : undefined)}`})`).join('\n')).join('\n\n') + '\n\nMap data: Open GTA 6 Map by fbritoferreira and contributors, CC BY 4.0, changed.\n';
  return [chips(), lost.length && mode.k === 'full' ? missing(lost) : '', h('p', { class: 'soft' }, `${parts.length} parts of about an hour. ${mins(drive)} on the way, ${mins(r.total - drive)} at the stops. Tap a part to see its stops and its road on the map. Blue dashes are boat or swimming.`),
    h('div', { class: 'row' }, btn('Save the list as text', () => { const a = h('a', { href: URL.createObjectURL(new Blob([text()], { type: 'text/plain' })), download: 'leonida-full-plan.txt' }) as HTMLAnchorElement; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }), partOpen >= 0 && btn('Whole route on the map', () => openPart(partOpen)), mode.k === 'full' && partOpen < 0 && btn('Look for a shorter one (15 s)', () => plan(0, 15000))), ...rules(),
    ...parts.flatMap((p, i): Kid[] => [h('button', { class: 'part', type: 'button', id: `part-${i}`, c: partColor(i), 'aria-expanded': String(partOpen === i), onclick: () => openPart(i) }, h('b', {}, String(i + 1)), h('span', {}, p.name, h('small', {}, `${p.n} things, ${mins(p.time)}${i ? `, starts after ${mins(p.at)}` : ''}`))),
      partOpen === i && h('div', {}, ...p.stops.slice(0, planShown).map((x, k) => row(x, k || i || S.pos ? (x.travel < 5 ? 'right here' : mins(x.travel)) : 'start', k + 1)), p.stops.length > planShown && btn(`Show all ${p.stops.length}`, () => { planShown = 9999; draw(); }), btn('Tick this whole part', () => confirmBox(`Tick all ${p.n} things of part ${i + 1}?`, `Tick ${p.n}`, () => { partOpen = -1; tick(p.stops.flatMap(x => x.legs.map(l => l.id))); })))]),
    h('h2', {}, 'What is in it'), ...[...by].sort((a, b) => b[1].s - a[1].s).map(([c, o]) => h('div', { class: 'count', c: color(c) }, h('i'), h('span', {}, cat(c).label), h('span', {}, String(o.n)), h('small', {}, mins(o.s)))), ...leftOut(r)];
}
let trips: { r: Route; l: Trip[] } | null = null, asking: Route | null = null;
/** What the route leaves out on purpose, each with a way to put it back. */
function leftOut(r: Route): Kid[] {
  const ch = new Set(chosen()), out: Kid[] = [h('h2', {}, 'Left out to save time')], off = P.sets.filter(x => !ch.has(x.id));
  if (off.length) out.push(h('p', { class: 'soft' }, 'Card sets you do not need for 15 of 18:'), ...off.map(x => h('label', { class: 'sw' }, h('span', {}, x.name, h('br'), h('small', { class: 'soft' }, lack(x) ? `${lack(x)} of its ${x.size} cards have no known spot` : `${x.size} cards`)), sw(false, () => change(`${x.name} added`, () => { S.sets = [...ch, x.id]; }), `add-${x.id}`))));
  for (const c of P.cats.filter(x => !x.bonus && isNow(x, S) && !(S.on[x.id] ?? x.std))) out.push(h('label', { class: 'sw' }, h('span', {}, c.label, c.std ? '' : h('br'), c.std ? '' : h('small', { class: 'soft' }, c.note ?? '')), sw(false, () => change(`${c.label} added`, () => { S.on[c.id] = true; }), `add-${c.id}`)));
  if (mode.k === 'full') {
    if (trips?.r !== r) { if (asking !== r) { asking = r; ask<Trip[]>({ k: 'trips', o: opts(), order: r.legs.map(l => l.id) }).then(l => { trips = { r, l }; if (route === r && tab === 'plan') draw(); }).catch(() => {}); } out.push(h('p', { class: 'soft' }, 'Checking the islands and remote areas…')); }
    else {
      const what = (ids: string[]) => { const m = new Map<string, number>(); for (const i of ids) { const k = lower(kindOf(T.get(i)!)); m.set(k, (m.get(k) ?? 0) + 1); } return [...m].map(([k, n]) => `${n} ${k}${n > 1 && !k.endsWith('s') ? 's' : ''}`).join(', '); };
      const line = (t: Trip, note: string) => h('button', { class: 'later', type: 'button', c: color(T.get(t.ids[0])!.c), onclick: () => { map.fit(t.ids.map(i => T.get(i)!), pad()); if (document.body.dataset.sheet === 'full') sheet('half'); } }, h('i'), h('span', {}, `${t.off ? 'Off the road' : 'Area'} near ${areaOf(T.get(t.ids[0])!)}`, h('small', {}, note)));
      const no = trips.l.filter(t => !t.used.length && Number.isFinite(t.s)).sort((a, b) => a.s - b.s), yes = trips.l.filter(t => t.used.length && t.off).sort((a, b) => b.s - a.s);
      if (no.length) out.push(h('h3', {}, 'Islands and areas not visited'), ...no.map(t => line(t, `${what(t.ids)}. Skipped: ${t.s < 30 ? 'no time saved' : `${mins(t.s)} extra`}`)));
      if (yes.length) out.push(h('h3', {}, 'Trips off the road that are in the route'), ...yes.map(t => line(t, `${what(t.used)}, ${mins(t.s)} with the way there. ${t.needed.length ? 'Needed' : 'Shorter than the things it replaces'}`)));
    }
  }
  out.push(h('p', { class: 'soft' }, 'Never in the route: underwater finds, flights under bridges and knife flights. They need scuba gear or a plane.')); return out;
}
const groupName = (g: string) => { const q = P.groups.find(x => x.id === g)!; return q.set ? `${P.sets.find(x => x.id === q.set)!.name} card` : cat(q.cat).label; };
const sw = (on: boolean, f: (v: boolean) => void, id: string, label?: string) => h('input', { type: 'checkbox', id: `sw-${id}`, checked: on, 'aria-label': label, onchange: (e: Event) => f((e.target as HTMLInputElement).checked) });
let open = '', setTimes: Record<string, { s: number; left: number }> | null = null;
function thingsView(): Kid[] {
  const cats = P.cats.filter(c => !c.bonus), later = cats.filter(c => !isNow(c));
  const one = (c: Cat) => { const p = progress(c), isOpen = open === c.id;
    return h('section', { class: 'cat', c: color(c.id) }, h('div', { class: 'top' }, h('button', { type: 'button', 'aria-expanded': String(isOpen), onclick: () => { open = isOpen ? '' : c.id; only = open; pins(); draw(); } }, c.label), h('span', {}, `${p.done} / ${p.need}`), sw(S.on[c.id] ?? c.std, v => change('', () => { S.on[c.id] = v; }), c.id, `${c.label} in the route`)),
      h('div', { class: 'bar' }, bar(p.done / Math.max(1, p.need))), S.counts[c.id] !== undefined && S.counts[c.id] !== p.all ? h('p', { class: 'soft' }, `Game says ${S.counts[c.id]}, you ticked ${p.all}.`) : '',
      isOpen && h('div', {}, c.display ? h('p', {}, c.display) : '', c.note ? h('p', { class: 'soft' }, c.note) : '', c.id === 'cards' ? setsView() : '',
        h('div', { class: 'row' }, btn('Tick all shown on the map', () => { const vis = map.visible(), u = doneUnits(), ids = P.tasks.filter(t => t.c === c.id && t.on && vis(t) && !u.has(t.u)).map(t => t.id); if (ids.length) confirmBox(`Tick ${ids.length} spots of “${c.label}” in the part of the map you see now?`, `Tick ${ids.length}`, () => tick(ids, 'area')); else toast('Nothing left to tick in this part of the map'); }), h('label', { class: 'row' }, 'Count in the game', h('input', { type: 'number', min: 0, id: `count-${c.id}`, value: S.counts[c.id] ?? '', onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value; change('', () => { if (v === '') delete S.counts[c.id]; else S.counts[c.id] = Math.max(0, Math.round(+v)); }, false); } }))), h('p', { class: 'soft' }, 'The map shows only this category now. Tap a point to tick it.'))); };
  return [rules()[0], h('h2', {}, 'In your route'), ...cats.filter(c => isNow(c)).map(one), later.length ? h('h2', {}, 'Available later') : '', later.length ? h('p', { class: 'soft' }, 'Switch one on when the game lets you do it.') : '', ...later.map(c => h('label', { class: 'sw' }, c.label, sw(false, () => change(`${c.label} added`, () => { S.now[c.id] = true; }), `now-${c.id}`))),
    ...cats.filter(c => S.now_only && isNow(c)).map(c => btn(`${c.label}: not available yet`, () => change('', () => { S.now[c.id] = false; }), 'plain'))];
}
const bar = (f: number) => { const i = h('i'); i.style.width = `${Math.min(100, 100 * f)}%`; return i; };
/** Cards of a set that still have no place, after the pins I placed myself. */
const lack = (x: { id: string; missing: number }) => Math.max(0, x.missing - S.mine.filter(m => m.set === x.id).length);
function placeCard(x: { id: string; name: string; missing: number }) {
  const box = h('input', { id: 'mine', placeholder: 'Name of the card, if you know it', maxlength: 80 }) as HTMLInputElement, d = $('dlg') as HTMLDialogElement;
  d.replaceChildren(h('h3', {}, `Place a missing ${x.name} card`), h('div', { class: 'row' }, box), h('div', { class: 'row' }, btn('Tap the map', () => { const n = box.value.trim() || `${x.name} card (my pin)`; d.close(); tapMap('where the card is', p => change('Card placed', () => { S.mine.push({ id: `mine-${Date.now().toString(36)}`, set: x.id, n, x: +p.x.toFixed(2), y: +p.y.toFixed(2) }); tell(); })); }, 'go'), btn('Cancel', () => d.close()))); d.showModal();
}
function setsView() {
  const by = setProgress(), ch = new Set(chosen()), order = [...P.sets].sort((a, b) => (setTimes ? setTimes[a.id].s - setTimes[b.id].s : (P.rank?.alone_s[a.id] ?? 0) - (P.rank?.alone_s[b.id] ?? 0)));
  return h('div', {}, h('p', { class: 'soft' }, `${ch.size} sets are in the route, 15 are needed. The best 15 were chosen by solving the combined route. Times are for one set alone.`), ...order.map(x => h('label', { class: 'sw' }, h('span', {}, x.name, h('br'), h('small', { class: 'soft' }, `${by.get(x.id)} of ${x.size}, ${mins(setTimes ? setTimes[x.id].s : P.rank?.alone_s[x.id] ?? 0)}${lack(x) ? `, ${lack(x)} without a known spot` : ''}`)), sw(ch.has(x.id), v => change('', () => { const s = new Set(chosen()); if (v) s.add(x.id); else s.delete(x.id); S.sets = [...s]; }), `set-${x.id}`))), ...order.filter(x => lack(x)).map(x => btn(`Place a missing ${x.name} card`, () => placeCard(x))),
    h('div', { class: 'row' }, btn('Time left per set, from my progress', async () => { toast('Calculating…'); setTimes = await ask({ k: 'sets', o: opts() }); draw(); }), S.sets && btn('Back to the best 15', () => change('', () => { S.sets = null; }))));
}
function moreView(): Kid[] {
  const flag = (k: 'taxi', l: string) => h('label', { class: 'sw' }, l, sw(S[k], v => change('', () => { S[k] = v; }), k));
  const better = stopTimes(S, P), money: [string, number][] = [['Narcotics', 100000], ['Jewelry', 100000], ['Marked bills', 250000], ['Vehicles', 200000]], v0 = P.cost.speed_mps, kinds = ['highway', 'main', 'street', 'minor'] as const, cur = kinds.map(k => S.speeds[k] ?? v0[k]);
  const setSpeeds = (v: number[] | null) => change('Speeds changed', () => { S.speeds = v ? Object.fromEntries(kinds.map((k, i) => [k, v[i]])) : {}; ask({ k: 'speeds', speeds: S.speeds }, f => toast(`New travel times: ${Math.round(f * 100)}%`)).catch(e => toast(String(e.message))); });
  const file = (id: string, f: (t: string) => void) => h('input', { type: 'file', id, accept: '.json,application/json', onchange: async (e: Event) => { const el = e.target as HTMLInputElement, x = el.files?.[0]; if (!x) return; if (x.size > 5e6) return toast('The file is too large.'); try { f(await x.text()); } catch (err) { toast((err as Error).message); } el.value = ''; } });
  const url = h('input', { id: 'url', type: 'url', placeholder: 'https://computer.tailnet.ts.net', value: S.solver.url }) as HTMLInputElement, tok = h('input', { id: 'tok', type: 'password', placeholder: 'Token', autocomplete: 'off', value: S.solver.token }) as HTMLInputElement;
  return [h('h2', {}, 'Route rules'), ...rules(), flag('taxi', 'Allow taxi jumps (costs money, you arrive without your car)'),
    h('label', { class: 'sw' }, '“On my way” means at most (seconds extra)', h('input', { type: 'number', id: 'nearby', min: 0, max: 3600, value: S.nearby_s, onchange: (e: Event) => { const v = +(e.target as HTMLInputElement).value; change('', () => { S.nearby_s = Math.min(3600, Math.max(0, v || 0)); }); } })),
    h('h2', {}, 'Boats'), h('p', { class: 'soft' }, 'Boats are only taken from the known places on the map. Tap one there to say that it has no boat.'), h('label', { class: 'sw' }, 'Seconds to get into a boat', h('input', { type: 'number', id: 'boat_s', min: 0, max: 3600, value: S.boat_s ?? P.cost.boat_get_s, onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value; change('', () => { S.boat_s = v === '' ? null : Math.min(3600, Math.max(0, +v || 0)); tell(); }); } })), ...S.noboat.map(n => h('div', { class: 'row' }, h('span', { class: 'grow' }, `No boat: ${n}`), btn('Put back', () => change('', () => { S.noboat = S.noboat.filter(x => x !== n); tell(); })))),
    h('h2', {}, 'Progress file'), h('p', { class: 'soft' }, 'Progress stays in this browser. Save a copy now and then.'), h('div', { class: 'row' }, btn('Save a copy', () => { const a = h('a', { href: URL.createObjectURL(new Blob([exportText(S)], { type: 'application/json' })), download: `leonida-progress-${new Date().toLocaleDateString('sv')}.json` }) as HTMLAnchorElement; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, 'go'), btn('Clear all progress', () => confirmBox('Remove every tick and skip? You can undo this until you close the page.', 'Clear', () => change('Progress cleared', () => { S = { ...fresh(), solver: S.solver, speeds: S.speeds, stops: S.stops }; })))),
    h('label', { for: 'load' }, 'Load a copy'), file('load', t => { const s = importText(t, P, S); confirmBox(`Replace your progress with this file (${Object.keys(s.done).length} ticks)?`, 'Replace', () => { change('Progress loaded', () => { S = s; tell(); ask({ k: 'speeds', speeds: S.speeds }); }); }); }),
    h('h2', {}, 'From your save'), h('p', { class: 'soft' }, 'Not tested with a real file yet. The page cannot see your PS5 and never reads it by itself. It only reads the progress file of Save Garage, a separate program: open the Completion tab there, choose Export progress, and pick the JSON file here. It never leaves this device, and you see every change before it is applied.'), file('sg', showImport),
    h('h2', {}, 'Times'), better.length ? h('p', {}, 'Your ticks suggest better stop times:') : h('p', { class: 'soft' }, 'After a few stops ticked in order, better stop times are suggested here.'), ...better.map(b => h('div', { class: 'row' }, h('span', { class: 'grow' }, `${cat(b.cat).label}: ${b.better} s, now ${Math.round(b.now)} s (${b.n} stops)`), btn('Use', () => change('Stop time changed', () => { S.stops[b.cat] = b.better; tell(); })))),
    h('details', {}, h('summary', {}, 'Seconds per stop'), ...P.cats.map(c => h('label', { class: 'sw' }, c.label, h('input', { type: 'number', min: 0, max: 7200, id: `stop-${c.id}`, value: S.stops[c.id] ?? c.stop_s, onchange: (e: Event) => { const v = +(e.target as HTMLInputElement).value; change('', () => { S.stops[c.id] = Math.min(7200, Math.max(0, v || 0)); tell(); }); } })))),
    h('h2', {}, 'Calibrate driving'), h('p', { class: 'soft' }, `Time a real drive between two places. Now: ${kinds.map((k, i) => `${k} ${Math.round(cur[i] * 3.6)}`).join(', ')} km/h.`), calView(cur, setSpeeds), Object.keys(S.speeds).length ? btn('Back to the standard speeds', () => setSpeeds(null)) : '',
    h('h2', {}, 'Money'), ...money.map(([k, max]) => h('label', { class: 'sw' }, h('span', {}, k, h('br'), h('small', { class: 'soft' }, `$${(S.money[k] ?? 0).toLocaleString('en')} of $${max.toLocaleString('en')}`)), h('input', { type: 'number', min: 0, step: 1000, id: `money-${k.replace(' ', '')}`, value: S.money[k] ?? 0, onchange: (e: Event) => { const v = +(e.target as HTMLInputElement).value; change('', () => { S.money[k] = Math.max(0, v || 0); }, false); } }))),
    h('h2', {}, 'Your own solver'), h('p', { class: 'soft' }, 'Optional. When your computer answers, it looks for a better route in the background.'), url, h('div', { class: 'row' }, tok), h('div', { class: 'row' }, btn('Save and test', async () => { const u = url.value.trim(); if (u && !/^https:\/\/|^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(u)) return toast('The address must start with https://'); S.solver = { url: u, token: tok.value.trim() }; save(S); if (!u) return toast('Solver address removed'); try { await solver('/health'); toast('The solver answers'); plan(0); } catch (e) { toast(`No answer: ${(e as Error).message}`); } }))];
}
const cal: { a: Pos | null; b: Pos | null } = { a: null, b: null };
function calView(cur: number[], set: (v: number[]) => void) {
  const sec = h('input', { type: 'number', min: 10, id: 'cal-s', placeholder: 'seconds' }) as HTMLInputElement, pick = (k: 'a' | 'b', l: string) => btn(cal[k]?.label ?? l, () => place(l, p => { cal[k] = p; draw(); }));
  return h('div', {}, h('div', { class: 'row' }, pick('a', 'From'), pick('b', 'To'), sec, btn('Add', async () => { const s = +sec.value; if (!cal.a || !cal.b || !(s >= 10)) return toast('Choose both places and enter at least 10 seconds'); const d = await ask<{ t: number; km: number[] }>({ k: 'drive', a: cal.a, b: cal.b }), label = `${cal.a.label} to ${cal.b.label}`; change(`Drive added. The app expected ${mins(d.t)}`, () => { S.drives.push({ label, s, km: d.km }); cal.a = cal.b = null; }, false); })),
    ...S.drives.map((d, i) => h('div', { class: 'row' }, h('span', { class: 'grow' }, `${d.label}: ${mins(d.s)}`), btn('Remove', () => change('', () => { S.drives.splice(i, 1); }, false), 'plain'))), S.drives.length ? btn(`Fit speeds to ${S.drives.length} ${S.drives.length > 1 ? 'drives' : 'drive'}`, () => { const std = (['highway', 'main', 'street', 'minor'] as const).map(k => P.cost.speed_mps[k]); set(fitSpeeds(S.drives, std)); }) : '');
}
function showImport(text: string) {
  const v = preview(text, P, S.done), d = $('dlg') as HTMLDialogElement, on = new Map<string, boolean>([...v.tick, ...v.unsure].map(m => [m.task, m.sure]));
  const list = (ms: typeof v.tick) => ms.map(m => h('label', { class: 'sw' }, h('span', {}, m.row, h('br'), h('small', { class: 'soft' }, `${cat(T.get(m.task)!.c).label}: ${m.name}`)), sw(on.get(m.task)!, x => on.set(m.task, x), `im-${m.task}`)));
  const names = new Map<string, number>(); v.unmatched.forEach(u => names.set(u.cat, (names.get(u.cat) ?? 0) + 1));
  d.replaceChildren(h('h3', {}, 'What the save says'), h('p', {}, `${v.tick.length} new ticks, ${v.unsure.length} uncertain, ${v.unmatched.length} not matched.`), v.unsure.length ? h('div', {}, h('p', { class: 'soft' }, 'Uncertain: switch on the ones that are right.'), ...list(v.unsure)) : '', v.tick.length ? h('details', {}, h('summary', {}, 'Certain matches'), ...list(v.tick)) : '',
    v.unmatched.length ? h('details', {}, h('summary', {}, `Done in the save, no matching point (${[...names].map(([k, n]) => `${k} ${n}`).join(', ')})`), ...v.unmatched.map(u => h('p', { class: 'soft' }, u.name))) : '', v.onlyMine.length ? h('p', { class: 'warn' }, `You ticked ${v.onlyMine.length} that the save says are not done. They stay ticked: ${v.onlyMine.slice(0, 8).map(i => T.get(i)!.n).join(', ')}.`) : '',
    ...Object.entries(v.counts).map(([k, c]) => h('p', { class: 'soft' }, `${cat(k).label}: ${c.done} of ${c.total} in the game, you ticked ${progress(cat(k)).all}.`)), h('p', { class: 'soft' }, 'Flamingos are not in the file. Tick them by hand.'),
    h('div', { class: 'row' }, btn('Apply', () => { d.close(); const ids = [...on].filter(x => x[1]).map(x => x[0]); change(`${ids.length} ticked from the save`, () => { const now = Date.now(); for (const i of ids) if (!S.done[i]) { S.done[i] = now; S.imported[i] = 1; } for (const [k, c] of Object.entries(v.counts)) S.counts[k] = c.done; }); }, 'go'), btn('Cancel', () => d.close()))); d.showModal();
}

// ---------- start ----------
async function start() {
  const get = async <X>(n: string) => { const r = await fetch(`${import.meta.env.BASE_URL}data/${n}`); if (!r.ok) throw new Error(`${n}: ${r.status}`); return r.json() as Promise<X>; };
  let ps: PlanFile[];
  [P, G, base, ps] = await Promise.all([get<Points>('points.json'), get<GraphFile>('graph.json'), get<Base>('base.json'), Promise.all(['everything'].map(n => get<PlanFile>(`plans/${n}.json`).catch(() => null))).then(x => x.filter(y => y !== null))]);
  plans = new Map(ps.map(x => [x.name, x])); T = new Map(P.tasks.map(t => [t.id, t])); groupSet = new Map(P.groups.map(x => [x.id, x.set])); S = load(P);
  const ready = ask<Places>({ k: 'init', fixes: fixes(), speeds: S.speeds });
  try { map = new MapView($('map'), P, G, base, { pin: detail, tap: p => { if (!placing) return; const f = placing; placing = null; document.body.classList.remove('placing'); $('toast').className = ''; f({ ...p, label: 'the spot on the map' }); } }); }
  catch { map = new Proxy({}, { get: () => () => () => false }) as MapView; $('map').replaceChildren(h('p', { class: 'drawing' }, 'This browser cannot draw the map (WebGL is off). The list still works.')); }
  for (const [v, l] of [['route', 'This route'], ['also', 'Also replaceable'], ['all', 'Everything']] as [Show, string][]) $('show').append(h('button', { type: 'button', 'data-v': v, onclick: () => { S.show = v; save(S); draw(); pins(); boats(); } }, l));
  sheet('peek'); draw(); pins(); boats(); map.here(S.pos); took(await ready); plan(0);
}

// ---------- the pull-up sheet on a phone ----------
const wide = matchMedia('(min-width:820px)');
function sheet(to: string) { const was = document.body.dataset.sheet; document.body.dataset.sheet = to; $('panel').style.height = ''; $('grip').setAttribute('aria-label', to === 'full' ? 'Make the list smaller' : 'Make the list larger'); if (was && was !== to && to !== 'full' && !wide.matches && !placing) showRoute(); }
/** Room the panel takes from the map. */
const pad = () => (wide.matches ? { top: 90, bottom: 40, left: 50, right: 50 } : { top: document.body.dataset.sheet === 'peek' ? 135 : 112, bottom: Math.min(innerHeight * 0.5, $('panel').offsetHeight) + 24, left: 28, right: 28 });
function grip() {
  let y0 = 0, h0 = 0, drag = false, moved = false; const p = $('panel'), g = $('grip');
  g.onpointerdown = e => { if (wide.matches) return; drag = true; moved = false; y0 = e.clientY; h0 = p.offsetHeight; g.setPointerCapture(e.pointerId); };
  g.onpointermove = e => { if (!drag) return; const d = y0 - e.clientY; if (!moved && Math.abs(d) < 8) return; moved = true; if (document.body.dataset.sheet === 'peek') document.body.dataset.sheet = 'half'; p.style.height = `${Math.max(90, Math.min(innerHeight * 0.92, h0 + d))}px`; };
  g.onpointerup = g.onpointercancel = () => { if (!drag) return; drag = false; if (moved) { const f = p.offsetHeight / innerHeight; sheet(f < 0.33 ? 'peek' : f < 0.7 ? 'half' : 'full'); } };
  g.onclick = () => { if (moved) { moved = false; return; } const s = document.body.dataset.sheet; sheet(s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'); };
}
grip();
start().catch(e => $('view').replaceChildren(h('div', { class: 'warn' }, `The page could not start: ${e.message}. Reload to try again.`)));
