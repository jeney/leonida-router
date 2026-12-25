// Quota path search: choose which tasks to do and in what order.
// Simulated annealing (2-opt, Or-opt, swap, whole off-road trip) from many seeds in
// parallel, plus a Held-Karp lower bound for the order of the chosen stops.
// Usage: search matrix.bin(float32 S*S) < problem   (format in plan.py)
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <chrono>
#include <iostream>
#include <mutex>
#include <numeric>
#include <random>
#include <thread>
#include <vector>
using namespace std;
typedef vector<int> V;
struct Prob {
  int S, n, G, U, C; vector<float> T; V site, grp, unit, need; vector<double> stop, st, en; vector<V> near, gm, um, cm; vector<vector<char>> isin; V sel;
  double d(int a, int b) const { return a < 0 ? (b < 0 ? 0 : st[b]) : b < 0 ? en[a] : T[(size_t)site[a] * S + site[b]]; }
};
struct Rng { uint64_t s; uint32_t operator()() { s ^= s << 13; s ^= s >> 7; s ^= s << 17; return s >> 32; } int n(int k) { return (uint64_t((*this)()) * k) >> 32; } double u() { return (*this)() / 4294967296.0; } };
struct Sol {
  const Prob& P; V o, pos, at, cnt; vector<V> in; V ii; double L = 0;
  Sol(const Prob& p) : P(p), pos(p.n, -1), at(p.U, -1), cnt(p.G, 0), in(p.G), ii(p.n, -1) {}
  int a(int i) const { return i < 0 || i >= (int)o.size() ? -1 : o[i]; }
  double d(int x, int y) const { return P.d(x, y); }
  // virtual ends: -1 before the first is the start, -1 after the last is the end
  double e(int i) const { int x = a(i - 1), y = a(i); return i == 0 ? (y < 0 ? 0 : P.st[y]) : y < 0 ? P.en[x] : d(x, y); }  // edge entering position i
  double link(int x, int y, bool first, bool last) const { return first ? (y < 0 ? 0 : P.st[y]) : last ? P.en[x] : d(x, y); }
  void add(int t) { at[P.unit[t]] = t; int g = P.grp[t]; cnt[g]++; ii[t] = in[g].size(); in[g].push_back(t); }
  void del(int t) { at[P.unit[t]] = -1; int g = P.grp[t]; cnt[g]--; int l = in[g].back(); in[g][ii[t]] = l; ii[l] = ii[t]; in[g].pop_back(); ii[t] = -1; pos[t] = -1; }
  void reindex(int i, int j) { for (int k = i; k < j; k++) pos[o[k]] = k; }
  double insCost(int t, int i) const { int x = a(i - 1), y = a(i); return link(x, t, i == 0, false) + link(t, y, false, i == (int)o.size()) - (o.empty() ? 0 : e(i)) + P.stop[t]; }
  double remGain(int i) const { int x = a(i - 1), y = a(i + 1), m = o.size(); return e(i) + e(i + 1) - (m == 1 ? 0 : i == 0 ? P.st[y] : i == m - 1 ? P.en[x] : d(x, y)) + P.stop[o[i]]; }
  void insert(int t, int i) { L += insCost(t, i); o.insert(o.begin() + i, t); add(t); reindex(i, o.size()); }
  void remove(int i) { L -= remGain(i); int t = o[i]; o.erase(o.begin() + i); del(t); reindex(i, o.size()); }
  double total() const { double s = 0; for (int i = 0; i <= (int)o.size() && !o.empty(); i++) s += e(i); for (int t : o) s += P.stop[t]; return s; }
  pair<double, int> best(int t) const { pair<double, int> b{1e18, 0}; for (int i = 0; i <= (int)o.size(); i++) b = min(b, {insCost(t, i), i}); return b; }
  pair<double, int> bestNear(int t) const { pair<double, int> b{1e18, -1}; for (int q : P.near[t]) if (int p = pos[q]; p >= 0) for (int i = p; i <= p + 1; i++) b = min(b, {insCost(t, i), i}); return b.second < 0 ? best(t) : b; }
  // Leave an island or remote area completely and fill the targets elsewhere.
  bool drop(int c) {
    bool any = false; for (int t : P.cm[c]) if (pos[t] >= 0) { remove(pos[t]); any = true; } if (!any) return false;
    while (1) { double bc = 1e18; int bt = -1, bi = 0;
      for (int g = 0; g < P.G; g++) if (cnt[g] < P.need[g]) for (int t : P.gm[g]) if (!P.isin[c][t] && at[P.unit[t]] < 0) { auto [v, i] = bestNear(t); if (v < bc) bc = v, bt = t, bi = i; }
      if (bt < 0) break; insert(bt, bi); }
    repair(); return true;  // whatever only this area has comes back
  }
  // Go there for everything useful, in place of the most expensive items elsewhere.
  bool visit(int c) {
    bool any = false;
    for (int x : P.cm[c]) if (pos[x] < 0 && at[P.unit[x]] < 0) {
      int g = P.grp[x], y = -1; double bg = -1e18; for (int t : in[g]) if (!P.isin[c][t]) { double v = remGain(pos[t]); if (v > bg) bg = v, y = t; }
      if (y < 0) continue; remove(pos[y]); auto [q, i] = best(x); insert(x, i); any = true; }
    return any;
  }
  void take(const Sol& k) { o = k.o; pos = k.pos; at = k.at; cnt = k.cnt; in = k.in; ii = k.ii; L = k.L; }
  void repair() {  // fill missing quotas, cheapest first
    while (1) { double bc = 1e18; int bt = -1, bi = 0;
      for (int g = 0; g < P.G; g++) if (cnt[g] < P.need[g]) for (int t : P.gm[g]) if (at[P.unit[t]] < 0) { auto [c, i] = best(t); if (c < bc) bc = c, bt = t, bi = i; }
      if (bt < 0) return; insert(bt, bi); }
  }
  void greedy(Rng& R) {
    int cur = -1; bool fixed = false; for (double x : P.st) if (x > 0) fixed = true;
    while (1) { double bd = 1e18; int b = -1;
      if (cur < 0 && !fixed) { for (int k = 0; k < 50 && b < 0; k++) { int t = R.n(P.n); if (P.need[P.grp[t]] > 0) b = t; } }
      if (b < 0) for (int t = 0; t < P.n; t++) if (pos[t] < 0 && at[P.unit[t]] < 0 && cnt[P.grp[t]] < P.need[P.grp[t]]) { double c = cur < 0 ? P.st[t] : d(cur, t); if (c < bd) bd = c, b = t; }
      if (b < 0) break; insert(b, o.size()); cur = b; }
  }
};
static void anneal(Sol& s, double secs, double T0, double T1, Rng& R, long* moves = nullptr) {
  const Prob& P = s.P; auto t0 = chrono::steady_clock::now(); V best = s.o; double bl = s.L, T = T0; long k = 0;
  if (s.o.size() < 2) secs = P.sel.empty() ? 0 : min(secs, 0.05);
  while (1) {
    if ((k++ & 255) == 0) { double f = chrono::duration<double>(chrono::steady_clock::now() - t0).count() / max(secs, 1e-9); if (f >= 1) break; T = T0 * pow(T1 / T0, f); }
    int m = s.o.size(); if (!m) break; double r = R.u();
    if (r < .42 && m > 2) {  // 2-opt putting x next to a neighbour
      int i = R.n(m), x = s.o[i], j; if (R.u() < .05) { i = 0; j = R.n(m); if (R.u() < .5) { i = R.n(m); j = m - 1; } }
      else { int y = P.near[x][R.n(P.near[x].size())]; j = s.pos[y]; if (j < 0) continue; if (R.u() < .5) { if (j > i) i++; else { swap(i, j); i++; } } else { if (j > i) j--; else { swap(i, j); j--; } } }
      if (i >= j) continue; int a = s.o[i], b = s.o[j];
      double e = s.link(s.a(i - 1), b, i == 0, false) + s.link(a, s.a(j + 1), false, j == m - 1) - s.e(i) - s.e(j + 1);
      if (e <= 0 || R.u() < exp(-e / T)) { reverse(s.o.begin() + i, s.o.begin() + j + 1); s.reindex(i, j + 1); s.L += e; }
    } else if ((r < .75 || P.sel.empty()) && m > 2) {  // move a short segment next to a neighbour
      int len = 1 + R.n(min(3, m - 1)), i = R.n(m - len + 1), a = s.o[i], b = s.o[i + len - 1]; int y = P.near[R.u() < .5 ? a : b][R.n(P.near[a].size())]; int j = s.pos[y]; if (j < 0) continue;
      if (R.u() < .5) j++; if (j >= i && j <= i + len) continue; bool rv = R() & 1; int x = s.a(j - 1), z = s.a(j), h = rv ? b : a, t = rv ? a : b;
      double e = (i == 0 || i + len == m ? (i == 0 ? P.st[s.o[len]] : P.en[s.o[i - 1]]) : s.d(s.a(i - 1), s.a(i + len))) - s.e(i) - s.e(i + len) - s.e(j) + s.link(x, h, j == 0, false) + s.link(t, z, false, j == m);
      if (e <= 0 || R.u() < exp(-e / T)) { if (rv) reverse(s.o.begin() + i, s.o.begin() + i + len);
        if (j < i) { rotate(s.o.begin() + j, s.o.begin() + i, s.o.begin() + i + len); s.reindex(j, i + len); } else { rotate(s.o.begin() + i, s.o.begin() + i + len, s.o.begin() + j); s.reindex(i, j); } s.L += e; }
    } else if (!P.sel.empty() && (r < .9997 || P.C == 0)) {  // swap a chosen task for an unchosen one
      int x = P.sel[R.n(P.sel.size())]; if (s.pos[x] >= 0) continue; int g = P.grp[x], y = s.at[P.unit[x]];
      if (y < 0) { if (s.in[g].empty()) continue; double bg = -1e18; for (int q = 0; q < 3; q++) { int c = s.in[g][R.n(s.in[g].size())]; double v = s.remGain(s.pos[c]); if (v > bg) bg = v, y = c; } }
      int py = s.pos[y]; double gain = s.remGain(py), bc = 1e18; int bi = -1;
      auto tryAt = [&](int i) { if (i == py || i == py + 1) return; double c = s.insCost(x, i); if (c < bc) bc = c, bi = i; };
      for (int q : P.near[x]) { int p = s.pos[q]; if (p >= 0) { tryAt(p); tryAt(p + 1); } }
      { int l = s.a(py - 1), rr = s.a(py + 1); double c = s.link(l, x, py == 0, false) + s.link(x, rr, false, py == m - 1) - (m == 1 ? 0 : py == 0 ? P.st[rr] : py == m - 1 ? P.en[l] : s.d(l, rr)) + P.stop[x]; if (c < bc) bc = c, bi = -2; }
      double e = bc - gain;
      if (e <= 0 || R.u() < exp(-e / T)) { s.remove(py); if (bi == -2) bi = py; else if (bi > py) bi--; s.insert(x, bi); }
    } else if (P.C) {  // go to, or give up, a whole island or remote area
      int c = R.n(P.C); Sol keep = s; bool any = R() & 1 ? s.drop(c) : s.visit(c);
      if (any && s.L > keep.L && R.u() >= exp(-(s.L - keep.L) / T)) s.take(keep);
    }
    if (s.L < bl - 1e-7) { bl = s.L; best = s.o; }
  }
  if (moves) *moves += k;
  Sol b(P); for (int t : best) { b.o.push_back(t); b.pos[t] = b.o.size() - 1; b.add(t); } b.L = b.total();
  s.take(b);
}
// Try every area once more in both directions, and tidy up the order before judging.
static void sweep(Sol& s, double secs, Rng& R) {
  const Prob& P = s.P; auto t0 = chrono::steady_clock::now(); if (P.sel.empty()) return; V id(P.C); iota(id.begin(), id.end(), 0);
  for (int i = P.C - 1; i > 0; i--) swap(id[i], id[R.n(i + 1)]);
  double each = max(.002, min(.06, secs / max(1, 2 * P.C)));
  for (int c : id) for (int way = 0; way < 2; way++) {
    if (chrono::duration<double>(chrono::steady_clock::now() - t0).count() > secs) return;
    Sol n = s; if (!(way ? n.drop(c) : n.visit(c))) continue; anneal(n, each, 2, .15, R); if (n.L < s.L - 1e-6) s.take(n);
  }
}
// Held-Karp 1-tree bound for the path through o (dummy node closes the tour). Travel only.
static double bound(const Prob& P, const V& o, double ub, double secs) {
  int n = o.size(); if (n < 3) return ub; vector<double> pi(n + 1, 0), key(n + 1); V par(n + 1), deg(n + 1); double best = 0, lam = 1.5; int stall = 0; auto t0 = chrono::steady_clock::now();
  auto c = [&](int i, int j) { return (i == n ? (P.st[o[j]] < P.en[o[j]] ? P.st[o[j]] : P.en[o[j]]) : j == n ? min(P.st[o[i]], P.en[o[i]]) : P.d(o[i], o[j])) + pi[i] + pi[j]; };
  while (lam > 1e-4 && chrono::duration<double>(chrono::steady_clock::now() - t0).count() < secs) {
    fill(deg.begin(), deg.end(), 0); vector<char> done(n + 1, 0); for (int i = 0; i < n; i++) key[i] = 1e18, par[i] = -1; key[0] = 0; double w = 0;
    for (int it = 0; it < n; it++) { int u = -1; for (int i = 0; i < n; i++) if (!done[i] && (u < 0 || key[i] < key[u])) u = i; done[u] = 1; w += key[u]; if (par[u] >= 0) deg[u]++, deg[par[u]]++; for (int i = 0; i < n; i++) if (!done[i]) { double x = c(u, i); if (x < key[i]) key[i] = x, par[i] = u; } }
    int a = -1, b = -1; for (int i = 0; i < n; i++) { if (a < 0 || c(n, i) < c(n, a)) b = a, a = i; else if (b < 0 || c(n, i) < c(n, b)) b = i; } w += c(n, a) + c(n, b); deg[n] = 2; deg[a]++; deg[b]++;
    for (double x : pi) w -= 2 * x; if (w > best + 1e-6) best = w, stall = 0; else if (++stall > 12) lam *= .7, stall = 0;
    double g = 0; for (int i = 0; i <= n; i++) g += (deg[i] - 2) * (deg[i] - 2); if (g == 0) break; double st = lam * max(ub - w, ub * 1e-4) / g; for (int i = 0; i <= n; i++) pi[i] += st * (deg[i] - 2);
  }
  return min(best, ub);
}
int main(int c, char** v) {
  if (c < 2) return 2; Prob P; double secs, bsecs, T0; int seeds, threads, m0; uint64_t seed;
  if (!(cin >> P.S >> P.n >> P.G >> P.U >> P.C >> secs >> bsecs >> T0 >> seeds >> threads >> seed >> m0)) return 2;
  P.T.resize((size_t)P.S * P.S); FILE* f = fopen(v[1], "rb"); if (!f || fread(P.T.data(), 4, P.T.size(), f) != P.T.size()) return 1; fclose(f);
  int n = P.n; P.site.resize(n); P.grp = P.unit = P.site; P.stop.resize(n); P.st = P.en = P.stop; P.need.resize(P.G); for (int& x : P.need) cin >> x;
  for (int i = 0; i < n; i++) cin >> P.site[i] >> P.stop[i] >> P.grp[i] >> P.unit[i] >> P.st[i] >> P.en[i];
  P.cm.resize(P.C); P.isin.assign(P.C, vector<char>(n, 0)); for (int k = 0; k < P.C; k++) { int m; cin >> m; P.cm[k].resize(m); for (int& t : P.cm[k]) { cin >> t; P.isin[k][t] = 1; } }
  V init(m0); for (int& x : init) cin >> x; if (!cin) return 2;
  P.gm.resize(P.G); P.um.resize(P.U); for (int i = 0; i < n; i++) { P.gm[P.grp[i]].push_back(i); P.um[P.unit[i]].push_back(i); }
  for (int g = 0; g < P.G; g++) { int u = 0; for (int t : P.gm[g]) u += P.um[P.unit[t]][0] == t; P.need[g] = min(P.need[g], u); bool slack = u > P.need[g]; for (int t : P.gm[g]) if (P.need[g] > 0 && (slack || P.um[P.unit[t]].size() > 1)) P.sel.push_back(t); }
  P.near.resize(n); { V id(n); for (int i = 0; i < n; i++) { iota(id.begin(), id.end(), 0); int K = min(n, 17); partial_sort(id.begin(), id.begin() + K, id.end(), [&](int a, int b) { double x = a == i ? -1 : P.d(i, a), y = b == i ? -1 : P.d(i, b); return x < y || (x == y && a < b); }); P.near[i].assign(id.begin() + min(1, K - 1), id.begin() + K); } }
  mutex mu; V best; double bl = 1e18; vector<double> all(seeds); long moves = 0; int nx = 0; vector<thread> th;
  for (int k = 0; k < threads; k++) th.emplace_back([&] { while (1) { int q; { lock_guard<mutex> l(mu); if (nx >= seeds) return; q = nx++; }
    Rng R{(seed + 1) * 0x9E3779B97F4A7C15ull ^ ((uint64_t)(q + 1) << 20)}; for (int i = 0; i < 9; i++) R(); Sol s(P);
    if (m0) { for (int t : init) if (s.at[P.unit[t]] < 0 && s.cnt[P.grp[t]] < P.need[P.grp[t]]) { s.o.push_back(t); s.pos[t] = s.o.size() - 1; s.add(t); } s.L = s.total(); s.repair(); } else s.greedy(R);
    long mv = 0; if (n) { anneal(s, secs * .85, T0, .15, R, &mv); sweep(s, secs * .15, R); } lock_guard<mutex> l(mu); all[q] = s.L; moves += mv; if (s.L < bl) bl = s.L, best = s.o; } });
  for (auto& t : th) t.join(); double stops = 0; for (int t : best) stops += P.stop[t];
  double lb = bsecs > 0 ? bound(P, best, bl - stops, bsecs) : -1; sort(all.begin(), all.end());
  printf("%.3f %.3f %.3f %ld %d", bl, stops, lb, moves, seeds); for (double x : all) printf(" %.3f", x); printf(" %zu", best.size()); for (int t : best) printf(" %d", t); puts("");
}
