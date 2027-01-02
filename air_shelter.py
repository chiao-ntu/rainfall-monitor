#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""防空疏散避難設施（警政署與各縣市警察局，政府資料開放平臺）→ ask/air/：地圖、附近、FORMOSA 說共用
由 probe_api_latency.py 每小時的排程呼叫；每個來源 25 天重新下載一次，失敗的 12 小時後再試，沒有到期的就不動。

資料：全國約 8 萬處（內政部 2025-04-02 新聞稿：8 萬 2 千多處、可容納約 5,400 萬人）。金門縣沒有開放位置清單。
  · 只取公開清單裡的名稱、位置、地下樓層數、可容納人數、地址；不讀取聯絡人、電話
  · 名稱是私人住宅（○○宅）的只留地址
  · 座標不在資料所寫縣市裡的不上圖，只計數（index.json 的 bad、nogeo），不猜位置
三個看法（Sehida & Chekhov 2023, Human Geography Journal 34, 14–26，以哈爾科夫的避難設施為例：空間、數量、品質）：
  1. 空間：500 公尺內有沒有。cov＝該鄉鎮市區的建物量體（面積×高度，代替人口分布；Mennis 2003, The Professional Geographer 55, 31 的分區密度法）有幾成在任一處 500 公尺內
  2. 數量：可容納人數對上戶籍人口
  3. 品質：地點本身會不會淹水、在不在坡地災害影響範圍內。避難設施要先排除災害潛勢區（Chen et al. 2018, IJERPH 15, 1261）；地下空間在淹水時不能用，所以每一處都標上淹水門檻
只收一般民眾進得去的民防避難設施。機場、港區管制站內、科學園區廠房與發電廠裡的避難設施是給裡面的員工用的（LIMIT）：
外面的人進不去，集中列出來又等於一份重要設施位置清單，所以只留航廈、旅客中心、宿舍、學校這類地方。軍事設施與重要基礎設施的弱點不在這裡彙整。

格式：ask/air/index.json {ver, at, src:{資料集:{org, n, bad, nogeo, at, try, upd, err}}, c:{縣市:[檔名, 處數, 可容納人數, 資料年月]}, t:{鄉鎮市區:[處數, 可容納人數, 戶籍人口, cov, 24 小時 500 毫米以內周圍就會淹 0.3 公尺的處數]}}（縣市警察局的名冊還沒取得的縣市沒有 t）
      ask/air/<序號>.json {c, tw:[鄉鎮市區…], s:[[名稱, 經度×1e5, 緯度×1e5, 鄉鎮序號, 地下樓層數, 可容納人數, 地址, 淹水門檻 15 碼或 0, [影響範圍編號…]或 0, 資料集編號]…]}
