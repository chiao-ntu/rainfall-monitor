#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""水氣通量：氣象署 WRF 3 公里（M-A0064）各層的風、溫度、濕度 → live 分支的 now/（由 fetch_qpesums_hourly.py 呼叫，每一報只算一次）

為什麼看水氣通量：臺灣的極端降雨多半是低層又濕又強的風被山擋住、往上抬升造成的，風愈強、水氣愈多、坡愈陡，雨愈大
      （Lin et al. 2001, WAF 16, 633；Xie & Zhang 2012, MWR；Chien et al. 2021, JMSJ）。
算什麼：
  · 整層水氣通量 IVT＝(1/g)∫ q·V dp，1000–300 百帕，單位 kg/(m·s)（Ralph et al. 2019 用它分級大氣河流，250 以上算明顯、750 以上算強）
  · 迎風坡抬升＝近地面約 2 公里的水氣通量往坡上吹的量，換成每小時毫米（Smith 1979 的上坡降雨模式，假設抬升後全部凝結，是上限，不是雨量預報）
  · 立體資料：7 層的風、垂直速度、比濕，給網頁拉剖面用
和 NCDR 的雷達剖面（WISSDOM）不同：那是多部雷達徑向風反演的即時三維風場，沒有開放下載；這裡是氣象署高解析模式的預報，看得到低層水氣，但不是觀測。
地形：Mapzen Terrain Tiles 第 8 層取平均；山裡面低於地面的層不算。
"""
import io
import json
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import numpy as np

import cwa_wrf as W

TPE = timezone(timedelta(hours=8))
BOX, DX = (118.0, 20.5, 123.5, 26.5), .05
NX, NY = 111, 121                                                   # 含邊界；第一列在最南邊
HOURS = (6, 12, 18, 24, 30, 36, 42)
LEV = (1000, 925, 850, 700, 500, 400, 300)
VAR = {'t': (0, 0, 0), 'rh': (0, 1, 1), 'u': (0, 2, 2), 'v': (0, 2, 3), 'w': (0, 2, 9)}
STD = {1000: 110, 925: 760, 850: 1460, 700: 3010, 500: 5570, 400: 7180, 300: 9160}      # 各層大約高度（公尺），用來判斷是不是在地面下、剖面的縱軸
VER = 2                                                             # 圖的畫法改了就加一，不等下一報就會重算
TICK = (250, 500, 750, 1000)                                        # Ralph et al. 2019 的分級界線：網頁畫成等值線
IVT = tuple(range(0, 1251, 10))


def _ramp():
    """水氣專用的色階：同一個青色調，愈強愈亮，在 OKLab 色彩空間內插，亮度一路往上不回頭。
    雨量用藍綠黃紅，水氣如果也用就分不出來；同一色調、只靠亮度分強弱，也比彩虹色不容易看錯（Stauffer et al. 2015, BAMS 96, 203）"""
    A = ((0, '081c29'), (100, '0a2937'), (250, '0f6370'), (500, '14939a'), (750, '5fcdb8'), (1000, 'c6f0cf'), (1250, 'fffbe2'))
    M1 = np.array([[.4122214708, .5363325363, .0514459929], [.2119034982, .6806995451, .1073969566], [.0883024619, .2817188376, .6299787005]])
    M2 = np.array([[.2104542553, .7936177850, -.0040720468], [1.9779984951, -2.4285922050, .4505937099], [.0259040371, .7827717662, -.8086757660]])
    c = np.array([[int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)] for _, h in A])
    lab = np.cbrt(np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4) @ M1.T) @ M2.T
    q = np.stack([np.interp(IVT, [a for a, _ in A], lab[:, k]) for k in range(3)], 1)
    rgb = np.clip((q @ np.linalg.inv(M2).T) ** 3 @ np.linalg.inv(M1).T, 0, 1)
    rgb = np.where(rgb <= .0031308, rgb * 12.92, 1.055 * rgb ** (1 / 2.4) - .055)
    return tuple('%02x%02x%02x' % tuple(int(round(v * 255)) for v in x) for x in rgb)


ICOL = _ramp()
UP = (1, 2, 5, 10, 20, 30, 50)
UCOL = ('fff3c4', 'ffe08a', 'ffc145', 'ff9421', 'f0592a', 'c62828', '7b1040')
BUDGET = 170
#  大範圍（看颱風、鋒面、西南氣流從哪裡把水氣送過來）：氣象署 WRF 15 公里
WURL = 'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Model/M-A0061-{:03d}.grb2'
WBOX, WDX = (105.0, 5.0, 145.0, 40.0), .25
WNX, WNY = 161, 141
G = 9.80665


def humid(t, rh, p):
    """溫度（K）、相對濕度（%）、氣壓（百帕）→ 比濕 kg/kg（Bolton 1980）"""
    e = np.clip(rh, 0, 100) / 100 * 6.112 * np.exp(17.67 * (t - 273.15) / (t - 29.65))
    return .622 * e / (p - .378 * e)


def terrain(get):
    """陸地高度（公尺）→ (NY, NX)；0.05 度方格平均"""
    from PIL import Image
    z, n = 8, 2 ** 8 * 256
    X = lambda lon: (lon + 180) / 360 * n
    Y = lambda lat: (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n
    x0, x1, y0, y1 = int(X(BOX[0] - DX)) // 256, int(X(BOX[2] + DX)) // 256, int(Y(BOX[3] + DX)) // 256, int(Y(BOX[1] - DX)) // 256
    M = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.float32)
    for a in range(x0, x1 + 1):
        for b in range(y0, y1 + 1):
            v = np.asarray(Image.open(io.BytesIO(get(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{a}/{b}.png'))).convert('RGB')).astype(np.float32)
            M[(b - y0) * 256:(b - y0 + 1) * 256, (a - x0) * 256:(a - x0 + 1) * 256] = v[..., 0] * 256 + v[..., 1] + v[..., 2] / 256 - 32768
    M = np.maximum(M, 0)
    lon, lat = BOX[0] + np.arange(NX) * DX, BOX[1] + np.arange(NY) * DX
    out = np.zeros((NY, NX), np.float32)
    k = (np.arange(8) - 3.5) / 8 * DX
    for a in k:
        for b in k:
            i, j = np.clip((X(lon + a) - x0 * 256).astype(int), 0, M.shape[1] - 1), np.clip((Y(lat + b) - y0 * 256).astype(int), 0, M.shape[0] - 1)
            out += M[np.ix_(j, i)] / 64
    return out


def layout(R, url, need=tuple(VAR)):
    """逐欄位讀開頭，找出需要的變數與層 → {(變數, 百帕): (位置, 開頭)}"""
    p, out, seen = 0, {}, []
    for _ in range(200):
        b = R.get(url, p, p + W.HEAD - 1)
        if len(b) < 16:
            break
        m = W.parse_head(b)
        k = (m['disc'], m.get('cat'), m.get('num'))
        seen.append([*k, m.get('hpa')])
        for v, c in VAR.items():
            if v in need and k == c and m.get('hpa') and round(m['hpa']) in LEV:
                out[v, round(m['hpa'])] = (p, m)
        p += m['len']
        if len(out) == len(need) * len(LEV):
            break
    return out, seen


def cube(R, url, L, ij, need=tuple(VAR)):
    """一個預報時刻：只抓臺灣附近那幾列（簡單壓縮的欄位可以從中間讀起）→ {變數: (層, NY, NX)}"""
    i, j = ij
    j0, j1 = int(np.floor(j.min())), int(np.ceil(j.max())) + 1

    def one(k):
        p, m = L[k]
        if time.time() - R.t0 > BUDGET:
            raise TimeoutError('水氣資料讀取超過時間上限')
        g, b = m['grid'], m['bits'] // 8
        if m.get('dt') != 0 or m.get('bm') not in (255, None) or (m['bits'] % 8 and m['bits']) or m['at'] is None:
            raise W.Unsupported('壓縮方式不支援')
        if b == 0:
            f = np.full((j1 - j0 + 1, g['nx']), m['R'] / 10.0 ** m['D'])
        else:
            a = p + m['at'] + j0 * g['nx'] * b
            raw = R.get(url, a, a + (j1 - j0 + 1) * g['nx'] * b - 1)
            f = W.decode({**m, 'nv': (j1 - j0 + 1) * g['nx']}, raw).reshape(-1, g['nx'])
        y, x = j - j0, i
        a, c = np.floor(y).astype(int), np.floor(x).astype(int)
        u, w = y - a, x - c
        return k, ((f[a, c] * (1 - w) + f[a, c + 1] * w) * (1 - u) + (f[a + 1, c] * (1 - w) + f[a + 1, c + 1] * w) * u).astype(np.float32)
    with ThreadPoolExecutor(8) as ex:
        F = dict(ex.map(one, L))
    return {v: np.stack([F[v, p] for p in LEV]) for v in need}


def check(C):
    """單位或欄位判讀錯誤時不輸出"""
    for v, lo, hi in (('t', 180, 330), ('rh', -5, 125), ('u', -110, 110), ('v', -110, 110), ('w', -40, 40)):
        if v not in C:
            continue
        a, b = float(np.nanmin(C[v])), float(np.nanmax(C[v]))
        if a < lo or b > hi:
            raise W.Unsupported(f'{v} 超出合理範圍（{a:.1f}–{b:.1f}）')


def flux(C, H):
    """→ (IVT 東西向, 南北向, 迎風坡抬升 mm/h, 比濕)；低於地面的層不算"""
    P = np.array(LEV, float)
    q = np.stack([humid(C['t'][k], C['rh'][k], p) for k, p in enumerate(P)])
    z = np.array([STD[p] for p in LEV], float)[:, None, None]
    on = (z >= H[None] - 50).astype(float)
    qu, qv = q * C['u'] * on, q * C['v'] * on
    dp = (P[:-1] - P[1:]) * 100
    integ = lambda a: ((a[:-1] + a[1:]) / 2 * dp[:, None, None]).sum(0) / G
    #  近地面 2 公里：依離地高度加權（地面 1，往上 2 公里減到 0）
    w = np.clip(1 - (z - H[None]) / 2000, 0, 1) * on
    w = np.where(w.sum(0) > 0, w, 0) / np.maximum(w.sum(0), 1e-6)
    rho = P[:, None, None] * 100 / (287 * C['t'])
    fu, fv = (rho * qu * w).sum(0), (rho * qv * w).sum(0)            # kg/(m² s)
    gy, gx = np.gradient(H, DX * 110900, axis=0), np.gradient(H, axis=1) / (DX * 111320 * np.cos(np.radians(BOX[1] + np.arange(NY) * DX)))[:, None]
    return integ(qu), integ(qv), np.maximum(fu * gx + fv * gy, 0) * 3600, q


def picture(a, cut, col, box=BOX, dx=DX, k=6):
    """網格 → 放大 6 倍、對齊麥卡托投影的索引色 PNG"""
    import nowcast as N
    ny, nx = a.shape
    lat = N.merc((0, box[1], 0, box[3]), ny * k)
    y, x = np.meshgrid((lat - box[1]) / dx, (np.arange(nx * k) + .5) / (nx * k) * (nx - 1), indexing='ij')
    v = N.sample(a, np.clip(y, 0, ny - 1.001), np.clip(x, 0, nx - 1.001))
    return N.png(np.searchsorted(cut, v, 'right').astype(np.uint8), col)


def run(sha, get, out, meta, old, read):
    """有新的一報才算，算了回 True；失敗時保留上一次的結果"""
    t0 = time.time()
    rng = W.http_get() if get is None else get
    R = W.Reader(rng, t0)
    init = W.parse_head(rng(W.URL.format(HOURS[-1]), 0, W.HEAD - 1))['ref'].replace(tzinfo=timezone.utc)
    if (old or {}).get('init') == init.isoformat() and old.get('v') == VER and not old.get('err'):
        meta['vapor'] = old
        return
    raw = read(sha, 'now/terrain.bin')
    if raw:
        H = np.frombuffer(zlib.decompress(raw), '<i2').reshape(NY, NX).astype(np.float32)
    else:
        import requests
        H = terrain(lambda u: requests.get(u, timeout=30).content)
        out['now/terrain.bin'] = zlib.compress(np.round(H).astype('<i2').tobytes(), 9)
    with ThreadPoolExecutor(len(HOURS)) as ex:                      # 白天會多輻射欄位，各檔位置不同，每一檔都要自己找
        A = list(ex.map(lambda h: layout(R, W.URL.format(h)), HOURS))
    for h, (L, seen) in zip(HOURS, A):
        if len(L) != len(VAR) * len(LEV):
            raise W.Unsupported(f'{h:03d} 檔欄位不齊（{len(L)}/{len(VAR) * len(LEV)}）：{sorted({s[3] for s in seen if s[3]})}')
        if {m['ref'].replace(tzinfo=timezone.utc) for _, m in L.values()} != {init}:
            raise W.Unsupported('檔案正在更新，下一輪再抓')
    lon, lat = np.meshgrid(BOX[0] + np.arange(NX) * DX, BOX[1] + np.arange(NY) * DX)
    ij = W.grid_index(next(iter(A[0][0].values()))[1]['grid'], lat, lon)
    steps = []
    for h, (L, _) in zip(HOURS, A):
        C = cube(R, W.URL.format(h), L, ij)
        check(C)
        iu, iv, up, q = flux(C, H)
        k = (init + timedelta(hours=h)).astimezone(TPE).strftime('%Y%m%d%H')
        out[f'now/v{k}.png'] = picture(np.hypot(iu, iv), IVT, ICOL)
        out[f'now/u{k}.png'] = picture(up, UP, UCOL)
        i8 = lambda a, s: np.clip(np.round(a * s), -127, 127).astype(np.int8)
        body = np.stack([np.clip(np.round(q * 1e4), 0, 255).astype(np.uint8).view(np.int8), i8(C['u'], 1.5), i8(C['v'], 1.5), i8(C['w'], 25)])      # 比濕 0.1 g/kg、風 2/3 m/s、垂直速度 4 cm/s
        ar = np.stack([iu, iv])[:, ::4, ::4].round().astype('<i2')      # 0.2 度一點，給網頁畫流動
        out[f'now/x{k}.bin'] = zlib.compress(ar.tobytes() + body.tobytes(), 9)
        steps.append([k, round(float(np.hypot(iu, iv)[(H > 5)].max())), round(float(up.max()))])
    meta['vapor'] = {'v': VER, 'tick': TICK, 'init': init.isoformat(), 'step': steps, 'box': BOX, 'nx': NX, 'ny': NY, 'lev': LEV, 'z': [STD[p] for p in LEV], 'arrow': [len(range(0, NY, 4)), len(range(0, NX, 4))], 'ivt': IVT, 'icol': ICOL, 'up': UP, 'ucol': UCOL}
    print(f'    水氣通量：{init:%m-%d %H}Z 起報，{len(steps)} 個時刻，最大 {max(s[1] for s in steps)} kg/(m·s)，{time.time() - t0:.0f} 秒')
    return True


def widen(get, out, V):
    """大範圍的整層水氣通量；V＝meta['vapor']，結果放在 V['wide']"""
    t0, old, need = time.time(), V.get('wide') or {}, ('t', 'rh', 'u', 'v')
    rng = W.http_get() if get is None else get
    R = W.Reader(rng, t0)
    init = W.parse_head(rng(WURL.format(HOURS[-1]), 0, W.HEAD - 1))['ref'].replace(tzinfo=timezone.utc)
    if old.get('init') == init.isoformat() and old.get('v') == VER and not old.get('err'):
        return
    with ThreadPoolExecutor(len(HOURS)) as ex:
        A = list(ex.map(lambda h: layout(R, WURL.format(h), need), HOURS))
    for h, (L, seen) in zip(HOURS, A):
        if len(L) != len(need) * len(LEV):
            raise W.Unsupported(f'{h:03d} 檔欄位不齊（{len(L)}/{len(need) * len(LEV)}）：{sorted({s[3] for s in seen if s[3]})}')
        if {m['ref'].replace(tzinfo=timezone.utc) for _, m in L.values()} != {init}:
            raise W.Unsupported('檔案正在更新，下一輪再抓')
    lon, lat = np.meshgrid(WBOX[0] + np.arange(WNX) * WDX, WBOX[1] + np.arange(WNY) * WDX)
    ij = W.grid_index(next(iter(A[0][0].values()))[1]['grid'], lat, lon)
    P, steps = np.array(LEV, float), []
    dp = (P[:-1] - P[1:])[:, None, None] * 100
    for h, (L, _) in zip(HOURS, A):
        C = cube(R, WURL.format(h), L, ij, need)
        check(C)
        q = np.stack([humid(C['t'][k], C['rh'][k], p) for k, p in enumerate(P)])
        iu, iv = (((a[:-1] + a[1:]) / 2 * dp).sum(0) / G for a in (q * C['u'], q * C['v']))
        k = (init + timedelta(hours=h)).astimezone(TPE).strftime('%Y%m%d%H')
        out[f'now/i{k}.png'] = picture(np.hypot(iu, iv), IVT, ICOL, WBOX, WDX, 4)
        out[f'now/a{k}.bin'] = zlib.compress(np.stack([iu, iv])[:, ::2, ::2].round().astype('<i2').tobytes(), 9)      # 0.5 度一點，給網頁畫流動
        steps.append([k, round(float(np.hypot(iu, iv).max()))])
    V['wide'] = {'v': VER, 'init': init.isoformat(), 'step': steps, 'box': WBOX, 'arrow': [len(range(0, WNY, 2)), len(range(0, WNX, 2))], 'dx': WDX * 2}
    print(f'    大範圍水氣通量：{init:%m-%d %H}Z 起報，{len(steps)} 個時刻，{time.time() - t0:.0f} 秒')
    return True


# ── 離地 10 公尺的風：海陸連續的格點，給網頁畫風場 ──────────────────
#  網頁原本用 368 個鄉鎮市區的預報內插，海上沒有資料，流線又疏又亂。這裡直接用氣象署模式：
#  臺灣附近 3 公里（取 0.05 度）、外圍 15 公里（取 0.25 度），0–84 小時每 6 小時一張。東西向、南北向各一位元組，0.5 m/s 一級
W10H, W10V, W10S = tuple(range(0, 85, 6)), 1, 2


def _find10(R, url):
    """→ {'u': (位置, 開頭), 'v': …}：風的東西、南北分量，離地 10 公尺"""
    p, out = 0, {}
    for _ in range(200):
        b = R.get(url, p, p + W.HEAD - 1)
        if len(b) < 16:
            break
        m = W.parse_head(b)
        if m['disc'] == 0 and m.get('cat') == 2 and m.get('num') in (2, 3) and m.get('hag') is not None and abs(m['hag'] - 10) < .5:
            out['uv'[m['num'] - 2]] = (p, m)
            if len(out) == 2:
                break
        p += m['len']
    return out


def _field(R, url, pm, ij):
    p, m = pm
    i, j = ij
    g, b = m['grid'], m['bits'] // 8
    if m.get('dt') != 0 or m.get('bm') not in (255, None) or (m['bits'] % 8 and m['bits']) or m['at'] is None:
        raise W.Unsupported('壓縮方式不支援')
    j0, j1 = int(np.floor(j.min())), int(np.ceil(j.max())) + 1
    if b == 0:
        f = np.full((j1 - j0 + 1, g['nx']), m['R'] / 10.0 ** m['D'])
    else:
        a = p + m['at'] + j0 * g['nx'] * b
        f = W.decode({**m, 'nv': (j1 - j0 + 1) * g['nx']}, R.get(url, a, a + (j1 - j0 + 1) * g['nx'] * b - 1)).reshape(-1, g['nx'])
    y, x = j - j0, i
    a, c = np.floor(y).astype(int), np.floor(x).astype(int)
    u, w = y - a, x - c
    return (f[a, c] * (1 - w) + f[a, c + 1] * w) * (1 - u) + (f[a + 1, c] * (1 - w) + f[a + 1, c + 1] * w) * u


def wind10(get, out, old):
    """→ meta['wind']；同一報不重算。兩個範圍各自更新，一個失敗不影響另一個"""
    t0, old = time.time(), old or {}
    rng = W.http_get() if get is None else get
    res = {'v': W10V, 's': W10S}
    for tag, base, box, dx, nx, ny in (('f', W.URL, BOX, DX, NX, NY), ('w', WURL, WBOX, WDX, WNX, WNY)):
        q = old.get(tag) or {}
        try:
            R = W.Reader(rng, t0)
            init = W.parse_head(rng(base.format(W10H[-1]), 0, W.HEAD - 1))['ref'].replace(tzinfo=timezone.utc)
            if q.get('init') == init.isoformat() and old.get('v') == W10V:
                res[tag] = q
                continue
            with ThreadPoolExecutor(len(W10H)) as ex:
                A = list(ex.map(lambda h: _find10(R, base.format(h)), W10H))
            if any(len(L) != 2 for L in A):
                raise W.Unsupported(f'10 公尺風的欄位不齊：{[h for h, L in zip(W10H, A) if len(L) != 2]}')
            if {m['ref'].replace(tzinfo=timezone.utc) for L in A for _, m in L.values()} != {init}:
                raise W.Unsupported('檔案正在更新，下一輪再抓')
            lon, lat = np.meshgrid(box[0] + np.arange(nx) * dx, box[1] + np.arange(ny) * dx)
            ij = W.grid_index(A[0]['u'][1]['grid'], lat, lon)

            def one(hl):
                h, L = hl
                f = np.stack([_field(R, base.format(h), L[c], ij) for c in 'uv'])
                if not np.isfinite(f).all() or np.abs(f).max() > 100:
                    raise W.Unsupported(f'風速超出合理範圍（{np.abs(f).max():.0f} m/s）')
                return h, f
            with ThreadPoolExecutor(4) as ex:
                D = list(ex.map(one, zip(W10H, A)))
            new, step = {}, []
            for h, f in D:
                k = (init + timedelta(hours=h)).astimezone(TPE).strftime('%Y%m%d%H')
                new[f'now/b{tag}{k}.bin'] = zlib.compress(np.clip(np.round(f * W10S), -127, 127).astype(np.int8).tobytes(), 9)
                step.append([k, round(float(np.hypot(*f).max()), 1)])
            out.update(new)
            res[tag] = {'init': init.isoformat(), 'step': step, 'box': box, 'dx': dx, 'nx': nx, 'ny': ny}
            print(f"    10 公尺風（{'3' if tag == 'f' else '15'} 公里）：{init:%m-%d %H}Z 起報，{len(step)} 個時刻，最大 {max(s[1] for s in step)} m/s，{time.time() - t0:.0f} 秒")
        except Exception as e:
            res[tag] = {**q, 'err': f'{type(e).__name__} {str(e)[:140]}'}
            print(f"    10 公尺風略過（{tag}）：{res[tag]['err']}")
    return res
