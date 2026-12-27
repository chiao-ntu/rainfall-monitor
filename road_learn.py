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
級別的標準：看「過去在同樣的雨量與歷史條件下，一段路一天之內傳出較嚴重災情的比例」。平均一段一天約千分之 1.4；
      要留意＝千分之 7 以上（平均的 5 倍）、容易＝2% 以上（14 倍）、很容易＝6% 以上（40 倍）。門檻是本系統自訂的，每升一級約差三倍，不是官方標準；
      所以另外拿「公路局當天有沒有因雨預警性封路」對照（clo），級別愈高、公路局實際封路的比例也要愈高，才算合理。
實際預報的檢驗：每天清晨 5 時 30 分以後的第一份級別留在 archive/base/road_log.json；換上新的災情檔時，自動算出各級別 3 天內真的出事的比例（real）。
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
CLS = (.007, .02, .06)                     # 一段一天傳出較嚴重災情的機會：要留意、容易、很容易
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


def need(w, h, ante=0):
    """這一段要下到多少兩天雨量才會升到各級 → [要留意, 容易, 很容易]（毫米，取整到 10；900 毫米還到不了的記 None）"""
    out = []
    for c in CLS:
        r = next((mm for mm in range(0, 901, 5) if 1 / (1 + math.exp(-(w[0] + w[1] * math.log1p(mm) + w[2] * math.log1p(mm) ** 2 + w[3] * math.log1p(ante) + w[4] * h + w[5] * h * math.log1p(mm)))) >= c), None)
        out.append(None if r is None else int(round(r / 10) * 10))
    return out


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
                    row.append((j, y, r[i] + r[i - 1], np.nansum(r[i - 6:i - 1]), day[i] in hit))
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
        LO.append(np.c_[p, y[b], cr[b] if t >= 2020 else np.full(b.sum(), np.nan)])                    # 預警性封閉的紀錄從 2020 年起才完整
        chk.append([t, int(y[b].sum()), round(auc(r, y[b]), 2), round(auc(p, y[b]), 2), round(auc(r[w], y[b][w]), 2), round(auc(p[w], y[b][w]), 2)])
    #  三個級別在留一年驗證裡實際發生的情形：[每幾段會有 1 段傳出較嚴重災情, 占全部較嚴重災情的 %]
    LO = np.vstack(LO)
    cal = []
    for a, b in zip(CLS, (*CLS[1:], 2)):
        q = (LO[:, 0] >= a) & (LO[:, 0] < b)
        n = q.sum() / max(1, LO[q, 1].sum())
        cal.append([int(round(n / 10) * 10 if n >= 20 else round(n / 5) * 5 if n >= 8 else round(n)), int(round(100 * LO[LO[:, 0] >= a, 1].sum() / LO[:, 1].sum()))])
    #  對照：公路局當天因雨預警性封路的比例（%），依序是平常、要留意、容易、很容易
    clo = [round(100 * float(np.nanmean(LO[(LO[:, 0] >= a) & (LO[:, 0] < b), 2])), 1) for a, b in zip((0, *CLS), (*CLS, 2))] if CL else None
    base = [round(100 * float(LO[q, 1].mean()), 2) for q in (LO[:, 0] < CLS[0], LO[:, 0] >= 0)]                    # 平常級別、全部平均的災情比例（%）
    h = rate(list(span))
    w = fit(feats(np, A[:, 2], A[:, 3], h[j]), y)
    net = net or __import__('roads_net').Net(__import__('roads_net').local_ways())
    G = lines(seg, net)
    out = []
    for i, k in enumerate(K):
        V = seg[k]
        rec = [e for e in V if int(e[0][:4]) >= FIRST]
        out.append({'r': k[0], 'k': [round(min(e[2] for e in V), 1), round(max([e[2] for e in V] + [e[3] for e in V if e[3] <= (k[1] + 1) * STEP]), 1)], 'tw': T.at(*ctr[i]), 'c': [round(float(z), 5) for z in ctr[i]], 'h': round(float(h[i]), 3), 'mm': need([float(x) for x in w], float(h[i])),
                    'n': len({e[0] for e in rec}), 'm': len({e[0] for e in rec if e[5]}), 'last': max(e[0] for e in V), 'p': G[k]})
    return {'src': '交通部公路局道路歷史災情、氣象署 CODiS', 'asof': last, 'from': FIRST, 'years': yrs, 'w': [round(float(x), 4) for x in w], 'check': chk, 'cls': list(CLS), 'cal': cal, 'base': base, 'clo': clo, 'real': verify(E, last), 'seg': out}


LOG = os.path.join('archive', 'base', 'road_log.json')


def snap(now):
    """留下當天清晨的預報級別 {日期: {'路線|起點公里': [中間值, 強降雨, 第幾天]}}；一天一份，不覆蓋"""
    try:
        R, S = (B.rd('formosa_now.json').get('road') or {}), B.rd('road_seg.json')
    except Exception:
        return False
    d = now.strftime('%Y-%m-%d')
    if R.get('segv') != S['asof'] or not d + 'T05:30' <= (R.get('at') or '') <= d + 'T23:59':
        return False
    try:
        J = B.rd(LOG)
    except Exception:
        J = {}
    if d in J:
        return False
    J[d] = {f"{S['seg'][int(i)]['r']}|{int(S['seg'][int(i)]['k'][0] // STEP) * STEP}": v for i, v in (R.get('seg') or {}).items()}
    B.wr(LOG, J)
    return True


def verify(E, last):
    """留下的預報 × 災情檔 → {級別: [幾段次, 3 天內真的傳出較嚴重災情的段次]}，0＝沒有列入卻出事的段次；災情檔還沒涵蓋到的日子不算"""
    from datetime import timedelta
    try:
        J = B.rd(LOG)
    except Exception:
        return {}
    hit = {}
    for e in E:
        if e[5]:
            hit.setdefault(e[0], set()).add(f'{e[1]}|{int(e[2] // STEP) * STEP}')
    out = {}
    for d, v in J.items():
        W = [(date.fromisoformat(d) + timedelta(days=i)).isoformat() for i in range(3)]
        if W[-1] > last:
            continue
        H = set().union(*(hit.get(x, set()) for x in W))
        for k, c in v.items():
            a = out.setdefault(str(c[1]), [0, 0])
            a[0] += 1
            a[1] += k in H
        out.setdefault('0', [0, 0])[1] += len(H - set(v))
    return out


def write(r):
    B.wr('road_seg.json', r)
    B.wr('ask/road_seg.json', {'asof': r['asof'], 'from': r['from'], 'cal': r['cal'], 'base': r['base'], 'clo': r['clo'], 'check': r['check'], 's': [[s['r'], *s['k'], s['tw'], s['n'], s['m'], s['last'], s['mm']] for s in r['seg']]})


if __name__ == '__main__':
    if len(sys.argv) > 1:
        ev = convert(sys.argv[1])
        B.wr(EVENTS, {'src': '交通部公路局 道路（橋梁）歷史災情', 'kinds': KINDS, 'asof': ev[-1][0], 'close': closures(sys.argv[1]), 'ev': ev})
        print(f'{len(ev)} 筆，{ev[0][0]}～{ev[-1][0]}')
    import infra_data as I
    r = build(I.Towns())
    write(r)
    print(len(r['seg']), '段；係數', r['w'], '級別', r['cal'], '平常與平均', r['base'], '因雨封路 %', r['clo'])
    for c in r['check']:
        print(c)
