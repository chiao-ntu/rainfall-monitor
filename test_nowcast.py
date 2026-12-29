#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""短時降雨（nowcast.py）、向日葵讀取（himawari.py）、即時分支（live.py）：全部用合成資料，不連外"""
import bz2
import io
import json
import os
import struct
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone

import numpy as np

import himawari as H
import live
import nowcast as N

HERE = os.path.dirname(os.path.abspath(__file__))
n = f = 0


def ok(c, m):
    global n, f
    n += 1
    f += not c
    print(('  OK  ' if c else '  ✗  ') + m)


rng = np.random.default_rng(1)
ny, nx = N.NY, N.NX
g = N.blur(rng.normal(size=(ny, nx * 3)), 6)
g = (g - g.mean()) / g.std()
yy, xx = np.mgrid[:ny, :nx]
band = lambda k, v=6: np.where(g[:, 420 - v * k:420 - v * k + nx] > 1.1, (g[:, 420 - v * k:420 - v * k + nx] - 1) * 22, 0)
# 1. 移動與外延
R = [band(k) for k in range(24)]
V, q = N.motion([N.db(r) - N.NO for r in R[2:6]])
ok(abs(V[1].mean() - 6) < .6 and abs(V[0].mean()) < .6, f'移動估計 {V[1].mean():.1f}、{V[0].mean():.1f} 格（真值 6、0）')
P = N.path(V, 6)[-1]
e, o = N.sample(R[5], *P, 0.), R[11]
c = np.corrcoef(e[:, 60:].ravel(), o[:, 60:].ravel())[0, 1]
ok(c > .93 > np.corrcoef(R[5].ravel(), o.ravel())[0, 1] + .3, f'1 小時後外延與實際的相關 {c:.2f}，維持原樣 {np.corrcoef(R[5].ravel(), o.ravel())[0, 1]:.2f}')
S, _ = N.sprog(R[3:6], V, 18)
ok(len(S) == 18 and all(np.isfinite(s).all() and s.min() >= 0 for s in S) and .6 < S[5].mean() / R[5].mean() < 1.4, 'S-PROG：18 步、沒有負值，雨量不會憑空變多或消失')
ok(np.abs(np.diff(S[17], axis=1)).mean() < np.abs(np.diff(S[2], axis=1)).mean(), '時間愈久圖愈平滑')
m = N.blur(rng.normal(size=(ny * 8, nx)), 5).reshape(8, ny, nx)
m /= m.std()
hill = np.exp(-((xx - 330) / 16) ** 2) * (np.abs(yy - 280) < 120)
Q = [np.where(xx < 260, band(k), 0) + hill * np.clip(25 + 6 * m[k], 0, None) for k in range(8)]
V2, _ = N.motion([N.db(r) - N.NO for r in Q[2:6]])
W = N.stay(Q[2:6], V2)
ok(W[280, 330] > .6 and W[280, 120] < .2, f'山坡上停著的雨留在原地（{W[280, 330]:.2f}），移動的雨帶跟著走（{W[280, 120]:.2f}）')
ok(N.motion([np.zeros((ny, nx))] * 3)[1] == 0, '沒有回波時不出錯')
# 2. 網格格式
js = lambda v, x0, y0, t: json.dumps({'cwaopendata': {'dataset': {'datasetInfo': {'parameterSet': {'StartPointLongitude': str(x0), 'StartPointLatitude': str(y0), 'GridResolution': '0.0125', 'DateTime': t, 'GridDimensionX': str(v.shape[1]), 'GridDimensionY': str(v.shape[0])}}, 'contents': {'content': ','.join(f'{x:.7E}' for x in v.ravel())}}}}).encode()
big = np.full((881, 921), -99., np.float32)
big[160 + 100, 240 + 50] = 40
t, z = N.crop(N.parse(json.loads(js(big, 115.0, 18.0, '2026-08-01T10:00:00+08:00'))))
_, q = N.crop(N.parse(json.loads(js(big[160:721, 240:681], 118.0, 20.0, '2026-08-01T10:00:00+08:00'))))
ok(z.shape == (ny, nx) == (881, 921) and z[260, 290] == 40 and np.isnan(z[0, 0]) and t.hour == 10 and q.shape == z.shape and q[260, 290] == 40 and np.isnan(q[:160]).all() and np.isnan(q[:, :240]).all(), '雷達用整張範圍，官方雨量放進同一張網格，位置不偏移')
for bad in ((115.004, 18.0), (117.0, 25.0)):
    try:
        N.crop(N.parse(json.loads(js(big, *bad, '2026-08-01T10:00:00+08:00'))))
        ok(False, '網格不同要擋下來')
    except ValueError:
        ok(True, f'網格起點 {bad}：擋下來')
