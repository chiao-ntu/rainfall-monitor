#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""水氣通量（vapor.py）：用合成的模式檔檢查讀取、單位、積分與剖面資料"""
import json
import struct
import sys
import zlib
from datetime import datetime, timezone

import numpy as np

import cwa_wrf as W
import vapor as V

n = f = 0


def ok(c, m):
    global n, f
    n += 1
    f += not c
    print(('  OK  ' if c else '  ✗  ') + m)


NX, NY = 400, 420                                                   # 藍伯特投影 3 公里，和 test_cwa_wrf.py 相同
s4 = lambda v: struct.pack('>I', abs(int(v)) | (0x80000000 if v < 0 else 0))


def msg(cat, num, h, val, hpa=None, bits=24, ref=(2026, 12, 24, 12)):
    v = np.asarray(val, float).ravel()
    R, E = float(np.float32(v.min())), 0
    top = v.max() - R
    if top > 1e-6:
        E = int(np.ceil(np.log2(top / (2 ** bits - 1))))
        x = np.clip(np.rint((v - R) / 2.0 ** E), 0, 2 ** bits - 1).astype(np.uint64)
        d = np.stack([(x >> np.uint64(8 * (bits // 8 - 1 - a))) & np.uint64(255) for a in range(bits // 8)], 1).astype('u1').tobytes()
    else:
        bits, d = 0, b''
    sec = lambda n_, b: struct.pack('>IB', len(b) + 5, n_) + b
    s1 = sec(1, struct.pack('>HHBBBHBBBBBBB', 135, 0, 2, 1, 1, *ref, 0, 0, 0, 1))
    g = b'\x00' + struct.pack('>I', NX * NY) + b'\0\0' + struct.pack('>H', 30) + b'\x06' + b'\xff' * 15 + struct.pack('>II', NX, NY) \
        + s4(19e6) + s4(116e6) + b'\x00' + s4(10e6) + s4(120e6) + struct.pack('>II', 3000000, 3000000) + b'\x00\x40' + s4(10e6) + s4(40e6) + s4(-90e6) + s4(0)
    p = struct.pack('>HHBBBBBHBB', 0, 0, cat, num, 2, 0, 0, 0, 0, 1) + s4(h) + (b'\x64\x00' + struct.pack('>I', int(hpa * 100)) if hpa else b'\x01\0\0\0\0\0') + b'\xff\0\0\0\0\0'
    s = s1 + sec(3, g) + sec(4, p) + sec(5, struct.pack('>IHf', NX * NY, 0, R) + struct.pack('>H', abs(E) | (0x8000 if E < 0 else 0)) + b'\0\0' + bytes([bits, 0])) + sec(6, b'\xff') + sec(7, d) + b'7777'
    return b'GRIB\0\0\0\x02' + struct.pack('>Q', len(s) + 16) + s


yy, xx = np.mgrid[:NY, :NX]
TT = {1000: 298, 925: 294, 850: 290, 700: 281, 500: 266, 400: 256, 300: 241}
RH = {1000: 90, 925: 90, 850: 88, 700: 70, 500: 40, 400: 30, 300: 20}


def file(h, ref=(2026, 12, 24, 12), bad=False):
    b = b''
    if h % 24 in (12, 18):                                          # 白天多了輻射欄位，後面欄位的位置整個往後移
        b += msg(4, 192, h, xx * 1., ref=ref)
    for p in (1000, 925, 850, 700, 500, 400, 300, 250, 200, 100):
        b += b''.join(msg(c, k, h, x, p, ref=ref) for c, k, x in ((3, 5, xx * 0 + 100.), (0, 0, TT.get(p, 220) + xx * .001 + (500 if bad and p == 850 else 0)), (2, 2, 15 + yy * .01), (2, 3, 5 + 0. * yy), (2, 9, .2 * np.sin(xx / 20)), (1, 1, RH.get(p, 10) + xx * 0.)))
    return b + msg(1, 8, h, xx * .1, ref=ref)


def server(F):
    c = [0]

    def get(u, a, b):
        r = F[u][a:b + 1]
        c[0] += len(r)
        return r
    return get, c


F = {W.URL.format(h): file(h) for h in V.HOURS}
get, c = server(F)
#  合成地形：中間一座南北向的山
lon = V.BOX[0] + np.arange(V.NX) * V.DX
H = np.where(np.abs(lon - 121)[None] < .5, 2800 * np.cos((lon - 121) / .5 * np.pi / 2)[None] ** 2, 0) * np.ones((V.NY, 1))
read = lambda sha, p: zlib.compress(H.round().astype('<i2').tobytes()) if p == 'now/terrain.bin' else None
out, meta = {}, {}
V.run('x', get, out, meta, None, read)
M = meta['vapor']
ok(len(M['step']) == 7 and M['step'][0][0] == '2026122502' and len([k for k in out if k.startswith('now/x')]) == 7, f"七個時刻，臺灣時間 {M['step'][0][0]} 起")
ok(c[0] < sum(map(len, F.values())) * .75, f'只抓臺灣附近的列：{c[0] / 1e6:.0f} MB／整檔 {sum(map(len, F.values())) / 1e6:.0f} MB')
raw = zlib.decompress(out['now/x2026122502.bin'])
na = 2 * M['arrow'][0] * M['arrow'][1] * 2
ar = np.frombuffer(raw[:na], '<i2').reshape(2, *M['arrow'])
D = np.frombuffer(raw[na:], np.int8).reshape(4, 7, V.NY, V.NX)
q, u, v = D[0].view(np.uint8) * 1e-4, D[1] / 1.5, D[2] / 1.5
ok(D.nbytes == len(raw) - na and abs(q[0, 0, 0] - V.humid(298., 90., 1000.)) < 2e-4 and .017 < q[0, 0, 0] < .0195, f'比濕 {q[0, 0, 0] * 1000:.1f} g/kg（25 度、90%、1000 百帕約 18 g/kg）')
j, i = W.grid_index(W.parse_head(F[W.URL.format(6)])['grid'], np.array([23.5]), np.array([119.5]))[::-1]
ok(abs(u[2, 60, 30] - (15 + float(j[0]) * .01)) < .5 and abs(v[2, 60, 30] - 5) < .5, f'風的位置與數值對得上（{u[2, 60, 30]:.1f} m/s）')
P = np.array(V.LEV, float)
Q = np.array([V.humid(TT[p], RH[p], p) for p in V.LEV])
want = np.sum((Q[:-1] + Q[1:]) / 2 * (P[:-1] - P[1:])) * 100 / V.G * np.hypot(15 + float(j[0]) * .01, 5)
got = float(np.hypot(*ar[:, 15, 7]))
ok(abs(got - want) / want < .02, f'整層水氣通量 {got:.0f}，用公式直接算 {want:.0f} kg/(m·s)')
C = {'t': np.stack([np.full((V.NY, V.NX), TT[p], float) for p in V.LEV]), 'rh': np.stack([np.full((V.NY, V.NX), RH[p], float) for p in V.LEV]), 'u': np.full((7, V.NY, V.NX), 20.), 'v': np.zeros((7, V.NY, V.NX)), 'w': np.zeros((7, V.NY, V.NX))}
iu, iv, up, _ = V.flux(C, H)
west, east = up[:, (lon > 120.5) & (lon < 121)].max(), up[:, (lon > 121.01) & (lon < 121.5)].max()
ok(west > 5 and east == 0 and up[:, lon < 120].max() == 0, f'西風時只有西側山坡有抬升（西側最大 {west:.0f} mm/h、東側 {east:.0f}、平地 0）')
ok(iu[60, 60] < iu[60, 20] * .75, '高山上不把地面下的層算進去')
c0 = c[0]
o2, m2 = {}, {}
V.run('x', get, o2, m2, M, read)
ok(m2['vapor'] is M and not o2 and c[0] - c0 <= 400, '同一報不重算')
for name, G in (('單位不對', {k: file(h, bad=True) for h, k in ((h, W.URL.format(h)) for h in V.HOURS)}), ('更新到一半', {**F, W.URL.format(42): file(42), W.URL.format(6): file(6, (2026, 12, 24, 6))})):
    try:
        V.run('x', server(G)[0], {}, {}, None, read)
        ok(False, name + '要擋下來')
    except W.Unsupported as e:
        ok(True, f'{name}：擋下來（{e}）')
ok(out['now/v2026122502.png'][:4] == b'\x89PNG' and all(len(v) < 6e5 for v in out.values()), f"圖與資料大小：{ {k[4:]: len(v) // 1000 for k, v in list(out.items())[:3]} } KB")
#  大範圍（15 公里模式）：同一套讀法，另外一份檔案；和臺灣附近分兩輪算
def wide(h, ref=(2026, 12, 24, 12)):
    b = b''
    for p in V.LEV:
        b += b''.join(msg(c, k, h, x, p, ref=ref).replace(struct.pack('>II', 3000000, 3000000), struct.pack('>II', 15000000, 15000000)).replace(s4(19e6) + s4(116e6), s4(1e6) + s4(97e6)) for c, k, x in ((0, 0, TT[p] + xx * 0.), (2, 2, 20 + xx * 0.), (2, 3, xx * 0.), (1, 1, RH[p] + xx * 0.)))
    return b + msg(1, 8, h, xx * .1, ref=ref)


G2 = {V.WURL.format(h): wide(h) for h in V.HOURS}
o3, v3 = {}, dict(M)
ok(V.widen(server(G2)[0], o3, v3) is True and len(v3['wide']['step']) == 7 and v3['wide']['arrow'] == [71, 81], '西北太平洋的水氣通量：七個時刻')
A = np.frombuffer(zlib.decompress(o3['now/a2026122502.bin']), '<i2').reshape(2, 71, 81)
w20 = np.sum((Q[:-1] + Q[1:]) / 2 * (P[:-1] - P[1:])) * 100 / V.G * 20
ok(abs(A[0, 35, 40] - w20) / w20 < .02 and abs(A[1]).max() < 2, f'數值和公式直接算的一樣（{A[0, 35, 40]}，{w20:.0f}）')
ok(V.widen(server(G2)[0], {}, v3) is None, '同一報不重算')
#  離地 10 公尺的風：找對高度（不是 80 公尺或等壓面）、數值與位置、同一報不重算、一個範圍壞掉不影響另一個
def hag(cat, num, h, val, z, sc=0):
    return msg(cat, num, h, val, 1000).replace(b'\x64\x00' + struct.pack('>I', 100000), bytes([103, sc]) + struct.pack('>I', z), 1)


def ten(h, big=False):
    b = msg(2, 2, h, yy * 0 + 99., 1000) + hag(2, 2, h, yy * 0 + 77., 80) + hag(0, 0, h, yy * 0 + 290., 2) + hag(2, 2, h, 3 + yy * .02, 10) + hag(2, 3, h, -4 - xx * .01, 100, 1)
    return b.replace(struct.pack('>II', 3000000, 3000000), struct.pack('>II', 15000000, 15000000)).replace(s4(19e6) + s4(116e6), s4(1e6) + s4(97e6)) if big else b


G3 = {**{W.URL.format(h): ten(h) for h in V.W10H}, **{V.WURL.format(h): ten(h, True) for h in V.W10H}}
o4 = {}
m4 = V.wind10(server(G3)[0], o4, None)
ok(len(m4['f']['step']) == 15 and len(m4['w']['step']) == 15 and len(o4) == 30 and m4['f']['step'][0][0] == '2026122420', '10 公尺風：0–84 小時，兩個範圍各 15 張')
B10 = np.frombuffer(zlib.decompress(o4['now/bf2026122502.bin']), np.int8).reshape(2, V.NY, V.NX) / V.W10S
ok(abs(B10[0, 60, 30] - (3 + float(j[0]) * .02)) <= .26 and abs(B10[1, 60, 30] - (-4 - float(i[0]) * .01)) <= .26, f'取到的是 10 公尺那一層，數值對得上（{B10[0, 60, 30]}、{B10[1, 60, 30]}）')
o5 = {}
ok(V.wind10(server(G3)[0], o5, m4) == m4 and not o5, '10 公尺風：同一報不重算')
o6 = {}
m6 = V.wind10(server({k: (b'' if 'M-A0061' in k else v) for k, v in G3.items()})[0], o6, None)
ok(len(o6) == 15 and m6['w'].get('err') and m6['f'].get('step'), '外圍抓不到時，臺灣附近照樣更新')
ok(max(len(v) for v in o4.values()) < 6e4, f"每張 {max(len(v) for v in o4.values()) // 1000} KB 以內")
print(f'{n - f}/{n} 通過')
sys.exit(f > 0)
