#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""街道路網與建物外框（street_data.py）：用合成的 OSM 檔走完整流程，再把產生的檔案解開逐項核對。"""
import json
import os
import struct
import sys
import tempfile
import zlib
from datetime import datetime

import numpy as np

import flood_rain as FR
import street_data as S

n = bad = 0


def ok(c, m):
    global n, bad
    n += 1
    if not c:
        bad += 1
        print('✗', m)


A = S.attrs
ok(A({'highway': 'residential', 'name': '中山路'})[:3] == (6, 0, '中山路'), '一般道路')
ok(A({'highway': 'motorway', 'ref': '5', 'name': '蔣渭水高速公路'}) == (0, S.ONE | S.NOMOTO | S.NOFOOT, '國道5號 蔣渭水高速公路', False), '國道：單行、機車與行人不能走')
ok(A({'highway': 'primary', 'ref': '9', 'name': '羅斯福路三段'})[2] == '台9線 羅斯福路三段', '省道編號寫在路名前面')
ok(A({'highway': 'trunk', 'ref': '61'})[1] & S.NOMOTO and not A({'highway': 'trunk', 'ref': '9'})[1] & S.NOMOTO, '快速公路機車不能走，一般省道可以')
ok(A({'highway': 'residential', 'oneway': '-1'})[3] is True, '反向單行')
ok(all(A(t) is None for t in ({'highway': 'service', 'service': 'driveway'}, {'highway': 'residential', 'access': 'private'}, {'highway': 'footway', 'footway': 'sidewalk'}, {'highway': 'secondary', 'name': '羅斯福路公車專用道'}, {'highway': 'proposed'})), '車道、私人道路、人行道、公車專用道不收')
ok(A({'highway': 'steps'})[1] & S.NOCAR and A({'highway': 'steps'})[1] & S.NOMOTO and not A({'highway': 'steps'})[1] & S.NOFOOT, '階梯只能走路')
r = S.thin([(121.5, 25.0), (121.5005, 25.0), (121.501, 25.0), (121.501, 25.001), (121.5, 25.001), (121.5, 25.0)])
ok(r[0] == r[-1] and len(r) == 5, f'外框簡化：直線上的點拿掉、角落留著（{len(r)}）')


def make(path):
    import osmium
    from osmium.osm.mutable import Node, Way
    if os.path.exists(path):
        os.remove(path)
    w = osmium.SimpleWriter(path)
    P, i = {}, 0

    def nd(x, y):
        nonlocal i
        k = (round(x, 6), round(y, 6))
        if k not in P:
            i += 1
            P[k] = i
        return P[k]
    ways = []
    X, Y = [121.500 + .002 * k for k in range(9)], [25.000 + .002 * k for k in range(7)]
    for a, y in enumerate(Y):                                      # 東西向；第 3 條是橋，第 5 條是單行
        ways.append(([nd(x, y) for x in X], {'highway': 'residential', 'name': f'東西{a}路', **({'bridge': 'yes'} if a == 3 else {}), **({'oneway': 'yes'} if a == 5 else {})}))
    for a, x in enumerate(X):
        ways.append(([nd(x, y) for y in Y], {'highway': 'secondary' if a == 4 else 'residential', 'name': f'南北{a}街'}))
    ways.append(([nd(121.500, 25.000), nd(121.499, 25.000), nd(121.498, 24.999)], {'highway': 'service', 'service': 'driveway'}))
    q = [(121.5042, 25.0042), (121.5056, 25.0042), (121.5056, 25.0054), (121.5042, 25.0054)]
    ways.append(([nd(*c) for c in q + q[:1]], {'amenity': 'school', 'name': '測試國民小學'}))
    q = [(121.5082, 25.0002), (121.5086, 25.0002), (121.5086, 25.0006), (121.5082, 25.0006)]
    ways.append(([nd(*c) for c in q + q[:1]], {'building': 'yes', 'name': '測試大樓'}))
    pt, ex = nd(121.5061, 25.0081), nd(121.5063, 25.0083)
    for (x, y), k in sorted(P.items(), key=lambda v: v[1]):
        w.add_node(Node(id=k, location=(x, y), tags={'amenity': 'fire_station', 'name': '測試消防分隊'} if k == pt else {'railway': 'subway_entrance', 'ref': 'M8'} if k == ex else {}, version=1))
    for j, (ns, t) in enumerate(ways):
        w.add_way(Way(id=j + 1, nodes=ns, tags=t, version=1))
    w.close()


def unpack(path):
    b = open(path, 'rb').read()
    m = struct.unpack('<I', b[:4])[0]
    h, d = json.loads(b[4:4 + m]), b[4 + m:]
    return h, {k: zlib.decompress(d[a:a + l]) for k, (a, l) in h['t'].items()}


class Flat:                                                       # 假的淹水圖：東經 121.51 以東、北緯 25.007 以北，下到第 c 級雨量會淹 0.3 公尺
    def __init__(self, c):
        self.c = c

    def many(self, P):
        return np.where(((P[:, 0] > 121.51) & (P[:, 1] > 25.007))[:, None], self.c, FR.NO).astype(np.uint8).repeat(5, 1)


