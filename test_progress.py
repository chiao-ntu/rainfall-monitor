#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""歷史資料蒐集進度（後端紀錄，不顯示在頁面）。執行：python3 test_progress.py"""
import json
import os
import sys

import progress as P

bad = 0


def ok(c, t):
    global bad
    bad += not c
    print(('  OK  ' if c else '  !!  ') + t)


R = P.rows()
ok(len(R) == 6 and all(len(r) == 7 for r in R), '六項資料、每項 7 欄')
ok(all(r[3] is None or 0 <= r[2] <= r[3] for r in R), '已完成不會超過全部')
json.dumps(R)
keep, P.HERE = P.HERE, '/nonexistent'
try:
    ok(all(r[2] is not None for r in P.rows()), '還沒有任何資料時也能算')
finally:
    P.HERE = keep
S = open(os.path.join(P.HERE, 'probe_api_latency.py'), encoding='utf-8').read()
ok("'progress.py'" in S and "'archive/progress.json'" in S, '每小時更新並提交')
print('全過' if not bad else f'{bad} 項不符')
sys.exit(1 if bad else 0)
