#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""整備量能（capacity.py）：各項門檻、沒有資料不能當成沒問題、舊資料不採用、沒有個資"""
import json
import os
import re
import tempfile
from datetime import date

import base_data as B
import capacity as C

n = f = 0


def ok(c, m):
    global n, f
    n += 1
    f += not c
    print(('  OK  ' if c else '  ✗  ') + m)


D = B.rd('capacity.json')
T, names = D['t'], set(B.rd('town_polys.json'))
F = B.rd('facilities.json')
# 1. 格式與涵蓋
ok(set(T) == names and all(all(re.fullmatch('[0129]{5}', s) for s in e['s']) and len(e['s']) == len(C.RAIN) + 1 for e in T.values()), f'{len(T)} 個鄉鎮市區、{len(C.RAIN) + 1} 種情境、五項級別')
ok(B.rd('ask/capacity.json') == D and C.build() == D, '網頁與對話用同一份，而且和目前的設施資料一致')
ok(B.rd(C.NETF)['sig'] == C.sign(F), '安全路線和目前的設施、圖資同一版')
# 2. 收容：收得下高端才算達標、連低端都收不下才算不足、適用災害沒寫的不能說不足
bad = []
for k, e in T.items():
    for i, s in enumerate(e['s']):
        if 'need' in e and s[0] != '9':
            (lo, hi), c = e['need'][i], e['cap'][i]
            a = 0 if hi < 1 or c >= hi else 2 if c < lo else 1
            if str(a) != s[0] and abs(c - hi) > 1 and abs(c - lo) > 1:
                bad.append((k, i))
ok(not bad, f'收容級別和人數一致 {bad[:3]}')
ok(all(x <= y * 1.01 for e in T.values() if 'need' in e for a, b in zip(e['need'][1:], e['need'][2:]) for x, y in zip(a, b)) and all(a >= b for e in T.values() if 'cap' in e for a, b in zip(e['cap'], e['cap'][1:])), '雨量愈大，要收容的人只會變多（同時淹水又在坡地範圍內的人會扣掉重複，容許 1%）、能用的收容所只會變少')
# 3. 後送：有任何一處沒有安全的路就是低於標準；算不出來的不能當成沒有路
ok(all(s[1] == ('0' if not [x for x in e.get('ex', []) if x[2][i]] else '2' if any(x[3][i] == 0 for x in e['ex'] if x[2][i]) else '1') for e in T.values() for i, s in enumerate(e['s'])), '後送級別和各處路線一致')
net = B.rd(C.NETF)
ok(C.way(net, ('x', 'y', None, 'care', {}), 1) == -1 and C.way({'route': {'a|b': [3, 3, None, 5, None, None]}}, ('a', 'b', None, 'care', {}), 1) == 0 and C.way({'route': {'a|b': [3, 3, 3, 5, None, None]}}, ('a', 'b', None, 'iso', {'out': 2}), 1) == 0, '算不出來回 -1、沒有路回 0、易成孤島地區以完整路網為準')
near = [r for r in net['route'].values() if r[0] is not None]
ok(all(r[j] is None or r[j] >= r[0] - .11 for r in near for j in range(1, len(r))), '避開災害的路不會比平常的路短')
# 4. 物資：取先用完的那一樣；沒有資料一律標 9；日數取比較嚴的
ok(C.last(900, 1e9, 10)[0] == 30 and C.last(900, 1e9, 30)[0] == 10 and C.last(900, 1500, 100) == (2, '水'), '900 人份給 10 人撐 30 天、30 人撐 10 天；水先用完就看水')
Q = C.stock()
ok(all((s[2] == '9') == (k not in Q) or k in Q and 'iso' not in e for k, e in T.items() for s in e['s']), '沒有數量資料的鄉鎮市區都標沒有資料')
ok(C.days('嘉義縣番路鄉') == 14 and C.days('宜蘭縣大同鄉') == 15 and C.days('南投縣仁愛鄉') == 10 and min(v[0] for v in D['days'].values()) == 10, '安全存量日數：衛福部 10 日與縣市規定取嚴')
ok(all(x.get('need') == ([x['pop'] * C.days(x['tw']) * 3, C.days(x['tw'])] if x.get('pop') else None) for x in F['iso']), '易成孤島地區的應備人份')
with tempfile.TemporaryDirectory() as d:
    p = os.path.join(d, 'q.csv')
    open(p, 'w', encoding='utf-8').write('# 說明\n鄉鎮市區,食物人份,飲用水公升,資料日期,來源\n台東縣海端鄉,"1,200",3000,115-6-1,甲\n臺東縣海端鄉,900,3000,115-01-01,乙\n嘉義縣番路鄉,900,1,112-01-01,舊\n南投縣仁愛鄉,很多,1,115-01-01,丙\n')
    q = C.stock(p, date(2026, 12, 27))
    open(p, 'w', encoding='utf-8').write('鄉鎮市區,食物人份,飲用水公升,資料日期,來源\n花蓮縣富里鄉,541,534,114,甲\n高雄市茂林區,1,1,114-01,乙\n高雄市甲仙區,1,1,113-12,丙\n')
    y = C.stock(p, date(2027, 1, 15))
    ok(set(y) == {'花蓮縣富里鄉', '高雄市茂林區'} and y['花蓮縣富里鄉'][2] == '114', f'日期只寫到年或月也可以，算到那一年、那個月的最後一天 {sorted(y)}')
    ok(q == {'臺東縣海端鄉': (1200, 3000, '115-06-01', '甲')}, f'補登檔：用最新的、超過兩年的不採用、讀不懂的略過 {q}')
