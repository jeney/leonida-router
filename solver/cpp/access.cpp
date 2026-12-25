// Off-road access on a raster. For every site: best way to the main road network on
// foot (short swims allowed), or with a boat taken at a known pickup point, and direct
// times between nearby sites. A boat stays on water: foot -> boat -> foot.
// Usage: access in.bin out.bin threads
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <queue>
#include <thread>
#include <vector>
using namespace std;
struct Hdr { int32_t w, h, nroad, nsite, npick; float cell_m, walk, swim, boat, walk_max, boat_max; };
struct Grid {  // flags: 1 = dry (land, road or bridge), 2 = a boat can pass (water, also under bridges)
  int w, h; float cell; vector<uint8_t> f; float walk, swim, boat;
};
struct Src { int state; float t; int id; };
// States are layer * N + cell. Layers: 0 on foot before the boat, 1 in the boat, 2 on foot after it.
struct Field { vector<float> t, wet; vector<int> src, par; };
typedef pair<float, int> Q;
static void run(const Grid& g, const vector<Src>& srcs, bool boats, float limit, Field& f, vector<int>& touched) {
  priority_queue<Q, vector<Q>, greater<Q>> q; const int N = g.w * g.h; const bool full = !f.src.empty();
  auto relax = [&](int v, float nd, int from, float wet) {
    if (nd >= f.t[v]) return;
    if (f.t[v] == INFINITY) touched.push_back(v);
    f.t[v] = nd; if (full) { f.par[v] = from; f.src[v] = from < 0 ? f.src[v] : f.src[from]; f.wet[v] = wet; } q.push({nd, v});
  };
  for (auto& s : srcs) if (s.t < f.t[s.state]) { if (full) f.src[s.state] = s.id; relax(s.state, s.t, -1, 0); }
  const int dx[8] = {1, -1, 0, 0, 1, 1, -1, -1}, dy[8] = {0, 0, 1, -1, 1, -1, 1, -1};
  while (!q.empty()) {
    auto [d, s] = q.top(); q.pop();
    if (d > f.t[s]) continue;
    if (d > limit) break;
    int layer = s / N, u = s % N, x = u % g.w, y = u / g.w; float w0 = full ? f.wet[s] : 0;
    if (boats && layer < 2 && (layer == 1 || (g.f[u] & 2))) relax(s + N, d, s, w0);
    for (int k = 0; k < 8; k++) {
      int X = x + dx[k], Y = y + dy[k];
      if (X < 0 || Y < 0 || X >= g.w || Y >= g.h) continue;
      int v = Y * g.w + X; float L = g.cell * (k < 4 ? 1.f : 1.41421356f);
      if (layer == 1) { if (g.f[v] & 2) relax(N + v, d + L / g.boat, s, w0); continue; }
      bool a = g.f[u] & 1, b = g.f[v] & 1;
      relax(layer * N + v, d + L * 0.5f * ((a ? 1 / g.walk : 1 / g.swim) + (b ? 1 / g.walk : 1 / g.swim)), s, w0 + 0.5f * L * ((a ? 0 : 1) + (b ? 0 : 1)));
    }
  }
}
int main(int c, char** v) {
  if (c < 4) return 2;
  FILE* f = fopen(v[1], "rb"); Hdr H; if (!f || fread(&H, sizeof H, 1, f) != 1) return 1;
  Grid g{H.w, H.h, H.cell_m, vector<uint8_t>((size_t)H.w * H.h), H.walk, H.swim, H.boat}; const size_t N = g.f.size();
  auto rd = [&](int n) { vector<int32_t> a(n); if (fread(a.data(), 4, n, f) != (size_t)n) exit(1); return a; };
  if (fread(g.f.data(), 1, N, f) != N) return 1;
  auto rc = rd(H.nroad), rn = rd(H.nroad), sc = rd(H.nsite), pc = rd(H.npick); fclose(f);
  auto mk = [&](int layers, bool full) { size_t M = N * layers; Field F; F.t.assign(M, INFINITY); if (full) { F.wet.assign(M, 0); F.src.assign(M, -1); F.par.assign(M, -1); } return F; };
  FILE* o = fopen(v[2], "wb"); vector<int> tmp; vector<char> wetsite(H.nsite);
  auto rec = [&](const Field& F, size_t s) { fwrite(&F.t[s], 4, 1, o); fwrite(&F.wet[s], 4, 1, o); fwrite(&F.src[s], 4, 1, o); };
  auto path = [&](const Field& F, size_t s) { vector<int32_t> p; if (F.t[s] < INFINITY) for (int u = (int)s; u >= 0; u = F.par[u]) { int cell = u % (int)N; if (p.empty() || p.back() != cell) p.push_back(cell); } reverse(p.begin(), p.end()); int32_t n = p.size(); fwrite(&n, 4, 1, o); fwrite(p.data(), 4, n, o); };
  Field foot = mk(1, true), sail = mk(3, true);
  { vector<Src> s; for (int i = 0; i < H.nroad; i++) s.push_back({rc[i], 0, rn[i]}); run(g, s, false, INFINITY, foot, tmp); }
  { vector<Src> s; for (int i = 0; i < H.npick; i++) if (foot.wet[pc[i]] <= 80) s.push_back({(int)N + pc[i], foot.t[pc[i]], i}); run(g, s, true, INFINITY, sail, tmp); }
  for (int i = 0; i < H.nsite; i++) { rec(foot, sc[i]); wetsite[i] = foot.wet[sc[i]] > 15; }
  for (int i = 0; i < H.nsite; i++) rec(sail, 2 * N + sc[i]);
  for (int i = 0; i < H.npick; i++) rec(foot, pc[i]);
  int S = H.nsite, T = atoi(v[3]);
  for (int mode = 0; mode < 2; mode++) {
    vector<float> D((size_t)S * S, INFINITY); atomic<int> next{0}; vector<thread> th; float lim = mode ? H.boat_max : H.walk_max;
    for (int k = 0; k < T; k++) th.emplace_back([&, mode] {
      Field F = mk(mode ? 3 : 1, false); vector<int> touched; size_t off = mode ? 2 * N : 0;
      for (int i; (i = next++) < S;) {
        if (mode && !wetsite[i]) continue;
        run(g, {{sc[i], 0, i}}, mode, lim, F, touched);
        for (int j = 0; j < S; j++) { float t = F.t[off + sc[j]]; if (t <= lim) D[(size_t)i * S + j] = t; }
        for (int u : touched) F.t[u] = INFINITY;
        touched.clear();
      }
    });
    for (auto& t : th) t.join();
    fwrite(D.data(), 4, D.size(), o);
  }
  {  // from every single pickup to every site, so that one can be left out later
    vector<float> D((size_t)H.npick * S, INFINITY); atomic<int> next{0}; vector<thread> th;
    for (int k = 0; k < T; k++) th.emplace_back([&] {
      Field F = mk(3, false); vector<int> touched;
      for (int i; (i = next++) < H.npick;) {
        if (foot.wet[pc[i]] <= 80) { run(g, {{(int)N + pc[i], foot.t[pc[i]], i}}, true, 900, F, touched); for (int j = 0; j < S; j++) if (wetsite[j]) D[(size_t)i * S + j] = F.t[2 * N + sc[j]]; }
        for (int u : touched) F.t[u] = INFINITY;
        touched.clear();
      }
    });
    for (auto& t : th) t.join();
    fwrite(D.data(), 4, D.size(), o);
  }
  for (int i = 0; i < S; i++) path(foot, sc[i]);
  for (int i = 0; i < S; i++) path(sail, 2 * N + sc[i]);
  for (int i = 0; i < H.npick; i++) path(foot, pc[i]);
  fclose(o);
}
