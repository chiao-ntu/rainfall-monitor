#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""交通部 TDX 的捷運資料併入 transport.json：出入口座標、115 年通車的新路線、輕軌車站

用法：python3 merge_tdx_rail.py <放原始檔的資料夾> transport.json
      StationExit.json  TDX「捷運車站出入口」（臺北捷運，民國 115 年 9 月 30 日版）→ exo[].p＝[經度, 緯度]
      sanying.json、ntdlrt.json、ntalrt.json、krtc.json、trtc.json  由 TDX 路線、車站整理的檔；codes.json 各站代碼（三鶯線、淡海輕軌、安坑輕軌、高雄輕軌、信義線東延段）
      三鶯線的車站位置與信義線東延段的線形，TDX 還沒有提供的部分取自 OpenStreetMap（ODbL）。
為什麼需要：國土測繪中心的交通圖資（115 年 4 月版）把三鶯線標成興建中，信義線東延段和輕軌車站也不在裡面；
      三鶯線 115 年 6 月 30 日、廣慈／奉天宮站 115 年 8 月 30 日通車。圖資改版後重跑 build_static_layers.py 時，已經有的站不會重複加。
位置檢查：出口離車站中心超過 900 公尺的不採用（臺北車站的出口最遠約 600 公尺）（例：象山站出口 2 的官方座標落在 3 公里外）。
其他捷運（高雄、桃園、臺中、新北）的出入口位置，由 street_data.py 從 OpenStreetMap 整理成 net/exit.json，前端對站名與編號帶入。
"""
import json
import math
import os
import re
import sys


FAR = 900


def norm(s):
    return re.sub(r'（.*?）|\(.*?\)|站$', '', s.replace('台', '臺').replace('/', '／')).strip()


def far(a, b):
    return math.hypot((a[0] - b[0]) * 101000, (a[1] - b[1]) * 110900)


def eid(e):
    e = str(e).replace('出口', '').strip()
    return '0' if e in ('', '0', '—', '單一') else e


def simp(L, tol=2e-5):
    """線形簡化（約 2 公尺）"""
    if len(L) < 3:
        return L
    (x0, y0), (x1, y1) = L[0], L[-1]
    d = math.hypot(x1 - x0, y1 - y0) or 1e-12
    q = [abs((x1 - x0) * (y0 - p[1]) - (x0 - p[0]) * (y1 - y0)) / d for p in L[1:-1]]
    i = max(range(len(q)), key=q.__getitem__)
    return simp(L[:i + 2], tol)[:-1] + simp(L[i + 1:], tol) if q[i] > tol else [L[0], L[-1]]


def main(folder, tpath):
    rd = lambda f: json.load(open(os.path.join(folder, f), encoding='utf-8'))
    T = json.load(open(tpath, encoding='utf-8'))
    S = T['st_mrt']
    by = {}
    for s in S:
        by.setdefault(norm(s['n']), []).append(s)
    new = []

    def add(name, c, line, sys_, code, **k):
        n = norm(name)
        s = next((x for x in by.get(n, []) if far(x['c'], c) < 600), None)
        if s:                                  # 已經有這一站（轉乘站）：只補路線
            for a, b in (('ln', line), ('sys', sys_), ('code', code)):
                if b and b not in s.setdefault(a, []):
                    s[a].append(b)
            return s
        s = {'n': n + '站', 'c': [round(c[0], 5), round(c[1], 5)], 'ln': [line], 'sys': [sys_], 'code': [code] if code else [], 'ex': [], **k}
        S.append(s)
        by.setdefault(n, []).append(s)
        new.append(s['n'])
        return s

    C = [(norm(q['name']), (q['lon'], q['lat']), [c[0] for c in q['codes']]) for q in rd('codes.json')]
    code = lambda q, k='': next((x for n, p, c in C if n == norm(q['name']) and far(p, pos(q)) < 900 for x in c if x.startswith(k)), '')
    pos = lambda q: (q.get('lng', q.get('lon')), q['lat'])
    # 1) 新路線與輕軌的車站
    R = {f: rd(f + '.json')['lines'] for f in ('sanying', 'ntdlrt', 'ntalrt', 'krtc', 'trtc')}
    for q in R['sanying'][0]['stations']:
        add(q['name'], pos(q), '三鶯線', '新北捷運', code(q, 'LB'))
    for L in R['ntdlrt']:
        for q in L['stations']:
            add(q['name'], pos(q), '淡海輕軌' + L['name'].replace('淡海輕軌', ''), '新北捷運', code(q, 'V'))
    for q in R['ntalrt'][0]['stations']:
        add(q['name'], pos(q), '安坑輕軌', '新北捷運', code(q, 'K'))
    for L in R['krtc']:
        if '輕軌' in L['name'] or L['id'].startswith('C'):
            for q in L['stations']:
                add(q['name'], pos(q), '環狀輕軌', '高雄捷運', code(q, 'C'))
    # 2) 信義線東延段
    red = next(L for L in R['trtc'] if any('廣慈' in q['name'] for q in L['stations']))
    a, b = (next(q for q in red['stations'] if k in q['name']) for k in ('廣慈', '象山'))
    add('廣慈／奉天宮站', pos(a), '淡水信義線', '臺北捷運', 'R01', tel='02-218-12345')
    near = lambda sh, p: min(range(len(sh)), key=lambda i: far((sh[i][1], sh[i][0]), p))
    i, j = sorted((near(red['shape'], pos(a)), near(red['shape'], pos(b))))
    ext = simp([[round(p[1], 5), round(p[0], 5)] for p in red['shape'][i:j + 1]])
    M = {f['n']: f for f in T['mrt']}
    q = M['淡水信義線']
    if not any(far(p, pos(a)) < 150 for l in q['l'] for p in l):
        q['l'].append(ext)
    T['line_term']['淡水信義線'] = '淡水－廣慈／奉天宮'
    # 3) 三鶯線
    if '三鶯線' not in M:
        T['mrt'].append({'n': '三鶯線', 's': '新北捷運', 'c': T['line_color'].get('三鶯線', '#79BCE8'), 'l': [simp([[round(p[1], 5), round(p[0], 5)] for p in R['sanying'][0]['shape']])]})
        T['line_term']['三鶯線'] = '頂埔－鶯桃福德'
    for f in T['mrt'] + T['lrt']:                              # 起訖寫在每一條線上，提示框直接用
        if f['n'] in T['line_term']:
            f['term'] = T['line_term'][f['n']]
    ns = T.get('not_shown_status') or {}
    (ns.get('mrt') or {}).pop('三鶯線', None)
    for k in [k for k in ns.get('st_mrt') or {}]:
        if k.startswith('新北捷運') and norm(k[4:]) in by or norm(k[4:]).rstrip('站') in by:
            ns['st_mrt'].pop(k)
    # 4) 出入口座標
    P, bad, lost = {}, [], set()
    for e in rd('StationExit.json'):
        n = norm(e['StationName']['Zh_tw'])
        s = next((x for x in by.get(n, []) if '臺北捷運' in x['sys']), None)
        if not s:
            lost.add(n)
            continue
        c = (e['ExitPosition']['PositionLon'], e['ExitPosition']['PositionLat'])
        if far(c, s['c']) > FAR:
            bad.append((n, e['ExitID'], round(far(c, s['c']))))
            continue
        P.setdefault(n, (s, {}))[1].setdefault(eid(e['ExitID']), []).append((c, e))
    k = 0
    for n, (s, X) in P.items():
        O = s.setdefault('exo', [])
        for i, L in X.items():
            o = next((x for x in O if eid(x['i']) == i), None)
            if o is None and len(X) == 1 and len(O) == 1:              # 只有一個出口的站，兩邊的編號寫法不同
                o = O[0]
            if o is None:
                e = L[0][1]
                o = {'i': i, 'l': e.get('LocationDescription') or '', 't': int(bool(e.get('Stair'))), 's': int(e.get('Escalator') or 0), 'e': int(bool(e.get('Elevator')))}
                O.append(o)
            o['p'] = [round(sum(c[d] for c, _ in L) / len(L), 6) for d in (0, 1)]
            k += 1
        if not s.get('ex'):
            s['ex'] = [[x['i'], x.get('l', '')] for x in O]
        s.setdefault('exd', '20260930')
    if isinstance(T.get('source'), str) and 'TDX' not in T['source']:
        T['source'] += '；捷運出入口位置、三鶯線、信義線東延段與輕軌車站：交通部 TDX（1150930）、OpenStreetMap'
    json.dump(T, open(tpath, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(f'出入口座標 {k} 處；新增 {len(new)} 站：', '、'.join(new))
    print('位置不合理、不採用：', bad, '；對不到車站：', lost)
    print('臺北捷運仍沒有位置的出口：', [(s['n'], x['i']) for s in S for x in s.get('exo') or [] if 'p' not in x and '臺北捷運' in s['sys']])


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
