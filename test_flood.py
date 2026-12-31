#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""淹水潛勢圖資：圖磚完整、面積與原始圖資一致、情境愈大淹得愈多、預報對應情境、設施標註"""
import json
import os
import sys
from datetime import datetime

import numpy as np

import base_data as B
import flood_pack as F

n = f = 0


def ok(c, m):
    global n, f
    n += 1
    f += not c
    print(('  OK  ' if c else '  錯  ') + m)


# 1. 掃描線：外框 10×10 挖掉中間 4×4、重疊取較深
g = np.zeros((20, 20), np.uint8)
F.burn(g, np.zeros(2), [[(2, 2), (12, 2), (12, 12), (2, 12), (2, 2)], [(5, 5), (9, 5), (9, 9), (5, 9), (5, 5)]], 2, np)
F.burn(g, np.zeros(2), [[(2, 2), (4, 2), (4, 4), (2, 4), (2, 2)]], 1, np)
ok((g > 0).sum() == 100 - 16 and g[6, 6] == 0 and g[2, 2] == 2, '多邊形轉網格：挖洞、重疊')
# 2. 併圖：一格淹水併到上一層要留下來，但濃淡變淡
g = np.zeros((F.TS, F.TS), np.uint8)
g[10, 10] = 4
from PIL import Image
import io
T = F.tiles(g, (0, 0), np)
a = [np.array(Image.open(io.BytesIO(T[f'{z}/0/0'])).convert('RGBA')) for z in (F.Z, F.Z - 1, F.Z - 2)]
ok(tuple(a[0][10, 10]) == (*bytes.fromhex(F.PAL[3]), F.ALPHA[0]) and tuple(a[1][5, 5]) == (*bytes.fromhex(F.PAL[3]), F.ALPHA[2]) and (a[2][..., 3] > 0).sum() == 1, '縮小後小範圍淹水不消失、不變大')
# 3. 十種情境的檔案
G = B.rd('flood/town.json')
N = [f'{h}h{m}' for h in F.SC for m in F.SC[h]]
ok(G['sc'] == N and len(G['t']) > 330 and all(len(v[1]) == 10 for v in G['t'].values()), f"{len(G['t'])} 個鄉鎮市區 × 10 種情境")
S = [sum(v[1][i][0] for v in G['t'].values()) for i in range(10)]
ok(all(S[N.index(f'{h}h{a}')] < S[N.index(f'{h}h{b}')] for h in F.SC for a, b in zip(F.SC[h], F.SC[h][1:])), f'雨愈大淹水面積愈大 {[round(x) for x in S]}')
ok(all(v[1][i][0] >= v[1][i][1] >= v[1][i][2] and v[1][i][0] <= v[0] * 1.02 for v in G['t'].values() for i in range(10)), '面積不超過鄉鎮市區本身')
c = 0
for s in N:
    h, b = F.unpack(os.path.join('flood', s + '.bin'))
    d, e = F.unpack(os.path.join('flood', s + 'd.bin'))
    c += (max(p + q for p, q in h['t'].values()) == len(b) and max(p + q for p, q in d['t'].values()) == len(e) and {int(k.split('/')[0]) for k in h['t']} == set(range(F.ZMIN, F.Z)) and all(k.startswith('14/') for k in d['t'])
          and all('/'.join(map(str, (13, int(k.split('/')[1]) // 2, int(k.split('/')[2]) // 2))) in h['t'] for k in d['t']))
ok(c == 10, '每個檔案的索引與內容相符，第 14 層都有對應的上一層')
D = F.Depth(os.path.join('flood', '24h200d.bin'))
n_, s_ = F.TS * 2 ** F.Z, 0
for k in D.h['t']:
    _, x, y = map(int, k.split('/'))
    la = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y * F.TS + np.arange(F.TS) + .5) / n_))))
    s_ += ((D.tile(x, y) > 0).sum(1) * (2 * np.pi * 6371.0088 / n_ * np.cos(np.radians(la))) ** 2).sum()
ok(abs(s_ / S[N.index('24h200')] - 1) < .005, f"圖磚面積 {s_:.1f} 與原始圖資 {S[N.index('24h200')]:.1f} 平方公里相差不到 0.5%")


# 4. 預報對應情境
def tw(seg, hi=None):
    q = [0.0] * 28
    for i, v in seg.items():
        q[i] = v
    h = [0.0] * 28
    for i, v in (hi or seg).items():
        h[i] = v
    return {'base_time': '2026-09-01T06:00', 'townships': [{'county': '臺南市', 'township': '安南區', 'qpf_blend': q, 'qpf_hi': h}]}


t = datetime(2026, 9, 1, 13)
nm = lambda r: [N[i] if i >= 0 else '' for i in r.get('臺南市安南區', [-1, -1])]
ok(F.now(tw({5: 40}), G, t) == {}, '雨不夠大時不列')
ok(nm(F.now(tw({5: 90, 6: 90, 7: 90, 8: 90}), G, t)) == ['24h350', '24h350'], '連續 24 小時 360 毫米')
ok(nm(F.now(tw({5: 260}), G, t))[0] == '6h250', f"6 小時 260 毫米 {nm(F.now(tw({5: 260}), G, t))}")
ok(nm(F.now(tw({5: 60}, {5: 90, 6: 90, 7: 90, 8: 90}), G, t)) == ['', '24h350'], '預報雨量沒到、強降雨有到')
ok(F.now(tw({0: 160}), G, t) == {} and nm(F.now(tw({0: 60, 1: 100, 2: 60}), G, t))[0] != '', '已經過完的時段不算，跨到現在的要算')
ok(F.now(tw({14: 400}), G, t) == {}, '超過 3 天的不算')
# 5. 設施標註
S5, F5 = B.rd('shelters.geojson'), B.rd('facilities.json')
q = [x['properties']['fl'] for x in S5['features'] if x['properties'].get('fl')]
ok(S5.get('flv') == F5.get('flv') == G['ver'] + F.TAGV and len(q) > 800 and all(len(x) == 4 and set(x) <= set('012345') and x != '0000' for x in q), f'收容所 {len(q)} 處有標註')
qa = q + [x['fl'] for v in F5.values() if isinstance(v, list) for x in v if isinstance(x, dict) and x.get('fl')]
ok(all(list(x) == sorted(x) for x in qa), f'{len(qa)} 處：雨愈大深度不會變淺')
A = B.rd('ask/flood.json')
ok(sum(len(v.get('s', {}).get('shelter', ())) for v in A['t'].values()) == sum(bool(x['properties'].get('w')) for x in S5['features']) and not __import__('re').search(r'09\d\d-?\d{3}', json.dumps(A)), '對話用的清單與地圖一致')
print(f'{n - f}/{n} 通過')
sys.exit(f > 0)
