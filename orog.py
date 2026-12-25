#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""迎風坡因子：依風向、風速、水氣找出過去相似的日子，看雨落在哪些鄉鎮（影子驗證，2026-12-25）。

依據
  臺灣的豪雨落區主要由盛行風吹向哪一面山坡、帶多少水氣決定（Wang et al. 2022, NHESS 22, 1795；Chen et al. 2004, JMSJ 82, 1521）。
  全球模式解析度約 9–25 公里，山坡兩側的差別多半被抹平；FORMOSA 現有的地形倍率只有 60 天樣本，也不分風向。
做法
  1. 過去（2024 年起）每一天：臺灣外圍 10 點的 850、925 hPa 風、整層可降水量、700 hPa 濕度（hist_fc.py）＋氣象署逐日實測（codis_obs.py）
  2. 對每一報的每一天：以「那一報預報的風場與水氣、全島雨量大小」找相似的過去日子，加權得到「各鄉鎮雨量 ÷ 周圍 50 公里平均」
  3. 把 FORMOSA 的 50 公里平均依這個分布重新分配，和原本的 FORMOSA 按比例 α 合併
★ 這支只做比較，不改任何預報：每天 06 時後把最近 60 天重算一次，α 用「留一週」交叉驗證決定，結果寫進 archive/verify/orog.json。
  三個時距組都沒有變差、而且至少一組的改善在 90% 信賴區間外，pass 才會是 true；是否採用由人決定。
