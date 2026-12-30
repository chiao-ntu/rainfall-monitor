#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""audit_sources.py 真的抓得到沒有登錄的來源（改壞一處就要失敗），以及官方道路圖資的內容正確。"""
import json
import os
import re
import shutil
import sys
import tempfile

import audit_sources as A

H = os.path.dirname(os.path.abspath(__file__))
ok = n = 0


def chk(t, a):
    global ok, n
    n += 1
    ok += bool(a)
    print('✔' if a else '✘', t)


def copy(d):
    for f in os.listdir(H):
        if f.endswith(('.py', '.js', '.html', '.json', '.geojson', '.png')) and os.path.getsize(os.path.join(H, f)) < 3e6:
            shutil.copy(os.path.join(H, f), d)
    shutil.copy(os.path.join(H, 'index.html'), d)


bad, D = A.check(H)
chk('目前每個外部網址與資料檔都有登錄來源', not bad)
with tempfile.TemporaryDirectory() as d:
    copy(d)
    chk('副本檢查通過', not A.check(d)[0])
    open(os.path.join(d, 'zz.py'), 'w').write("U = 'https://data.unknown-site.net/rain.csv'\n")
    chk('程式連到沒登錄的網址會失敗', any('unknown-site.net' in b for b in A.check(d)[0]))
    os.remove(os.path.join(d, 'zz.py'))
    open(os.path.join(d, 'mystery.json'), 'w').write('{}')
    chk('沒登錄的資料檔會失敗', any('mystery.json' in b for b in A.check(d)[0]))
    os.remove(os.path.join(d, 'mystery.json'))
    p = os.path.join(d, 'index.html')
    s = open(p, encoding='utf-8').read()
    open(p, 'w', encoding='utf-8').write(re.sub(r'^const TOWNSHIPS = \[\{', 'const TOWNSHIPS = [{"etr2":666,', s, count=1, flags=re.M))
    chk('頁面內建數值會失敗', any('頁面內建了數值' in b for b in A.check(d)[0]))
s = open(os.path.join(H, 'index.html'), encoding='utf-8').read()
chk('讀不到資料時不會寫「目前無警戒」', s.count('NO_LIVE') >= 7 and "NO_LIVE = '讀不到資料，不代表沒有警戒'" in s)
chk('非官方的來源都寫明', all('非官方' in D['kinds'][x['k']] or x['k'] != 'osm' for x in D['src']))
R = json.load(open(os.path.join(H, 'roads_main.geojson'), encoding='utf-8'))
P = [f['properties'] for f in R['features']]
chk('國道、快速公路、省道主線都是國土測繪中心圖資', all(p.get('o') for p in P if p['c'] in ('motorway', 'trunk') and not p.get('lk')))
chk('官方圖資佔道路條數九成五以上', sum(1 for p in P if p.get('o')) / len(P) > .95)
refs = {r for p in P if p.get('o') for r in (p.get('ref') or '').split('、')}
chk('主要國道與省道都在', {'國1', '國3', '國5', '台1', '台7', '台8', '台9', '台11', '台18', '台20', '台21', '台61'} <= refs)
print(f'{ok}/{n}')
sys.exit(ok != n)
