#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""省道落石坍方的學習：歷年災情 × 雨量 → road_seg.json（各 5 公里路段的歷史與在不同雨量下的機會）

災情：交通部公路局「道路（橋梁）歷史災情」（政府資料開放平臺 31020）。原始檔 26 MB、只有國內網路抓得到，
      由人工下載後執行  python3 road_learn.py 檔案.kml  轉成精簡的 opendata/road_events.json；其餘由排程讀這一份。
雨量：氣象署 CODiS 測站日雨量，取路段中心 12 公里內最近 4 站的最大值。
做法：省道每 5 公里一段，只取落石、坍方、土石流、路基流失、便道便橋沖毀，地震造成的不列入。
      以 107 年起（之前通報不完整）逐日「有沒有較嚴重的災情」做邏輯迴歸：兩天雨量、前 5 天雨量、該段過去的發生頻率。
      較嚴重＝坍方、土石流、路基或橋梁受損，或排除超過 3 小時而且不是零星落石。
      逐年留一年驗證（訓練時完全不看該年的災情與雨量），結果寫在 check。
預警單位是縣市，不是單一路段：一段路一天出事的機率很低，掛級別會誤導；國外的落石坍方預警也多以區域為單位（Guzzetti 等 2020，26 套系統的回顧）。
  1. 縣市機率＝當天至少有一段傳出較嚴重災情：1 − Π(1 − 各段機率)，再用沒參與訓練的年份做邏輯校正（Platt 1999），以可靠度與 Brier 分數檢驗。
  2. 機率區間：一成以下、一到四成、四到七成、七成以上。切點取 Taggart & Wilke（2025，NHESS 25, 2657）的示範值，不取「容易」「很容易」這類名稱（Budescu 等 2009）。
  3. 預報雨量的不確定性：弱降雨、預報、強降雨是過去誤差的第 10、50、90 百分位，機率以 0.3、0.4、0.3 加權（Keefer & Bodily 1983 的三點近似）。
  4. 路段只在同一縣市內排先後順序，不掛級別。
