#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""聯外道路分析（由 infra_data.py 呼叫）→ road_risk.json，並在 facilities.json 的易成孤島地區、部落補上聯外結果。

問題：一個聚落要離開（到最近的醫院），路上一定得經過幾處土石流或大規模崩塌的影響範圍？
做法：道路網為無向圖，成本＝路長＋每穿過一處影響範圍加 1,000 公里。以所有醫院為起點做一次最短路徑，
      得到「經過處數最少、其次最短」的路線。
  out＝0  有路可以完全避開影響範圍
  out≥1  不管怎麼走都至少要經過這麼多處；這幾處同時中斷時，聚落就會對外隔絕（via 列出編號）
隧道不計入；橋梁仍計入（土石流會沖毀或淤埋橋面）。道路來源為 OpenStreetMap；
沒有新的全路網時，用現有的 roads_major／roads_detail（到集散道路）。
"""
import math

import base_data as B

PEN = 1e6                          # 每穿過一處影響範圍的加罰（公尺）；遠大於臺灣任何路徑長
SNAP = 2.5                         # 聚落離最近道路超過這個距離（公里）就不判定
NM = {'motorway': '國道', 'trunk': '省道', 'primary': '省道', 'secondary': '縣道', 'tertiary': '鄉道'}


def local_ways():
    W = []
    for f in ('roads_major.geojson', 'roads_detail.geojson'):
        for x in B.rd(f)['features']:
            p, g = x['properties'], x['geometry']
            for c in ([g['coordinates']] if g['type'] == 'LineString' else g['coordinates']):
                W.append(([tuple(q[:2]) for q in c], {'c': p.get('c'), 'name': p.get('name') or '', 'ref': str(p.get('ref') or ''), 't': 1 if p.get('t') else 0, 'b': 1 if p.get('b') else 0}))
    return W


class Net:
    def __init__(self, ways):
        import numpy as np
        self.np, self.W = np, ways
        n = [len(c) for c, _ in ways]
        P = np.array([q for c, _ in ways for q in c], float)
        key = np.round(P[:, 0] * 1e6).astype(np.int64) * 1000000000 + np.round(P[:, 1] * 1e6).astype(np.int64)
        _, first, vid = np.unique(key, return_index=True, return_inverse=True)
        self.xy = P[first]
        way = np.repeat(np.arange(len(n)), n)
        i = np.flatnonzero(way[:-1] == way[1:])
        self.u, self.v, self.w = vid[i], vid[i + 1], way[i]
        k = self.u != self.v
        self.u, self.v, self.w = self.u[k], self.v[k], self.w[k]
        a, b = self.xy[self.u], self.xy[self.v]
        self.kx = 111320 * np.cos(np.radians((a[:, 1] + b[:, 1]) / 2))
        self.len = np.hypot((a[:, 0] - b[:, 0]) * self.kx, (a[:, 1] - b[:, 1]) * 110574)

    def inside(self, x, y, R):
        np = self.np
        r = np.zeros(len(x), bool)
        for q in R:
            q = np.asarray(q, float)
            for (x1, y1), (x2, y2) in zip(q[:-1], q[1:]):
                if y1 != y2:
                    r ^= ((y1 > y) != (y2 > y)) & (x < (x2 - x1) * (y - y1) / (y2 - y1) + x1)
        return r

    def hits(self, Z):
        """每條路段穿過哪些影響範圍 → {範圍編號: 路段序號陣列}，以及每條路段的加罰。"""
        np = self.np
        a, b = self.xy[self.u], self.xy[self.v]
        lo, hi = np.minimum(a, b), np.maximum(a, b)
        o = np.argsort(lo[:, 0])
        sx, wmax = lo[o, 0], float((hi[:, 0] - lo[:, 0]).max())
        tun = np.array([p['t'] for _, p in self.W], bool)[self.w]
        pen, H = np.zeros(len(self.u)), {}
        for k, bb, R in Z:
            j = o[np.searchsorted(sx, bb[0] - wmax):np.searchsorted(sx, bb[2], 'right')]
            j = j[(hi[j, 0] >= bb[0]) & (hi[j, 1] >= bb[1]) & (lo[j, 1] <= bb[3]) & ~tun[j]]
            if not len(j):
                continue
            ia, ib = self.inside(a[j, 0], a[j, 1], R), self.inside(b[j, 0], b[j, 1], R)
            x = np.zeros(len(j), bool)
            for q in R:
                q = np.asarray(q, float)
                for c, d in zip(q[:-1], q[1:]):
                    s = lambda p, r, t: (r[..., 0] - p[..., 0]) * (t[..., 1] - p[..., 1]) - (r[..., 1] - p[..., 1]) * (t[..., 0] - p[..., 0])
                    A, D = a[j], b[j]
                    x |= (s(A, D, c) * s(A, D, d) < 0) & (s(np.broadcast_to(c, A.shape), np.broadcast_to(d, A.shape), A) * s(np.broadcast_to(c, A.shape), np.broadcast_to(d, A.shape), D) < 0)
            m = ia | ib | x
            if m.any():
                H[k] = j[m]
                pen[j[m]] += np.where(ia[m] & ib[m], 0, np.where(ia[m] ^ ib[m], .5, 1.))
        return H, pen

    def solve(self, targets, pen):
        """所有節點到最近一個目標：成本、前一個節點、目標節點"""
        np = self.np
        from scipy.sparse import coo_matrix
        from scipy.sparse.csgraph import dijkstra
        n = len(self.xy)
        c = self.len + 1e-3 + pen * PEN
        o = np.lexsort((c, self.v, self.u))
        u, v = np.minimum(self.u, self.v), np.maximum(self.u, self.v)
        o = np.lexsort((c, v, u))
        keep = np.r_[True, (u[o][1:] != u[o][:-1]) | (v[o][1:] != v[o][:-1])]            # 同一對節點只留成本最小的一條
        e = o[keep]
        g = coo_matrix((c[e], (u[e], v[e])), shape=(n, n)).tocsr()
        self.eid = {}
        self._e = (u[e], v[e], e)
        return dijkstra(g, directed=False, indices=np.unique(targets), return_predecessors=True, min_only=True)

    def near(self, pts):
        from scipy.spatial import cKDTree
        np = self.np
        f = math.cos(math.radians(23.7))
        if not hasattr(self, 'tree'):
            self.tree = cKDTree(self.xy * [f, 1])
        d, i = self.tree.query(np.asarray(pts, float) * [f, 1])
        return d * 111.0, i

    def path(self, i, pred):
        p = [int(i)]
        while pred[p[-1]] >= 0:
            p.append(int(pred[p[-1]]))
        return p


def label(p):
    r = (p.get('ref') or '').split(';')[0]
    if r and p.get('c') in ('motorway', 'trunk', 'primary'):
        return f'國道{r}號' if p['c'] == 'motorway' else f'台{r}線'
    return p.get('name') or (NM.get(p.get('c'), '') + r if r else '')


def monitored(mon, zones, N=None):
    """公路局監控路段：官方有給線形就用官方的，沒有才由起訖點沿路網連成線；並標出經過哪些影響範圍。"""
    out = []
    for m in mon:
        ln = m.get('line') or [m['a'], m['b']]
        if not m.get('line'):
            N = N or Net(local_ways())
            (d1, d2), (i, j) = N.near([m['a'], m['b']])
            if i != j and d1 < 1 and d2 < 1:
                ln = trace(N, int(i), int(j), B.km(m['a'], m['b'])) or ln
        hz = [k for k, (x0, y0, x1, y1), R in zones.z if any(x0 <= c[0] <= x1 and y0 <= c[1] <= y1 and any(B.inside(c[0], c[1], r) for r in R) for c in ln)]
        out.append({**{k: v for k, v in m.items() if k not in ('a', 'b', 'line')}, 'p': [[round(float(z), 5) for z in c] for c in ln], **({'z': hz} if hz else {})})
    return out


def build(F, zones, ways=None, mon=None, sup=None):
    full = ways is not None
    old = {}
    try:
        old = B.rd('road_risk.json')
    except Exception:
        pass
    if not full and old.get('net') == 'full':                                  # 已有全路網結果時，不用較粗的路網蓋掉
        for x in F.get('iso') or []:
            q = (old.get('iso') or {}).get(x['tw'] + x['n'])
            if q:
                x.update(q)
        if mon is not None:
            old['mon'] = monitored(mon, zones)
            B.wr('road_risk.json', old)
        return old
    N = Net(ways or local_ways())
    np = N.np
    H, pen = N.hits(zones.z)
    out = {'net': 'full' if full else 'main', 'haz': [], 'out': [], 'mon': old.get('mon', []), 'iso': {}}
    # 1. 通過影響範圍的路段（同一條路、同一處範圍合併成一筆）
    for k, E in H.items():
        by = {}
        for e in E:
            by.setdefault((label(N.W[N.w[e]][1]), N.W[N.w[e]][1]['c']), []).append(e)
        for (nme, c), es in by.items():
            if c in ('residential', 'living_street', 'road') or not full and not nme:
                continue
            L = chains([(int(N.u[e]), int(N.v[e])) for e in es])
            out['haz'].append([k, nme, c, round(float(N.len[es].sum()) / 1000, 2), [[[round(float(z), 5) for z in N.xy[i]] for i in l] for l in L]])
    # 2. 易成孤島地區往最近醫院
    hosp = [h['c'] for h in F.get('hosp') or []]
    if hosp:
        d, i = N.near(hosp)
        T = i[d < .5]
        cost, pred, _ = N.solve(T, pen)
        inz = {}
        for k, E in H.items():
            for e in E:
                inz.setdefault((min(int(N.u[e]), int(N.v[e])), max(int(N.u[e]), int(N.v[e]))), set()).add(k)
        tn = {}
        for h, a, b in zip(F['hosp'], d, i):
            if a < .5:
                tn.setdefault(int(b), h['n'])
        #  對外中斷時還走得到的範圍：拿掉通過影響範圍的路段後，和聚落連在一起的道路上有哪些物資與加油站
        comp, near_ = None, {}
        pub = {r[3][:3] for r in (sup or {}).get('stock', ())}
        if sup and full:
            from scipy.sparse import coo_matrix
            from scipy.sparse.csgraph import connected_components
            k_ = pen == 0
            comp = connected_components(coo_matrix((np.ones(int(k_.sum())), (N.u[k_], N.v[k_])), shape=(len(N.xy),) * 2), directed=False)[1]
            for k, v in sup.items():
                if v:
                    d, i = N.near([r[1:3] for r in v])
                    near_[k] = [(int(comp[b]), r) for r, a, b in zip(v, d, i) if a < .5]
        for kind in ('iso', 'tribe'):
            L = F.get(kind) or []
            if not L:
                continue
            d, i = N.near([x['c'] for x in L])
            for x, a, b in zip(L, d, i):
                for q in ('out', 'via', 'km', 'hosp', 'self'):
                    x.pop(q, None)
                if a > SNAP or not np.isfinite(cost[b]):
                    continue
                p = N.path(b, pred)
                via, km = [], 0.0
                for s, t in zip(p[:-1], p[1:]):
                    km += math.hypot((N.xy[s][0] - N.xy[t][0]) * 111.32 * math.cos(math.radians(N.xy[s][1])), (N.xy[s][1] - N.xy[t][1]) * 110.574)
                    for k in sorted(inz.get((min(s, t), max(s, t)), ())):
                        if k not in via:
                            via.append(k)
                q = {'out': len(via), 'via': via, 'km': round(km, 1), 'hosp': tn.get(p[-1], '')}
                if via and comp is not None:
                    q['self'] = {k: sum(int(c) == int(comp[b]) and (k != 'res' or r[4][0] > 0) for c, r in v) for k, v in near_.items() if k != 'stock' or x['tw'][:3] in pub}      # res 只算有發電機的地方；物資存放點只看有公開清單的縣市
                x.update(q)
                if kind == 'iso':
                    out['iso'][x['tw'] + x['n']] = q
                    ln = B.simplify([tuple(N.xy[j]) for j in p], 0.0002)
                    out['out'].append([x['tw'] + x['n'], len(via), [[round(float(z), 5) for z in c] for c in ln]])
    # 3. 公路局監控路段
    if mon is not None:
        out['mon'] = monitored(mon, zones, N)
    B.wr('road_risk.json', out)
    return out


def chains(E):
    """路段 (u, v) 串成折線"""
    adj = {}
    for u, v in E:
        adj.setdefault(u, set()).add(v)
        adj.setdefault(v, set()).add(u)
    out = []
    while adj:
        s = next((k for k, w in adj.items() if len(w) == 1), next(iter(adj)))
        l = [s]
        while adj.get(l[-1]):
            a = l[-1]
            b = adj[a].pop()
            adj[b].discard(a)
            for q in (a, b):
                if q in adj and not adj[q]:
                    del adj[q]
            l.append(b)
        if len(l) > 1:
            out.append(l)
        adj.pop(s, None)
    return out


def trace(N, i, j, km):
    """兩點間沿道路的路線（搜尋範圍限直線距離的 3 倍加 3 公里）；找不到回傳 None"""
    import heapq
    if not hasattr(N, 'adj'):
        N.adj = {}
        for u, v, l in zip(N.u.tolist(), N.v.tolist(), N.len.tolist()):
            N.adj.setdefault(u, []).append((v, l))
            N.adj.setdefault(v, []).append((u, l))
    lim, D, P, Q = (km * 3 + 3) * 1000, {i: 0.0}, {}, [(0.0, i)]
    while Q:
        d, a = heapq.heappop(Q)
        if a == j:
            p = [j]
            while p[-1] != i:
                p.append(P[p[-1]])
            return B.simplify([tuple(N.xy[q]) for q in p[::-1]], 0.0001)
        if d > D[a] or d > lim:
            continue
        for b, l in N.adj[a]:
            if d + l < D.get(b, 1e18):
                D[b], P[b] = d + l, a
                heapq.heappush(Q, (d + l, b))
    return None