★ 只用官方實測；找相似日時不用被預報那天前後 3 天，也不用發報日之後的日子。
執行：python3 orog.py
"""
import glob
import json
import os
import sys
from datetime import datetime, timedelta, timezone

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
HIST, OUT = os.path.join(HERE, 'archive', 'hist'), os.path.join(HERE, 'archive', 'verify', 'orog.json')
MIN_HIST = 500                                   # 過去的日子不夠就不做
#  相似度的尺度：風 4 m/s、可降水量 10 mm、700 hPa 濕度 25%、季節 45 天、全島平均雨量（開平方）1
SCALE = np.array([4, 4, 5, 5, 10, 25.])          # u850 v850 u925 v925 pw rh700
COLS = ('u850', 'v850', 'u925', 'v925', 'pw', 'rh700')
SEASON, AMOUNT, ALPHA = 45.0, 1.0, (0, .15, .3, .45, .6, .8)
GROUPS = ((0, 1), (2, 3), (4, 7))
TPE = timezone(timedelta(hours=8))
D0 = datetime(2000, 1, 1)
num = lambda d: (datetime.strptime(d, '%Y-%m-%d') - D0).days


def feat(z, x):
    """npz 的 (…日, 10 點, 8 變數) → (…日, 6)；取 10 點平均。"""
    v = z['v'].tolist()
    y = x[..., [v.index(c) for c in COLS]].astype(float)
    k = np.isfinite(y)
    return np.where(k.any(-2), np.where(k, y, 0).sum(-2) / np.maximum(k.sum(-2), 1), np.nan)


def past_winds(d=None):
    """{日: 6 個因子}（各報最前面幾小時接成的實際天氣）。優先用 ECMWF，缺的欄位由 GFS 補。"""
    out = {}
    for p in sorted(glob.glob(os.path.join(d or HIST, 'a', '*.npz'))):
        with np.load(p, allow_pickle=False) as z:
            F, ym = feat(z, z['x']), os.path.basename(p)[:6]
            x = F[0]
            for f in F[1:]:
                x = np.where(np.isfinite(x), x, f)
            for i in range(x.shape[0]):
                out[f'{ym[:4]}-{ym[4:]}-{i + 1:02d}'] = x[i]
    return {k: v for k, v in out.items() if np.isfinite(v).all()}


def fc_winds(issue, d=None):
    p = os.path.join(d or HIST, 'w', issue.replace('-', '') + '.npz')
    if not os.path.exists(p):
        return None
    with np.load(p, allow_pickle=False) as z:
        F = feat(z, z['x'])
    x = F[0]
    for f in F[1:]:
        x = np.where(np.isfinite(x), x, f)
    return x                                     # (15 日, 6)


def obs_matrix(days, keys):
    """官方逐站日雨量 → 日 × 鄉鎮最大值（只用氣象署測站，全期間同一套站網，比例才不會跳動）。"""
    import obs_official as O
    F, T, ix = O._files(), O.towns(), {k: i for i, k in enumerate(keys)}
    M = np.full((len(days), len(keys)), np.nan)
    for r, d in enumerate(days):
        if d in F:
            sid, mm = F[d]
            j = np.array([ix.get(T.get(s), -1) for s in sid])
            k = (j >= 0) & (mm != O.MISS)
            v = np.full(len(keys), -1.0)
            np.maximum.at(v, j[k], mm[k] / 10.0)
            M[r] = np.where(v >= 0, v, np.nan)
    return M


def near_mean(x, N):
    """每個鄉鎮周圍 50 公里的平均（缺測的不算）。x：(…, 鄉鎮)"""
    k = np.isfinite(x)
    return (np.where(k, x, 0) @ N.T) / np.maximum(k.astype(float) @ N.T, 1e-9)


class Analog:
    def __init__(self, days, X, O, N, main):
        self.d, self.X = np.array([num(x) for x in days]), np.asarray(X, float)
        self.yd = np.array([datetime.strptime(x, '%Y-%m-%d').timetuple().tm_yday for x in days])
        self.rt = np.sqrt(np.maximum(O, 0))
        self.nb = np.sqrt(np.maximum(near_mean(O, N), 0))
        self.amt = np.sqrt(np.nanmean(np.where(main, O, np.nan), 1))
        self.ok = np.isfinite(self.X).all(1) & np.isfinite(self.amt)

    def ratio(self, x, amt, day, before):
        """那一天各鄉鎮 √雨量 ÷ √周圍平均；相似日太少時往 1 收縮。回傳 (比例, 有效日數)。"""
        t = num(day)
        dy = np.abs(self.yd - datetime.strptime(day, '%Y-%m-%d').timetuple().tm_yday)
        q = (((self.X - x) / SCALE) ** 2).sum(1) + (np.minimum(dy, 365 - dy) / SEASON) ** 2 + ((self.amt - np.sqrt(max(amt, 0))) / AMOUNT) ** 2
        w = np.where(self.ok & (np.abs(self.d - t) > 3) & (self.d < num(before)), np.exp(-.5 * np.nan_to_num(q, nan=99)), 0)
        k = np.isfinite(self.rt) & np.isfinite(self.nb)
        a, b = (w[:, None] * np.where(k, self.rt, 0)).sum(0), (w[:, None] * np.where(k, self.nb, 0)).sum(0)
        return (a + 1) / (b + 1), float(w.sum() ** 2 / max((w ** 2).sum(), 1e-12))


def merge(f, r, N, a):
    """f：FORMOSA 日雨量；r：相似日的分布比例；a：採用多少。"""
    g = r * np.sqrt(np.maximum(near_mean(f, N), 0))
    return ((1 - a) * np.sqrt(np.maximum(f, 0)) + a * g) ** 2


def ets(f, o, t):
    A, B = f >= t, o >= t
    h, e = (A & B).sum(), A.sum() * B.sum() / A.size
    return (h - e) / max(A.sum() + B.sum() - h - e, 1e-9)


def judge(S, N, main, nboot=400, seed=0):
    """S：[(實測日, f, r, o)] → α（留一週交叉驗證）與改善幅度的 90% 區間（整天重抽）。"""
    days = sorted({s[0] for s in S})
    wk = {d: num(d) // 7 for d in days}
    E = {}                                       # 日 → 各 α 的 [Σ|√誤差|, 鄉鎮數]
    P = {}
    for d, f, r, o in S:
        k = main & np.isfinite(f) & np.isfinite(o)
        m = [merge(f, r, N, a)[k] for a in ALPHA]
        E.setdefault(d, []).append([np.abs(np.sqrt(x) - np.sqrt(o[k])).sum() for x in m] + [k.sum()])
        P.setdefault(d, []).append((m, o[k]))
    E = {d: np.sum(x, 0) for d, x in E.items()}
    pick = {}
    for w in set(wk.values()):
        s = np.sum([E[d] for d in days if wk[d] != w] or [np.zeros(len(ALPHA) + 1)], 0)
        pick[w] = int(np.argmin(s[:-1]))
    base = np.array([[E[d][0], E[d][pick[wk[d]]], E[d][-1]] for d in days])
    Q = [([x for m, _ in P[d] for x in [m[0]]], [m[pick[wk[d]]] for m, _ in P[d]], [o for _, o in P[d]]) for d in days]

    def score(ix):
        s = base[ix].sum(0)
        out = [1 - s[1] / max(s[0], 1e-9)]
        a, b, o = (np.concatenate([x for i in ix for x in Q[i][j]]) for j in range(3))
        return out + [ets(b, o, t) - ets(a, o, t) for t in (30, 50)]
    g = np.random.default_rng(seed)
    B = np.array([score(g.integers(0, len(days), len(days))) for _ in range(nboot)])
    v = score(np.arange(len(days)))
    s = np.sum(list(E.values()), 0)
    return {'n': len(S), 'days': len(days), 'alpha': ALPHA[int(np.argmin(s[:-1]))],
            **{k: [round(float(x), 4) for x in (v[i], *np.quantile(B[:, i], (.05, .95)))] for i, k in enumerate(('mae', 'ets30', 'ets50'))}}


def main():
    import formosa_lead as FL
    with open(os.path.join(HERE, 'terrain_zones_official.json'), encoding='utf-8') as f:
        Z = json.load(f)
    W = past_winds()
    st, snap = FL.Store(FL.VERIFY_DIR), FL.Snapshots(FL.MAP_DIR, Z.get('zones', Z))
    if not snap.dates or len(W) < MIN_HIST:
        print(f'迎風坡因子：風場資料 {len(W)} 天，累積到 {MIN_HIST} 天才開始比較'); return 0
    snap.get(snap.dates[-1])
    days = sorted(W)
    O = obs_matrix(days, snap.keys)
    have = int((np.isfinite(O).sum(1) >= 150).sum())
    if have < MIN_HIST:
        print(f'迎風坡因子：官方實測與風場都有的只有 {have} 天，累積到 {MIN_HIST} 天才開始比較'); return 0
    N = FL.near_main(snap.nb, snap.main).astype(float)
    A, obs, S, today = Analog(days, [W[d] for d in days], O, N, snap.main), {}, {g: [] for g in GROUPS}, datetime.now(TPE).strftime('%Y-%m-%d')
    for i in [d for d in snap.dates if d >= FL.shift(today, -68)]:
        x, s = fc_winds(i), snap.get(i)
        F = None if x is None or s is None else s['formosa'] if s['formosa'] is not None else FL.replay(st, snap, i, obs)
        if F is None:
            continue
        for a, b in GROUPS:
            for L in range(a, b + 1):
                v = FL.shift(i, L)
                o = snap.obs(v) if v < today else None
                if o is not None and np.isfinite(x[L]).all():
                    f = np.where(snap.main, F[:, L], np.nan)
                    r, n = A.ratio(x[L], float(np.nanmean(f)), v, i)
                    S[a, b].append((v, f, r if n >= 5 else np.ones_like(r), o))
    res = {f'{a}-{b}': judge(x, N, snap.main) for (a, b), x in S.items() if len({s[0] for s in x}) >= 20}
    good = len(res) == len(GROUPS) and all(r['mae'][0] >= 0 and r['ets30'][0] >= -.005 for r in res.values()) and any(r['mae'][1] > 0 and r['ets30'][0] > 0 for r in res.values())
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump({'asof': today, 'hist': have, 'groups': res, 'pass': bool(good)}, f, ensure_ascii=False, separators=(',', ':'))
    for k, r in res.items():
        print(f"迎風坡因子 第 {k} 天：採用比例 {r['alpha']}，誤差減少 {r['mae'][0]:+.1%}（90% 區間 {r['mae'][1]:+.1%} 至 {r['mae'][2]:+.1%}），≥30 mm ETS {r['ets30'][0]:+.3f}")
    print(f"迎風坡因子：過去 {have} 天，{'通過，可以考慮採用' if good else '尚未證明比較好，維持不採用'}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
