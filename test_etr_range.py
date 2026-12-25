#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ETR2% 最高值範圍（formosa_lead.py etr_*）：公式、不偷看答案、涵蓋率、成品欄位。"""
import json, os, shutil, tempfile
from datetime import datetime, timedelta
import numpy as np
import formosa_lead as FL

HERE, fails = os.path.dirname(os.path.abspath(__file__)), []
def ok(c, m):
    print(('  OK  ' if c else '  !!  ') + m)
    if not c: fails.append(m)

print('── A 最高值 ──')
q = np.zeros((2, 64)); q[0, 3] = 100; q[1, 0] = 500
p = FL.etr_peak(np.array([50., 50.]), q, 0, 4); k = .7 ** .25
ok(abs(p[0] - (50 * k ** 3 + 100)) < 1e-9 and abs(p[1] - 50 * k) < 1e-9, f'第 3 段下 100 mm → 最高 {p[0]:.0f} mm；現在這一段的雨已在官方現值裡，不重複加')
ok(np.allclose(FL.etr_peak(np.array([50.]), None, 2, 28), 50 * k), '之後不下雨：最高就是下一段的折減值')
q[0, 2] = np.nan; ok(np.isnan(FL.etr_peak(np.array([50., 50.]), q, 0, 4)[0]), '預報有缺就不給，不當成沒下雨')

print('── B 誤差表 ──')
g = np.random.default_rng(0); day = lambda i: (datetime(2026, 1, 1) + timedelta(days=i)).strftime('%Y-%m-%d'); R, T = {}, []
def sample():
    b = g.uniform(0, 60, 400); f = b + g.gamma(.8, 40, 400); r = np.sqrt(f - b)
    return b, f, b + np.maximum(r + .5 * g.normal(0, 1, 400) * FL._rng_unit(r), 0) ** 2
for i in range(40):
    b, f, o = sample(); R[day(i)] = {'72h': FL._err_hist(f - b, o - b, FL.ETR_C, .5, .2)}
tab = FL.etr_table(R, '72h', day(45)); r = []
for _ in range(20):
    b, f, o = sample(); lo, mid, hi = FL.etr_bounds(b, f, tab); r.append([(o > hi).mean(), (o < lo).mean(), (lo <= mid).all() and (mid <= hi).all() and (lo >= b - 1e-9).all()])
r = np.mean(r, 0); ok(.07 < r[0] < .13 and r[1] < .13 and r[2] == 1, f'超過上緣 {r[0]:.0%}、低於下緣 {r[1]:.0%}；下緣不會低於已經落地的雨折減後的值')
ok(FL.etr_table(R, '72h', day(20))['n'] == 17, '72 小時的結果 4 天後才知道：第 20 天只用得到前 17 報')
ok(FL.etr_table(R, '7d', day(45)) is None, '沒有紀錄的時段不給範圍')

print('── C 成品 ──')
tw = [{'etr2': 40., 'etr2_alert': 400, 'alert_val': 300}, {'etr2': 40., 'alert_val': 400}, {'etr2': None, 'alert_val': 400}, {'etr2': 5.}]
m = np.zeros((4, 64)); m[:, 5] = 80; FL.etr_range(tw, m, 1, {'24h': tab, '72h': {**tab, 'q': [[-3.] * 5, [-2.] * 5, [-1.] * 5]}})
a, b = tw[0]['etr_rng']['24h'], tw[0]['etr_rng']['72h']
ok(tw[1]['etr_rng'] == tw[0]['etr_rng'] and 'etr_rng' not in tw[2] and 'etr_rng' not in tw[3], f'分母優先用官方最高警戒單元；沒有官方值或沒有警戒值的不給（{a}）')
ok(all(y >= x for x, y in zip(a, b)), '時段愈長，最高值不會變低')
FL.etr_range(tw, m, 1, None); ok('etr_rng' not in tw[0], '沒有誤差表就清掉，不留舊值')

print('── D 真實存檔滾動驗證 ──')
MAPS, V = os.path.join(HERE, 'archive', 'maps'), os.path.join(HERE, 'archive', 'verify')
if os.path.isdir(MAPS) and os.path.exists(os.path.join(V, 'index.json')):
    tmp = os.path.join(tempfile.mkdtemp(), 'v'); shutil.copytree(V, tmp)
    for f in ('etr.json', 'etr_err.json.gz', 'rng.json.gz'):
        if os.path.exists(os.path.join(tmp, f)): os.remove(os.path.join(tmp, f))
    Z = json.load(open(os.path.join(HERE, 'terrain_zones_official.json'), encoding='utf-8')); Z = Z.get('zones', Z)
    now = datetime.strptime(json.load(open(os.path.join(V, 'index.json')))['through'], '%Y-%m-%d') + timedelta(days=1, hours=6)
    cur = FL.update(Z, now, tmp, MAPS); E = json.load(open(os.path.join(tmp, 'etr.json')))
    ok(set(cur['etr']) == set(FL.ETR_W), '四個時段都有誤差表')
    for w in FL.ETR_W:
        s = np.sum([r[w] for r in E['d'].values() if w in r], 0); c = 1 - (s[3] + s[4]) / s[5]
        ok(.74 <= c <= .93 and abs(s[1] / s[0]) < 2, f'{w}：只用發報前的資料，落在範圍內 {c:.0%}（{int(s[5]):,} 筆）、平均誤差 {s[2] / s[0]:.1f} 個百分點')
    t0 = os.path.getmtime(os.path.join(tmp, 'etr.json')); FL.update(Z, now, tmp, MAPS); ok(t0 == os.path.getmtime(os.path.join(tmp, 'etr.json')), '同一天再執行：不重算、不改檔')
print('\n' + ('全過' if not fails else f'FAIL {len(fails)}：{fails}'))
raise SystemExit(bool(fails))
