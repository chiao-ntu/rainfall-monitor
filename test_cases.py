#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""災害影響人口（hazard.py）、經典降雨案例（cases.py）、夜間補抓（case_more.py）、淹水警戒值（flood/warn.json）。執行：python3 test_cases.py"""
import json
import os
import sys
import tempfile
from datetime import datetime

import base_data as B
import capacity as CP
import case_more as M
import cases as K
import codis_obs as O
import hazard as H

n = bad = 0


def ok(c, m):
    global n, bad
    n += 1
    if not c:
        bad += 1
        print('✗', m)


# ── 影響人口 ──
E = B.rd('hazard.json')
ok(E == H.build(), 'hazard.json 和現在的圖資算出來的一樣')
T = E['t']
ok(len(T) == 368 and 22e6 < sum(e['p'] for e in T.values()) < 24.5e6, '368 個鄉鎮市區、總人口合理')
N = sum(len(v) for v in E['step'].values())
ok(all(len(e.get(k, [0] * N)) == N for e in T.values() for k in 'fg'), '每個鄉鎮市區的人數欄位和雨量級距對得上')
o = 0
for h in (24, 12, 6):
    L = len(E['step'][str(h)])
    ok(all(a <= b + 1 for e in T.values() if 'f' in e for a, b in zip(e['f'][o:o + L], e['f'][o + 1:o + L])), f'{h} 小時：雨愈大，影響的人不會變少')
    o += L
ok(all(f <= g + 1 for e in T.values() if 'g' in e for f, g in zip(e['f'], e['g'])), '淹 1 公尺以上的人不會比淹 0.3 公尺以上的多')
ok(all(max(e.get('f') or [0]) <= e['p'] * 1.02 for e in T.values()), '影響人數不超過當地人口')
ok(sum(x[1] for e in T.values() for x in (e.get('la') or {}).values()) == sum(int(v['i'].get('Total_Res') or 0) for v in B.rd('landslide_geo.json').values()), '大規模崩塌保全戶數和水保署清冊的合計相同')
ok(abs(H.near(E, '宜蘭縣蘇澳鎮', 24, 500) - T['宜蘭縣蘇澳鎮']['f'][6]) < 1 and H.near(E, '宜蘭縣蘇澳鎮', 24, 80) == 0 and T['宜蘭縣蘇澳鎮']['f'][9] < H.near(E, '宜蘭縣蘇澳鎮', 24, 680) < T['宜蘭縣蘇澳鎮']['f'][10], '級距之間內插')
# ── 整備量能：三種災害分開算，合計扣掉重複 ──
Z = CP.alerts(E)
f, df, la, sl = CP.people(E, Z, '臺東縣金峰鄉', 0)
ok(f[0] == 0 and df > 300 and la > 300 and max(df, la) <= sl < df + la, f'同時在土石流與大規模崩塌範圍內的人只算一次（{df}＋{la} → {sl:.0f}）')
ok(CP.people(E, Z, '臺東縣金峰鄉', 200)[3] == 0, '雨量還沒達到警戒值，坡地不算')
C = B.rd('capacity.json')
ok(C == CP.build() and B.rd('ask/capacity.json') == C, 'capacity.json 是最新的')
ok(all(len(e['who']) == len(C['rain']) + 1 for e in C['t'].values() if 'who' in e), '每種雨量都有三種災害各自的人數')

# ── 案例 ──
Q = B.rd('cases.json')
ok(Q['sig'] == K.sign(), 'cases.json 和來源檔一致')
ok(100 < len(Q['ev']) < 250 and all(len(x) == 368 for k in ('d', 'e', 'day') for x in Q[k]), '每一場都有 368 個鄉鎮市區')
by = {v[0]: v for v in Q['ev']}
for day, name, kd in (('2009-08-06', '莫拉克颱風', 'ty'), ('2010-10-19', '梅姬颱風與東北季風', 'co'), ('2018-08-23', '0823 熱帶低壓豪雨', 'sw'), ('2012-06-10', '0610 豪雨', 'mei'), ('2022-10-06', '東北季風', 'ne'), ('2001-09-16', '納莉颱風', 'ty'), ('2025-11-10', '鳳凰颱風與東北季風', 'co'), ('2013-08-28', '康芮颱風', 'ty')):
    ok(day in by and name in by[day][2] and by[day][3] == kd, f'{day} {name}')
i = {t: j for j, t in enumerate(Q['towns'])}
top = lambda t: max(range(len(Q['ev'])), key=lambda k: Q['d'][k][i[t]])
ok(Q['ev'][top('宜蘭縣蘇澳鎮')][2].startswith('梅姬') and Q['ev'][top('嘉義縣布袋鎮')][2].startswith('0823') and Q['ev'][top('屏東縣長治鄉')][0] == '2026-06-25', '每個地方最大的那一場不同')
ok(all(e >= d - 1 for D, A in zip(Q['d'], Q['e']) for d, e in zip(D, A) if d >= 0), '有效累積雨量不小於當日雨量')
ok(max(x[4] for x in Q['ev']) < 1700 and not any(v[0] in ('2022-01-21', '2017-11-13', '2008-12-24') for v in Q['ev']), '單一測站的異常值沒有變成案例')
ok(set(K.HIT) | set(K.NOTE) <= set(by) and set(K.NAME) <= set(by), '名稱、災情、重大災情地點都對得到事件')
ok(all(t in i for v in K.HIT.values() for t in v.split(',')), '重大災情地點都是正確的鄉鎮市區名稱')
ok(Q['h']['花蓮縣光復鄉']['1'][1][:3] == [141.5, '光復', '2001-07-30 01:00'] and all(x[0] >= y[0] for q in Q['h'].values() for L in q.values() for x, y in zip(L, L[1:])), '時雨量紀錄由大到小')
ok(all(u.startswith('https://') for _, u in Q['note'].values()), '災情都附出處')

