#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""道路預警（每 10 分鐘，由 fetch_qpesums_hourly.py 呼叫；結果併在 formosa_now.json 的 road）。

1. 公路局監控路段與橋梁：官方訂有預警、警戒、行動（封路評估）三級雨量門檻，每段指定參考雨量站。
   ・達成度＝目前雨量占門檻的比例（一個條件裡要同時成立的幾項取最低、任一成立即可的取最高），100% 即達到
   ・目前：參考雨量站的實測 10 分鐘、1、3、6、24 小時雨量（氣象署）
   ・未來 72 小時：前 24 小時實測接上 FORMOSA 逐時預報（弱降雨、中間值、強降雨三種），逐時滾動累加，找出最高達成度與最早達到的時間
2. 省道容易落石坍方的路段（今天起 3 天）：歷年災情與雨量學到的關係（road_seg.json，road_learn.py 產生）套上實測與預報雨量，得到各縣市當天至少一段傳出較嚴重災情的機率，與縣市內的路段先後順序
3. 鄉鎮市區道路災害潛勢（今天起 7 天）：預報日雨量（中間值～強降雨）對照過去颱風期間的實際通報（road_curve.json，road_hist.py 產生）

只整理官方門檻與預報的關係，不判斷是否封路。
"""
import json
import math
import os
import re
from datetime import datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
LV = ('預警', '警戒', '行動')
HORIZON = 72
TOK = re.compile(r'(\d+)\s*(小時|分鐘)(?:雨量)?(?:\(mm\))?\s*(大於等於|小於等於|不超過|大於|小於|等於|≥|≤)?\s*(\d+(?:\.\d+)?)')


# ── 門檻 ─────────────────────────────────────────────
def parse(s):
    """「1 小時 40 且 3 小時 100 或 24 小時 280 毫米」→ [[[分鐘, 上限?, 毫米], …且], …或]"""
    out = []
    for c in re.split('或', s or ''):
        q = [[int(m[1]) * (60 if m[2] == '小時' else 1), 1 if (m[3] or '')[:1] in '小不≤' and m[3] else 0, float(m[4])] for m in TOK.finditer(c)]
        if q and q not in out:
            out.append(q)
    return out


def text(R):
    """門檻 → 一致的寫法"""
    w = lambda m, le, v: f"{f'{m // 60} 小時' if m >= 60 else f'{m} 分鐘'} {'不超過 ' if le else ''}{v:g}"
    return ' 或 '.join(('（' if len(c) > 1 and len(R) > 1 else '') + ' 且 '.join(w(*x) for x in c) + ('）' if len(c) > 1 and len(R) > 1 else '') for c in R) + (' 毫米' if R else '')


def reach(R, rain):
    """達成度（%）。rain {分鐘: 毫米}；沒有資料的項目不計（10 分鐘雨量沒有預報，只用在目前），整條都沒有資料回 None"""
    best = None
    for c in R:
        v = [100 * rain[m] / x for m, le, x in c if not le and x and rain.get(m) is not None]
        if not v or sum(not le for _, le, _ in c) - len(v) > sum(m < 60 for m, _, _ in c):
            continue
        p = min(v)
        if p >= 100 and any(le and rain.get(m) is not None and rain[m] > x for m, le, x in c):
            p = 99.0
        best = p if best is None else max(best, p)
    return best


# ── 雨量 ─────────────────────────────────────────────
def key_of(sid, st, hour):
    """測站在逐時序列裡用的鍵：同名測站用站號，其餘用站名（fetch_qpesums_hourly.split_same_name）"""
    return sid if sid in hour else (st or {}).get('n') if (st or {}).get('n') in hour else None


def past24(hourly, sid, st, now):
    """最近 24 個整點的時雨量（舊→新）；缺的為 None"""
    H = hourly.get('cwa') or {}
    out = []
    for i in range(23, -1, -1):
        h = H.get((now - timedelta(hours=i)).strftime('%Y-%m-%dT%H')) or {}
        k = key_of(sid, st, h)
        out.append(h.get(k) if k else None)
    return out


def roll(P, i, n):
    v = [x for x in P[max(0, i - n + 1):i + 1] if x is not None]
    return sum(v) if v else None


def station(sid, S, hourly, cur, now):
    """→ (目前雨量 {分鐘: 毫米}, 過去 24 個時雨量)"""
    st = S.get(sid)
    P = past24(hourly, sid, st, now)
    c = cur.get(sid) or cur.get((st or {}).get('n')) or {}
    now_ = {m: c.get(k) for m, k in ((10, 'r10'), (60, 'r1'), (180, 'r3'), (360, 'r6'), (1440, 'r24')) if c.get(k) is not None}
    for m, n in ((60, 1), (180, 3), (360, 6), (1440, 24)):
        if m not in now_ and sum(x is not None for x in P[-n:]) >= .8 * n:
            now_[m] = round(roll(P, 23, n), 1)
    return now_, P


def ahead(R, P, F, now):
    """接上預報後的最高達成度與第一個達到的小時 → (最高 %, 幾小時後達到或 None)"""
    A = [x or 0 for x in P] + F
    top, first = 0.0, None
    for i in range(24, len(A)):
        r = reach(R, {60 * n: sum(A[i - n + 1:i + 1]) for n in (1, 3, 6, 24)})
        if r is None:
            continue
        top = max(top, r)
        if r >= 100 and first is None:
            first = i - 23
    return top, first


# ── 路段 ─────────────────────────────────────────────
def segments(mon, data, hourly, cur, now):
    S = data.get('all_stations') or {}
    H = [h for h in hourly.get('hours') or [] if h <= now.strftime('%Y-%m-%dT%H')]
    if H and (now - datetime.fromisoformat(H[-1] + ':00')).total_seconds() < 3 * 3600:      # 這個小時的實測還沒進來時，從最後一個有實測的整點接上預報
        now = datetime.fromisoformat(H[-1] + ':00') + timedelta(minutes=now.minute if H[-1] == now.strftime('%Y-%m-%dT%H') else 59)
    T = {t['county'] + t['township']: t for t in data.get('townships') or []}
    d0 = datetime.fromisoformat((data.get('base_time') or data['generated_at'])[:10])
    i0 = int((now - d0).total_seconds() // 3600)
    out = {}
    for m in mon:
        rule = {k: parse(v) for k, v in (m.get('rule') or {}).items()}
        if not any(rule.values()):
            continue
        best = None
        for sid in re.findall(r'（([0-9A-Z]{6})）', m.get('stn') or ''):
            st = S.get(sid) or {}
            c, P = station(sid, S, hourly, cur, now)
            t = T.get((st.get('c') or '') + (st.get('t') or '')) or T.get(m.get('tw')) or {}
            f = [[max(0.0, x or 0) for x in (t.get(k) or [])[i0:i0 + HORIZON]] for k in ('qpf_1h_lo', 'qpf_1h', 'qpf_1h_hi')]
            q = {'tw': m.get('tw') or '', 's': st.get('n') or sid, 'r': [c.get(k) for k in (10, 60, 180, 1440)], 'lv': 0, 'p': [None] * 3, 'f': [None] * 3}
            for i, k in enumerate(LV):
                if not rule.get(k):
                    continue
                p = reach(rule[k], c)
                if p is not None:
                    q['p'][i] = round(p)
                    if p >= 100:
                        q['lv'] = i + 1
                if f[1] and sum(x is not None for x in P) >= 12:
                    a = [ahead(rule[k], P, x or f[1], now) for x in f]
                    u, w = max(a[1][0], p or 0), max(a[1][0], a[2][0], p or 0)                    # 未來 72 小時最高不會低於目前
                    q['f'][i] = [round(min(a[0][0], u)), round(u), round(w), *((0, 0) if (p or 0) >= 100 else (a[1][1], a[2][1] if a[2][0] >= a[1][0] else a[1][1]))]
            rank = (q['lv'], max([x[2] for x in q['f'] if x] or [0]), max([x for x in q['p'] if x is not None] or [0]))
            if q['p'] != [None] * 3 and (best is None or rank > best[0]):               # 有兩個參考站時取比較接近門檻的
                best = (rank, q)
        if best:
            out[m['n'] + '|' + m['lv']] = best[1]
    return out


# ── 省道容易落石坍方的路段 ──────────────────────────────
def slopes(data, RS):
    """→ prob {縣市: [今天, 明天, 後天 至少一段傳出較嚴重落石坍方的機率 %]}、rank [各路段在自己縣市內的先後順序，1 最優先]、
    peak {縣市: 機率最高的是第幾天}。作法與文獻依據見 road_learn.py"""
    from road_learn import W3
    T = {t['county'] + t['township']: t for t in data.get('townships') or []}
    w, g = RS['w'], RS['reg']['w']
    sg = lambda z: 1 / (1 + math.exp(-max(-30, min(30, z))))

    def p(r2, ante, h):
        a = math.log1p(max(0, r2))
        return sg(w[0] + w[1] * a + w[2] * a * a + w[3] * math.log1p(max(0, ante)) + w[4] * h + w[5] * h * a)
    S = {}
    for i, s in enumerate(RS['seg']):
        t = T.get(s['tw'])
        if not t or len(t.get('qpf_blend') or []) < 12:
            continue
        past = [x or 0 for x in (t.get('daily_rain') or [])[1:7]][::-1]                     # 昨天以前 6 天（舊到新）
        got, m, n = (t.get('daily_rain') or [0])[0] or 0, t['qpf_blend'], len(past)
        P = []
        for f in (t.get('qpf_lo') or m, m, t.get('qpf_hi') or m):
            A = past + [max(got, sum(x or 0 for x in f[:4])), *(sum(x or 0 for x in f[k:k + 4]) for k in (4, 8))]
            P.append([p(A[n + d] + (A[n + d - 1] if n + d else 0), sum(A[max(0, n + d - 6):max(0, n + d - 1)]), s['h']) for d in range(3)])
        S.setdefault(s['tw'][:3], []).append((i, P))
    prob, peak, rank = {}, {}, [0] * len(RS['seg'])
    for c, L in S.items():
        q = []
        for d in range(3):
            x = 0
            for k, a in enumerate(W3):                                                   # 同一種雨量情境下整個縣市一起算，再依權重合併
                z = sum(math.log1p(-min(.999, P[k][d])) for _, P in L)
                r = min(1 - 1e-6, max(1e-6, 1 - math.exp(z)))
                x += a * sg(g[0] + g[1] * math.log(r / (1 - r)))
            q.append(x)
        prob[c], peak[c] = [round(100 * x) for x in q], max(range(3), key=lambda d: q[d])
        for n, (i, _) in enumerate(sorted(L, key=lambda v: -sum(a * v[1][k][peak[c]] for k, a in enumerate(W3)))):
            rank[i] = n + 1
    return {'prob': prob, 'peak': peak, 'rank': rank}


# ── 鄉鎮市區道路災害潛勢 ──────────────────────────────────
def grade(C, mm):
    """日雨量 → [低, 高]（過去同樣雨量的日子，有通報的鄉鎮比例，%）；超出樣本時沿用最高一級"""
    if mm is None:
        return None
    i = max(j for j, b in enumerate(C['bins']) if mm >= b)
    return C['rng'][i]


def towns(data, curve, zones):
    out = {}
    for t in data.get('townships') or []:
        k = t['county'] + t['township']
        g = 'hill' if zones.get(k) in ('山區', '淺山區') else 'flat'
        q, hi = t.get('qpf_blend') or [], t.get('qpf_hi') or []
        if len(q) < 4 or not curve.get('slope', {}).get(g):
            continue
        D = []
        for i in range(0, min(len(q) // 4, 7) * 4, 4):
            a = sum(x or 0 for x in q[i:i + 4])
            b = max(a, sum(x or 0 for x in hi[i:i + 4])) if len(hi) >= i + 4 else a
            D.append([grade(curve[c][g], x) for c in ('slope', 'flood') for x in (a, b)])
        #  每天：[坡災 低, 高, 積淹水 低, 高]：低取中間值雨量的下緣、高取強降雨的上緣
        out[k] = [0 if max(d[1][1], d[3][1]) < 10 else [d[0][0], d[1][1], d[2][0], d[3][1]] for d in D]      # 兩種都很少時記 0，檔案才不會每 10 分鐘帶著一大串小數字
    return out


def build(data, hourly, cur, now, here=HERE):
    rd = lambda f: json.load(open(os.path.join(here, f), encoding='utf-8')) if os.path.exists(os.path.join(here, f)) else {}
    z = rd('terrain_zones_official.json')
    r = {'at': now.strftime('%Y-%m-%dT%H:%M'), 'mon': segments((rd('road_risk.json').get('mon') or []), data, hourly, cur or {}, now)}
    rs = rd('road_seg.json')
    if rs:
        r.update(slopes(data, rs))
        r['segv'] = rs['asof']                                  # 網頁的路段清單要是同一版才對得上序號
    cv = rd('road_curve.json')
    if cv:
        r['town'] = towns(data, cv, z.get('zones', z))
    return r


if __name__ == '__main__':
    now = datetime.now() if os.environ.get('TZ') == 'Asia/Taipei' else datetime.utcnow() + timedelta(hours=8)
    r = build(json.load(open('data.json', encoding='utf-8')), json.load(open('rain_hourly.json', encoding='utf-8')), {}, now)
    print(len(r['mon']), '段；', sum(q['lv'] > 0 for q in r['mon'].values()), '段達到門檻')
    for k, q in sorted(r['mon'].items(), key=lambda x: -max([y[2] for y in x[1]['f'] if y] or [0]))[:12]:
        print(k, q)
