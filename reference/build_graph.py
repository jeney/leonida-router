import json,math,collections as C,heapq,re,sys
import numpy as np
from scipy.spatial import cKDTree
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components,dijkstra
from PIL import Image,ImageDraw
sys.setrecursionlimit(10**6)
U=32.0 # metres per map unit
SPD={'highway':42,'main':30,'street':20,'minor':13}
F=json.load(open('roads.json'))['features']
# water mask 8px/unit
land=json.load(open('land.json'));K=8
im=Image.new('1',(1024*K,1024*K),0);dr=ImageDraw.Draw(im)
polys=land if isinstance(land,list) else land.get('polygons',land)
for p in polys:
  dr.polygon([(x*K,y*K) for x,y in p[0]],fill=1)
for p in polys:
  for h in p[1:]:dr.polygon([(x*K,y*K) for x,y in h],fill=0)
L=np.array(im)
print('land frac',L.mean(),'surface layers',C.Counter(f['properties'].get('layer') for f in json.load(open('surface.json'))['features']))
# resample vertices to <=0.1 unit, snap end-points
P=[];E=[];ends=[];rid=[]
for i,f in enumerate(F):
  c=[tuple(q[:2]) for q in f['geometry']['coordinates']];s=SPD[f['properties']['kind']];first=len(P);prev=None
  for a in c:
    if prev is None:P.append(a);rid.append(i);prev=a;continue
    d=math.dist(prev,a);n=max(1,math.ceil(d/.12))
    for t in range(1,n+1):
      P.append((prev[0]+(a[0]-prev[0])*t/n,prev[1]+(a[1]-prev[1])*t/n));rid.append(i);E.append((len(P)-2,len(P)-1,d/n*U/s))
    prev=a
  ends+=[first,len(P)-1]
P=np.array(P);rid=np.array(rid);T=cKDTree(P)
for e in ends:
  best={}
  for j in T.query_ball_point(P[e],.25):
    if rid[j]!=rid[e]:
      d=math.dist(P[e],P[j])
      if d<best.get(rid[j],(9,))[0]:best[rid[j]]=(d,j)
  for d,j in best.values():E.append((e,j,d*U/13+.01))
E=np.array(E);n=len(P);a,b=E[:,0].astype(int),E[:,1].astype(int)
G=csr_matrix((E[:,2],(a,b)),(n,n));G=G.maximum(G.T)
k,lab=connected_components(G,False);main=np.bincount(lab).argmax();mi=np.where(lab==main)[0]

def link(maxgap,wet):
  global G,k,lab
  k,lab=connected_components(G,False);bc=np.bincount(lab);main=bc.argmax();extra=[]
  mm=np.where(lab==main)[0];t=cKDTree(P[mm])
  for c0 in np.where(bc>=8)[0]:
    if c0==main:continue
    ii=np.where(lab==c0)[0];d,j=t.query(P[ii]);
    for z in np.argsort(d)[:1]:
      if d[z]<=maxgap:
        q,w=P[ii[z]],P[mm[j[z]]];tt=np.linspace(0,1,40)
        wetm=(~L[((q[1]+(w[1]-q[1])*tt)*K).astype(int),((q[0]+(w[0]-q[0])*tt)*K).astype(int)]).mean()*d[z]*U
        if wetm<=wet:extra.append((ii[z],mm[j[z]],d[z]*U/8+.01))
  if extra:
    e=np.array(extra);H=csr_matrix((e[:,2],(e[:,0].astype(int),e[:,1].astype(int))),(n,n));G=G.maximum(H);G=G.maximum(G.T)
  return len(extra)
for _ in range(6):print('linked',link(2.5,12))
k,lab=connected_components(G,False);main=np.bincount(lab).argmax();mi=np.where(lab==main)[0]
bc=np.bincount(lab)
for c0 in np.argsort(-bc)[1:14]:
  ii=np.where(lab==c0)[0];d,_=cKDTree(P[mi]).query(P[ii]);print('comp km %.1f centre %s gap_m %d'%(bc[c0]*.12*32/1000,P[ii].mean(0).round(),d.min()*U))
print('nodes',n,'comps',k,'main share',len(mi)/n)
MT=cKDTree(P[mi])
def access(x,y):
  ds,js=MT.query((x,y),k=1500)
  for d,j in zip(ds,js):
    m=max(2,int(d*K*2));t=np.linspace(0,1,m);q=P[mi[j]]
    X=np.clip(((x+(q[0]-x)*t)*K).astype(int),0,8191);Y=np.clip(((y+(q[1]-y)*t)*K).astype(int),0,8191)
    if (~L[Y,X]).mean()*d*U<=15:return d*U,mi[j],True
  return ds[0]*U,mi[js[0]],False
l=json.load(open('locations.json'));l=l if isinstance(l,list) else next(v for v in l.values() if isinstance(v,list))
out=[]
def dedupe(v,r):
  o=[]
  for x in v:
    if all(math.dist((x['x'],x['y']),(z['x'],z['y']))>r for z in o):o.append(x)
  return o
for kind in('flamingo','waink','hoop','meditation','magazine','bookswap','watch','playlist'):
  v=dedupe([x for x in l if x['kind']==kind],.05 if kind!='flamingo' else .3)
  out+=[(kind,x) for x in v]
cs=C.defaultdict(list)
for x in l:
  if x['kind']=='card' and x['type']!='Collectible card':cs[x['type'][:-5]].append(x)
for s,v in cs.items():out+=[('card:'+s,x) for x in dedupe(v,.5)]
rows=[];nodes=[]
for kd,x in out:
  d,j,ok=access(x['x'],x['y']);rows.append(dict(kind=kd,id=x['id'],name=x['name'],x=x['x'],y=x['y'],desc=x['description'][:80],off=round(d),dry=bool(ok)));nodes.append(j)
c=C.defaultdict(lambda:[0,0,0,0])
for r in rows:
  q=c[r['kind']];q[0]+=1;q[1]+=r['dry'] and r['off']<=60;q[2]+=r['dry'] and r['off']<=200;q[3]+=not r['dry']
for k_,v in c.items():print(k_,'total %d | <=60m %d | <=200m %d | needs water crossing %d'%tuple(v))
print('FLWET',[(r['x'],r['y'],r['off'],r['desc'][:40]) for r in rows if r['kind']=='flamingo' and not r['dry']])
print('MED',[(r['name'],r['off'],r['dry']) for r in rows if r['kind']=='meditation'])
D=dijkstra(G,False,nodes)[:,nodes]
D.astype(np.float32).tofile('D.bin');json.dump(rows,open('rows.json','w'))
print(D.shape,'inf',np.isinf(D).sum(),'max drive min',D.max()/60)