raw = open(os.path.join(B.HERE, C.QTY), encoding='utf-8').read()
ok(not re.search(r'0\d{1,3}[-)\s]?\d{3,4}[-\s]?\d{3,4}|聯絡人[^、]*[：:]', raw) and all(k in names for k in Q), '補登檔沒有電話、聯絡人，地名都對得上')
# 5. 交通、維生
ok(all(s[3] == ('0' if 'iso' not in e else '2' if e['iso'][2] else '1') for e in T.values() for s in e['s']), '對外交通：有人沒有替代道路就是低於標準')
W = [{'tw': '甲縣丁鄉', 'n': '甲場', 'area': '甲縣乙一鄉、丙鎮(東里等 2 里)'}, {'tw': '戊市己區', 'n': '戊場', 'area': '庚辛區全區'}]
s = C.served([{**w, 'tw': w['tw'].replace('甲縣', '嘉義縣').replace('戊市', '臺南市'), 'area': w['area'].replace('甲縣乙一鄉、丙鎮', '嘉義縣大林鎮、溪口鄉').replace('庚辛區', '新營區')} for w in W], names)
ok(set(s) >= {'嘉義縣大林鎮', '嘉義縣溪口鄉', '臺南市新營區'} and '嘉義縣民雄鄉' not in s, f'供水轄區文字對到鄉鎮市區 {sorted(s)}')
# 6. 依預報選情境
FT = B.rd('flood/town.json')
g = C.gate({'townships': [{'county': '嘉義縣', 'township': '東石鄉', 'etr_rng': {'72h': [10, 20, 30]}}, {'county': '南投縣', 'township': '信義鄉', 'etr_rng': {'72h': [50, 80, 120]}}, {'county': '嘉義縣', 'township': '民雄鄉'}]}, {'嘉義縣東石鄉': [-1, FT['sc'].index('24h350')]}, FT)
ok(g == {'嘉義縣東石鄉': 2, '南投縣信義鄉': 0}, f'預報到不了的不列；只有坡地災害是 0 {g}')
ok(D['rain'] == list(C.RAIN) and all(a >= b for e in T.values() if 'cap' in e for a, b in zip(e['cap'][3:], e['cap'][4:])), '650 毫米以上到 2,000 毫米也有算')
print(f'{n - f}/{n} 通過')
raise SystemExit(f > 0)
