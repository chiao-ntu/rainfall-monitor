#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""任意雨量的淹水深度（flood_rain.py）：等於官方情境時要和官方圖一致；雨量愈大淹得愈深、同樣雨量時間愈短愈嚴重；設施、統計和圖資同一份"""
import json
import os
import re

import numpy as np

import base_data as B
import flood_pack as FP
import flood_rain as FR

n = f = 0


def ok(c, m):
    global n, f
    n += 1
    f += not c
    print(('  OK  ' if c else '  ✗  ') + m)


rng = np.random.default_rng(7)
T = {h: FR.Thr(h) for h in FR.HS}
# 1. 檔案
ok(all(os.path.getsize(f'flood/r{h}.bin') < 25e6 for h in FR.HS), '單一檔案不超過 GitHub 網頁上傳的 25 MB：' + '、'.join(f'{h} 小時 {os.path.getsize(f"flood/r{h}.bin") / 1e6:.1f} MB' for h in FR.HS))
ok(all(T[h].H['mm'] == FR.MM[h] and T[h].H['off'] == FP.SC[h][-1] for h in FR.HS) and FR.MM[24][-1] == 2000, '雨量級距一致，24 小時到 2,000 毫米')
js = open('rain-core.js', encoding='utf-8').read()
ok(all(re.search(rf'{h}:\[\.\.\.rg\(100, (\d+), 50\), \.\.\.rg\(700, (\d+), 100\)\]', js).groups() == (str(max(m for m in FR.MM[h] if m <= 650 and m % 100 == 50 or m == 600)), str(FR.MM[h][-1])) for h in FR.HS), '網頁與後端的雨量級距相同')
# 2. 等於官方情境時，和水利署原圖比
bad = []
for h in FP.SC:
    for mm in FP.SC[h]:
        D = FP.Depth(f'flood/{h}h{mm}d.bin')
        K = [tuple(map(int, k.split('/')))[1:] for k in D.h['t']]
        P = []
        for i in rng.choice(len(K), 60, replace=False):
            x, y = K[i]
            a = np.maximum.reduce([FP.Depth(f'flood/{h}h{m}d.bin').tile(x, y) if False else D.tile(x, y)])
            t = T[h].tile(x >> 1, y >> 1)
            q = T[h].cls(t[(y & 1) * 128:(y & 1) * 128 + 128, (x & 1) * 128:(x & 1) * 128 + 128], mm)
            o = np.sort(a.reshape(128, 2, 128, 2).transpose(0, 2, 1, 3).reshape(128, 128, 4), 2)[..., 2]      # 四格裡一半以上淹到的級別
            P.append((q, o))
        q, o = (np.stack(v) for v in zip(*P))
        r = ((q > 0) & (o > 0)).sum() / max(1, (o > 0).sum())
        e = (np.abs(q.astype(int) - o)[(o > 0) & (q > 0)] == 0).mean()
        if r < .985 or e < .9:
            bad.append((h, mm, round(float(r), 3), round(float(e), 3)))
ok(not bad, f'十種官方情境：官方會淹的地方都淹，深度級別相同的在九成以上 {bad}')
# 3. 單調
W = B.rd('flood/town_r.json')
A = {h: np.sum([np.array(v[str(h)]) for v in W['t'].values()], 0) for h in FR.HS}
ok(all((np.diff(A[h], axis=1) >= -1e-6).all() and (np.diff(A[h], axis=0) <= 1e-6).all() for h in FR.HS), '雨量愈大面積愈大、愈深的面積愈小')
at = lambda h, m: A[h][0][FR.MM[h].index(m)]
ok(all(at(6, m) >= at(12, m) * .999 and at(12, m) >= at(24, m) * .999 for m in (200, 350, 500, 800, 1000)), '同樣的雨量，6 小時下完淹的面積不小於 12 小時、12 小時不小於 24 小時')
X = [T[24].tile(*map(int, k.split('/')[1:])) for k in list(T[24].H['t'])[::40] if k.startswith('13/')]
ok(all((np.diff(x.astype(int), axis=2) >= 0).all() for x in X), '同一格：愈深需要的雨量愈多')
# 4. 面積和官方統計
O = B.rd('flood/town.json')
d = [abs(at(h, m) - sum(v[1][O['sc'].index(f'{h}h{m}')][0] for v in O['t'].values())) / sum(v[1][O['sc'].index(f'{h}h{m}')][0] for v in O['t'].values()) for h in FP.SC for m in FP.SC[h]]
ok(max(d) < .06, f'全臺淹水面積和水利署原圖相差最多 {max(d):.1%}')
g = [A[24][0][FR.MM[24].index(m)] for m in (650, 1000, 1500, 2000)]
ok(g[0] < g[1] < g[2] < g[3] < 6500 and g[3] / g[0] < 3.2, f'650 毫米以上的推估合理成長：{[round(float(v)) for v in g]} 平方公里')
# 5. 設施
S, F = B.rd('shelters.geojson'), B.rd('facilities.json')
w = [p['properties'].get('w') for p in S['features']]
ok(S['flv'] == F['flv'] == O['ver'] + FP.TAGV and all(v is None or re.fullmatch(r'[1-9A-Za-z-]{15}', v) for v in w) and sum(bool(v) for v in w) > 1500, f'收容所有門檻的 {sum(bool(v) for v in w)} 處')
D = T[24]
ok(all((p['properties'].get('fl') or None) == FP.four(D, np.array([FR.NO if c == '-' else FR.CH.index(c) for c in p['properties']['w'][:5]])) for p in S['features'] if p['properties'].get('w')), '四碼 fl 由門檻換算，兩種寫法不會互相矛盾')
c = np.array([[3, 6, 9, 12, FR.NO], [FR.NO] * 5])
ok(D.cls(c, 200).tolist() == [1, 0] and D.cls(c, 499).tolist() == [2, 0] and D.cls(c, 650).tolist() == [4, 0] and abs(D.depth(c, 275)[0] - .4) < .01 and D.depth(c, 199)[0] == 0, '代碼換級別與水深')
print(f'{n - f}/{n} 通過')
raise SystemExit(f > 0)