實際預報的檢驗：每天清晨 5 時 30 分以後的第一份縣市機率留在 archive/base/road_log.json；換上新的災情檔時，自動算出各區間實際發生的比例與 Brier 分數（real）。
歷史只用來分辨「同樣的雨，哪一段比較容易出狀況」；什麼時候會發生，主要還是看雨量。
"""
import json
import math
import os
import re
import sys
from datetime import date, datetime

import base_data as B

EVENTS = os.path.join('opendata', 'road_events.json')
KINDS = ['道路落石', '邊坡坍方', '土石流阻斷', '路基流失', '便道沖毀', '橋梁沖毀', '便橋沖毀', '橋墩或橋面變位', '淹水']
STEP, FIRST = 5, 2018
CUT = (.1, .4, .7)                         # 縣市機率區間的切點（Taggart & Wilke 2025）
W3 = (.3, .4, .3)                          # 弱降雨、預報、強降雨（第 10、50、90 百分位）的權重（Keefer & Bodily 1983）
RX = re.compile(r'[台臺](\d+)([甲乙丙丁戊己])?(臨\d+[甲乙]?)?線\s*(\d+)K\+(\d+)(?:~(\d+)K\+(\d+))?')


def convert(path):
    """公路局 KML → [[日期, 路線, 起點公里, 迄點公里, 種類序號, 較嚴重, 經度, 緯度]]（只留落石坍方與淹水，地震造成的不列）"""
    import html
    s = open(path, encoding='utf-8').read()
    out = []
    for p in re.findall(r'<Placemark>(.*?)</Placemark>', s, re.S):
        d = {k: html.unescape(re.sub(r'<!\[CDATA\[|\]\]>', '', v)).strip() for k, v in re.findall(r'<SimpleData name="([^"]+)">(.*?)</SimpleData>', p, re.S)}
        m, t = RX.search(d.get('路線', '')), d.get('災害主次類別', '').split(' ')[-1]
        c = re.search(r'<coordinates>\s*([-\d.]+),([-\d.]+)', p)
        why = d.get('事件名稱', '') + d.get('管制原因', '')
        if not m or t not in KINDS or not c or '地震' in why:
            continue
        x, y = float(c[1]), float(c[2])
        if not (119 < x < 123 and 21 < y < 26.5):
            x = y = 0
        a = int(m[4]) + int(m[5]) / 1000
        b = int(m[6]) + int(m[7]) / 1000 if m[6] else a
        hr = 0
        try:
            hr = (datetime.fromisoformat(d['實際解除時間']) - datetime.fromisoformat(d['通報時間'])).total_seconds() / 3600
        except (KeyError, ValueError):
            pass
        out.append([d['通報時間'][:10], f"臺{m[1]}{m[2] or ''}{m[3] or ''}線", round(min(a, b), 1), round(max(a, b), 1), KINDS.index(t), int(t not in ('道路落石', '淹水') or t == '道路落石' and hr >= 3 and '零星' not in why), round(x, 5), round(y, 5)])
    if len(out) < 5000:
        raise RuntimeError(f'只讀到 {len(out)} 筆')
    return sorted(out)


def closures(path):
    """公路局因雨的預警性封閉 → [[日期, 路線, 第幾個 5 公里段]]；夜間常態管制、冰雪、地震的不算"""
    import html
    s = open(path, encoding='utf-8').read()
    out = set()
    for p in re.findall(r'<Placemark>(.*?)</Placemark>', s, re.S):
        d = {k: html.unescape(re.sub(r'<!\[CDATA\[|\]\]>', '', v)).strip() for k, v in re.findall(r'<SimpleData name="([^"]+)">(.*?)</SimpleData>', p, re.S)}
        w = d.get('管制原因', '') + d.get('事件名稱', '') + d.get('管制作為', '')
        m = RX.search(d.get('路線', ''))
        if '預警性封閉' not in d.get('災害主次類別', '') or not m or re.search('夜間|常態|每日|冰雪|結冰|積雪|地震', w) or not re.search('雨|颱風', w):
            continue
        a = int(m[4]) + int(m[5]) / 1000
        b = int(m[6]) + int(m[7]) / 1000 if m[6] else a
        for k in range(int(min(a, b) // STEP), int(max(a, b) // STEP) + 1):
            out.add((d['通報時間'][:10], f"臺{m[1]}{m[2] or ''}{m[3] or ''}線", k))
    return sorted(map(list, out))


def lines(seg, N):
    """每段的線形（可能分成幾截）：依里程排序的災情位置，中間沿路網補上轉折；路網接不起來的地方斷開，不畫直線"""
    import roads_net as RN
    out = {}
    for k, E in seg.items():
        P = sorted({(round(e[2], 1), e[6], e[7]) for e in E if e[6]})
        d = N.near([p[1:] for p in P])[0]
        near = [p for p, x in zip(P, d) if x < .15]                # 離道路太遠的點位多半是定位誤差
        P = near if len(near) >= 2 else P
        q = []
        for km, x, y in P:                                          # 里程與位置對不起來的點不用
            if not q or B.km(q[-1][1:], (x, y)) <= (km - q[-1][0]) * 1.15 + .3:
                q.append((km, x, y))
        L = [[q[0][1:]]]
        for a, b in zip(q[:-1], q[1:]):
            w = B.km(a[1:], b[1:])
            d, i = N.near([a[1:], b[1:]])
            t = RN.trace(N, int(i[0]), int(i[1]), max(.2, w)) if max(d) < .3 and i[0] != i[1] else None
            if t and sum(B.km(u, v) for u, v in zip(t[:-1], t[1:])) <= (b[0] - a[0]) * 1.6 + .6:
                L[-1] += [tuple(z) for z in t]
            elif w < .5:
                L[-1].append(b[1:])
            else:
                L.append([b[1:]])
        L = [B.simplify(x, 0.0002) if len(x) > 2 else x for x in L]
        L = [x for x in L if len(x) > 1] or L[:1]
        out[k] = [[[round(float(z), 5) for z in c] for c in x] for x in L]
    return out


def fit(X, y):
    import numpy as np
    X = np.c_[np.ones(len(X)), X]
    w = np.zeros(X.shape[1])
    for _ in range(80):
        p = 1 / (1 + np.exp(-np.clip(X @ w, -30, 30)))
        s = np.linalg.solve((X * (p * (1 - p))[:, None]).T @ X + 1e-6 * np.eye(len(w)), X.T @ (p - y))
        w -= s
        if abs(s).max() < 1e-8:
            break
    return w


def auc(p, y):
    import numpy as np
    o = np.argsort(p)
    r = np.empty(len(p))
    r[o] = np.arange(len(p))
    _, inv, c = np.unique(p, return_inverse=True, return_counts=True)
    r = (np.bincount(inv, r) / c)[inv]
    n = y.sum()
    return float((r[y > 0].sum() - n * (n - 1) / 2) / (n * (len(y) - n)))


def feats(np, r2, ante, h):
    a = np.log1p(r2)
    return np.c_[a, a ** 2, np.log1p(ante), h, h * a]


def logit(p, np):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def region(np, L):
    """各段的留一年預測 [機率, 有沒有災情, 有沒有因雨封路, 縣市序號, 日期序號, 年] → 縣市機率的校正係數與檢驗結果"""
    k, iv = np.unique(L[:, 3] * 1e6 + L[:, 4], return_inverse=True)
    n = len(k)
    P = 1 - np.exp(np.bincount(iv, np.log1p(-np.clip(L[:, 0], 0, .999)), n))
    H = (np.bincount(iv, L[:, 1], n) > 0).astype(float)
    C = np.bincount(iv, np.nan_to_num(L[:, 2]), n) > 0
    Y = np.zeros(n)
    Y[iv] = L[:, 5]
    N = np.bincount(iv, L[:, 1], n)
    X, Q = logit(P, np)[:, None], np.zeros(n)
    for t in np.unique(Y):                                            # 校正也要留一年：用其他年份的係數算這一年
        w = fit(X[Y != t], H[Y != t])
        Q[Y == t] = 1 / (1 + np.exp(-(w[0] + w[1] * X[Y == t, 0])))
    units, yrs, cal = len(np.unique(L[:, 3])), len(np.unique(Y)), []
    for a, b in zip((0, *CUT), (*CUT, 2)):
        q = (Q >= a) & (Q < b)
        c = q & (Y >= 2020)                                           # 預警性封閉的紀錄從 2020 年起才完整
        m = max(1, int(q.sum()))
        cal.append([int(q.sum()), round(100 * float(H[q].sum()) / m), round(float(q.sum()) / units / yrs, 1), round(100 * float(C[c].sum()) / max(1, int(c.sum()))), round(100 * float(N[q].sum() / N.sum()))])
    b, b0 = float(np.mean((Q - H) ** 2)), float(np.mean((H.mean() - H) ** 2))
    w = fit(X, H)
    #  同一天、同縣市有災情時，出事的路段排在前四分之一的比例（隨便排是 25%）
    o = np.lexsort((-L[:, 0], iv))
    st = np.r_[True, iv[o][1:] != iv[o][:-1]]
    r = np.empty(len(L))
    r[o] = np.arange(len(L)) - np.maximum.accumulate(np.where(st, np.arange(len(L)), 0))
    top = r < np.ceil(np.bincount(iv, minlength=n)[iv] / 4)
    return {'w': [round(float(x), 4) for x in w], 'cut': list(CUT), 'cal': cal, 'units': units, 'years': yrs, 'bss': round(1 - b / b0, 3), 'top': round(100 * float(top[L[:, 1] > 0].mean()))}      # cal：[縣市日數, 實際發生 %, 每縣市每年幾天, 因雨封路 %, 占全部災情 %]


def build(T, net=None):
    import numpy as np
    import warnings
    warnings.filterwarnings('ignore')
    EV = B.rd(EVENTS)
    E = [e for e in EV['ev'] if KINDS[e[4]] != '淹水']
    CL = {tuple(c) for c in EV.get('close', ())}
    seg = {}
    for e in E:
        seg.setdefault((e[1], int(e[2] // STEP)), []).append(e)
    seg = {k: v for k, v in seg.items() if len({e[0] for e in v}) >= 3 and any(e[6] for e in v)}
    K = sorted(seg)
    ctr = [np.median([e[6:8] for e in seg[k] if e[6]], 0) for k in K]
    D = os.path.join(B.HERE, 'archive', 'obs', 'codis')
    S = B.rd('archive/obs/codis/stations.json')
    last = max(e[0] for e in E)
    F = [(int(f[:4]) if f[0] == '2' else int(last[:4]), f) for f in sorted(os.listdir(D)) if re.match(r'(20\d\d|recent)\.npz$', f)]
    F = [(y, f) for y, f in F if FIRST <= y]
    tw = [T.at(*c) for c in ctr]
    CT = sorted({t[:3] for t in tw})
    cty = np.array([CT.index(t[:3]) for t in tw])
    row, cr, yrs = [], [], sorted({y for y, _ in F})
    for y, f in F:
        z = np.load(os.path.join(D, f))
        m = z['mm'].astype(float)
        m[m == 65535] = np.nan
        m /= 10
        sid, day = [str(s) for s in z['sid']], [str(x) for x in z['day']]
        P = np.array([S[s][:2] if s in S else (0, 0) for s in sid], float)
        for j, k in enumerate(K):
            d = np.hypot((P[:, 0] - ctr[j][0]) * 102, (P[:, 1] - ctr[j][1]) * 110.6)
            o = [i for i in np.argsort(d)[:4] if d[i] < 12]
            if not o:
                continue
            r = np.nanmax(m[:, o], 1)
            hit = {e[0] for e in seg[k] if e[5]}
            for i in range(6, len(day)):
                if day[i][:4] == str(y) and day[i] <= last and np.isfinite(r[i]) and np.isfinite(r[i - 1]):
                    row.append((j, y, r[i] + r[i - 1], np.nansum(r[i - 6:i - 1]), day[i] in hit, date.fromisoformat(day[i]).toordinal()))
                    cr.append((day[i], k[0], k[1]) in CL)
    A, cr = np.array(row, float), np.array(cr)
    j, yr, y = A[:, 0].astype(int), A[:, 1], A[:, 4]

    def rate(Y):
        return np.log(np.array([len({e[0] for e in seg[k] if e[5] and int(e[0][:4]) in Y}) for k in K]) / len(Y) + .05)
    span = range(FIRST, int(last[:4]) + 1)
    chk, LO = [], []
    for t in yrs:
        a, b = yr != t, yr == t
        if y[b].sum() < 50:
            continue
        h = rate([q for q in span if q != t])[j]
        p = 1 / (1 + np.exp(-(np.c_[np.ones(b.sum()), feats(np, A[b, 2], A[b, 3], h[b])] @ fit(feats(np, A[a, 2], A[a, 3], h[a]), y[a]))))
        r = np.log1p(A[b, 2])
        w = A[b, 2] >= 80
        LO.append(np.c_[p, y[b], cr[b], cty[j[b]], A[b, 5], np.full(b.sum(), t)])
        chk.append([t, int(y[b].sum()), round(auc(r, y[b]), 2), round(auc(p, y[b]), 2), round(auc(r[w], y[b][w]), 2), round(auc(p[w], y[b][w]), 2)])
    reg = region(np, np.vstack(LO))
    h = rate(list(span))
    w = fit(feats(np, A[:, 2], A[:, 3], h[j]), y)
    net = net or __import__('roads_net').Net(__import__('roads_net').local_ways())
    G = lines(seg, net)
    out = []
    for i, k in enumerate(K):
        V = seg[k]
        rec = [e for e in V if int(e[0][:4]) >= FIRST]
        out.append({'r': k[0], 'k': [round(min(e[2] for e in V), 1), round(max([e[2] for e in V] + [e[3] for e in V if e[3] <= (k[1] + 1) * STEP]), 1)], 'tw': tw[i], 'c': [round(float(z), 5) for z in ctr[i]], 'h': round(float(h[i]), 3),
                    'n': len({e[0] for e in rec}), 'm': len({e[0] for e in rec if e[5]}), 'last': max(e[0] for e in V), 'p': G[k]})
    return {'src': '交通部公路局道路歷史災情、氣象署 CODiS', 'asof': last, 'from': FIRST, 'years': yrs, 'w': [round(float(x), 4) for x in w], 'check': chk, 'reg': reg, 'real': verify(E, last, {(s_[0], int(s_[1])): t[:3] for s_, t in zip(K, tw)}), 'seg': out}


LOG = os.path.join('archive', 'base', 'road_log.json')


def snap(now):
    """留下當天清晨的縣市機率 {日期: {縣市: [今天, 明天, 後天]（%）}}；一天一份，不覆蓋"""
    try:
        R, S = (B.rd('formosa_now.json').get('road') or {}), B.rd('road_seg.json')
    except Exception:
        return False
    d = now.strftime('%Y-%m-%d')
    if R.get('segv') != S['asof'] or not R.get('prob') or not d + 'T05:30' <= (R.get('at') or '') <= d + 'T23:59':
        return False
    try:
        J = {k: v for k, v in B.rd(LOG).items() if all(isinstance(x, list) and len(k_) == 3 for k_, x in v.items())}      # 舊格式（路段級別）不留
    except Exception:
        J = {}
    if d in J:
        return False
    J[d] = R['prob']
    B.wr(LOG, J)
    return True


def verify(E, last, ct):
    """留下的預報 × 災情檔 → {第幾天: {n 縣市日數, bs Brier 分數, bs0 只用平均機率的 Brier 分數, cal: 各區間 [縣市日數, 有發生的日數]}}；災情檔還沒涵蓋到的日子不算"""
    from datetime import timedelta
    try:
        J = B.rd(LOG)
    except Exception:
        return {}
    hit = {(e[0], ct[(e[1], int(e[2] // STEP))]) for e in E if e[5] and (e[1], int(e[2] // STEP)) in ct}
    out = {}
    for n in range(3):
        X = []
        for d, v in J.items():
            t = (date.fromisoformat(d) + timedelta(days=n)).isoformat()
            if t <= last:
                X += [(p[n] / 100, (t, c) in hit) for c, p in v.items() if isinstance(p, list) and len(p) == 3 and len(c) == 3]
        if X:
            m = sum(h for _, h in X) / len(X)
            out[str(n)] = {'n': len(X), 'bs': round(sum((p - h) ** 2 for p, h in X) / len(X), 4), 'bs0': round(sum((m - h) ** 2 for _, h in X) / len(X), 4),
                           'cal': [[sum(a <= p < b for p, _ in X), sum(a <= p < b and h for p, h in X)] for a, b in zip((0, *CUT), (*CUT, 2))]}
    return out


def write(r):
    B.wr('road_seg.json', r)
    B.wr('ask/road_seg.json', {'asof': r['asof'], 'from': r['from'], 'reg': r['reg'], 's': [[s['r'], *s['k'], s['tw'], s['n'], s['m'], s['last']] for s in r['seg']]})


if __name__ == '__main__':
    if len(sys.argv) > 1:
        ev = convert(sys.argv[1])
        B.wr(EVENTS, {'src': '交通部公路局 道路（橋梁）歷史災情', 'kinds': KINDS, 'asof': ev[-1][0], 'close': closures(sys.argv[1]), 'ev': ev})
        print(f'{len(ev)} 筆，{ev[0][0]}～{ev[-1][0]}')
    import infra_data as I
    r = build(I.Towns())
    write(r)
    print(len(r['seg']), '段；係數', r['w'])
    print('縣市機率：', r['reg'])
    for c in r['check']:
        print(c)
