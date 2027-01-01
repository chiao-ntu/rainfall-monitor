#!/usr/bin/env python3
"""2D 地形暈渲圖 relief.png 的位置：海岸線要和官方數值地形（dtm.bin）一致，網頁寫的範圍要和圖檔一致"""
import json
import math
import re
import sys

import numpy as np
from PIL import Image

import build_terrain_relief as B

bad = []


def ok(c, m):
    print(('✓ ' if c else '✗ ') + m)
    if not c:
        bad.append(m)


S = [json.loads(re.search(r'const TERRAIN_RELIEF = \{"bounds":(\[\[.*?\]\]),"size":(\[.*?\])', open(f, encoding='utf-8').read()).expand(r'{"b":\1,"s":\2}')) for f in ('index.html', 'taiwan_blank_map.html')]
ok(S[0] == S[1], '首頁和空白地圖用同一組範圍')
(s, w), (n, e) = S[0]['b']
im = np.asarray(Image.open('relief.png').convert('RGBA'))
H, W = im.shape[:2]
ok([W, H] == S[0]['s'], f'圖檔大小 {W}×{H}')
M = lambda v: math.asinh(math.tan(math.radians(v)))
ok(abs((M(n) - M(s)) / math.radians(e - w) - H / W) < 2e-3, '長寬比符合網頁墨卡托投影（沒有把別的投影拉成矩形）')
land, D = im[..., 3] > 40, B.Dtm()
Z = 12


def east(la):
    """官方數值地形在這個緯度最東邊的陸地"""
    y = int(B.px(0, la, Z)[1])
    x0, x1 = int(B.px(120.8, la, Z)[0]), int(B.px(122.03, la, Z)[0])
    r = D.area(Z, x0, y, x1, y + 1)[0]
    return B.ll(x0 + np.where(r > .5)[0].max() + 1, y, Z)[0]


off = []
for la in (25.1, 24.9, 24.68, 24.4, 24.0, 23.6, 23.0, 22.7):
    r = land[int((M(n) - M(la)) / (M(n) - M(s)) * H)]
    off.append((w + (np.where(r)[0].max() + 1) / W * (e - w) - east(la)) * 101500)
ok(max(map(abs, off)) < 450 and abs(np.median(off)) < 200, '東岸海岸線誤差（公尺）：' + '、'.join(f'{v:.0f}' for v in off))
a, b, c, d = B.HOLE
q = im[int((M(n) - M((b + d) / 2)) / (M(n) - M(s)) * H), int(((a + c) / 2 - w) / (e - w) * W)]
ok(q[3] > 250 and q[0] < 0xE0, f'苗栗、新竹交界缺的圖幅不是平地的顏色（{q[:3]}）')
h = open('index.html', encoding='utf-8').read()
ok(re.search(r'HOLE:\[121\.00789, 24\.44848, 121\.13329, 24\.56954\]', h) and '_reliefFix' in h, '網頁會把缺的那塊補上')
#  之後真的要發布到公開儲存庫時，複製清單要加上 relief.png（現在清單裡只有舊的 terrain_relief.png）
y = open('.github/workflows/publish_to_public.yml', encoding='utf-8').read()
ok('your-account/' in y or re.search(r'(?<!terrain_)relief\.png', y), '發布到公開儲存庫的清單有 relief.png（或還沒設定公開儲存庫）')
print(f'地形暈渲圖：{"通過" if not bad else "沒通過"}')
sys.exit(bool(bad))
