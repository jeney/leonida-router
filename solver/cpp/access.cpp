// Off-road access on a raster. For every site: best way to the main road network on
// foot (short swims allowed) or by boat, and direct times between nearby sites.
// Usage: access in.bin out.bin threads
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <queue>
#include <thread>
#include <vector>
using namespace std;
struct Hdr { int32_t w, h, nroad, nsite; float cell_m, walk, swim, boat, walk_max, boat_max; };
struct Grid {
  int w, h; float cell; vector<uint8_t> land;
  float step(int a, int b, float dist, float sl, float sw) const {  // seconds
    return dist * 0.5f * ((land[a] ? 1 / sl : 1 / sw) + (land[b] ? 1 / sl : 1 / sw));
  }
};
struct Field { vector<float> t, wet; vector<int> src; };
typedef pair<float, int> Q;
static void run(const Grid& g, const vector<pair<int, int>>& srcs, float sl, float sw, float limit, Field& f, vector<int>& touched) {
  priority_queue<Q, vector<Q>, greater<Q>> q;
  for (auto& s : srcs) if (f.t[s.first] > 0) { if (f.t[s.first] == INFINITY) touched.push_back(s.first); f.t[s.first] = 0; f.wet[s.first] = 0; f.src[s.first] = s.second; q.push({0, s.first}); }
  const int dx[8] = {1, -1, 0, 0, 1, 1, -1, -1}, dy[8] = {0, 0, 1, -1, 1, -1, 1, -1};
  while (!q.empty()) {
    auto [d, u] = q.top(); q.pop();
    if (d > f.t[u]) continue;
    if (d > limit) break;
    int x = u % g.w, y = u / g.w;
    for (int k = 0; k < 8; k++) {
      int X = x + dx[k], Y = y + dy[k];
      if (X < 0 || Y < 0 || X >= g.w || Y >= g.h) continue;
      int v = Y * g.w + X; float L = g.cell * (k < 4 ? 1.f : 1.41421356f);
      float nd = d + g.step(u, v, L, sl, sw);
      if (nd < f.t[v]) {
        if (f.t[v] == INFINITY) touched.push_back(v);
        f.t[v] = nd; f.src[v] = f.src[u]; f.wet[v] = f.wet[u] + 0.5f * L * ((g.land[u] ? 0 : 1) + (g.land[v] ? 0 : 1)); q.push({nd, v});
      }
    }
  }
}
int main(int c, char** v) {
  if (c < 4) return 2;
  FILE* f = fopen(v[1], "rb"); Hdr H; if (!f || fread(&H, sizeof H, 1, f) != 1) return 1;
  Grid g{H.w, H.h, H.cell_m, vector<uint8_t>((size_t)H.w * H.h)}; size_t N = g.land.size();
  vector<int32_t> rc(H.nroad), rn(H.nroad), sc(H.nsite);
  if (fread(g.land.data(), 1, N, f) != N || fread(rc.data(), 4, H.nroad, f) != (size_t)H.nroad ||
      fread(rn.data(), 4, H.nroad, f) != (size_t)H.nroad || fread(sc.data(), 4, H.nsite, f) != (size_t)H.nsite) return 1;
  fclose(f);
  auto mk = [&] { return Field{vector<float>(N, INFINITY), vector<float>(N, 0), vector<int>(N, -1)}; };
  vector<pair<int, int>> roads; for (int i = 0; i < H.nroad; i++) roads.push_back({rc[i], rn[i]});
  FILE* o = fopen(v[2], "wb"); vector<int> tmp; vector<char> wetsite(H.nsite);
  for (int mode = 0; mode < 2; mode++) {  // 0 foot, 1 boat
    Field F = mk(); run(g, roads, H.walk, mode ? H.boat : H.swim, INFINITY, F, tmp);
    for (int i = 0; i < H.nsite; i++) { float r[3] = {F.t[sc[i]], F.wet[sc[i]], (float)0}; int32_t s = F.src[sc[i]]; fwrite(r, 4, 2, o); fwrite(&s, 4, 1, o); if (!mode) wetsite[i] = r[1] > 15; }
  }
  int S = H.nsite, T = atoi(v[3]); vector<float> D[2];
  for (int mode = 0; mode < 2; mode++) {
    D[mode].assign((size_t)S * S, INFINITY); atomic<int> next{0}; vector<thread> th;
    for (int k = 0; k < T; k++) th.emplace_back([&, mode] {
      Field F = mk(); vector<int> touched;
      for (int i; (i = next++) < S;) {
        if (mode && !wetsite[i]) continue;
        run(g, {{sc[i], i}}, H.walk, mode ? H.boat : H.swim, mode ? H.boat_max : H.walk_max, F, touched);
        for (int j = 0; j < S; j++) { float t = F.t[sc[j]]; if (t <= (mode ? H.boat_max : H.walk_max)) D[mode][(size_t)i * S + j] = t; }
        for (int u : touched) F.t[u] = INFINITY;
        touched.clear();
      }
    });
    for (auto& t : th) t.join();
    fwrite(D[mode].data(), 4, D[mode].size(), o);
  }
  fclose(o);
}
