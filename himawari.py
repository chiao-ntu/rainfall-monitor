#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""向日葵 9 號紅外線數值資料 → 臺灣周邊的雲頂溫度網格（nowcast.py 使用）

來源：NOAA 開放資料 s3://noaa-himawari9（日本氣象廳原始觀測，免金鑰；每 10 分鐘一次，約 12 分鐘後就有）
      只抓第 13 頻道（10.4 微米）全球十段中的第 3、4 段，涵蓋約北緯 0.5–33 度，一次約 5 MB。
      網頁上原本的雲圖是氣象廳做好的圖片（最細約 5 公里）；這裡是原始數值，2 公里，所以可以算溫度、降溫速率和雲的移動。
格式：Himawari Standard Data（日本氣象衛星中心使用者手冊），標頭 11 塊，之後是一格 2 位元組的計數值。
"""
import bz2
import struct
from datetime import datetime, timedelta, timezone

import numpy as np

URL = 'https://noaa-himawari9.s3.amazonaws.com/AHI-L1b-FLDK/{t:%Y/%m/%d/%H%M}/HS_H09_{t:%Y%m%d_%H%M}_B{b:02d}_FLDK_R20_S{s:02d}10.DAT.bz2'
SEG = (3, 4)
#  輸出網格：東經 112–131、北緯 14.5–31.5，每格 0.02 度（約 2 公里）；第一列在最北邊
BOX, RES = (112.0, 14.5, 131.0, 31.5), .02
NX, NY = round((BOX[2] - BOX[0]) / RES), round((BOX[3] - BOX[1]) / RES)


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


def grid(raw):
    """各段的原始檔（已解壓）→ (觀測時間 UTC, 雲頂溫度網格 K)；雙線性內插"""
    parts, H = [], None
    for b in raw:
        h = header(b)
        if h['comp'] or h['bits'] != 16:
            raise ValueError('不支援壓縮的 HSD')
        parts.append((h['first'], np.frombuffer(b, '<u2', h['nc'] * h['nl'], h['at']).reshape(h['nl'], h['nc'])))
        H = H or h
    parts.sort(key=lambda v: v[0])
    T = temp(H, np.concatenate([v for _, v in parts]).astype(float))
    key = (H['lon0'], H['coff'], parts[0][0])
    if key not in _IX:
        lon, lat = np.meshgrid(BOX[0] + (np.arange(NX) + .5) * RES, BOX[3] - (np.arange(NY) + .5) * RES)
        c, l = index(H, lon, lat)
        _IX[key] = (c - 1).ravel(), (l - parts[0][0]).ravel()
    c, l = _IX[key]
    i, j = np.floor(c).astype(int), np.floor(l).astype(int)
    if i.min() < 0 or j.min() < 0 or i.max() + 1 >= T.shape[1] or j.max() + 1 >= T.shape[0]:
        raise ValueError('輸出範圍超出抓到的段落')
    f, g = c - i, l - j
    v = (T[j, i] * (1 - f) + T[j, i + 1] * f) * (1 - g) + (T[j + 1, i] * (1 - f) + T[j + 1, i + 1] * f) * g
    t = datetime(1858, 11, 17, tzinfo=timezone.utc) + timedelta(days=H['start'])
    return t, v.reshape(NY, NX).astype(np.float32)


def slot(t):
    """時間 → 觀測時次（10 分鐘整點）"""
    return t.replace(minute=t.minute // 10 * 10, second=0, microsecond=0)


def fetch(t, get, band=13):
    """抓一個時次；還沒上架時 get 會丟出例外"""
    return grid([bz2.decompress(get(URL.format(t=t, b=band, s=s))) for s in SEG])
