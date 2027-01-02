#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""街道路網與有名稱的建物外框（由 probe_api_latency.py 的「官方基礎資料」最後呼叫）→ net/road.bin、net/main.bin、net/mark.bin。

給網頁（route.js）算步行、騎車、開車要多久，以及避開災害影響範圍的路線；計算在使用者的裝置上做，出發地與目的地不會傳出去。
  road.bin  全部道路（國道到巷弄、步道），依 z13 圖磚分塊，網頁只抓用得到的那幾塊（HTTP Range）
  main.bin  國道到鄉道，依 z10 分塊，長距離時中間段用這一份
  mark.bin  有名稱的建物、校園、院區外框，讓地標對到正確的那一棟
  exit.json 車站出入口（OpenStreetMap 的 railway=subway_entrance）：臺北捷運以外的系統用它標出入口位置
每一段路標好：等級、單行、橋、隧道、能不能走路／騎車／開車、是否在土石流或大規模崩塌影響範圍、24、12、6 小時各下多少毫米時會淹 0.3 公尺以上（flood_rain.py 的代碼）。
  0.3 公尺：車輛無法安全通行的水深（Pregnolato et al. 2017, Transportation Research Part D 55, 67）。
  橋面不算淹水；隧道不算坡地災害；600 公尺以下的地下道照樣算淹水。
