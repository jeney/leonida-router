import json,numpy as np,subprocess,collections as C,re
from concurrent.futures import ThreadPoolExecutor
r=json.load(open('rows.json'));n=len(r);D0=np.fromfile('D.bin',np.float32).reshape(n,n)
xy=np.array([(a['x'],a['y']) for a in r]);off=np.array([a['off'] for a in r],float);wet=np.array([not a['dry'] and a['off']>200 for a in r])
acc=np.where(wet,45+off/18,np.where(off>40,off/5,0));S=np.linalg.norm(xy[:,None]-xy[None],axis=2)*32
D=D0+acc[:,None]+acc[None]
b=wet[:,None]&wet[None];D=np.where(b,np.minimum(D,S/18+5),D)
D=np.where(S<150,np.minimum(D,S/5),D)
np.fill_diagonal(D,0);D=np.minimum(D,D.T).astype(np.float32);D.tofile('Dn.bin')
TX=120
Dt=np.minimum(D0,TX)+acc[:,None]+acc[None];Dt=np.minimum(D,Dt);np.fill_diagonal(Dt,0);Dt.astype(np.float32).tofile('Dt.bin')
def sol(gs,f='Dn.bin',it=3e6):
  s=f'{len(gs)}\n'+'\n'.join(f'{q} {len(g)} '+' '.join(map(str,g)) for q,g in gs)
  o=subprocess.run(['./solver',f,str(n),str(it)],input=s,capture_output=True,text=True).stdout.split();return float(o[0])/60,[int(x) for x in o[1:]]
K=C.defaultdict(list)
for i,a in enumerate(r):K[a['kind']].append(i)
fl=K['flamingo'];dry=[i for i in fl if not wet[i]]
print('flamingo dry-or-near',len(dry),'wet',len(fl)-len(dry))
jobs={'fl all126 drive':([(len(fl),fl)],'Dn.bin'),'fl best100':([(100,fl)],'Dn.bin'),'fl all car-only':([(len(dry),dry)],'Dn.bin'),'fl car-only 90':([(90,dry)],'Dn.bin'),'fl best100 taxi':([(100,fl)],'Dt.bin'),
'waink100':([(100,K['waink'])],'Dn.bin'),'hoop90':([(90,K['hoop'])],'Dn.bin')}
med=[i for i in K['meditation'] if not re.search("Jason's House|Ascent|^Meditation Spot",r[i]['name'])]
jobs['med8']=([(8,med)],'Dn.bin');jobs['med7of8']=([(7,med)],'Dn.bin')
size=dict(zip(['Vice City Flamingos','Vice City Narcos','Vice City Manatees','Vice City Club De Futbol','Liberty City Swingers','Liberty City Penetrators','Liberty City Wrath','Los Santos Corkers','Los Santos Panic','Los Santos Pounders','Backyard Wrestling','Americas Next Top Hooker','Delights','Jack Of Hearts','Nine1nine','Legends Of Ratface','Right Wing','Ed Comics'],[24,24,24,30,24,24,24,24,24,24,12,24,18,36,36,36,36,36]))
for s,z in size.items():
  g=K['card:'+s];jobs['set '+s]=([(min(z,len(g)),g)],'Dn.bin')
with ThreadPoolExecutor(2) as p:res=dict(zip(jobs,p.map(lambda j:sol(*j),jobs.values())))
for k,(t,o) in res.items():print(k,'%.0f min'%t,len(o),'wet used',sum(wet[i] for i in o),('taxi jumps %d'%sum(D[a,b]>Dt[a,b]+1 for a,b in zip(o,o[1:])) if 'taxi' in k else ''))
print('med skip',[r[i]['name'] for i in med if i not in res['med7of8'][1]],'order',[r[i]['name'] for i in res['med7of8'][1]])
o=res['fl best100'][1];print('fl100 start',r[o[0]]['x'],r[o[0]]['y'],'end',r[o[-1]]['x'],r[o[-1]]['y'],'wet',[(r[i]['x'],r[i]['y']) for i in o if wet[i]])
json.dump({k:v for k,v in res.items()},open('res.json','w'))
sets=list(size);Q=lambda ss:[(min(size[s],len(K['card:'+s])),K['card:'+s]) for s in ss]
full=sol(Q(sets),it=2e7)[0];print('all18 joint',round(full))
with ThreadPoolExecutor(2) as p:sv=dict(zip(sets,p.map(lambda x:full-sol(Q([s for s in sets if s!=x]),it=1.2e7)[0],sets)))
top=sorted(sv,key=sv.get,reverse=True);print([(s,round(sv[s],1)) for s in top])
import itertools
cand=list(itertools.combinations(top[:5],3))
with ThreadPoolExecutor(2) as p:tr=dict(zip(cand,p.map(lambda x:sol(Q([s for s in sets if s not in x]),it=1.2e7)[0],cand)))
bt=sorted(tr,key=tr.get);[print(round(tr[x],1),x) for x in bt[:5]]
ch=[s for s in sets if s not in bt[0]]
parts=[(100,fl),(100,K['waink']),(90,K['hoop']),(7,med)]
sep=tr[bt[0]]+sum(res[k][0] for k in('fl best100','waink100','hoop90','med7of8'))
j,oj=sol(Q(ch)+parts,it=2.5e7);print('separate',round(sep),'joint',round(j),len(oj))
