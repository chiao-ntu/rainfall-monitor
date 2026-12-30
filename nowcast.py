#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""短時降雨：雷達回波外延 0–3 小時、向日葵 9 號雲頂溫度（臺灣周邊、西北太平洋；颱風接近時 2.5 分鐘一次）與快速降溫 → live 分支的 now/（由 fetch_qpesums_hourly.py 每 10 分鐘呼叫）

資料：氣象署開放資料 O-A0059-001 雷達整合回波、O-B0045-001 過去 1 小時雨量估計、F-B0046-001 未來 1 小時雨量預報（都是每 10 分鐘的網格，氣象署公開的網格資料最細就是 10 分鐘）；
      NOAA 開放資料的向日葵 9 號紅外線（himawari.py）。
做法：
  1. 回波換成雨強：Z = 32.5 R^1.65（QPESUMS 使用，Xin et al. 1997），再用官方過去 1 小時雨量（已用雨量站校正）逐區修正偏多或偏少。
  2. 移動：最近 4 張回波用交互相關估計（TREC，Rinehart & Garvey 1978；平滑連續的要求同 COTREC，Li et al. 1995）。
  3. 外延：半拉格朗日法（Germann & Zawadzki 2002）；S-PROG（Seed 2003）讓變化快的小尺度隨時間淡出。
  4. 停在原地的雨：各地用剛過去半小時檢查「跟著移動」和「留在原地」哪個準，依誤差分配比重；臺灣的地形雨常停在同一個山坡。
  5. 第 1 小時以氣象署的預報為準；第 2、3 小時依氣象署第 1 小時的量做銜接。
     官方雨量與預報只涵蓋東經 118–123.5、北緯 20–27，範圍外是回波換算與外延，中間漸變銜接；外圍的雨也算進來，才知道什麼時候會移進臺灣。
  6. 範圍：平均到可能最大。可能最大＝外延結果在周圍一定距離內的高值，距離隨時間加大（local Lagrangian，Germann & Zawadzki 2004）。
