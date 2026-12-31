#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""全臺建物輪廓與高度（FlatGeobuf）→ bld/{縣市代碼}.bin、bld/town.json：給影響建物（impact.js）與 3D 檢視（view3d.js）使用

來源：taiwan_buildings_merged.fgb、taiwan_parts.fgb（由人工取得，不放進儲存庫）
      輪廓與高度以 3D-GloBFP 為主（Che et al. 2024, ESSD 16, 5357；CC BY 4.0），OpenStreetMap 補漏（ODbL）。
      3D-GloBFP 的高度是 2020 年由衛星影像推估，原文誤差約 1.9–14.6 公尺：看整片街區可以，看單一棟只能當參考。
執行：python3 bld_pack.py 放兩個 .fgb 的資料夾      （需要 pyogrio、shapely、numpy、pillow；建物資料有更新才要重做）
做法：
  · 疑似雜訊（水面上、海上、孤立的細高建物）不收；沒有高度的收進來，另外標記，畫成 3 公尺。
  · 每一棟標上 24 小時 200、350、500、650 毫米時周圍的淹水級別（水利署第三代淹水潛勢圖）：沿外牆往外 5 公尺取樣，取最深的一點。
    建物本身在部分縣市的模擬裡被挖掉，所以看的是牆外的水深；取最深是偏保守的做法（取樣方式對結果的影響見 Bermúdez & Zischg 2018, Nat Hazards 92, 1633）。
    較小雨量會淹的地方，較大雨量一定算會淹（和 flood_pack.py tag、capacity.py 相同）。
  · 每一棟標上是不是在土石流或大規模崩塌的影響範圍內（水保署）。
檔案格式：4 位元組長度 + JSON {"v","z":14,"ext":8192,"zones":[編號…],"t":{"x/y":[起點,長度,棟數]}} + 一塊塊 gzip。
  每塊＝一個第 14 層圖磚，變長整數（varint）：每棟 [旗標, 高度×2, (離地高度×2), (淹水四碼 a+6b+36c+216d), (範圍序號), 頂點數, x0, y0, dx, dy…]
  旗標：1 沒有高度、2 在影響範圍內、4 有離地高度（建物部件）、8 會淹水。x0、y0 是和前一棟第一點的差（zigzag），其餘是和前一點的差。
bld/slope.json：每條土石流潛勢溪流、每處大規模崩塌潛勢區 [影響範圍內棟數, 警戒值, 鄉鎮市區＋村里, 保全戶數, 鄉鎮市區名稱長度, 不重複的棟數]；警戒值取自 data.json，
      由 probe_api_latency.py 每小時 23 分的排程執行  python3 bld_pack.py slope  更新（有變動才重寫）。
bld/list/{縣市代碼}.bin：影響範圍內每一棟的清單（淹水 24 小時 650 毫米會淹 0.3 公尺以上，或在土石流、大規模崩塌影響範圍內），面板的統計、村里彙整和下載都由這份來
      4 位元組長度 + JSON {"n","vill":[[鄉鎮市區, 村里]…],"zones":[編號…]} + gzip（各欄依序排列）：
      村里序號 u16、經度與緯度（十萬分之一度，和前一棟的差，i32）、高度×2 u16（0＝沒有高度資料）、四種雨量的淹水級別 u16（同上）、土石流序號＋1 u16、大規模崩塌序號＋1 u16。
沒有不淹水的樓層：周圍淹 1 公尺以上，而且估計最高樓層的樓地板低於水面（樓高以 3.3 公尺計）。留在家裡往樓上躲的前提是家裡有不會淹到的房間（日本內閣府《避難情報指引》2021 的屋內安全確保條件）。
      ★ 衛星估的高度對矮房子偏低，這個數字是「要先去確認的名單」，不是定論；沒有高度的另外列，不當成有樓上。
