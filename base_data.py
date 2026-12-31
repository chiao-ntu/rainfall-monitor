#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""官方基礎資料：避難收容處所、村里人口 → 地圖圖層、村里風險、查詢助理共用的靜態檔（2026-12-26）。

來源（都是政府公開資料，免授權碼）
  避難收容處所   內政部消防署「避難收容處所點位檔」（data.gov.tw 73242）      每天比對一次，有改版才更新
  村里人口       內政部戶政司 ODRP014 村里戶數、單一年齡人口（每月）          每月更新一次
  單獨生活戶     內政部戶政司 ODRP019 戶數、人口數按戶別及性別（每年）        同上
  影響範圍       農業部資料開放平臺 J72–J75：115 年土石流潛勢溪流集水區、影響範圍，大規模崩塌潛勢區、影響範圍      同上
輸出
  impact_geo.json    上述影響範圍（df 土石流、ws 集水區、lp 大規模崩塌潛勢區、la 大規模崩塌影響範圍；編號 → 多邊形）
  shelters.geojson   避難收容處所（管理人姓名、電話屬個人資料，一律不留）；z＝落在哪些影響範圍內
  risk_vill.json     有土石流潛勢溪流或大規模崩塌潛勢區的村里：保全戶、人口、高齡、單獨生活戶、收容所距離與範圍
  ask/<縣市序號>.json 查詢助理用：各鄉鎮市區的收容所、村里；ask/risk.json＝不含座標的村里風險
座標規則（與 build_facilities.py 相同）：不猜座標。點位要落在資料自己寫的鄉鎮市區內（容許約 1 公里）；
  對不上時，只有名稱與「各級學校範圍圖」同一鄉鎮市區的學校相符，才改用學校的官方位置；其餘不上圖，但查詢時仍列出名稱與地址。
