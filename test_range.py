#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""強弱降雨範圍：由過去實際誤差決定（formosa_lead.py rng_*）。

A 表的意義：過去偏多少、範圍就多寬    B 分回 6 小時段    C 真實存檔滾動驗證：說 10 次有 1 次，就真的接近 10 次有 1 次"""
import json, os, tempfile
from datetime import datetime, timedelta
import numpy as np
import formosa_lead as FL

HERE, fails = os.path.dirname(os.path.abspath(__file__)), []
def ok(c, m):
    print(('  OK  ' if c else '  !!  ') + m)
    if not c: fails.append(m)

print('── A 範圍表 ──')
g = np.random.default_rng(0); N, main = 4000, np.ones(4000, bool)
day = lambda k: (datetime(2026, 1, 1) + timedelta(days=k)).strftime('%Y-%m-%d')
def make(noise, n=30):
    H, T = {}, []
    for k in range(n + 5):
        f = g.gamma(.8, 18, N); o = np.maximum(np.sqrt(f) + noise * g.normal(0, 1, N) * FL._rng_unit(np.sqrt(f)), 0) ** 2
        if k < n: H[day(k)] = {'0-1': FL.rng_hist(f, o, main)}
        else: T.append((f, o))
    return FL.rng_table(H, day(0), day(n)), T
W = {}
for nz in (.4, .9):
    tab, T = make(nz); D = np.full((N, 16), np.nan); r = []
    for f, o in T:
        D[:, 0] = f; lo, hi = FL.rng_bounds(D, tab); k = f >= 5
        r.append([(o > hi[:, 0])[k].mean(), (o < lo[:, 0])[k].mean(), np.median((hi - lo)[k, 0])])
    r = np.mean(r, 0); W[nz] = r[2]
    ok(.07 < r[0] < .13 and .07 < r[1] < .13, f'誤差大小 {nz}：超過「強」{r[0]:.0%}、不到「弱」{r[1]:.0%}（目標各 10%）')
ok(W[.9] > 1.8 * W[.4], f'過去偏得愈多，範圍愈寬（{W[.4]:.0f} → {W[.9]:.0f} mm）')
D = np.full((3, 16), np.nan); D[:, 0] = [0, 40, 400]; lo, hi = FL.rng_bounds(D, tab)
ok(hi[0, 0] < 1.5 and lo[0, 0] == 0 and (hi[1:, 0] > D[1:, 0]).all() and (lo[1:, 0] < D[1:, 0]).all() and hi[2, 0] - 400 > 2 * (hi[1, 0] - 40), '預報 0 不會變成大雨；超過樣本最大值時仍等比例放寬')
ok(FL.rng_table({day(k): {'0-1': np.ones((5, len(FL.RNG_E) - 1))} for k in range(5)}, day(0), day(9)) == {} and np.isnan(FL.rng_bounds(D, {})[1]).all(), '不到 8 天的紀錄不用')

print('── B 分回 6 小時段 ──')
tab = {k: {'n': 30, 'q': [[-1.2] * 5, [1.0] * 5]} for k in ('0-1', '2-3', '4-7', '8-14')}
mean = np.zeros((2, 64)); mean[0, :4] = [0, 10, 30, 0]; hi0, lo0 = np.zeros((2, 64)), np.zeros((2, 64)); hi0[1, :4] = [0, 0, 4, 4]
hi, lo = FL.rng_segs(mean, hi0, lo0, tab); b = FL.rng_bounds(FL.daily(mean), tab)
ok(abs(hi[0, :4].sum() - b[1][0, 0]) < .3 and abs(lo[0, :4].sum() - b[0][0, 0]) < .3 and (lo <= mean + .05).all() and (hi >= mean - .05).all(), f'四段加起來等於當天範圍（{lo[0, :4].sum():.0f}–{hi[0, :4].sum():.0f} mm），弱 ≤ 預報 ≤ 強')
ok(hi[0, 0] == 0 and hi[0, 2] > hi[0, 1], '雨落在預報有雨的時段')
ok(hi[1, 2] == hi[1, 3] and hi[1, 0] == 0, '預報沒有雨的日子，「強」落在部分模式有雨的時段')
x = mean.copy(); x[:, 60:] = np.nan; h2, _ = FL.rng_segs(x, hi0 + 7, lo0, tab); ok((h2[:, 60:] == 7).all(), '第 16 天沒有完整預報：沿用原值，不外推')
h3, l3 = FL.rng_segs(mean, hi0, lo0, None); ok((h3 == hi0).all() and (l3 == lo0).all(), '沒有誤差紀錄時退回各模式百分位')

print('── C 真實存檔滾動驗證 ──')
MAPS, V = os.path.join(HERE, 'archive', 'maps'), os.path.join(HERE, 'archive', 'verify')
if os.path.isdir(MAPS) and os.path.exists(os.path.join(V, 'index.json')):
    import gzip, shutil
    tmp = os.path.join(tempfile.mkdtemp(), 'v'); shutil.copytree(V, tmp)
    if os.path.exists(os.path.join(tmp, 'rng.json.gz')): os.remove(os.path.join(tmp, 'rng.json.gz'))
    Z = json.load(open(os.path.join(HERE, 'terrain_zones_official.json'), encoding='utf-8')); Z = Z.get('zones', Z)
    last = json.load(open(os.path.join(V, 'index.json')))['through']
    now = datetime.strptime(last, '%Y-%m-%d') + timedelta(days=1, hours=6)
    cur = FL.update(Z, now, tmp, MAPS); R = json.load(gzip.open(os.path.join(tmp, 'rng.json.gz'), 'rt'))
    n, up, dn = np.sum(list(R['c'].values())[-30:], 0)
    ok(set(cur['rng']) == {'0-1', '2-3', '4-7', '8-14'} and len(R['d']) >= 30, f"第一次執行就由存檔補齊 {len(R['d'])} 天，不必等")
    ok(.74 <= 1 - (up + dn) / n <= .93 and up / n <= .18, f'近 30 天每天只用之前的資料：落在範圍內 {1 - (up + dn) / n:.0%}、超過「強」{up / n:.0%}、不到「弱」{dn / n:.0%}（{n:,} 筆）')
    a = os.path.getmtime(os.path.join(tmp, 'rng.json.gz')); FL.update(Z, now, tmp, MAPS); ok(a == os.path.getmtime(os.path.join(tmp, 'rng.json.gz')), '同一天再執行：不重算、不改檔')
print('\n' + ('全過' if not fails else f'FAIL {len(fails)}：{fails}'))
raise SystemExit(bool(fails))
