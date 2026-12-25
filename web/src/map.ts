/** Map drawn only from the vector data: land, roads, rails. No game imagery. */
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MapGL } from 'maplibre-gl';
import type * as GeoJSON from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { GraphFile, Line, Points, Task } from './types';

maplibregl.setWorkerUrl(workerUrl);
export const ll = (x: number, y: number): [number, number] => [(x - 512) / 200, (512 - y) / 200];
const xy = (p: { lng: number; lat: number }) => ({ x: p.lng * 200 + 512, y: 512 - p.lat * 200 });
const flat = (q: number[], from = 0) => { const o: [number, number][] = []; let x = 0, y = 0; for (let i = from; i < q.length; i += 2) { x += q[i]; y += q[i + 1]; o.push(ll(x / 100, y / 100)); } return o; };
const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });
const lines = (l: [number, number][][], properties = {}): GeoJSON.Feature => ({ type: 'Feature', properties, geometry: { type: 'MultiLineString', coordinates: l } });
export const COLOR: Record<string, string> = {
  cards: '#ffd166', flamingos: '#ff8fb8', waink: '#6fe0e8', reading: '#f3e9d2', styles: '#c9a6ff', meditations: '#8be3a4', playlists: '#ff6fd8', hoops: '#ff9d4d', stunts: '#ff5d5d', gangs: '#e8674f', bank_jobs: '#5fd38d', bank_vaults: '#2fbf71', payday: '#a5d65a', smash: '#e6b84c', stickups: '#d8e06a', races: '#7fb2ff', race_golds: '#7fb2ff', drones: '#7fb2ff',
  ranges: '#b7c96b', target_decks: '#b7c96b', pool: '#5fc7a7', minigolf: '#5fc7a7', videogames: '#5fc7a7', fences: '#d9d9d9',
};
export const color = (c: string) => COLOR[c] ?? '#a9b8c2';
export interface Base { land: number[][][]; rails: number[][]; districts: { n: string; x: number; y: number }[]; places: [string, number, number, string][] }

/** needed and used are in the route, spare could replace something, no is not needed. */
export type Look = 'needed' | 'used' | 'spare' | 'no' | 'done';
const LOOK: Record<Look, { z: number; r: number; o: number; f: number; w: number; s: string | null }> = { needed: { z: 4, r: 1, o: 1, f: 1, w: 2, s: '#ffffff' }, used: { z: 3, r: 1, o: 1, f: 1, w: 1, s: '#0b1f26' }, spare: { z: 2, r: 0.7, o: 0.85, f: 0, w: 1.6, s: null }, no: { z: 1, r: 0.2, o: 0.55, f: 1, w: 0, s: '#0b1f26' }, done: { z: 0, r: 0.4, o: 0.35, f: 1, w: 0, s: '#0b1f26' } };
const NS = 'http://www.w3.org/2000/svg';

