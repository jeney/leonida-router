// quota path solver: in: n, D(float n*n), groups with quota; SA over order + in/out
#include <bits/stdc++.h>
using namespace std; typedef vector<int> V; int n; vector<float> D; mt19937 R(1);
inline float d(int a,int b){return a<0||b<0?0:D[(size_t)a*n+b];}
double len(const V&o){double s=0;for(size_t i=1;i<o.size();i++)s+=d(o[i-1],o[i]);return s;}
int main(int c,char**v){ // args: dfile n iters ; stdin: ng then per group quota m ids
 n=atoi(v[2]);double IT=atof(v[3]);D.resize((size_t)n*n);FILE*f=fopen(v[1],"rb");if(fread(D.data(),4,D.size(),f)!=D.size())return 1;
 int ng;cin>>ng;vector<V> G(ng),out(ng);vector<int>q(ng),grp(n,-1);V o;
 for(int g=0;g<ng;g++){int m;cin>>q[g]>>m;G[g].resize(m);for(int&x:G[g]){cin>>x;grp[x]=g;}}
 V best;double bl=1e18;
 for(int rs=0;rs<3;rs++){o.clear();for(auto&x:out)x.clear();V cnt(ng,0);
  // greedy NN
  V all;for(auto&g:G)for(int x:g)all.push_back(x);vector<char>u(n,0);int cur=all[R()%all.size()];
  while(1){u[cur]=1;o.push_back(cur);cnt[grp[cur]]++;int b=-1;float bd=1e9;for(int x:all)if(!u[x]&&cnt[grp[x]]<q[grp[x]]&&d(cur,x)<bd){bd=d(cur,x);b=x;}if(b<0)break;cur=b;}
  for(int x:all)if(!u[x])out[grp[x]].push_back(x);
  double L=len(o);uniform_real_distribution<double>U(0,1);int m=o.size();auto at=[&](int i){return i<0||i>=(int)o.size()?-1:o[i];};
  V og;for(int g=0;g<ng;g++)if(out[g].size())og.push_back(g);
  if(L<bl){bl=L;best=o;}
  for(double k=0;k<IT;k++){double T=60*pow(.3/60,k/IT);double r=U(R);
   if(r<.5){int i=R()%m,j=R()%m;if(U(R)<.6)j=min(m-1,max(0,i+(int)(R()%81)-40));if(i>j)swap(i,j);if(i==j)continue;
    double e=d(at(i-1),o[j])+d(o[i],at(j+1))-d(at(i-1),o[i])-d(o[j],at(j+1));
    if(e<=0||U(R)<exp(-e/T)){reverse(o.begin()+i,o.begin()+j+1);L+=e;}}
   else if(r<.8||og.empty()){int s=1+R()%3;if(m<s+2)continue;int i=R()%(m-s+1),j=R()%(m+1);if(U(R)<.6)j=min(m,max(0,i+(int)(R()%81)-40));if(j>=i&&j<=i+s)continue;
    int a=o[i],b=o[i+s-1],x=at(j-1),y=at(j);bool rv=R()&1;double e=d(at(i-1),at(i+s))-d(at(i-1),a)-d(b,at(i+s))-d(x,y)+(rv?d(x,b)+d(a,y):d(x,a)+d(b,y));
    if(e<=0||U(R)<exp(-e/T)){if(rv)reverse(o.begin()+i,o.begin()+i+s);if(j<i)rotate(o.begin()+j,o.begin()+i,o.begin()+i+s);else rotate(o.begin()+i,o.begin()+i+s,o.begin()+j);L+=e;}}
   else{int i=R()%m,g=grp[o[i]];if(out[g].empty())continue;int z=R()%out[g].size(),x=out[g][z];
    double rem=d(at(i-1),at(i+1))-d(at(i-1),o[i])-d(o[i],at(i+1));int bj=-1;double be=1e18; // insertion pos in list without i
    int pv=-1;int idx=0;for(int t=0;t<=m;t++){if(t==i)continue;int w=t<m?o[t]:-1;double e=d(pv,x)+d(x,w)-d(pv,w);if(e<be){be=e;bj=idx;}pv=w;idx++;}
    double e=rem+be;if(e<=0||U(R)<exp(-e/T)){int old=o[i];o.erase(o.begin()+i);o.insert(o.begin()+bj,x);out[g][z]=old;L+=e;}}
   if(L<bl-1e-6){bl=L;best=o;}
  }}
 printf("%.1f",len(best));for(int x:best)printf(" %d",x);puts("");}
