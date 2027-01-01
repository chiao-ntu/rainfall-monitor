#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""災害影響人口：淹水、土石流、大規模崩塌各算各的 → hazard.json（給 effect.js 與 capacity.py）。由 probe_api_latency.py 在 capacity.py 之前呼叫，輸入沒有變動就不重寫。

為什麼要切開：同一場雨引發的三種災害，影響的是不同的人、不同的地方，能去的收容所與撤離的時機也不一樣，
混在一起算會看不出誰要先走。同一個人可能同時在兩種影響範圍內，所以合計時扣掉重複的部分，不直接相加
（多重災害要分別評估再處理重疊：Kappes et al. 2012, Natural Hazards 64, 1925；Gill & Malamud 2014, Reviews of Geophysics 52, 680）。

  · 淹水：每棟建物周圍的淹水深度（bld/list）× 那一棟住多少人。村里人口依樓層數分到每一棟，樓愈高住愈多人
    （體積法：Lwin & Murayama 2009, Transactions in GIS 13, 401；人口依建物分配：Maantay & Maroko 2009, Applied Geography 29, 111）。
    淹 0.3 公尺以上算受影響；1 公尺以上另外算（一樓待不住）；其中平房沒有不淹水的樓層，再單獨列出來，因為水災多半往樓上避就好，
    沒有樓上可以去的人才需要另外想辦法（安全避難處所包含垂直疏散到同棟較高樓層：經濟部水災危險潛勢地區疏散撤離標準作業程序，113.05.27；
    Haynes et al. 2009, Environmental Hazards 8, 291）。水災不推估收容人數。
  · 土石流：水保署的保全住戶 × 那個村里平均一戶幾人。
  · 大規模崩塌：水保署大規模崩塌潛勢區的保全戶數 × 那個村里平均一戶幾人。
警戒值會隨地震、災害調整，所以不寫在這裡，由 bld/slope.json 提供。

hazard.json：
  step  各延時的雨量級距（同 bld/town.json）
  t     {鄉鎮市區: {
          p    人口
          v    {村里: [人口, 65 歲以上％, 建物棟數, 樓層數合計]}
          f    淹 1 公尺以上的人數，依 step 的 24、12、6 小時接在一起
          g    淹 0.3 公尺以上的人數
          h    淹 1 公尺以上、住在平房（沒有不淹水的樓層）的人數；沒有高度資料的建物不算在這裡
          df   {村里: [保全戶, 人]}
          la   {潛勢區編號: [聚落, 保全戶, 人, 村里]}
          x    重疊比例：[[土石流影響範圍內的建物，各級雨量同時淹 1 公尺以上的比例], [大規模崩塌的], 大規模崩塌同時在土石流範圍內的比例]；全是 0 就不寫 }}