# ── 夜間補抓 ──
L, S = M.targets()
ok(len({x[0] for x in L}) > 300 and all(any(d == x[2] for d, _ in x[3]) for x in L), '每個鄉鎮市區的前幾場都排進去')
hr = [0.] * 24
hr[13], hr[14], hr[20] = 60, 45.5, 10
p = M.peaks([('2020-01-01', [0.] * 23 + [5.]), ('2020-01-02', hr)])
ok(p['1'] == [60, '2020-01-02 14:00'] and p['3'][0] == 105.5 and p['24'] == [120.5, '2020-01-01 21:00'] and p['12'][0] == 115.5, f'逐時 → 各延時最大值（{p}）')


class R:
    def __init__(self, j, code=200):
        self.j, self.status_code = j, code

    def json(self):
        return self.j


class Http:
    """假的官方服務：逐時加起來等於那天的日雨量"""
    def __init__(self, wrong=False, code=200):
        self.q, self.wrong, self.code, self.ref = [], wrong, code, {(s, d): mm for _, s, _, D in L for d, mm in D}

    def post(self, url, timeout=None, data=None):
        self.q.append(data)
        mm = self.ref[data['stn_ID'], data['date'][:10]] / 10 * (.5 if self.wrong else 1)
        return R({'code': 200, 'data': [{'dts': [{'DataTime': f'{h}', 'Precipitation': {'Accumulation': mm if h == 12 else -9.8}} for h in range(24)]}]}, self.code)

    def get(self, url, timeout=None):
        self.q.append(url)
        return R([{'Debrisno': '花縣DF090', 'Alerttype': 'r', 'CreateTime': '2025/09/23 10:00'}, {'Debrisno': '花縣DF090', 'Alerttype': 'y', 'CreateTime': '2025/09/22 10:00'}] if url.endswith('114A') else [])


with tempfile.TemporaryDirectory() as d:
    M.OUT, M.ALERT = os.path.join(d, 'hour'), os.path.join(d, 'alert.json')
    h, st = Http(), {}
    k, left = M.rain_run(st, O.Client(h, lambda s: 0), limit=7)
    F = [f for f in os.listdir(M.OUT)]
    J = json.load(open(os.path.join(M.OUT, F[0]), encoding='utf-8'))
    ok(7 <= k <= 9 and left == len(L) - len(st['done']) and len(st['done']) == st['ok'] and h.q[0]['type'] == 'report_date', '一次一站一天，記住做到哪裡')
    t = L[0]
    ok(J[t[0]]['24'][0][0] == dict(t[3])[t[2]] / 10 and J[t[0]]['24'][0][1] == S[t[1]][2], '存下各延時的最大值與站名')
    st = {}
    M.rain_run(st, O.Client(Http(wrong=True), lambda s: 0), limit=3)
    ok(not st.get('ok'), '逐時加總和官方日雨量對不起來的，不採用')
    try:
        M.rain_run({}, O.Client(Http(code=403), lambda s: 0), limit=3)
        ok(False, '對方拒絕時要停')
    except O.Stop:
        ok(True, '')
    g = Http()
    M.alert_run(g, lambda s: 0, datetime(2026, 12, 31), 12)
    A = json.load(open(M.ALERT, encoding='utf-8'))
    ok(A['a'] == [['花縣DF090', '2025-09-22', 1], ['花縣DF090', '2025-09-23', 2]] and '114A' in A['ids'] and len(g.q) == 12, f'土石流警戒：黃、紅分開記，一輪最多 12 個事件（{A}）')
    k = len(g.q)
    M.alert_run(g, lambda s: 0, datetime(2026, 12, 31), 12)
    ok(not any(u.endswith('114A') for u in g.q[k:]), '查過的事件不再查')
ok(M.rows({'Data': [{'debrisno': 'A', 'alerttype': 'R', 'createtime': '2009-08-07T01:00:00'}]}) == [['A', '2009-08-07', 2]] and M.rows({'x': 1}) is None and M.hours({'data': [{'dts': [{}] * 23}]}) is None, '格式不同時不猜')

# ── 淹水警戒值 ──
W = B.rd('flood/warn.json')
ok(len(W['t']) >= 89 and set(W['t']) <= set(B.rd('town_polys.json')) and all(v[2] > v[3] and v[4] > v[5] and v[6] > v[7] and v[2] < v[4] < v[6] for v in W['t'].values()), '一級大於二級，延時愈長雨量愈大')
r = sorted(v[6] / v[2] for v in W['t'].values())
s = sorted(v[6] / v[4] for v in W['t'].values())
ok(2.6 < r[len(r) // 2] < 3 and 1.38 < s[len(s) // 2] < 1.5, f'1、3 小時換成 6 小時用的倍數仍然成立（中位數 {r[len(r) // 2]:.2f}、{s[len(s) // 2]:.2f}）')
print(f'{n - bad}/{n} 通過')
sys.exit(bad > 0)