bld/town.json：各鄉鎮市區 [棟數, [各雨量的棟數（深度 0.3–0.5、0.5–1、1–2、2–3、3 公尺以上）], 影響最集中的位置, [土石流範圍棟數, 大規模崩塌範圍棟數], 坡地最集中的位置, [各雨量沒有不淹水樓層的棟數], [各雨量淹 1 公尺以上但沒有高度資料的棟數]]
"""
import gzip
import json
import os
import re
import struct
import sys

import base_data as B
import flood_pack as FP
import flood_rain as FR

Z, EXT = 14, 8192
RAIN = (200, 350, 500, 650)
REP = (0, .4, .75, 1.5, 2.5, 3.5)                                 # 各級別的代表深度（公尺）；第 5 級是 3 公尺以上，畫成 3.5
#  統計用的雨量級距：官方情境之間每 50 毫米一級，往上到各延時的上限
STEP = {24: (*range(200, 651, 50), 700, 800, 900, 1000, 1200, 1400, 1500, 1600, 1800, 2000), 12: (*range(200, 401, 50), 500, 600, 800, 1000, 1200, 1500), 6: (*range(150, 351, 50), 400, 500, 600, 800, 1000)}
OUT = 'bld'
DROP = ('water', 'offshore', 'thin_tall')
FLOOR = 3.3


def varint(u, np):
    """無號整數陣列 → (位元組, 每個數的起點)"""
    u = np.asarray(u, np.uint64)
    n = 1 + (u >= 1 << 7).astype(np.int64) + (u >= 1 << 14) + (u >= 1 << 21) + (u >= 1 << 28)
    at = np.concatenate([[0], np.cumsum(n)])
    out = np.zeros(at[-1], np.uint8)
    for k in range(int(n.max(initial=1))):
        m = n > k
        out[at[:-1][m] + k] = ((u[m] >> np.uint64(7 * k)) & np.uint64(127)).astype(np.uint8) | np.where(n[m] > k + 1, 128, 0).astype(np.uint8)
    return out, at


def zz(v, np):
    v = np.asarray(v, np.int64)
    return np.where(v >= 0, 2 * v, -2 * v - 1).astype(np.uint64)


def hilbert(x, y, np, n=13):
    """圖磚內的排列順序：相鄰的建物排在一起，差值小、壓得比較小"""
    x, y, d = x.copy(), y.copy(), np.zeros(len(x), np.int64)
    for s in (1 << i for i in range(n - 1, -1, -1)):
        rx, ry = ((x & s) > 0).astype(np.int64), ((y & s) > 0).astype(np.int64)
        d += s * s * ((3 * rx) ^ ry)
        f = ry == 0
        g = f & (rx == 1)
        x[g], y[g] = s - 1 - (x[g] & (s - 1)), s - 1 - (y[g] & (s - 1))
        x[f], y[f] = y[f].copy(), x[f].copy()
    return d


def load(folder, np):
    """→ (輪廓座標 xy, 起點 at, 高度, 離地高度, 沒有高度, 要不要畫)"""
    import pyogrio
    import shapely
    _, _, g, (h, fl, hp) = pyogrio.raw.read(os.path.join(folder, 'taiwan_buildings_merged.fgb'), columns=['height', 'height_flag', 'has_parts'])
    G, base = shapely.from_wkb(g), np.zeros(len(g))
    fl = np.array([str(v or '') for v in fl])
    k = ~np.isin(fl, DROP)
    G, h, fl, hp, base = G[k], np.asarray(h, float)[k], fl[k], np.asarray(hp)[k] == 1, base[k]
    _, _, g2, (h2, b2, f2) = pyogrio.raw.read(os.path.join(folder, 'taiwan_parts.fgb'), columns=['height', 'min_height', 'height_flag'])
    n1 = len(G)
    G = np.concatenate([G, shapely.from_wkb(g2)])
    h, base = np.concatenate([h, np.asarray(h2, float)]), np.concatenate([base, np.nan_to_num(np.asarray(b2, float))])
    fl = np.concatenate([fl, [str(v or '') for v in f2]])
    no = ~(np.nan_to_num(h) > 0) | (np.nan_to_num(h) > 600)
    show = np.concatenate([~hp, ~np.isin(fl[n1:], DROP) & ~no[n1:]])
    count = np.arange(len(G)) < n1
    P, src = shapely.get_parts(G, return_index=True)
    ok = shapely.get_type_id(P) == 3
    P, src = shapely.get_exterior_ring(P[ok]), src[ok]
    xy, r = shapely.get_coordinates(P, return_index=True)
    return xy, r, src, h, base, no, show, count


def slope():
    """影響範圍的警戒值與保全戶數 → bld/slope.json；沒有變動就不重寫"""
    d, tj = B.rd('data.json'), B.rd(f'{OUT}/town.json')
    nb = tj.get('z') or {}
    A, L, I = d.get('debris_alerts') or {}, d.get('landslide_alerts') or {}, B.rd('impact_geo.json')
    if len(A) < 1000:
        print('3D 坡地：警戒值資料不完整，沿用舊檔')
        return False
    hh = {v['c'] + v['t'] + v['v']: v['hh'] for v in B.rd('risk_vill.json')['v']}
    S, G, out, names = B.rd('debris_geo.json')['streams'], B.rd('landslide_geo.json'), {}, B.rd('town_polys.json')
    for k in {*S, *I['df'], *G, *I['la']}:
        i, a = (S.get(k) or G.get(k) or {}).get('i') or {}, A.get(k) or L.get(k) or {}
        tw = (i.get('County01') or a.get('county') or '') + (i.get('Town01') or a.get('town') or '')
        if tw and tw not in names:                                  # 原始資料有幾筆少了「鄉」字（阿里山、太麻里）
            tw = next((n for n in names if n.startswith(tw)), tw)
        v = i.get('Vill01') or a.get('vill') or a.get('village') or ''
        if tw:
            out[k] = [nb.get(k, 0), round(a.get('alert_adj') or a.get('alert') or 0), tw + v, (i.get('Total_Res') or 0) if k in G else hh.get(tw + v, 0), len(tw)]
    #  第 6 欄：不重複的棟數；同時在幾處範圍內的，只算在警戒值最低（最先達到）的那一處
    for v in out.values():
        v.append(v[0])
    for *ks, n in tj.get('m') or []:
        ks = [k for k in ks if k in out]
        for k in sorted(ks, key=lambda k: (out[k][1] or 9999, k))[1:]:
            out[k][5] -= n
    out = {'z': dict(sorted(out.items()))}
    try:
        if B.rd(f'{OUT}/slope.json') == out:
            return False
    except Exception:
        pass
    B.wr(f'{OUT}/slope.json', out)
    print(f"3D 坡地：{len(out['z'])} 處，沒有警戒值的 {sum(not v[1] for v in out['z'].values())} 處")
    return True


def listing(np, shapely, g):
    """影響範圍內的每一棟 → bld/list/{縣市代碼}.bin"""
    u, tw, name, code, own, lv = g['u'], g['tw'], g['name'], g['code'], g['own'], g['lv']
    Z1, Z2 = np.full(g['nb'], -1), np.full(g['nb'], -1)             # 同一棟的任一個輪廓碰到就算；兩種範圍分開記
    for a, b in ((g['a'][~g['isla'][g['a']]], g['b'][~g['isla'][g['a']]]), (g['a'][g['isla'][g['a']]], g['b'][g['isla'][g['a']]])):
        T = Z1 if len(a) and not g['isla'][a[0]] else Z2
        T[b[::-1]] = a[::-1]
    for T in (Z1, Z2):
        w = np.full(len(g['h']), -1)
        w[own[T >= 0]] = T[T >= 0]
        T[:] = w[own]
    th = g['th']
    k = u[np.any([th[h][u, 0] < FR.NO for h in FR.HS], 0) | (Z1[u] >= 0) | (Z2[u] >= 0)]
    #  村里：在同一個鄉鎮市區裡找，界線外一點點的取最近的
    V, P = [], []
    for c, m in B.rd('villages/index.json')['counties'].items():
        for f in B.rd('villages/' + m['file'])['feats']:
            V.append((c + f['t'], f['v']))
            P.append(shapely.make_valid(shapely.from_geojson(json.dumps({'type': 'MultiPolygon', 'coordinates': [x for x in f['p'] if len(x[0]) >= 4]}))))
    P, vt = np.array(P), np.array([v[0] for v in V])
    vi = np.full(len(k), -1)
    for t in np.unique(tw[k]):
        m, q = np.flatnonzero(tw[k] == t), np.flatnonzero(vt == name[t])
        if len(q):
            i, j = shapely.STRtree(P[q]).query_nearest(g['pt'][k[m]], all_matches=False)
            vi[m[i]] = q[j]
    os.makedirs(os.path.join(B.HERE, OUT, 'list'), exist_ok=True)
    cc, size = np.array([code[t][:5] for t in tw[k]]), 0
    for c in np.unique(cc):
        K = np.flatnonzero(cc == c)
        key = [(name[tw[k[i]]], V[vi[i]][1] if vi[i] >= 0 else '') for i in K]
        names = sorted(set(key), key=lambda x: (code[name.index(x[0])], x[1]))
        n_ = np.array([{x: i for i, x in enumerate(names)}[x] for x in key])
        lo, la = np.rint(g['ll'][k[K]] * 1e5).astype(np.int64).T
        o = np.lexsort((lo, la // 200, n_))
        K, n_, lo, la = K[o], n_[o], lo[o], la[o]
        zs = np.unique(np.concatenate([Z1[k[K]], Z2[k[K]]]))
        zs = zs[zs >= 0]
        ix = lambda T: np.where(T[k[K]] >= 0, np.searchsorted(zs, T[k[K]]) + 1, 0)
        hu = np.where(g['no'][own[k[K]]], 0, np.clip(np.rint(np.nan_to_num(g['h'][own[k[K]]]) * 2), 1, 1200))
        col = [(n_, '<u2'), (np.diff(lo, prepend=0), '<i4'), (np.diff(la, prepend=0), '<i4'), (hu, '<u2'), (lv[k[K]] @ np.array([1, 6, 36, 216]), '<u2'), (ix(Z1), '<u2'), (ix(Z2), '<u2'), *((th[h][k[K], d], 'u1') for h in FR.HS for d in range(5))]
        z = gzip.compress(b''.join(np.asarray(v).astype(t).tobytes() for v, t in col), 9, mtime=0)
        J = json.dumps({'n': len(K), 'vill': names, 'zones': [g['zid'][i] for i in zs]}, ensure_ascii=False, separators=(',', ':')).encode()
        with open(os.path.join(B.HERE, OUT, 'list', f'{c}.bin'), 'wb') as f:
            f.write(struct.pack('<I', len(J)) + J + z)
        size += len(z) + len(J)
    print(f'影響範圍內的建物清單 {len(k):,} 棟，找不到村里的 {(vi < 0).sum()} 棟，{size / 1e6:.2f} MB')


def main(folder):
    import numpy as np
    import shapely
    xy, r, src, h, base, no, show, count = load(folder, np)
    n0 = len(h)
    #  投影到第 14 層圖磚、每塊 8192 格（約 0.27 公尺），去掉重複與共線的點
    S = EXT * 2 ** Z
    px = np.stack([(xy[:, 0] + 180) / 360 * S, (1 - np.arcsinh(np.tan(np.radians(xy[:, 1]))) / np.pi) / 2 * S], 1)
    q = np.rint(px).astype(np.int64)
    del xy, px
    k = np.r_[True, (r[1:] != r[:-1]) | (q[1:] != q[:-1]).any(1)]
    q, r = q[k], r[k]
    for _ in range(2):                                             # 頭尾同一點只留一個；再去掉幾乎在同一直線上的點
        st = np.flatnonzero(np.r_[True, r[1:] != r[:-1]])
        en = np.r_[st[1:], len(r)] - 1
        k = np.ones(len(r), bool)
        k[en[(q[st] == q[en]).all(1) & (en > st)]] = False
        q, r = q[k], r[k]
        st = np.flatnonzero(np.r_[True, r[1:] != r[:-1]])
        n = np.diff(np.r_[st, len(r)])
        i = np.arange(len(r))
        s, m = np.repeat(st, n), np.repeat(n, n)
        a, b = q[s + (i - s - 1) % m], q[s + (i - s + 1) % m]
        d1, d2 = q - a, b - q
        cr = np.abs(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]) / np.maximum(np.hypot(*(b - a).T), 1e-9)
        k = (cr > .7) | ((i - s) % 2 == 0) | (m <= 4)              # 一次最多去掉一半，避免相鄰的點一起不見
        q, r = q[k], r[k]
    st = np.flatnonzero(np.r_[True, r[1:] != r[:-1]])
    n = np.diff(np.r_[st, len(r)])
    x1, y1 = q[:, 0], q[:, 1]
    nx = np.where(np.r_[r[1:] == r[:-1], False], np.arange(len(r)) + 1, np.repeat(st, n))
    area = np.add.reduceat(x1 * y1[nx] - x1[nx] * y1, st) / 2
    keep = (n >= 3) & (np.abs(area) > 100)                         # 約 7 平方公尺以下不收
    R = r[st]                                                       # 每個輪廓對應哪一個原始 ring
    kv = np.repeat(keep, n)
    flip = np.repeat(area < 0, n)[kv]
    q, n, own, area = q[kv], n[keep], src[R[keep]], area[keep]
    st = np.r_[0, np.cumsum(n)[:-1]]
    s, m, i = np.repeat(st, n), np.repeat(n, n), np.arange(len(q))
    q = q[np.where(flip, s + (m - 1 - (i - s)), i)]                # 統一方向
    nb = len(n)
    bid = np.repeat(np.arange(nb), n)
    cx, cy = np.add.reduceat(q[:, 0], st) / n, np.add.reduceat(q[:, 1], st) / n
    ll = lambda X, Y: np.stack([np.asarray(X) / S * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * np.asarray(Y) / S))))], 1)
    print(f'輪廓 {nb:,} 個、頂點 {len(q):,} 個（原始 {n0:,} 棟）')
    #  淹水：沿外牆往外 5 公尺（頂點與邊的中點）
    nx = np.where(i + 1 < s + m, i + 1, s)
    e = (q[nx] - q).astype(float)
    L = np.maximum(np.hypot(*e.T), 1e-9)
    N = np.stack([e[:, 1], -e[:, 0]], 1) / L[:, None]             # 方向統一後的外法線
    mid = (q[nx] + q) / 2
    c = np.stack([cx, cy], 1)[bid]
    out5 = 5 / (40075016.7 * np.cos(np.radians(23.7)) / S)
    if np.mean(((mid + N) - c)[:, 0] * N[:, 0] + ((mid + N) - c)[:, 1] * N[:, 1] > 0) < .5:
        N = -N
    v = (q - c)
    v = v / np.maximum(np.hypot(*v.T), 1e-9)[:, None]
    A, B_ = ll(*(mid + N * out5).T), ll(*(q + v * out5).T)
    #  每一棟周圍「下到多少毫米，水深就到各深度」：外牆外各點與中心取最早的（flood_rain.py）；四種官方雨量的級別由它換算
    del e, L, N, mid, c, v, nx, s, m                                 # 頂點有九百萬個，用完就放掉，8 GB 記憶體才夠
    TH = {}
    for hr in FR.HS:
        D = FR.Thr(hr)
        TH[hr] = np.minimum(np.minimum.reduceat(np.minimum(D.many(A), D.many(B_)), st, axis=0), D.many(ll(cx, cy)))
    D = FR.Thr(24)
    lv = np.stack([D.cls(TH[24], mm) for mm in RAIN], 1).astype(np.uint8)
    #  所在鄉鎮市區、坡地影響範圍
    F = B.rd('town_moi.geojson')['features']
    name = [f['properties']['COUNTYNAME'] + f['properties']['TOWNNAME'] for f in F]
    code = [f['properties']['TOWNCODE'] for f in F]
    T = shapely.STRtree(shapely.from_geojson([json.dumps(f['geometry']) for f in F]))
    pt = shapely.points(ll(cx, cy))
    tw = np.full(nb, -1)
    a, b = T.query(pt, predicate='intersects')
    tw[a] = b
    miss = np.flatnonzero(tw < 0)
    a, b = T.query_nearest(pt[miss], max_distance=.02)             # 海邊、河口等在界線外一點點的
    tw[miss[a]] = b
    I = B.rd('impact_geo.json')
    zid, zp = [], []
    for kind in ('df', 'la'):
        for key, rings in I[kind].items():
            g = shapely.make_valid(shapely.union_all([shapely.make_valid(shapely.polygons(x)) for x in rings if len(x) >= 4]))
            if not shapely.is_empty(g):
                zid.append(key), zp.append(g)
    poly = shapely.polygons(shapely.linearrings(np.concatenate([ll(*q.T), ll(*q[st].T)])[np.argsort(np.r_[bid, np.arange(nb)], kind='stable')], indices=np.sort(np.r_[bid, np.arange(nb)], kind='stable')))
    zn, zone2 = np.full(nb, -1), np.zeros((nb, 2), bool)
    za, zb_ = a, b = shapely.STRtree(poly).query(zp, predicate='intersects')
    isla = np.array([k in I['la'] for k in zid])
    zone2[b[~isla[a]], 0] = True
    zone2[b[isla[a]], 1] = True
    zn[b[::-1]] = a[::-1]                                           # 同時在兩種範圍內時記土石流
    #  統計：一棟建物拆成好幾個輪廓的只算一次
    cnt = count[own] & (tw >= 0)
    deep = TH[24].astype(int).sum(1)                                 # 同一棟的幾個輪廓取淹得最深的
    order = np.lexsort((deep, own))
    first = np.zeros(nb, bool)
    first[order[np.r_[True, own[order][1:] != own[order][:-1]]]] = True
    u = np.flatnonzero(cnt & first)
    rep = np.array(REP)[lv[u]]
    stat = {}
    cls = lambda d: np.searchsorted([.3, .5, 1, 2, 3], d, 'right')
    H, NF, UK = [], [], []
    hh_, nk = np.clip(np.rint(np.nan_to_num(h[own[u]]) * 2), 1, 1200) / 2, no[own[u]]      # 和清單、圖磚存的高度取相同的精度（0.5 公尺），棟數才對得上
    top = (np.maximum(np.rint(hh_ / FLOOR), 1) - 1) * FLOOR        # 估計最高樓層的樓地板高度
    for hr in FR.HS:
        D = FR.Thr(hr)
        for R_ in STEP[hr]:
            c_ = D.cls(TH[hr][u], R_)
            H.append(np.stack([np.bincount(tw[u], c_ == q_, len(name)) for q_ in range(1, 6)], 1).astype(int))
            if hr == 24:
                d = D.depth(TH[hr][u], R_)
                NF.append(np.bincount(tw[u], (d >= 1) & ~nk & (top < d), len(name)).astype(int))
                UK.append(np.bincount(tw[u], (d >= 1) & nk, len(name)).astype(int))
    tot = np.bincount(tw[u], minlength=len(name))
    zc = np.stack([np.bincount(tw[u], zone2[u, k], len(name)) for k in (0, 1)], 1).astype(int)

    def spot(w):
        """受影響最集中的地方：500 公尺方格加總（含周圍八格的四分之一），取最大那一格裡的加權中心"""
        out = [None] * len(name)
        g = 500 / (40075016.7 * np.cos(np.radians(23.7)) / S)
        for t in np.unique(tw[u][w > 0]):
            k = (tw[u] == t) & (w > 0)
            X, Y, W = cx[u][k], cy[u][k], w[k]
            gx, gy = (X // g).astype(int), (Y // g).astype(int)
            M = np.zeros((np.ptp(gy) + 3, np.ptp(gx) + 3))
            np.add.at(M, (gy - gy.min() + 1, gx - gx.min() + 1), W)
            Q = M.copy()
            for a_ in (-1, 0, 1):
                for b_ in (-1, 0, 1):
                    if a_ or b_:
                        Q += np.roll(M, (a_, b_), (0, 1)) / 4
            p = np.unravel_index(np.argmax(np.where(M > 0, Q, 0)), M.shape)
            z = (gy - gy.min() + 1 == p[0]) & (gx - gx.min() + 1 == p[1])
            out[t] = [round(float(v), 5) for v in ll([np.average(X[z], weights=W[z])], [np.average(Y[z], weights=W[z])])[0]]
        return out
    s1, s2 = spot(rep[:, 2]), spot(zone2[u].any(1).astype(float))
    for t in range(len(name)):
        if tot[t]:
            stat[name[t]] = [int(tot[t]), [H[j][t].tolist() for j in range(len(H))], s1[t], zc[t].tolist(), s2[t], [int(a[t]) for a in NF], [int(a[t]) for a in UK]]
    listing(np, shapely, dict(u=u, tw=tw, name=name, code=code, pt=pt, lv=lv, th=TH, h=h, no=no, own=own, a=za, b=zb_, isla=isla, zid=zid, nb=nb, ll=ll(cx, cy)))
    #  打包
    d = show[own]
    X0, Y0 = q[st, 0], q[st, 1]
    tx, ty = (cx // EXT).astype(np.int64), (cy // EXT).astype(np.int64)
    cty = np.array([int(code[t][:5]) if t >= 0 else 0 for t in tw])
    kk = np.flatnonzero(d & (cty > 0))
    hb = hilbert((np.clip(cx - tx * EXT, 0, EXT - 1)).astype(np.int64), (np.clip(cy - ty * EXT, 0, EXT - 1)).astype(np.int64), np)
    kk = kk[np.lexsort((hb[kk], ty[kk], tx[kk], cty[kk]))]
    hu, bu = np.where(no[own], 6, np.clip(np.rint(np.nan_to_num(h[own]) * 2), 2, 1200)).astype(int), np.rint(base[own] * 2).astype(int)
    fz, fm, fd = zn >= 0, bu > 0, lv[:, 3] > 0
    os.makedirs(os.path.join(B.HERE, OUT), exist_ok=True)
    size = 0
    for cc in np.unique(cty[kk]):
        K = kk[cty[kk] == cc]
        zs = np.unique(zn[K][fz[K]])
        cn = 3 + fz[K] + fm[K] + fd[K] + 2 * n[K]
        at = np.r_[0, np.cumsum(cn)]
        tok = np.zeros(at[-1], np.uint64)
        p = at[:-1].copy()
        tok[p] = no[own[K]] + 2 * fz[K] + 4 * fm[K] + 8 * fd[K]
        tok[p + 1] = hu[K]
        p += 2
        tok[p[fm[K]]] = bu[K][fm[K]]
        p += fm[K]
        tok[p[fd[K]]] = (lv[K] @ np.array([1, 6, 36, 216]))[fd[K]]
        p += fd[K]
        tok[p[fz[K]]] = np.searchsorted(zs, zn[K][fz[K]])
        p += fz[K]
        tok[p] = n[K]
        p += 1
        tk = tx[K] * (1 << 20) + ty[K]
        new = np.r_[True, tk[1:] != tk[:-1]]
        px_, py_ = np.r_[0, X0[K][:-1]], np.r_[0, Y0[K][:-1]]
        px_[new], py_[new] = tx[K][new] * EXT, ty[K][new] * EXT
        tok[p], tok[p + 1] = zz(X0[K] - px_, np), zz(Y0[K] - py_, np)
        m_ = n[K] - 1
        j = np.arange(m_.sum()) - np.repeat(np.r_[0, np.cumsum(m_)[:-1]], m_)
        v = np.repeat(st[K], m_) + j + 1
        w = np.repeat(p + 2, m_) + 2 * j
        tok[w], tok[w + 1] = zz(q[v, 0] - q[v - 1, 0], np), zz(q[v, 1] - q[v - 1, 1], np)
        by, bt = varint(tok, np)
        f0 = np.r_[np.flatnonzero(new), len(K)]
        head, body, off = {}, [], 0
        for a, b in zip(f0[:-1], f0[1:]):
            z = gzip.compress(by[bt[at[a]]:bt[at[b]]].tobytes(), 9, mtime=0)
            head[f'{tx[K[a]]}/{ty[K[a]]}'] = [off, len(z), int(b - a)]
            body.append(z)
            off += len(z)
        J = json.dumps({'v': 1, 'z': Z, 'ext': EXT, 'zones': [zid[k] for k in zs], 't': head}, ensure_ascii=False, separators=(',', ':')).encode()
        with open(os.path.join(B.HERE, OUT, f'{cc}.bin'), 'wb') as f:
            f.write(struct.pack('<I', len(J)) + J + b''.join(body))
        size += off
        print(f'  {cc} {name[tw[K[0]]][:3]} {len(K):,} 個、{len(head)} 塊、{(off + len(J)) / 1e6:.2f} MB')
    cn = {c_[:5]: nm[:3] for c_, nm in zip(code, name)}
    pr = np.unique(np.stack([za, own[zb_]], 1)[cnt[zb_]], axis=0)
    zb = pr[:, 0]                                                  # 每處影響範圍內有幾棟（同一棟只算一次）
    pr = pr[np.argsort(pr[:, 1], kind='stable')]
    mul = {}                                                       # 同時在兩處以上的：加總時只算在最先達到警戒值的那一處（slope()）
    for g_ in np.split(pr[:, 0], np.flatnonzero(np.diff(pr[:, 1])) + 1):
        if len(g_) > 1:
            k_ = tuple(sorted(zid[i] for i in g_))
            mul[k_] = mul.get(k_, 0) + 1
    B.wr(f'{OUT}/town.json', {'src': '3D-GloBFP（Che et al. 2024）、OpenStreetMap', 'step': {str(k): list(v) for k, v in STEP.items()}, 'c': {nm: c_ for c_, nm in sorted(cn.items())}, 'z': {zid[i]: int(c_) for i, c_ in zip(*np.unique(zb, return_counts=True))}, 'm': [[*k, v] for k, v in sorted(mul.items())], 't': stat})
    slope()
    print(f'合計 {size / 1e6:.1f} MB；24 小時 500 毫米淹水 0.3 公尺以上 {int(H[6].sum()):,} 棟、影響範圍內 {int(zone2[u].any(1).sum()):,} 棟、總數 {int(tot.sum()):,} 棟')


if __name__ == '__main__':
    if len(sys.argv) < 2:
        raise SystemExit(re.search(r'執行：(.*)', __doc__)[1])
    slope() if sys.argv[1] == 'slope' else main(sys.argv[1])
