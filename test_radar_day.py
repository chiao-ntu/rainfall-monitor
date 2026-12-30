#!/usr/bin/env python3
"""雷達決定雨區形狀、測站決定量（radar_day.py）：累積、考核、合併"""
import base64, json, os, sys, tempfile, zlib
from datetime import datetime, timedelta

import numpy as np

import radar_day as R

bad = 0
def ok(c, m):
    global bad
    bad += not c
    print(('✓ ' if c else '✗ ') + m)


rng = np.random.default_rng(3)
GX, GY = np.meshgrid(115 + np.arange(921) * .0125, 18 + np.arange(881) * .0125)
def storm(cells):
    return sum(a * np.exp(-(((GX - x) * 102) ** 2 + ((GY - y) * 111) ** 2) / (2 * s * s)) for x, y, a, s in cells)


C = [(rng.uniform(120.4, 121.8), rng.uniform(22.6, 25), rng.uniform(30, 160), rng.uniform(3, 7)) for _ in range(14)]      # 小於測站間距到兩倍間距的對流
T = storm(C)
bias = .55 + .35 * np.sin((GX - 120) * 2) * np.cos((GY - 23) * 1.5)      # 雷達低估，而且各地不一樣
Z = T * bias * np.exp(rng.normal(0, .15, T.shape))
g = R.crop(Z)
ok(g.shape == (R.NY, R.NX) and abs(R.at(R.crop(GX), np.array([121.3]), np.array([24.])) - 121.3)[0] < .002 and abs(R.at(R.crop(GY), np.array([121.3]), np.array([24.])) - 24.)[0] < .002, '格點位置正確（東西、南北都對得上）')
lo, la = rng.uniform(120.3, 121.9, 900), rng.uniform(22.5, 25.1, 900)
v = np.array([T[round((b - 18) / .0125), round((a - 115) / .0125)] for a, b in zip(lo, la)])
e = R.exam(lo, la, v, g); ok(e and e[1] < e[0] * .75, f'雷達形狀可靠時：遮住的測站平均誤差 {e[0]} → {e[1]} 毫米')
e2 = R.exam(lo, la, v, R.crop(storm([(x + .5, y - .6, a, s) for x, y, a, s in C]))); ok(e2[1] > e2[0], f'雷達位置錯掉時考核會擋下來（{e2[0]} → {e2[1]}）')
ok(R.exam(lo, la, v * 0, g) is None, '沒什麼雨的日子不考')
P = R.km(lo, la); m = R.merge(P, v, R.at(g, lo, la), P, R.at(g, lo, la)); ok(np.abs(m - v).mean() < 1.2 and (m >= 0).all(), f'測站那一點等於實測（平均差 {np.abs(m - v).mean():.2f} 毫米），而且沒有負值')
# ── 一天的累積 ──
S, mt, day = {}, None, datetime(2026, 12, 29)
D = tempfile.mkdtemp(); dj = os.path.join(D, 'data.json')
o = np.full((16, 900), 65535, '<u2'); o[1] = np.rint(v * 2)
json.dump({'stn': {'date': '2026-12-30', 's': [[a, b, 0] for a, b in zip(lo, la)], 'o': base64.b64encode(zlib.compress(o.tobytes())).decode()}}, open(dj, 'w'))
for k in range(1, 26):
    t = day + timedelta(hours=k)
    for mi in ((0, 10, 30) if k != 7 else (10, 20, 40)):              # 07 時整點那一輪沒跑到
        out = {}; mt = R.add(S.get, out, mt, t + timedelta(minutes=mi), Z / 24, dj); S.update(out)
H, a = R.load(S['now/qd20261229.bin']); ok(sum(H) == 24 and np.abs(a - g).max() < 2.5, f'24 小時各收一次、不重複累加（{sum(H)} 小時），合計等於全天')
ok(set(R.files(mt)) == {'now/qd20261229.bin', 'now/qd20261230.bin'} and mt['d']['20261230']['n'] == 1, '過了午夜另開一天')
ok(mt['d']['20261229'].get('cv') and mt['use'] is True, f"過完一天自動考核，比較準才採用：{mt['d']['20261229'].get('cv')}")
mt2 = R.add(S.get, {}, {'d': {'20261229': {'n': 24, 'cv': [2., 3., 800]}, '20261230': {'n': 5}}}, day + timedelta(hours=30, minutes=30), None, dj); ok(mt2['use'] is False, '成績比較差就不採用')
mt3 = R.add(S.get, {}, {'d': {f'202612{k:02d}': {'n': 24, 'cv': None} for k in range(10, 25)}}, day, None, dj); ok(len(mt3['d']) == R.KEEP and mt3['use'] is False, '只留 9 天；沒有成績時不採用')
s = open('nowcast.py', encoding='utf-8').read(); ok('radar_day.add(' in s and "now/qd{k}.bin" in s and "old.get('qday')" in s, '10 分鐘排程有接上，舊檔會留著')
print('全部通過' if not bad else f'{bad} 項失敗'); sys.exit(1 if bad else 0)
