#!/usr/bin/env python3
"""官方圖跨午夜的那一格怎麼切（cwa_field.retime）、逐 3 小時降雨機率（get_pop_3h_series）"""
import sys
from datetime import datetime, timedelta

import cwa_field as C
import fetch_rainfall as F

bad = 0
def ok(c, m):
    global bad
    bad += not c
    print(('✓ ' if c else '✗ ') + m)


D = datetime(2026, 12, 30); K = '新北市烏來區'
def win(h, v, share=None):
    w = {'start': D + timedelta(hours=h), 'end': D + timedelta(hours=h + 12), 'issued': D + timedelta(hours=11), 'vals': {K: v}}
    if share is not None:
        w['share'] = {K: share}
    return w


W = [win(8, 0), win(20, 0), win(32, 0), win(44, 10, .5)]                  # 12/31 20 時～1/1 08 時：上界 15 毫米，前 6 小時占一半
q = lambda tw=None: F.cwa_split_windows(K, W, D, 64, tw=tw)[1]
a = q(); ok(abs(a[7] - 7.5 * 4 / 6) < .01 and abs(a[8] - (7.5 * 2 / 6 + 5)) < .01, f'平均切：12/31 算 {a[7]}、1/1 凌晨算 {a[8]}')
late = [0] * 7 + [0, 12, 12] + [0] * 6; b = q(late); ok(b[7] == 0 and abs(b[8] - (7.5 + 5)) < .01, f'模式都說 00 時以後才下：12/31 變成 {b[7]}，1/1 凌晨 {b[8]}（總量沒變）')
early = [0] * 7 + [12, 0, 0] + [0] * 6; c = q(early); ok(abs(c[7] - 7.5) < .01 and abs(c[8] - 5) < .01, f'模式都說 00 時以前下：前 6 小時那一半全部算 12/31（{c[7]}），後半仍依官方')
W2 = [win(8, 0), win(20, 0), win(32, 0), win(44, 10)]; e = F.cwa_split_windows(K, W2, D, 64, tw=[0] * 7 + [3, 6, 0] + [0] * 6)[1]; ok(abs(e[7] - 15 * 2 / 8) < .02 and abs(e[8] - 15 * 6 / 8) < .02, f'沒有 6 小時圖：整格 12 小時依模式分（{e[7]}、{e[8]}），合計 15')
ok(q([0] * 16) == a, '模式都沒雨就維持平均切')
t = {'county': '新北市', 'township': '烏來區', 'qpf_cwa_q': [None, 1.0, 9.9] + [a.get(j) for j in range(3, 9)], 'qpf_ecmwf': late, 'qpf_gfs': late}; print('  ' + C.retime(F.cwa_split_windows, [t], W, D))
ok(t['qpf_cwa_q'][7] == 0 and t['qpf_cwa_q'][2] == 9.9 and t['qpf_cwa_q'][0] is None, '只改這幾張圖的時段；颱風格點等其他官方來源（9.9）不動')
P = {K: [{'start': f'2026-12-30T{h:02d}:00:00+08:00', 'pop': p} for h, p in ((15, 30.), (18, 30.), (21, 20.))] + [{'start': f'2026-12-31T{h:02d}:00:00+08:00', 'pop': p} for h, p in ((18, 20.), (21, 80.))] + [{'start': '2027-01-01T00:00:00+08:00', 'pop': 80.}]}
r = F.get_pop_3h_series('烏來區', P, datetime(2026, 12, 30, 12), county='新北市'); ok(len(r) == 17 and r[5:8] == [30, 30, 20] and r[14:17] == [20, 80, 80] and r[0] is None, f'逐 3 小時降雨機率放在正確的時段（21 時由 20% 升到 80%）：{r[14:17]}')
s = open('fetch_rainfall.py', encoding='utf-8').read(); ok(s.index('cwa_field.retime(') < s.index('_n_blend, _why = FL.finalize(') and s.count("'pop_3h'") == 2, '主排程有接上，兩種鄉鎮都有')
print('全部通過' if not bad else f'{bad} 項失敗'); sys.exit(1 if bad else 0)
