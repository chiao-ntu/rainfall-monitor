#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""任意雨量的淹水深度圖：每一格存「下到多少毫米，水深就到 0.3、0.5、1、2、3 公尺」→ flood/r{小時}.bin

為什麼：水利署第三代淹水潛勢圖只有十種固定情境（6 小時 150、250、350；12 小時 200、300、400；24 小時 200、350、500、650 毫米），
      但賀伯、莫拉克的 24 小時雨量都遠超過 650 毫米。存成門檻之後，任何一個雨量都能直接查出深度，不必一種雨量存一張圖。
兩段的做法不同，網頁上也分開標示：
  1. 官方情境之間（24 小時 650、12 小時 400、6 小時 350 毫米以內）：同一格在相鄰兩個情境的深度之間依雨量內插。
     由既有情境內插出任意重現期的淹水圖，做法見 EGU26-15412、ECSS2025-147（紐西蘭全國淹水資料庫）。正好等於官方情境時，結果和官方圖完全相同。
     級別內的深淺由距離兩側等深線的遠近決定。
  2. 超過官方最大情境：依地形與淹水擴大的規律往上推（grow.py）。模型學的是官方情境之間「雨量再多一級，哪些格子會淹、會多深」
     （地形：內政部 115 年版 20 公尺數值地形，窪地深度、匯流面積、離水路的高差、相對高低；狀況：離現有淹水範圍多遠、比最近的水面高多少、周圍淹了多少）。
     檢驗：不看 24 小時 650 毫米的官方圖，只用較小的情境去推，和官方圖相比，0.3 公尺以上的面積差 4%、1 公尺以上差 1%，推估的範圍 96% 落在官方範圍內或緊鄰。
     情境庫式的淹水代理模型，見 Zahura & Goodall 2022（Journal of Hydrology: Regional Studies 41, 101087）；地形指標見 Nobre et al. 2011（HAND）、Beven & Kirkby 1979（TWI）、Barnes et al. 2014（填平窪地）。
     推估也守住三個物理限制：雨量愈大淹得愈深；同樣的雨量，6 小時下完不會比 12、24 小時下完輕微；
     每多下一毫米，多積在平地上的水不超過落在平地上的雨。
     推估沿用官方圖的前提：降雨均勻、堤防沒有潰決、不含海水倒灌。
檔案：4 位元組長度 + JSON {"h","v","mm":[各代碼的雨量],"off":官方情境的上限,"t":{"z/x/y":[起點, 長度]}} + 一張張無損 WebP（RGB）。
  值＝代碼：第 k 級雨量（mm[k-1]）時達到；255＝到上限都不會。
  每張 256×512，上下兩塊：[0.3 公尺, 0.5, 1]、[2, 3, 這一格有四成面積淹到 0.3 公尺]；0.3 公尺存代碼，其他存和前一級的差＋1（0＝到上限都不會）
  第 13 層是一半以上面積到達的雨量；第 7–12 層取最早到達的，小範圍的淹水縮小時不會消失，淹的面積還不到四成時畫淡一點。
  網頁把代碼當成連續的面來內插，放大之後邊緣是平滑的，不是一格一格。