with tempfile.TemporaryDirectory() as tmp:
    p = os.path.join(tmp, 't.osm.pbf')
    make(p)
    R = S.parse(p)
    ok(len(R[0]) == 16, f'道路 16 條、車道不收（{len(R[0])}）')
    ok({(m[0], m[1]) for m in R[3]} == {('sch', '測試國民小學'), ('bld', '測試大樓'), ('fire', '測試消防分隊')}, f'有名稱的院區、建物、消防隊（{[(m[0], m[1]) for m in R[3]]}）')
    ok(R[4] == [[121.5063, 25.0083, 'M8']], f'車站出入口的位置與編號（{R[4]}）')
    S.OUT, out0 = os.path.join(tmp, 'net'), S.OUT
    S.OUT = os.path.relpath(os.path.join(tmp, 'net'), S.B.HERE)
    Z = [('宜縣DF999', (121.5005, 25.0005, 121.5035, 25.0035), [[(121.5005, 25.0005), (121.5035, 25.0005), (121.5035, 25.0035), (121.5005, 25.0035), (121.5005, 25.0005)]])]
    E = S.build(R, 1, datetime(2026, 12, 31), Z, {24: Flat(9), 12: Flat(6), 6: Flat(FR.NO)})
    h, T = unpack(os.path.join(tmp, 'net', 'road.bin'))
    ok(h['full'] == 1 and h['z'] == 13 and h['v'] == 2 and h['at'] == '2026-12-31', '檔頭寫明是不是完整路網、日期、圖磚層級')
    tot = {}
    for k, b in T.items():
        ne, nd, ln = struct.unpack('<III', b[:12])
        o = 12
        L, nm = np.frombuffer(b, '<u2', ne, o) / 2, np.frombuffer(b, '<u2', ne, o + 2 * ne)
        o += 4 * ne
        sx, sy = np.frombuffer(b, '<i2', ne, o), np.frombuffer(b, '<i2', ne, o + 2 * ne)
        o += 4 * ne
        dx, dy = np.frombuffer(b, '<i2', nd, o), np.frombuffer(b, '<i2', nd, o + 2 * nd)
        o += 4 * nd
        c, f, _, m, w1, w2, w3 = (np.frombuffer(b, np.uint8, ne, o + ne * q) for q in range(7))
        names = json.loads(b[o + 7 * ne:o + 7 * ne + ln])
        ok(o + 7 * ne + ln == len(b) and int(m.sum()) - ne == nd, f'圖磚 {k} 的長度與點數對得起來')
        x, y = (int(q) for q in k.split('/'))
        ox, oy = S.origin(x, y, 13)
        j = 0
        for i in range(ne):
            q = [(ox + int(sx[i]), oy + int(sy[i]))]
            for _ in range(m[i] - 1):
                q.append((q[-1][0] + int(dx[j]), q[-1][1] + int(dy[j])))
                j += 1
            tot[(q[0], q[-1])] = (names[nm[i] - 1], int(c[i]), int(f[i]), int(w1[i]), (int(w2[i]), int(w3[i])), float(L[i]))
    ends = {p for k in tot for p in k}
    ok((12150000, 2500000) in ends and (12151600, 2501200) in ends, '路口座標還原正確')
    by = lambda nm: [v for v in tot.values() if v[0] == nm]
    ok(all(v[2] & S.BRI and v[3] == FR.NO for v in by('東西3路')), '橋面不算淹水')
    ok(all(v[2] & S.ONE for v in by('東西5路')), '單行')
    ok(any(v[3] == 9 and v[4] == (6, FR.NO) for v in by('東西6路')) and any(v[3] == FR.NO for v in by('東西6路')), '同一條路依會不會淹切開；三種延時各存開始淹 0.3 公尺的雨量')
    ok(any(v[2] & S.SLOPE for v in by('南北1街')) and any(not v[2] & S.SLOPE for v in by('南北1街')) and not any(v[2] & S.SLOPE for v in by('南北5街')), '進出影響範圍的地方切開，只標範圍內的那一段')
    ok(abs(sum(v[5] for v in by('東西0路')) - 1615) < 15, f'路長正確（{sum(v[5] for v in by("東西0路")):.0f} 公尺）')
    ok(all(abs(a[0] - b[0]) + abs(a[1] - b[1]) <= 210 for (a, b), v in tot.items()), '每個路口都切開')
    h2, T2 = unpack(os.path.join(tmp, 'net', 'main.bin'))
    ok(h2['z'] == 10 and sum(struct.unpack('<I', b[:4])[0] for b in T2.values()) < 20, '主要道路檔只有鄉道以上')
    h3, T3 = unpack(os.path.join(tmp, 'net', 'mark.bin'))
    M = [m for b in T3.values() for m in json.loads(b)]
    sch = next(m for m in M if m[1] == '測試國民小學')
    x, y, q = sch[2], sch[3], []
    for a in range(0, len(sch[4]), 2):
        x, y = x + sch[4][a], y + sch[4][a + 1]
        q.append((x, y))
    ok(set(q) == {(12150420, 2500420), (12150560, 2500420), (12150560, 2500540), (12150420, 2500540)}, f'外框還原正確（{q}）')
    S.OUT = out0
ok(os.path.exists('net/road.bin') and os.path.exists('net/main.bin'), '第一版路網（鄉道以上）已在儲存庫')
src = open('probe_api_latency.py', encoding='utf-8').read()
ok("'street_data.py'" in src and "'net'" in src, '排程會執行，產出的 net/ 會提交')
print(f'{n - bad}/{n} 通過')
sys.exit(1 if bad else 0)
