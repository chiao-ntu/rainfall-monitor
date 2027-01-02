#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""重要設施、優先撤離對象與聯外道路（官方資料為主，GitHub Actions 自動更新）。

為什麼另寫這支：facilities.json 原本靠人工下載檔案建立，醫院、警察機關、海嘯警報臺因為抓不到檔或欄位名稱不同，
一直沒有建起來；長照、社福、維生設施、易成孤島地區則從來沒有。這支每週比對一次官方來源，
每個來源各自獨立：一個抓不到，不影響其他項目，也不會把舊資料清掉。

產出（只更新自己負責的類別，消防、應變中心、露營場、地下水等既有類別不動）
  facilities.json   hosp 醫院、police 警察機關、siren 海嘯警報臺、heli 直升機起降場、care 老人福利機構、nurse 護理之家、
                    disab 身心障礙福利機構、child 兒少安置機構、iso 易成孤島地區、tribe 原住民族部落、
                    power 電廠與變電所、water 淨水場、fuel 加油站
                    每筆 {n 名稱, c [經度, 緯度], tw 縣市鄉鎮市區, …, z 所在的坡地災害影響範圍}
  supply.json       物資與維生服務據點、救災資源（supply_data.py）；road_curve.json 雨量與道路災情的關係（road_hist.py）
  road_risk.json    haz 通過坡地災害影響範圍的路段、mon 公路局監控路段與橋梁、out 易成孤島地區往最近醫院的路線
  ask/fac.json      查詢助理用（不含電話）
  archive/base/infra.json  各來源狀態（筆數、日期、失敗原因）

來源
  醫院：健保署特約醫療院所名冊（168341），位置取 OpenStreetMap 同名醫院
  長照與社福：衛福部社家署名冊（8572、12061、161606）＋衛福部社會福利機構座標檔（165355）；護理之家（115950，含座標）
  易成孤島地區、部落：原住民族委員會（170259、156632）
  海嘯警報臺：警政署（34102）；淨水場：台水公司（36602）；加油站：中油（6065）
  監控路段、監控橋梁：交通部公路局（16193、16194、16195）
  道路、警察機關、直升機起降場、電廠變電所：OpenStreetMap（ODbL）
