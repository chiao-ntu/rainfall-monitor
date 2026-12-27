#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""物資與維生服務據點 → supply.json（地圖點開時才載入）、ask/supply.json（對話用）。由 infra_data.py 每小時 23 分的排程呼叫。

  物資：便利商店、超市與量販店、五金行、市場（OpenStreetMap，ODbL）；各鄉鎮市區的超商登記家數（經濟部 32086，只有地址，用來核對圖上夠不夠完整）
  維生服務：台電、自來水、天然氣與瓦斯行、電信門市（OpenStreetMap）；台水各區處廠所座標（台灣自來水公司 86110）
  救災資源：各機關登記的發電機、抽水機、衛星電話、供水設備、搶通機具、沙包（消防署 77862，每月更新，含座標與數量）
  物資存放點：目前只有嘉義縣 114 年的清單可用（stock_sites.py；臺中市沒有標年份、臺南市是 110 年的舊資料，不採用），只有地點沒有數量
應備量一律用「幾人份」表示：1 人份＝1 個人 1 餐，一天 3 餐；每天食物 2,100 大卡、水 7.5 公升（Sphere 最低標準），比衛福部的主食 0.4 公斤、水 3 公升嚴。
可撐天數＝存量 ÷（人數 × 每天用量），食物和水取先用完的那一樣。
"""
import json
import re

import base_data as B

KIND = {'stock': '物資存放點', 'cvs': '便利商店', 'super': '超市、量販店', 'hw': '五金行', 'market': '市場', 'psvc': '台電服務據點', 'wsvc': '自來水服務據點', 'gsvc': '天然氣公司、瓦斯行', 'tsvc': '電信門市'}
BRAND = (('統一超商', r'7-?-?(eleven|11)|統一超商|seven'), ('全家', r'全家|family'), ('萊爾富', r'萊爾富|hi-?life'), ('OK', r'^ok|ok超商|來來|circlek'))
RES = (('gen', '發電機', r'發電機'), ('pump', '抽水機', r'抽水機'), ('sat', '衛星電話與偏鄉無線電', r'衛星行動電話|衛星電話|應變通訊系統基地台|偏鄉無線電'),
       ('wt', '供水與淨水設備', r'水源供應車|淨水設備'), ('mach', '搶通機具', r'挖土機|鏟裝機|挖掘機|推土機|裝載機|鏟土機'), ('sand', '沙包', r'沙包|砂包|防汛塊|太空包'))
ORG = r'局|處|所|隊|課|科|站|室|公司|中心|分署|學|院|會|廠|營|館|村|里|鄉|鎮|市|區|企業|行|社|庫|場|港|部'


# ── OpenStreetMap ────────────────────────────────────
def kind(t, n):
    """圖資屬性 → 類別；n 為中文名稱"""
    s, o, am = t.get('shop') or '', t.get('office') or '', t.get('amenity') or ''
    b = f"{n}{t.get('brand') or ''}{t.get('operator') or ''}"
    if s == 'convenience':
        return 'cvs'
    if s in ('supermarket', 'wholesale') or s in ('department_store', 'mall', 'general') and re.search('全聯|家樂福|大潤發|好市多|costco|愛買|量販|美廉社|楓康|喜互惠|小北', b, re.I):
        return 'super'
    if s in ('hardware', 'doityourself') or s in ('houseware', 'trade', 'general') and re.search('五金|特力屋|寶雅|振宇|水電材料', b):
        return 'hw'
    if am == 'marketplace':
        return 'market' if n and not re.search('夜市|花市|跳蚤|文創|二手', n) else ''
    if re.search('(台|臺)(灣)?(電力|電).*(服務所|服務中心|營業處|區處|巡修)', n):
        return 'psvc'
    if re.search('自來水.*(服務所|營運所|管理處|事業處|分處|營業|營管)', n) or re.search('(服務所|營運所)$', n) and '自來水' in b:
        return 'wsvc'
    if s == 'gas' or re.search('天然氣|瓦斯', n) and (s or o or am) and not re.search('器材|爐具|廚具|熱水器|加油', n):
        return 'gsvc'
    if (s in ('mobile_phone', 'telecommunication') or o == 'telecommunication') and re.search('中華電信|遠傳|(台|臺)灣大哥大|myfone|亞太|台灣之星|台哥大', b, re.I):
        return 'tsvc'
    return ''


def brand(t, n):
    s = re.sub(r'\s+', '', f"{t.get('brand') or ''}|{n}|{t.get('name') or ''}|{t.get('name:en') or ''}")
    return next((b for b, p in BRAND if any(re.search(p, x, re.I) for x in s.split('|') if x)), '')


def points(pt, T):
    """→ {類別: [[名稱, 經度, 緯度, 鄉鎮市區, 品牌]]}；同名又在 60 公尺內的（同一家畫了點又畫了房子）只留一筆"""
    F = {}
    for k in KIND:
        out, seen = [], {}
        for n, x, y, t in pt.get(k) or []:
            g = T.loc(x, y)
            if not g:
                continue
            b = brand(t, n) if k == 'cvs' else next((w for w, p in (('中華電信', '中華電信'), ('遠傳', '遠傳'), ('台灣大哥大', '大哥大|myfone|台哥大')) if re.search(p, f"{n}{t.get('brand') or ''}", re.I)), '') if k == 'tsvc' else ''
            key = b or n or k
            c = (round(g[0], 3), round(g[1], 3))
            if any(abs(g[0] - a) < 6e-4 and abs(g[1] - o) < 6e-4 for q in ((c[0] + i / 1000, c[1] + j / 1000) for i in (-1, 0, 1) for j in (-1, 0, 1)) for a, o in seen.get((key, round(q[0], 3), round(q[1], 3)), ())):
                continue
            seen.setdefault((key, *c), []).append(g[:2])
            out.append([n or b or KIND[k], *g[:2], g[2], b])
        F[k] = out
    return F


# ── 官方來源 ───────────────────────────────────────────
def relief(get, T):
    """消防署救災資源資料庫：近三年內更新過、位置與所寫縣市相符的，彙整成六類數量"""
    import infra_data as I
    d = json.loads(get(next(u for u, f, _ in I.dataset('77862', get) if f == 'JSON')).decode('utf-8-sig'))['ResourceLocation']
    last = max(r['LastUpdateTime'][:4] for x in d for r in x['ResourceDetail'])
    out = {}
    for x in d:
        q, yr = [0] * len(RES), ''
        for r in x['ResourceDetail']:
            try:
                v = int(float(r['Qty'] or 0))
            except (TypeError, ValueError):
                continue
            for i, (_, _, p) in enumerate(RES):
                if v > 0 and re.search(p, r['resName']):
                    q[i] += v
                    yr = max(yr, r['LastUpdateTime'][:4])
        if not any(q) or int(yr) < int(last) - 2:
            continue
        n, c, tw = I.norm(x['LocationName']), I.norm(x['cityName'])[:3], I.norm(x['townName'])
        g = T.loc(x.get('lon') or '', x.get('lat') or '', c)
        if not g or tw and g[2][3:] != tw and T.at(g[0], g[1], c + tw) != c + tw or not re.search(ORG, n):      # 沒有單位字樣的可能是人名，不列
            continue
        if len(n) <= 5 and c[:2] not in n and tw[:2] not in n:                       # 「民政課」「勤務指揮中心」要看得出是哪裡的
            n = c + tw + n
        k = (n, g[2])
        if k in out:
            out[k][4] = [a + b for a, b in zip(out[k][4], q)]
        else:
            out[k] = [n, *g[:2], g[2], q, yr]
    return list(out.values())


def registered(get, T):
    """經濟部五大超商登記資料 → {鄉鎮市區: 家數}（核准設立中的分公司）"""
    import infra_data as I
    R = I.rows('32086', get, 5000)
    N = {}
    for r in R:
        s = I.col(r, '分公司狀態')
        k = I.addr_town(T, I.norm(I.col(r, '分公司地址')))
        if k and re.match('0?1$|.*核准', s):
            N[k] = N.get(k, 0) + 1
    if sum(N.values()) < 5000:
        raise RuntimeError(f'只對到 {sum(N.values())} 家')
    return N


def water(get, T):
    """台水各區處廠所：只取民眾會去的服務據點（區管理處、服務所、營運所），淨水場、加壓站不列"""
    import infra_data as I
    out = []
    for r in I.rows('86110', get, 100):
        n, a = I.norm(I.col(r, '單位名稱')), I.norm(I.col(r, '地址'))
        if not re.search('服務所|營運所|管理處$', n):
            continue
        g = T.loc(I.col(r, '^X'), I.col(r, '^Y'), I.county(a))
        if g:
            out.append([('' if '自來水' in n else '台水') + n, *g[:2], g[2], ''])
    if len(out) < 60:
        raise RuntimeError(f'只有 {len(out)} 處')
    return out


# ── 產出 ─────────────────────────────────────────────
def stock():
    try:
        return B.rd('opendata/stock_sites.json')['s']
    except Exception:
        return []


def write(S):
    """S {'k': {類別: 列}, 'res': 列, 'reg': {…}, 'at': …} → supply.json（鄉鎮市區改用序號）、ask/supply.json"""
    ST = stock()
    S['k'].pop('stock', None)
    tw = sorted({r[3] for v in (*S['k'].values(), S.get('res') or [], ST) for r in v})
    ix = {k: i for i, k in enumerate(tw)}
    B.wr('supply.json', {'at': S.get('at'), 'tw': tw, 'k': {k: [[r[0], r[1], r[2], ix[r[3]], *([r[4]] if r[4] else [])] for r in v] for k, v in S['k'].items()},
                         'stock': [[r[0], r[1], r[2], ix[r[3]]] for r in ST],
                         'res': [[r[0], r[1], r[2], ix[r[3]], r[4], r[5]] for r in S.get('res') or []], 'reg': S.get('reg') or {}})
    A = {}
    for k, v in S['k'].items():
        for r in v:
            a = A.setdefault(r[3], {}).setdefault(k, [0, []])
            a[0] += 1
            if k != 'cvs' and len(a[1]) < 6 and r[0] not in a[1]:
                a[1].append(r[0])
    for r in sorted(S.get('res') or [], key=lambda r: -(r[4][4] * 5 + r[4][0] + r[4][2] + r[4][1])):
        a = A.setdefault(r[3], {}).setdefault('res', [[0] * len(RES), []])
        a[0] = [x + y for x, y in zip(a[0], r[4])]
        if len(a[1]) < 6:
            a[1].append([r[0], r[4]])
    for r in ST:                                                         # stock：[處數, [名稱]]
        a = A.setdefault(r[3], {}).setdefault('stock', [0, []])
        a[0] += 1
        a[1].append(r[0])
    for k, n in (S.get('reg') or {}).items():
        A.setdefault(k, {})['reg'] = n
    B.wr('ask/supply.json', A)


def read():
    try:
        d = B.rd('supply.json')
        f = lambda v: [[r[0], r[1], r[2], d['tw'][r[3]], *r[4:]] for r in v]
        return {'k': {k: [r + [''] * (5 - len(r)) for r in f(v)] for k, v in d['k'].items()}, 'res': f(d['res']), 'reg': d.get('reg') or {}, 'at': d.get('at')}
    except Exception:
        return {'k': {}, 'res': [], 'reg': {}}
