#!/usr/bin/env python3
"""內政部 20 公尺數值地形模型 → 3D 地形與水位尺用的高度圖磚 dtm.bin

來源：政府資料開放平臺「2026 年版全臺灣 20 公尺網格數值地形模型 DTM 資料」（data.gov.tw/dataset/178729），量的是地面，不含建物與樹。
原本用的 Terrain Tiles 在臺灣是衛星雷達測高（SRTM），平地會把房子和樹的高度算進去。

用法：python dtm.py 本島拼好的網格.npy（TWD97 121 分帶，左上角 146000, 2802000，20 公尺一格） [離島的 zip…]
輸出：dtm.bin＝4 位元組長度＋JSON 目錄 {t:{"z/x/y":[位移, 長度]}}＋各圖磚（WebP 無損，Terrarium 編碼：高度＝R×256＋G＋B÷256－32768）。
網頁用 HTTP Range 只讀需要的那幾塊（和 flood/r24.bin 相同）。最細第 12 層（約 35 公尺一格），更細由地圖內插。
做完先核對玉山主峰與幾個平地的高度，不合理就不寫檔。"""
import io
import json
import os
import struct
import sys
import zipfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ZMAX, ZMIN, TS = 12, 7, 256
CHECK = ((120.9573, 23.4700, 3800, 3970, '玉山主峰'), (120.2050, 22.9950, 0, 30, '臺南市區'), (121.7560, 24.6770, 0, 20, '羅東'), (121.5170, 25.0480, 0, 20, '臺北車站'))


def tm2(lng, lat, lon0):
    """經緯度 → TWD97 二度分帶（公尺）；GRS80 橢球，Snyder (1987) 橫麥卡托公式"""
    a, e2, k0 = 6378137.0, 0.00669438002290, 0.9999
    p, e4, e6, ep = np.radians(lat), e2 ** 2, e2 ** 3, e2 / (1 - e2)
    s, c, t = np.sin(p), np.cos(p), np.tan(p) ** 2
    n, cc, A = a / np.sqrt(1 - e2 * s * s), ep * c * c, np.radians(lng - lon0) * c
    M = a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * p - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * np.sin(2 * p)
             + (15 * e4 / 256 + 45 * e6 / 1024) * np.sin(4 * p) - 35 * e6 / 3072 * np.sin(6 * p))
    x = k0 * n * (A + (1 - t + cc) * A ** 3 / 6 + (5 - 18 * t + t * t + 72 * cc - 58 * ep) * A ** 5 / 120)
    y = k0 * (M + n * np.tan(p) * (A * A / 2 + (5 - t + 9 * cc + 4 * cc * cc) * A ** 4 / 24 + (61 - 58 * t + t * t + 600 * cc - 330 * ep) * A ** 6 / 720))
    return x + 250000, y


class Grid:
    """a[列, 行]：第 0 列在最北；(x0, y0)＝左上角那一格的座標。sample(lng, lat) → 高度（公尺），範圍外與海上是 nan"""

    def __init__(self, a, x0, y0, d, lon0):
        self.a, self.x0, self.y0, self.d, self.lon0 = a, x0, y0, d, lon0
        self.h, self.w = a.shape

    def sample(self, lng, lat):
        x, y = tm2(lng, lat, self.lon0)
        u, v = (x - self.x0) / self.d, (self.y0 - y) / self.d
        i, j = np.floor(u).astype(int), np.floor(v).astype(int)
        ok = (i >= 0) & (j >= 0) & (i < self.w - 1) & (j < self.h - 1)
        i, j = np.where(ok, i, 0), np.where(ok, j, 0)
        fx, fy, s, w = u - np.floor(u), v - np.floor(v), 0, 0
        for di, dj, q in ((0, 0, (1 - fx) * (1 - fy)), (1, 0, fx * (1 - fy)), (0, 1, (1 - fx) * fy), (1, 1, fx * fy)):
            a = self.a[j + dj, i + di]
            good = ~np.isnan(a)
            s, w = s + np.where(good, a, 0) * q, w + good * q
        return np.where(ok & (w > .3), s / np.maximum(w, 1e-9), np.nan)


def island(path, lon0=119):
    """離島的圖幅（.grd 每行 x y z）拼成一張"""
    z, P = zipfile.ZipFile(path), []
    for n in z.namelist():
        if n.lower().endswith('.grd'):
            a = np.array(z.read(n).split(), np.float64).reshape(-1, 3)
            P.append(a[:, [1, 0, 2]] if a[0, 0] > 1e6 else a)
    a = np.concatenate(P)
    a = a[(a[:, 2] > -50) & (a[:, 2] < 4000)]
    x0, y0 = a[:, 0].min(), a[:, 1].max()
    g = np.full((int(round((y0 - a[:, 1].min()) / 20)) + 1, int(round((a[:, 0].max() - x0) / 20)) + 1), np.nan, np.float32)
    g[np.round((y0 - a[:, 1]) / 20).astype(int), np.round((a[:, 0] - x0) / 20).astype(int)] = a[:, 2]
    return Grid(g, x0, y0, 20, lon0)


