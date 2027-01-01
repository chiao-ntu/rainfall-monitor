#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""整備量能：各鄉鎮市區在不同雨量下，哪一項先撐不住 → capacity.json（地圖與面板）、ask/capacity.json（對話）。由 probe_api_latency.py 每小時 23 分的排程在 infra_data.py 之後呼叫。

想法：災害是社區的運作受到嚴重擾亂、超出當地應付能力（UNDRR 2017），所以每一項都拿「需求」和「量能」相比。
五項各看各的、不加總：
  · 一項不足不能靠別項補（水不夠，便當再多也沒用）。英國 NEWS2 病況評分也是單一項目達到最高分就要處理；加總等於假設各項可以互相替代（JRC/OECD 2008）。
  · 每項各有自己的門檻，取法地球限度（Steffen 等 2015, Science 347, 1259855）；門檻不自己訂，用已經有的標準。
級別：0 達到標準、1 有條件（要確認）、2 低於標準、9 沒有資料（沒有資料不等於沒問題，一定要標出來）。
  1. 避難收容量能：坡地災害（土石流、大規模崩塌）時，能用的室內收容所（適用土石流、不淹水、不在影響範圍）收得下多少人
     需求＝影響範圍內的人（雨量達到那裡警戒值的才算，扣掉同時在兩種範圍內的）× 會去收容所的比例；比例用 NCDR 2019（衛福部 2011–2018 年 37 場事件）：土石流三到五成，高低兩端都算
     水災不算收容需求：多半往樓上避就好（經濟部水災危險潛勢地區疏散撤離標準作業程序 113.05.27，安全避難處所包含同棟較高樓層），有需要的另外處理；
     who 只記影響人數：[淹水 0.3 公尺以上, 土石流, 大規模崩塌, 淹水 1 公尺以上, 其中住平房的]
     收得下高端 → 0；連低端都收不下 → 2；中間 → 1；收容所沒寫適用災害、算進去就夠的 → 9（資料不全，不能說不足）
  2. 脆弱族群後送：會淹水或在影響範圍內的護理、長照、身障機構，以及有病患的易成孤島地區，有沒有安全的路到醫院
     安全＝不經過影響範圍，也不經過淹水 0.3 公尺以上的路（Pregnolato 等 2017）；有路 → 1（要提早安排），沒有路 → 2（雨下大之前就要走）
  3. 物資存量：可撐天數＝存量 ÷（人數 × 每天用量），食物與水取先用完的（同美國 CDC 的消耗率算法）；和安全存量日數比
     日數＝衛福部要點（112-11-23，易成孤島地區 10 日）與縣市自訂標準取嚴；存量由 opendata/stock_qty.csv 補登，沒有補登的一律標 9
  4. 對外交通：易成孤島地區有沒有路可以避開影響範圍（roads_net.py 的 out）；有 → 1，沒有 → 2
  5. 基礎維生設施：供水到這裡的淨水場、當地的變電所會不會淹水或在影響範圍內；會 → 1，不會 → 0，沒有設施資料 → 9
