#!/usr/bin/env python3
"""2D 地圖底下的地形暈渲圖 relief.png，由內政部 20 公尺數值地形模型（dtm.bin，dtm.py 產生）算出

做法：海拔分級灰階（中央氣象署風格）× 暈渲（光源 315°、仰角 45°），正片疊底。
投影：直接在網頁墨卡托的像素格點上算，和底圖、界線、溪流同一個座標，疊上去不會偏。
  2027-01 之前的 terrain_relief.png 是把 TWD97 二度分帶的網格直接拉成經緯度矩形，沒有轉投影：海岸線往東偏 0.5–1.3 公里，
  西岸的行政區界、溪流就像畫在海上，苗栗與新竹交界還缺一塊（斜線方塊）。現在改用已經轉好投影的 dtm.bin，兩個問題一起解決。
  test_relief.py 每次都拿海岸線和 dtm.bin 比對。
陸地範圍：數值地形高於 0.3 公尺的地方，加上各鄉鎮市區的界線以內（雲林、嘉義、屏東沿海有低於海平面的土地，不能當成海）。

用法：python3 build_terrain_relief.py → relief.png，並印出 index.html、taiwan_blank_map.html 要用的範圍
"""
import io
import json
import math
import os
import re
import struct

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'relief.png')
Z = 10                                          # 一格約 127 公尺
BOX = (119.99, 21.88, 122.04, 25.33)            # 西、南、東、北：本島、綠島、蘭嶼、小琉球、龜山島
STOPS = ((100, 0xF8F9FA), (500, 0xE9ECEF), (1500, 0xCED4DA), (3000, 0xADB5BD), (1e9, 0x6C757D))


def px(lng, lat, z=Z):
    n = 2 ** z * 256
    return (lng + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n


def ll(x, y, z=Z):
    n = 2 ** z * 256
    return x / n * 360 - 180, math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))


class Dtm:
    def __init__(self, path=os.path.join(HERE, 'dtm.bin')):
        self.f = open(path, 'rb')
        n = struct.unpack('<I', self.f.read(4))[0]
        self.t, self.o = json.loads(self.f.read(n))['t'], n + 4

    def tile(self, z, x, y):
        q = self.t.get(f'{z}/{x}/{y}')
        if not q:
            return np.zeros((256, 256), np.float32)
        self.f.seek(self.o + q[0])
        a = np.asarray(Image.open(io.BytesIO(self.f.read(q[1]))).convert('RGB')).astype(np.float32)
        return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

    def area(self, z, x0, y0, x1, y1):
        """像素範圍 [x0, x1)、[y0, y1) 的高度"""
        out = np.zeros((y1 - y0, x1 - x0), np.float32)
        for ty in range(y0 // 256, (y1 - 1) // 256 + 1):
            for tx in range(x0 // 256, (x1 - 1) // 256 + 1):
                a, b = max(x0, tx * 256), max(y0, ty * 256)
                c, d = min(x1, tx * 256 + 256), min(y1, ty * 256 + 256)
                out[b - y0:d - y0, a - x0:c - x0] = self.tile(z, tx, ty)[b - ty * 256:d - ty * 256, a - tx * 256:c - tx * 256]
        return out


def towns():
    with open(os.path.join(HERE, 'index.html'), encoding='utf-8') as f:
        for s in f:
            m = re.match(r'const TOWN_GEO = (\{.*\});?\s*$', s)
            if m:
                return json.loads(m[1])['features']
    raise SystemExit('index.html 裡找不到 TOWN_GEO')


#  內政部公開的數值地形在苗栗、新竹交界缺一張圖幅。這裡先用周圍的高度平滑接起來，網頁再用 Terrain Tiles 的高度蓋上真正的地形（index.html 的 _reliefFix）
HOLE = (121.00789, 24.44848, 121.13329, 24.56954)


def mend(dem, land, x0, y0):
    (a, d), (c, b) = px(HOLE[0], HOLE[1]), px(HOLE[2], HOLE[3])
    a, b, c, d = int(a) - x0 - 1, int(b) - y0 - 1, int(c) - x0 + 2, int(d) - y0 + 2
    q = dem[b - 1:d + 1, a - 1:c + 1].astype(np.float64)
    q[1:-1, 1:-1] = np.concatenate([q[0], q[-1], q[:, 0], q[:, -1]]).mean()
    for _ in range(6000):
        q[1:-1, 1:-1] = (q[:-2, 1:-1] + q[2:, 1:-1] + q[1:-1, :-2] + q[1:-1, 2:]) / 4
    dem[b:d, a:c] = q[1:-1, 1:-1]
    land[b:d, a:c] = True


def main():
    x0, y1 = (int(v) for v in px(BOX[0], BOX[1]))
    x1, y0 = (int(v) for v in px(BOX[2], BOX[3]))
    w, h = x1 - x0, y1 - y0
    d = Dtm().area(Z + 1, x0 * 2, y0 * 2, x1 * 2, y1 * 2)
    hi = d.reshape(h, 2, w, 2)
    dem, land = hi.mean((1, 3)), (hi > .3).mean((1, 3)) >= .5
    mend(dem, land, x0, y0)
    im = Image.new('1', (w, h))
    g = ImageDraw.Draw(im)
    for f in towns():
        q = f['geometry']
        for p in [q['coordinates']] if q['type'] == 'Polygon' else q['coordinates']:
            g.polygon([(a - x0, b - y0) for a, b in (px(c[0], c[1]) for c in p[0])], fill=1)
    land |= np.asarray(im)
    lat = np.radians([ll(0, y0 + j + .5)[1] for j in range(h)])
    cell = (40075016.7 / (2 ** Z * 256) * np.cos(lat))[:, None]
    dy, dx = np.gradient(np.where(land, dem, 0))
    dy, dx = dy / cell, dx / cell
    slope, aspect = np.arctan(np.hypot(dx, dy)), np.arctan2(-dx, dy)
    az, alt = math.radians(360 - 315 + 90), math.radians(45)
    hs = np.clip(math.sin(alt) * np.cos(slope) + math.cos(alt) * np.sin(slope) * np.cos(az - aspect), 0, 1)
    hs = np.clip(.45 + hs * .7, 0, 1.15)[..., None]
    rgb, lo = np.zeros((h, w, 3)), -1e9
    for top, c in STOPS:
        rgb[(dem > lo) & (dem <= top)] = (c >> 16, c >> 8 & 255, c & 255)
        lo = top
    out = np.dstack([np.clip(rgb * hs, 0, 255).astype(np.uint8), np.where(land, 255, 0).astype(np.uint8)])
    Image.fromarray(out, 'RGBA').quantize(200, method=Image.Quantize.FASTOCTREE).save(OUT, optimize=True)
    a, b = ll(x0, y1), ll(x1, y0)
    print(json.dumps({'bounds': [[a[1], a[0]], [b[1], b[0]]], 'size': [w, h]}))
    print(f'relief.png {os.path.getsize(OUT) // 1024} KB')


if __name__ == '__main__':
    main()
