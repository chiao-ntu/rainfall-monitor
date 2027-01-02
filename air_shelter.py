#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""防空疏散避難設施（警政署與各縣市警察局，政府資料開放平臺）→ ask/air/：地圖、附近、FORMOSA 說共用
由 probe_api_latency.py 每小時的排程呼叫；每個來源 25 天重新下載一次，失敗的 12 小時後再試，沒有到期的就不動。

資料：全國約 8 萬處（內政部 2025-04-02 新聞稿：8 萬 2 千多處、可容納約 5,400 萬人）。金門縣沒有開放位置清單。
  · 只取公開清單裡的名稱、位置、地下樓層數、可容納人數、地址；不讀取聯絡人、電話
  · 名稱是私人住宅（○○宅）或只寫類別（公寓、私人住宅大樓、工廠）的只留地址
  · 座標不在資料所寫縣市裡的不上圖，只計數（index.json 的 bad、nogeo），不猜位置
三個看法（Sehida & Chekhov 2023, Human Geography Journal 34, 14–26，以哈爾科夫的避難設施為例：空間、數量、品質）：
  1. 空間：500 公尺內有沒有。cov＝該鄉鎮市區的建物量體（面積×高度，代替人口分布；Mennis 2003, The Professional Geographer 55, 31 的分區密度法）有幾成在任一處 500 公尺內
  2. 數量：可容納人數對上戶籍人口
  3. 品質：地點本身會不會淹水、在不在坡地災害影響範圍內。避難設施要先排除災害潛勢區（Chen et al. 2018, IJERPH 15, 1261）；地下空間在淹水時不能用，所以每一處都標上淹水門檻
只收一般民眾進得去的民防避難設施。機場、港區管制站內、科學園區廠房與發電廠裡的避難設施是給裡面的員工用的（LIMIT）：
外面的人進不去，集中列出來又等於一份重要設施位置清單，所以只留航廈、旅客中心、宿舍、學校這類地方；
縣市名冊裡的電廠、變電所、油庫、營區、監獄（CLOSED）比照辦理。軍事設施與重要基礎設施的弱點不在這裡彙整。

格式：ask/air/index.json {ver, at, src:{資料集:{org, n, bad, nogeo, at, try, upd, err}}, c:{縣市:[檔名, 處數, 可容納人數, 資料年月]}, t:{鄉鎮市區:[處數, 可容納人數, 戶籍人口, cov, 24 小時 500 毫米以內周圍就會淹 0.3 公尺的處數]}}（縣市警察局的名冊還沒取得的縣市沒有 t）
      ask/air/<序號>.json {c, tw:[鄉鎮市區…], s:[[名稱, 經度×1e5, 緯度×1e5, 鄉鎮序號, 地下樓層數, 可容納人數, 地址, 淹水門檻 15 碼或 0, [影響範圍編號…]或 0, 資料集編號]…]}