執行：python3 flood_rain.py 放 R24.npy、R12.npy、R6.npy、z40.npy、f40/ix.npy 的資料夾 [小時…]      （地形有更新才要重做；需要 opencv、pyproj）
"""
import io
import json
import os
import struct
import sys

import flood_pack as FP

DEP = (.3, .5, 1., 2., 3., 5.)
P0 = {6: 80, 12: 85, 24: 90}                       # 開始積水的雨量：由官方各情境的淹水面積往回推到 0
rg = lambda a, b, s: list(range(a, b + 1, s))
MM = {24: rg(100, 650, 50) + rg(700, 2000, 100), 12: rg(100, 600, 50) + rg(700, 1500, 100), 6: rg(100, 600, 50) + rg(700, 1000, 100)}      # 雨量級距：每 50 毫米一級，大雨量每 100 毫米一級
NO = 255
X0, Y1, HW = 146000, 2802000, (9600, 5200)         # 40 公尺地形網格（TWD97）的左上角與大小
TS, Z, ZT, ZB = 256, 14, 13, 11                    # 用第 14 層算，存到第 13 層（一格約 17 公尺；原始模擬網格 10–40 公尺）
SLOPE = .004                                       # 級別內水深隨距離增加的上限（公尺／公尺）


def depth(c, px):
    """級別 → 連續深度：兩條等深線之間依距離內插"""
    import cv2
    import numpy as np
    d = np.zeros(c.shape, np.float32)
    for k in range(1, 6):
        m = c == k
        if not m.any():
            continue
        dt = lambda q: np.maximum(cv2.distanceTransform(q.astype(np.uint8), cv2.DIST_L2, 5) - .5, .25) * px
        a, w = dt(c >= k), DEP[k] - DEP[k - 1]
        v = SLOPE * a / w
        if k < 5 and (c > k).any():
            b = dt(c <= k)
            v = np.where(b < 800, np.minimum(1, a / (a + b)), v)
        d[m] = (DEP[k - 1] + w * np.clip(v, .02, .98))[m]
    return d


def grid40(folder, h):
    import numpy as np
    ix, R = np.load(os.path.join(folder, 'f40', 'ix.npy')), np.load(os.path.join(folder, f'R{h}.npy'))
    G = np.full((5, HW[0] * HW[1]), 9000, np.float32)
    #  水量平衡：多下的雨，留在平地的不能比落在平地上的還多。推估超過時，把雨量往後挪（water.json 由 grow.py 的紀錄算出）
    with open(os.path.join(folder, 'water.json')) as f:
        a, b = json.load(f)[str(h)]
    R = np.where(np.isnan(R), 9000, np.interp(np.nan_to_num(R, nan=0), a, b))
    G[:, ix] = R
    G, o = G.reshape(5, *HW), np.load(os.path.join(folder, f'd{h}_{FP.SC[h][-1]}.npy'))
    for k in range(5):
        G[k][o >= DEP[k]] = FP.SC[h][-1]                          # 官方最大情境已經到這個深度的格子
    from scipy import ndimage as ND
    G = np.stack([ND.median_filter(g, 3) for g in G])             # 去掉零星的單格
    up = {12: 24, 6: 12}.get(h)
    if up:                                                         # 同樣的雨量，時間愈短愈嚴重：門檻不高於較長延時的
        G = np.minimum(G, np.load(os.path.join(folder, f'G{up}.npy'), mmap_mode='r'))
    return G


W = {}


def init(folder, h, tw=None, bb=None):
    import numpy as np
    from pyproj import Transformer
    import cv2
    cv2.setNumThreads(1)
    W.update(h=h, tw=tw, bb=bb, D=[FP.Depth(os.path.join(FP.OUT, f'{h}h{m}d.bin')) for m in FP.SC[h]], G=np.load(os.path.join(folder, f'G{h}.npy'), mmap_mode='r'), tr=Transformer.from_crs(4326, 3826, always_xy=True).transform)


def codes(a):
    """一塊第 11 層圖磚（2048×2048 個第 14 層像素）→ 每個像素五種深度的雨量代碼，或 None"""
    import math

    import cv2
    import numpy as np
    bx, by = a
    h, D, G, n, M = W['h'], W['D'], W['G'], 1 << (Z - ZB), TS                    # M：四周多讀一張圖磚
    N = n * TS
    C, prev = [], None
    for q in D:
        c = np.zeros((N + 2 * M, N + 2 * M), np.uint8)
        for j in range(-1, n + 1):
            for i in range(-1, n + 1):
                t = q.tile(bx * n + i, by * n + j)
                if t is not None:
                    c[(j + 1) * TS:(j + 2) * TS, (i + 1) * TS:(i + 2) * TS] = t
        q.c.clear()
        prev = c = c if prev is None else np.maximum(c, prev)                    # 較小雨量會淹，較大雨量就一定算會淹
        C.append(c)
    #  40 公尺網格上的推估：雙線性取樣
    S = 32
    k = np.arange(0, N + S, S)
    px = lambda v: v / (TS * 2 ** Z)
    lon = px(bx * N + k + .5) * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * px(by * N + k + .5)))))
    E, Nn = W['tr'](*np.meshgrid(lon, lat))
    f = lambda v: cv2.resize(v.astype(np.float32), None, fx=S, fy=S, interpolation=cv2.INTER_LINEAR)
    up = lambda v: cv2.warpAffine(v.astype(np.float32), np.float32([[1 / S, 0, 0], [0, 1 / S, 0]]), (N, N), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
    gx, gy = up((E - X0 - 10) / 40), up((Y1 - 10 - Nn) / 40)
    x0, x1, y0, y1 = int(max(0, gx.min() - 2)), int(min(HW[1], gx.max() + 3)), int(max(0, gy.min() - 2)), int(min(HW[0], gy.max() + 3))
    ext = np.full((5, N, N), 9000, np.float32)
    if x1 > x0 + 1 and y1 > y0 + 1:
        for g in range(5):
            s = np.array(G[g, y0:y1, x0:x1])
            if (s < 9000).any():
                #  不會淹的格子（9000）參加內插時，邊緣會自然收斂；上限取 3000 才不會把範圍縮掉太多
                ext[g] = cv2.remap(np.minimum(s, 3000), gx - x0, gy - y0, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=3000)
    if not C[-1].any() and not (ext < MM[h][-1]).any():
        return None
    P = (P0[h], *FP.SC[h])
    px_m = 156543.034 * math.cos(math.radians(float(lat.mean()))) / 2 ** Z
    d = [np.zeros((N, N), np.float32)] + [depth(c, px_m)[M:-M, M:-M] for c in C]
    C = [c[M:-M, M:-M] for c in C]
    mm = np.array(MM[h], np.float32)
    code = np.full((5, N, N), NO, np.uint8)
    top = np.full((N, N), 0, np.float32)
    for g in range(5):
        R = np.where(ext[g] <= mm[-1], np.maximum(ext[g], P[-1] + 1), 9000).astype(np.float32)
        for s in range(len(P) - 2, -1, -1):
            hit = C[s] >= g + 1
            dd = np.maximum(d[s + 1] - d[s], 1e-3)
            r = P[s] + (P[s + 1] - P[s]) * np.clip((DEP[g] - d[s]) / dd, 0, 1)
            R[hit] = np.clip(r, P[s] + 1, P[s + 1])[hit]
        R = top = np.maximum(R, top)                                            # 愈深需要的雨量愈多
        q = np.searchsorted(mm, R.ravel(), side='left').reshape(N, N)
        code[g] = np.where(q < len(mm), q + 1, NO)
    return code


def block(a):
    c = codes(a)
    return None if c is None else (a, out(c, *a))


def count(a):
    """這一塊裡各鄉鎮市區、各深度、各級雨量開始淹的面積（平方公里）→ (鄉鎮市區, 深度, 代碼)"""
    import math

    import cv2
    import numpy as np
    c = codes(a)
    if c is None:
        return None
    S = c.shape[1]
    o = [a[0] * S + .5, a[1] * S + .5]
    BB, t = W['bb'], np.full((S, S), -1, np.int16)
    for i in np.flatnonzero((BB[:, 0] < o[0] + S) & (BB[:, 2] > o[0]) & (BB[:, 1] < o[1] + S) & (BB[:, 3] > o[1])):
        for p in W['tw'][i]:
            m = np.zeros((S, S), np.uint8)
            cv2.fillPoly(m, [np.rint((r - o) * 16).astype(np.int64).clip(-2**27, 2**27).astype(np.int32) for r in p], 1, shift=4)
            t[m > 0] = i
    y = a[1] * S + np.arange(S) + .5
    km2 = (2 * math.pi * 6371.0088 / (TS * 2 ** Z) / np.cosh(math.pi * (1 - 2 * y / (TS * 2 ** Z)))) ** 2      # 每個像素的面積：cos(緯度)＝1/cosh(麥卡托 y)
    H = np.zeros((len(BB), 3, len(MM[W['h']]) + 1))
    for d in range(3):
        q = (t >= 0) & (c[d] != NO)
        np.add.at(H, (t[q], d, c[d][q].astype(int)), np.broadcast_to(km2[:, None], (S, S))[q])
    return H

def webp(A):
    from PIL import Image
    b = io.BytesIO()
    Image.fromarray(A).save(b, 'WEBP', lossless=True, quality=75, method=4)
    return b.getvalue()


def shrink(code, q, half=False):
    """2×2 併成一格 → 各深度的雨量、四成面積淹到的雨量"""
    import numpy as np
    H = code.shape[1]
    sp = lambda a: a.reshape(-1, H // 2, 2, H // 2, 2).transpose(0, 1, 3, 2, 4).reshape(-1, H // 2, H // 2, 4)
    if half:                                                                    # 第 14 → 13 層：一半面積到達就算
        c = np.sort(sp(code), 3)[..., 1]
        return c, c[0].copy()
    return sp(code).min(3), np.sort(sp(q[None])[0], 2)[..., 1]


def img(c, q):
    """存相鄰兩級的差（+1，0＝到上限都不會），比直接存代碼小一成半"""
    import numpy as np
    c, q = c.astype(np.int16), q.astype(np.int16)
    d = [c[0]] + [np.where(c[k] == NO, 0, c[k] - c[k - 1] + 1) for k in range(1, 5)]
    e = np.where(q == NO, 0, q - c[0] + 1)
    return webp(np.concatenate([np.stack(d[:3], 2), np.stack([d[3], d[4], e], 2)]).astype(np.uint8))


def unimg(b):
    """→ (5, 256, 256) 的代碼"""
    import numpy as np
    from PIL import Image
    a = np.array(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.int16)
    d = [a[:TS, :, 0], a[:TS, :, 1], a[:TS, :, 2], a[TS:, :, 0], a[TS:, :, 1]]
    c = [d[0]]
    for k in range(1, 5):
        c.append(np.where(d[k] == 0, NO, c[-1] + d[k] - 1))
    return np.stack(c).astype(np.uint8)


def out(code, bx, by):
    import numpy as np
    T = {}
    c, q = shrink(code, None, True)
    for z in range(ZT, ZB - 1, -1):
        n = 1 << (z - ZB)
        for j in range(n):
            for i in range(n):
                s = np.s_[j * TS:(j + 1) * TS, i * TS:(i + 1) * TS]
                if (c[0][s] < NO).any():
                    T[f'{z}/{bx * n + i}/{by * n + j}'] = img(c[:, s[0], s[1]], q[s])
        if z > ZB:
            c, q = shrink(c, q)
    return T, c, q


#  設施、道路、建物的門檻寫成一個字元一級：0–9、A–Z、a–z 依序是第 0、1、2…級，「-」是到上限都不會
CH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
HS = (24, 12, 6)


class Thr:
    """門檻查詢（第 13 層）：many([[經度, 緯度]…]) → (點數, 5) 的代碼；255＝不會"""
    def __init__(self, h, folder=None):
        import numpy as np
        self.np, self.h, self.mm = np, h, np.array(MM[h])
        self.H, self.b = FP.unpack(os.path.join(folder or os.path.join(os.path.dirname(os.path.abspath(__file__)), FP.OUT), f'r{h}.bin'))
        self.c = {}

    def tile(self, x, y):
        k = (x, y)
        if k not in self.c:
            r = self.H['t'].get(f'{ZT}/{x}/{y}')
            if len(self.c) > 400:
                self.c.clear()
            if r:
                self.c[k] = unimg(self.b[r[0]:r[0] + r[1]]).transpose(1, 2, 0)
            else:
                self.c[k] = None
        return self.c[k]

    def many(self, P):
        np = self.np
        P = np.asarray(P, float)
        X, Y = (np.asarray(v).astype(np.int64) >> (Z - ZT) for v in FP.merc(P[:, 0], P[:, 1], np))
        k, r = (X // TS) * (1 << 32) + Y // TS, np.full((len(P), 5), NO, np.uint8)
        o = np.argsort(k, kind='stable')
        for q in np.split(o, np.flatnonzero(np.diff(k[o])) + 1):
            if len(q):
                t = self.tile(int(X[q[0]] // TS), int(Y[q[0]] // TS))
                if t is not None:
                    r[q] = t[Y[q] % TS, X[q] % TS]
        return r

    def level(self, mm):
        """雨量 → 代碼（不超過這個雨量的最大一級）"""
        return int(self.np.searchsorted(self.mm, mm, 'right'))

    def cls(self, c, mm):
        """代碼 (…, 5) 與雨量 → 深度級別 0–5"""
        return (c <= self.level(mm)).sum(-1)

    def depth(self, c, mm):
        """代碼與雨量 → 估計水深（公尺）：在各深度的門檻雨量之間內插"""
        np = self.np
        v = np.r_[P0[self.h], self.mm, np.full(256 - len(self.mm) - 1, 1e9)][c.astype(int)]            # 代碼 0 用不到；255＝不會
        a, d = np.full(c.shape[:-1], float(P0[self.h])), np.zeros(c.shape[:-1])
        out = np.zeros(c.shape[:-1])
        for k in range(5):
            r = v[..., k]
            no = r >= 1e9
            f = np.where(no, .5 * np.clip((mm - a) / np.maximum(200, a), 0, 1), np.clip((mm - a) / np.maximum(r - a, 1), 0, 1))      # 到上限都到不了下一級：加深不超過半級
            out = np.where(mm >= a, d + (DEP[k] - d) * f, out)
            a, d = np.where(no, 1e9, r), np.where(no, d, DEP[k])
        out = np.where(mm >= a, 3 + np.minimum(2, (mm - a) / np.maximum(150, a) * 2), out)
        return np.where(self.cls(c, mm) > 0, out, 0)


def text(cs):
    """三種延時、五個深度的代碼 → 15 個字（24、12、6 小時各五個）；都不會淹的回 None"""
    s = ''.join('-' if v == NO else CH[v] for c in cs for v in c)
    return None if s == '-' * 15 else s


def blocks():
    return [(x, y) for x in range(13572 >> 3, (13744 >> 3) + 1) for y in range(6946 >> 3, (7166 >> 3) + 1)]


def main(folder, hs=(24, 12, 6)):
    from multiprocessing import Pool

    import numpy as np
    for h in hs:
        np.save(os.path.join(folder, f'G{h}.npy'), grid40(folder, h))
        T, L = {}, {}
        with Pool(2, init, (folder, h)) as p:
            for r in p.imap_unordered(block, blocks()):
                if r:
                    T.update(r[1][0])
                    L[r[0]] = r[1][1:]
        for z in range(ZB - 1, 6, -1):
            U = {}
            for (x, y), (c, q) in L.items():
                c, q = shrink(c, q)
                C, Q = U.setdefault((x // 2, y // 2), (np.full((5, TS, TS), NO, np.uint8), np.full((TS, TS), NO, np.uint8)))
                s = np.s_[(y % 2) * 128:(y % 2) * 128 + 128, (x % 2) * 128:(x % 2) * 128 + 128]
                C[:, s[0], s[1]], Q[s] = c, q
            T.update({f'{z}/{x}/{y}': img(c, q) for (x, y), (c, q) in U.items() if (c[0] < NO).any()})
            L = U
        meta = {'h': h, 'v': 1, 'mm': MM[h], 'off': FP.SC[h][-1], 'src': '經濟部水利署第三代淹水潛勢圖；內政部 20 公尺數值地形（115 年版）'}
        b = FP.pack(T, meta)
        with open(os.path.join(FP.OUT, f'r{h}.bin'), 'wb') as f:
            f.write(b)
        print(f'r{h}.bin', len(T), '張', round(len(b) / 1e6, 2), 'MB', flush=True)


def town(folder):
    """各鄉鎮市區在各級雨量下的淹水面積（用第 14 層像素算，官方情境時等於水利署圖的面積）
    → flood/town_r.json：{'mm':{延時:[…]}, 't':{鄉鎮市區:{延時:[[0.3 公尺以上…], [0.5 公尺以上…], [1 公尺以上…]]}}}（平方公里）"""
    from multiprocessing import Pool

    import base_data as B
    import numpy as np
    N = []
    for f in B.rd('town_moi.geojson')['features']:
        g = f['geometry']
        N.append((f['properties']['COUNTYNAME'] + f['properties']['TOWNNAME'], [[np.stack(FP.merc(*np.array(r, float)[:, :2].T, np), 1) for r in p] for p in ([g['coordinates']] if g['type'] == 'Polygon' else g['coordinates'])]))
    BB = np.array([[min(p[0][:, 0].min() for p in P), min(p[0][:, 1].min() for p in P), max(p[0][:, 0].max() for p in P), max(p[0][:, 1].max() for p in P)] for _, P in N])
    A = {}
    for h in HS:
        with Pool(2, init, (folder, h, [P for _, P in N], BB)) as p:
            A[h] = sum(r for r in p.imap_unordered(count, blocks()) if r is not None)
        print(h, [round(float(v)) for v in np.cumsum(A[h].sum(0)[0])[1:]], flush=True)
    out = {}
    for i, (n, _) in enumerate(N):
        v = {str(h): [[round(float(x), 2) for x in np.cumsum(A[h][i, d])[1:]] for d in range(3)] for h in HS}
        if any(v[str(h)][0][-1] > 0 for h in HS):
            out[n] = v
    B.wr(f'{FP.OUT}/town_r.json', {'ver': 'r1', 'mm': {str(h): MM[h] for h in HS}, 'off': {str(h): FP.SC[h][-1] for h in HS}, 't': out})


if __name__ == '__main__':
    if sys.argv[1:2] == ['town']:
        town(sys.argv[2])
        sys.exit()
    main(sys.argv[1], tuple(map(int, sys.argv[2:])) or (24, 12, 6))