每個鄉鎮市區的情境：0 只有坡地災害（沒有淹水），1 起是 24 小時 200、350、500、650、800、1000、1200、1500、2000 毫米。依預報顯示時，由 gate() 決定每個鄉鎮市區用哪一種。
"""
import csv
import hashlib
import json
import os
import re
import sys

import base_data as B
import flood_rain as FR
import hazard as HZ

VER = 6                                                            # 算法或格式有改時換號，路線會自動重算
RAIN = (200, 350, 500, 650, 800, 1000, 1200, 1500, 2000)       # 24 小時雨量（毫米）；650 以內是水利署的模擬，以上是 flood_rain.py 依地形推估
IND = ('shelter', 'care', 'stock', 'road', 'life')
DEB = (.3, .5)                                                     # 坡地災害影響範圍內的人會去收容所的比例；水災不推估
DAY0 = 10                                                          # 衛福部：離島與易成孤島地區
DAYS = {'嘉義縣': (14, '嘉義縣地區災害防救計畫（115 年版）'), '宜蘭縣': (15, '宜蘭縣防災實務，公開文件待補')}      # 比衛福部嚴的才列；南投、高雄、臺中都是 10 日
MEAL, WATER, OLD = 3, 7.5, 731                                     # 每人每天 3 人份（餐）、7.5 公升；物資資料超過 731 天不採用
NETF, QTY = os.path.join('flood', 'net.json'), os.path.join('opendata', 'stock_qty.csv')
SAFE, NEAR = .3, .6                                                # 淹水 0.3 公尺以上不能走；機構 600 公尺內接得上安全的路就算


def alerts(E):
    """各鄉鎮市區：土石流保全村里與大規模崩塌潛勢區的警戒值 → {鄉鎮市區: ([(人, 警戒值)…], [(人, 警戒值)…])}；沒有警戒值的當成一定會達到"""
    Z, by, out = B.rd('bld/slope.json')['z'], {}, {}
    for k, v in Z.items():
        if 'DF' in k and v[1]:
            by[v[2]] = min(by.get(v[2], 9999), v[1])
    for t, e in E['t'].items():
        out[t] = ([(x[1], by.get(t + v, 0)) for v, x in (e.get('df') or {}).items()], [(x[2], (Z.get(k) or [0, 0])[1]) for k, x in (e.get('la') or {}).items()])
    return out


def people(E, Z, t, mm):
    """24 小時下 mm 毫米時的影響人數 → ((淹 0.3 公尺以上, 1 公尺以上, 其中住平房的), 土石流, 大規模崩塌, 坡地災害扣掉重複後的人數)；mm＝0：有效累積雨量已經達到警戒值、還沒有淹水"""
    f1, h = (HZ.near(E, t, 24, mm, k) if mm else 0 for k in 'fh')
    f = (max(f1, HZ.near(E, t, 24, mm, 'g')) if mm else 0, f1, h)      # 建物資料不完整的地方只有 1 公尺以上的推估
    df, la = (sum(n for n, a in L if not mm or a <= mm) for L in Z[t])
    x = (E['t'][t].get('x') or [0, 0, 0])
    la2 = la - min(df, la * x[2])                                  # 同時在土石流範圍內的
    return f, df, la, df + la2      # 同時會淹水的人一樣要收容，不扣掉


def days(tw):
    return DAYS.get(tw[:3], (DAY0, ''))[0]


def lv(x, i):
    """第 i 種情境（0 只有坡地災害、1 起是 RAIN 各級雨量）會不會受影響：影響範圍內，或淹水 0.3 公尺以上（w 的第一碼＝24 小時下到第幾級會淹 0.3 公尺）"""
    w = (x.get('w') or '-')[0]
    return bool(x.get('z')) or i > 0 and w != '-' and FR.MM[24][FR.CH.index(w) - 1] <= RAIN[i - 1]


def exposed(F):
    """需要後送的對象：各級雨量中至少一種會受影響的機構，以及有病患的易成孤島地區"""
    out = []
    for k in ('nurse', 'care', 'disab'):
        out += [(x['tw'], x['n'], x['c'], k, x) for x in F.get(k) or [] if x.get('c') and (x.get('z') or (x.get('w') or '-')[0] != '-')]
    out += [(x['tw'], x['n'], x['c'], 'iso', x) for x in F.get('iso') or [] if x.get('c') and x.get('sick')]
    return out


def sign(F):
    h = hashlib.md5()
    for x in [(t, n, c) for t, n, c, _, _ in exposed(F)] + [(x['n'], x['c'], (x.get('w') or '')[:1], bool(x.get('z'))) for x in F.get('hosp') or [] if x.get('c')]:
        h.update(repr(x).encode())
    I = B.rd('impact_geo.json')
    return f"{VER} {F.get('flv')} {I.get('asof')} {h.hexdigest()[:12]}"


def network(F):
    """路網與淹水、影響範圍疊合：每個鄉鎮市區道路淹水的比例、每個後送對象到醫院的路程（公里；None＝沒有路）：[平時, 只避開影響範圍, 各級雨量]"""
    import numpy as np
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import dijkstra
    from scipy.spatial import cKDTree

    import infra_data as I
    import roads_net as N
    G = N.Net(N.local_ways())
    _, pen = G.hits(B.Zones().z)
    xy, m = G.xy, (G.xy[G.u] + G.xy[G.v]) / 2
    br = np.array([bool(p['b'] or p['t']) for _, p in G.W])[G.w]
    D, dep = FR.Thr(24), []
    a, b = D.many(xy), D.many(m)
    q = np.stack([a[G.u], a[G.v], b])                              # 路段兩端與中間
    c = q.min(0)                                                   # 能不能走：取最早淹到的
    c[br] = FR.NO
    for mm in RAIN:
        dep.append(D.cls(c, mm))
    T = I.Towns()
    tw = np.full(len(m), -1)
    names = [k for k, _, _ in T.T]
    for i, (_, bb, R) in enumerate(T.T):
        q = np.flatnonzero((m[:, 0] >= bb[0]) & (m[:, 0] <= bb[2]) & (m[:, 1] >= bb[1]) & (m[:, 1] <= bb[3]) & (tw < 0))
        if len(q):
            z = np.zeros(len(q), bool)
            for r in R:
                z |= G.inside(m[q, 0], m[q, 1], [r])
            tw[q[z]] = i
    ok = tw >= 0
    tot = np.bincount(tw[ok], G.len[ok], len(names))
    sh = np.array([np.bincount(tw[ok], G.len[ok] * sum(D.cls(v, mm)[ok] >= 3 for v in q) / 3, len(names)) / np.maximum(tot, 1) for mm in RAIN])       # 3＝淹水 1 公尺以上
    street = {k: [round(float(v), 4) for v in sh[:, i]] for i, k in enumerate(names) if tot[i] > 0}
    n, f = len(xy), np.array([.9157, 1.])
    X = exposed(F)
    tree = cKDTree(xy * f)
    near = [tree.query_ball_point(np.array(x[2]) * f, NEAR / 111) for x in X]
    H = [h for h in F.get('hosp') or [] if h.get('c')]
    hn = [tree.query_ball_point(np.array(h['c']) * f, .5 / 111) for h in H]
    km = []
    for i in range(-1, len(RAIN) + 1):                             # -1＝平時、0＝只避開影響範圍
        keep = np.ones(len(G.u), bool) if i < 0 else pen == 0 if i == 0 else (dep[i - 1] < 1) & (pen == 0)
        on = np.zeros(n, bool)
        on[G.u[keep]] = on[G.v[keep]] = True
        s = np.unique([j for h, L in zip(H, hn) if i < 0 or not lv(h, i) for j in L if on[j]]).astype(int)
        u, v, c = np.minimum(G.u, G.v)[keep], np.maximum(G.u, G.v)[keep], G.len[keep] / 1000 + 1e-6
        o = np.lexsort((c, v, u))
        o = o[np.r_[True, (u[o][1:] != u[o][:-1]) | (v[o][1:] != v[o][:-1])]]
        d = dijkstra(coo_matrix((c[o], (u[o], v[o])), shape=(n, n)).tocsr(), directed=False, indices=s, min_only=True)
        km.append([min((float(d[j]) for j in L if on[j]), default=float('inf')) for L in near])
    fin = lambda v: None if v == float('inf') else round(v, 1)
    route = {f'{x[0]}|{x[1]}': [fin(k[j]) for k in km] for j, x in enumerate(X)}
    return {'sig': sign(F), 'street': street, 'route': route}


def served(W, names):
    """淨水場的供水轄區文字 → 供水到哪些鄉鎮市區（文字沒寫縣市時，沿用前面的縣市或淨水場所在縣市）"""
    old = {'台北縣': '新北市', '臺北縣': '新北市', '桃園縣': '桃園市', '台中縣': '臺中市', '臺中縣': '臺中市', '台南縣': '臺南市', '臺南縣': '臺南市', '高雄縣': '高雄市'}
    by = {}
    for k in names:
        by.setdefault(k[:3], []).append(k[3:])
    out = {}
    for w in W:
        a = (w.get('area') or '')
        for x, y in old.items():
            a = a.replace(x, y)
        a = a.replace('台', '臺')
        cty = w['tw'][:3]
        got = {w['tw']}
        for p in re.split(r'(?=(?:' + '|'.join(sorted(by)) + r'))', a):
            c = p[:3] if p[:3] in by else cty
            for t in by.get(c, ()):
                if t in p or len(t) >= 3 and re.search(t[:-1] + r'(?:全區|全鄉|全鎮|全市)', p):
                    got.add(c + t)
        for t in got:
            out.setdefault(t, []).append(w)
    return out


def stock(path=None, now=None):
    """物資存量補登檔 → {鄉鎮市區: (食物人份, 水公升, 資料日期, 來源)}；欄位見檔案第一列，# 開頭的列是說明
    資料日期（民國年-月-日；只知道年或月就寫到年或月，算那一年、那個月的最後一天）超過兩年的不採用，當成沒有資料；同一個地方有好幾列時用最新的"""
    from calendar import monthrange
    from datetime import date
    out, now = {}, now or date.today()
    p = path or os.path.join(B.HERE, QTY)
    if not os.path.exists(p):
        return out
    with open(p, encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(x for x in f if x.strip() and not x.startswith('#')):
            try:
                w = [int(v) for v in r['資料日期'].strip().split('-')]
                y, m = w[0], w[1] if len(w) > 1 else 12
                d = w[2] if len(w) > 2 else monthrange(y + 1911, m)[1]
                k, v = r['鄉鎮市區'].strip().replace('台', '臺'), (float(r['食物人份'].replace(',', '')), float(r['飲用水公升'].replace(',', '')), '-'.join([str(y), *(f'{v:02d}' for v in w[1:])]), r['來源'].strip())
                if (now - date(y + 1911, m, d)).days > OLD:
                    print(f'  {k}的物資資料是 {v[2]}，超過兩年，不採用')
                elif k not in out or v[2] > out[k][2]:
                    out[k] = v
            except (KeyError, ValueError, AttributeError):
                print(f'  物資補登檔有一列讀不懂，略過：{dict(r)}')
    return out


def last(food, water, pop):
    """可撐天數（食物、水取先用完的）與先用完的是哪一樣"""
    a, b = food / pop / MEAL, water / pop / WATER
    return min(a, b), '食物' if a < b else '水'


def way(net, x, i):
    """後送對象 x 在情境 i 到醫院的安全路程（公里）；0＝沒有安全的路，-1＝離道路太遠，算不出來。易成孤島地區再參考完整路網的結果（out）"""
    r = net['route'].get(f'{x[0]}|{x[1]}') or [None] * (len(RAIN) + 2)
    if x[3] == 'iso' and x[4].get('out') is not None and x[4]['out'] > 0:
        return 0
    return -1 if r[0] is None else 0 if r[i + 1] is None else max(r[i + 1], .1)


def gate(data, flood, FT):
    """未來 3 天要看哪一種情境（強降雨時）→ {鄉鎮市區: 0–4}；沒有列的表示預報到不了
    坡地災害：72 小時內有效累積雨量達到警戒值；淹水：把 6、12 小時的模擬情境換成淹水面積相當的 24 小時情境"""
    out, ix = {}, [FT['sc'].index(f'24h{m}') for m in RAIN[:4]]
    for w in data.get('townships') or []:
        k, r = w['county'] + w['township'], (w.get('etr_rng') or {}).get('72h')
        if r and len(r) > 2 and r[2] is not None and r[2] >= 100:
            out[k] = 0
        f = (flood.get(k) or [-1, -1])[1]
        if f >= 0:
            A = [v[0] for v in FT['t'][k][1]]
            out[k] = next((n for n, i in enumerate(ix, 1) if A[i] >= A[f]), len(ix))
    return out


def build(net=None):
    F, S, E = B.rd('facilities.json'), [f['properties'] for f in B.rd('shelters.geojson')['features']], B.rd('hazard.json')
    names = sorted(B.rd('town_polys.json'))
    net = net or B.rd(NETF)
    by = lambda L, key: {k: [x for x in L if key(x) == k] for k in {key(x) for x in L}}
    sh, iso = by(S, lambda x: x['cty'] + x['twn']), by(F.get('iso') or [], lambda x: x['tw'])
    ex, pw = by(exposed(F), lambda x: x[0]), by([x for x in F.get('power') or [] if '變電所' in x['n'] or x.get('lv') == '變電所'], lambda x: x['tw'])
    Z = alerts(E)
    wt, Q, out = served(F.get('water') or [], names), stock(), {}
    for t in names:
        H = [x for x in sh.get(t, ()) if x.get('ind') == '是' and x.get('cap') and not x.get('dz') and '土石流' in (x.get('haz') or ())]
        unk = sum(x.get('cap') or 0 for x in sh.get(t, ()) if x.get('ind') != '否' and (x.get('dz') or not x.get('haz') and not x.get('z')))      # 位置待確認的，淹不淹水說不準，和沒寫適用災害的一樣算在「要確認」
        L, e = iso.get(t, []), {'s': []}
        ip, no = sum(x['pop'] or 0 for x in L), sum(x['pop'] or 0 for x in L if x.get('out') != 0)
        need, cap, U, who = [], [], [], []
        for i in range(len(RAIN) + 1):
            w, df, la, sl = people(E, Z, t, RAIN[i - 1] if i else 0)
            who.append([round(w[0]), round(df), round(la), round(w[1]), round(w[2])])
            lo, hi = DEB[0] * sl, DEB[1] * sl
            c = sum(x['cap'] for x in H if not lv(x, i))
            need.append([round(lo), round(hi)])
            cap.append(c)
            a = 0 if hi < 1 else 9 if not sh.get(t) else 0 if c >= hi else 2 if c < lo else 1
            if a in (1, 2) and c + unk >= (lo if a == 2 else hi):
                a = 9
            A = [x for x in ex.get(t, ()) if x[3] == 'iso' or lv(x[4], i)]
            K = [way(net, x, i) for x in A]
            g = 0 if not A else 2 if 0 in K else 1
            f = [x for x in wt.get(t, []) + pw.get(t, []) if lv(x, i)]
            U.append(sorted({x['n'] for x in f}))
            e['s'].append([a, g, 9, 2 if no else 1 if L else 0, 1 if f else 0 if wt.get(t) or pw.get(t) else 9])
        if max(max(x[:3]) for x in who):
            e['who'] = who
        if max(h for _, h in need):
            e['need'], e['cap'] = need, cap
        X = [[x[1], x[3], [int(x[3] == 'iso' or lv(x[4], i)) for i in range(len(RAIN) + 1)], [way(net, x, i) for i in range(len(RAIN) + 1)], (net['route'].get(f'{x[0]}|{x[1]}') or [None])[0], x[4].get('sick') or 0] for x in ex.get(t, ())]
        if X:
            e['ex'] = X
        if L:
            e['iso'] = [len(L), ip, no]
        if any(U):
            e['life'] = U
        #  物資：易成孤島地區用安全存量日數；沒有易成孤島地區的不要求
        d = days(t)
        if ip:
            e['stock'] = [ip * d * MEAL, d]
            if t in Q:
                x, first = last(Q[t][0], Q[t][1], ip)
                e['stock'] += [round(x, 2), first, Q[t][2], Q[t][3], round(Q[t][0]), round(Q[t][1])]
                for s in e['s']:
                    s[2] = 0 if x >= d else 2
        e['s'] = [''.join(map(str, s)) for s in e['s']]
        out[t] = e
    return {'rain': list(RAIN), 'days': {'': [DAY0, '衛生福利部（112 年 11 月 23 日修正）'], **{k: list(v) for k, v in DAYS.items()}}, 't': out}


def needs(F):
    """易成孤島地區的應備物資 need＝[人份, 天數]，寫進 facilities.json 與對話用的 ask/fac.json；沒有變動就不重寫"""
    ch = False
    for x in F.get('iso') or []:
        v = [x['pop'] * days(x['tw']) * MEAL, days(x['tw'])] if x.get('pop') else None
        if x.get('need') != v:
            x['need'], ch = v, True
    if ch:
        import infra_data as I
        B.wr('facilities.json', F)
        I.ask_file(F)


def main():
    F = B.rd('facilities.json')
    needs(F)
    try:
        net = B.rd(NETF)
    except Exception:
        net = {}
    if net.get('sig') != sign(F):
        net = network(F)
        B.wr(NETF, net)
        print(f"整備量能：重算安全路線 {len(net['route'])} 處")
    C = build(net)
    try:
        if B.rd('capacity.json') == C:
            return
    except Exception:
        pass
    B.wr('capacity.json', C)
    B.wr('ask/capacity.json', C)
    n = [sum(e['s'][3][i] == '2' for e in C['t'].values()) for i in range(5)]
    print('整備量能（24 小時 500 毫米，低於標準的鄉鎮市區）：' + '、'.join(f'{k} {v}' for k, v in zip(IND, n)))


if __name__ == '__main__':
    main()