路網來源：OpenStreetMap（ODbL）。都市地區的完整度接近全部（Barrington-Leigh & Millard-Ball 2017, PLoS ONE 12, e0180698）。
還沒抓到完整路網時，先用庫內鄉道以上的道路做一份（full＝0）。每 60 天，或影響範圍、淹水圖資更新時重做。
"""
import array
import json
import math
import os
import re
import struct
import sys
import zlib
from datetime import datetime

import base_data as B
import flood_pack as FP
import flood_rain as FR

VER = 2
OUT, STATE, DAYS = 'net', os.path.join('archive', 'base', 'street.json'), 60
CLS = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'track', 'pedestrian', 'footway', 'steps')
ALIAS = {'road': 'unclassified', 'path': 'footway', 'cycleway': 'footway', 'bridleway': 'footway'}
ONE, TUN, BRI, LINK, NOCAR, NOMOTO, NOFOOT, SLOPE = (1 << i for i in range(8))
EXPY = r'(台)?(61|62|64|65|66|68|72|74|76|78|82|84|86|88|2己|31)([甲乙]?)(;|$)'      # 快速公路：沒有特別註明時，行人與一般機車不能走
Q = 1e5                                    # 座標精度 0.00001 度，約 1 公尺；也是節點的編號方式


def attrs(t):
    """OSM 屬性 → (等級, 旗標, 名稱, 是否反向)；不能通行的回 None"""
    hw = t.get('highway') or ''
    link = hw.endswith('_link')
    hw = ALIAS.get(hw.replace('_link', ''), hw.replace('_link', ''))
    if hw not in CLS or t.get('access') in ('no', 'private') or t.get('area') == 'yes' or t.get('indoor') == 'yes':
        return None
    if t.get('service') in ('driveway', 'parking_aisle', 'drive-through', 'emergency_access') or t.get('footway') in ('sidewalk', 'crossing', 'access_aisle', 'traffic_island'):
        return None
    if re.search('公車專用道|客運專用道|BRT', t.get('name') or '') or t.get('bus') == 'designated' and t.get('motor_vehicle') == 'no':
        return None
    c, f, no = CLS.index(hw), 0, ('no', 'private')
    ow = t.get('oneway') or ''
    mr = t.get('motorroad') == 'yes' or c == 1 and re.match(EXPY, t.get('ref') or '') and t.get('motorcycle') not in ('yes', 'designated')
    rev = ow in ('-1', 'reverse')
    if rev or ow in ('yes', '1', 'true') or t.get('junction') == 'roundabout' or hw == 'motorway' and ow != 'no':
        f |= ONE
    f |= TUN * (t.get('tunnel') in ('yes', 'building_passage')) | BRI * bool(t.get('bridge') and t.get('bridge') != 'no') | LINK * link
    if c >= 10 or t.get('motor_vehicle') in no or t.get('vehicle') in no or t.get('motorcar') in no:
        f |= NOCAR
    if f & NOCAR and t.get('motorcycle') not in ('yes', 'designated') or c == 0 or mr or t.get('motorcycle') in no:
        f |= NOMOTO
    if c == 0 or mr or t.get('foot') in no:
        f |= NOFOOT
    zh = B.n_(re.match(r'[^(（;]*', t.get('name:zh') or t.get('name') or '')[0])
    ref = (t.get('ref') or '').split(';')[0].strip()
    ref = f'國道{ref}號' if c == 0 and ref.isdigit() else f'台{ref}線' if c in (1, 2) and re.match(r'\d', ref) else ''
    return c, f, zh if not ref or zh == ref or ref[1:-1] in zh and c == 0 else f'{ref} {zh}'.strip(), rev


KIND = (('sch', 'amenity', ('school', 'university', 'college', 'kindergarten')), ('hosp', 'amenity', ('hospital', 'clinic')), ('hosp', 'healthcare', ('hospital',)), ('gov', 'amenity', ('townhall', 'courthouse', 'post_office', 'community_centre', 'public_building')), ('gov', 'office', ('government',)),
        ('pol', 'amenity', ('police',)), ('fire', 'amenity', ('fire_station',)), ('care', 'amenity', ('nursing_home', 'social_facility')), ('sta', 'railway', ('station', 'halt')), ('sta', 'public_transport', ('station',)), ('air', 'aeroway', ('terminal', 'aerodrome')),
        ('god', 'amenity', ('place_of_worship',)), ('shop', 'amenity', ('marketplace',)), ('shop', 'shop', ('mall', 'department_store', 'supermarket', 'wholesale')), ('cult', 'amenity', ('library', 'theatre', 'arts_centre', 'conference_centre')), ('cult', 'tourism', ('museum', 'gallery', 'attraction')),
        ('hotel', 'tourism', ('hotel', 'hostel', 'guest_house')), ('sport', 'leisure', ('stadium', 'sports_centre', 'sports_hall')), ('park', 'leisure', ('park',)))


def kind(t):
    if t.get('location') == 'underground' or (t.get('layer') or '').startswith('-'):      # 地下車站、地下街不是看得到的建物
        return ''
    for k, a, v in KIND:
        if t.get(a) in v:
            return k
    return 'bld' if t.get('building') and t.get('building') != 'no' else ''


def parse(path):
    """→ (道路屬性 [(等級, 旗標, 名稱)], 每條的點數, 座標一維陣列, 地標 [(類別, 名稱, [[經度, 緯度]…], 外形)], 車站出入口 [[經度, 緯度, 編號]…])"""
    import osmium
    W, n, xy, M, X = [], array.array('i'), array.array('d'), [], []
    for o in osmium.FileProcessor(path).with_locations().with_areas(osmium.filter.KeyFilter('name')).with_filter(osmium.filter.KeyFilter('highway', 'name', 'railway')):
        t = o.tags
        if o.is_way():
            a = attrs(t) if 'highway' in t else None
            if a:
                c = [(q.location.lon, q.location.lat) for q in o.nodes if q.location.valid()]
                if len(c) > 1:
                    if a[3]:
                        c.reverse()
                    W.append(a[:3])
                    n.append(len(c))
                    for p in c:
                        xy.extend(p)
        elif o.is_area():
            k = kind(t)
            if k and (nm := B.n_(t.get('name:zh') or t.get('name'))):
                R = [[(q.lon, q.lat) for q in r] for r in o.outer_rings()]
                if R:                                       # 外框拼不起來的（2026-12-31 整份路網因為一個這樣的區塊做不出來）略過
                    M.append((k, nm, max(R, key=lambda r: abs(FP.ring_km2(r)))))
        elif o.is_node() and t.get('railway') in ('subway_entrance', 'train_station_entrance'):
            r = re.search(r'[A-Z]?\d{1,2}[A-Z]?', t.get('ref') or t.get('name') or '')
            X.append([round(o.location.lon, 6), round(o.location.lat, 6), r[0] if r else ''])
        elif o.is_node() and 'name' in t:
            k = kind(t)
            if k and k != 'bld':
                M.append((k, B.n_(t.get('name:zh') or t.get('name')), [(o.location.lon, o.location.lat)]))
    return W, n, xy, M, X


def local():
    """庫內現有的道路（鄉道以上）→ 與 parse() 相同的格式"""
    W, n, xy = [], array.array('i'), array.array('d')
    for f in ('roads_major.geojson', 'roads_detail.geojson'):
        for x in B.rd(f)['features']:
            p, g = x['properties'], x['geometry']
            c = CLS.index(p['c'])
            a = attrs({'highway': p['c'] + ('_link' if p.get('lk') else ''), 'name': p.get('name') or '', 'ref': str(p.get('ref') or ''), 'oneway': {'F': 'yes', 'T': '-1'}.get(p.get('ow'), ''), 'bridge': 'yes' if p.get('b') else '', 'tunnel': 'yes' if p.get('t') else ''})
            if not a:
                continue
            for q in ([g['coordinates']] if g['type'] == 'LineString' else g['coordinates']):
                if len(q) > 1:
                    W.append(a[:3])
                    n.append(len(q))
                    for v in q[::-1] if a[3] else q:
                        xy.extend(v[:2])
    return W, n, xy, None


def flood_first(np, ax, ay, bx, by, L, skip, D):
    """每一小段沿線（每 12 公尺一點）最早淹到 0.3 公尺的雨量代碼 → (段數, 3)，依 24、12、6 小時；255＝到上限都不會"""
    out = np.full((len(ax), 3), FR.NO, np.uint8)
    k = np.flatnonzero(~skip)
    for s in range(0, len(k), 1500000):
        j = k[s:s + 1500000]
        m = np.minimum(np.ceil(L[j] / 12).astype(int), 60).clip(1)
        i = np.repeat(np.arange(len(j)), m)
        t = (np.arange(len(i)) - np.repeat(np.cumsum(m) - m, m) + .5) / m[i]
        P = np.column_stack([ax[j][i] + (bx[j] - ax[j])[i] * t, ay[j][i] + (by[j] - ay[j])[i] * t])
        for q, h in enumerate(FR.HS):
            v = np.full(len(j), FR.NO, np.uint8)
            np.minimum.at(v, i, D[h].many(P)[:, 0])
            out[j, q] = v
    return out


def edges(W, n, xy, zones, D):
    """在路口、屬性改變處切開 → 每一段一筆（含簡化後的線形）"""
    import numpy as np

    import roads_net as RN
    n, P = np.frombuffer(n, np.int32).astype(np.int64), np.frombuffer(xy, float).reshape(-1, 2)
    P = np.round(P * Q).astype(np.int64)
    C, F = np.array([w[0] for w in W], np.uint8), np.array([w[1] for w in W], np.uint8)
    way = np.repeat(np.arange(len(n)), n)
    i = np.flatnonzero((way[:-1] == way[1:]) & (P[:-1] != P[1:]).any(1))
    a, b, w = P[i], P[i + 1], way[i]
    kx = 111320 * np.cos(np.radians((a[:, 1] + b[:, 1]) / 2 / Q))
    L = np.hypot((a[:, 0] - b[:, 0]) / Q * kx, (a[:, 1] - b[:, 1]) / Q * 110574)
    key = lambda p: p[:, 0] * 10000000 + p[:, 1]
    K, inv = np.unique(np.r_[key(a), key(b)], return_inverse=True)
    u, v = inv[:len(a)], inv[len(a):]
    deg = np.bincount(inv, minlength=len(K))
    fg = F[w]
    if D:
        th = flood_first(np, a[:, 0] / Q, a[:, 1] / Q, b[:, 0] / Q, b[:, 1] / Q, L, (fg & BRI) > 0, D)
        long_tun = (fg & TUN) > 0
        if long_tun.any():                                 # 長隧道不算淹水，600 公尺以下的地下道照算
            wl = np.bincount(w, L, len(n))
            th[long_tun & (wl[w] > 600)] = FR.NO
    else:
        th = np.full((len(a), 3), FR.NO, np.uint8)
    #  在淹水程度明顯不同的地方切開（不會、1000 毫米以上、650、500、350、200 毫米以內）；段內取最早淹到的
    fl = 6 - np.searchsorted(np.array([FR.MM[24].index(m) + 1 for m in (200, 350, 500, 650, 1000)] + [254]), th[:, 0], side='left').astype(np.uint8)
    #  影響範圍：沿用聯外道路分析的判斷（roads_net.Net.hits）
    N = RN.Net.__new__(RN.Net)
    N.np, N.xy, N.u, N.v, N.w = np, np.column_stack([K // 10000000, K % 10000000]) / Q, u, v, w
    N.W = [(None, {'t': 1 if f & TUN else 0}) for f in F]
    sl = N.hits(zones)[1] > 0 if zones else np.zeros(len(a), bool)
    #  很短的一小截（15 公尺內）跟著前後，避免把一條路切得太碎
    run = np.r_[True, (w[1:] != w[:-1]) | (fl[1:] != fl[:-1])]
    g = np.cumsum(run) - 1
    rl, rf, rw = np.bincount(g, L), fl[run], w[run]
    s = np.flatnonzero((rl[1:-1] < 15) & (rw[1:-1] == rw[:-2]) & (rw[1:-1] == rw[2:]) & (rf[:-2] == rf[2:])) + 1
    rf = rf.copy()
    rf[s] = rf[s - 1]
    fl = rf[g]
    cut = np.r_[True, (w[1:] != w[:-1]) | (v[:-1] != u[1:]) | (deg[u[1:]] != 2) | (fl[1:] != fl[:-1]) | (sl[1:] != sl[:-1])]
    e = np.cumsum(cut) - 1
    at = np.flatnonzero(cut)
    ne = len(at)
    E = {'c': C[w[at]], 'f': F[w[at]] | (sl[at] * SLOPE).astype(np.uint8), 'th': np.minimum.reduceat(th, at, axis=0) if len(at) else th, 'L': np.bincount(e, L, ne), 'w': w[at]}
    #  線形：每一段的點＝起點＋各小段的終點；拿掉偏離不到 1.2 公尺的中間點
    m = np.bincount(e, minlength=ne) + 1
    st = np.cumsum(m) - m
    X = np.zeros((m.sum(), 2), np.int64)
    head = np.zeros(len(X), bool)
    head[st] = True
    X[st], X[~head] = a[at], b
    own = np.repeat(np.arange(ne), m)
    for z in range(4):
        end = np.r_[True, own[1:] != own[:-1]] | np.r_[own[1:] != own[:-1], True]
        j = np.flatnonzero(~end & (np.arange(len(X)) % 2 == z % 2))
        if not len(j):
            continue
        p, q, r = X[j - 1], X[j], X[j + 1]
        d = r - p
        t = (((q - p) * d).sum(1) / np.maximum((d * d).sum(1), 1)).clip(0, 1)
        k = np.ones(len(X), bool)
        k[j[np.hypot(*((p + d * t[:, None] - q) * [1.02, 1.106]).T) < 1.2]] = False
        X, own = X[k], own[k]
    E['n'], E['X'] = np.bincount(own, minlength=ne), X
    E['s'] = np.cumsum(E['n']) - E['n']
    return E


def tile_of(np, x, y, z):
    n = 1 << z
    t = np.radians(y / Q)
    return ((x / Q + 180) / 360 * n).astype(np.int64), ((1 - np.arcsinh(np.tan(t)) / math.pi) / 2 * n).astype(np.int64)


def origin(x, y, z):
    """圖磚中心（整數座標），塊內的座標都相對於這一點"""
    n = 1 << z
    return round(((x + .5) / n * 360 - 180) * Q), round(math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + .5) / n)))) * Q)


def pack(E, W, z, pick):
    """→ {圖磚: 壓縮後的內容}。一段路放進起點與終點所在的圖磚，載入任何一塊時路口都是完整的"""
    import numpy as np
    k = np.flatnonzero(pick)
    X, s, n = E['X'], E['s'], E['n']
    A, Z = X[s[k]], X[s[k] + n[k] - 1]
    ta, tb = tile_of(np, A[:, 0], A[:, 1], z), tile_of(np, Z[:, 0], Z[:, 1], z)
    ca, cb = ta[0] * (1 << 20) + ta[1], tb[0] * (1 << 20) + tb[1]
    ids, cells = np.r_[k, k[ca != cb]], np.r_[ca, cb[ca != cb]]
    o = np.argsort(cells, kind='stable')
    T = {}
    for g in np.split(o, np.flatnonzero(np.diff(cells[o])) + 1):
        if not len(g):
            continue
        cell, j = int(cells[g[0]]), ids[g]
        x, y = cell >> 20, cell & ((1 << 20) - 1)
        ox, oy = origin(x, y, z)
        nm, ix, names = {}, [], []
        for i in j:
            t = W[E['w'][i]][2]
            if t and t not in nm:
                nm[t] = len(nm) + 1
                names.append(t)
            ix.append(nm.get(t, 0))
        m = np.minimum(n[j], 255)
        P = np.concatenate([X[s[i]:s[i] + n[i]] if n[i] <= 255 else X[s[i] + np.linspace(0, n[i] - 1, 255).astype(int)] for i in j])
        h = np.cumsum(m) - m
        d = np.diff(P, axis=0, prepend=P[:1])
        keep = np.ones(len(P), bool)
        keep[h] = False
        start = P[h] - [ox, oy]
        i16 = lambda v: np.clip(v, -32768, 32767).astype('<i2').tobytes()
        u8 = lambda v: np.asarray(v).astype(np.uint8).tobytes()
        t = json.dumps(names, ensure_ascii=False, separators=(',', ':')).encode()
        raw = struct.pack('<III', len(j), int(keep.sum()), len(t)) + np.clip(np.round(E['L'][j] * 2), 1, 65535).astype('<u2').tobytes() + np.array(ix, '<u2').tobytes() + i16(start[:, 0]) + i16(start[:, 1]) + i16(d[keep, 0]) + i16(d[keep, 1]) \
            + u8(E['c'][j]) + u8(E['f'][j]) + u8(np.zeros(len(j))) + u8(m) + u8(E['th'][j, 0]) + u8(E['th'][j, 1]) + u8(E['th'][j, 2]) + t
        T[f'{x}/{y}'] = zlib.compress(raw, 9)
    return T


def thin(r, tol=1.5):
    """外框簡化（Douglas–Peucker），回整數座標"""
    p = [(round(x * Q), round(y * Q)) for x, y in r]
    if len(p) < 5:
        return p
    keep, S = {0, len(p) - 1}, [(0, len(p) // 2), (len(p) // 2, len(p) - 1)]
    keep.add(len(p) // 2)
    while S:
        a, b = S.pop()
        (x1, y1), (x2, y2) = p[a], p[b]
        dx, dy, m, k = x2 - x1, y2 - y1, tol, 0
        q = math.hypot(dx, dy) or 1
        for i in range(a + 1, b):
            d = abs(dx * (y1 - p[i][1]) - dy * (x1 - p[i][0])) / q
            if d > m:
                m, k = d, i
        if k:
            keep.add(k)
            S += [(a, k), (k, b)]
    return [p[i] for i in sorted(keep)]


def marks(M, z=13):
    """有名稱的外框 → {圖磚: [[類別, 名稱, 中心, [外框差值]]…]}；同名同位置只留有外框的"""
    import numpy as np
    T, seen = {}, {}
    for k, nm, r in sorted(M, key=lambda m: -len(m[2])):
        p = thin(r)
        cx, cy = round((min(q[0] for q in p) + max(q[0] for q in p)) / 2), round((min(q[1] for q in p) + max(q[1] for q in p)) / 2)
        if any(abs(cx - a) < 200 and abs(cy - b) < 200 for a, b in seen.get(nm, ())):
            continue
        seen.setdefault(nm, []).append((cx, cy))
        x, y = (int(v) for v in tile_of(np, np.float64(cx), np.float64(cy), z))
        d = [] if len(p) < 4 else [v for i, q in enumerate(p[:-1]) for v in (q[0] - (p[i - 1][0] if i else cx), q[1] - (p[i - 1][1] if i else cy))]
        T.setdefault(f'{x}/{y}', []).append([k, nm, cx, cy, d])
    return {k: zlib.compress(json.dumps(v, ensure_ascii=False, separators=(',', ':')).encode(), 9) for k, v in T.items()}


def write(name, T, meta):
    p = os.path.join(B.HERE, OUT, name)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p + '.tmp', 'wb') as f:
        f.write(FP.pack(T, meta))
    os.replace(p + '.tmp', p)
    return os.path.getsize(p)


def sig():
    """影響範圍與淹水圖資的版本"""
    try:
        g = B.rd('impact_geo.json')
        a = '%08x' % zlib.crc32(json.dumps([g.get('df'), g.get('la')], sort_keys=True).encode())      # 看內容不看日期：日期變了、範圍沒變就不必重做
    except Exception:
        a = ''
    try:
        return f"{a} {B.rd('flood/town.json')['ver']} v{VER}"
    except Exception:
        return f'{a} v{VER}'


def build(R, full, now, zones=None, D=None):
    W, n, xy, M = R[:4]
    if zones is None:
        zones = B.Zones().z
    if D is None:
        D = {h: FR.Thr(h) for h in FR.HS}
    E = edges(W, n, xy, zones, D)
    meta = {'v': VER, 'at': now.strftime('%Y-%m-%d'), 'full': int(full), 'src': 'OpenStreetMap'}
    T = pack(E, W, 13, E['c'] >= 0)
    if sum(map(len, T.values())) > 90e6:                      # GitHub 單一檔案上限 100 MB：太大時不放步道
        T = pack(E, W, 13, E['c'] <= 10)
    a, b = write('road.bin', T, {**meta, 'z': 13}), write('main.bin', pack(E, W, 10, E['c'] <= 4), {**meta, 'z': 10})
    if M is not None:
        write('mark.bin', marks(M), {**meta, 'z': 13})
        if len(R[4]) >= 200:
            B.wr(os.path.join(OUT, 'exit.json'), {'at': meta['at'], 'src': 'OpenStreetMap', 'e': R[4]})
    km = lambda q: round(float(E['L'][q].sum()) / 1000)
    print(f"街道路網：{len(E['c']):,} 段、{km(E['c'] >= 0):,} 公里；在影響範圍內 {km((E['f'] & SLOPE) > 0):,} 公里、24 小時 500 毫米會淹 0.3 公尺以上 {km(E['th'][:, 0] <= FR.MM[24].index(500) + 1):,} 公里、1000 毫米 {km(E['th'][:, 0] <= FR.MM[24].index(1000) + 1):,} 公里；檔案 {(a + b) / 1e6:.1f} MB" + (f'；有名稱的建物與院區 {len(M):,} 處' if M is not None else ''))
    return E


def main(argv=()):
    now = datetime.now(B.TPE).replace(tzinfo=None)
    try:
        st = B.rd(STATE)
    except Exception:
        st = {}
    s = sig()
    if '--local' in argv:
        build(local(), 0, now)
        return
    old = (now - datetime.strptime(st['ok'], '%Y-%m-%d')).days if st.get('ok') else 999
    if st.get('sig') == s and old < DAYS and os.path.exists(os.path.join(B.HERE, OUT, 'road.bin')) and '--force' not in argv:
        return
    if st.get('try') == now.strftime('%Y-%m-%d %H')[:13] or st.get('fail', 0) >= 3 and (st.get('try') or '')[:10] == now.strftime('%Y-%m-%d'):
        return                                                    # 失敗時同一天最多試三次
    st['try'] = now.strftime('%Y-%m-%d %H')
    p = next((a for a in argv if a.endswith('.pbf')), '/tmp/taiwan.osm.pbf')
    try:
        if p == '/tmp/taiwan.osm.pbf' or not os.path.exists(p):
            import infra_data as I
            I.osm_file(p)
        R = parse(p)
        if len(R[0]) < (0 if p != '/tmp/taiwan.osm.pbf' else 200000):
            raise RuntimeError(f'道路只有 {len(R[0])} 條')
        build(R, 1, now)
        st.update(ok=now.strftime('%Y-%m-%d'), sig=s, fail=0, ways=len(R[0]), marks=len(R[3]))
        st.pop('err', None)
    except Exception as e:
        st['fail'], st['err'] = st.get('fail', 0) + 1, f'{type(e).__name__} {str(e)[:120]}'
        print(f'街道路網略過：{st["err"]}')
    B.wr(STATE, st)


if __name__ == '__main__':
    main(sys.argv[1:])
