#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""據點整併：同一個地方的不同身分合成一筆 → ask/places.json（地圖的點位、FORMOSA 說的地標查詢共用）。
由 probe_api_latency.py 每小時的排程在設施、收容所更新之後呼叫；來源檔沒有變動就不重做。

為什麼要合：同一所國小在學校、避難收容所、物資存放點三份名冊各出現一次，地圖上變成三個疊在一起的點，看的人要自己猜是不是同一個地方。
合併的依據是「記錄連結」（Fellegi & Sunter 1969, JASA 64, 1183；Christen 2012, Data Matching）：先用距離挑出可能的配對，再比名稱、地址與校地範圍，幾項證據夠了才算同一個地方：
  1. 正規化後的名稱相同（「南投縣中寮鄉中寮國民小學」＝「中寮國小活動中心」），距離 400 公尺內；學校 800 公尺內
  2. 落在校地範圍內，名稱含同一個校名
  3. 門牌相同（同一條路、同一號），距離 200 公尺內
  4. 相距 12 公尺內：同一棟建物裡的不同單位（例如消防分隊樓上的應變中心），放在同一個點上，但各自列名
原始資料一個字都不改，這裡只記「哪幾筆是同一個地方」；對不上的寧可分開，不勉強合。

格式：{ver, sig, k:[類別…], tw:[鄉鎮市區…], n:{類別:筆數}, s:[[名稱, 經度×1e5, 緯度×1e5, 鄉鎮序號, 淹水四碼, [影響範圍編號…]或0, [[類別序號, 原檔第幾筆, 附加, 名稱（和主名稱不同時）]…]]…]}
附加：收容所＝[適用災害（水 1、震 2、土石流 4、海嘯 8）, 可收容人數, 室內 1／室外 2／都有 3, 位置待確認時離登記村里幾公里]；醫院＝等級"""
import hashlib
import json
import os
import re
import sys
import unicodedata

import base_data as B

VER, OUT = 4, 'ask/places.json'
SPOT, SPOT_URL = 'ask/spots.json', 'https://media.taiwan.net.tw/XMLReleaseAll_public/v2.0/Zh_tw/Attraction-json.zip'
SRC = ('facilities.json', 'schools.json', 'shelters.geojson', 'supply.json', 'transport.json')
#  合併後用哪一個身分當主名稱、主圖示（數字小的優先）
KIND = ('eoc', 'hosp', 'fire', 'police', 'school', 'shelter', 'nurse', 'care', 'disab', 'water', 'power', 'airport', 'st_hsr', 'st_tra', 'st_mrt', 'port', 'heli', 'stock', 'res', 'siren', 'psvc', 'wsvc', 'camp', 'tribe', 'gw', 'lsw', 'lsst', 'bm')
ALONE = {'tribe', 'camp'}                                          # 代表一整片範圍或個別業者，不跟別人合
HAZ = {'水災': 1, '震災': 2, '土石流': 4, '海嘯': 8}
SCH = re.compile(r'^(.{1,14}?(?:國中小|中小學|國小|國中|高中職|高中|高職|高工|高商|高農|家商|商工|工商|農工|工農|海事|大學|學院|專科學校|專校|實中|實小|特教學校|中學|小學))')
ROAD = re.compile(r'([^縣市鄉鎮區村里鄰\d]{1,8}?(?:路|街|大道)(?:[一二三四五六七八九十]+段)?(?:\d+巷)?(?:\d+弄)?\d+(?:之\d+)?號)')
CN = dict(zip('1234567890', '一二三四五六七八九十'))


def core(s, tw=''):
    """名稱 → 比對用的核心：去掉縣市鄉鎮、公私立、括號，國民小學＝國小；有校名的只留校名"""
    s = re.sub(r'[\s　・．.\-－_]|[（(【\[].*?[）)】\]]', '', unicodedata.normalize('NFKC', str(s or '')).replace('台', '臺'))
    for p in (tw[:3], tw[3:]):
        if p and s.startswith(p) and len(s) > len(p) + 2:
            s = s[len(p):]
    s = re.sub(r'^(?:[縣市國私]立|立(?=.{2,}(?:國|高|大|中學)))', '', s)
    if len(tw) > 4 and s.startswith(tw[3:-1]) and re.match(r'[鄉鎮市區]', s[len(tw) - 4:len(tw) - 3]):
        s = s[len(tw) - 3:]
    for a, b in (('國民中小學', '國中小'), ('國民小學', '國小'), ('國民中學', '國中'), ('高級中等學校', '高中'), ('高級中學', '高中'), ('高級工業職業學校', '高工'), ('高級商業職業學校', '高商'), ('高級農業職業學校', '高農'), ('高級職業學校', '高職')):
        s = s.replace(a, b)
    m = SCH.match(s)
    return m.group(1) if m else s


def road(a):
    a = unicodedata.normalize('NFKC', str(a or '')).replace('台', '臺').replace(' ', '')
    a = re.sub(r'(\d)-(\d+)號', r'\1之\2號', a)
    a = re.sub(r'(\d)段', lambda m: CN[m.group(1)] + '段', a)
    m = ROAD.search(re.sub(r'^.*?[縣市].{1,3}?[鄉鎮市區](?:.{1,4}?[村里])?(?:\d+鄰)?', '', a))
    return m.group(1) if m else ''


def base(n, tw=''):
    """收容所名稱去掉「室內、操場、三樓禮堂」這些場地字，用來分辨同一個座標上的兩筆是同一處的室內外，還是不同地方共用了一個座標"""
    c = re.sub(r'[\[\]()（）\-－\s]', '', core(n, tw))
    return re.sub(r'(?:[二三四五六]|\d)?樓?(?:室內|室外|戶外|操場|內操場|外操場|大?禮堂|體育館|育樂堂|教室|多?功能教室|視聽教室|綜合教室|餐廳|圖書館|運動場|廣場|前廣場|停車場|草[皮坪]|中正堂|活動中心|空間).*$', '', c) or c


def two(p, q):
    """兩處收容所名稱對不起來＝不同地方"""
    a, b = base(p['n'], p['tw']), base(q['n'], q['tw'])
    return a not in b and b not in a


def load():
    """→ [{k, i, n, c, tw, a, fl, z, x, p}]，順序固定"""
    F, S, H, U, T = (B.rd(f) for f in SRC)
    R, tws = [], sorted(B.rd('town_polys.json'))
    ok = set(tws)
    fix = lambda t: str(t or '').replace('台', '臺')

    def add(k, i, n, c, tw, a='', fl='', z=None, x=0, p=None):      # fl＝15 字的淹水門檻（flood_pack.py tag 的 w）
        if c and n and not re.search('停用|刪除|暫停運作', n):                    # 名冊裡留著已停用的（海嘯警報臺）
            R.append({'k': k, 'i': i, 'n': str(n).strip(), 'c': c, 'tw': fix(tw) if fix(tw) in ok else '', 'a': a, 'fl': fl or '', 'z': z or [], 'x': x, 'p': p})
    for k in ('eoc', 'hosp', 'fire', 'police', 'nurse', 'care', 'disab', 'water', 'power', 'heli', 'siren', 'camp', 'tribe', 'gw', 'lsw', 'lsst', 'bm'):
        for i, f in enumerate(F.get(k) or []):
            add(k, i, f.get('n'), f.get('c'), f.get('tw'), f.get('a'), f.get('w'), f.get('z'), {'醫學中心': 1, '區域醫院': 2}.get(f.get('lv'), 3) if k == 'hosp' else 0)
    for i, f in enumerate(S['feats']):
        add('school', i, f.get('nm') or f['n'], f['c'], f.get('tw'), f.get('a'), p=f.get('p'))
    for i, f in enumerate(H['features']):
        p = f['properties']
        add('shelter', i, p.get('name'), f['geometry']['coordinates'], (p.get('cty') or '') + (p.get('twn') or ''), p.get('addr'), p.get('w'), p.get('z'),
            [sum(HAZ.get(q, 0) for q in p.get('haz') or []), p.get('cap') or 0, (p.get('ind') == '是') + 2 * (p.get('out') == '是')] + ([p['dz']] if p.get('dz') else []))
    tn = U['tw']
    for i, r in enumerate(U.get('stock') or []):
        add('stock', i, r[0], [r[1], r[2]], tn[r[3]])
    for i, r in enumerate(U.get('res') or []):
        add('res', i, r[0], [r[1], r[2]], tn[r[3]])
    for k in ('psvc', 'wsvc'):
        for i, r in enumerate(U['k'].get(k) or []):
            add(k, i, r[0], [r[1], r[2]], tn[r[3]])
    for k in ('st_tra', 'st_hsr', 'st_mrt', 'airport', 'port'):
        for i, f in enumerate(T.get(k) or []):
            m = re.match(r'(.{2}[縣市].{1,3}?[鄉鎮市區])', fix(f.get('a')))
            add(k, i, f.get('n2') or f['n'], f['c'], m.group(1) if m else '', f.get('a'))
    return R, tws


def group(R):
    """記錄連結：回傳每一筆屬於哪一組"""
    G, up, mem = {}, list(range(len(R))), {i: [i] for i in range(len(R))}
    for i, r in enumerate(R):
        r['core'], r['road'], r['sch'] = core(r['n'], r['tw']), road(r['a']), bool(SCH.match(core(r['n'], r['tw'])))
        G.setdefault((int(r['c'][0] / .008), int(r['c'][1] / .008)), []).append(i)

    def find(i):
        while up[i] != i:
            up[i] = up[up[i]]
            i = up[i]
        return i

    def join(a, b, far, w):
        a, b = find(a), find(b)
        if a == b or w == '同一處' and any(R[x]['road'] and R[y]['road'] and R[x]['road'] != R[y]['road'] or R[x]['k'] == R[y]['k'] == 'shelter' and two(R[x], R[y]) for x in mem[a] for y in mem[b]):
            return
        if len(mem[a]) + len(mem[b]) > 14 or any(B.km(R[x]['c'], R[y]['c']) > far for x in mem[a] for y in mem[b]):      # 不讓一個接一個連成一長串
            return
        a, b = min(a, b), max(a, b)
        up[b] = a
        mem[a] += mem.pop(b)
    why = {'名稱': 0, '校地': 0, '門牌': 0, '同一處': 0}
    P = []
    for i, r in enumerate(R):
        if r['k'] in ALONE:
            continue
        gx, gy = int(r['c'][0] / .008), int(r['c'][1] / .008)
        for x in (gx - 1, gx, gx + 1):
            for y in (gy - 1, gy, gy + 1):
                for j in G.get((x, y), ()):
                    q = R[j]
                    if j <= i or q['k'] in ALONE:
                        continue
                    d = B.km(r['c'], q['c'])
                    if d > .8:
                        continue
                    if r['k'] == q['k'] and r['k'] in ('school', 'st_mrt', 'st_tra', 'hosp', 'gw'):      # 同一份名冊裡的兩筆本來就是兩個（分校、不同車站）
                        continue
                    if {r['k'], q['k']} == {'school', 'hosp'}:                        # 大學附設醫院和學院各是各的，不合成一處
                        continue
                    same = r['core'] == q['core'] and len(r['core']) >= 2
                    if same and 'heli' not in (r['k'], q['k']) and d <= (.8 if r['sch'] else .4):
                        P.append((0, d, i, j, '名稱', .9 if r['sch'] else .4))
                        continue
                    s, o = (r, q) if r['k'] == 'school' else (q, r) if q['k'] == 'school' else (None, None)
                    if s and s['p'] and len(s['core']) >= 3 and s['core'] in B.key(o['n']) and any(B.inside(*o['c'], p[0]) for p in s['p']):
                        P.append((1, d, i, j, '校地', .9))
                    elif d <= .2 and r['road'] and r['road'] == q['road'] and r['tw'] == q['tw']:
                        P.append((2, d, i, j, '門牌', .2))
                    elif d <= .012:      # 門牌在不同路上、或兩處收容所名稱對不起來的，join() 不併：是其中一筆的座標有誤
                        P.append((3, d, i, j, '同一處', .03))
    for _, _, i, j, w, far in sorted(P, key=lambda p: p[:4]):
        if find(i) != find(j):
            join(i, j, far, w)
            why[w] += find(i) == find(j)
    return {k: v for k, v in mem.items() if find(k) == k}, why


def flood(R):
    """每一筆的淹水門檻（下到多少毫米會淹到各深度，15 字；flood_rain.text）。學校取校地裡一成面積淹到時的雨量，其他取周圍約 25 公尺內最早的"""
    import numpy as np
    import flood_pack as FP
    import flood_rain as FR
    D = {h: FR.Thr(h) for h in FR.HS}
    K = [r for r in R if not r['fl'] and r['k'] not in ('shelter', 'hosp', 'fire', 'police', 'eoc', 'nurse', 'care', 'disab', 'water', 'power')]      # 這幾類 flood_pack.py tag 已經標過
    A = [r for r in K if not r['p']]
    if A:
        for r, v in zip(A, FP.near(D, [r['c'] for r in A])):
            r['fl'] = FR.text(v) or ''
    for r in K:
        if r['p']:
            P = []
            for q in r['p']:
                x0, y0, x1, y1 = B.bbox([q[0]])
                e = max((x1 - x0), (y1 - y0)) / 14 or 1e-4
                L = [(x0 + (i + .5) * e, y0 + (j + .5) * e) for i in range(int((x1 - x0) / e) + 1) for j in range(int((y1 - y0) / e) + 1)]
                P += [c for c in L if B.inside(*c, q[0])] or [r['c']]
            r['fl'] = FR.text([np.sort(D[h].many(P), 0)[max(0, int(len(P) * .1) - 1)] for h in D]) or ''


def first(L):
    """好幾筆合成一處：各級取最早淹到的"""
    L = [x for x in L if x]
    return ''.join(min((x[i] for x in L), key=lambda c: (c == '-', c)) for i in range(15)) if L else ''


def main_of(L):
    """一處有好幾種身分時，淹水看最要緊的那一種：收容所（在學校裡的連校地一起看）> 醫院、機構 > 其他。旁邊併進來的廁所、圖書館
    不改變收容所能不能用。據點卡片、收容面板、整備量能（capacity.py 讀這裡的值）才會是同一個答案"""
    K = {r['k'] for r in L}
    ks = {'shelter', 'school'} if 'shelter' in K else K & {'hosp', 'nurse', 'care', 'disab'} or K
    return [r for r in L if r['k'] in ks]


def town(c, T):
    """座標 → 縣市＋鄉鎮市區（town_polys.json）；離岸不到 1 公里的（港口、機場）算最近的"""
    best = ''
    for k, v in T.items():
        if v[0] - .01 <= c[0] <= v[2] + .01 and v[1] - .01 <= c[1] <= v[3] + .01:
            if any(B.inside(*c, g) for g in v[4]):
                return k
            d = min(B.edge_dist(*c, g) for g in v[4]) * 108
            if d < 1 and (not best or d < best[0]):
                best = (d, k)
    return best[1] if best else ''


def spots(get=None):
    """觀光署景點（政府資料開放平臺 7777，每天更新）→ ask/spots.json，給「FORMOSA 說」認得太平山、日月潭這些地名。一週抓一次；抓不到就沿用舊檔"""
    import time
    p = os.path.join(B.HERE, SPOT)
    if get is None and (os.environ.get('GITHUB_ACTIONS') != 'true' or os.path.exists(p) and time.strftime('%Y-%m-%d', time.gmtime(time.time() + 28800 - 6 * 86400)) < B.rd(SPOT).get('at', '')):
        return
    import io
    import json
    import zipfile
    raw = (get or B.fetch)(SPOT_URL)
    J = [json.loads(z.read(n).decode('utf-8-sig')) for z in [zipfile.ZipFile(io.BytesIO(raw))] for n in z.namelist() if n.lower().endswith('.json')]

    def rows(o):
        if isinstance(o, list) and o and isinstance(o[0], dict) and 'AttractionName' in o[0]:
            return o
        for v in o.values() if isinstance(o, dict) else o if isinstance(o, list) else ():
            if isinstance(v, (dict, list)):
                q = rows(v)
                if q:
                    return q
        return []
    T, R = B.rd('town_polys.json'), []
    for x in (y for j in J for y in rows(j)):
        try:
            n, c = str(x['AttractionName']).strip(), [float(x['PositionLon']), float(x['PositionLat'])]
        except (KeyError, TypeError, ValueError):
            continue
        t = town(c, T) if n and 118 < c[0] < 123 and 21 < c[1] < 27 else ''
        if t:
            R.append({'k': 'spot', 'n': n, 'c': c, 'tw': t, 'fl': '', 'p': None})
    if len(R) < 2000:
        raise RuntimeError(f'景點只有 {len(R)} 筆，不採用')
    flood(R)
    Z = B.Zones()
    B.wr(SPOT, {'at': time.strftime('%Y-%m-%d', time.gmtime(time.time() + 28800)), 's': [[r['n'], round(r['c'][0] * 1e5), round(r['c'][1] * 1e5), r['tw'], r['fl'], Z.at(*r['c']) or 0] for r in R]})
    print(f'觀光署景點 {len(R):,} 處')


def build():
    R, tws = load()
    T = B.rd('town_polys.json')
    for r in R:
        r['tw'] = r['tw'] or town(r['c'], T)
    flood(R)
    Z = B.Zones()
    for r in R:
        if r['k'] in ('school', 'stock', 'res', 'psvc', 'wsvc', 'siren', 'camp', 'st_tra', 'st_mrt', 'st_hsr') and not r['z']:
            r['z'] = Z.at(*r['c']) or []
    M, why = group(R)
    kn, tn, S = {k: i for i, k in enumerate(KIND)}, {t: i for i, t in enumerate(tws)}, []
    for v in M.values():
        L = sorted((R[i] for i in v), key=lambda r: (kn[r['k']], r['i']))
        a = L[0]
        fl = first([r['fl'] for r in main_of(L)])
        z = sorted({q for r in L for q in r['z']})
        ro = []
        for r in L:
            e = [kn[r['k']], r['i']]
            nm = r['n'] if r['n'] != a['n'] else ''
            if r['x'] or nm:
                e.append(r['x'])
            if nm:
                e.append(nm)
            if r['k'] in ('nurse', 'care', 'disab') and r['fl'] != fl:      # 機構自己的淹水門檻和整處不同的才另外記
                e += [0, ''][len(e) - 2:] + [r['fl']]
            ro.append(e)
        S.append([a['n'], round(a['c'][0] * 1e5), round(a['c'][1] * 1e5), tn.get(next((r['tw'] for r in L if r['tw']), ''), -1), fl, z or 0, ro])
    S.sort(key=lambda s: (s[3], s[6][0][0], s[0]))
    n = {k: sum(r['k'] == k for r in R) for k in KIND}
    return {'ver': VER, 'k': list(KIND), 'tw': tws, 'n': n, 's': S}, why


def back(P):
    """收容所的淹水門檻以整併後的值為準，寫回 shelters.geojson 與 ask/flood.json：據點卡片、收容面板、影響建物、整備量能、FORMOSA 說都是同一個答案。
    重跑一次結果不變（flood_pack.py tag 重標時才會回到單點的值，接著又會跑到這裡）"""
    import flood_rain as FR
    S, A = B.rd('shelters.geojson'), B.rd('ask/flood.json')
    k, n, q = P['k'].index('shelter'), 0, {}
    lv = lambda w, mm: sum(c != '-' and FR.MM[24][FR.CH.index(c) - 1] <= mm for c in w[:5])
    for s in P['s']:
        for r in s[6]:
            if r[0] == k:
                p, w = S['features'][r[1]]['properties'], s[4]
                n += (p.get('w') or '') != w
                p.pop('w', None), p.pop('fl', None)
                if w:
                    p['w'] = w
                    v = ''.join(str(lv(w, mm)) for mm in (200, 350, 500, 650))
                    if v != '0000':
                        p['fl'] = v
                    q.setdefault(p['cty'] + p['twn'], []).append([r[1], [p.get('name', ''), v, w[:5]]])
    for t in q:
        A['t'].setdefault(t, {'km': 0, 'a': [[0, 0, 0]] * 4})            # 緊鄰鄉鎮界的收容所，自己的鄉鎮市區不一定有淹水面積
    for t, e in A['t'].items():
        L = [x for _, x in sorted(q.get(t, []))]
        if L or 'shelter' in e.get('s', {}):
            e.setdefault('s', {})['shelter'] = L
    if n:
        B.wr('shelters.geojson', S)
        B.wr('ask/flood.json', A)
    return n


def sign():
    h = hashlib.md5(str(VER).encode())
    for f in (*SRC, 'impact_geo.json', 'places.py', 'flood/r24.bin'):
        with open(os.path.join(B.HERE, f), 'rb') as g:
            h.update(g.read())
    return h.hexdigest()[:12]


def main():
    try:
        spots()
    except Exception as e:
        print(f'  觀光署景點這次沒抓到，沿用舊檔：{type(e).__name__} {str(e)[:100]}')
    sig = sign()
    try:
        if '--force' not in sys.argv and B.rd(OUT).get('sig') == sig:
            return
    except (OSError, ValueError):
        pass
    P, why = build()
    n = back(P)
    P['sig'] = sign() if n else sig
    B.wr(OUT, P)
    m = sum(len(s[6]) > 1 for s in P['s'])
    print(f"據點整併：{sum(P['n'].values()):,} 筆 → {len(P['s']):,} 處，其中 {m:,} 處有兩種以上身分（{'、'.join(f'{k} {v}' for k, v in why.items())}）")


if __name__ == '__main__':
    main()
