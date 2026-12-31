#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""水利署第三代淹水潛勢圖（原始 SHP）→ flood/{小時}h{毫米}.bin、…d.bin：自己的圖磚，不再向水利署的圖磚服務取圖

來源：政府資料開放平臺 25766「淹水潛勢圖」，水利署圖資平臺的全國十種情境 SHP（6 小時 150、250、350；12 小時 200、300、400；24 小時 200、350、500、650 毫米）。
      圖資平臺只有國內網路連得到，由人工下載後執行  python3 flood_pack.py 放 flood_*.zip 的資料夾
      水利署於 2022 年 5 月把各縣市成果併成全國一份；各縣市模擬在民國 103–107 年間完成，原始網格 10–40 公尺
      （高雄、臺北最細，看得出是哪條路淹水；這兩個地方的模擬把建築物挖掉，房子的位置會是空白）。
做法：每一格取中心點所在的深度級別（1：0.3–0.5、2：0.5–1、3：1–2、4：2–3、5：3 公尺以上），最細的第 14 層一格約 8.7 公尺，比原始網格細，不改變範圍與分級。
      縮小的圖層把四格併成一格：深度取其中最深的級別，面積比例留在濃淡（四分之一以下最淡），小範圍的淹水不會消失、也不會被畫大。
其他產出：flood/town.json（各鄉鎮市區在十種情境下的淹水面積）；  python3 flood_pack.py tag  替收容所與重要設施標上所在位置的淹水級別（排程在設施資料更新後執行）
檔案：4 位元組長度 + JSON 索引 {"z/x/y": [起點, 長度]} + 一張張無損 WebP。顏色＝級別（PAL），濃淡＝面積比例（全滿、約一半、四分之一以下）。
      .bin 是第 7–13 層，選了情境就載入；d.bin 是第 14 層，放大到街道才載入。