export class MapView {
  gl: MapGL; private marks: maplibregl.Marker[] = []; private me: maplibregl.Marker | null = null; private ready: Promise<void>;
  constructor(el: HTMLElement, p: Points, g: GraphFile, b: Base, on: { tap: (p: { x: number; y: number }) => void; pin: (id: string) => void }) {
    const W = (k: number[]) => ['interpolate', ['exponential', 1.6], ['zoom'], 6, k[0], 10, k[1], 14, k[2]] as never;
    const road = (id: string, c: string, w: number[], minzoom = 0) => ({ id, type: 'line' as const, source: id, minzoom, layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const }, paint: { 'line-color': c, 'line-width': W(w) } });
    const kinds: [number, number][][][] = [[], [], [], []]; for (const e of g.edges) kinds[Math.min(3, e[3])].push(flat(e, 4));
    const src = (f: GeoJSON.Feature[]) => ({ type: 'geojson' as const, data: fc(f), tolerance: 0.2 });
    this.gl = new maplibregl.Map({
      container: el, attributionControl: false, dragRotate: false, pitchWithRotate: false, minZoom: 3.8, maxZoom: 15, maxBounds: [ll(-700, 1700), ll(1700, -700)], bounds: [ll(230, 750), ll(585, 245)], fitBoundsOptions: { padding: 20 }, renderWorldCopies: false,
      style: { version: 8, sources: {
        land: src([{ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: b.land.map(poly => poly.map(r => flat(r))) } }]), rails: src([lines(b.rails.map(r => flat(r)))]),
        minor: src([lines(kinds[3])]), street: src([lines(kinds[2])]), main: src([lines(kinds[1])]), highway: src([lines(kinds[0])]), route: src([]), pins: { type: 'geojson', data: fc([]) } },
        layers: [{ id: 'sea', type: 'background', paint: { 'background-color': '#0f2a33' } }, { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#1d3b3c' } },
          { ...road('rails', '#38585a', [0.4, 1, 2], 9), paint: { 'line-color': '#4a6b6c', 'line-width': 1, 'line-dasharray': [4, 3] } },
          road('minor', '#2f5253', [0.2, 0.8, 5], 8.5), road('street', '#3a6061', [0.3, 1.2, 9]), road('main', '#4f7977', [0.6, 2, 12]), road('highway', '#7d9a8c', [1, 3, 15]),
          { id: 'route-under', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0f2a33', 'line-width': 8, 'line-opacity': ['get', 'o'] } },
          { id: 'route', type: 'line', source: 'route', filter: ['==', ['get', 'off'], ''], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': 4, 'line-opacity': ['get', 'o'] } },
          { id: 'route-foot', type: 'line', source: 'route', filter: ['==', ['get', 'off'], 'foot'], paint: { 'line-color': ['get', 'c'], 'line-width': 3, 'line-dasharray': [0.8, 1], 'line-opacity': ['get', 'o'] } },
          { id: 'route-wet', type: 'line', source: 'route', filter: ['==', ['get', 'off'], 'wet'], paint: { 'line-color': '#8fe3ff', 'line-width': 3.5, 'line-dasharray': [1.5, 1.2], 'line-opacity': ['get', 'o'] } },
          { id: 'pins', type: 'circle', source: 'pins', paint: { 'circle-color': ['get', 'c'], 'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, ['+', 1.4, ['*', 0.8, ['get', 'r']]], 9, ['+', 2.6, ['*', 1.9, ['get', 'r']]], 13, ['+', 6, ['*', 3, ['get', 'r']]]], 'circle-opacity': ['*', ['get', 'o'], ['get', 'f']], 'circle-stroke-opacity': ['get', 'o'], 'circle-stroke-color': ['get', 's'], 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 6, ['*', 0.5, ['get', 'w']], 10, ['get', 'w']] } }] },
    });
    this.sketch(el, b, [kinds[0], kinds[1]]);
    this.gl.touchZoomRotate.disableRotation(); this.gl.keyboard.disableRotation();
    this.ready = new Promise(r => this.gl.on('load', () => r()));
    for (const d of b.districts) { const e = document.createElement('div'); e.className = 'district'; e.textContent = d.n; new maplibregl.Marker({ element: e }).setLngLat(ll(d.x, d.y)).addTo(this.gl); }
    this.gl.on('click', e => {
      const f = this.gl.queryRenderedFeatures([[e.point.x - 12, e.point.y - 12], [e.point.x + 12, e.point.y + 12]], { layers: ['pins'] }), m = (g: GeoJSON.Geometry) => this.gl.project((g as GeoJSON.Point).coordinates as [number, number]).dist(e.point);
      if (f.length && !document.body.classList.contains('placing')) on.pin(f.sort((a, b) => m(a.geometry) - m(b.geometry))[0].properties.id); else on.tap(xy(e.lngLat));
    });
  }
  async pins(ts: { t: Task; l: Look }[]) {
    const no = ++this.pinNo; await this.ready; if (no !== this.pinNo) return;
    (this.gl.getSource('pins') as GeoJSONSource).setData(fc(ts.sort((a, b) => LOOK[a.l].z - LOOK[b.l].z).map(({ t, l }) => { const k = LOOK[l], c = l === 'no' ? '#8fa3a3' : color(t.c); return { type: 'Feature', properties: { id: t.id, c, o: k.o, f: k.f, r: k.r, w: k.w, s: k.s ?? c }, geometry: { type: 'Point', coordinates: ll(t.x, t.y) } }; })));
  }
  private pinNo = 0; private docks: maplibregl.Marker[] = [];
  /** The full map can take seconds on a slow graphics driver. Until it is there, draw land and main roads straight away. */
  private sketch(el: HTMLElement, b: Base, roads: [number, number][][][]) {
    const c = document.createElement('canvas'), note = document.createElement('p'), g = c.getContext('2d')!, k = devicePixelRatio || 1; c.className = 'sketch'; note.className = 'drawing'; note.textContent = 'Drawing the map…'; el.append(c, note);
    const land = b.land.map(q => q.map(r => flat(r)));
    const draw = () => {
      c.width = el.clientWidth * k; c.height = el.clientHeight * k; g.scale(k, k); const path = (l: [number, number][]) => l.forEach((p, i) => { const q = this.gl.project(p); if (i) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); });
      g.fillStyle = '#0f2a33'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#1d3b3c'; g.beginPath(); for (const q of land) for (const r of q) path(r); g.fill('evenodd');
      roads.forEach((l, i) => { g.strokeStyle = i ? '#4f7977' : '#7d9a8c'; g.lineWidth = i ? 0.8 : 1.4; g.beginPath(); l.forEach(path); g.stroke(); });
      g.lineWidth = 4; g.lineJoin = g.lineCap = 'round'; for (const l of this.drawn) { g.strokeStyle = l.wet ? '#8fe3ff' : l.c; g.globalAlpha = l.o; g.setLineDash(l.wet ? [4, 8] : []); g.beginPath(); path(l.p); g.stroke(); } g.globalAlpha = 1; g.setLineDash([]);
    };
    draw(); this.redraw = draw; this.gl.on('load', () => performance.mark('map-load')); this.gl.on('move', draw); this.gl.once('idle', () => { this.redraw = null; this.gl.off('move', draw); c.remove(); note.remove(); performance.mark('map-ready'); }); performance.mark('map-sketch');
  }
  /** Known places to get a boat. */
  boats(bs: { i: number; name: string; x: number; y: number; off: boolean; used: boolean }[], tap: (i: number) => void) {
    this.docks.forEach(d => d.remove());
    this.docks = bs.map(b => {
      const e = document.createElement('button'), v = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); e.type = 'button'; e.className = `dock${b.off ? ' off' : ''}${b.used ? ' used' : ''}`; e.setAttribute('aria-label', `${b.off ? 'No boat' : 'Boat'}: ${b.name}`); v.setAttribute('viewBox', '0 0 24 24'); v.setAttribute('aria-hidden', 'true');
      p.setAttribute('d', b.off ? 'M3 15h18l-3 5H6zM5 3l14 10' : 'M3 15h18l-3 5H6zM12 3v10M12 4l6 8h-6'); v.append(p); e.append(v); e.onclick = q => { q.stopPropagation(); tap(b.i); }; return new maplibregl.Marker({ element: e }).setLngLat(ll(b.x, b.y)).addTo(this.gl);
    });
  }
  /** Draw lines in the given look, with numbered shields on top. */
  async route(ls: Line[], look: (leg: number) => { c: string; o: number }, marks: { id: string; at: { x: number; y: number }; n: number; c: string; label: string }[], tap: (id: string) => void, small = false) {
    const no = ++this.no; this.marks.forEach(m => m.remove()); this.marks = [];
    const put = async () => { await this.ready; if (no === this.no) (this.gl.getSource('route') as GeoJSONSource).setData(fc(ls.map((l): GeoJSON.Feature => ({ type: 'Feature', properties: { off: l.off, ...look(l.leg) }, geometry: { type: 'LineString', coordinates: l.pts.map(q => ll(q[0], q[1])) } })).reverse())); };
    this.drawn = ls.map(l => ({ ...look(l.leg), wet: l.off === 'wet', p: l.pts.map(q => ll(q[0], q[1])) })).reverse(); this.redraw?.();
    for (const m of marks) { const e = document.createElement('button'); e.className = small ? 'shield small' : 'shield'; e.textContent = String(m.n); e.style.setProperty('--c', m.c); e.setAttribute('aria-label', m.label); e.onclick = v => { v.stopPropagation(); tap(m.id); }; this.marks.push(new maplibregl.Marker({ element: e, anchor: 'bottom' }).setLngLat(ll(m.at.x, m.at.y)).addTo(this.gl)); }
    await put();
  }
  private no = 0; private redraw: (() => void) | null = null; private drawn: { c: string; o: number; wet: boolean; p: [number, number][] }[] = [];
  here(p: { x: number; y: number } | null) { this.me?.remove(); this.me = null; if (p) { const e = document.createElement('div'); e.className = 'me'; this.me = new maplibregl.Marker({ element: e }).setLngLat(ll(p.x, p.y)).addTo(this.gl); } }
  fit(ps: { x: number; y: number }[], pad: maplibregl.PaddingOptions) { if (!ps.length) return; const b = new maplibregl.LngLatBounds(); ps.forEach(p => b.extend(ll(p.x, p.y))); this.gl.fitBounds(b, { padding: pad, maxZoom: 12, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500 }); }
  visible() { const b = this.gl.getBounds(); return (t: Task) => b.contains(ll(t.x, t.y)); }
}