聯絡人、負責人的姓名與電話屬個資，一律不保留。
"""
import csv
import io
import glob
import json
import os
import re
import xml.etree.ElementTree as ET
import sys
import time
from datetime import datetime

import base_data as B

HERE = B.HERE
STATE = os.path.join('archive', 'base', 'infra.json')
PBF = 'https://download.geofabrik.de/asia/taiwan-latest.osm.pbf'
PBFS = (PBF, 'https://geo2day.com/asia/taiwan.pbf')                 # 兩個站台每天都從 OpenStreetMap 切一份臺灣；第一個連不上就用第二個
RAW = os.path.join(HERE, 'opendata', 'raw', 'datagov')
DAYS = {'osm': 30, 'curve': 30, 'rseg': 30}                                  # 其餘來源每 7 天
CPC = 'https://vipmbr.cpc.com.tw/openData/getStationInfo'


def norm(s):
    return re.sub(r'\s+', '', str(s or '')).replace('台', '臺')


# ── 取得與解析 ────────────────────────────────────────
def osm_file(path, urls=PBFS, tries=2):
    """下載 OpenStreetMap 臺灣圖資。站台擋掉或連不上時換下一個；檔案不完整的不採用"""
    import time

    import requests
    err = None
    if os.path.exists(path):                                       # 長期開著的主機會留著上次的：20 天內的直接用
        if time.time() - os.path.getmtime(path) < 20 * 86400:
            return path
        os.remove(path)
    for u in urls:
        for k in range(tries):
            try:
                with requests.get(u, stream=True, timeout=(20, 300), headers={'User-Agent': 'FORMOSA-rainfall-monitor/1.0 (+https://chiao-ntu.github.io/rainfall-monitor/)'}) as r:
                    r.raise_for_status()
                    n = 0
                    with open(path + '.part', 'wb') as f:
                        for c in r.iter_content(1 << 20):
                            n += f.write(c)
                    want = int(r.headers.get('Content-Length') or 0)
                with open(path + '.part', 'rb') as f:
                    if b'OSMHeader' not in f.read(64) or n < 5e7 or want and n != want:
                        raise RuntimeError(f'檔案不完整（{n / 1e6:.0f} MB）')
                os.replace(path + '.part', path)
                print(f'  OSM 圖資 {n / 1e6:.0f} MB：{u.split("/")[2]}')
                return path
            except (requests.RequestException, RuntimeError, OSError) as e:
                err = e
                print(f'  OSM 圖資 {u.split("/")[2]} 第 {k + 1} 次：{type(e).__name__} {str(e)[:120]}')
                time.sleep(8 * (k + 1))
    raise RuntimeError(f'OSM 圖資都抓不到：{type(err).__name__} {str(err)[:90]}')


def fetch(url, tries=2):
    import requests
    err = ''
    for i in range(tries):
        try:
            r = requests.get(url, timeout=(15, 120), headers={'User-Agent': 'Mozilla/5.0 (FORMOSA)'})
            if r.status_code == 200 and r.content:
                return r.content
            err = f'HTTP {r.status_code}'
        except requests.exceptions.SSLError:
            if 'opendata.mohw.gov.tw' in url:             # 衛福部開放資料站的憑證過期：檔案是公開名冊，後面仍會核對筆數與座標
                r = requests.get(url, timeout=(15, 120), verify=False)
                if r.status_code == 200 and r.content:
                    return r.content
            err = '憑證錯誤'
        except requests.RequestException as e:
            err = type(e).__name__
        time.sleep(4 * (i + 1))
    raise RuntimeError(f'{err or "空白回應"}：{url.split("/")[2]}')


LOCAL = os.path.join('opendata', 'raw', 'infra')
VER = '20261227r'                              # 解析方式有改時換號：下一輪排程就重做一次
SIGN = (('165355', '社福機構代碼'), ('115950', '一般護理之家'), ('8572', '核定總床位數'))


def local(did):
    """GitHub 主機連不到的來源（衛福部、公路局）：人工下載後放在 opendata/raw/infra/，不用改檔名，看內容判斷是哪一種。→ [內容]"""
    out = []
    for f in sorted(glob.glob(os.path.join(HERE, LOCAL, '*'))):
        if not re.search(r'\.(csv|xml)$', f, re.I) or re.search('歷史|災情|示警|高風險', os.path.basename(f)):      # 檔名有「橋梁」的歷史災情不是監控橋梁
            continue
        with open(f, 'rb') as h:
            raw = h.read()
        if f.lower().endswith('.xml') or raw.lstrip(b'\xef\xbb\xbf \r\n')[:1] == b'<':
            m = {'16195': '橋', '16194': '二級', '16193': '一級'}
            if did in m and next((k for k, w in m.items() if w in os.path.basename(f)), '') == did:
                out.append(raw)
            continue
        head = ''.join(table(raw)[0] if table(raw) else [])
        if next((k for k, w in SIGN if w in head), '') == did:
            out.append(raw)
    return out


def dataset(did, get=fetch):
    """政府資料開放平臺目前登記的下載網址（檔名常隨版本改變，不寫死）。→ [(網址, 格式, 說明)]"""
    d = json.loads(get(f'https://data.gov.tw/api/v2/rest/dataset/{did}').decode('utf-8'))['result']
    return [(x['resourceDownloadUrl'], (x.get('resourceFormat') or '').upper(), x.get('resourceDescription') or '') for x in d.get('distribution', []) if x.get('resourceDownloadUrl')]


def table(raw):
    """CSV → [dict]；自動判斷編碼，欄名去空白。"""
    for enc in ('utf-8-sig', 'cp950', 'big5hkscs'):
        try:
            t = raw.decode(enc)
            break
        except UnicodeDecodeError:
            pass
    else:
        t = raw.decode('utf-8', 'replace')
    R = [r for r in csv.reader(io.StringIO(t)) if any(x.strip() for x in r)]
    if not R:
        return []
    H = [re.sub(r'\s+', '', h) for h in R[0]]
    return [dict(zip(H, [x.strip() for x in r])) for r in R[1:]]


def rows(did, get, least):
    """同一資料集有 CSV、JSON、XML 幾種格式時，先用 CSV，讀不到再用 JSON。"""
    err = None
    for want in ('CSV', 'JSON'):
        for u, f, _ in dataset(did, get):
            if f != want:
                continue
            try:
                raw = get(u)
                if want == 'CSV':
                    R = table(raw)
                else:
                    R = json.loads(raw.decode('utf-8-sig'))
                    while isinstance(R, dict):                               # {result: {records: […]}} 之類的外層
                        R = next((v for v in R.values() if isinstance(v, (list, dict))), [])
                if len(R) >= least:
                    return R
            except (RuntimeError, ValueError) as e:
                err = e
    raise RuntimeError(f'{did} 沒有可用的內容（{err}）')


def col(d, *pats):
    """依序用樣式找欄位，回傳第一個有值的。"""
    for p in pats:
        for k, v in d.items():
            if re.search(p, k) and str(v or '').strip():
                return str(v).strip()
    return ''


class Towns:
    def __init__(self):
        self.T = [(k, v[:4], [r for r in v[4] if len(r) >= 3]) for k, v in B.rd('town_polys.json').items()]

    def at(self, x, y, near=''):
        """所在鄉鎮市區；界線外 1 公里內以資料自己寫的縣市（near）為準。"""
        for k, b, R in self.T:
            if b[0] <= x <= b[2] and b[1] <= y <= b[3] and any(B.inside(x, y, r) for r in R):
                if not near or k.startswith(near[:3]):
                    return k
        t = B.TOL
        C = [(min(B.edge_dist(x, y, r) for r in R), k) for k, b, R in self.T if b[0] - t <= x <= b[2] + t and b[1] - t <= y <= b[3] + t and (not near or k.startswith(near[:3]))]
        C = [c for c in C if c[0] <= t]
        return min(C)[1] if C else ''

    def loc(self, x, y, county=''):
        """經緯度或 TWD97（121、119 分帶，X/Y 對調也接受）→ (經度, 緯度, 鄉鎮市區)；不在臺灣或與資料所寫縣市不符 → None"""
        try:
            x, y = float(str(x).replace(',', '')), float(str(y).replace(',', ''))
        except ValueError:
            return None
        ll = lambda a, b: 118 < a < 123 and 21 < b < 27
        tm = lambda a, b: 5e4 < a < 4e5 and 2.3e6 < b < 3e6
        if ll(y, x) or tm(y, x):
            x, y = y, x
        if not (ll(x, y) or tm(x, y)):
            return None
        C = [(x, y)] if ll(x, y) else [B.tm2(x, y), B.tm2(x, y, 119.0)]
        for a, b in C:
            k = self.at(a, b, county)
            if k:
                return round(a, 5), round(b, 5), k
        return None


def county(s):
    m = re.search(r'(..[縣市])', norm(s))
    return m[1] if m else ''


def addr_town(T, a):
    return next((k for k, _, _ in T.T if a.startswith(k)), '')


def nm(s):
    """機構名稱比對用：去掉法人全銜、附設等前綴字。"""
    s = re.sub(r'[（(].*?[)）]', '', norm(s))
    return re.sub(r'(財團|社團|醫療|宗教|基督教|天主教)*法人|私立|市立|縣立|國立|臺灣省|附設|委託.*?經營|股份有限公司', '', s)


# ── 各來源（回傳清單；不足門檻視為異常）─────────────────────
def r_siren(get, T):
    raw = None
    d = os.path.join(RAW, '34102')
    for f in (os.listdir(d) if os.path.isdir(d) else []):
        if f.endswith('.csv'):
            raw = open(os.path.join(d, f), 'rb').read()
    out = []
    for r in table(raw or get(next(u for u, f, _ in dataset('34102', get) if f == 'CSV'))):
        a = norm(col(r, '地址'))
        g = T.loc(col(r, '^X'), col(r, '^Y'), county(a))
        if g and not re.search('停用|刪除|暫停運作', col(r, '站臺名稱', '名稱')):      # 名冊裡留著已經停用的
            out.append({'n': norm(col(r, '站臺名稱', '名稱')), 'c': g[:2], 'tw': g[2], 'a': a, 'lv': '可語音廣播' if col(r, '語音') == '有' else ''})
    return out, 250


def coord_rows(get):
    L = local('165355')
    return table(L[0] if L else get(next(u for u, f, _ in dataset('165355', get) if f == 'CSV')))


KIND = {'care': ({'T0603', 'T0605', 'T0705', 'T0706', 'T0707', 'T0708'}, r'住宿長照|榮譽國民之家', r'日間照顧|老人會$|老人公寓'),
        'disab': ({'T0710'}, r'教養院|養護家園|康復之家', r'基金會$|協會$|聯盟$|日間|福利服務中心')}


def from_coords(get, T, kind):
    """名冊抓不到時，直接由社福機構座標檔依類別取出有住宿的機構（沒有床數）。許可狀態是代碼、意義未公布：只收占 97% 的 C01、C04，其餘少數代碼不收。"""
    code, yes, no = KIND[kind]
    out, seen = [], set()
    for r in coord_rows(get):
        n, a = norm(col(r, '機構名稱')), norm(col(r, '^地址'))
        if not n or (n, a) in seen or col(r, '許可狀態') not in ('C01', 'C04') or re.search(no, n):
            continue
        c = col(r, '次類別')
        if c not in code and not (c in ('T0604', 'T0709', 'T0503') and re.search(yes, n)):
            continue
        seen.add((n, a))
        g = T.loc(col(r, '經度'), col(r, '緯度'), county(a))
        if g:
            out.append({'n': n, 'c': g[:2], 'tw': g[2], 'a': a})
    return out


def r_coords(get, T):
    """衛福部社會福利機構座標檔：{(縣市, 名稱): 座標}、{統一編號: 座標}"""
    N, U = {}, {}
    for r in coord_rows(get):
        if re.search('廢止|撤銷|停業|歇業|註銷|撤回|C0[^14]', col(r, '許可狀態')):
            continue
        c = county(col(r, '地址'))
        x, y = col(r, '經度'), col(r, '緯度')
        if x and y:
            N[(c, nm(col(r, '機構名稱')))] = (x, y)
            u = col(r, '統一編號')
            if len(u) == 8:
                U.setdefault(u, (x, y))
    return N, U


def roster(get, T, did, CO, kind):
    out, miss = [], []
    N, U = CO
    L = [(raw, '') for raw in local(did)]
    for raw, desc in L or [(None, x) for x in dataset(did, get) if x[1] == 'CSV']:
        try:
            if raw is None:
                raw, desc = get(desc[0]), desc[2]
        except RuntimeError:
            if not out and not miss:                                           # 第一個就連不上：同一個網站的其餘檔案不再逐一等逾時
                break
            continue
        rows = table(raw)
        for r in rows:
            n, a = norm(col(r, '機構名稱')), norm(col(r, '地址'))
            if not n:
                continue
            if not county(a):
                a = norm(col(r, '^縣市', '區域別')) + a
            c = county(a) or county(desc)
            p = N.get((c, nm(n))) or U.get(col(r, '統一編號'))
            g = T.loc(*p, c) if p else None
            q = {'n': n, 'c': g[:2] if g else None, 'tw': g[2] if g else addr_town(T, a), 'a': a}
            for k, pats in (('beds', ('核定總床位', '核定床位', r'核定服務人數\(住宿\)', '核定服務人數（住宿）')), ('now', ('實際收容總人數', r'實際服務人數\(住宿\)', '實際服務人數（住宿）'))):
                v = re.sub(r'\D', '', col(r, *pats))
                if v:
                    q[k] = int(v)
            if kind == 'disab' and not q.get('beds'):                  # 只提供日間服務的不列：夜間沒有住民需要撤離
                continue
            (out if g else miss).append(q)
    return out, miss


def r_nurse(get, T):
    out = []
    L = local('115950')
    for r in table(L[0] if L else get(next(u for u, f, _ in dataset('115950', get) if f == 'CSV'))):
        b = re.sub(r'\D', '', col(r, '一般護理之家.*床數'))
        if not b or int(b) == 0:
            continue
        a = norm(col(r, '^地址'))
        g = T.loc(col(r, '經度'), col(r, '緯度'), county(a) or norm(col(r, '縣市別')))
        if g:
            out.append({'n': norm(col(r, '機構名稱')), 'c': g[:2], 'tw': g[2], 'a': a, 'beds': int(b)})
    return out, 300


def r_iso(get, T):
    R = rows('170259', get, 100)
    y = max((col(r, '^年度') for r in R), default='')                       # 清冊若含多個年度，只取最新一年
    R = [r for r in R if col(r, '^年度') == y]
    out = []
    for r in R:
        c = norm(col(r, '^縣市$')) + norm(col(r, '^鄉鎮市區$'))
        g = T.loc(col(r, '經度'), col(r, '緯度'), c)
        if not g:
            continue
        num = lambda *p: int(re.sub(r'\D', '', col(r, *p)) or 0)
        w = re.search(r'[\d.]+', col(r, r'步行時間_?小時$', '步行時間'))
        out.append({'n': norm(col(r, '孤島地區名稱')), 'c': g[:2], 'tw': c, 'y': col(r, '^年度'), 'hh': num('總戶數'), 'pop': num('總人數$'), 'p65': num('65歲以上'), 'baby': num('嬰幼兒'),
                    'sick': num('緊急就醫'), 'walk': float(w[0]) if w else None,
                    'why': [t for t, p in (('水災', '水災或淹水'), ('土石流', '土石流或潛勢區'), ('道路或橋梁中斷', '道路或橋梁中斷')) if re.fullmatch(r'1|是|Y|V|v|✓|■|有', col(r, p) or '')],
                    'hist': bool(re.fullmatch(r'1|是|有|Y|V', col(r, '曾發生災例') or ''))})
    return out, 100


def r_tribe(get, T):
    out, seen = [], set()
    R = rows('156632', get, 400)
    for r in R:
        c = norm(col(r, '^縣市$')) + norm(col(r, '^鄉鎮市區$'))
        g, n = T.loc(col(r, '^經度'), col(r, '^緯度'), c), norm(col(r, '^部落名稱'))
        if g and n and (n, g[2]) not in seen:
            seen.add((n, g[2]))
            out.append({'n': n, 'c': g[:2], 'tw': c, 'lv': norm(col(r, '族別')), 'v': norm(col(r, '^村里'))})
    return out, 500


def r_water(get, T):
    out = []
    for r in table(get(next(u for u, f, _ in dataset('36602', get) if f == 'CSV'))):
        g = T.loc(col(r, '^X'), col(r, '^Y'))
        if g:
            out.append({'n': norm(col(r, '淨水場')), 'c': g[:2], 'tw': g[2], 'lv': '淨水場', 'area': re.sub(r'\s+', '', col(r, '供水轄區'))[:80], 'src': norm(col(r, '原水'))})
    return out, 100


def r_fuel(get, T):
    J = json.loads(get(CPC).decode('utf-8-sig'))
    if isinstance(J, dict):
        J = next((v for v in J.values() if isinstance(v, list)), [])
    out = []
    for r in J:
        if re.search('否|停', str(col(r, '營業中'))):
            continue
        a = norm(col(r, '縣市') + col(r, '鄉鎮') + col(r, '地址'))
        g = T.loc(col(r, '經度'), col(r, '緯度'), county(a))
        if g:
            out.append({'n': norm(col(r, '站名')) + '加油站', 'c': g[:2], 'tw': g[2], 'a': norm(col(r, '地址')), 'lv': norm(col(r, '類別')), 't': col(r, '營業時間')})
    return out, 800


KML = '{http://www.opengis.net/kml/2.2}'


def kml_rows(raw):
    """公路局監控路段實際提供的是 KML：屬性在 SimpleData，線形在 LineString（逐公尺一點，簡化到約 5 公尺）。"""
    out = []
    for p in ET.fromstring(raw).iter(KML + 'Placemark'):
        d = {e.get('name', '').lower(): (e.text or '').strip() for e in p.iter(KML + 'SimpleData')}
        L = [[tuple(float(v) for v in c.split(',')[:2]) for c in (e.text or '').split()] for e in p.iter(KML + 'coordinates')]
        L = max(L, key=len) if L else []
        if len(L) > 1:
            d['line'] = [(round(x, 5), round(y, 5)) for x, y in B.simplify(L, .00005)]
        elif L:
            d['line'] = L
        out.append(d)
    return out


def rule_text(s):
    """公路局的門檻寫法不一（「1小時雨量(mm)大於等於55或…」「10分鐘雨量(mm)大於等於15.0」），統一由 road_now.parse 解析後重寫；未設定的回空字串。"""
    import road_now as R
    return R.text(R.parse(norm(s)))


def xml_rows(raw):
    """公路局 XML → [dict]：找出重複出現、底下有 route 的節點。"""
    import xml.etree.ElementTree as E
    return [{c.tag.split('}')[-1].lower(): (c.text or '').strip() for c in e} for e in E.fromstring(raw).iter() if any(c.tag.split('}')[-1].lower() == 'route' for c in e)]


def pts(s):
    """『121.5,24.1』或『24.1, 121.5』之類的文字 → (經度, 緯度)"""
    v = [float(x) for x in re.findall(r'\d+\.\d+', s or '')]
    x, y = next((a for a in v if 119 < a < 123), None), next((a for a in v if 21 < a < 27), None)
    return (x, y) if x and y else None


def r_mon(get, T):
    out = []
    for did, lv in (('16193', '一級監控路段'), ('16194', '二級監控路段'), ('16195', '一級監控橋梁')):
        L = local(did)
        try:
            raw = L[0] if L else get(dataset(did, get)[0][0])
        except RuntimeError:
            if did == '16195' and out:                                      # 三種分開處理，缺一種不影響其他
                break
            if any(local(k) for k in ('16193', '16194', '16195')):
                continue
            raise
        for r in kml_rows(raw) if b'opengis.net/kml' in raw[:2000] else xml_rows(raw):
            a, b = pts(r.get('start_coordinate')), pts(r.get('end_coordinate'))
            if r.get('line'):
                a, b = r['line'][0], r['line'][-1]
            if not a and not b:
                continue
            a, b = a or b, b or a
            stn = [re.sub(r'^(.+?)-([A-Z0-9]+)-.*$', r'\1（\2）', x.strip()) for x in r.get('rainfall_station', '').split('|') if x.strip()]
            rule = {}
            for k, e in (('預警', 'earlywarning'), ('警戒', 'warning'), ('行動', 'action')):
                V = [x for i in (1, 2, 3) for x in dict.fromkeys(rule_text(y) for y in r.get(f'rule_{e}{i}', '').split('|')) if x]
                if V:
                    import road_now as R
                    rule[k] = R.text(R.parse(' 或 '.join(V)))
            out.append({'n': norm(r.get('route')), 'lv': lv, 'a': a, 'b': b, 'tw': T.at(*a), 'area': norm(r.get('area')), 'unit': norm(r.get('unit')).replace('交通部公路局', ''), 'stn': '、'.join(stn), 'rule': rule, **({'line': r['line']} if len(r.get('line') or []) > 1 else {})})
    return out, 20


# ── OpenStreetMap ────────────────────────────────────
DRIVE = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'road'}


def osm_parse(path):
    """→ (道路 [(座標, 屬性)], 點位 {hosp, police, heli, power})。只取公眾可通行的道路，不含步道、農路專用道。"""
    import osmium
    import supply_data as SD
    ways, pt = [], {'hosp': [], 'police': [], 'heli': [], 'power': [], **{k: [] for k in SD.KIND}}
    zh = lambda t: norm(re.match(r'[\u3400-\u9fff0-9A-Za-z（）()·．\-]*', t.get('name:zh') or t.get('name') or '')[0])

    def kind(t):
        n = zh(t)
        if t.get('amenity') == 'hospital' or t.get('healthcare') == 'hospital':
            return 'hosp' if '醫院' in n and not re.search('動物|寵物|獸醫', n) else ''
        if t.get('amenity') == 'police':
            return 'police' if re.search('派出所|分駐所|分局|警察局|檢查哨|駐在所', n) else ''
        if t.get('aeroway') in ('helipad', 'heliport'):
            return 'heli'
        if t.get('power') in ('plant', 'substation'):
            return 'power' if n and re.search('發電廠|電廠|變電所|開閉所|超高壓', n) else ''
        return SD.kind(t, n) if t.get('shop') or t.get('office') or t.get('amenity') == 'marketplace' else ''

    for o in osmium.FileProcessor(path).with_locations().with_areas(osmium.filter.KeyFilter('amenity', 'healthcare', 'aeroway', 'power', 'shop', 'office')).with_filter(osmium.filter.EmptyTagFilter()):      # 沒有屬性的點（占絕大多數）在讀檔時就略過
        t = o.tags
        if o.is_node():
            if len(t) and (k := kind(t)):
                pt[k].append((zh(t), o.location.lon, o.location.lat, dict(t)))
        elif o.is_area():                                             # 院區、廠區多半畫成面，取外框的中心
            if k := kind(t):
                c = [(n.lon, n.lat) for q in o.outer_rings() for n in q]
                pt[k].append((zh(t), (min(p[0] for p in c) + max(p[0] for p in c)) / 2, (min(p[1] for p in c) + max(p[1] for p in c)) / 2, dict(t)))
        elif o.is_way():
            hw = (t.get('highway') or '').replace('_link', '')
            if hw not in DRIVE or t.get('access') in ('no', 'private'):
                continue
            c = [(n.location.lon, n.location.lat) for n in o.nodes if n.location.valid()]
            if len(c) > 1:
                ways.append((c, {'c': hw, 'name': norm(t.get('name:zh') or t.get('name')), 'ref': t.get('ref') or '', 't': 1 if t.get('tunnel') in ('yes', 'building_passage') else 0, 'b': 1 if t.get('bridge') and t.get('bridge') != 'no' else 0}))
    return ways, pt


POLICE = r'PoliceAddress[^/\\]*\.csv$'


def police(T):
    """警政署「各縣(市)警察(分)局暨所屬分駐(派出)所地址資料」（政府資料開放平臺 5958；下載主機拒絕自動連線，人工下載後放在 opendata/raw/infra/）
    → (版本, [設施])；TWD97 二度分帶座標。沒有檔案回 (None, [])，沿用原有的。"""
    fs = [f for f in sorted(glob.glob(os.path.join(HERE, LOCAL, '*'))) if re.search(POLICE, f)]
    if not fs:
        return None, []
    out, seen = [], set()
    with open(fs[-1], 'rb') as h:
        R = table(h.read())
    for q in R:
        n, a = norm(q.get('中文單位名稱')), norm(q.get('地址'))
        try:
            x, y = float(q['POINT_X']), float(q['POINT_Y'])
        except (KeyError, ValueError):
            continue
        g = None
        for lon0 in ((119.0,) if re.match('澎湖|金門|連江', a) else (121.0,)) + (121.0, 119.0):      # 離島用 119 度中央經線
            g = T.loc(*B.tm2(x, y, lon0))
            if g and (not addr_town(T, a) or g[2][:3] == addr_town(T, a)[:3]):
                break
            g = None
        if not g or (n, g[2]) in seen:
            continue
        seen.add((n, g[2]))
        out.append({'n': n, 'c': g[:2], 'tw': g[2], 'lv': '警察局' if n.endswith('警察局') else '分局' if n.endswith('分局') else '分駐（派出）所' if re.search('派出所|分駐所', n) else '警察單位',
                    'a': a, 'tel': (q.get('電話') or '').strip()})
    return os.path.basename(fs[-1]), out


def osm_points(pt, T):
    F = {}
    for k in ('police', 'heli', 'power'):
        out, seen = [], set()
        for n, x, y, t in pt[k]:
            g = T.loc(x, y)
            if not g or (n, g[2]) in seen and n:
                continue
            seen.add((n, g[2]))
            q = {'n': n or '直升機起降場', 'c': g[:2], 'tw': g[2]}
            if k == 'power':
                q['lv'] = '發電廠' if t.get('power') == 'plant' else '變電所'
            if k == 'police':
                q['lv'] = '警察局' if n.endswith('警察局') else '分局' if n.endswith('分局') else '分駐（派出）所'
            out.append(q)
        F[k] = out
    return F


def hospitals(get, T, pt):
    """健保署名冊的醫學中心、區域醫院、地區醫院。位置先用疾管署公開清單的座標，沒有的取 OpenStreetMap 同名醫院；
    必須落在地址寫的鄉鎮市區（或全名完全相同），對不到的不猜。"""
    d = os.path.join(RAW, '168341')
    f = [x for x in (os.listdir(d) if os.path.isdir(d) else []) if x.endswith('.csv')]
    R = table(open(os.path.join(d, f[0]), 'rb').read() if f else get(dataset('168341', get)[0][0]))
    alias = (('附設民眾診療服務處', ''), ('臺灣大學醫學院附設醫院', '臺大醫院'), ('臺灣大學醫學院附設', '臺大'), ('榮民總醫院', '榮總'), ('大學醫學院附設', '大附設'), ('大學附設', '大附設'), ('醫學大學', '醫'))

    def core(s):
        for p, q in alias:
            s = s.replace(p, q)
        return re.sub('紀念|綜合|醫療', '', re.sub(r'^(衛生福利部|國防部)', '', s))

    #  第二輪：同一鄉鎮市區內，去掉「醫院、紀念、財團法人」這類通用字與地名後，院名主體相同，而且只有一家符合才採用（例：國泰綜合醫院＝國泰醫院總院）
    COMMON = re.compile('.*(財團法人|社團法人|基金會|長老教會|股份有限公司)|國立|市立|縣立|部立|私立|衛生福利部|國防部|佛教|天主教|基督長老教會|醫學院|大學|附設|民眾診療服務處|醫院|醫療|紀念|綜合|總院|分院|院區|兒童|診所|台|臺灣')
    BRAND = (('輔仁大學', '輔大'), ('義守大學', '義大'), ('成功大學', '成大'), ('臺灣大學', '臺大'), ('高雄醫學', '高醫'), ('臺北醫學', '北醫'), ('中山醫學', '中山醫'), ('中國醫藥', '中醫大'), ('三軍總醫院', '三總'), ('榮民總', '榮總'), ('彰化基督教', '彰基'), ('嘉義基督教', '嘉基'), ('屏東基督教', '屏基'), ('埔里基督教', '埔基'))

    def sub(s):
        for p, q in BRAND:
            s = s.replace(p, q)
        return s

    def same_site(w, full, town):
        """圖上寫的是某分院、某院區：只有名冊也寫那個分院，或那個院區就以所在鄉鎮市區命名，才算同一處。"""
        m = re.findall(r'(..)(?:分院|院區|園區)', w)
        return not m or m[-1] in full or m[-1] in town or w == full

    R_ = {k: q for k, _, q in T.T}
    near = lambda g, town: any(B.edge_dist(g[0], g[1], q) <= B.TOL for q in R_.get(town, []))

    def brand(s, town):
        s = sub(s)
        s = COMMON.sub('', s) if len(COMMON.sub('', s)) >= 2 else re.sub('.*(財團法人|社團法人)|醫院', '', s)
        for w in {town[:2], town[3:-1]}:
            s = s.replace(w, '') if len(s.replace(w, '')) >= 2 else s
        return s
    M, ALL = {}, {}
    gov = []
    for did, a, b, c in (('161301', 'hospName', 'longitude', 'latitude'), ('42783', '合約醫院名稱', '經度', '緯度')):
        try:
            gov += [(norm(q.get(a)), q.get(b), q.get(c), {}) for q in table(get(next(u for u, f, _ in dataset(did, get) if f == 'CSV')))] if get else []
        except Exception as e:
            print(f'    疾管署 {did} 略過：{type(e).__name__}')
    for n, x, y, _ in gov + list(pt):
        if re.search('護理之家|護理所|居家|門診|社區|中醫醫院|站$', n):
            continue
        g = T.loc(x, y)
        if g:
            M.setdefault(g[2][:3], []).append((core(nm(n)), nm(n), g))
            ALL.setdefault(g[2], []).append((brand(nm(n), g[2]), n, g))
    out, miss, used = [], [], set()
    for r in sorted(R, key=lambda r: ('分院' in (r.get('醫事機構名稱') or ''), r.get('特約類別') or '')):
        if r.get('特約類別') not in ('1', '2', '3') or r.get('終止合約或歇業日期'):
            continue
        n, a = norm(r['醫事機構名稱']), norm(r['機構地址'])
        full = nm(n.replace('附設民眾診療服務處', ''))
        c, k = county(a), core(full)
        L = [x for x in M.get(c, []) if same_site(x[1], full, x[2][2])]
        C = [(99 if w == full else len(q), g) for q, w, g in L if q == k or w == full or len(q) >= 4 and (q in k or w in full) or len(k) >= 4 and k in q]
        E = [x for x in C if x[0] == 99 and (x[1][2][3:] in a or near(x[1], addr_town(T, a)))]      # 全名完全相同的優先；剛好在行政區界線上的，容許 1 公里
        C = E or [x for x in C if x[1][2][3:] in a]
        b = re.search(r'(.{2})(分院|院區)$', full)
        if b and not any(x[0] == 99 for x in C):                                   # 分院不可對到總院：分院名與總院的院名主體都要出現，而且同一鄉鎮市區
            P = sub(full[:b.start()])
            v = next((q for _, q in BRAND if q in P), COMMON.sub('', P)[:2])
            C = [(len(q), g) for q, w, g in L if len(v) >= 2 and v in sub(w) and b[1] in w and g[2][3:] in a]
        C = [x[1] for x in sorted(C, key=lambda x: -x[0]) if tuple(x[1][:2]) not in used]
        if not C:
            miss.append({'n': n, 'a': a, 'tw': addr_town(T, a), 'lv': {'1': '醫學中心', '2': '區域醫院', '3': '地區醫院'}[r['特約類別']]})
            continue
        used.add(tuple(C[0][:2]))
        out.append({'n': n, 'c': C[0][:2], 'tw': C[0][2], 'a': a, 'lv': {'1': '醫學中心', '2': '區域醫院', '3': '地區醫院'}[r['特約類別']]})
    left = []
    for m in miss:
        full = nm(m['n'].replace('附設民眾診療服務處', ''))
        b, kid = brand(full, m['tw'] or ''), '兒童' in m['n']
        C = {} if not m['tw'] or re.search('(分院|院區)$', full) else {
            tuple(g[:2]): g for q, w, g in ALL.get(m['tw'], []) if len(q) >= 2 and len(b) >= 2 and (q in b or b in q) and ('兒童' in w) == kid and same_site(nm(w), full, m['tw']) and tuple(g[:2]) not in used}
        pts = list(C.values())
        if pts and all(abs(g[0] - pts[0][0]) < .004 and abs(g[1] - pts[0][1]) < .004 for g in pts):      # 同一院區在地圖上有好幾筆也算一家
            used.update(C)
            out.append({'n': m['n'], 'c': pts[0][:2], 'tw': m['tw'], 'a': m['a'], 'lv': m['lv']})
        else:
            left.append(m)
    return out, left


# ── 主流程 ────────────────────────────────────────────
JOBS = (('siren', r_siren), ('nurse', r_nurse), ('iso', r_iso), ('tribe', r_tribe), ('water', r_water), ('fuel', r_fuel))
ROSTER = (('care', '8572', 700), ('disab', '12061', 80))                             # 兒少安置機構基於保護不公布位置，不列


def due(st, k, now):
    s = st.get(k) or {}
    d = lambda v: (now - datetime.strptime(v, '%Y-%m-%d %H:%M')).total_seconds() / 86400 if v else 1e9
    if d(s.get('ok')) < DAYS.get(k, 7):
        return False
    return s.get('fail', 0) < 3 or d(s.get('try')) >= 1              # 連續失敗三次後改成一天試一次


def ask_file(F):
    """查詢助理：{縣市鄉鎮市區: {類別: [[名稱, 地址, 床數或等級, 影響範圍]]}}；位置待確認（F['nopos']）的不上圖，但仍列入"""
    A = {}
    for k in ('hosp', 'care', 'nurse', 'disab', 'child', 'iso', 'heli', 'police'):
        for f in (F.get(k) or []) + ((F.get('nopos') or {}).get(k) or []):
            if not f.get('tw'):
                continue
            x = [f.get('n'), f.get('a', ''), f.get('beds') or f.get('lv') or '', f.get('z') or []]
            if k == 'iso':
                x = [f['n'], f.get('hh'), f.get('pop'), f.get('p65'), f.get('walk'), f.get('out'), f.get('via') or [], f.get('hosp') or '', None if 'self' not in f else int(not any(f['self'].get(q) for q in ('cvs', 'super', 'hw', 'fuel'))), f.get('need')]      # 倒數第二項：對外中斷時走不到任何商店或加油站；最後一項：應備 [人份, 天數]（capacity.py 算好放在 facilities.json）
            A.setdefault(f['tw'], {}).setdefault(k, []).append(x)
    B.wr('ask/fac.json', A)


PROBE = {'107483': '省道管制路段', '15221': '警廣即時路況', '77182': '應變中心道路災情', '77165': '應變中心停電', '77175': '應變中心停水', '77164': '應變中心停氣', '77346': '應變中心電信',
         '32086': '五大超商', '86110': '台水廠所', '6570': '台電服務據點', '84947': '臺中物資存放點', '133979': '嘉義縣物資儲備所', '79982': '臺南物資清冊'}


def probe(st, ts):
    """還沒接進來的官方來源：試一次 GitHub 主機連不連得到，記下回應與開頭一小段內容（archive/base/probe.json），下一版依實際格式接。不影響其他項目。"""
    if st.get('probe'):                              # 2026-12-27 已試過：公路局、警廣、應變中心、台電與三個縣市都不接受 GitHub 主機連線，不再重試
        return
    import requests
    R = {'ver': VER, 'at': ts}
    for did, n in PROBE.items():
        t0 = time.time()
        try:
            u = dataset(did)[0][0]
            with requests.get(u, stream=True, timeout=(10, 30), headers={'User-Agent': 'Mozilla/5.0 (FORMOSA)'}) as r:
                b = next(r.iter_content(4096), b'')
            h = b.decode('utf-8', 'replace') if b'\xef\xbf\xbd' not in b.decode('utf-8', 'replace').encode() else b.decode('cp950', 'replace')
            R[n] = [r.status_code, r.headers.get('content-type', '')[:40], round(time.time() - t0, 1), re.sub(r'\d{2,4}-?\d{6,8}', '（電話）', h)[:900]]
        except Exception as e:
            R[n] = [type(e).__name__, round(time.time() - t0, 1)]
    B.wr('archive/base/probe.json', R)
    st['probe'] = VER
    print('  來源探測：', {k: v[0] for k, v in R.items() if isinstance(v, list)})


def main(force=(), get=fetch, pbf=None, now=None):
    now = now or datetime.now(B.TPE).replace(tzinfo=None)
    try:
        st = B.rd(STATE)
    except Exception:
        st = {}
    fs = [VER] + [f'{os.path.basename(p)}:{os.path.getsize(p)}' for p in sorted(glob.glob(os.path.join(HERE, LOCAL, '*'))) if not p.lower().endswith('.txt') and not re.search(POLICE, p)]
    if fs != st.get('files', []):
        st['files'] = fs
        for k in ('nurse', 'care', 'disab', 'child', 'mon', 'osm', 'relief', 'reg5', 'wsvc', 'curve', 'rseg'):
            st.pop(k, None)
    F = B.rd('facilities.json')
    F.pop('child', None)
    T, did, ts = Towns(), [], now.strftime('%Y-%m-%d %H:%M')
    import supply_data as SD
    SUP, sup0 = SD.read(), 0

    def run(k, fn):
        if not (k in force or 'all' in force or due(st, k, now)):
            return None
        s = st.setdefault(k, {})
        s['try'] = ts
        try:
            r = fn()
            s.update(ok=ts, fail=0, n=len(r) if isinstance(r, list) else s.get('n'))
            s.pop('err', None)
            did.append(k)
            print(f'  {k}：{s["n"]} 筆')
            return r
        except Exception as e:
            s['fail'], s['err'] = s.get('fail', 0) + 1, f'{type(e).__name__} {str(e)[:100]}'
            print(f'  {k} 略過：{s["err"]}')
            return None

    def atleast(r):
        out, lo = r
        if len(out) < lo:
            raise RuntimeError(f'只有 {len(out)} 筆，低於合理下限 {lo}')
        return out

    for k, fn in JOBS:
        r = run(k, lambda: atleast(fn(get, T)))
        if r is not None:
            F[k] = r
    if any(due(st, k, now) or k in force or 'all' in force for k, _, _ in ROSTER):
        try:
            CO = r_coords(get, T)
        except Exception as e:
            CO = None
            print(f'  社福機構座標檔略過：{e}')
        for k, i, lo in ROSTER:
            def job(k=k, i=i, lo=lo):
                if not CO:
                    raise RuntimeError('缺座標檔')
                try:
                    out, miss = roster(get, T, i, CO, k)
                except RuntimeError:                                           # 名冊網站連不上
                    out, miss = [], []
                if len(out) < lo:
                    out, miss = from_coords(get, T, k), []
                st.setdefault(k, {})['nopos'] = len(miss)
                F.setdefault('nopos', {})[k] = miss
                return atleast((out, lo))
            r = run(k, job)
            if r is not None:
                F[k] = r
    mon = run('mon', lambda: atleast(r_mon(get, T)))
    #  物資與維生服務據點（supply_data.py）、道路災情與雨量的關係（road_hist.py）
    for k, fn in (('relief', lambda: atleast((SD.relief(get, T), 1200))), ('reg5', lambda: SD.registered(get, T)), ('wsvc', lambda: SD.water(get, T))):
        r = run(k, fn)
        if r:
            sup0 = 1
            if k == 'wsvc':
                SUP['k'][k] = r
            else:
                SUP['res' if k == 'relief' else 'reg'] = r
    import road_hist as RH
    if RH.years() and RH.years() != (st.get('curve') or {}).get('years'):                 # 測站雨量補進新的年度就重算
        st.setdefault('curve', {}).pop('ok', None)
    if RH.years():
        cv = run('curve', lambda: RH.build(get, T))
        if cv:
            st['curve']['years'] = RH.years()
            B.wr('road_curve.json', cv)
    if os.path.exists(os.path.join(B.HERE, 'opendata', 'road_events.json')):                # 省道落石坍方的學習：雨量補進新的年度，或換了新的災情檔就重算
        import road_learn as RL
        try:
            sig = [B.rd(RL.EVENTS)['asof']] + [f for f in sorted(os.listdir(os.path.join(B.HERE, 'archive', 'obs', 'codis'))) if re.match(r'20\d\d\.npz$', f) and int(f[:4]) >= RL.FIRST]
        except Exception:
            sig = []
        if sig != (st.get('rseg') or {}).get('sig'):
            st.setdefault('rseg', {}).pop('ok', None)
        rs = run('rseg', lambda: RL.build(T))
        if rs:
            st['rseg'].update(sig=sig, n=len(rs['seg']))
            RL.write(rs)
        RL.snap(now)
    ways = None
    try:
        ig = B.rd('impact_geo.json')
        ig = f"{ig.get('asof')} {len(ig.get('df') or {})} {len(ig.get('la') or {})}"
    except Exception:
        ig = None
    if ig and ig != st.get('impact') and (st.get('osm') or {}).get('fail', 0) < 3:                       # 影響範圍有更新時，用完整路網重算一次
        force = (*force, 'osm')
    if 'osm' in force or 'all' in force or due(st, 'osm', now):
        def osm():
            nonlocal ways
            p = pbf
            if not p:
                p = '/tmp/taiwan.osm.pbf'
                osm_file(p)                                          # 手上有 20 天內的就直接用
            import subprocess
            subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', '-c', os.path.join(HERE, 'requirements.txt'), 'osmium', 'numpy', 'scipy'], check=True)
            ways, P = osm_parse(p)
            if len(ways) < (0 if pbf else 100000):
                raise RuntimeError(f'道路只有 {len(ways)} 條')
            F.update({k: v for k, v in osm_points(P, T).items() if v and len(v) >= .7 * len(F.get(k) or []) and not (k == 'police' and st.get('police'))})      # 筆數突然少很多時，保留原有的
            nonlocal sup0
            for k, v in SD.points(P, T).items():
                if v and len(v) >= .7 * len(SUP['k'].get(k) or []) and not (k == 'wsvc' and (st.get('wsvc') or {}).get('ok')):      # 自來水有官方座標時以官方為準
                    SUP['k'][k], sup0 = v, 1
            H, miss = hospitals(get, T, P['hosp'])
            if len(H) >= max(1, .9 * len(F.get('hosp') or [])):
                F['hosp'] = H
                F.setdefault('nopos', {})['hosp'] = miss
                st.setdefault('hosp', {}).update(n=len(H), nopos=len(miss), ok=ts)
            else:
                print(f'    醫院位置只對到 {len(H)} 家，沿用原有的')
            return [0] * len(ways)
        run('osm', osm)
    pv, PO = police(T)                                                     # 警察機關：有警政署的座標檔就用官方的，換了新檔案才重讀
    if PO and len(PO) >= 1200 and pv != st.get('police'):
        F['police'], st['police'] = PO, pv
        did.append('police')
        print(f'  police：{len(PO)} 筆（{pv}）')
    if sup0 or fs[:1] != st.get('sup_ver'):
        st['sup_ver'] = fs[:1]
        SUP['at'] = ts
        SD.write(SUP)
        print('物資與維生服務：' + '、'.join(f'{SD.KIND[k]} {len(v)}' for k, v in SUP['k'].items()) + f"、救災資源 {len(SUP['res'])}")
    if did or ig != st.get('impact') or force:
        z = B.Zones() if ig else None
        F.pop('flv', None)                                              # 設施有更新，讓 flood_pack.py tag 重新標淹水級別
        for k in ('hosp', 'police', 'heli', 'care', 'nurse', 'disab', 'child', 'iso', 'tribe', 'power', 'water', 'fuel', 'fire', 'eoc'):
            for f in F.get(k) or []:
                f.pop('z', None)
                h = z.at(*f['c']) if z else []
                if h:
                    f['z'] = h
        try:
            if ig:
                import roads_net
                roads_net.build(F, z, ways, mon, {**{k: v for k, v in SUP['k'].items() if k in ('cvs', 'super', 'hw')}, 'stock': SD.stock(), 'fuel': [[f['n'], *f['c']] for f in F.get('fuel') or []], 'res': SUP['res']})
                print('  聯外道路分析完成')
        except Exception as e:
            print(f'  聯外道路分析略過：{type(e).__name__} {str(e)[:120]}')
        st['impact'] = ig
        F['counts'] = {k: len(v) for k, v in F.items() if isinstance(v, list)}
        B.wr('facilities.json', F)
        ask_file(F)
        print('重要設施：' + '、'.join(f'{k} {n}' for k, n in F['counts'].items()))
    if get is fetch:
        probe(st, ts)
    B.wr(STATE, st)


if __name__ == '__main__':
    main(tuple(sys.argv[1:]))
