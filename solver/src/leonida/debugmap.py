"""Self-contained debug map: roads by network, added links, gaps, unreachable points.

Drawn only from the CC BY vector data. No game imagery, no external scripts.
"""
import json

import numpy as np

U = 32.0


def _r(v, n=2):
    return round(float(v), n)


def write(path, raw, g, points, dive, rep):
    comp = g.comp
    main = g.main
    # colour index per non-main component, by size
    sizes = np.bincount(comp)
    order = [c for c in np.argsort(-sizes) if c != main]
    rank = {int(c): i for i, c in enumerate(order)}

    roads = []
    # first node of each road: reuse graph lookup by rounding
    lookup = {(round(x, 3), round(y, 3)): i for i, (x, y) in enumerate(g.xy)}
    for rid, f in enumerate(raw["roads"]["features"]):
        cs = f["geometry"]["coordinates"]
        j = lookup.get((round(cs[0][0], 3), round(cs[0][1], 3)))
        c = int(comp[j]) if j is not None else -1
        roads.append([f["properties"]["kind"][0], -1 if c == main else rank.get(c, 9999),
                      [v for xy in cs for v in (_r(xy[0]), _r(xy[1]))]])

    def seg(a, b):
        return [_r(g.xy[a][0], 3), _r(g.xy[a][1], 3), _r(g.xy[b][0], 3), _r(g.xy[b][1], 3)]

    links = [{"t": l["type"], "s": seg(l["a"], l["b"]), "m": l["m"], "w": l["wet_m"],
              "r": [] if l.get("override") else l["review"], "ov": l.get("override")} for l in g.links]
    gaps = [{"s": seg(x["a"], x["b"]), "m": x["m"], "w": x["wet_m"], "n": x["component_nodes"], "why": x["why"]}
            for x in g.rejected_gaps]
    pts = [{"id": p["id"], "k": p["kind"], "n": p["name"], "x": p["x"], "y": p["y"], "a": p["access"],
            "o": p["off_m"], "wm": p["wet_m"], "c": p["cats"], "mil": p["military"], "h": p.get("hideout_of"),
            "tg": p["tags"], "rn": seg(p["road_node"], p["road_node"])[:2], "s": len(p["sources"]),
            "fw": p["far_walk"], "now": p["available_now"]} for p in points]
    pts += [{"id": p["id"], "k": p["kind"], "n": p["name"], "x": p["x"], "y": p["y"], "a": "dive",
             "o": p["off_m"], "wm": p["wet_m"], "c": p["cats"], "mil": None, "h": None, "tg": p["tags"],
             "rn": None, "s": len(p["sources"]), "fw": False, "now": False} for p in dive]
    land = [[[v for xy in ring for v in (_r(xy[0]), _r(xy[1]))] for ring in poly] for poly in raw["land"]]
    rails = [[v for xy in f["geometry"]["coordinates"] for v in (_r(xy[0]), _r(xy[1]))]
             for f in raw["rails"]["features"]]
    data = {"roads": roads, "links": links, "gaps": gaps, "pts": pts, "land": land, "rails": rails,
            "stats": rep["graph"], "attribution": rep["attribution"]}
    html = TEMPLATE.replace("/*DATA*/null", json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    path.write_text(html, encoding="utf-8")


TEMPLATE = r"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Leonida Router - road graph debug map</title>
<style>
:root{color-scheme:dark}
body{margin:0;font:13px/1.35 system-ui,sans-serif;background:#0d1b26;color:#dde;overflow:hidden}
canvas{position:fixed;inset:0;cursor:grab}
#panel{position:fixed;top:8px;left:8px;width:270px;max-height:calc(100vh - 16px);overflow:auto;background:#111c;
 backdrop-filter:blur(4px);border:1px solid #345;border-radius:8px;padding:10px}
#panel h1{font-size:14px;margin:0 0 6px}#panel h2{font-size:12px;margin:10px 0 4px;color:#9ab;text-transform:uppercase}
label{display:block;white-space:nowrap}.sw{display:inline-block;width:18px;height:4px;vertical-align:middle;margin-right:4px}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;vertical-align:middle;margin-right:4px}
#info{position:fixed;right:8px;top:8px;width:300px;background:#111d;border:1px solid #345;border-radius:8px;padding:10px;display:none;white-space:pre-wrap}
#att{position:fixed;right:8px;bottom:6px;font-size:11px;color:#9ab;max-width:60vw;text-align:right}
#att a{color:#9cf}select,input{background:#0d1b26;color:#dde;border:1px solid #345;border-radius:4px}
.stat{color:#9ab;font-size:12px}
</style></head><body>
<canvas id="c"></canvas>
<div id="panel"><h1>Road graph debug map</h1><div class="stat" id="stats"></div>
<h2>Roads</h2>
<label><input type="checkbox" data-l="land" checked> Land</label>
<label><input type="checkbox" data-l="rails"> Rails</label>
<label><input type="checkbox" data-l="main" checked><span class="sw" style="background:#c8d0d8"></span>Main network</label>
<label><input type="checkbox" data-l="other" checked><span class="sw" style="background:#f0a"></span>Other networks (colour each)</label>
<h2>Links added</h2>
<label><input type="checkbox" data-l="snap"><span class="sw" style="background:#4cf"></span>End snaps</label>
<label><input type="checkbox" data-l="snaprev" checked><span class="sw" style="background:#f33"></span>End snaps to review</label>
<label><input type="checkbox" data-l="gap" checked><span class="sw" style="background:#3f6"></span>Gap links</label>
<label><input type="checkbox" data-l="gaprev" checked><span class="sw" style="background:#f33;outline:1px dashed #ff0"></span>Gap links to review</label>
<label><input type="checkbox" data-l="ov" checked><span class="sw" style="background:#f0f"></span>Your overrides (grey = removed)</label>
<label><input type="checkbox" data-l="rej" checked><span class="sw" style="background:#fa0"></span>Gaps not linked</label>
<h2>Points</h2>
<label><input type="checkbox" data-l="pts" checked> Show points</label>
<label><input type="checkbox" data-l="okpts" checked> include drive-by</label>
<label><input type="checkbox" data-l="toroad"> Line to road node</label>
<div><span class="dot" style="background:#3d6"></span>drive by <span class="dot" style="background:#fd3"></span>short walk
<span class="dot" style="background:#3af"></span>swim <span class="dot" style="background:#f44"></span>boat
<span class="dot" style="background:#c6f"></span>dive (excluded) <span class="dot" style="background:#fff;outline:2px solid #f0f"></span>military?</div>
<div style="margin-top:6px">Kind <select id="kind"><option value="">all</option></select></div>
<div style="margin-top:6px">Find id <input id="find" size="16" placeholder="hidden-package-001"></div>
<div class="stat" id="counts" style="margin-top:6px"></div>
</div>
<div id="info"></div>
<div id="att"></div>
<script>
const D=/*DATA*/null;
const cv=document.getElementById('c'),ctx=cv.getContext('2d');
let W,H,dpr=devicePixelRatio||1;let s=1.5,ox=0,oy=0;
const on={};document.querySelectorAll('[data-l]').forEach(e=>{on[e.dataset.l]=e.checked;e.onchange=()=>{on[e.dataset.l]=e.checked;draw()}});
const kinds=[...new Set(D.pts.map(p=>p.k))].sort();const ks=document.getElementById('kind');
kinds.forEach(k=>{const o=document.createElement('option');o.value=o.textContent=k;ks.appendChild(o)});ks.onchange=draw;
const st=D.stats;document.getElementById('stats').innerHTML=`${st.nodes.toLocaleString()} nodes · main network ${(st.main_share_final*100).toFixed(1)}%<br>${st.snap_links} end snaps · ${st.gap_links} gap links · <b>${st.links_to_review} to review</b>`;
document.getElementById('att').innerHTML='Map data: <a href="https://github.com/fbritoferreira/gta6">Open GTA 6 Map</a> by fbritoferreira and contributors, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Data was changed: filtered, deduplicated, joined into a road graph.';
const PAL=['#ff3cac','#ffb000','#00e5ff','#a0ff3c','#ff6b3c','#b388ff','#00ffa3','#ffd6e0','#ff1744','#76ff03','#18ffff','#ffea00'];
const AC={drive_by:'#3d6',short_walk:'#fd3',swim:'#3af',boat:'#f44',dive:'#c6f'};
const KW={h:2.4,m:1.8,s:1.1,n:.8};
function path(flat){const p=new Path2D();p.moveTo(flat[0],flat[1]);for(let i=2;i<flat.length;i+=2)p.lineTo(flat[i],flat[i+1]);return p}
const landP=new Path2D();D.land.forEach(poly=>poly.forEach(r=>{const p=path(r);p.closePath();landP.addPath(p)}));
const railP=new Path2D();D.rails.forEach(r=>railP.addPath(path(r)));
const mainP={h:new Path2D(),m:new Path2D(),s:new Path2D(),n:new Path2D()};const otherP={};
D.roads.forEach(([k,c,f])=>{const kk=k==='m'&&false?k:k;const key=k==='h'?'h':k==='m'?'m':k==='s'?'s':'n';
 if(c<0)mainP[key].addPath(path(f));else{(otherP[c]=otherP[c]||new Path2D()).addPath(path(f))}});
function fit(){const xs=D.pts.map(p=>p.x),ys=D.pts.map(p=>p.y);const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
 s=Math.min(W/(x1-x0),H/(y1-y0))*.92;ox=W/2-s*(x0+x1)/2;oy=H/2-s*(y0+y1)/2}
function resize(){W=innerWidth;H=innerHeight;cv.width=W*dpr;cv.height=H*dpr;cv.style.width=W+'px';cv.style.height=H+'px'}
function seg(a,col,w,dash){ctx.strokeStyle=col;ctx.lineWidth=w/s;ctx.setLineDash(dash?dash.map(d=>d/s):[]);ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(a[2],a[3]);ctx.stroke()}
function visPts(){const k=ks.value;return D.pts.filter(p=>(!k||p.k===k)&&(on.okpts||p.a!=='drive_by'))}
function draw(){ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle='#0d1b26';ctx.fillRect(0,0,W,H);
 ctx.setTransform(dpr*s,0,0,dpr*s,dpr*ox,dpr*oy);ctx.lineJoin=ctx.lineCap='round';ctx.setLineDash([]);
 if(on.land){ctx.fillStyle='#26382c';ctx.fill(landP,'evenodd')}
 if(on.rails){ctx.strokeStyle='#765';ctx.lineWidth=1/s;ctx.stroke(railP)}
 if(on.main){for(const k of ['n','s','m','h']){ctx.strokeStyle=k==='h'?'#e8c070':'#c8d0d8';ctx.globalAlpha=k==='n'?.6:.9;ctx.lineWidth=KW[k]/s;ctx.stroke(mainP[k])}ctx.globalAlpha=1}
 if(on.other){for(const c in otherP){ctx.strokeStyle=PAL[c%PAL.length];ctx.lineWidth=2.2/s;ctx.stroke(otherP[c])}}
 for(const l of D.links){const rev=l.r.length>0;if(l.ov){if(on.ov)seg(l.s,l.ov.startsWith('removed')?'#888':'#f0f',3,l.ov.startsWith('removed')?[2,2]:null);continue}if(l.t==='snap'){if(rev?on.snaprev:on.snap)seg(l.s,rev?'#f33':'#4cf',rev?3:1.5)}
  else if(rev?on.gaprev:on.gap){seg(l.s,rev?'#f33':'#3f6',4,rev?[6,3]:null)}}
 if(on.rej)for(const x of D.gaps)seg(x.s,'#fa0',2.5,[3,3]);
 if(on.pts){const ps=visPts();const r=Math.max(2.2,Math.min(5,s*.6));
  for(const p of ps){if(on.toroad&&p.rn){seg([p.x,p.y,p.rn[0],p.rn[1]],'#fff8',1)}}
  for(const p of ps){ctx.beginPath();ctx.arc(p.x,p.y,r/s,0,7);ctx.fillStyle=AC[p.a];ctx.fill();
   if(p.mil){ctx.lineWidth=2/s;ctx.strokeStyle='#f0f';ctx.stroke()}else if(!p.now){ctx.lineWidth=1/s;ctx.strokeStyle='#000';ctx.stroke()}}
  const c={};ps.forEach(p=>c[p.a]=(c[p.a]||0)+1);document.getElementById('counts').textContent=ps.length+' shown: '+Object.entries(c).map(e=>e.join(' ')).join(', ')}
 if(sel){ctx.beginPath();ctx.arc(sel.x,sel.y,9/s,0,7);ctx.lineWidth=2/s;ctx.strokeStyle='#fff';ctx.setLineDash([]);ctx.stroke()}}
let sel=null;const info=document.getElementById('info');
function show(html){info.style.display='block';info.textContent=html}
function pick(mx,my){const x=(mx-ox)/s,y=(my-oy)/s,R=10/s;let best=null,bd=R;
 if(on.pts)for(const p of visPts()){const d=Math.hypot(p.x-x,p.y-y);if(d<bd){bd=d;best={p}}}
 const near=(a)=>{const dx=a[2]-a[0],dy=a[3]-a[1],L=dx*dx+dy*dy||1e-9;let t=((x-a[0])*dx+(y-a[1])*dy)/L;t=Math.max(0,Math.min(1,t));return Math.hypot(a[0]+t*dx-x,a[1]+t*dy-y)};
 if(!best){for(const l of D.links){const vis=l.ov?on.ov:l.t==='snap'?(l.r.length?on.snaprev:on.snap):(l.r.length?on.gaprev:on.gap);if(vis){const d=near(l.s);if(d<bd){bd=d;best={l}}}}
  if(on.rej)for(const g of D.gaps){const d=near(g.s);if(d<bd){bd=d;best={g}}}}
 if(!best){info.style.display='none';sel=null;draw();return}
 if(best.p){const p=best.p;sel=p;show(`${p.n}\n${p.k} · ${p.id}${p.s>1?` (merged ${p.s} pins)`:''}\ncategories: ${p.c.join(', ')}\naccess guess: ${p.tags.join(', ')}${p.fw?' (far walk)':''}\nto main road: ${p.o} m, ${p.wm} m of it over water\n${p.mil?'military base? switched off until you confirm\n':''}${p.h?'inside gang hideout of '+p.h+'\n':''}${p.now?'':'available later\n'}map x ${p.x}, y ${p.y}`)}
 else if(best.l){const l=best.l;sel={x:(l.s[0]+l.s[2])/2,y:(l.s[1]+l.s[3])/2};const mx=((l.s[0]+l.s[2])/2).toFixed(2),my=((l.s[1]+l.s[3])/2).toFixed(2);show(`${l.t==='snap'?'End snap':'Gap link'}: ${l.m} m, ${l.w} m over water\n${l.ov?'override: '+l.ov+'\n':''}${l.r.length?'REVIEW: '+l.r.join('; '):'no flags'}\nfrom ${l.s[0]}, ${l.s[1]}\nto ${l.s[2]}, ${l.s[3]}\n\nfor solver/data/overrides/graph.json:\n remove this link: "remove_link": [[${mx}, ${my}]]${l.r.some(r=>r.includes('overpass'))?`\n make it a bridge: "overpass": [[${l.s[2]}, ${l.s[3]}]]`:''}`)}
 else{const g=best.g;sel={x:g.s[0],y:g.s[1]};show(`Gap NOT linked: ${g.m} m, ${g.w} m over water\nnetwork of ${g.n} nodes\nreason: ${g.why.join('; ')}`)}
 draw()}
document.getElementById('find').onchange=e=>{const p=D.pts.find(q=>q.id===e.target.value.trim());if(p){s=Math.max(s,30);ox=W/2-p.x*s;oy=H/2-p.y*s;sel=p;pick(W/2,H/2)}};
let drag=null,moved=false;
cv.onpointerdown=e=>{drag=[e.clientX,e.clientY,ox,oy];moved=false;cv.setPointerCapture(e.pointerId)};
cv.onpointermove=e=>{if(!drag)return;const dx=e.clientX-drag[0],dy=e.clientY-drag[1];if(Math.abs(dx)+Math.abs(dy)>3)moved=true;ox=drag[2]+dx;oy=drag[3]+dy;draw()};
cv.onpointerup=e=>{if(!moved)pick(e.clientX,e.clientY);drag=null};
cv.onwheel=e=>{e.preventDefault();const f=Math.exp(-e.deltaY*.0015);const x=(e.clientX-ox)/s,y=(e.clientY-oy)/s;s*=f;ox=e.clientX-x*s;oy=e.clientY-y*s;draw()};
addEventListener('resize',()=>{resize();draw()});resize();fit();draw();
</script></body></html>
"""
