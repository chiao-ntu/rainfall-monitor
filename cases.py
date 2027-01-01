#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""各地的經典降雨案例 → cases.json（雨量情境「案例」、兵推選情境用）。由 probe_api_latency.py 呼叫，輸入沒有變動就不重算。

每個地方怕的雨不一樣：有的是颱風，有的是西南氣流、梅雨鋒面，東北部常是東北季風與颱風的共伴效應。所以案例是從每個鄉鎮市區自己的觀測挑出來的，不是全臺共用一份名單。
  · 長延時：中央氣象署 CODiS 逐站日雨量（2000 年起，codis_obs.py）。鄉鎮市區代表值＝區內測站最大值，和 FORMOSA 的實測定義相同。
    重播一場案例時，每個鄉鎮市區用自己那幾天下過的雨，不是全臺下一樣大。
  · 短延時：中央氣象署「臺灣氣象觀測要素排序集」各站前三大時雨量、全臺 3、6、12、24 小時前 30 名（opendata/rain_rank.json）；
    其餘延時由 case_more.py 夜間向 CODiS 逐站補抓逐時雨量後併入（archive/obs/hour/）。
  · 有效累積雨量：當日雨量加上前七日每日乘 0.7 遞減（水保署的定義），用來判斷坡地災害有沒有達到警戒值。
  · 當時的災情：交通部公路局歷史災情（2014 年起）在那幾天、那個鄉鎮市區的省道阻斷處數；水保署土石流警戒發布到幾條（case_more.py）；查證過的官方報告摘要。
    當地有重大災情的案例排在最前面，雨量不一定是最大的

降雨型態：氣象署排序集有寫「影響天氣系統」的照它；其餘依日本氣象廳颱風最佳路徑與月份判斷：
  颱風中心距臺灣 500 公里內＝颱風；10 月到隔年 1 月、颱風在 1,500 公里內而且北部、東北部或東部有 200 毫米以上＝共伴效應（颱風外圍環流＋東北季風；Wu, Cheung & Lo 2009, Mon. Wea. Rev. 137, 2049）；
  5、6 月沒有颱風＝梅雨鋒面；7 到 9 月＝西南氣流（雨集中在北部的是鋒面）；其餘月份 10 到 2 月＝東北季風、3 到 4 月＝鋒面。
單一測站的異常值：超過 200 毫米，而且是 25 公里內其他測站最大值的 3 倍以上，視為儀器異常不採用（空間一致性檢查，WMO-No. 8 的作法）。

cases.json：{"towns":[…], "ev":[[起日, 迄日, 名稱, 型態, 最大日雨量, 在哪裡]…], "d":[[各鄉鎮市區最大日雨量]…], "e":[[有效累積雨量]…], "day":[[最大日雨量發生在起日後第幾天]…],
             "h":{鄉鎮市區:{延時:[[毫米, 站名, 時間, 天氣系統或事件名稱]…]}}, "rd":{事件序號:{鄉鎮市區:[落石坍方, 土石流, 路基或橋梁, 淹水]}}, "note":{事件序號:[當時的災情, 出處網址]}, "hit":{鄉鎮市區:[當地有重大災情的事件序號…]}, "al":{事件序號:{鄉鎮市區:[土石流黃色警戒條數, 紅色警戒條數]}}}