def bounds(g):
    la = [(g.y0 - g.h * g.d) / 110700 - .05, g.y0 / 110700 + .05]
    lo = [g.lon0 + (x - 250000) / (111320 * np.cos(np.radians(la[0]))) for x in (g.x0, g.x0 + g.w * g.d)]
    return min(lo) - .08, la[0], max(lo) + .08, la[1]


def grid_ll(z, x, y, k=2):
    """圖磚每個像素 k×k 個取樣點的經緯度"""
    n = 2 ** z * TS * k
    X, Y = (x * TS * k + np.arange(TS * k) + .5) / n, (y * TS * k + np.arange(TS * k) + .5) / n
    return np.meshgrid(X * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * Y)))))


def encode(h):
    """高度 → RGB。50 公尺以下取到 1/4 公尺、到 200 公尺取到 1/2 公尺，到 500 公尺取到 1 公尺，到 1,800 公尺取到 2 公尺，再高取到 4 公尺（高山坡度大，3D 看不出差別，檔案小很多）"""
    h = np.where(np.isnan(h), 0, np.maximum(h, 0))
    v = np.where(h < 50, np.round(h * 4) / 4, np.where(h < 200, np.round(h * 2) / 2, np.where(h < 500, np.round(h), np.where(h < 1800, np.round(h / 2) * 2, np.round(h / 4) * 4)))) + 32768
    return np.stack([v // 256, v % 256, (v % 1) * 256], 2).astype(np.uint8)


def webp(h):
    from PIL import Image
    b = io.BytesIO()
    Image.fromarray(encode(h)).save(b, 'WEBP', lossless=True, quality=80, method=4)
    return b.getvalue()


def build(grids):
    """→ {'z/x/y': WebP 內容}，由細到粗"""
    T, cur = {}, {}
    for g in grids:
        w, s, e, n = bounds(g)
        m = 2 ** ZMAX
        ty = [int((1 - np.arcsinh(np.tan(np.radians(v))) / np.pi) / 2 * m) for v in (n, s)]
        for x in range(int((w + 180) / 360 * m), int((e + 180) / 360 * m) + 1):
            for y in range(ty[0], ty[1] + 1):
                a = g.sample(*grid_ll(ZMAX, x, y))
                if np.isnan(a).all():
                    continue
                a = np.where(np.isnan(a), 0, a).reshape(TS, 2, TS, 2).mean((1, 3))
                cur[x, y] = np.maximum(cur[x, y], a) if (x, y) in cur else a
    for z in range(ZMAX, ZMIN - 1, -1):
        for (x, y), a in sorted(cur.items()):
            T[f'{z}/{x}/{y}'] = webp(a)
        up = {}
        for (x, y), a in cur.items():
            b = up.setdefault((x >> 1, y >> 1), np.zeros((TS, TS), np.float32))
            b[(y & 1) * 128:(y & 1) * 128 + 128, (x & 1) * 128:(x & 1) * 128 + 128] = a.reshape(128, 2, 128, 2).mean((1, 3))
        cur = up
    return T


def pack(T, path, src='內政部 20 公尺數值地形模型（2026 年版）'):
    at, ix = 0, {}
    for k, b in T.items():
        ix[k] = [at, len(b)]
        at += len(b)
    h = json.dumps({'src': src, 'max': ZMAX, 'min': ZMIN, 't': ix}, ensure_ascii=False, separators=(',', ':')).encode()
    with open(path, 'wb') as f:
        f.write(struct.pack('<I', len(h)) + h + b''.join(T.values()))
    return at + len(h) + 4


def check(grids):
    bad = []
    for lo, la, a, b, n in CHECK:
        q = np.meshgrid(lo + np.linspace(-.002, .002, 21), la + np.linspace(-.002, .002, 21)) if a > 1000 else (np.array([[lo]]), np.array([[la]]))
        v = np.concatenate([g.sample(*q).ravel() for g in grids])
        v = v[~np.isnan(v)]
        if not len(v) or not a <= v.max() <= b:
            bad.append(f'{n} {v.max() if len(v) else "沒有資料"}')
    return bad


def main(A):
    grids = [Grid(np.load(A[0], mmap_mode='r'), 146000, 2802000, 20, 121)] + [island(p) for p in A[1:]]
    bad = check(grids)
    if bad:
        print('高度檢查沒過：' + '、'.join(bad))
        return 1
    T = build(grids)
    n = pack(T, os.path.join(HERE, 'dtm.bin'))
    print(f'完成 {len(T)} 塊，{n / 1e6:.1f} MB')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]) if len(sys.argv) > 1 else __doc__)