可以看多遠：臺灣 16 個颱風的統計，回波外延的定量降水有參考價值的時間大約 2 小時（Chung & Yao 2020, MWR），第 3 小時不確定性明顯變大；新生的對流外延看不到，要看雲頂降溫。
雲頂降溫：同一塊雲 15 分鐘降 4 度以上代表對流正在往上長、8 度以上是快速發展，通常比雷達強回波早（Roberts & Rutledge 2003；Mecikalski & Bedka 2006）。
校驗：每次的預報都留著，等官方過去 1 小時雨量出來就比對（5 公里方格、1 小時 5 毫米），和「維持現在的雨」比，累積在 now/verify.json。
"""
import io
import json
import os
import re
import subprocess
import sys
import time
import zlib
import struct
from datetime import datetime, timedelta, timezone

import numpy as np

TPE = timezone(timedelta(hours=8))
API = 'https://opendata.cwa.gov.tw/fileapi/v1/opendataapi/'
BOX, RES, NX, NY = (115.0, 18.0, 126.5, 29.0), .0125, 921, 881      # 氣象署雷達整合回波（O-A0059）整張的範圍，由南往北
QI, QJ, QX, QY = 240, 160, 441, 561                                 # 過去 1 小時雨量（O-B0045）與未來 1 小時預報（F-B0046）只有東經 118–123.5、北緯 20–27，在上面網格裡的位置
PAST, LEAD, STEP = 7, 18, 10                                        # 計算用 7 張（1 小時）、外延 18 步（3 小時）、每步 10 分鐘
SHOW = 19                                                           # 畫面上看得到過去 3 小時
RATE = (.5, 2, 5, 10, 20, 30, 40, 60, 80, 100)                      # 雨強分級（毫米／小時）
COL = ('9be7ff', '4fc3f7', '1e88e5', '1246b8', '18a34a', '9bd02a', 'ffe11a', 'ff9f1a', 'ef2b2b', 'b0168f')
SATN, WIDEN, FASTN = 19, 37, 48                                     # 衛星：臺灣周邊留 3 小時、西北太平洋 6 小時、颱風加密觀測 2 小時


# ── 演算法 ───────────────────────────────────────
def blur(a, s):
    """高斯平滑（可分離，邊界重複）；s＝標準差（格）"""
    if s <= 0:
        return a
    r = max(1, int(3 * s + .5))
    k = np.exp(-.5 * (np.arange(-r, r + 1) / s) ** 2)
    k /= k.sum()
    for ax in (0, 1):
        n = a.shape[ax]
        L = 2 ** int(np.ceil(np.log2(n + 2 * r)))
        p = [(0, 0), (0, 0)]
        p[ax] = (r, r)
        b = np.fft.rfft(np.pad(a, p, 'edge'), L, axis=ax)
        q = np.fft.rfft(k, L)
        c = np.fft.irfft(b * (q[:, None] if ax == 0 else q[None]), L, axis=ax)
        a = np.take(c, np.arange(2 * r, 2 * r + n), axis=ax)
    return a


def sample(a, y, x, out=0.0):
    """雙線性內插；超出範圍的填 out"""
    ny, nx = a.shape
    i, j = np.floor(x).astype(np.int32), np.floor(y).astype(np.int32)
    ok = (i >= 0) & (j >= 0) & (i < nx - 1) & (j < ny - 1)
    i, j = np.where(ok, i, 0), np.where(ok, j, 0)
    f, g = x - i, y - j
    v = (a[j, i] * (1 - f) + a[j, i + 1] * f) * (1 - g) + (a[j + 1, i] * (1 - f) + a[j + 1, i + 1] * f) * g
    return np.where(ok, v, out)


def motion(F, win=64, step=16, most=22):
    """連續幾張回波（舊→新，等時距）→ 每一格每一步的位移 (dy, dx)。
    每個 win×win 的窗格用交互相關找位移（TREC，Rinehart & Garvey 1978），各組相鄰影像依相關係數加權平均，
    去掉和周圍差太多的，再平滑補滿沒有回波的地方（同 COTREC 要求位移場連續，Li et al. 1995）。"""
    ny, nx = F[0].shape
    ys, xs = np.arange(0, ny - win // 2, step), np.arange(0, nx - win // 2, step)
    pad = win // 2
    P = [np.pad(f, pad) for f in F]
    h = np.hanning(win + 2)[1:-1]
    w = np.outer(h, h)
    S = np.zeros((len(ys), len(xs), 3))
    ac = np.fft.irfft2(np.abs(np.fft.rfft2(w)) ** 2, (win, win))
    ac = np.maximum(ac / ac[0, 0], .25)                            # 視窗邊緣加權會讓相關偏向「沒有移動」，除以視窗自己的相關來修正
    fy = np.fft.fftfreq(win, 1 / win)
    lim = (np.abs(fy)[:, None] <= most) & (np.abs(fy)[None] <= most)
    for a, b in zip(P[:-1], P[1:]):
        A = np.lib.stride_tricks.sliding_window_view(a, (win, win))[ys][:, xs].reshape(-1, win, win)
        B = np.lib.stride_tricks.sliding_window_view(b, (win, win))[ys][:, xs].reshape(-1, win, win)
        A, B = (A - A.mean((1, 2), keepdims=True)) * w, (B - B.mean((1, 2), keepdims=True)) * w
        va, vb = (A ** 2).sum((1, 2)), (B ** 2).sum((1, 2))
        use = np.flatnonzero((va > 40 * win) & (vb > 40 * win))
        for q in np.array_split(use, max(1, len(use) // 256)):
            if not len(q):
                continue
            C = np.fft.irfft2(np.conj(np.fft.rfft2(A[q])) * np.fft.rfft2(B[q]), (win, win)) / np.sqrt(va[q] * vb[q])[:, None, None]
            C = np.where(lim, C / ac, -1)
            k = C.reshape(len(q), -1).argmax(1)
            r, c = k // win, k % win
            n = np.arange(len(q))
            top = C[n, r, c]
            par = lambda l, u: np.clip(np.where(np.abs(l + u - 2 * top) > 1e-6, .5 * (l - u) / (l + u - 2 * top), 0), -.5, .5)      # 拋物線求次格位移
            dy, dx = fy[r] + par(C[n, r - 1, c], C[n, (r + 1) % win, c]), fy[c] + par(C[n, r, c - 1], C[n, r, (c + 1) % win])
            g = np.clip(top - .3, 0, None) ** 2 * np.sqrt(va[q] / va.max())
            i, j = q // len(xs), q % len(xs)
            S[i, j] += np.stack([dy * g, dx * g, g], 1)
    W = S[..., 2]
    if W.max() <= 0:
        return np.zeros((2, ny, nx)), 0.0
    V = S[..., :2] / np.maximum(W, 1e-9)[..., None]
    for _ in range(2):                                             # 和周圍的加權平均差太多的不採用
        G = np.stack([blur(V[..., k] * W, 2.) for k in (0, 1)], -1) / np.maximum(blur(W, 2.), 1e-9)[..., None]
        W = np.where(np.hypot(*(V - G).transpose(2, 0, 1)) > np.maximum(2.5, .5 * np.hypot(*G.transpose(2, 0, 1))), 0, W)
        if W.max() <= 0:
            return np.zeros((2, ny, nx)), 0.0
    mean, out = (V * W[..., None]).sum((0, 1)) / W.sum(), []
    b = 1e-3 * W.max()
    for k in (0, 1):
        far = (blur(V[..., k] * W, 6.) + b * mean[k]) / (blur(W, 6.) + b)
        g = (blur(V[..., k] * W, 1.5) + b * far) / (blur(W, 1.5) + b)
        yy, xx = np.meshgrid(np.clip(np.arange(ny) / step, 0, len(ys) - 1.001), np.clip(np.arange(nx) / step, 0, len(xs) - 1.001), indexing='ij')
        out.append(blur(sample(g, yy, xx), step / 2))
    return np.stack(out), float(W.sum() / W.size)


def path(V, n):
    """往回追 1…n 步的位置（半拉格朗日法，Germann & Zawadzki 2002）"""
    ny, nx = V.shape[1:]
    Y, X = np.meshgrid(np.arange(ny, dtype=np.float32), np.arange(nx, dtype=np.float32), indexing='ij')
    y, x, out = Y.copy(), X.copy(), []
    for _ in range(n):
        c = np.clip(y, 0, ny - 1.001), np.clip(x, 0, nx - 1.001)
        m = np.clip(y - sample(V[0], *c) / 2, 0, ny - 1.001), np.clip(x - sample(V[1], *c) / 2, 0, nx - 1.001)
        y, x = y - sample(V[0], *m), x - sample(V[1], *m)
        out.append((y.copy(), x.copy()))
    return out


NO = -15.0                                                         # 沒有雨（10·log10 後，等於 0.03 mm/h）
db = lambda r: np.where(r >= .1, 10 * np.log10(np.maximum(r, .1)), NO)


def bands(shape, K=7):
    """空間尺度分層的高斯濾波器（最大的尺度留在第一層）"""
    ny, nx = shape
    f = np.hypot(np.fft.fftfreq(ny)[:, None] * max(ny, nx), np.fft.rfftfreq(nx)[None] * max(ny, nx))
    q = (max(ny, nx) / 2) ** (1 / (K - 1))
    c = np.log(np.maximum(f, .5)) / np.log(q)
    w = np.stack([np.exp(-.5 * ((np.clip(c, 0, K - 1) - k) / .5) ** 2) for k in range(K)])
    return w / w.sum(0)


def sprog(R, V, n, P=None):
    """最近三張雨強（mm/h，舊→新）→ 之後 n 步的雨強。
    S-PROG（Seed 2003；Bowler et al. 2006）：把雨區拆成大小不同的尺度，小尺度變化快、很快就不可靠，依各尺度最近的自我相關逐步淡出，
    所以時間愈久圖會愈平滑，這是可預報度本來就會下降，不是畫質問題。"""
    D = [db(r) for r in R]
    P = P or path(V, max(n, len(R) - 1))
    A = [sample(d, *P[len(R) - 2 - i], NO) if i < len(R) - 1 else d for i, d in enumerate(D)]      # 都移到最新時刻的位置
    B = bands(D[-1].shape)
    C = np.stack([np.fft.irfft2(np.fft.rfft2(a)[None] * B, a.shape) for a in A])                   # (時間, 尺度, y, x)
    mu, sd = C[-1].mean((1, 2)), np.maximum(C[-1].std((1, 2)), 1e-6)
    Z = (C - mu[None, :, None, None]) / sd[None, :, None, None]
    cor = lambda a, b: np.array([np.corrcoef(p.ravel(), q.ravel())[0, 1] for p, q in zip(a, b)])
    g1 = np.clip(cor(Z[-1], Z[-2]), 0, .9995)
    g2 = np.clip(cor(Z[-1], Z[-3]), 2 * g1 ** 2 - 1 + 1e-3, g1) if len(R) > 2 else g1 ** 2
    p1, p2 = g1 * (1 - g2) / (1 - g1 ** 2), (g2 - g1 ** 2) / (1 - g1 ** 2)                          # AR(2)
    a, b, out = Z[-2], Z[-1], []
    ref = np.sort(D[-1].ravel())
    wet = (D[-1] > NO).mean()
    for k in range(n):
        a, b = b, p1[:, None, None] * b + p2[:, None, None] * a
        f = (b * sd[:, None, None] + mu[:, None, None]).sum(0)
        if wet > 0:                                                # 保持和現在一樣的雨強分布與下雨面積
            o = np.argsort(f, axis=None)
            v = np.empty_like(ref)
            v[o] = ref
            f = np.where(v.reshape(f.shape) > NO, v.reshape(f.shape), NO)
        r = np.where(f > -10, 10 ** (f / 10), 0)
        out.append(np.maximum(sample(r, *P[k], 0.), 0))
    return out, g1


def stay(R, V, back=3, s=20., P=None):
    """雨比較像「停在原地」的程度（0–1）：用 back 步之前的觀測，比較跟著移動和留在原地哪一個比較接近現在（各地分開算，誤差平方反比）。
    地形雨常停在同一個山坡，跟著移動反而會把雨移走。"""
    a, b = db(R[-1 - back]), db(R[-1])
    eA, eP = blur((sample(a, *(P or path(V, back))[back - 1], NO) - b) ** 2, s), blur((a - b) ** 2, s)
    return np.where(eA + eP > 1., eA ** 2 / np.maximum(eA ** 2 + eP ** 2, 1e-6), 0)


# ── 資料 ─────────────────────────────────────────
def parse(doc):
    """氣象署網格 JSON → (時間, 起點經度, 起點緯度, 格距, 數值 (ny, nx))；沒有資料（負值）改成 nan"""
    root = doc.get('cwaopendata', doc)
    ds = root.get('dataset') or root.get('Dataset') or {}
    info = ds.get('datasetInfo') or ds.get('DatasetInfo') or {}
    ps = info.get('parameterSet') or info.get('ParameterSet') or {}
    c = ds.get('contents') or ds.get('Contents') or {}
    c = c.get('content') or c.get('Content') or ''
    if isinstance(c, dict):
        c = c.get('#text') or c.get('ContentText') or ''
    nx, ny = int(ps['GridDimensionX']), int(ps['GridDimensionY'])
    v = np.array(re.findall(r'-?\d+\.?\d*(?:[Ee][+-]?\d+)?', c), dtype=np.float32)
    if len(v) != nx * ny:
        raise ValueError(f'格數不符：{len(v)}，應為 {nx}×{ny}')
    t = datetime.fromisoformat(ps['DateTime'])
    return (t if t.tzinfo else t.replace(tzinfo=TPE)).astimezone(TPE), float(ps['StartPointLongitude']), float(ps['StartPointLatitude']), float(ps['GridResolution']), np.where(v.reshape(ny, nx) < 0, np.nan, v.reshape(ny, nx))


def crop(g):
    """放進共同的網格；雷達是整張，雨量只有中間一塊，其他填 nan；格點對不上就不用"""
    t, x0, y0, r, v = g
    i, j = (x0 - BOX[0]) / RES, (y0 - BOX[1]) / RES
    if abs(r - RES) > 1e-6 or abs(i - round(i)) > .1 or abs(j - round(j)) > .1:
        raise ValueError(f'網格不同：{x0},{y0},{r}')
    i, j = round(i), round(j)
    out = np.full((NY, NX), np.nan, np.float32)
    a, b = max(0, j), max(0, i)
    q = v[a - j:NY - j, b - i:NX - i]
    if q.shape[0] < QY or q.shape[1] < QX:
        raise ValueError(f'網格範圍不足：{q.shape}')
    out[a:a + q.shape[0], b:b + q.shape[1]] = q
    return t, out


_D = np.zeros((NY, NX), bool)
_D[QJ:QJ + QY, QI:QI + QX] = True
#  官方雨量範圍的邊緣 20 格（約 25 公里）漸變到純外延，不留下接縫
_e = lambda n: np.clip(np.minimum(np.arange(n) + 1, n - np.arange(n)) / 20, 0, 1)
FEATHER = np.zeros((NY, NX), np.float32)
FEATHER[QJ:QJ + QY, QI:QI + QX] = np.minimum(_e(QY)[:, None], _e(QX)[None])
inner = lambda a: a[..., QJ:QJ + QY, QI:QI + QX]


def cwa(did, get):
    return crop(parse(json.loads(get(API + did).decode('utf-8', 'replace'))))


rain = lambda dbz: np.where(np.nan_to_num(dbz, nan=-99) >= 10, (10 ** (np.minimum(np.nan_to_num(dbz, nan=-99), 53) / 10) / 32.5) ** (1 / 1.65), 0)


def adjust(R, qpe, lo=1 / 3, hi=3.):
    """官方過去 1 小時雨量 ÷ 同一小時回波換算的雨量，約 20 公里範圍平滑；樣本太少的地方趨近 1"""
    if qpe is None or len(R) < 4:
        return np.ones_like(R[-1])
    s = np.mean(R[-6:], 0)
    return np.clip((blur(np.where(_D, np.nan_to_num(qpe), 0), 15) + .5) / (blur(np.where(_D, s, 0), 15) + .5), lo, hi)      # 官方雨量範圍以外趨近 1


# ── 圖 ───────────────────────────────────────────
def merc(box, ny):
    """輸出圖每一列對應到的緯度（圖要貼在麥卡托投影的地圖上，等經緯度直接貼會差好幾公里）"""
    f = lambda a: np.arcsinh(np.tan(np.radians(a)))
    y = np.linspace(f(box[3]), f(box[1]), ny + 1)
    return np.degrees(np.arctan(np.sinh((y[1:] + y[:-1]) / 2)))


def png(idx, colors):
    """索引色 PNG；第 0 色透明"""
    h, w = idx.shape
    ck = lambda k, d: struct.pack('>I', len(d)) + k + d + struct.pack('>I', zlib.crc32(k + d))
    raw = np.zeros((h, w + 1), np.uint8)
    raw[:, 1:] = idx
    pal = b'\0\0\0' + b''.join(bytes.fromhex(c) for c in colors)
    return b'\x89PNG\r\n\x1a\n' + ck(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 3, 0, 0, 0)) + ck(b'PLTE', pal) + ck(b'tRNS', b'\0') + ck(b'IDAT', zlib.compress(raw.tobytes(), 9)) + ck(b'IEND', b'')


ROW = np.clip(np.round((merc(BOX, NY) - BOX[1]) / RES).astype(int), 0, NY - 1)
level = lambda r: np.searchsorted(RATE, r, 'right').astype(np.uint8)
frame = lambda r: level(r)[ROW]


def satpic(v, lat0, res):
    """雲頂溫度 → 上色的圖：高於 0 度透明，0 到 −32 度半透明的白灰，再冷依序藍、綠、黃、紅、紫（常用的紅外線色調強化）"""
    from PIL import Image
    K = np.array([-90, -80, -70, -60, -50, -40, -32, -31.9, -15, 0, 5])
    C = np.array([(255, 255, 255), (170, 30, 170), (225, 30, 30), (255, 215, 0), (30, 170, 60), (40, 110, 230), (130, 200, 255), (245, 247, 250), (205, 212, 220), (165, 175, 186), (150, 160, 172)], float)
    A = np.array([255, 255, 255, 255, 255, 255, 255, 250, 160, 60, 0], float)     # 有顏色的部分不透明，陸地上才會和色條一致
    ny = v.shape[0]
    r = np.clip(np.round((lat0 - merc((0, lat0 - ny * res, 0, lat0), ny)) / res - .5).astype(int), 0, ny - 1)
    c = v[r] - 273.15
    im = np.stack([np.interp(c, K, C[:, k]) for k in range(3)] + [np.interp(c, K, A)], -1).round().astype(np.uint8)
    b = io.BytesIO()
    Image.fromarray(im).save(b, 'WEBP', quality=45, alpha_quality=40, method=6)
    return b.getvalue()


# ── 鄉鎮 ─────────────────────────────────────────
def inside(P, X, Y):
    """多邊形（可多個環）內的格點"""
    m = np.zeros(X.shape, bool)
    for r in P:
        a = np.asarray(r, float)
        k = np.zeros(X.shape, bool)
        for (x1, y1), (x2, y2) in zip(a, np.roll(a, -1, 0)):
            if y1 != y2:
                k ^= ((y1 > Y) != (y2 > Y)) & (X < (x2 - x1) * (Y - y1) / (y2 - y1) + x1)
        m |= k
    return m


def towns(path='town_polys.json'):
    """各鄉鎮市區 → (列起點, 欄起點, 遮罩)；太小、沒有格點落在裡面的用最近的一格"""
    out = {}
    for k, v in json.load(open(path, encoding='utf-8')).items():
        i0, i1 = max(0, int((v[0] - BOX[0]) / RES)), min(NX - 1, int((v[2] - BOX[0]) / RES) + 1)
        j0, j1 = max(0, int((v[1] - BOX[1]) / RES)), min(NY - 1, int((v[3] - BOX[1]) / RES) + 1)
        if i1 < i0 or j1 < j0:
            continue
        X, Y = np.meshgrid(BOX[0] + np.arange(i0, i1 + 1) * RES, BOX[1] + np.arange(j0, j1 + 1) * RES)
        m = inside([r for r in v[4] if len(r) >= 3], X, Y)
        if not m.any():
            m[m.shape[0] // 2, m.shape[1] // 2] = True
        out[k] = (j0, i0, m)
    return out


def grow(a, r):
    """半徑 r 格內的最大值（方形窗，可分離）"""
    if r < 1:
        return a
    for ax in (0, 1):
        p = [(0, 0), (0, 0)]
        p[ax] = (r, r)
        a = np.lib.stride_tricks.sliding_window_view(np.pad(a, p, 'edge'), 2 * r + 1, axis=ax).max(-1)
    return a


def table(mean, high, T):
    """每小時的 [平均, 可能最大]（毫米）；三個小時都不到 1 毫米的不列"""
    out = {}
    for k, (j, i, m) in T.items():
        q = []
        for a, b in zip(mean, high):
            u, v = a[j:j + m.shape[0], i:i + m.shape[1]][m], b[j:j + m.shape[0], i:i + m.shape[1]][m]
            q.append([round(float(u.mean()), 1), round(float(max(np.percentile(v, 90), u.mean())), 1)])
        if max(x[1] for x in q) >= 1:
            out[k] = q
    return out


# ── 校驗 ─────────────────────────────────────────
def coarse(a):
    """5 公里方格平均"""
    n, a = 4, inner(a)                                             # 只比有官方雨量的範圍
    return a[:QY // n * n, :QX // n * n].reshape(QY // n, n, QX // n, n).mean((1, 3))


def score(V, key, f, p, o, th=5.):
    """累加命中、漏報、誤報；f＝預報、p＝維持原樣、o＝官方過去 1 小時雨量"""
    if (o >= th).sum() + (f >= th).sum() < 4:
        return
    d = V.setdefault(key[:7], {}).setdefault(key[8:], [0] * 7)
    for k, x in ((0, f), (3, p)):
        d[k] += int(((x >= th) & (o >= th)).sum())
        d[k + 1] += int(((x < th) & (o >= th)).sum())
        d[k + 2] += int(((x >= th) & (o < th)).sum())
    d[6] += 1


# ── 主流程 ───────────────────────────────────────
def forecast(Z, qpe, qpf, T):
    """最近幾張回波（舊→新）→ 外延結果"""
    R = [rain(z) for z in Z]
    B = adjust(R, qpe)
    R = [r * B for r in R]
    if (R[-1] >= .5).sum() < 40 or len(R) < 3:
        return None
    V, q = motion([db(r) - NO for r in R[-4:]])
    P = path(V, LEAD)                                              # 往回追的路徑只算一次，三個地方共用
    S, g = sprog(R[-3:], V, LEAD, P)
    W = stay(R[-4:], V, P=P) if len(R) >= 4 else np.zeros_like(R[-1])
    F = [(1 - W) * s + W * blur(R[-1], (k + 1) / 3) for k, s in enumerate(S)]
    E = [np.maximum((1 - W) * sample(R[-1], *p, 0.), W * R[-1]) for p in P]
    hr = lambda L, k: np.mean(L[6 * k:6 * k + 6], 0)
    mean, high = [hr(F, k) for k in range(3)], [grow(hr(E, k), 3 + 5 * k) for k in range(3)]
    if qpf is not None:                                            # 第 1 小時以氣象署為準；後兩小時依兩者第 1 小時的比值銜接，影響隨時間減半
        q0 = np.where(_D, np.nan_to_num(qpf), 0)
        c = np.clip((blur(q0, 15) + .5) / (blur(np.where(_D, mean[0], 0), 15) + .5), .5, 2.)
        mix = lambda a, b: a * FEATHER + b * (1 - FEATHER)
        mean = [mix(q0, mean[0])] + [m * c ** (.5 ** k) for k, m in enumerate(mean[1:], 1)]
        high = [mix(np.maximum(q0, grow(q0, 2)), high[0])] + [m * c ** (.5 ** k) for k, m in enumerate(high[1:], 1)]
    sp = np.hypot(V[0] * RES * 110.9, V[1] * RES * 111.3 * np.cos(np.radians(23.7))) * 6
    w = R[-1] >= 2
    return {'R': R, 'F': F, 'mean': mean, 'high': high, 'table': table(mean, high, T),
            'speed': round(float(np.average(sp[w])), 0) if w.any() else None,
            'dir': round(float(np.degrees(np.arctan2(V[1][w].mean(), V[0][w].mean())) % 360), 0) if w.any() else None, 'stay': round(float(W[w].mean()), 2) if w.any() else 0}


def growing(A, dt=20):
    """最近兩張（相隔 dt 分鐘）雲頂溫度 → 正在快速往上長的雲：[[經度, 緯度, 每 15 分鐘降幾度, 雲頂溫度]…]"""
    import himawari as H
    a, b = (np.where(np.isfinite(x), x, 290.) for x in A)
    V, _ = motion([np.clip(285 - x, 0, None) for x in (a, b)], win=64, step=32, most=24)
    p = sample(blur(a, 1.), *path(V, 1)[0], 290.)
    p = -grow(-p, 5)                                               # 20 分鐘前周圍 10 公里內最冷的雲頂：現在比它還冷才算真的往上長，不是旁邊的雲或颱風眼牆移過來
    c = blur(b, 1.)
    d = (c - p) * 15 / dt
    m = (d <= -4) & (c < 268) & (c > 215) & (p > 243) & (grow(-b, 6) < -213)
    lon, lat = H.BOX[0] + (np.arange(H.NX) + .5) * H.RES, H.BOX[3] - (np.arange(H.NY) + .5) * H.RES
    m &= ((lat > 21) & (lat < 26.6))[:, None] & ((lon > 118) & (lon < 123.6))[None]
    out, seen = [], np.zeros(m.shape, bool)
    for j, i in np.argwhere(m):
        if seen[j, i]:
            continue
        st, cells = [(j, i)], []
        seen[j, i] = True
        while st:
            y, x = st.pop()
            cells.append((y, x))
            for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= yy < m.shape[0] and 0 <= xx < m.shape[1] and m[yy, xx] and not seen[yy, xx]:
                    seen[yy, xx] = True
                    st.append((yy, xx))
        if len(cells) >= 8:
            y, x = np.array(cells).T
            k = d[y, x].argmin()
            out.append([round(float(lon[x].mean()), 3), round(float(lat[y].mean()), 3), round(float(-d[y, x][k]), 1), round(float(b[y, x].min() - 273.15), 0)])
    return sorted(out, key=lambda v: -v[2])[:40]


def pack(**k):
    b = io.BytesIO()
    np.savez_compressed(b, **k)
    return b.getvalue()


def radar(sha, get, out, meta, read, listing):
    """雷達與外延；回傳要留下來的檔名"""
    old = read(sha, 'now/state.npz')
    st = dict(np.load(io.BytesIO(old))) if old else {}
    t, z = cwa('O-A0059-001', get)
    key = t.strftime('%Y%m%d%H%M')
    was = json.loads(read(sha, 'now/meta.json') or b'{}').get('radar') or {}
    same = list(was.get('box') or []) == list(BOX)                 # 範圍改過之後，先前的回波與圖不能接著用
    if same and was.get('t') == t.isoformat():
        return None                                                # 同一張回波已經算過
    u8 = np.where(np.nan_to_num(z, nan=-1) > 0, np.clip(np.nan_to_num(z) * 3, 1, 255), 0).astype(np.uint8)
    lim = (t - timedelta(minutes=STEP * PAST - 5)).strftime('%Y%m%d%H%M')
    Z = {p[5:17]: p for p in listing(sha, 'now/z')} if same else {}      # 每張回波各存一檔：沒有變的檔案不用重新上傳
    Q = sorted({**{k: np.load(io.BytesIO(read(sha, p)))['z'] for k, p in Z.items() if lim < k < key}, key: u8}.items())[-PAST:]
    seq = [Q[-1]]                                                  # 只用時間連續的（中間斷掉就從斷點之後開始）
    for k, v in reversed(Q[:-1]):
        if abs((datetime.strptime(seq[-1][0], '%Y%m%d%H%M') - datetime.strptime(k, '%Y%m%d%H%M')).total_seconds() - STEP * 60) > 90:
            break
        seq.append((k, v))
    seq = seq[::-1]
    grids = {}
    for name, did in (('qpe', 'O-B0045-001'), ('qpf', 'F-B0046-001')):
        try:
            tt, g = cwa(did, get)
            grids[name] = g if abs((tt - t).total_seconds()) <= 1500 else None
        except Exception as e:
            print(f'    {did} 略過：{type(e).__name__} {str(e)[:80]}')
            grids[name] = None
    try:                                                           # 整點的官方雨量估計累積成當天的格點，決定雨區的形狀（radar_day.py）
        import radar_day
        meta['qday'] = radar_day.add(lambda p: read(sha, p), out, json.loads(read(sha, 'now/meta.json') or b'{}').get('qday'), t, grids['qpe'])
    except Exception as e:
        print(f'    雷達日雨量略過：{type(e).__name__} {str(e)[:100]}')
    T = towns()
    f = forecast([v / 3. for _, v in seq], grids['qpe'], grids['qpf'], T)
    #  校驗：官方過去 1 小時雨量 對照 1、2、3 小時前發布的預報
    V = json.loads(read(sha, 'now/verify.json') or b'{}')
    PK, PV, PP = [str(k) for k in st.get('pk', [])], list(st.get('pv', [])), list(st.get('pp', []))
    if grids['qpe'] is not None and t.minute == 0:                 # 整點比一次，避免同一場雨重複計算
        o = coarse(np.nan_to_num(grids['qpe']))
        for h in (1, 2, 3):
            k = (t - timedelta(hours=h)).strftime('%Y%m%d%H%M')
            if k in PK:
                n = PK.index(k)
                score(V, f"{t:%Y-%m} {h}", PV[n][h - 1] / 2., PP[n] / 2., o)
    if t.minute == 0 and f:                                        # 只留整點發布的
        PK, PV, PP = PK + [key], PV + [np.clip(np.stack([coarse(m) for m in f['mean']]) * 2, 0, 255).astype(np.uint8)], PP + [np.clip(coarse(np.nan_to_num(grids['qpe']) if grids['qpe'] is not None else f['R'][-1]) * 2, 0, 255).astype(np.uint8)]
    PK, PV, PP = PK[-4:], PV[-4:], PP[-4:]
    n4 = coarse(np.zeros((NY, NX))).shape
    out[f'now/z{key}.npz'] = pack(z=u8)
    out['now/state.npz'] = pack(pk=np.array(PK, dtype='U12'), pv=np.stack(PV) if PV else np.zeros((0, 3, *n4), np.uint8), pp=np.stack(PP) if PP else np.zeros((0, *n4), np.uint8))
    out['now/verify.json'] = json.dumps(V, separators=(',', ':')).encode()
    B = f['R'] if f else [rain(v / 3.) for _, v in seq]
    had = {p[5:17] for p in listing(sha, 'now/r')} if same else set()
    for (k, _), r in zip(seq, B):                                  # 只畫新的，畫過的沿用，每輪推送的量才不會變大
        if k not in had:
            out[f'now/r{k}.png'] = png(frame(r), COL)
    since = (t - timedelta(minutes=STEP * SHOW - 5)).strftime('%Y%m%d%H%M')
    past = sorted({k for k, _ in seq} | {k for k in (p[5:17] for p in listing(sha, 'now/r')) if same and since < k < key})
    for n, r in enumerate(f['F'] if f else []):
        out[f'now/f{n:02d}.png'] = png(frame(r), COL)
    meta['radar'] = {'t': t.isoformat(), 'past': past, 'fc': LEAD if f else 0, 'step': STEP, 'box': BOX, 'rate': RATE, 'col': COL, 'warm': len(seq) < 3,
                     'towns': f['table'] if f else {}, 'speed': f and f['speed'], 'dir': f and f['dir'], 'stay': f and f['stay'], 'cwa': grids['qpf'] is not None, 'verify': summary(V)}
    print(f"    短時降雨：{t:%H:%M}，{len(seq)} 張連續回波，{'外延 3 小時，' + str(len(f['table'])) + ' 個鄉鎮市區有雨' if f else '沒有明顯降雨或張數不足，不外延'}")
    return True


def summary(V):
    """最近三個月合計：各時距 [預報的命中率 CSI, 維持原樣的 CSI, 次數]；次數不到 10 的不列"""
    out = {}
    for h in '123':
        d = np.sum([V[m][h] for m in sorted(V)[-3:] if h in V[m]] or [[0] * 7], 0)
        if d[6] >= 10:
            c = lambda a: round(float(a[0] / max(1, a[0] + a[1] + a[2])), 2)
            out[h] = [c(d[:3]), c(d[3:6]), int(d[6])]
    return out


def satellite(sha, get, out, meta, now, read, listing):
    """全球圖每 10 分鐘：臺灣周邊、西北太平洋各一張；漏掉的時次每輪補幾張。有颱風時加上 2.5 分鐘的加密觀測"""
    import himawari as H
    key = lambda t: t.astimezone(TPE).strftime('%Y%m%d%H%M')
    have, wide, fast = ({p[5:17] for p in listing(sha, f'now/{c}') if p.endswith('.webp')} for c in 'swg')
    m0 = json.loads(read(sha, 'now/meta.json') or b'{}').get('sat') or {}
    ci, new, top = m0.get('ci'), None, H.slot(now - timedelta(minutes=12))
    G = {}

    def one(t):
        D = H.disk(t, get)
        G[t] = H.project(D)
        out[f'now/s{key(t)}.webp'] = satpic(G[t], H.BOX[3], H.RES)
        out[f'now/w{key(t)}.webp'] = satpic(H.project(D, H.WIDE, H.WRES), H.WIDE[3], H.WRES)
        have.add(key(t))
        wide.add(key(t))
    for t in (top - timedelta(minutes=10 * n) for n in range(4)):
        if key(t) in have and key(t) in wide:
            break
        try:
            one(t)
            new = t
            break
        except Exception as e:
            print(f'    衛星 {t:%H:%M}Z 還沒有：{type(e).__name__} {str(e)[:60]}')
    if not have:
        meta['sat'] = m0
        return
    last = datetime.strptime(max(have), '%Y%m%d%H%M').replace(tzinfo=TPE).astimezone(timezone.utc)
    t0, more = time.time(), 0
    for n in range(1, WIDEN):                                      # 由新到舊補漏
        t = last - timedelta(minutes=10 * n)
        if key(t) in wide and (key(t) in have or n >= SATN):
            continue
        if more >= 4 or time.time() - t0 > 40:
            break
        more += 1
        try:
            one(t)
        except Exception as e:
            print(f'    衛星 {t:%H:%M}Z 補抓失敗：{type(e).__name__} {str(e)[:60]}')
    if new:
        ci = None
        for dt in (20, 10, 30):                                    # 衛星每天有兩個時次固定停止觀測，缺的時候換前後一張
            b = new - timedelta(minutes=dt)
            try:
                ci = growing((G[b] if b in G else H.project(H.disk(b, get)), G[new]), dt)
                break
            except Exception as e:
                print(f'    雲頂降溫（{dt} 分鐘）略過：{type(e).__name__} {str(e)[:60]}')
    old = lambda S, n, dt: [x for x in sorted(S)[-n:] if x >= key(last - timedelta(minutes=dt))]
    meta['sat'] = {'t': last.astimezone(TPE).isoformat(), 'past': old(have, SATN, 185), 'box': H.BOX, 'wide': old(wide, WIDEN, 365), 'wbox': H.WIDE, 'ci': ci}
    #  颱風加密觀測
    F = {k: b for k, b in m0.get('fast') or [] if k in fast}
    for t, n in [(H.slot(now) - timedelta(minutes=10 * a), n) for a in (2, 1, 0) for n in (1, 2, 3, 4)]:
        q = key(t + timedelta(minutes=2.5 * n))
        if q in F or now - t < timedelta(minutes=2.5 * n + 4):
            continue
        try:
            r = H.target(t, n, get)
        except Exception as e:
            print(f'    加密觀測 {t:%H:%M}Z 第 {n} 張略過：{type(e).__name__} {str(e)[:60]}')
            continue
        if r is None:
            break                                                  # 現在不是掃臺灣附近
        F[q] = r[1]
        out[f'now/g{q}.webp'] = satpic(np.where(np.isfinite(r[2]), r[2], 300), r[1][3], H.RES)
    lim = key(now - timedelta(minutes=125))
    if [k for k in F if k > lim]:
        meta['sat']['fast'] = [[k, F[k]] for k in sorted(F)[-FASTN:] if k > lim]
    print(f"    衛星：{last.astimezone(TPE):%H:%M}，補抓 {more} 張，快速發展的雲 {'—' if ci is None else len(ci)} 處，加密觀測 {len(meta['sat'].get('fast') or [])} 張")


def http(key):
    import requests
    s = requests.Session()

    def get(u):
        for n in range(3):
            r = s.get(u, params={'Authorization': key, 'downloadType': 'WEB', 'format': 'JSON'} if u.startswith(API) else None, timeout=60)
            if r.status_code == 200:
                return r.content
            if r.status_code in (403, 404):
                break
            time.sleep(2)
        raise RuntimeError(f'HTTP {r.status_code}')
    return get


def vapor_step(sha, out, meta, old, read):
    """臺灣附近（3 公里）和西北太平洋（15 公里）分兩輪算，不會擠在同一次排程"""
    import vapor
    old = old or {}
    try:
        fresh = vapor.run(sha, None, out, meta, old, read)
    except Exception as e:
        for k in [k for k in out if re.match(r'now/[vux]\d', k)]:
            del out[k]
        meta['vapor'] = {**old, 'err': f'{type(e).__name__} {str(e)[:160]}'}
        print(f"    水氣通量略過：{meta['vapor']['err']}")
        return
    if old.get('wide'):
        meta['vapor']['wide'] = old['wide']
    if fresh:
        return
    try:
        vapor.widen(None, out, meta['vapor'])
    except Exception as e:
        for k in [k for k in out if re.match(r'now/[ia]\d', k)]:
            del out[k]
        meta['vapor'] = {**meta['vapor'], 'wide': {**(old.get('wide') or {}), 'err': f'{type(e).__name__} {str(e)[:160]}'}}
        print(f"    大範圍水氣略過：{meta['vapor']['wide']['err']}")



def wind_step(out, meta, old):
    """10 公尺風：這一輪已經在算水氣時就等下一輪，不擠在一起"""
    if any(re.match(r'now/[xa]\d', k) for k in out):
        meta['wind'] = old
        return
    import vapor
    meta['wind'] = vapor.wind10(None, out, old)


def main():
    import live
    try:
        import PIL                                                  # noqa: F401
    except ImportError:
        subprocess.run([sys.executable, '-m', 'pip', 'install', '--quiet', '-c', 'requirements.txt', 'pillow'], timeout=120)
    key, now = os.environ.get('CWA_API_KEY', ''), datetime.now(timezone.utc)
    get, sha, out, meta = http(key), live.head(), {}, {}
    old = json.loads(live.read(sha, 'now/meta.json') or b'{}')
    for name, run in (('radar', lambda: radar(sha, get, out, meta, live.read, live.names)), ('sat', lambda: satellite(sha, get, out, meta, now, live.read, live.names)), ('vapor', lambda: vapor_step(sha, out, meta, old.get('vapor'), live.read)), ('wind', lambda: wind_step(out, meta, old.get('wind'))), ('flood', lambda: __import__('flood_sensor').run(sha, out, meta, live.read))):
        try:
            run()
        except Exception as e:
            print(f'    {name} 略過：{type(e).__name__} {str(e)[:120]}')
        if not meta.get(name):
            meta[name] = old.get(name)
    meta['qday'] = meta.get('qday') or old.get('qday')
    if not out and all(json.dumps(meta.get(k)) == json.dumps(old.get(k)) for k in ('vapor', 'wind')):
        print('    沒有新的圖，不更新')
        return
    meta['at'] = now.astimezone(TPE).isoformat(timespec='seconds')
    out['now/meta.json'] = json.dumps(meta, ensure_ascii=False, separators=(',', ':')).encode()
    R, S, V = ((meta.get(k) or {}) for k in ('radar', 'sat', 'vapor'))
    want = {'now/state.npz', 'now/verify.json', 'now/terrain.bin', 'now/flood.json', 'now/flood_state.json.gz'}
    want |= {f'now/r{k}.png' for k in R.get('past') or []} | {f'now/z{k}.npz' for k in (R.get('past') or [])[-PAST:]} | {f'now/f{n:02d}.png' for n in range(R.get('fc') or 0)}
    want |= {f'now/qd{k}.bin' for k in ((meta.get('qday') or {}).get('d') or {})}
    want |= {f'now/s{k}.webp' for k in S.get('past') or []} | {f'now/w{k}.webp' for k in S.get('wide') or []} | {f'now/g{k}.webp' for k, _ in S.get('fast') or []}
    want |= {f'now/{a}{q[0]}.{b}' for a, b in (('v', 'png'), ('u', 'png'), ('x', 'bin')) for q in V.get('step') or []} | {f'now/{a}{q[0]}.{b}' for a, b in (('i', 'png'), ('a', 'bin')) for q in (V.get('wide') or {}).get('step') or []}
    want |= {f'now/b{a}{q[0]}.bin' for a in 'fw' for q in ((meta.get('wind') or {}).get(a) or {}).get('step') or []}
    live.publish(out, keep=lambda p: not p.startswith('now/') or p in want, note=f"短時降雨 {meta['at'][:16]}")
    print(f"    已更新 live 分支：{len(out)} 個檔、{sum(map(len, out.values())) / 1e6:.2f} MB")


if __name__ == '__main__':
    main()
