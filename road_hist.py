#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""過去颱風期間「下多少雨，道路會出狀況」→ road_curve.json（由 infra_data.py 每 30 天或測站雨量補進新年度時重算）

災情：消防署「中央災害應變中心開設期間災情案件資料」（政府資料開放平臺 173934 111 年、173935 112 年、173936 113 年），逐案有時間、鄉鎮市區、類別
雨量：氣象署 CODiS 測站日雨量（archive/obs/codis/年.npz），鄉鎮市區取境內測站的最大值
做法：每個颱風取災情最密集的期間，把「鄉鎮市區 × 日」依當日雨量分級，算各級有通報的比例；
      用 Wilson 80% 區間表示範圍，再由小雨到大雨做單調化（雨量較大的比例不會反而較低）
  rng   每一雨量級距的 [下緣, 上緣]（%）；bins 為級距下限（毫米）
  town  各鄉鎮市區這幾年的通報件數 [道路坡災, 道路積淹水, 停電與電桿, 停水, 瓦斯管線, 電信]
"""
import collections
import csv
import io
import json
import math
import os
from datetime import date, datetime, timedelta

import base_data as B

SRC = {2022: '173934', 2023: '173935', 2024: '173936'}
BINS = [0, 30, 80, 130, 200, 350, 500]
CAT = {'slope': {'土石災情-土石崩落', '土石災情-土石流', '道路、隧道災情-邊坡坍方', '道路、隧道災情-道路落石', '道路、隧道災情-土石流阻斷', '道路、隧道災情-路基流失'},
       'flood': {'積淹水災情-道路積淹水', '積淹水災情-地下道淹水'}}
LIFE = {'power': ('電力停電', '電線（桿）毀損', '變電所、電廠受災'), 'water': ('自來水停水',), 'gas': ('瓦斯管線毀損',), 'tel': ('電信停話',)}


def codis(year):
    import numpy as np
    d = os.path.join(B.HERE, 'archive', 'obs', 'codis')
    z = np.load(os.path.join(d, f'{year}.npz'))
    m = z['mm'].astype(float)
    m[m == 65535] = np.nan
    return [str(s) for s in z['sid']], {str(x): i for i, x in enumerate(z['day'])}, m / 10, B.rd('archive/obs/codis/stations.json')


def years():
    return [y for y in SRC if os.path.exists(os.path.join(B.HERE, 'archive', 'obs', 'codis', f'{y}.npz'))]


def wilson(k, n, z=1.28):
    if not n:
        return None
    p, d = k / n, 1 + z * z / n
    c, h = (p + z * z / (2 * n)) / d, z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, c - h), min(1.0, c + h)


def build(get, T):
    import numpy as np
    from infra_data import dataset
    z = B.rd('terrain_zones_official.json')
    z = z.get('zones', z)
    names = [k for k, _, _ in T.T]
    cnt = collections.defaultdict(lambda: [0] * 6)
    N = {c: {g: [[0, 0] for _ in BINS] for g in ('hill', 'flat')} for c in CAT}
    ev, use = [], years()
    for y, did in SRC.items():
        R = list(csv.DictReader(io.StringIO(get(next(u for u, f, _ in dataset(did, get) if f == 'CSV')).decode('utf-8-sig'))))
        if len(R) < 500 or '災情類別' not in R[0]:
            raise RuntimeError(f'{y} 年災情案件格式不符（{len(R)} 筆）')
        C, by = set(), collections.defaultdict(collections.Counter)
        for r in R:
            k, c = r['縣市'].replace('台', '臺') + r['鄉鎮市區'], r['災情類別']
            if '颱風' not in r['災害名稱'] or k not in z:
                continue
            d = datetime.strptime(r['發生時間'].split()[0], '%Y/%m/%d').date().isoformat()
            by[r['災害名稱']][d] += 1
            t = c.split('-', 1)[-1]
            for i, n in enumerate(CAT):
                if c in CAT[n]:
                    C.add((k, d, n))
                    cnt[k][i] += 1
            for i, n in enumerate(LIFE):
                if t in LIFE[n]:
                    cnt[k][2 + i] += 1
        if y not in use:
            continue
        sid, day, mm, S = codis(y)
        at = collections.defaultdict(list)
        for i, s in enumerate(sid):
            if s in S and (q := T.at(*S[s][:2])):
                at[q].append(i)
        for e, v in by.items():
            D = [d for d, n in v.items() if n >= 20]
            if not D:
                continue
            ev.append([e, y, min(D), max(D)])
            d = date.fromisoformat(min(D))
            while d.isoformat() <= max(D):
                s = d.isoformat()
                for k in names:
                    x = mm[day[s], at[k]] if at.get(k) and s in day else np.array([np.nan])
                    if not np.isfinite(x).any():
                        continue
                    b = max(i for i, q in enumerate(BINS) if np.nanmax(x) >= q)
                    g = 'hill' if z.get(k) in ('山區', '淺山區') else 'flat'
                    for n in CAT:
                        N[n][g][b][1] += 1
                        N[n][g][b][0] += (k, s, n) in C
                d += timedelta(1)
    if not ev:
        raise RuntimeError('測站雨量還沒有對應的年度')
    out = {'src': '消防署災情案件資料、氣象署 CODiS', 'events': ev, 'bins': BINS, 'town': {k: v for k, v in cnt.items() if any(v)}, 'years': [min(SRC), max(SRC)]}
    for n in CAT:
        out[n] = {}
        for g, V in N[n].items():
            #  單調化（PAVA）：比例隨雨量不遞減，相鄰違反的級距合併
            G = [[k, m, 1] for k, m in V if m]
            i = 0
            while i < len(G) - 1:
                if G[i][0] / G[i][1] > G[i + 1][0] / G[i + 1][1]:
                    a = G.pop(i + 1)
                    G[i] = [G[i][0] + a[0], G[i][1] + a[1], G[i][2] + a[2]]
                    i = max(0, i - 1)
                else:
                    i += 1
            W = [wilson(k, m) for k, m, c in G for _ in range(c)]
            W += [W[-1]] * (len(BINS) - len(W))
            W = [(max(a for a, _ in W[:i + 1]), max(b for _, b in W[:i + 1])) for i in range(len(W))]      # 樣本少的級距區間較寬，上下緣也要不遞減
            out[n][g] = {'n': V, 'bins': BINS, 'rng': [[round(100 * a), round(100 * b)] for a, b in W]}
    return out


if __name__ == '__main__':
    import infra_data as I
    r = build(I.fetch, I.Towns())
    B.wr('road_curve.json', r)
    print(r['events'])
    for n in CAT:
        for g in ('hill', 'flat'):
            print(n, g, list(zip(BINS, r[n][g]['n'], r[n][g]['rng'])))