ok(abs(float(N.rain(np.array(40.))) - (10 ** 4 / 32.5) ** (1 / 1.65)) < .01 and N.rain(np.array(np.nan)) == 0 and N.rain(np.array(80.)) == N.rain(np.array(53.)), 'Z = 32.5 R^1.65，回波上限 53 dBZ')
B = N.adjust([np.full((ny, nx), 10.)] * 6, np.full((ny, nx), 5.))
c_ = N.inner(B)[100:-100, 100:-100]
ok(abs(c_.mean() - 5.5 / 10.5) < .01 and abs(B[:60, :60] - 1).max() < .01 and (N.adjust([np.full((ny, nx), 1.)] * 6, np.full((ny, nx), 90.)) <= 3).all(), '用官方雨量修正回波換算的偏差，修正幅度有上下限；沒有官方雨量的外圍不修正')
F_ = N.FEATHER
ok(F_[0, 0] == 0 and F_[N.QJ + 200, N.QI + 200] == 1 and np.abs(np.diff(F_, axis=1)).max() < .06, '官方預報和外延在範圍邊緣漸變銜接，沒有接縫')
# 3. 圖：對齊麥卡托
from PIL import Image                                                # noqa: E402
a = np.zeros((ny, nx))
j = round((23.5 - N.BOX[1]) / N.RES)
a[j - 1:j + 2] = 50
im = np.asarray(Image.open(io.BytesIO(N.png(N.frame(a), N.COL))).convert('RGBA'))
row = np.flatnonzero(im[:, 5, 3]).mean() + .5
my = lambda v: np.arcsinh(np.tan(np.radians(v)))
want = (my(N.BOX[3]) - my(23.5 + N.RES / 2)) / (my(N.BOX[3]) - my(N.BOX[1])) * ny
ok(im.shape == (ny, nx, 4) and abs(row - want) < 1.2 and im[0, 0, 3] == 0, f'圖貼在地圖上的緯度誤差小於 1 格（{row - want:+.2f}），沒有雨的地方透明')
# 4. 鄉鎮
T = N.towns(os.path.join(HERE, 'town_polys.json'))
j, i, k = T['南投縣信義鄉']
ok(len(T) == 368 and k.sum() * (N.RES * 111) * (N.RES * 102) / 1422 - 1 < .1 and all(v[2].any() for v in T.values()), f'368 個鄉鎮市區都有格點，信義鄉約 {k.sum() * 1.37 * 1.28:.0f} 平方公里（實際 1,422）')
# 5. 校驗
V = {}
o = np.zeros((20, 20))
o[:5] = 10
N.score(V, '2026-08 1', o, o * 0, o)
N.score(V, '2026-08 1', np.roll(o, 2, 0), o, o)
ok(V['2026-08']['1'][6] == 2 and V['2026-08']['1'][:3] == [100 + 60, 40, 40] and N.summary(V) == {}, '命中、漏報、誤報累加；次數不到 10 次先不公布')
# 6. 向日葵
head = lambda first, cnt: (lambda b1, b2, b3, b4, b5, b6, b7, rest: b1 + b2 + b3 + b4 + b5 + b6 + b7 + rest)(
    bytes([1]) + struct.pack('<HHB', 282, 11, 0) + b'\0' * 40 + struct.pack('<d', 61619.0) + b'\0' * (282 - 54),
    bytes([2]) + struct.pack('<HHHHB', 50, 16, 5500, 550, 0) + b'\0' * 40,
    bytes([3]) + struct.pack('<HdIIffddd', 127, 140.7, 20466275, 20466275, 2750.5, 2750.5, 42164., 6378.137, 6356.7523) + b'\0' * (127 - 51),
    bytes([4]) + struct.pack('<H', 139) + b'\0' * 136,
    bytes([5]) + struct.pack('<HHdHHHdd', 147, 13, 10.4073, 12, 65535, 65534, -.0037525, 15.1977) + struct.pack('<3d', -.1183, 1.00101, -1.808e-6) + b'\0' * 24 + struct.pack('<3d', 299792458., 6.62606957e-34, 1.3806488e-23) + b'\0' * 40,
    bytes([6]) + struct.pack('<H', 259) + b'\0' * 256,
    bytes([7]) + struct.pack('<HBBH', 47, 10, 3, first) + b'\0' * 40,
    b''.join(bytes([k]) + struct.pack('<H', s) + b'\0' * (s - 3) for k, s in ((8, 81), (9, 45), (10, 47), (11, 259)))) + cnt.astype('<u2').tobytes()