用法：python3 base_data.py [--force]"""
import csv
import glob
import hashlib
import io
import json
import math
import os
import re
import struct
import sys
import time
import zipfile
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
TPE = timezone(timedelta(hours=8))
SHELTER = 'https://opdadm.moi.gov.tw/api/v1/no-auth/resource/api/dataset/ED6CF735-6C03-4573-A882-72C1BEC799CB/resource/54550E2F-4567-4C8F-BD2E-E54E9D0386B8/download'
RIS = 'https://www.ris.gov.tw/rs-opendata/api/v1/datastore/'
MOA = 'https://data.moa.gov.tw/OpenData/GetOpenDataFile.aspx?id=%s&FileType=SHP&RID=%s'
#  代號: (資料集, 檔號, 應有筆數, 簡化公差（度）)。影響範圍多半只有一兩百公尺寬，公差取約 3 公尺
GEO = {'df': ('J73', 71085, 1500, 0.00003), 'la': ('J75', 66657, 80, 0.00003), 'lp': ('J74', 66656, 80, 0.00005), 'ws': ('J72', 66654, 1500, 0.0002)}
STATE = os.path.join(HERE, 'archive', 'base', 'state.json')
VER = '20261230p'                              # 處理方式有改時換號：排程下一輪就重做一次，不等隔天
TOL = 0.01                                     # 約 1 公里
SLOPE = '土石流'
n_ = lambda s: re.sub(r'[\[\]\s]', '', str(s or '')).replace('台', '臺')
key = lambda s: re.sub(r'[^\w]', '', n_(s))


def rd(name):
    with open(os.path.join(HERE, name), encoding='utf-8') as f:
        return json.load(f)


def wr(name, d):
    p = os.path.join(HERE, name)
    os.makedirs(os.path.dirname(p) or '.', exist_ok=True)
    with open(p + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(d, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(p + '.tmp', p)


# ── 幾何 ──────────────────────────────────────────────
def inside(x, y, ring):
    c, j = False, len(ring) - 1
    for i, (xi, yi) in enumerate(ring):
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            c = not c
        j = i
    return c


def edge_dist(x, y, ring):
    b = 1e9
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        dx, dy = x2 - x1, y2 - y1
        t = max(0, min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy or 1)))
        b = min(b, math.hypot(x - x1 - t * dx, y - y1 - t * dy))
    return b


bbox = lambda R: (min(p[0] for r in R for p in r), min(p[1] for r in R for p in r), max(p[0] for r in R for p in r), max(p[1] for r in R for p in r))
km = lambda a, b: math.hypot((a[0] - b[0]) * 111.32 * math.cos(math.radians((a[1] + b[1]) / 2)), (a[1] - b[1]) * 110.6)


def simplify(r, tol):
    """Douglas–Peucker（只供示意圖面，不供面積計算）。"""
    if len(r) < 5:
        return r
    keep, st = {0, len(r) - 1}, [(0, len(r) - 1)]
    if r[0] == r[-1]:                                     # 封閉環：先取離起點最遠的點分成兩段
        m = max(range(len(r)), key=lambda i: math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]))
        keep.add(m)
        st = [(0, m), (m, len(r) - 1)]
    while st:
        a, b = st.pop()
        if b - a < 2:
            continue
        (x1, y1), (x2, y2) = r[a], r[b]
        L = math.hypot(x2 - x1, y2 - y1) or 1e-12
        d, i = max((abs((x2 - x1) * (y1 - r[i][1]) - (x1 - r[i][0]) * (y2 - y1)) / L, i) for i in range(a + 1, b))
        if d > tol:
            keep.add(i)
            st += [(a, i), (i, b)]
    return [r[i] for i in sorted(keep)]


def area(r):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1]))) / 2


def tm2(x, y, lon0=121.0):
    """TWD97 二度分帶 → 經緯度（GRS80，標準反算公式，誤差遠小於 1 公尺）"""
    a, f, k0 = 6378137.0, 1 / 298.257222101, 0.9999
    e2 = f * (2 - f)
    e1, ep = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2)), e2 / (1 - e2)
    m = y / k0 / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256))
    p = m + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * math.sin(2 * m) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * math.sin(4 * m) + 151 * e1 ** 3 / 96 * math.sin(6 * m)
    s, c, t = math.sin(p), math.cos(p), math.tan(p) ** 2
    n, q = a / math.sqrt(1 - e2 * s * s), ep * c * c
    r = a * (1 - e2) / (1 - e2 * s * s) ** 1.5
    d = (x - 250000) / (n * k0)
    la = p - n * math.tan(p) / r * (d * d / 2 - (5 + 3 * t + 10 * q - 4 * q * q - 9 * ep) * d ** 4 / 24 + (61 + 90 * t + 298 * q + 45 * t * t - 252 * ep - 3 * q * q) * d ** 6 / 720)
    lo = (d - (1 + 2 * t + q) * d ** 3 / 6 + (5 - 2 * q + 28 * t - 3 * q * q + 8 * ep + 24 * t * t) * d ** 5 / 120) / c
    return lon0 + math.degrees(lo), math.degrees(la)


def read_shp(raw):
    """官方 SHP 壓縮檔 → [(屬性, [環…])]；只讀多邊形。"""
    z = zipfile.ZipFile(io.BytesIO(raw))
    shp = max((n for n in z.namelist() if n.lower().endswith('.shp')), key=lambda n: z.getinfo(n).file_size)
    stem = shp[:-4].lower()
    low = {n.lower(): n for n in z.namelist()}
    b, d = z.read(shp), z.read(low[stem + '.dbf'])
    prj = z.read(low[stem + '.prj']).decode('utf-8', 'ignore') if stem + '.prj' in low else ''
    n, head, size = struct.unpack('<IHH', d[4:12])
    F, i, off = [], 32, 1
    while d[i] != 0x0D:
        F.append((d[i:i + 11].split(b'\0')[0].decode('ascii', 'ignore'), off, d[i + 16]))
        off, i = off + d[i + 16], i + 32

    def txt(v):
        for e in ('utf-8', 'cp950'):
            try:
                return v.decode(e).strip()
            except UnicodeDecodeError:
                pass
        return v.decode('utf-8', 'ignore').strip()
    out, p, k = [], 100, 0
    while p + 12 <= len(b):
        w = struct.unpack('>I', b[p + 4:p + 8])[0] * 2
        c = b[p + 8:p + 8 + w]
        p += 8 + w
        if struct.unpack('<i', c[:4])[0] in (5, 15, 25):
            m, q = struct.unpack('<2i', c[36:44])
            parts = list(struct.unpack(f'<{m}i', c[44:44 + 4 * m])) + [q]
            xy = struct.unpack(f'<{2 * q}d', c[44 + 4 * m:44 + 4 * m + 16 * q])
            R = [[(xy[2 * j], xy[2 * j + 1]) for j in range(parts[h], parts[h + 1])] for h in range(m)]
            rec = d[head + k * size:head + (k + 1) * size]
            out.append(({f: txt(rec[o:o + l]) for f, o, l in F}, R if prj.lstrip().startswith('GEOGCS') else [[tm2(*t) for t in g] for g in R]))
        k += 1
    return out


MOA_DIR = os.path.join('opendata', 'raw', 'moa')


def moa_zips():
    return sorted(glob.glob(os.path.join(HERE, MOA_DIR, '**', '*.zip'), recursive=True))


def kind_of(path):
    """人工下載的壓縮檔是哪一種圖資：看檔案內容，不看檔名（瀏覽器存檔時檔名常常會變）。"""
    try:
        with zipfile.ZipFile(path) as z:
            N = z.namelist()
            shp = max((n for n in N if n.lower().endswith('.shp')), key=lambda n: z.getinfo(n).file_size)
            dbf = next(n for n in N if n.lower() == shp[:-4].lower() + '.dbf')
            d = z.read(dbf)
            geo = struct.unpack('<i', z.read(shp)[32:36])[0]
            # zip 內的中文檔名沒有標記編碼時，Python 會用 cp437 解
            names = ' '.join([os.path.basename(path)] + N + [n.encode('cp437', 'ignore').decode('cp950', 'ignore') for n in N])
    except (zipfile.BadZipFile, ValueError, StopIteration, struct.error, OSError):
        return None
    F, i = [], 32
    while i < len(d) and d[i] != 0x0D:
        F.append(d[i:i + 11].split(b'\0')[0].decode('ascii', 'ignore').lower())
        i += 32
    if geo not in (5, 15, 25):                                               # 土石流潛勢溪流的線圖不是面，不適用
        return None
    if any(f.startswith('overflow') for f in F):
        return 'df'
    if 'debrisno' in F:
        return 'ws'
    if {'islno', 'total_res', 'address'} & set(F):                             # 影響範圍有保全住戶欄位，潛勢區有面積、地標欄位
        return 'la'
    if {'p_area', 'mark'} & set(F):
        return 'lp'
    if re.search('J75|66657|影響|affect', names, re.I):
        return 'la'
    if re.search('J74|66656|潛勢區|landslide', names, re.I) or 'lslno' in F or 'islno' in F:
        return 'lp'
    return None


def boundaries(get, want=GEO):
    """影響範圍 → ({'df': {編號: [環…]}, …}, {沒有取得的種類: 原因})。各種類各自處理，缺一種不影響其他。
    ★ 農業部資料站不接受 GitHub 主機的連線（2026-12-26 實測三次都逾時），所以先找人工下載後放在 opendata/raw/moa/ 的官方檔案，沒有才上網抓。
    ★ 先前的轉檔程式對封閉環做簡化時，起點等於終點，整個多邊形被縮成一個點，影響範圍因此從來沒有畫出來過。
      這裡改用能處理封閉環的 simplify()，並逐一檢查面積；有縮成點或缺漏就整批不採用。"""
    out, miss, local = {}, {}, {kind_of(p): p for p in moa_zips()}
    for k, (ds, rid, least, tol) in want.items():
        try:
            if k in local:
                with open(local[k], 'rb') as f:
                    raw = f.read()
            else:
                raw = get(MOA % (ds, rid), 1)
            G = {}
            for a, R in read_shp(raw):
                no = next((v for f, v in a.items() if f.lower() in ('debrisno', 'lslno', 'islno')), '')
                for r in R:
                    q = [[round(x, 5), round(y, 5)] for x, y in simplify([tuple(t) for t in r], tol)]
                    if no and len(q) >= 4 and area(q) > 0.5 * area(r) > 0 and 118 < q[0][0] < 122.5 and 21.5 < q[0][1] < 26.5:
                        G.setdefault(no, []).append(q)
            if len(G) < least:
                raise RuntimeError(f'只有 {len(G)} 處可用，不採用')
            out[k] = G
        except Exception as e:
            miss[k] = f'{type(e).__name__} {str(e)[:80]}'
    return out, miss


class Zones:
    """土石流潛勢溪流、大規模崩塌潛勢區的影響範圍；at(x, y) → 落在哪些範圍內。"""

    def __init__(self):
        d, l = rd('debris_geo.json'), rd('landslide_geo.json')
        try:
            g = rd('impact_geo.json')
        except Exception:                                      # 影響範圍還沒抓到：只有各處的代表位置，不判定收容所是否落在範圍內
            g = {'df': d['affect'], 'la': {k: v.get('a') or [] for k, v in l.items()}}
        self.z = [(k, bbox(R), R) for G in (g.get('df') or {}, g.get('la') or {}) for k, R in G.items() if R]
        self.info = {k: ('DF', v['i']) for k, v in d['streams'].items()}
        self.info.update({k: ('LL', v['i']) for k, v in l.items()})
        self.pt = {k: ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) for k, b, _ in self.z}

    def at(self, x, y):
        return [k for k, b, R in self.z if b[0] <= x <= b[2] and b[1] <= y <= b[3] and any(inside(x, y, r) for r in R)]


# ── 避難收容處所 ──────────────────────────────────────
def parse_shelters(text, zones=None):
    """→ (可上圖的 features, 座標對不上的清單)"""
    P = rd('town_polys.json')
    T = {k: (v[:4], [r for r in v[4] if len(r) >= 3]) for k, v in P.items()}
    school = {}
    for s in rd('schools.json')['feats']:
        school.setdefault(s['tw'], []).append((key(s['n']), s['c']))
    ok, bad, seen = [], [], set()
    for r in csv.DictReader(io.StringIO(text.lstrip('\ufeff'))):
        ct = n_(r['縣市及鄉鎮市區'])
        name, addr = re.sub(r'\s+', ' ', r['避難收容處所名稱'] or '').strip(), re.sub(r'\s+', '', r['避難收容處所地址'] or '')
        c, t = ct[:3], ct[3:]
        k = (ct, key(name), key(addr))
        if not name or k in seen:
            continue
        seen.add(k)
        cap = re.sub(r'[^\d]', '', r['預計收容人數'] or '')
        p = {'name': name, 'cty': c, 'twn': t, 'vil': n_(r['村里']), 'addr': addr, 'cvil': clean_vil((r['預計收容村里'] or '').strip()), 'cap': int(cap) if cap else None,
             'haz': [h.strip() for h in re.split(r'[,，、]', r['適用災害類別'] or '') if h.strip()], 'ind': r['室內'], 'out': r['室外'], 'weak': r['適合避難弱者安置']}
        p = {a: b for a, b in p.items() if b not in ('', None, [])}
        try:
            x, y = float(r['經度']), float(r['緯度'])
        except (TypeError, ValueError):
            x = y = 0.0
        g = T.get(ct)
        fit = bool(g) and g[0][0] - TOL <= x <= g[0][2] + TOL and g[0][1] - TOL <= y <= g[0][3] + TOL and any(
            inside(x, y, q) or edge_dist(x, y, q) <= TOL for q in g[1])
        if not fit and not g and 118 < x < 122.3 and 21.8 < y < 26.5:                       # 原始資料沒寫鄉鎮市區：落在同縣市即可，並補上鄉鎮市區
            hit = [q for q, (b, R) in T.items() if q.startswith(c) and b[0] <= x <= b[2] and b[1] <= y <= b[3] and any(inside(x, y, s) for s in R)]
            if hit:
                fit, p['twn'] = True, hit[0][3:]
        if not fit:                                                                       # 學校：改用各級學校範圍圖的官方位置
            m = [q for nm, q in school.get(ct, []) if len(nm) > 3 and (nm in key(name) or short(nm) in short(key(name)))]
            if len(m) == 1:
                (x, y), fit, p['pos'] = m[0], True, 1
        if not fit:
            bad.append(p)
            continue
        z = zones.at(x, y) if zones else []
        if z:
            p['z'] = z
        ok.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [round(x, 6), round(y, 6)]}, 'properties': p})
    return ok, bad


#  座標和登記的村里對不上：官方檔裡有一批座標落在同鄉鎮的別的村里（最遠差 17 公里），淹水、影響範圍、收容量能、最近收容所都會跟著錯
FAR, ODD = .3, 1.                                                   # 公里：超出登記村里多少才處理、多少算「位置待確認」


def relocate(feats, zones=None):
    """逐筆核對座標在不在登記的村里。學校改用各級學校範圍圖的官方位置（要同鄉鎮、同校名只有一所，而且那個位置就在登記的村里），記 mv＝移動幾公里；
    找不到官方位置可以更正、又差 1 公里以上（或和另一處收容所共用同一個座標）的，記 dz＝離登記村里幾公里，後面不拿來算量能，也不當成最近的收容所。→ (更正幾處, 待確認幾處)"""
    import places
    ix, V, S, n = rd('villages/index.json')['counties'], {}, {}, [0, 0]
    sk = lambda nm, tw: re.sub('實驗', '', places.core(nm, tw))                      # 改制成實驗學校的，名冊常沿用舊名
    for q in rd('schools.json')['feats']:
        S.setdefault((n_(q['tw']), sk(q.get('nm') or q['n'], n_(q['tw']))), []).append(q['c'])
    same = {}                                                                        # 名稱對不起來的兩處收容所用了同一個座標：至少有一筆是錯的
    for f in feats:
        p = f['properties']
        same.setdefault(tuple(f['geometry']['coordinates']), []).append({'n': p['name'], 'tw': n_(p.get('cty')) + n_(p.get('twn'))})
    same = {k for k, v in same.items() if any(places.two(a, b) for a in v for b in v)}
    for f in feats:
        p, c = f['properties'], f['geometry']['coordinates']
        p.pop('mv', None)
        p.pop('dz', None)
        ct, tw, vil = n_(p.get('cty')), n_(p.get('twn')), n_(p.get('vil'))
        if ct not in ix or not vil:
            continue
        if ct not in V:
            V[ct] = {}
            for v in rd('villages/' + ix[ct]['file'])['feats']:
                V[ct].setdefault((n_(v['t']), n_(v['v'])), []).extend(g[0] for g in v['p'])
        R = V[ct].get((tw, vil))                                       # 村里名稱對不到（名冊缺字、里已整併）就不判斷
        off = lambda q: 0 if any(inside(*q, r) for r in R) else min(edge_dist(*q, r) for r in R) * 108
        if not R or off(c) <= FAR:
            continue
        d, k = off(c), S.get((ct + tw, sk(p['name'], ct + tw))) or []
        if len(k) == 1 and places.SCH.match(places.core(p['name'], ct + tw)) and not re.search('分校|分部|舊校|舊址', p['name']) and off(k[0]) <= FAR:
            p['mv'], f['geometry']['coordinates'] = round(km(c, k[0]), 1), [round(k[0][0], 6), round(k[0][1], 6)]
            p.pop('z', None)
            p.pop('fl', None)
            p.pop('w', None)
            z = zones.at(*k[0]) if zones else []
            if z:
                p['z'] = z
            n[0] += 1
        elif d > ODD or tuple(c) in same:
            p['dz'] = round(d, 1)
            n[1] += 1
    return n


# ── 縣市政府的收容所名單 ──────────────────────────────────
#   收容安置由衛福部主管、各縣市社會局處執行，但衛福部沒有公開全國名單；全國性的只有消防署點位檔。
#   高雄市（128142）的名單比消防署的還舊，不採用。
#   有公開名單的縣市逐一比對：兩邊都有的以縣市名單的人數、適用災害為準；縣市名單沒列的保留並註明；縣市名單新增的補上。
CITY = {'臺北市': '135484', '新北市': '125800', '桃園市': '173744', '臺中市': '83894', '新竹市': '67738', '彰化縣': '95181', '嘉義縣': '90375', '嘉義市': '52336', '花蓮縣': '159491', '金門縣': '109781'}
KINDS = {'水災': '水災|風災|淹水|flood', '震災': '震災|地震|earthquake', '土石流': '土石流|坡地|坡災|mudflow', '海嘯': '海嘯|tsunami'}
YES = re.compile('V|v|Y|y|是|1|O|○|●|✓|✔|■|可|適用|TRUE|true')


def city_rows(raw):
    """各縣市欄位名稱不同，用樣式對應；管理人、聯絡人、電話不讀取。→ [{name, twn, vil, addr, cap, haz, xy}]"""
    import infra_data as I
    out = []
    for r in I.table(raw):
        r = {k: v for k, v in r.items() if not re.search('電話|手機|市話|傳真|管理人|聯絡|phone|tel|contact|mail', k, re.I)}
        n = re.sub(r'\s+', ' ', I.col(r, '收容(處)?所名稱', '^避難收容(處)?所$', '(場|處)所名稱', '^name$', '^名稱$')).strip()
        if not n:
            continue
        cap = re.sub(r'\D', '', I.col(r, '收容人數', '提供人數', '容納人數', '^person$').split('.')[0])
        flag = {k: [v for c, v in r.items() if re.search(q, c)] for k, q in KINDS.items()}
        text = I.col(r, '^適用災(種|害)$', '適宜災害', '適災性', '災種')
        haz = [k for k in KINDS if any(YES.fullmatch(v or '') for v in flag[k])] if any(flag.values()) else [k for k, q in KINDS.items() if re.search(q, text)]
        ad = n_(I.col(r, '^地址$', '門牌', '收容(處)?所地址$', '^address$', '地址'))
        t = n_(I.col(r, '鄉鎮市?區?$', '^鄉鎮', '^行政區', '^district$'))
        m = re.match(r'(?:\d{3,6})?(?:..[縣市])?(..?.?[鄉鎮市區])', ad)
        out.append({'name': n, 'twn': t if t[-1:] in ('鄉', '鎮', '市', '區') else m[1] if m else '', 'vil': n_(I.col(r, '收容所村里', r'\(村里\)', '^村里$', '^village$')), 'addr': ad,
                    'cap': int(cap) if cap and 0 < int(cap) < 100000 else None, 'haz': haz, 'xy': [I.col(r, '經度', '^X', '^lng$', '^lon'), I.col(r, '緯度', '^Y', '^lat')]})
    return out


DIG = str.maketrans('０１２３４５６７８９－〇一二三四五六七八九', '0123456789-0123456789')


def road(a, c='', t=''):
    """門牌只留街路號碼，用來比對兩份名單是不是同一處：段用國字或數字、「之」或「-」、寫不寫里鄰與樓層都算一樣。"""
    a = re.sub(r'[\s,，]', '', n_(a or ''))
    a = re.sub(r'^\d{3,6}(?=\D)', '', a.translate(str.maketrans('０１２３４５６７８９－', '0123456789-')))
    a = a.split(t)[-1] if t and t in a else re.sub('^' + c, '', a) if c else a
    a = re.sub(r'[一二三四五六七八九](?=段|號)', lambda m: m[0].translate(DIG), a)
    a = re.sub(r'(\d+)號?[之-]+(\d+)號?', r'\1-\2號', re.sub(r'\d+鄰', '', a))
    a = re.sub(r'^(.{1,4}?[村里])(?=.*[路街道巷段])', '', a)                      # 後面有街路名時，里名可寫可不寫
    m = re.match(r'.*?\d[\d-]*號', a)
    return m[0] if m else ''


def same_name(s, c='', t=''):
    """場所名稱的比對用寫法：去掉縣市、鄉鎮市區、公私立，學校用簡稱，「某某市民活動中心」「某某里活動中心」與「某某活動中心」視為相同。"""
    s = re.sub(r'\(.*?\)|（.*?）|〈.*?〉', '', n_(s))
    s = re.sub(r'[^\w]', '', s)
    for w in (c, '國立', '市立', '縣立', '私立', '財團法人', '立', t, '市立', '區立', '鄉立', '鎮立', '立'):
        if w and s.startswith(w) and len(s) > len(w) + 1:
            s = s[len(w):]
    s = s.replace('實驗', '')
    for a, b in (('女子高級中學', '女中'), ('高級工農職業學校', '工農'), ('高級中等學校', '高中'), ('高級中學', '高中'), ('高級工業職業學校', '高工'), ('高級商業職業學校', '高商'), ('高級工商職業學校', '工商'), ('國民中小學', '國中小'),
                 ('國民小學', '國小'), ('國民中學', '國中'), ('小學', '國小'), ('第一女中', '一女中'), ('北一女中', '一女中'), ('市民活動中心', '活動中心'), ('區民活動中心', '活動中心'), ('里民活動中心', '活動中心'), ('村民活動中心', '活動中心')):
        s = s.replace(a, b)
    return re.sub(r'(?<=.{2})[里村](?=活動中心|辦公處|集會所)|收容所$', '', s)


def city_lists(get):
    """→ {縣市: {'at': 平臺更新日期, 'rows': […]}}；抓不到的縣市略過。"""
    out = {}
    for c, did in CITY.items():
        try:
            d = json.loads(get(f'https://data.gov.tw/api/v2/rest/dataset/{did}', 1).decode('utf-8'))['result']
            R = []
            for x in d.get('distribution', []):
                if (x.get('resourceFormat') or '').upper() == 'CSV' and x.get('resourceDownloadUrl'):
                    try:
                        R += city_rows(get(x['resourceDownloadUrl'], 1))
                    except RuntimeError:
                        pass
            seen = set()
            R = [q for q in R if (key(q['name']), key(q['addr'])) not in seen and not seen.add((key(q['name']), key(q['addr'])))]
            if len(R) >= 10:
                out[c] = {'at': (d.get('modifiedDate') or d.get('modified') or '')[:10], 'rows': R}
        except Exception as e:
            print(f'  {c}收容所名單略過：{type(e).__name__} {str(e)[:60]}')
    return out


def merge_city(feats, bad, L, zones=None):
    """縣市名單併入消防署點位檔 → 各縣市比對結果"""
    import infra_data as I
    T, S = I.Towns(), {}
    names = {}
    for k, *_ in T.T:
        names.setdefault(k[:3], set()).add(k[3:])
    for c, d in L.items():
        for q in d['rows']:                                                    # 名單的行政區寫法偶有錯（例：員林市鎮、和美鎮鎮）：只接受真的存在的鄉鎮市區，否則改看地址
            if q['twn'] not in names[c]:
                q['twn'] = next((t for t in sorted(names[c], key=len, reverse=True) if q['twn'].startswith(t) or t in q['addr'].replace(c, '', 1)), '')
        P = [f['properties'] for f in feats if f['properties']['cty'] == c] + [p for p in bad if p['cty'] == c]
        nk = lambda x: same_name(x['name'], c, x.get('twn') or '')
        rk = lambda x: road(x.get('addr'), c, x.get('twn') or '')
        by, ba, bq, bqa = {}, {}, {}, {}
        for p in P:
            by.setdefault((p.get('twn', ''), nk(p)), []).append(p)
            ba.setdefault((p.get('twn', ''), rk(p)), []).append(p)
        for q in d['rows']:
            bq.setdefault((q['twn'], nk(q)), []).append(q)
            bqa.setdefault((q['twn'], rk(q)), []).append(q)
        hit, add, capdiff = set(), [], 0
        for q in d['rows']:
            a, t, ad = nk(q), q['twn'], rk(q)
            if t:
                C, A = by.get((t, a)) or [], (ba.get((t, ad)) or []) if len(ad) > 3 else []
            else:                                                               # 名單沒寫行政區：全縣市只有一處同名才算
                C, A = [p for (_, k), v in by.items() if k == a for p in v], []
                C = C if len(C) == 1 else []
            if not C and not A:                                                # 一邊寫「某國小」、另一邊寫「某國小活動中心」：算同一處，但人數、災害別不互相套用
                near = [p for p in P if len(a) > 3 and p.get('twn') == t and (a in nk(p) or (len(nk(p)) > 3 and nk(p) in a))]
                hit.update(map(id, near))
                if not near:
                    add.append(q)
                continue
            hit.update(map(id, C + A))
            M = C if len(C) == 1 else A if not C and len(A) == 1 and len(bqa[(t, ad)]) == 1 else []
            if not M or len(bq[(t, a)]) > 1:                                    # 同名、同門牌好幾筆（室內外、不同樓層分開列）：分不清誰對誰，人數與災害別不動
                continue
            p = M[0]
            p['src'] = d['at'] or '縣市政府'
            if q['cap'] and q['cap'] != p.get('cap'):
                p['cap'], capdiff = q['cap'], capdiff + 1
            if q['haz']:
                p['haz'] = q['haz']
        S[c] = {'at': d['at'], 'n': len(d['rows']), 'same': len(hit), 'cap': capdiff, 'add': 0, 'gone': 0}
        if len(hit) < .4 * min(len(P), len(d['rows'])):                     # 對得上的太少，多半是只列部分行政區或寫法差太多：只採用對得上的，其餘不動
            S[c]['part'] = 1
            continue
        if len(hit) >= .7 * len(P):                                          # 大部分都對得上，剩下的才註明「名單裡找不到」
            for p in P:
                if id(p) not in hit:
                    p['chk'], S[c]['gone'] = 1, S[c]['gone'] + 1
        for q in add:
            p = {'name': q['name'], 'cty': c, 'twn': q['twn'], 'vil': q['vil'], 'addr': q['addr'], 'cap': q['cap'], 'haz': q['haz'], 'src': d['at'] or '縣市政府', 'new': 1}
            p = {a: b for a, b in p.items() if b not in ('', None, [])}
            g = T.loc(*q['xy'], c + q['twn']) if all(q['xy']) else None
            S[c]['add'] += 1
            if not g:
                bad.append(p)
                continue
            p['twn'] = g[2][3:]
            z = zones.at(*g[:2]) if zones else []
            if z:
                p['z'] = z
            feats.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [g[0], g[1]]}, 'properties': p})
    return S


PHONE = re.compile(r'0\d{1,3}[-－)）\s]?\d{3,4}[-－\s]?\d{3,4}')


def clean_vil(s):
    """原始資料有幾筆把里長、警衛的姓名與電話寫在「預計收容村里」欄：這種只留村里名稱。"""
    if PHONE.search(s) or re.search('手機|電話|聯絡|警衛', s):
        return '、'.join(dict.fromkeys(re.findall(r'[\u4e00-\u9fff]{1,3}[村里](?!長)', s)))
    return s


def short(s):
    """學校名稱的常見簡稱（國民小學＝國小）。"""
    for a, b in (('國民中小學', '國中小'), ('國民小學', '國小'), ('國民中學', '國中'), ('高級中等學校', '高中'), ('高級中學', '高中'), ('高級工業職業學校', '高工'), ('高級商業職業學校', '高商')):
        s = s.replace(a, b)
    return re.sub(r'^(國立|市立|縣立|私立|..[市縣]立?|.{2,3}[鄉鎮市區])', '', s)


# ── 村里 ──────────────────────────────────────────────
def pages(get, table, ym):
    out, p, n = [], 1, 1
    while p <= n:
        d = json.loads(get(f'{RIS}{table}/{ym}?page={p}'))
        if not d.get('responseData'):
            return []
        out += d['responseData']
        n, p = int(d.get('totalPage') or 1), p + 1
    return out


def people(pop, hh):
    """{村里代碼: (人口, 戶數, 65 歲以上 %, 6 歲以下 %, 單獨生活戶 %)}"""
    one = {}
    for r in hh:
        a = [int(r[f'household_{k}_total'] or 0) for k in ('ordinary', 'business', 'single')]
        one[r['district_code']] = a[2] / sum(a) * 100 if sum(a) else None
    age = lambda r, a, b: sum(int(r.get(f'people_age_{i:03d}_{s}') or 0) for i in range(a, b) for s in 'mf') + (
        sum(int(r.get(f'people_age_100up_{s}') or 0) for s in 'mf') if b > 100 else 0)
    out = {}
    for r in pop:
        n = int(r['people_total'] or 0)
        s = one.get(r['district_code'])
        out[r['district_code']] = (n, int(r['household_no'] or 0), round(age(r, 65, 101) / n * 100, 1) if n else None, round(age(r, 0, 7) / n * 100, 1) if n else None,
                                   round(s, 1) if s is not None else None)
    return out


HH = {'無': 0, '1~4戶': 1, '5戶以上': 5, '未滿10戶': 1, '10到19戶': 10, '20到49戶': 20, '50戶以上': 50}      # 級距一律取下限


def rank(v):
    """百分等級（0–1）；同值取平均，缺值給 0.5。"""
    s = sorted(x for x in v if x is not None)
    n = len(s)
    import bisect
    return [0.5 if x is None or n < 2 else (bisect.bisect_left(s, x) + bisect.bisect_right(s, x) - 1) / 2 / (n - 1) for x in v]


def villages(zones, feats, P):
    """有土石流潛勢溪流或大規模崩塌潛勢區的村里：
      E 暴露度＝保全戶（官方調查的影響範圍內住戶；級距取下限）的百分等級，沒有保全戶為 0
      V 脆弱度＝高齡比例、單獨生活戶比例、到適用土石流收容所的距離，三者百分等級的平均
    兩者都只在這些村里之間比較。"""
    G, by = {}, {}
    for i in sorted(os.listdir(os.path.join(HERE, 'villages'))):
        if i.startswith('v'):
            d = rd(os.path.join('villages', i))
            for f in d['feats']:
                g = by.setdefault((d['county'], f['t'], n_(f['v'])), {'id': f['id'], 'p': []})
                g['p'] += [q[0] for q in f['p']]
    towns = {(c, t) for c, t, _ in by}
    sh = [(f['geometry']['coordinates'], f['properties']) for f in feats if SLOPE in f['properties'].get('haz', []) and not f['properties'].get('z') and not f['properties'].get('dz')]
    miss = []
    for k, (kind, i) in zones.info.items():
        c, t, v = n_(i['County01']), n_(i['Town01']), n_(i['Vill01'])
        if (c, t) not in towns:
            t = next((b for a, b in towns if a == c and b.startswith(t)), t)
        g = by.get((c, t, v))
        if not g:                                                      # 村里名用字不同（例：文峰村、文峯村）：改以影響範圍的位置判定
            x, y = zones.pt.get(k, (0, 0))
            kk = next((q for q, w in by.items() if q[:2] == (c, t) and any(inside(x, y, r) for r in w['p'])), None)
            if not kk:
                miss.append(k)
                continue
            v, g = kk[2], by[kk]
        w = G.setdefault((c, t, v), {'id': g['id'], 'c': c, 't': t, 'v': v, 'df': [], 'll': [], 'hh': 0, 'pt': [], 'g': g})
        w['df' if kind == 'DF' else 'll'].append(k)
        w['hh'] += int(i['Dw_count']) if kind == 'LL' and str(i.get('Dw_count') or '').isdigit() else HH.get(str(i.get('TRes_Class') or '').strip(), 0)
        if k in zones.pt:
            w['pt'].append(zones.pt[k])
    out = []
    for w in G.values():
        g, pt = w.pop('g'), w.pop('pt')
        a = P.get(w['id'])
        if a:
            w.update(n=a[0], h=a[1], e65=a[2], e6=a[3], one=a[4])
        if pt and sh:                                                   # 最遠的那處影響範圍，到最近一處可用收容所
            d, s = max((min((km(p, c), i) for i, (c, _) in enumerate(sh)) for p in pt))
            w['sd'], w['sn'] = round(d, 1), sh[s][1]['name']
        R = [r for r in ([[round(x, 4), round(y, 4)] for x, y in simplify(r, 0.0008)] for r in g['p']) if len(r) >= 4]
        w['p'] = R or [[[round(x, 4), round(y, 4)] for x, y in g['p'][0]]]
        out.append(w)
    pos = [w['hh'] if w['hh'] > 0 else None for w in out]
    e = rank(pos)
    v = [sum(x) / 3 for x in zip(rank([w.get('e65') for w in out]), rank([w.get('one') for w in out]), rank([w.get('sd') for w in out]))]
    for w, a, b, h in zip(out, e, v, pos):
        w['E'], w['V'] = round(0.1 + 0.9 * a, 3) if h else 0, round(b, 3)      # 有保全戶者至少 0.1，才不會因排名最後而歸零
    out.sort(key=lambda w: (w['c'], w['t'], w['v']))
    return out, miss


def ask_files(feats, bad, vill, P):
    """查詢助理用：每縣市一檔。s＝收容所 [名稱, 村里, 地址, 人數, 適用災害, 影響範圍, 經度, 緯度]；v＝村里 [名稱, 人口, 65 歲以上 %]"""
    C = rd(os.path.join('villages', 'index.json'))['counties']
    T = {}
    for c, q in C.items():
        for f in rd(os.path.join('villages', q['file']))['feats']:
            a = P.get(f['id'])
            if a:
                T.setdefault(c, {}).setdefault(f['t'], {'s': [], 'v': {}})['v'][f['v']] = [a[0], a[2]]
    for f, xy in [(f['properties'], f['geometry']['coordinates']) for f in feats] + [(p, [None, None]) for p in bad]:
        t = T.setdefault(f['cty'], {}).setdefault(f.get('twn') or '', {'s': [], 'v': {}})
        t['s'].append([f['name'], f.get('vil', ''), f.get('addr', ''), f.get('cap'), f.get('haz', []), f.get('z', []), *xy, '縣市政府的名單裡找不到這處，要先確認' if f.get('chk') else '座標和登記的村里對不上，出發前先確認位置' if f.get('dz') else ''])
    idx = {}
    for c in sorted(T):
        i = C[c]['file'][1:3] if c in C else None
        if i is None:
            continue
        for t in T[c].values():
            t['s'].sort(key=lambda s: (s[1], s[0]))
        wr(f'ask/{i}.json', {'county': c, 'towns': T[c]})
        idx[c] = [i, sorted(x for x in T[c] if x)]
    wr('ask/index.json', idx)
    return idx


# ── 主流程 ────────────────────────────────────────────
def fetch(url, tries=3):
    import requests
    for i in range(tries):
        try:
            r = requests.get(url, timeout=(15, 120), headers={'User-Agent': 'Mozilla/5.0 (FORMOSA)'})
            if r.status_code == 200 and r.content:
                return r.content
        except requests.RequestException as e:
            print(f'  {type(e).__name__}，重試')
        time.sleep(5 * (i + 1))
    raise RuntimeError(f'取用失敗：{url[:70]}')


def ym_list(t):
    y, m = t.year - 1911, t.month
    for _ in range(4):
        m -= 1
        if m == 0:
            y, m = y - 1, 12
        yield f'{y}{m:02d}'


def build(text, P, city=None):
    z = Zones()
    feats, bad = parse_shelters(text, z)
    if len(feats) < 5000:
        raise RuntimeError(f'收容所只有 {len(feats)} 處，不採用')
    stat = merge_city(feats, bad, city or {}, z)
    a, b = relocate(feats, z)
    print(f'  收容所座標核對：{a} 處改用學校的官方位置，{b} 處和登記的村里對不上，標為位置待確認')
    vill, miss = villages(z, feats, P)
    return feats, bad, vill, miss, stat


def main(force=False, get=fetch, t=None):
    t = t or datetime.now(TPE)
    try:
        st = rd(os.path.relpath(STATE, HERE))
    except Exception:
        st = {}
    today = t.strftime('%Y-%m-%d')
    zips = [os.path.relpath(p, HERE).replace(os.sep, '/') + f':{os.path.getsize(p)}' for p in moa_zips()]
    redo = st.get('ver') != VER
    if not force and not redo and zips == st.get('zips', []) and (st.get('checked') == today or t.hour < 3):      # 剛放進新的影響範圍檔案時，不等隔天就處理
        return
    pf = os.path.join('archive', 'base', 'people.json')
    P = {}
    try:
        P = {k: tuple(v) for k, v in rd(pf)['v'].items()}
    except Exception:
        pass
    new = redo
    if not P or (t.day >= 5 and st.get('pop_month') != t.strftime('%Y-%m')):                      # 每月一次；戶政司約月初公布上月資料
        for ym in ym_list(t):
            pop = pages(get, 'ODRP014', ym)
            if len(pop) > 7000:
                hh = next((h for h in (pages(get, 'ODRP019', str(t.year - 1911 - k)) for k in (0, 1, 2)) if len(h) > 7000), [])
                Q = people(pop, hh)
                if len(Q) > 7000:
                    P, new, st['pop'], st['pop_month'] = Q, True, ym, t.strftime('%Y-%m')
                    wr(pf, {'ym': ym, 'v': P})
                break
    try:
        old = rd('impact_geo.json')
    except Exception:
        old = {}
    if force or zips != st.get('zips', []) or any(k not in old for k in GEO):
        g, lack = boundaries(get, GEO if force or zips != st.get('zips', []) else {k: v for k, v in GEO.items() if k not in old})
        st['zips'] = zips
        for k, why in lack.items():
            print(f'影響範圍 {k} 還沒有：{why}')
        if g:
            wr('impact_geo.json', {**old, 'source': '農業部資料開放平臺 J72–J75（115 年 1,753 條土石流潛勢溪流、94 處大規模崩塌潛勢區）', 'asof': today, **g})
            new = True
            print('影響範圍：' + '、'.join(f'{k} {len(v)}' for k, v in g.items()))
        st['geo'] = {k: len(g[k] if k in g else old[k]) for k in GEO if k in g or k in old}
        if len(st['geo']) < len(GEO):
            st['geo_fail'] = st.get('geo_fail', 0) + 1
    cf = os.path.join('archive', 'base', 'city.json')                      # 縣市名單每週更新一次
    try:
        city = rd(cf)
    except Exception:
        city = {}
    if force or not city or (t.date() - datetime.strptime(st.get('city_at', '2000-01-01'), '%Y-%m-%d').date()).days >= 7:
        got = city_lists(get)
        st['city_at'] = today
        if got and {**city, **got} != city:
            city, new = {**city, **got}, True
            wr(cf, city)
    raw = get(SHELTER)
    h = hashlib.sha256(raw).hexdigest()[:16]
    if h != st.get('sha') or new or force:
        feats, bad, vill, miss, stat = build(raw.decode('utf-8-sig'), P, city)
        wr('shelters.geojson', {'type': 'FeatureCollection', 'source': '內政部消防署「避難收容處所點位檔」（政府資料開放平臺 73242），並依縣市政府公開名單更新；已移除管理人姓名與電話', 'asof': today, 'features': feats})
        wr('risk_vill.json', {'asof': today, 'pop': st.get('pop'), 'v': vill})
        wr('ask/risk.json', {'v': [{k: x.get(k) for k in ('c', 't', 'v', 'hh', 'e65', 'sd', 'E', 'V')} for x in vill]})      # 不含範圍座標，查詢助理用
        ask_files(feats, bad, vill, P)
        st.update(sha=h, city=stat, shelters=len(feats), unplaced=[p['cty'] + p.get('twn', '') + p['name'] for p in bad], updated=today, villages=len(vill), unmatched=miss)
        print(f'官方基礎資料：收容所 {len(feats)} 處（另 {len(bad)} 處座標待確認）、坡地災害村里 {len(vill)} 個、人口 {st.get("pop")}')
    else:
        print('官方基礎資料：無改版')
    st['checked'], st['ver'] = today, VER
    wr(os.path.relpath(STATE, HERE), st)


if __name__ == '__main__':
    main('--force' in sys.argv)