有些縣市的主機不讓國外連線，GitHub 的主機抓不到。那幾個縣市改由人在國內下載，整理成 opendata/air/ 底下的檔案（檔名不限，照座標判斷是哪個縣市），
程式每一份採用一次（src 的 file＝內容摘要），不必等網路那一邊成功。放進來的檔案不可以有聯絡人、電話。
執行：python3 air_shelter.py [--force]　　python3 air_shelter.py --tidy 原始檔 縣市.csv（去掉聯絡人、電話，只留用得到的欄位）"""
import csv
import gzip
import hashlib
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
READ, HAND = 3, 'opendata/air'                                                 # READ：讀檔規則的版本，改了就全部重讀一次（舊資料留著，讀到新的才換）；HAND：人工下載的檔案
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
        return [{re.sub(r'\s+', '', str(k)): clean(v) for k, v in r.items()} for r in d if isinstance(r, dict)]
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
    return [dict(zip(H, map(clean, r))) for r in R[i + 1:]]


BLANK = re.compile(r'(?:n\s*/?\s*a|null|none|nan|無|[-－—–]+)$', re.I)
clean = lambda v: '' if v is None or BLANK.match(str(v).strip()) else str(v).strip()      # 有的縣市把空格寫成 N/A、null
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
#  只寫類別的不是名稱，叫「公寓」的有一萬多處，分不出是哪一棟 → 只留地址
KIND = re.compile(r'(?:私人|一般|集合|民間|透天|公寓|商業|商辦|辦公|住商|純|住宅|民宅|國宅|社區|大型|合併|混合|、|／|/)*(?:公寓|住宅|民宅|國宅|社區|住家|透天|透天厝|華廈|大樓|大廈|樓房|房屋|建築物?|建物|工廠|廠房|店面|店鋪|店舖|商店|商場|公司|機關|學校|國小|國中|高中|醫院|寺廟|其他)(?:大樓|大廈|住宅|公寓|[（(](?:公司|飯店|工廠|住宅|商店|其他)[)）])?(?:[（(]?無名稱[)）]?)?$')
CLOSED = re.compile('發電廠|電廠|變電[所站]|核能研究所|煉油廠|油庫|營區|靶場|監獄|看守所|加壓站|淨水場|軍司令部|彈藥')
PUBLIC = re.compile('宿舍|[住國軍]宅|大學|學院|[中小]學|醫院')
#  有的名冊把屋主姓名寫在「建築物名稱」：三個字、姓開頭、結尾不像店名或地名的，或兩個姓加兩個字的（冠夫姓），後面接「住宅」的也一樣 → 只留地址。寧可多拿掉幾個店名，也不把人名放上去
SUR = '陳林黃張李王吳劉蔡楊許鄭謝洪郭邱曾廖賴徐周葉蘇莊呂江何蕭羅高潘簡朱鍾游彭詹胡施沈余盧梁趙顏柯翁魏孫戴范方宋鄧杜傅侯曹薛丁卓馬阮董温溫唐藍石蔣古紀姚連馮歐程湯田康姜汪白鄒尤巫鐘涂龔嚴韓袁金童陸夏柳凃邵錢伍倪溂于譚駱熊任甘秦顧毛章史官俞雷粘饒闕凌崔尹孔辛武辜陶段龍韋葛池孟褚殷麥賀賈莫文管關向包丘梅利裴樊'
TAIL = '樓廈園苑居邸莊村宮廟寺社院館店行所局校場站廠堂城廳家坊塔舍處會署宅閣廊灣谷區號座棟第里鄉鎮市街路段期戶大小中國學科醫隊部廚房亭門橋湖河海川江天地人活品勞商械技磚麵納滙匯敦'
WHO = re.compile(f'(?:[{SUR}][\u4e00-\u9fff]{{2}}|[{SUR}]{{2}}[\u4e00-\u9fff]{{2}})(?<![{TAIL}])(?:君|先生|女士|小姐)?(?:等.*)?$|[{SUR}][\u4e00-\u9fff]{{2}}(?:自宅|住宅|民宅|住家)(?:大樓)?$')
SHUT = re.compile('[不未]對?外?開放|暫停|停用|關閉')                          # 備註寫明不開放的不列，免得把人帶到進不去的地方
_no = lambda n: not n or '無名稱' in n or bool(PRIV.search(n) or KIND.match(n) or WHO.match(n))


def name(n):
    """可以放上圖的名稱；人名、類別拿掉，括號內外分開看（「民宅(某某某)」「某某某(透天厝)」「大樓(某某大樓)」「某某社區(某某某)」）"""
    m = re.match(r'(.*?)\s*[(（](.*?)[)）]?(-?\d*)$', n)
    if m:
        a, b = m[1].strip(), m[2].strip()
        home = re.search('透天|住宅|民宅|公寓|住家', b) and KIND.match(b) and re.fullmatch('[\u4e00-\u9fff?]{3}', a)      # 括號裡寫的是住宅類別，外面剛好三個字：多半是屋主
        if home or _no(a):
            n = '' if _no(b) or '?' in b and len(b) < 5 else b
        elif WHO.match(b) or KIND.match(b):
            n = a + m[3]
    return '' if _no(n) else n[:40]




def floors(v):
    """地下幾層。「1.2.3」「1、2」是有那幾層，取最深的；寫「地上」的、數字不合理的（53）當成沒有寫"""
    v = str(v)
    L = [] if '地上' in v else [int(x) for x in re.findall(r'\d+', re.sub(r'\.0+(?!\d)', '', v))]
    return max(L) if L and max(L) <= 9 else 0


def rows(raw):
    """→ [{n 名稱, xy, f 地下樓層數, q 可容納人數, a 地址}]"""
    out = []
    for r in tab(raw):
        r = {k: v for k, v in r.items() if k and not DROP.search(k)}
        q = NUM.search(I.col(r, '^可?容納人數', '可容納人數', '容量人數', '^容量', '計算容量', '[Cc]apacity').replace(',', ''))
        if not q:
            continue
        n = re.sub(r'\s+', ' ', I.col(r, '建築物名稱', '大樓名稱', 'BuildingName', '^名稱$', '設施名稱')).strip()
        if not n and not any(re.search('名稱|BuildingName', k) for k in r):             # 臺中：名稱寫在「類別」欄
            n = I.col(r, '^類別$').strip()
        if CLOSED.search(n) and not PUBLIC.search(n) or SHUT.search(I.col(r, '^備[考註]$', '^[Nn]otes?$')):
            continue
        a = addr(r)[:60]
        out.append({'n': '' if n == '0' else name(n), 'xy': where(r), 'f': floors(I.col(r, '地下.*(樓|層)', '避難樓層', 'floor', 'Basement')) or floors((re.search(r'[Bb]\d(?:[.、,~-]*[Bb]?\d)*$', a) or [''])[0]), 'q': min(200000, int(float(q[0]))), 'a': a})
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
    if ok and s.get('v') != READ:                                                # 讀檔規則改過：不等 25 天，一小時後就重讀
        return t - f(last) > (timedelta(hours=RETRY) if 'err' in s else timedelta(minutes=30))
    return (not ok or t - f(ok) > timedelta(days=DAYS)) and t - f(last) > timedelta(hours=RETRY)


def by_hand(X):
    """opendata/air/ 裡還沒採用過的檔案 → {資料集: (內容摘要, 列)}；照座標看是哪個縣市。網路那一邊之後抓得到時，以時間新的為準"""
    out, d = {}, os.path.join(B.HERE, HAND)
    if not os.path.isdir(d):
        return out
    own, T = {c: k for k, (_, c) in SRC.items() if c}, None
    for f in sorted(os.listdir(d)):
        p = os.path.join(d, f)
        if f.startswith('.') or not f.lower().endswith(('.csv', '.json', '.xlsx', '.ods')):
            continue
        with open(p, 'rb') as h:
            raw = h.read()
        k = hashlib.sha1(raw).hexdigest()[:10] + f'-{READ}'
        if k in [s.get('file') for s in X['src'].values()]:
            continue
        try:
            R = rows(raw)
            T, n = T or I.Towns(), {}
            for r in R[:60]:
                c = r['xy'] and T.loc(*r['xy'], '')
                if c:
                    n[c[2][:3]] = n.get(c[2][:3], 0) + 1
            c = max(n, key=n.get) if n else None
            if c in own:
                out[own[c]] = (k, R)
            print(f'  人工下載 {f}：{c or "看不出是哪個縣市"}，{len(R)} 處')
        except Exception as e:
            print(f'  人工下載 {f}：讀不到，{type(e).__name__} {str(e)[:80]}')
    return out


def tidy(src, dst):
    """原始檔 → 只有用得到的欄位的 CSV，可以放進公開的儲存庫"""
    with open(src, 'rb') as f:
        R = rows(f.read())
    with open(dst, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f)
        w.writerow(['建築物名稱', '地址', '經度', '緯度', '地下樓層數', '可容納人數'])
        w.writerows([r['n'], r['a'], *(r['xy'] or ('', '')), r['f'], r['q']] for r in R)
    print(f'{dst}：{len(R)} 處')


def main(force=False, get=None, only=None, t=None):
    t = t or now()
    get = get or (lambda u: B.fetch(u, 2))
    X = load(f'{OUT}/index.json', {})
    if X.get('ver') != VER:
        X = {'ver': VER, 'src': {}, 'c': {}, 't': {}}
    hand = by_hand(X)
    go = [d for d in SRC if d not in hand and (not only or d in only) and due(X['src'].get(d), t, force)]
    go = [*hand, *sorted(go, key=lambda d: X['src'].get(d, {}).get('try', ''))[:None if force or only else STEP]]      # 最久沒試的先做
    if not go:
        return False
    T, Z, new, st = I.Towns(), zones(), {}, t.strftime('%Y-%m-%d %H:%M')
    for d in go:
        org, cty = SRC[d]
        s = X['src'].setdefault(d, {})
        s.update({'org': org, 'try': st})
        try:
            try:
                R = hand[d][1] if d in hand else pull(d, get)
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
            s.update({'n': len(P), 'nogeo': no, 'bad': bad, 'at': st, 'v': READ})
            s.pop('err', None)
            if d in hand:
                s['file'] = hand[d][0]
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
            if r[9] not in new and not (CLOSED.search(r[0]) and not PUBLIC.search(r[0])):
                S.append({'n': name(r[0]), 'c': (r[1] / 1e5, r[2] / 1e5), 'tw': old['tw'][r[3]], 'f': r[4], 'q': r[5], 'a': r[6], 'w': r[7], 'z': r[8], 'd': r[9]})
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
    if '--tidy' in sys.argv:
        tidy(*sys.argv[sys.argv.index('--tidy') + 1:][:2])
        sys.exit()
    print('防空疏散避難設施：')
    print('  已更新' if main('--force' in sys.argv) else '  沒有到期的來源')
