#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""迎風坡因子（影子驗證）：真的有用時看得出來、沒用時不會說有用；不偷看答案；資料不足時安靜跳過。"""
import os, tempfile
os.environ.setdefault('CWA_API_KEY', 'dummy')
from datetime import datetime, timedelta
import numpy as np
import orog as G

fails = []
def ok(c, m):
    print(('  OK  ' if c else '  !!  ') + m)
    if not c: fails.append(m)

g = np.random.default_rng(1); K = 200
pos = g.uniform(0, 200, (K, 2)); N = (np.hypot(*(pos[:, None] - pos[None]).transpose(2, 0, 1)) <= 50).astype(float); main = np.ones(K, bool)
aspect = g.uniform(0, 2 * np.pi, K)
D = [(datetime(2024, 1, 1) + timedelta(days=i)).strftime('%Y-%m-%d') for i in range(1000)]
th, sp = g.uniform(0, 2 * np.pi, 1000), g.uniform(3, 15, 1000)
X = np.stack([sp * np.cos(th), sp * np.sin(th), sp * np.cos(th), sp * np.sin(th), g.uniform(30, 70, 1000), g.uniform(30, 95, 1000)], 1)
amt = g.gamma(.7, 18, 1000)
def world(k):                                      # 迎風坡雨多、背風坡雨少：k＝0 時完全沒有這個關係
    return amt[:, None] * np.exp(k * np.cos(th[:, None] - aspect) * (sp[:, None] / 10)) * g.lognormal(0, .3, (1000, K))
def run(k):
    O = world(k); O[g.random(O.shape) < .05] = np.nan
    A = G.Analog(D[:930], X[:930], O[:930], N, main); S = []
    for i in range(940, 1000):
        f = G.near_mean(O[i], N) * g.lognormal(0, .25)            # 模式抓得到大範圍雨量，分不出山坡兩側
        r, n = A.ratio(X[i] + g.normal(0, 1, 6), float(np.nanmean(f)), D[i], D[i - 2]); S.append((D[i], f, r, O[i]))
    return G.judge(S, N, main, 200), r, n
a, r, n = run(.8)
ok(a['alpha'] >= .45 and a['mae'][1] > .05 and a['ets30'][0] > 0 and n >= 5, f"有迎風坡效應：採用 {a['alpha']}，誤差減少 {a['mae'][0]:.0%}（下限 {a['mae'][1]:.0%}）")
b, r, _ = run(0)
ok(b['mae'][0] < .03 and abs(np.log(r)).mean() < .15, f"沒有效應：誤差減少 {b['mae'][0]:+.1%}，比例接近 1")
O = world(.8); A = G.Analog(D, X, O, N, main)
p, _ = A.ratio(X[500], amt[500], D[500], D[500]); O2 = O.copy(); O2[497:] = 999; q, _ = G.Analog(D, X, O2, N, main).ratio(X[500], amt[500], D[500], D[500])
ok(np.allclose(p, q), '發報日之後、以及那天前後 3 天的實測都沒有用到')
ok(np.allclose(G.merge(np.array([4., 9.]), np.array([1., 1.]), np.eye(2), 0), [4, 9]) and np.allclose(G.merge(np.array([4., 9.]), np.array([2., 1.]), np.eye(2), 1), [16, 9]), 'α＝0 就是原本的 FORMOSA')

print('── 讀檔 ──')
import hist_fc as H, obs_official as OB
tmp = tempfile.mkdtemp(); os.makedirs(os.path.join(tmp, 'a')); os.makedirs(os.path.join(tmp, 'w'))
x = np.zeros((2, 31, 10, 8), 'f2'); x[..., 0] = 7; x[0, 2, :, 6] = np.nan; x[1, 2, :, 6] = 55
np.savez(os.path.join(tmp, 'a', '202407.npz'), m=np.array(['ecmwf', 'gfs']), v=np.array(H.WX_COLS), pts=np.array(H.WX_PTS), x=x)
P = G.past_winds(tmp)
ok(len(P) == 31 and P['2024-07-01'][0] == 7 and P['2024-07-03'][4] == 55, '逐日風場；ECMWF 缺的欄位由 GFS 補')
OB.DIR = os.path.join(tmp, 'codis'); os.makedirs(OB.DIR); OB._TOWN.clear()
np.savez(os.path.join(OB.DIR, '2024.npz'), sid=np.array(['A', 'B', 'C']), day=np.array(['2024-07-01', '2024-07-02']), mm=np.array([[100, 250, 65535], [65535, 65535, 30]], '<u2'))
OB.towns = lambda d=None: {'A': '甲縣甲鄉', 'B': '甲縣甲鄉', 'C': '乙縣乙鄉'}
M = G.obs_matrix(['2024-07-01', '2024-07-02', '2024-07-03'], ['甲縣甲鄉', '乙縣乙鄉'])
ok(M[0, 0] == 25 and np.isnan(M[0, 1]) and np.isnan(M[1, 0]) and M[1, 1] == 3 and np.isnan(M[2]).all(), '鄉鎮取測站最大；缺測不當成 0')
G.HIST = os.path.join(tmp, '沒有'); G.OUT = os.path.join(tmp, 'o.json'); ok(G.main() == 0 and not os.path.exists(G.OUT), '資料還不夠：跳過，不產生結果')
print('\n' + ('全過' if not fails else f'FAIL {len(fails)}：{fails}'))
raise SystemExit(bool(fails))