執行：python3 cases.py
"""
import glob
import gzip
import hashlib
import json
import math
import os
import sys
from datetime import datetime, timedelta

import base_data as B

VER = 1
DIR = os.path.join(B.HERE, 'archive', 'obs', 'codis')
HOUR = os.path.join(B.HERE, 'archive', 'obs', 'hour')
TOP = 3                                                             # 每個鄉鎮市區的前幾名一定收
WIDE = 40                                                           # 日雨量達 130 毫米（豪雨前標準）的鄉鎮市區在這個數目以上，也收
#  颱風中文名稱（中央氣象署「颱風中文譯名及國際命名對照表」）；同名的颱風後來換過名字，以國際編號為準
TY = dict(s.split(' ') for s in '0010 碧利斯,0020 象神,0105 潭美,0108 桃芝,0116 納莉,0119 利奇馬,0205 雷馬遜,0208 娜克莉,0212 北冕,0216 辛樂克,0306 蘇迪勒,0309 莫拉克,0311 梵高,0313 杜鵑,0319 米勒,0407 敏督利,0417 艾利,0420 海馬,0424 納坦,0427 南瑪都,0505 海棠,0509 馬莎,0513 泰利,0518 丹瑞,0519 龍王,0601 珍珠,0604 碧利斯,0605 凱米,0609 寶發,0613 珊珊,0706 帕布,0708 聖帕,0712 韋帕,0715 柯羅莎,0723 米塔,0807 卡玫基,0808 鳳凰,0809 北冕,0812 如麗,0813 辛樂克,0814 哈格比,0815 薔蜜,0819 梅莎,0903 蓮花,0906 莫拉菲,0908 莫拉克,0917 芭瑪,1006 獅子山,1008 南修,1010 莫蘭蒂,1011 凡那比,1013 梅姬,1105 米雷,1111 南瑪都,1119 奈格,1206 泰利,1207 杜蘇芮,1209 蘇拉,1211 海葵,1214 天秤,1215 布拉萬,1217 杰拉華,1307 蘇力,1308 西馬隆,1312 潭美,1315 康芮,1317 桃芝,1319 天兔,1323 菲特,1407 哈吉貝,1410 麥德姆,1411 哈隆,1416 鳳凰,1506 紅霞,1509 昌鴻,1510 蓮花,1513 蘇迪勒,1515 天鵝,1521 杜鵑,1601 尼伯特,1612 南修,1614 莫蘭蒂,1616 馬勒卡,1617 梅姬,1619 艾利,1709 尼莎,1710 海棠,1713 天鴿,1718 泰利,1720 卡努,1724 海葵,1807 巴比侖,1808 瑪莉亞,1822 山竹,1826 玉兔,1904 木恩,1905 丹娜絲,1909 利奇馬,1911 白鹿,1918 米塔,2004 哈格比,2006 米克拉,2008 巴威,2103 彩雲,2106 烟花,2109 盧碧,2114 璨樹,2118 圓規,2220 尼莎,2222 奈格,2211 軒嵐諾,2212 梅花,2302 瑪娃,2305 杜蘇芮,2306 卡努,2309 蘇拉,2311 海葵,2314 小犬,2403 凱米,2414 葡萄桑,2418 山陀兒,2420 潭美,2421 康芮,2423 桃芝,2425 天兔,2504 丹娜絲,2506 薇帕,2508 竹節草,2511 楊柳,2518 樺加沙,2524 風神,2526 鳳凰,2607 米克拉,2609 巴威,2618 沙德爾,2620 簡拉維'.split(','))
#  大家熟悉的名稱（國家災害防救科技中心災情報告的用法）：沒有颱風、或颱風不是主因的幾場
NAME = {'2007-08-11': ('帕布颱風引進西南氣流', 'sw'), '2013-08-28': ('康芮颱風', 'ty'), '2026-06-25': ('米克拉颱風外圍環流與西南風', 'sw'), '2023-08-03': ('卡努颱風', 'ty'), '2017-10-12': ('卡努颱風外圍環流與東北季風', 'co'), '2005-06-12': ('0612 豪雨', 'mei'), '2006-06-08': ('0609 豪雨', 'mei'), '2012-06-10': ('0610 豪雨', 'mei'), '2017-06-01': ('0601 豪雨', 'mei'), '2018-08-23': ('0823 熱帶低壓豪雨', 'sw'),
        '2019-05-17': ('0517 豪雨', 'mei'), '2020-05-21': ('0522 豪雨', 'mei'), '2020-08-26': ('0826 豪雨（巴威颱風引進西南氣流）', 'sw'), '2021-06-04': ('0604 豪雨（彩雲颱風）', 'ty'), '2021-06-20': ('0620 豪雨', 'mei'), '2021-07-31': ('0730 豪雨', 'sw'),
        '2021-08-05': ('盧碧颱風與 0806 豪雨', 'sw'), '2025-07-27': ('0728 豪雨', 'sw'), '2025-10-19': ('1020 豪雨（風神颱風與東北季風）', 'co'), '2025-11-10': ('鳳凰颱風與東北季風', 'co'), '2017-07-29': ('尼莎、海棠颱風', 'ty'), '2016-09-14': ('莫蘭蒂、馬勒卡颱風', 'ty'), '2026-08-20': ('沙德爾、簡拉維颱風', 'ty')}
#  當時的災情：只寫查證過的官方報告
_N = 'https://den.ncdr.nat.gov.tw/media/'
NOTE = {'2025-09-22': ('馬太鞍溪堰塞湖溢流，土砂洪水沖進光復市區，19 人死亡、5 人失聯（淹水不是當地降雨直接造成，雨量情境算不出來）', 'https://news.pts.org.tw/hotTopic/562'),
        '2009-08-06': ('全臺 758 人死亡及失蹤；甲仙小林村大規模崩塌，南部山區與臺東多處斷橋、土石流', 'https://www.moa.gov.tw/ws.php?id=20198'),
        '2026-06-25': ('屏東縣長治、崁頂、林邊、新園等地積淹水；縣府表示雨量僅次於莫拉克颱風', 'https://www.cna.com.tw/news/aloc/202606260189.aspx'),
        '2024-07-24': ('全臺 3,541 處積淹水、2,132 處新生崩塌；高雄三民、楠梓、左營與臺南安南最多，八掌溪沿岸淹到約 2 公尺', _N + 'mlfbudwn/113年凱米颱風災情彙整報告.pdf'),
        '2018-08-23': ('嘉義縣 116 處積淹水，東石、布袋淹 1 公尺以上達 5 天', _N + '5q1d5rmz/2018年0823豪雨嘉義縣災情分析.pdf'),
        '2025-11-10': ('蘇澳鎮冷泉公園旁淹到 2.84 公尺，阿里史溪沿線最嚴重；內埤、南興一帶土砂洪水', _N + '3tpkktqx/114年-楊柳颱風-1020豪雨及鳳凰颱風.pdf'),
        '2025-10-19': ('新北、臺北、宜蘭、基隆多處積淹水；平溪、汐止、新店、文山邊坡崩塌', _N + '3tpkktqx/114年-楊柳颱風-1020豪雨及鳳凰颱風.pdf'),
        '2025-07-05': ('南投市淹到 1.14 公尺、臺南七股 0.82 公尺；古坑草嶺大規模崩塌形成堰塞湖', _N + 'k13migca/114年-丹娜絲與薇帕颱風災害調查彙整報告.pdf'),
        '2025-07-19': ('44 處積淹水，臺東縣 22 處最多；太麻里、大武邊坡重複崩塌', _N + 'k13migca/114年-丹娜絲與薇帕颱風災害調查彙整報告.pdf'),
        '2020-05-21': ('296 處積淹水，高雄 166 處、屏東 46 處、臺南 42 處', _N + 'doxh2dbv/109年度豪雨及颱風事件災情彙整報告.pdf'),
        '2020-08-26': ('81 處積淹水，高雄 34 處、臺南 32 處；岡山淹了約 10 小時', _N + 'doxh2dbv/109年度豪雨及颱風事件災情彙整報告.pdf'),
        '2023-08-03': ('仁愛鄉親愛村、廬山一帶大範圍崩塌，廬山溫泉區約 60 萬立方公尺土砂', _N + 'paefstnk/112年豪雨及颱風災情彙整報告.pdf'),
        '2023-07-26': ('161 處積淹水，臺東、高雄、花蓮最多；海端鄉利稻崩塌，台 20 線中斷', _N + 'paefstnk/112年豪雨及颱風災情彙整報告.pdf'),
        '2023-09-03': ('188 處積淹水；仁愛鄉塔羅灣溪淤積、南澳鄉碧候溫泉道路崩塌', _N + 'paefstnk/112年豪雨及颱風災情彙整報告.pdf')}
#  當地有重大災情的案例：排在那個鄉鎮市區清單的最前面（地點取自上面的官方報告與新聞）
HIT = {'2025-09-22': '花蓮縣光復鄉,花蓮縣萬榮鄉', '2009-08-06': '高雄市甲仙區,嘉義縣阿里山鄉,臺東縣卑南鄉,南投縣信義鄉', '2026-06-25': '屏東縣長治鄉,屏東縣崁頂鄉,屏東縣林邊鄉,屏東縣新園鄉', '2024-07-24': '高雄市三民區,高雄市楠梓區,高雄市左營區,高雄市鼓山區,高雄市美濃區,高雄市岡山區,高雄市茂林區,臺南市安南區,嘉義縣水上鄉,雲林縣虎尾鎮,彰化縣和美鎮,花蓮縣秀林鄉',
       '2018-08-23': '嘉義縣布袋鎮,嘉義縣東石鄉,嘉義縣鹿草鄉,嘉義縣大林鎮,嘉義縣水上鄉,嘉義縣朴子市', '2025-11-10': '宜蘭縣蘇澳鎮', '2025-10-19': '新北市平溪區,新北市汐止區,新北市新店區,臺北市文山區,宜蘭縣冬山鄉', '2025-07-05': '南投縣南投市,臺南市七股區,雲林縣古坑鄉', '2025-07-19': '臺東縣太麻里鄉,臺東縣大武鄉,花蓮縣富里鄉',
       '2020-05-21': '高雄市楠梓區,高雄市鹽埕區,南投縣仁愛鄉', '2020-08-26': '高雄市岡山區', '2023-08-03': '南投縣仁愛鄉', '2023-07-26': '臺東縣海端鄉', '2023-09-03': '南投縣仁愛鄉,宜蘭縣南澳鄉'}
KIND = {'ty': '颱風', 'co': '共伴效應', 'mei': '梅雨鋒面', 'sw': '西南氣流', 'ne': '東北季風', 'fr': '鋒面'}
NE = ('基隆市', '臺北市', '新北市', '宜蘭縣', '桃園市', '花蓮縣', '臺東縣', '新竹縣')


def sign():
    h = hashlib.md5(f'{VER}{os.path.getsize(__file__)}'.encode())
    for p in sorted(glob.glob(os.path.join(DIR, '*.npz')) + glob.glob(os.path.join(HOUR, '*.json')) + [os.path.join(B.HERE, 'opendata', f) for f in ('rain_rank.json', 'road_events.json')] + [os.path.join(B.HERE, 'archive', 'obs', 'debris_alert.json')]):
        if os.path.basename(p) not in ('recent.npz', 'part.npz', 'state.json') and os.path.exists(p):
            h.update(f'{os.path.basename(p)}{os.path.getsize(p)}'.encode())
    return h.hexdigest()[:12]


def daily(np):
    """→ (日期, 鄉鎮市區, 日×鄉鎮市區的最大日雨量)"""
    import obs_official as OO
    S = B.rd('archive/obs/codis/stations.json')
    T, names = OO.town_of({k: v[:2] for k, v in S.items()}), sorted(B.rd('town_polys.json'))
    ix, D, R, drop = {n: i for i, n in enumerate(names)}, [], [], 0
    for y in sorted(f[:-4] for f in os.listdir(DIR) if f[:4].isdigit() and f.endswith('.npz')) + ['recent']:
        p = os.path.join(DIR, y + '.npz')
        if not os.path.exists(p):
            continue
        with np.load(p, allow_pickle=False) as z:
            sid, day, raw = z['sid'].tolist(), z['day'].tolist(), z['mm']
        mm = np.where(raw == 65535, np.nan, raw / 10.)
        xy = np.array([S[s][:2] if s in S else (0, 0) for s in sid]) * (101.6, 111)
        #  單站異常值
        for d, s in zip(*np.nonzero(np.nan_to_num(mm) > 200)):
            n = np.hypot(*(xy - xy[s]).T) < 25
            n[s] = False
            v = mm[d, n]
            v = v[~np.isnan(v)]
            if len(v) >= 3 and mm[d, s] > 3 * v.max():
                mm[d, s], drop = np.nan, drop + 1
        c, A = np.array([ix.get(T.get(s) or '', -1) for s in sid]), np.full((len(day), len(names)), np.nan)
        for t in np.unique(c[c >= 0]):
            q = np.nan_to_num(mm[:, c == t], nan=-1).max(1)
            A[:, t] = np.where(q < 0, np.nan, q)
        D += day
        R.append(A)
    print(f'  日雨量 {D[0]}～{D[-1]}，單站異常值 {drop} 筆不採用')
    return D, names, np.concatenate(R)


def tracks():
    """日本氣象廳颱風最佳路徑 → {(年, 編號): [(時間, 緯度, 經度)…]}"""
    O, k = {}, None
    with gzip.open(os.path.join(B.HERE, 'archive', 'obs', 'bst_jma.txt.gz'), 'rt', errors='ignore') as f:
        for l in f:
            if l.startswith('66666'):
                y = int(l[6:8])
                k = (1900 + y if y > 50 else 2000 + y, l[6:10])
                O[k] = []
            elif k and l[:8].isdigit():
                a = l.split()
                if a[2] not in '26':                                 # 2＝熱帶低壓（命名前後）、6＝溫帶氣旋，不拿來命名
                    O[k].append((datetime(k[0], int(l[2:4]), int(l[4:6]), int(l[6:8])) + timedelta(hours=8), int(a[3]) / 10, int(a[4]) / 10))
    return O


def near(TC, a, b):
    """這段期間離臺灣最近的颱風 → [(公里, 編號, 緯度)…]"""
    A, Z, O = datetime.fromisoformat(a), datetime.fromisoformat(b) + timedelta(days=1), []
    for (y, k), P in TC.items():
        if abs(y - A.year) < 2:
            q = [(math.hypot((la - 23.7) * 111, (lo - 121) * 101.6), la) for t, la, lo in P if A <= t <= Z]
            if q:
                O.append((min(q)[0], k, min(q)[1]))
    return sorted(O)


def kind(a, b, where, ne, TC, off):
    """→ (名稱, 型態)"""
    m, Q = int(a[5:7]), near(TC, a, b)
    c = Q[0] if Q else None
    day = f'{int(a[:4])} 年 {m} 月 {int(a[8:10])} 日'
    if a in NAME:
        return NAME[a]
    w = ne >= 200
    if c and c[0] <= 1500 and m in (10, 11, 12, 1) and w and (c[0] > 200 or '東北季風' in off) and c[1] in TY:
        return TY[c[1]] + '颱風與東北季風', 'co'
    if c and c[0] <= 500 and c[1] in TY:
        return TY[c[1]] + '颱風', 'ty'
    k = 'mei' if m in (5, 6) else ('fr' if m == 9 and where[:3] in NE else 'sw') if m in (7, 8, 9) else 'ne' if m in (10, 11, 12, 1, 2) else 'fr'
    if '鋒面' in off:
        k = 'mei' if m in (5, 6) else 'fr'
    elif '西南氣流' in off:
        k = 'sw'
    if k == 'sw' and c and c[0] <= 1500 and c[1] in TY:
        return f'{TY[c[1]]}颱風引進西南氣流', 'sw'
    return day + {'mei': '梅雨', 'sw': '西南氣流', 'ne': '東北季風', 'fr': '鋒面'}[k], k


def build():
    import numpy as np
    D, names, R = daily(np)
    V, RK = np.nan_to_num(R), B.rd('opendata/rain_rank.json')['h']
    ix, n130 = {n: i for i, n in enumerate(names)}, (V >= 130).sum(1)
    mark = n130 >= WIDE
    for t in range(len(names)):
        r = V[:, t].copy()
        for _ in range(TOP):
            k = int(r.argmax())
            if r[k] < 80:
                break
            mark[k] = True
            r[max(0, k - 3):k + 4] = 0
    ext, E, i = (n130 >= 3) | mark, [], 0
    while i < len(D):
        if ext[i]:
            j = i
            while j + 1 < len(D) and ext[j + 1] and j - i < 9:
                j += 1
            if mark[i:j + 1].any():
                E.append((i, j))
            i = j + 1
        else:
            i += 1
    #  有效累積雨量：R0 + Σ 0.7^k·R(k 日前)，k＝1…7
    A = V.copy()
    for k in range(1, 8):
        A[k:] += V[:-k] * .7 ** k
    TC, off = tracks(), {}
    for L in RK.values():
        for x in L:
            if x[4]:
                off.setdefault(x[3][:10], x[4])
    ev, d, e, dy, note, at, hit = [], [], [], [], {}, {}, {}
    for a, b in E:
        m = V[a:b + 1]
        t = int(m.max(0).argmax())
        nm, kd = kind(D[a], D[b], names[t], max(m[:, i].max() for i, n in enumerate(names) if n[:3] in NE), TC, ' '.join(off.get(x, '') for x in D[a:b + 1]))
        if D[a] in NOTE:
            note[len(ev)] = list(NOTE[D[a]])
        for x in filter(None, HIT.get(D[a], '').split(',')):
            hit.setdefault(x, []).append(len(ev))
        for k in range(a, b + 1):
            at[D[k]] = len(ev)
        ev.append([D[a], D[b], nm, kd, int(round(m.max())), names[t]])
        has = ~np.isnan(R[a:b + 1]).all(0)
        d.append([int(round(x)) if h else -1 for x, h in zip(m.max(0), has)])
        e.append([int(round(x)) if h else -1 for x, h in zip(A[a:b + 1].max(0), has)])
        dy.append(''.join(str(x) for x in m.argmax(0)))
    for x in set(NOTE) | set(NAME) | set(HIT):
        if x not in {v[0] for v in ev}:
            print(f'  ★ {x} 對不到事件（起日不同），名稱或災情沒有用上')
    #  短延時：官方排序集＋逐時補抓
    H = {}
    for h, L in RK.items():
        for t, s, mm, when, sy in L:
            H.setdefault(t, {}).setdefault(h, []).append([mm, s, when, sy])
    for p in sorted(glob.glob(os.path.join(HOUR, '*.json'))):
        if p.endswith('state.json'):
            continue
        for t, q in B.rd(os.path.relpath(p, B.HERE)).items():
            for h, x in q.items():
                H.setdefault(t, {}).setdefault(h, []).extend(x)
    for t, q in H.items():
        for h, L in q.items():
            seen, out = set(), []
            for x in sorted(L, key=lambda x: -x[0]):
                k = x[2][:10]                                        # 同一天只留最大的
                if k in seen:
                    continue
                seen.add(k)
                n = at.get(k)
                out.append([x[0], x[1], x[2], x[3] or (ev[n][2] if n is not None else '')])
            q[h] = out[:8]
    #  當時省道阻斷
    K = {0: 0, 1: 0, 2: 1, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 3}
    import obs_official as OO
    rd = {}
    X = [x for x in B.rd('opendata/road_events.json')['ev'] if x[0] in at and x[6] and x[7]]
    T = OO.town_of({i: (x[6], x[7]) for i, x in enumerate(X)})
    for i, x in enumerate(X):
        if T.get(i):
            rd.setdefault(at[x[0]], {}).setdefault(T[i], [0, 0, 0, 0])[K.get(x[4], 0)] += 1
    #  當時土石流警戒發布到幾條（case_more.py 向水保署補抓）
    al, P = {}, os.path.join(B.HERE, 'archive', 'obs', 'debris_alert.json')
    if os.path.exists(P):
        Z = B.rd('debris_geo.json')['streams']
        best = {}
        for no, day, lv in B.rd('archive/obs/debris_alert.json')['a']:
            i = (Z.get(no) or {}).get('i') or {}
            if day in at and i:
                best[at[day], no] = max(best.get((at[day], no), 0), lv)
        for (n, no), lv in best.items():
            i = Z[no]['i']
            t = i['County01'] + i['Town01']
            t = t if t in ix else next((q for q in names if q.startswith(t)), '')
            al.setdefault(n, {}).setdefault(t, [0, 0])[lv - 1] += 1
    return {'sig': sign(), 'src': '中央氣象署氣候觀測資料查詢服務（CODiS）、臺灣氣象觀測要素排序集；交通部公路局', 'towns': names, 'kind': KIND, 'ev': ev, 'd': d, 'e': e, 'day': dy, 'h': H, 'rd': rd, 'note': note, 'hit': hit, 'al': al}


def main():
    try:
        if B.rd('cases.json').get('sig') == sign():
            return 0
    except Exception:
        pass
    C = build()
    B.wr('cases.json', C)
    from collections import Counter
    print(f"經典降雨案例 {len(C['ev'])} 場：" + '、'.join(f'{KIND[k]} {n}' for k, n in Counter(x[3] for x in C['ev']).most_common()))
    return 0


if __name__ == '__main__':
    sys.exit(main())