執行：python3 hazard.py
"""
import gzip
import json
import os
import struct
import sys

import base_data as B
import flood_rain as FR

FEW, MOST, UNK = 100, 80, 2                                         # 不到 100 棟的鄉鎮市區（建物資料不完整）改用道路長度加權；一層最多算 80 人（全臺村里的第 99 百分位數是 77）；沒有高度資料的當作 2 層
FLOOR = 3.3                                                         # 一層樓的高度（公尺），同 impact.js
BLD = os.path.join('bld', 'vill.json')                               # 每個村里的 [建物棟數, 樓層數合計]（全部建物，bld/list 只有可能受影響的）：建物資料（bld_pack.py）有更新時才要重做


def blist(c, np):
    """bld/list/{縣市}.bin → 村里清單、各欄（同 impact.js 的 list）"""
    with open(os.path.join(B.HERE, 'bld', 'list', f'{c}.bin'), 'rb') as f:
        b = f.read()
    n = struct.unpack('<I', b[:4])[0]
    h, u = json.loads(b[4:4 + n]), gzip.decompress(b[4 + n:])
    m = h['n']
    at = lambda t, o: np.frombuffer(u, t, m, o * m)
    return h, at('<u2', 0), at('<u2', 10), at('<u2', 14), at('<u2', 16), {hr: np.stack([at('u1', 18 + i * 5 + k) for k in range(5)], 1) for i, hr in enumerate(FR.HS)}


def build():
    import numpy as np
    P, T0, R, G = B.rd('archive/base/people.json')['v'], B.rd('bld/town.json'), B.rd('risk_vill.json')['v'], B.rd('landslide_geo.json')
    names, nb, code = sorted(B.rd('town_polys.json')), B.rd(BLD), {}
    clean = lambda v: v.replace('[', '').replace(']', '')
    for c, m in B.rd('villages/index.json')['counties'].items():
        for f in B.rd('villages/' + m['file'])['feats']:
            code.setdefault(c + f['t'], {})[clean(f['v'])] = f.get('id')
    step = {k: list(v) for k, v in T0['step'].items()}
    O = {}
    for t in names:
        v = {}
        for n, i in (code.get(t) or {}).items():
            p = P.get(i or '')
            if p:
                v[n] = [p[0], p[2], *(sum(k[j] for a, k in (nb.get(t) or {}).items() if clean(a) == n) for j in (0, 1))]
        O[t] = {'p': sum(x[0] for x in v.values()), 'v': v}
    hhsize = lambda t, n: next((r['n'] / max(r['h'], 1) for r in R if r['c'] + r['t'] == t and r['v'] == n), None) or (lambda p: p[0] / max(p[1], 1) if p else 2.5)(P.get((code.get(t) or {}).get(n) or ''))
    for r in R:
        t = r['c'] + r['t']
        if t in O and r['hh']:
            O[t].setdefault('df', {})[r['v']] = [r['hh'], round(r['hh'] * r['n'] / max(r['h'], 1))]
    for k, g in G.items():
        i = g['i']
        t = i['County01'] + i['Town01']
        t = t if t in O else next((n for n in names if n.startswith(t)), '')      # 原始資料有幾筆少了「鄉」字
        n = int(i.get('Total_Res') or 0)
        if t:
            O[t].setdefault('la', {})[k] = [i.get('Name') or '', n, round(n * hhsize(t, i.get('Vill01') or '')), i.get('Vill01') or '']
    for c in sorted(set(T0['c'].values())):
        if not os.path.exists(os.path.join(B.HERE, 'bld', 'list', f'{c}.bin')):
            continue
        h, vi, hu, a, b, th = blist(c, np)
        vill = [(x[0], clean(x[1])) for x in h['vill']]
        #  一棟住幾人＝村里人口 × 這一棟的樓層數 ÷ 全村里樓層數合計。建物資料有缺的村里會算出不合理的數字，所以有上限
        fl = np.where(hu > 0, np.maximum(1, np.rint(hu / 2 / FLOOR)), UNK)
        w = np.array([(lambda q: min(MOST, q[0] / q[3]) if q and q[3] else 0)((O.get(t) or {'v': {}})['v'].get(n)) for t, n in vill])[vi] * fl
        tw = {}
        for i, (t, _) in enumerate(vill):
            tw.setdefault(t, []).append(i)
        for t, I in tw.items():
            if t not in O or (T0['t'].get(t) or [0])[0] < FEW:
                continue
            m = np.isin(vi, I)
            ww, A, L, low = w[m], a[m] > 0, b[m] > 0, (hu[m] > 0) & (np.rint(hu[m] / 2 / FLOOR) <= 1)
            f, g, hh, xd, xl = [], [], [], [], []
            for hr in FR.HS:
                D = th[hr][m]
                for mm in step[str(hr)]:
                    l = sum(x <= mm for x in FR.MM[hr])
                    d1, d0 = D[:, 2] <= l, D[:, 0] <= l
                    f.append(int(round(ww[d1].sum())))
                    g.append(int(round(ww[d0].sum())))
                    hh.append(int(round(ww[d1 & low].sum())))
                    xd.append(round(float((d1 & A).sum() / max(A.sum(), 1)), 2))
                    xl.append(round(float((d1 & L).sum() / max(L.sum(), 1)), 2))
            O[t]['f'], O[t]['g'] = f, g
            if any(hh):
                O[t]['h'] = hh
            x = [xd if any(xd) else 0, xl if any(xl) else 0, round(float((A & L).sum() / max(L.sum(), 1)), 2)]
            if any(x):
                O[t]['x'] = x
    #  建物資料不完整的地方（高雄市茄萣區、部分離島與山區）：道路淹 1 公尺以上的長度比例 × 人口（Reibel & Bufalino 2005, Environment and Planning A 37, 127）
    #  道路只算了 24 小時的幾種雨量，12、6 小時換成淹水面積相當的 24 小時雨量
    import capacity as C
    try:
        S, A = B.rd(os.path.join('flood', 'net.json'))['street'], B.rd(os.path.join('flood', 'town_r.json'))
    except Exception:
        S, A = {}, {'t': {}}
    for t in names:
        if 'f' in O[t] or t not in S or t not in A['t'] or not any(S[t]):
            continue
        r, a24, f = np.array(S[t]), np.array(A['t'][t]['24'][2]), []
        for hr in FR.HS:
            for mm in step[str(hr)]:
                a = np.array(A['t'][t][str(hr)][2])[sum(x <= mm for x in FR.MM[hr]) - 1]
                i = np.flatnonzero(a24 >= a - .005)
                e = mm if hr == 24 else 0 if a <= 0 else FR.MM[24][i[0]] if len(i) else 2000
                f.append(int(round(O[t]['p'] * float(np.interp(e, (100, *C.RAIN), (0, *r))))))
        if any(f):
            O[t]['f'] = f
    return {'step': step, 't': O}


def near(E, t, hr, mm, k='f'):
    """鄉鎮市區 t 下到 hr 小時 mm 毫米時的影響人數（級距之間內插）；沒有淹水資料回 0"""
    e, S = E['t'].get(t) or {}, E['step']
    v = e.get(k)
    if not v:
        return 0
    o = 0
    for h in FR.HS:
        if h == hr:
            break
        o += len(S[str(h)])
    M, v = S[str(hr)], v[o:o + len(S[str(hr)])]
    if mm < M[0]:
        return v[0] * max(0, (mm - 90) / (M[0] - 90)) if mm > 90 else 0
    i = max(j for j, x in enumerate(M) if x <= mm)
    return v[i] if i == len(M) - 1 else v[i] + (v[i + 1] - v[i]) * (mm - M[i]) / (M[i + 1] - M[i])


def main():
    E = build()
    try:
        if B.rd('hazard.json') == E:
            return 0
    except Exception:
        pass
    B.wr('hazard.json', E)
    T = E['t'].values()
    print(f"災害影響人口：土石流 {sum(x[1] for e in T for x in (e.get('df') or {}).values()):,} 人、大規模崩塌 {sum(x[2] for e in T for x in (e.get('la') or {}).values()):,} 人；"
          f"淹 1 公尺以上（24 小時 350、500、650 毫米）{'、'.join(format(round(sum(near(E, t, 24, m) for t in E['t'])), ',') for m in (350, 500, 650))} 人")
    return 0


if __name__ == '__main__':
    sys.exit(main())