執行：python3 air_shelter.py [--force]"""
import csv
import gzip
import io
import json
import math
import os
import re
import struct
import sys
import time
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timedelta, timezone

import base_data as B
import infra_data as I

VER, OUT, DAYS, RETRY, NEAR = 1, 'ask/air', 25, 12, .5
#  資料集編號：(提供機關, 縣市；空白＝跨縣市，照座標分)。同一縣市有好幾版時列最新的那一份，後面的是備援
SRC = {
    '151681': ('臺北市政府警察局', '臺北市'), '123701': ('新北市政府警察局', '新北市'), '167234': ('基隆市警察局', '基隆市'), '151818': ('桃園市政府警察局', '桃園市'),
    '109340': ('新竹縣政府警察局', '新竹縣'), '92430': ('新竹市警察局', '新竹市'), '175041': ('苗栗縣警察局', '苗栗縣'), '169476': ('臺中市政府警察局', '臺中市'),
    '151769': ('彰化縣警察局', '彰化縣'), '151011': ('南投縣政府', '南投縣'), '37544': ('雲林縣警察局', '雲林縣'), '151561': ('嘉義市政府', '嘉義市'), '122729': ('嘉義縣警察局', '嘉義縣'),
    '151677': ('臺南市政府警察局', '臺南市'), '151751': ('高雄市政府警察局', '高雄市'), '151578': ('屏東縣政府警察局', '屏東縣'), '151608': ('宜蘭縣政府', '宜蘭縣'),
    '166468': ('花蓮縣警察局', '花蓮縣'), '173142': ('臺東縣警察局', '臺東縣'), '150913': ('澎湖縣政府', '澎湖縣'), '151745': ('連江縣政府', '連江縣'),
    '161586': ('警政署鐵路警察局', ''), '161584': ('警政署航空警察局', ''), '161585': ('警政署國道公路警察局', ''), '161583': ('警政署保安警察第二總隊', ''),
    '151669': ('警政署基隆港務警察總隊', ''), '151668': ('警政署臺中港務警察總隊', ''), '151666': ('警政署高雄港務警察總隊', ''), '151667': ('警政署花蓮港務警察總隊', ''),
}
LIMIT, OPEN = {'161584', '161583', '151669', '151668', '151666', '151667'}, re.compile('航空?站|旅客|宿舍|中學|國小|社區中心|警察服務')
STEP = 8                                                                       # 一輪最多處理幾個來源，不佔住每小時的排程
SPARE = {'臺中市': '150852', '花蓮縣': '169475'}
TW = timezone(timedelta(hours=8))
now = lambda: datetime.now(TW)
n_ = lambda s: I.norm(s) if hasattr(I, 'norm') else str(s or '').strip()


# ── 讀檔：CSV、JSON、XLSX、ODS ───────────────────────────
def sheet(raw):
    """試算表（XLSX、ODS）→ [[格子…]…]，只用標準函式庫"""
    z = zipfile.ZipFile(io.BytesIO(raw))
    names = z.namelist()
    tag = lambda e: e.tag.rsplit('}', 1)[-1]
    R = []
    if 'content.xml' in names:                                                  # ODS
        for t in ET.fromstring(z.read('content.xml')).iter():
            if tag(t) != 'table-row':
                continue
            row = []
            for c in t:
                if tag(c) not in ('table-cell', 'covered-table-cell'):
                    continue
                rep = next((int(v) for k, v in c.attrib.items() if k.endswith('number-columns-repeated')), 1)
                s = ''.join(''.join(p.itertext()) for p in c if tag(p) == 'p').strip()
                row += [s] * (rep if s or rep < 40 else 1)
            R.append(row)
        return R
    S = []
    if 'xl/sharedStrings.xml' in names:
        S = [''.join(t.text or '' for t in si.iter() if tag(t) == 't') for si in ET.fromstring(z.read('xl/sharedStrings.xml')) if tag(si) == 'si']
    for f in sorted(x for x in names if re.match(r'xl/worksheets/sheet\d+\.xml$', x)):
        for r in ET.fromstring(z.read(f)).iter():
            if tag(r) != 'row':
                continue
            row = []
            for c in r:
                m = re.match(r'([A-Z]+)', c.attrib.get('r', ''))
                k = 0
                for ch in m[1] if m else '':
                    k = k * 26 + ord(ch) - 64
                while m and len(row) < k - 1:
                    row.append('')
                v = next((x.text or '' for x in c if tag(x) == 'v'), None)
                t = c.attrib.get('t')
                row.append((S[int(v)] if t == 's' and v else ''.join(x.text or '' for x in c.iter() if tag(x) == 't') if t == 'inlineStr' else v or '').strip())
            R.append(row)
    return R


HEAD = re.compile('緯|經|地址|容納|容量|座落|lat|address|capacity', re.I)


def tab(raw):
    """→ [dict]；表頭前有標題列的，找到真正的表頭"""
    if raw[:2] == b'PK':
        R = sheet(raw)
    elif raw.lstrip()[:1] in (b'[', b'{') or raw[:4] == b'\xef\xbb\xbf[':
        d = json.loads(raw.decode('utf-8-sig'))
        while isinstance(d, dict):
            d = next((v for v in d.values() if isinstance(v, (list, dict))), [])
        return [{re.sub(r'\s+', '', str(k)): '' if v is None else str(v).strip() for k, v in r.items()} for r in d if isinstance(r, dict)]
    elif raw.lstrip()[:5].lower() in (b'<html', b'<!doc'):
        raise ValueError('拿到的是網頁，不是資料檔')
    else:
        for enc in ('utf-8-sig', 'cp950', 'big5hkscs', 'utf-16'):
            try:
                t = raw.decode(enc)
                break
            except UnicodeDecodeError:
                t = ''
        R = list(csv.reader(io.StringIO(t or raw.decode('utf-8', 'replace'))))
    R = [[str(x).strip() for x in r] for r in R if any(str(x).strip() for x in r)]
    i = next((k for k, r in enumerate(R[:12]) if sum(bool(HEAD.search(x)) for x in r) >= 2), 0)
    H = [re.sub(r'\s+', '', h) for h in R[i]] if R else []
    return [dict(zip(H, r)) for r in R[i + 1:]]


NUM = re.compile(r'\d+(?:\.\d+)?')
DROP = re.compile('電話|手機|聯絡|管理人|負責人|phone|tel|mail|contact', re.I)


def where(r):
    """一列裡的座標：分開兩欄或合在一欄、順序相反、欄名寫反都接受 → (x, y) 或 None"""
    a = [v for k, v in r.items() if re.search('緯|經度|lat|lon|lng|location|座標|^[XY]', k, re.I)]
    v = [float(x) for s in a for x in NUM.findall(str(s).replace(',', ' '))]
    ll = [(x, y) for x in v for y in v if 117.5 < x < 123 and 21 < y < 27]
    tm = [(x, y) for x in v for y in v if 5e4 < x < 4e5 and 2.3e6 < y < 3e6]
    return (ll or tm or [None])[0]


def addr(r):
    a = I.col(r, '^地址$', '^座落$', '^Address', '^StreetDoorPlate$', r'^地址[（(]?街道', '^address', '地址$')
    if not a:
        a = ''.join(str(r.get(k) or '') for k in r if re.search('^(路街|路|街)$|^地址_(路|非路|街)', k))
    p = [(u, I.col(r, *q)) for u, q in (('段', ('^地址_段',)), ('巷', ('^巷$', r'^地址[（(]?巷', '^地址_巷')), ('弄', ('^弄$', r'^地址[（(]?弄', '^地址_弄')), ('號', ('^號$', r'^地址[（(]?號', '^地址_號')))]
    if not re.search(r'\d.*號', a):
        a += ''.join(v if v.endswith(u) else v + u for u, v in p if v and v != '0')
        s = I.col(r, '^附號$', r'^地址[（(]?附號', '^地址_之號')
        if s and s != '0':
            a += f'之{s.lstrip("之-")}'
    return re.sub(r'^\d{3,6}(?=\D)', '', n_(a))


PRIV = re.compile(r'(?<![國社民住])宅$|公館$')


def rows(raw):
    """→ [{n 名稱, xy, f 地下樓層數, q 可容納人數, a 地址}]"""
    out = []
    for r in tab(raw):
        r = {k: v for k, v in r.items() if k and not DROP.search(k)}
        q = NUM.search(I.col(r, '^可?容納人數', '可容納人數', '容量人數', '^容量', '計算容量', '[Cc]apacity').replace(',', ''))
        if not q:
            continue
        n = re.sub(r'\s+', ' ', I.col(r, '建築物名稱', '大樓名稱', 'BuildingName', '^名稱$', '設施名稱')).strip()
        f = NUM.search(I.col(r, '地下.*(樓|層)', '避難樓層', 'floor', 'Basement'))
        out.append({'n': '' if n in ('無', '-', '－', '0') or PRIV.search(n) else n[:40], 'xy': where(r), 'f': min(9, int(float(f[0]))) if f else 0, 'q': min(200000, int(float(q[0]))), 'a': addr(r)[:60]})
    return out


def pull(did, get):
    """一個資料集 → 列。CSV 優先，再 JSON、XLSX、ODS；內容只是「檔案清單」（嘉義縣）的再往下抓"""
    L, err = I.dataset(did, get), '沒有可讀的格式'
    for want in ('CSV', 'JSON', 'XLSX', 'ODS'):
        for u, f, _ in L:
            if f != want:
                continue
            try:
                raw = get(u)
                R = rows(raw)
                if not R:
                    sub = [v for r in tab(raw) for v in r.values() if re.match(r'https?://', str(v)) and re.search(r'\.(csv|ods|xlsx|json)($|\?)|Download', str(v), re.I)]
                    for v in sub[:6]:
                        R += rows(get(v))
                if len(R) >= 2:
                    return R
                err = '內容是空的'
            except Exception as e:
                err = f'{type(e).__name__} {str(e)[:80]}'
    raise RuntimeError(err)


# ── 位置、門檻、涵蓋 ─────────────────────────────────
def place(R, T, cty):
    """→ (上圖的, 沒有座標幾筆, 座標不對幾筆)"""
    out, no, bad, seen = [], 0, 0, set()
    for r in R:
        if not r['xy']:
            no += 1
            continue
        c = T.loc(*r['xy'], cty)
        if not c:
            bad += 1
            continue
        k = (round(c[0], 5), round(c[1], 5), r['n'], r['a'], r['f'], r['q'])
        if k in seen:
            continue
        seen.add(k)
        out.append({**r, 'c': c[:2], 'tw': c[2]})
    return out, no, bad


def zones():
    G = B.rd('impact_geo.json')
    return [(k, B.bbox(R), R) for q in ('df', 'la') for k, R in G[q].items() if R]


def mark(S, Z):
    """淹水門檻（flood_rain.text）與坡地災害影響範圍"""
    import flood_pack as FP
    import flood_rain as FR
    D = {h: FR.Thr(h) for h in FR.HS}
    for i in range(0, len(S), 2000):
        for s, v in zip(S[i:i + 2000], FP.near(D, [s['c'] for s in S[i:i + 2000]])):
            s['w'] = FR.text(v) or 0
    for s in S:
        x, y = s['c']
        s['z'] = [k for k, b, R in Z if b[0] <= x <= b[2] and b[1] <= y <= b[3] and any(B.inside(x, y, r) for r in R)] or 0


def buildings(b):
    """一塊圖磚的每一棟 → (第一個頂點 x, y, 量體)；b 是解開的變長整數。格式見 bld_pack.py"""
    p, x0, y0, out = 0, 0, 0, []

    def v():
        nonlocal p
        r = s = 0
        while True:
            c = b[p]
            p += 1
            r |= (c & 127) << s
            if c < 128:
                return r
            s += 7
    zz = lambda u: (u >> 1) ^ -(u & 1)
    while p < len(b):
        f = v()
        h = v()
        if f & 4:
            v()
        if f & 8:
            v()
        if f & 2:
            v()
        n = v()
        x0 += zz(v())
        y0 += zz(v())
        x = y = a = 0
        for _ in range(n - 1):
            X, Y = x + zz(v()), y + zz(v())
            a += x * Y - X * y
            x, y = X, Y
        out.append((x0, y0, abs(a) / 2 * max(h / 2, 3)))
    return out


def cover(code, P, T):
    """一個縣市：各鄉鎮市區的建物量體有幾成在任一處避難設施 500 公尺內 → {鄉鎮市區: (涵蓋, 全部)}"""
    with open(os.path.join(B.HERE, 'bld', f'{code}.bin'), 'rb') as f:
        b = f.read()
    n = struct.unpack('<I', b[:4])[0]
    H, o = json.loads(b[4:4 + n]), 4 + n
    G = {}
    for x, y in P:
        G.setdefault((int(x / .006), int(y / .006)), []).append((x, y))
    K, out, N, E = {}, {}, 1 << H['z'], H['ext']
    for k, (a, ln, _) in H['t'].items():
        tx, ty = map(int, k.split('/'))
        u = gzip.decompress(b[o + a:o + a + ln])
        for x, y, w in buildings(u):
            lo = (tx + x / E) / N * 360 - 180
            la = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (ty + y / E) / N))))
            q = (round(lo, 3), round(la, 3))                                     # 約 100 公尺一格，同一格裡算同一個答案
            r = K.get(q)
            if r is None:
                i, j = int(q[0] / .006), int(q[1] / .006)
                r = K[q] = (T.at(*q), any(B.km(q, s) <= NEAR for g in (i - 1, i, i + 1) for m in (j - 1, j, j + 1) for s in G.get((g, m), ())))
            if r[0]:
                t = out.setdefault(r[0], [0, 0])
                t[1] += w
                t[0] += w * r[1]
    return out


# ── 主流程 ─────────────────────────────────────────
def load(name, d):
    try:
        return B.rd(name)
    except (OSError, ValueError):
        return d


def due(s, t, force):
    if force or not s:
        return True
    ok, last = s.get('at'), s.get('try') or s.get('at')
    f = lambda v: datetime.strptime(v, '%Y-%m-%d %H:%M').replace(tzinfo=TW)
    return (not ok or t - f(ok) > timedelta(days=DAYS)) and t - f(last) > timedelta(hours=RETRY)


def main(force=False, get=None, only=None, t=None):
    t = t or now()
    get = get or (lambda u: B.fetch(u, 2))
    X = load(f'{OUT}/index.json', {})
    if X.get('ver') != VER:
        X = {'ver': VER, 'src': {}, 'c': {}, 't': {}}
    go = [d for d in SRC if (not only or d in only) and due(X['src'].get(d), t, force)]
    go = sorted(go, key=lambda d: X['src'].get(d, {}).get('try', ''))[:None if force or only else STEP]      # 最久沒試的先做
    if not go:
        return False
    T, Z, new, st = I.Towns(), zones(), {}, t.strftime('%Y-%m-%d %H:%M')
    for d in go:
        org, cty = SRC[d]
        s = X['src'].setdefault(d, {})
        s.update({'org': org, 'try': st})
        try:
            try:
                R = pull(d, get)
            except RuntimeError:
                if cty not in SPARE:
                    raise
                R = pull(SPARE[cty], get)
            if d in LIMIT:
                R = [r for r in R if OPEN.search(r['n'])]
            P, no, bad = place(R, T, cty)
            if not P and d not in LIMIT or s.get('n') and len(P) < s['n'] * .5:                        # 突然少一半以上：多半是檔案壞掉，留著上次的
                raise RuntimeError(f'只有 {len(P)} 處有座標，上次 {s.get("n", 0)} 處')
            new[d] = P
            s.update({'n': len(P), 'nogeo': no, 'bad': bad, 'at': st})
            s.pop('err', None)
        except Exception as e:
            s['err'] = str(e)[:120]
        print(f"  {org}：{s.get('n', 0)} 處" + (f"，{s['err']}" if 'err' in s else '') + (f"，沒有座標 {s.get('nogeo')}、座標不在該縣市 {s.get('bad')}" if d in new and (s.get('nogeo') or s.get('bad')) else ''))
    if any(new.values()):
        for P in new.values():
            mark(P, Z)
        write(X, new, T)
    X['at'] = st
    B.wr(f'{OUT}/index.json', X)
    return True


def wet(w, mm=500):
    import flood_rain as FR
    return bool(w) and w[0] != '-' and FR.MM[24][FR.CH.index(w[0]) - 1] <= mm


def write(X, new, T):
    """各縣市一個檔：這次更新的來源換掉，其他來源沿用舊檔"""
    idx = B.rd('ask/index.json')
    touched = {s['tw'][:3] for P in new.values() for s in P} | {SRC[d][1] for d in new if SRC[d][1]}
    pop = {k: v.get('p') or 0 for k, v in B.rd('hazard.json')['t'].items()}
    code = {v['properties']['COUNTYNAME']: v['properties']['TOWNCODE'][:5] for v in B.rd('town_moi.geojson')['features']}
    for c in sorted(touched):
        f, S = f'{OUT}/{idx[c][0]}.json', []
        old = load(f, {})
        for r in old.get('s', []):
            if r[9] not in new:
                S.append({'n': r[0], 'c': (r[1] / 1e5, r[2] / 1e5), 'tw': old['tw'][r[3]], 'f': r[4], 'q': r[5], 'a': r[6], 'w': r[7], 'z': r[8], 'd': r[9]})
        S += [{**s, 'd': d} for d, P in new.items() for s in P if s['tw'].startswith(c)]
        S.sort(key=lambda s: (s['tw'], s['c'][1], s['c'][0], s['n']))
        tw = sorted({s['tw'] for s in S})
        B.wr(f, {'c': c, 'tw': tw, 's': [[s['n'], round(s['c'][0] * 1e5), round(s['c'][1] * 1e5), tw.index(s['tw']), s['f'], s['q'], s['a'], s['w'], s['z'], s['d']] for s in S]})
        own = [x for x in X['src'].values() if x.get('at') and x.get('org', '')[:3] == c]
        X['c'][c] = [f'{idx[c][0]}.json', len(S), sum(s['q'] for s in S), max([x['at'][:7] for x in own], default='')]
        C = cover(code[c], [s['c'] for s in S], T) if os.path.exists(os.path.join(B.HERE, 'bld', f'{code[c]}.bin')) and own else {}
        for k in [k for k in X['t'] if k.startswith(c)]:
            del X['t'][k]
        for k in ({k for k in pop if k.startswith(c)} | set(tw)) if own else ():
            L = [s for s in S if s['tw'] == k]
            X['t'][k] = [len(L), sum(s['q'] for s in L), pop.get(k, 0), round(100 * C[k][0] / C[k][1]) if C.get(k) and C[k][1] else None, sum(wet(s['w']) for s in L)]


if __name__ == '__main__':
    print('防空疏散避難設施：')
    print('  已更新' if main('--force' in sys.argv) else '  沒有到期的來源')