"""
import io
import json
import math
import os
import re
import struct
import sys
import tempfile
import zipfile

SC = {6: (150, 250, 350), 12: (200, 300, 400), 24: (200, 350, 500, 650)}
Z, ZMIN, TS = 14, 7, 256
OUT = 'flood'
TAGV = '.3'                                                    # 設施標註的算法有改時換號，排程會自動重標
PAL = ['b9dbf8', '7cb9ee', '3d8bd6', '1a57ab', '0a2a66']        # 與網頁色條相同
ALPHA = (242, 160, 95)


def merc(lon, lat, np):
    n = TS * 2 ** Z
    return (lon + 180) / 360 * n, (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n


def burn(grid, off, rings, cls, np):
    """奇偶規則掃描線：格子中心在多邊形內才算（含挖洞）；重疊處取較深的級別"""
    P = [np.asarray(r, float) for r in rings]
    A = np.vstack([p[:-1] for p in P]) - off
    C = np.vstack([p[1:] for p in P]) - off
    x0, x1 = int(min(A[:, 0].min(), C[:, 0].min())), int(max(A[:, 0].max(), C[:, 0].max())) + 2
    y0, y1 = int(min(A[:, 1].min(), C[:, 1].min())), int(max(A[:, 1].max(), C[:, 1].max())) + 2
    lo, hi = np.minimum(A[:, 1], C[:, 1]), np.maximum(A[:, 1], C[:, 1])
    a, b = np.ceil(lo - .5).astype(int), np.ceil(hi - .5).astype(int)      # 穿過哪幾列的中心
    n = b - a
    k = n > 0
    A, C, a, n = A[k], C[k], a[k], n[k]
    if not len(n):
        return
    i = np.repeat(np.arange(len(n)), n)
    row = np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n) + a[i]
    x = A[i, 0] + (row + .5 - A[i, 1]) * (C[i, 0] - A[i, 0]) / (C[i, 1] - A[i, 1])
    col = np.ceil(x - .5).astype(int)
    W, H = x1 - x0 + 1, y1 - y0 + 1
    d = np.bincount((row - y0) * W + np.clip(col - x0, 0, W - 1), minlength=W * H).reshape(H, W) & 1
    m = np.bitwise_xor.accumulate(d.astype(np.uint8), 1).astype(bool)
    g = grid[y0:y0 + H, x0:x0 + W]
    m = m[:g.shape[0], :g.shape[1]]
    g[m] = np.maximum(g[m], cls)


def raster(shp, np):
    """SHP → (第 13 層的級別網格, 左上角像素)；另回傳 {鄉鎮代碼: [各級面積 km²]}（由網格計算，不受圖形重複影響）"""
    import shapefile
    from pyproj import Transformer
    tr = Transformer.from_crs(3826, 4326, always_xy=True).transform
    r = shapefile.Reader(shp, encoding='utf-8', encodingErrors='replace')
    x0, y0 = (int(v // TS * TS) for v in merc(np.array(118.0), np.array(26.6), np))
    x1, y1 = (int(v // TS * TS + TS) for v in merc(np.array(122.2), np.array(21.8), np))
    grid = np.zeros((y1 - y0, x1 - x0), np.uint8)
    n = 0
    for s in r.iterShapeRecords():
        q = np.array(s.shape.points, float)
        if not len(q):
            continue
        lon, lat = tr(q[:, 0], q[:, 1])
        X, Y = merc(np.asarray(lon), np.asarray(lat), np)
        P = np.c_[X, Y]
        c = [*s.shape.parts, len(q)]
        burn(grid, np.array([x0, y0], float), [P[a:b] for a, b in zip(c[:-1], c[1:]) if b - a > 3], int(s.record['Class']), np)
        n += 1
    return grid, (x0, y0), n


def tiles(grid, off, np):
    """→ {z/x/y: WebP}；級別與面積比例由四張子圖磚逐層往上併"""
    from PIL import Image
    lut = np.array([[0, 0, 0, 0]] + [[int(c[i:i + 2], 16) for i in (0, 2, 4)] + [a] for a in ALPHA for c in PAL], np.uint8)
    out, L = {}, {}
    for j in range(0, grid.shape[0], TS):
        for i in range(0, grid.shape[1], TS):
            t = grid[j:j + TS, i:i + TS]
            if t.any():
                L[((off[0] + i) // TS, (off[1] + j) // TS)] = (t, (t > 0).astype(np.float32))
    for z in range(Z, ZMIN - 1, -1):
        for (x, y), (c, v) in L.items():
            b = io.BytesIO()
            Image.fromarray(lut[np.where(c > 0, c + 5 * np.where(v > .6, 0, np.where(v > .25, 1, 2)), 0)]).save(b, 'WEBP', lossless=True, quality=60, method=4)
            out[f'{z}/{x}/{y}'] = b.getvalue()
        U = {}
        for (x, y), (c, v) in L.items():
            C, V = U.setdefault((x // 2, y // 2), (np.zeros((TS, TS), np.uint8), np.zeros((TS, TS), np.float32)))
            h, q, p = TS // 2, (y % 2) * TS // 2, (x % 2) * TS // 2
            C[q:q + h, p:p + h] = c.reshape(h, 2, h, 2).max((1, 3))
            V[q:q + h, p:p + h] = v.reshape(h, 2, h, 2).mean((1, 3))
        L = U
    return out


def pack(T, meta):
    idx, body, p = {}, [], 0
    for k in sorted(T, key=lambda k: tuple(map(int, k.split('/')))):
        idx[k] = [p, len(T[k])]
        body.append(T[k])
        p += len(T[k])
    h = json.dumps({**meta, 't': idx}, separators=(',', ':'), ensure_ascii=False).encode()
    return struct.pack('<I', len(h)) + h + b''.join(body)


def unpack(path):
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[:4])[0]
    return json.loads(b[4:4 + n]), b[4 + n:]


def ring_km2(r):
    m = math.radians(sum(p[1] for p in r) / len(r))
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1]))) / 2 * 111.32 * 110.9 * math.cos(m)


class Depth:
    """某個情境的深度查詢：at(經度, 緯度) → 0（沒有淹水）或 1–5"""
    def __init__(self, path):
        import numpy as np
        self.np, (self.h, self.b), self.c = np, unpack(path), {}

    def tile(self, x, y):
        from PIL import Image
        k = f'{Z}/{x}/{y}'
        if k not in self.c:
            r = self.h['t'].get(k)
            if r:
                a = self.np.array(Image.open(io.BytesIO(self.b[r[0]:r[0] + r[1]])).convert('RGBA')).astype(int)
                v = (a[..., 0] << 16) + (a[..., 1] << 8) + a[..., 2]
                self.c[k] = sum(((v == int(p, 16)) & (a[..., 3] > 0)) * (i + 1) for i, p in enumerate(PAL)).astype(self.np.uint8)
            else:
                self.c[k] = None
        return self.c[k]

    def at(self, lon, lat):
        X, Y = (int(v) for v in merc(self.np.float64(lon), self.np.float64(lat), self.np))
        t = self.tile(X // TS, Y // TS)
        return 0 if t is None else int(t[Y % TS, X % TS])

    def many(self, P):
        """一次查很多點（經度、緯度兩欄）；同一張圖磚的一起查"""
        np = self.np
        P = np.asarray(P, float)
        X, Y = (np.asarray(v).astype(np.int64) for v in merc(P[:, 0], P[:, 1], np))
        k, r = (X // TS) * (1 << 32) + Y // TS, np.zeros(len(P), np.uint8)
        o = np.argsort(k, kind='stable')
        for q in np.split(o, np.flatnonzero(np.diff(k[o])) + 1):
            t = self.tile(int(X[q[0]] // TS), int(Y[q[0]] // TS)) if len(q) else None
            if t is not None:
                r[q] = t[Y[q] % TS, X[q] % TS]
        return r


KIND = {'hosp': '醫院', 'care': '老人福利機構', 'nurse': '護理之家', 'disab': '身心障礙福利機構', 'eoc': '災害應變中心', 'fire': '消防單位', 'police': '警察機關', 'water': '淨水場', 'power': '發電廠與變電所', 'fuel': '加油站'}
H24 = [f'24h{m}' for m in SC[24]]


def town_area(shp, T, norm):
    """SHP 屬性已分好鄉鎮 → {鄉鎮市區: [≥0.3、≥0.5、≥1 公尺的面積 km²]}"""
    import numpy as np
    import shapefile
    r = shapefile.Reader(shp, encoding='utf-8', encodingErrors='replace')
    out, lost = {}, set()
    for s in r.iterShapeRecords():
        q = np.array(s.shape.points, float)
        if not len(q):
            continue
        q -= q.mean(0)
        c = [*s.shape.parts, len(q)]
        a = abs(sum(.5 * float(np.sum(q[i:j - 1, 0] * q[i + 1:j, 1] - q[i + 1:j, 0] * q[i:j - 1, 1])) for i, j in zip(c[:-1], c[1:]))) / 1e6
        k = norm(s.record['CityName'], s.record['TownName'])
        if k not in T:
            lost.add((s.record['CityName'], s.record['TownName']))
            continue
        v = out.setdefault(k, [0, 0, 0])
        n = int(s.record['Class'])
        for i, lo in enumerate((1, 2, 3)):
            v[i] += a if n >= lo else 0
    return {k: [round(x, 3) for x in v] for k, v in out.items()}, lost


def now(data, FT, t):
    """未來 3 天的預報雨量對應哪一個模擬情境 → {鄉鎮市區: [預報中間值的情境序號, 強降雨的情境序號]}（-1＝還沒到最小的情境；兩者都沒到的不列）
    6、12、24 小時各取「預報已達到」的最大一級，三者之中用淹水面積最大的那一個"""
    from datetime import date
    names = FT['sc']
    d0 = date.fromisoformat((data.get('base_time') or data['generated_at'])[:10])          # 第 0 段＝這一天 0–6 時
    k0 = max(0, (t.date() - d0).days * 4 + t.hour // 6)
    out = {}
    for w in data.get('townships') or []:
        k = w['county'] + w['township']
        F = FT['t'].get(k)
        if not F:
            continue
        r = []
        for f in (w.get('qpf_blend'), w.get('qpf_hi')):
            best = (-1, -1)
            for h, n in ((6, 1), (12, 2), (24, 4)):
                if not f or len(f) < k0 + n:
                    continue
                x = max(sum(v or 0 for v in f[i:i + n]) for i in range(max(0, k0 - n + 1), min(k0 + 12, len(f)) - n + 1))      # 還沒過完的時段才算
                L = [m for m in SC[h] if x >= m]
                if L:
                    i = names.index(f'{h}h{L[-1]}')
                    best = max(best, (F[1][i][0], i))
            r.append(best[1])
        r[1] = max(r, key=lambda i: F[1][i][0] if i >= 0 else -1)
        if max(r) >= 0:
            out[k] = r
    return out


def curve(data, t):
    """3D 災害情境（bld3d.html）用：未來 3 天，過去 24 小時累積雨量（強降雨時）每 6 小時一格 → {'t0', 'max': {鄉鎮市區: 最大值}, 't': {最大值達 100 毫米的: 13 格}, 'e': {鄉鎮市區: [目前, 3 天內最高] 有效累積雨量}}"""
    from datetime import date, timedelta
    d0 = date.fromisoformat((data.get('base_time') or data['generated_at'])[:10])
    k0 = max(0, (t.date() - d0).days * 4 + t.hour // 6)
    t0 = f'{d0 + timedelta(days=(k0 + 1) // 4)}T{(k0 + 1) % 4 * 6:02d}:00:00+08:00'          # 第一格＝目前這一段結束的時間
    out = {'t0': t0, 'max': {}, 't': {}, 'e': {}}
    for w in data.get('townships') or []:
        k, f = w['county'] + w['township'], w.get('qpf_hi') or w.get('qpf_blend') or []
        v = [round(sum(x or 0 for x in f[max(0, i - 3):i + 1])) for i in range(k0, min(k0 + 13, len(f)))]
        if v:
            out['max'][k] = max(v)
            if max(v) >= 100:
                out['t'][k] = v
        r, a = (w.get('etr_rng') or {}).get('72h'), w.get('alert_val')
        if a and w.get('etr2') is not None:
            hi = r[2] * a / 100 if r and len(r) > 2 and r[2] is not None else 0
            out['e'][k] = [round(w['etr2']), round(max(w['etr2'], hi))]
    return out


def near(D, P):
    """每個位置周圍約 25 公尺內最早淹到的雨量 → (點數, 3 種延時, 5 個深度) 的代碼（flood_rain.py）"""
    import numpy as np
    d, P = 360 / (TS * 2 ** Z), np.asarray(P, float)
    R = [(i * d, j * d) for i in range(-3, 4) for j in range(-3, 4) if i * i + j * j <= 9]
    Q = (P[:, None] + np.array(R)[None]).reshape(-1, 2)
    return np.stack([D[h].many(Q).reshape(len(P), len(R), 5).min(1) for h in D], 1)


def four(D, c):
    """24 小時的五個代碼 → 200、350、500、650 毫米時的級別（四碼）；都不會淹的回 None"""
    v = ''.join(str(int(D.cls(c, m))) for m in SC[24])
    return None if v == '0000' else v


def tag():
    """收容所與重要設施加上 w＝下到多少毫米會淹到各深度（flood_rain.text：24、12、6 小時各五碼）、fl＝24 小時 200、350、500、650 毫米時的級別（四碼，0–5），並寫 ask/flood.json 供對話使用
    取周圍約 25 公尺內最早淹到的，模擬把建築物挖掉的地方看的是門口道路"""
    import base_data as B
    S, F = B.rd('shelters.geojson'), B.rd('facilities.json')
    ver = B.rd(f'{OUT}/town.json')['ver'] + TAGV
    if S.get('flv') == ver and F.get('flv') == ver and os.path.exists(os.path.join(B.HERE, 'ask', 'flood.json')):
        return False
    import flood_rain as FR
    D = {h: FR.Thr(h) for h in FR.HS}

    def at(c):
        """→ (15 字的門檻 w, 四碼 fl)；都不會淹的回 (None, None)"""
        v = near(D, [c])[0]
        return FR.text(v), four(D[24], v[0])
    A = {}

    def put(p, c, tw, kind, name):
        w, v = at(c)
        p.pop('fl', None)
        p.pop('w', None)
        if w:
            p['w'] = w
            if v:
                p['fl'] = v
            A.setdefault(tw, {}).setdefault(kind, []).append([name, v or '0000', w[:5]])
    for f in S['features']:
        p = f['properties']
        put(p, f['geometry']['coordinates'], p.get('cty', '') + p.get('twn', ''), 'shelter', p.get('name', ''))
    for k in KIND:
        for f in F.get(k) or []:
            if f.get('c'):
                put(f, f['c'], f.get('tw', ''), k, f.get('n', ''))
    S['flv'] = F['flv'] = ver
    B.wr('shelters.geojson', S)
    B.wr('facilities.json', F)
    G = B.rd(f'{OUT}/town.json')
    ix = [G['sc'].index(h) for h in H24]
    RT = B.rd(f'{OUT}/town_r.json')
    B.wr('ask/flood.json', {'sc': SC, 'names': G['sc'], 'mm': RT['mm']['24'], 't': {k: {'km': v[0], 'a': [v[1][i] for i in ix], **({'s': A[k]} if k in A else {}), **({'r': RT['t'][k]['24'][0]} if k in RT['t'] else {})} for k, v in {**{k: [0, [[0, 0, 0]] * len(G['sc'])] for k in A}, **G['t']}.items()}})      # 緊鄰鄉鎮界的設施，自己的鄉鎮不一定有淹水面積
    print('  淹水潛勢：', {k: sum(len(v.get(k, ())) for v in A.values()) for k in ('shelter', *KIND)})
    return True


def main(folder, only=None):
    import numpy as np
    import base_data as B
    out = os.path.join(B.HERE, OUT)
    os.makedirs(out, exist_ok=True)
    TP = B.rd('town_polys.json')
    A = {k: round(sum(ring_km2(r) for r in v[4] if len(r) >= 3), 2) for k, v in TP.items()}

    def norm(c, t):
        c, t = str(c).strip().replace('台', '臺'), str(t).strip()
        return next((k for k in (c + t, c + t.replace('台', '臺'), c + t[:-1] + '市', c + t[:-1] + '區') if k in A), c + t)
    ST, F = {}, {}
    for f in os.listdir(folder):
        m = re.match(r'flood_(\d+)mm_(\d+)hr\.zip$', f, re.I)
        if m and int(m[1]) in SC.get(int(m[2]), ()):
            F[(int(m[2]), int(m[1]))] = os.path.join(folder, f)
    for (h, mm), f in sorted(F.items()):
        if only and f'{h}h{mm}' not in only:
            continue
        with tempfile.TemporaryDirectory() as d:
            with zipfile.ZipFile(f) as z:
                for i in z.infolist():
                    if re.search(r'\.(shp|shx|dbf)$', i.filename, re.I):
                        open(os.path.join(d, 'a' + i.filename[-4:].lower()), 'wb').write(z.read(i))
            g, off, n = raster(os.path.join(d, 'a.shp'), np)
            ST[f'{h}h{mm}'], lost = town_area(os.path.join(d, 'a.shp'), A, norm)
            if lost:
                print('  對不到鄉鎮：', lost)
        T = tiles(g, off, np)
        b = b''
        for sx, on in (('', lambda k: not k.startswith(f'{Z}/')), ('d', lambda k: k.startswith(f'{Z}/'))):
            q = pack({k: v for k, v in T.items() if on(k)}, {'h': h, 'mm': mm, 'src': '經濟部水利署第三代淹水潛勢圖'})
            open(os.path.join(out, f'{h}h{mm}{sx}.bin'), 'wb').write(q)
            b += q
        print(f'{h}h{mm}', n, '個圖形；淹水格數', int((g > 0).sum()), '；圖磚', len(T), f'；{len(b) / 1e6:.2f} MB', flush=True)
    if len(ST) == sum(map(len, SC.values())):
        N = [f'{h}h{m}' for h in SC for m in SC[h]]
        B.wr(f'{OUT}/town.json', {'ver': 'wra3-2022', 'sc': N, 't': {k: [a, [ST[n].get(k, [0, 0, 0]) for n in N]] for k, a in A.items() if any(k in ST[n] for n in N)}})


if __name__ == '__main__':
    tag() if sys.argv[1:] in ([], ['tag']) else main(sys.argv[1], sys.argv[2:] or None)
