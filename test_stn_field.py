#!/usr/bin/env python3
"""雨量的代表值與位置：測站分配（stn_field）、即時段取最大測站（town_total）、ETR2 目前這一段剩餘雨量（etr_peak）、雷達取整個鄉鎮（town_top）"""
import base64, gzip, json, os, shutil, sys, tempfile, zlib
from datetime import datetime, timedelta

import numpy as np

import cwa_field as C
import formosa_lead as FL
import stn_field as SF

H = os.path.dirname(os.path.abspath(__file__)); bad = 0
def ok(c, m):
    global bad
    bad += not c
    print(('✓ ' if c else '✗ ') + m)


# ── 分配比例 ──
ti = np.array([0, 0, 0, 1, 1]); E, W = [10, 40, 100, 2, 6], [20, 8, 3, 60, 30]                      # 兩種天氣型態：雨下在不同的站
X = np.array([E] * 20 + [W] * 20, 'f4'); F = np.array([[100, 20, 0], [6, 60, 0.]])
R = SF.ratios(X, ti, 2, F)
ok(np.allclose(R[:, :3].max(1), 1) and np.allclose(R[:, 3:].max(1), 1), '每個鄉鎮最大的一站固定是 1：圖上最大值＝表上的數字')
ok(R[0, 2] == 1 and R[1, 0] == 1 and R[0, 2] > R[0, 0] and R[1, 0] > R[1, 2], '依這次的雨區型態選歷史日：東側型落在第 3 站、西側型落在第 1 站')
ok(np.isfinite(SF.ratios(np.zeros((0, 5), 'f4'), ti, 2, F)).all() and (SF.ratios(np.zeros((0, 5), 'f4'), ti, 2, F) == 1).all(), '沒有歷史時全部當成最大值，不會變成沒雨')
Y = X.copy(); Y[:, 1] = np.nan; r = SF.ratios(Y, ti, 2, F); ok(np.isfinite(r).all() and 0 < r[0, 1] <= 1, '沒有歷史的測站用同鄉鎮的中位數')
# ── 成品格式、與鄉鎮值一致 ──
D = json.load(open(os.path.join(H, 'data.json'), encoding='utf-8')); hist = json.load(open(os.path.join(H, 'obs_history.json'), encoding='utf-8')); now = datetime.fromisoformat(D['generated_at'][:16])
msg = SF.build(D, hist, now, os.path.join(H, 'archive', 'ncdr')); S = D['stn']; n = len(S['s']); O = np.frombuffer(zlib.decompress(base64.b64decode(S['o'])), '<u2').reshape(16, n); Rr = np.frombuffer(zlib.decompress(base64.b64decode(S['r'])), 'u1').reshape(16, n)
ok(n > 1000 and len(json.dumps(S)) < 200000, f'{msg}；{len(json.dumps(S)) // 1024} KB')
T = D['townships']; t = np.array([s[2] for s in S['s']]); diff = tot = 0
for d in range(0, 8):
    for i, x in enumerate(T):
        v = O[d][(t == i) & (O[d] < 65535)]; w = (x.get('daily_rain') or [])[d:d + 1]
        if len(v) and w and w[0] is not None and x.get('obs_src') not in ('neighbor', 'qpesums'):
            tot += 1; diff += abs(v.max() / 2 - w[0]) > .6
ok(tot > 2000 and diff <= tot * .01, f'近 8 天鄉鎮日雨量＝鄉鎮內最大測站（{tot} 筆，不同 {diff}）')
ok(all(Rr[2][t == i].max() == 200 for i in set(t)), '每個有測站的鄉鎮，預報比例的最大值都是 1')
E2 = {'townships': T, 'all_stations': {}}; SF.build(E2, hist, now); ok('stn' not in E2, '測站清單不完整就不輸出，網頁改用鄉鎮中心點')
# ── 即時段：先逐站加總再取最大 ──
tw = [{'county': 'A', 'township': 'a', 'stations': [{'name': '甲', 'lat': 24., 'lng': 121.}, {'name': '乙', 'lat': 24.1, 'lng': 121.}]}, {'county': 'A', 'township': 'b', 'stations': [{'name': '丙', 'lat': 23., 'lng': 121.}]}]
hr = {'cwa': {'T1': {'甲': 30., '乙': 0., '丙': 1.}, 'T2': {'甲': 0., '乙': 25., '丙': None}}}
v = FL.town_total(tw, hr, ['T1', 'T2']); ok(v[0] == 30 and np.isnan(v[1]), f'兩站輪流下大雨：取累積最多的那一站 30，不是平均 27.5、也不是逐時最大相加 55；時數不全的不用（{v}）')
q = 'formosa_lead.py'; s = open(os.path.join(H, q), encoding='utf-8').read(); i = s.index('def nowcast('); ok('town_hours' not in s[i:s.index('\ndef ', i + 5)] and 'town_total' in s[i:s.index('\ndef ', i + 5)], '觀測接管不再用鄉鎮平均')
# ── ETR2：目前這一段還沒下的雨 ──
q = np.zeros((1, 64)); q[0, 2] = 120; q[0, 3] = 10; a, b = FL.etr_peak([200.], q, 2, 4)[0], FL.etr_peak([200.], q, 2, 4, np.array([110.]))[0]
ok(a < 200 and b == 310, f'官方現值 200、這一段還有 110 毫米沒下：最高值 {a:.0f} → {b:.0f}')
ok(FL.etr_peak([200.], q, 2, 4, np.array([0.]))[0] == 200, '沒有剩餘雨量就維持官方現值')
# ── 雷達：整個鄉鎮 ──
K = [x['county'] + x['township'] for x in T]; x0, y0, d, nx, ny = 117.99375, 19.99375, .0125, 441, 561; gx, gy = np.meshgrid(x0 + np.arange(nx) * d, y0 + np.arange(ny) * d)
V = 100 * np.exp(-(((gx - 121.62) * 102) ** 2 + ((gy - 24.17) * 111) ** 2) / 50); o = C.town_top(V.ravel().tolist(), x0, y0, d, nx, ny, K); q = T[K.index('花蓮縣秀林鄉')]
ok(len(o) == 368 and o['花蓮縣秀林鄉'] > 40 and V[round((q['lat'] - y0) / d), round((q['lng'] - x0) / d)] < 5, f"對流胞在太魯閣口：秀林鄉讀到 {o['花蓮縣秀林鄉']} 毫米（只看中心點不到 5）")
V[:] = -1; ok(all(v is None for v in C.town_top(V.ravel().tolist(), x0, y0, d, nx, ny, K).values()), '雷達無效值不當成沒下雨')
for f in ('fetch_rainfall.py', 'fetch_qpesums_hourly.py'):
    s = open(os.path.join(H, f), encoding='utf-8').read(); i = s.index('def fetch_radar_qpf_1h'); ok('cwa_field.town_top' in s[i:i + 4500] and "round((lng - gl0)" not in s[i:i + 4500], f'{f} 不再只取鄉鎮中心那一格')
print('全部通過' if not bad else f'{bad} 項失敗'); sys.exit(1 if bad else 0)