cn = np.full((550, 5500), 1000)
hd = H.header(head(1101, cn))
c, l = H.index(hd, np.array([121.0]), np.array([23.5]))
cn2 = cn.copy()
cn2[int(round(l[0] - 1101)) - 3:int(round(l[0] - 1101)) + 4, int(round(c[0] - 1)) - 3:int(round(c[0] - 1)) + 4] = 3500
D = H.load([head(1651, cn), head(1101, cn2)])
tt, v = D[0], H.project(D)
x_, y_ = H.lonlat(hd, c, l)
ok(abs(x_[0] - 121) < 1e-6 and abs(y_[0] - 23.5) < 1e-6, '經緯度與衛星影像位置可以來回換算')
try:
    H.project(D, H.WIDE, H.WRES)
    ok(False, '範圍超出抓到的段落要擋下來')
except ValueError:
    ok(True, '範圍超出抓到的段落：擋下來')
p_ = H.project(D, (118., 30., 125., 40.), .1, True)
ok(np.isnan(p_[0]).all() and np.isfinite(p_[-1]).all(), '颱風加密觀測只有一部分有資料時，其餘留白')
j, i = np.unravel_index(np.nanargmin(v), v.shape)
j, i = (np.argwhere(v < np.nanmin(v) + 1).mean(0))
ok(tt.year == 2027 and abs(H.BOX[0] + (i + .5) * H.RES - 121) < .03 and abs(H.BOX[3] - (j + .5) * H.RES - 23.5) < .03, f'冷雲的位置對得上（{H.BOX[0] + (i + .5) * H.RES:.2f}, {H.BOX[3] - (j + .5) * H.RES:.2f}）')
ok(200 < np.nanmin(v) < 235 and 300 < np.nanmax(v) < 315, f'計數值換成溫度合理（{np.nanmin(v):.0f}–{np.nanmax(v):.0f} K）')
# 7. 快速發展的雲：原地長高的要抓到，單純移動的不能算
b = np.full((H.NY, H.NX), 292.)
Y, X = np.mgrid[:H.NY, :H.NX]
blob = lambda x, y, r: np.exp(-(((X - x) ** 2 + (Y - y) ** 2) / r ** 2))
px, py = lambda lon: (lon - H.BOX[0]) / H.RES, lambda lat: (H.BOX[3] - lat) / H.RES
old = b - 70 * blob(px(119.0), py(22.0), 30) - 22 * blob(px(121.5), py(24.0), 9)
new = b - 70 * blob(px(119.0) + 9, py(22.0) + 4, 30) - 50 * blob(px(121.5), py(24.0), 9)
G = N.growing((old, new))
ok(len(G) == 1 and abs(G[0][0] - 121.5) < .1 and abs(G[0][1] - 24.0) < .1 and G[0][2] > 8, f'只抓到往上長的那一朵 {G}')
# 8. 即時分支：整個換掉、不留歷史，別人的檔案保留；第二次同一張回波不重算
with tempfile.TemporaryDirectory() as d:
    run = lambda *a, cwd: subprocess.run(a, cwd=cwd, check=True, capture_output=True)
    run('git', 'init', '-q', '--bare', 'o', cwd=d)
    run('git', 'clone', '-q', 'o', 'w', cwd=d)
    w = os.path.join(d, 'w')
    open(os.path.join(w, 'a'), 'w').write('x')
    run('git', 'add', '-A', cwd=w)
    run('git', '-c', 'user.name=a', '-c', 'user.email=a@a', 'commit', '-qm', 'i', cwd=w)
    run('git', 'push', '-q', 'origin', 'HEAD:main', cwd=w)
    cwd = os.getcwd()
    os.chdir(w)
    try:
        ok(live.head() == '' and live.read('', 'x') is None, '還沒有 live 分支時不出錯')
        live.publish({'now/a.txt': b'1', 'other/b.bin': bytes(range(256))})
        live.publish({'now/c.txt': b'2'}, keep=lambda p: not p.startswith('now/'))
        s = live.head()
        k = subprocess.run(['git', 'rev-list', '--count', s], capture_output=True).stdout.strip()
        ok(live.names(s) == ['now/c.txt', 'other/b.bin'] and live.read(s, 'other/b.bin') == bytes(range(256)) and k == b'1', '不要的檔案刪掉、別的資料夾保留、歷史只有一筆')
        ok(open('a').read() == 'x' and not subprocess.run(['git', 'status', '--porcelain'], capture_output=True).stdout, '工作目錄和主分支不受影響')
        t0 = datetime(2026, 8, 1, 9, 0, tzinfo=N.TPE)
        cur = [0]
        os.symlink(os.path.join(HERE, 'town_polys.json'), 'town_polys.json')

        def get(u):
            t = (t0 + timedelta(minutes=10 * cur[0])).isoformat()
            if 'O-A0059' in u:
                r = R[cur[0]]
                v = np.where(r >= .1, 10 * np.log10(32.5 * np.maximum(r, .1) ** 1.65), -9)
                return js(v, 115.0, 18.0, t)
            if 'O-B0045' in u:
                return js(N.inner(np.mean(R[max(0, cur[0] - 5):cur[0] + 1], 0)), 118.0, 20.0, t)
            raise RuntimeError('HTTP 404')
        old_http, old_v = N.http, N.vapor_step
        N.http = lambda key: get
        N.vapor_step = lambda *a: None
        dn = sys.stdout
        sys.stdout = io.StringIO()
        real = N.forecast
        N.forecast = lambda *a: real(*a) if cur[0] in (6, 12) else None      # 只有整點那兩次要驗外延，其他輪次省略，測試快一點
        for cur[0] in range(0, 13):
            N.main()
        s1 = live.head()
        N.main()
        log, sys.stdout = sys.stdout.getvalue(), dn
        M = json.loads(live.read(s1, 'now/meta.json'))['radar']
        V = json.loads(live.read(s1, 'now/verify.json'))
        ok(len(M['past']) == 13 and M['fc'] == 18 and M['t'].startswith('2026-08-01T11:00') and not M['cwa'] and len(M['towns']) > 50, f"保留 {len(M['past'])} 張回波、外延 18 步、{len(M['towns'])} 個鄉鎮市區")
        ok(all(len(x) == 3 and all(a[0] <= a[1] for a in x) for x in M['towns'].values()), '每個鄉鎮市區三個小時，平均不會大於可能最大')
        ok(live.head() == s1 and '沒有新的圖' in log, '同一張回波不重算、不重推')
        ok(V['2026-08']['1'][6] >= 1 and V['2026-08']['1'][0] > V['2026-08']['1'][3], f"整點自動校驗：外延命中 {V['2026-08']['1'][0]} 格、維持原樣 {V['2026-08']['1'][3]} 格")
        L = live.names(s1, 'now/')
        ok(len([x for x in L if x.startswith('now/r')]) == 13 and len([x for x in L if x.startswith('now/z')]) == N.PAST and len([x for x in L if x.startswith('now/f')]) == 18, '畫面留得到過去 3 小時，計算用的原始回波只留 1 小時')
        ok(len({len(x[4:]) for x in L if x.startswith('now/f')}) == 1 and Image.open(io.BytesIO(live.read(s1, 'now/f00.png'))).size == (921, 881), '外延每 10 分鐘一張，範圍和雷達相同')
        #  假裝線上是先前範圍較小的版本
        m_ = json.loads(live.read(s1, 'now/meta.json'))
        m_['radar']['box'] = [118.0, 20.0, 123.5, 27.0]
        live.publish({'now/meta.json': json.dumps(m_).encode()}, keep=lambda p: True)
        sys.stdout = io.StringIO()
        N.main()
        sys.stdout = dn
        q_ = json.loads(live.read(live.head(), 'now/meta.json'))['radar']
        ok(q_['warm'] and len(q_['past']) == 1 and q_['box'] == [115.0, 18.0, 126.5, 29.0], '範圍改過之後，先前範圍的圖不會混進來')
        cur[0] = 20                                                 # 中間斷了 80 分鐘
        sys.stdout = io.StringIO()
        N.main()
        sys.stdout = dn
        M = json.loads(live.read(live.head(), 'now/meta.json'))['radar']
        ok(M['fc'] == 0 and M['warm'], '回波中斷後重新累積，不拿舊的硬接')
        N.http, N.vapor_step, N.forecast = old_http, old_v, real
    finally:
        os.chdir(cwd)
print(f'{n - f}/{n} 通過')
sys.exit(f > 0)
