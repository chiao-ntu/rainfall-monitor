#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""向日葵 9 號紅外線數值資料 → 雲頂溫度網格（nowcast.py 使用）

來源：NOAA 開放資料 s3://noaa-himawari9（日本氣象廳原始觀測，免金鑰），第 13 頻道（10.4 微米），2 公里
  · 全球圖：每 10 分鐘一次，約 12 分鐘後就有。十段中抓第 2–5 段，同時做出臺灣周邊（2 公里）和西北太平洋（5 公里）兩種範圍。
  · 目標區域加密觀測：每 2.5 分鐘一次、約 7 分鐘後就有，1000 公里見方，由氣象廳決定掃哪裡，西北太平洋有颱風時會跟著颱風走
    （2024/10/31 康芮登陸當天的範圍就罩住整個臺灣）。範圍不在臺灣附近時不抓。
    ★ 日本區域（JP01–04）也是 2.5 分鐘，但有觀測的部分只到東經約 122 度，臺灣不在裡面，不能用。
      網頁上原本的雲圖是氣象廳做好的圖片；這裡是原始數值，所以可以算溫度、降溫速率和雲的移動。
格式：Himawari Standard Data（日本氣象衛星中心使用者手冊），標頭 11 塊，之後是一格 2 位元組的計數值。
"""
import bz2
import struct
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import numpy as np

URL = 'https://noaa-himawari9.s3.amazonaws.com/AHI-L1b-FLDK/{t:%Y/%m/%d/%H%M}/HS_H09_{t:%Y%m%d_%H%M}_B{b:02d}_FLDK_R20_S{s:02d}10.DAT.bz2'
TARGET = 'https://noaa-himawari9.s3.amazonaws.com/AHI-L1b-Target/{t:%Y/%m/%d/%H%M}/HS_H09_{t:%Y%m%d_%H%M}_B{b:02d}_R3{n:02d}_R20_S0101.DAT.bz2'
SEG = (2, 3, 4, 5)
#  輸出網格：東經 112–131、北緯 14.5–31.5，每格 0.02 度（約 2 公里）；第一列在最北邊
BOX, RES = (112.0, 14.5, 131.0, 31.5), .02
NX, NY = round((BOX[2] - BOX[0]) / RES), round((BOX[3] - BOX[1]) / RES)
WIDE, WRES = (100.0, 2.0, 150.0, 42.0), .05                         # 西北太平洋：看颱風、鋒面從哪裡來
NEAR = (112.0, 14.0, 132.0, 32.0)                                   # 目標區域的中心落在這裡面才抓


def header(b):
    """解開標頭，回傳各塊需要的欄位"""
    if b[0] != 1 or b[5] != 0:
        raise ValueError('不是小端序的 HSD 檔')
    n, p, H = struct.unpack('<H', b[3:5])[0], 0, {}
    H['start'] = struct.unpack('<d', b[46:54])[0]
    for _ in range(n):
        k, size = b[p], struct.unpack('<H', b[p + 1:p + 3])[0]
        q = b[p:p + size]
        if k == 2:
            H['bits'], H['nc'], H['nl'], H['comp'] = struct.unpack('<HHHB', q[3:10])
        elif k == 3:
            H['lon0'], H['cfac'], H['lfac'], H['coff'], H['loff'], H['h'], H['req'], H['rpol'] = struct.unpack('<dIIffddd', q[3:51])
        elif k == 5:
            H['band'], H['wl'], _, H['bad'], H['out'], H['gain'], H['off'] = struct.unpack('<HdHHHdd', q[3:35])
            H['c'], (H['cc'], H['ch'], H['ck']) = struct.unpack('<3d', q[35:59]), struct.unpack('<3d', q[83:107])
        elif k == 7:
            H['first'] = struct.unpack('<H', q[5:7])[0]
        p += size
    H['at'] = p
    return H


def temp(H, cnt):
    """計數值 → 亮度溫度（K）；沒有觀測的回 nan"""
    rad = (H['gain'] * cnt + H['off']) * 1e6                       # W/(m² sr m)
    lam = H['wl'] * 1e-6
    with np.errstate(all='ignore'):
        te = H['ch'] * H['cc'] / (H['ck'] * lam) / np.log(2 * H['ch'] * H['cc'] ** 2 / (lam ** 5 * rad) + 1)
        t = H['c'][0] + H['c'][1] * te + H['c'][2] * te ** 2
    return np.where((cnt >= H['out']) | (rad <= 0), np.nan, t)


def index(H, lon, lat):
    """經緯度 → 全球圖的欄、列（從 1 起算）；CGMS 正規化靜止衛星投影"""
    ec, ep = H['req'], H['rpol']
    lam, phi = np.radians(lon - H['lon0']), np.arctan((ep / ec) ** 2 * np.tan(np.radians(lat)))
    r = ep / np.sqrt(1 - (1 - (ep / ec) ** 2) * np.cos(phi) ** 2)
    a, b, c = H['h'] - r * np.cos(phi) * np.cos(lam), -r * np.cos(phi) * np.sin(lam), r * np.sin(phi)
    x, y = np.degrees(np.arctan(-b / a)), np.degrees(np.arcsin(-c / np.sqrt(a * a + b * b + c * c)))
    return H['coff'] + x * 2.0 ** -16 * H['cfac'], H['loff'] + y * 2.0 ** -16 * H['lfac']


_IX = {}


def load(raw):
    """各段的原始檔（已解壓）→ (觀測時間 UTC, 標頭, 第一列的列號, 亮度溫度)"""
    parts, H = [], None
    for b in raw:
        h = header(b)
        if h['comp'] or h['bits'] != 16:
            raise ValueError('不支援壓縮的 HSD')
        parts.append((h['first'], np.frombuffer(b, '<u2', h['nc'] * h['nl'], h['at']).reshape(h['nl'], h['nc'])))
        H = H or h
    parts.sort(key=lambda v: v[0])
    T = temp(H, np.concatenate([v for _, v in parts]).astype(np.float32))
    return datetime(1858, 11, 17, tzinfo=timezone.utc) + timedelta(days=H['start']), H, parts[0][0], T


def project(D, box=BOX, res=RES, part=False):
    """→ 經緯度網格（第一列在最北邊，雙線性內插）；part＝允許有一部分在觀測範圍外，填 nan"""
    _, H, first, T = D
    key = (H['lon0'], H['coff'], H['loff'], first, box, res)
    nx, ny = round((box[2] - box[0]) / res), round((box[3] - box[1]) / res)
    if key not in _IX:
        lon, lat = np.meshgrid(box[0] + (np.arange(nx) + .5) * res, box[3] - (np.arange(ny) + .5) * res)
        c, l = index(H, lon, lat)
        _IX[key] = (c - 1).ravel(), (l - first).ravel()
    c, l = _IX[key]
    i, j = np.floor(c).astype(int), np.floor(l).astype(int)
    ok = (i >= 0) & (j >= 0) & (i + 1 < T.shape[1]) & (j + 1 < T.shape[0])
    if not ok.all() and not part:
        raise ValueError('輸出範圍超出抓到的段落')
    i, j = np.where(ok, i, 0), np.where(ok, j, 0)
    f, g = c - i, l - j
    v = (T[j, i] * (1 - f) + T[j, i + 1] * f) * (1 - g) + (T[j + 1, i] * (1 - f) + T[j + 1, i + 1] * f) * g
    return np.where(ok, v, np.nan).reshape(ny, nx).astype(np.float32)


def slot(t):
    """時間 → 觀測時次（10 分鐘整點）"""
    return t.replace(minute=t.minute // 10 * 10, second=0, microsecond=0)


def disk(t, get, band=13):
    """全球圖的一個時次；還沒上架時 get 會丟出例外"""
    with ThreadPoolExecutor(4) as ex:
        return load(list(ex.map(lambda s: bz2.decompress(get(URL.format(t=t, b=band, s=s))), SEG)))


def lonlat(H, c, l):
    """全球圖的欄、列（從 1 起算）→ 經緯度（index 的反算）；看不到地球的回 nan"""
    x, y = np.radians((c - H['coff']) * 2.0 ** 16 / H['cfac']), np.radians((l - H['loff']) * 2.0 ** 16 / H['lfac'])
    k, h = (H['req'] / H['rpol']) ** 2, H['h']
    b = np.cos(y) ** 2 + k * np.sin(y) ** 2
    with np.errstate(invalid='ignore'):
        n = (h * np.cos(x) * np.cos(y) - np.sqrt((h * np.cos(x) * np.cos(y)) ** 2 - b * (h * h - H['req'] ** 2))) / b
    p, q, r = h - n * np.cos(x) * np.cos(y), n * np.sin(x) * np.cos(y), -n * np.sin(y)
    return np.degrees(np.arctan2(q, p)) + H['lon0'], np.degrees(np.arctan(k * r / np.hypot(p, q)))


def target(t, n, get, band=13):
    """加密觀測：10 分鐘時次 t 裡的第 n 張（1–4，相隔 2.5 分鐘）→ (觀測時間, 範圍, 網格)；不在臺灣附近回 None"""
    D = load([bz2.decompress(get(TARGET.format(t=t, b=band, n=n)))])
    H, (nl, nc) = D[1], D[3].shape
    x, y = lonlat(H, np.array([nc / 2]), np.array([nl / 2]))
    if not (NEAR[0] <= x[0] <= NEAR[2] and NEAR[1] <= y[0] <= NEAR[3]):
        return None
    x, y = lonlat(H, np.array([1, nc, 1, nc, 1, nc]), np.array([1, 1, nl, nl, nl / 2, nl / 2]))
    box = tuple(round(float(v), 1) for v in (x.min(), y.min(), x.max(), y.max()))
    return D[0], box, project(D, box, RES, True)
