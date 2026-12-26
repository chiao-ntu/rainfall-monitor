#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""歷史資料蒐集進度 → archive/progress.json，供查核抓取狀況，不顯示在頁面（2026-12-26）。只數檔案，不連網。"""
import glob
import json
import os
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
TPE = timezone(timedelta(hours=8))


def count(*p):
    return len(glob.glob(os.path.join(HERE, 'archive', *p), recursive=True))


def state(*p):
    try:
        with open(os.path.join(HERE, 'archive', *p, 'state.json'), encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return {}


def rows(t=None):
    """[名稱, 用途, 已完成, 全部（None＝每天累積）, 單位, 最近更新, 停止原因]"""
    import codis_obs as C
    import hist_fc as H
    import reforecast as G
    t = t or datetime.now(TPE)
    c, g, h, n = state('obs', 'codis'), state('hist', 'g'), state('hist'), state('ncdr')
    today = t.strftime('%Y-%m-%d')
    H_all = {}
    for k, a, b in H.todo(today=today):
        H_all[k] = H_all.get(k, 0) + 1
    yrs = [y for y in range(2000, t.year) if os.path.exists(C.path(str(y)))]
    part = C.load(C.path('part'))
    yd = len(yrs) + int(os.path.exists(C.path('recent'))) + (0 if part is None else float(int(part['i']) / max(len(part['sid']), 1)))
    w, a = count('hist', 'w', '*.npz'), count('hist', 'a', '*.npz')
    stop = lambda s: s.get('blocked') or s.get('bad') or (f"{s['until']} 再試" if s.get('until', '') > today else '')
    nd = count('ncdr', '*', '*.csv.gz')
    return [
        ['氣象署 CODiS 逐站日雨量', '過去每一天的實測，訓練與校驗的標準答案', round(yd, 1), t.year - 2000 + 1, '年', c.get('updated', ''), stop(c)],
        ['NCDR 測站日雨量', '補水保署、公路等其他單位的測站', nd, nd + n['left'] if 'left' in n else None, '天', n.get('updated', '').replace('T', ' '), stop(n)],
        ['NOAA 20 年重算預報', '大雨、颱風的訓練樣本', count('hist', 'g', '2*.npz'), len(G.months()), '旬', g.get('updated', ''), stop(g)],
        ['風場與水氣', '迎風坡降雨因子的訓練樣本', w + a, w + a + H_all.get('w', 0) + H_all.get('a', 0), '份', h.get('updated', ''), stop(h)],
        ['各模式歷史預報', '融合權重與偏差校正的訓練樣本', count('hist', 's', '*.npz') + count('hist', 'p', '**', '*.npz'),
         count('hist', 's', '*.npz') + count('hist', 'p', '**', '*.npz') + H_all.get('s', 0) + H_all.get('p', 0) * H.CHUNK, '天', h.get('updated', ''), stop(h)],
        ['五套系集 228 個成員', '降雨機率與範圍的訓練樣本', count('ens', '*', '*.npz'), None, '天', '', ''],
    ]


if __name__ == '__main__':
    r = rows()
    with open(os.path.join(HERE, 'archive', 'progress.json'), 'w', encoding='utf-8') as f:
        json.dump({'at': datetime.now(TPE).strftime('%Y-%m-%d %H:%M'), 'rows': r}, f, ensure_ascii=False, separators=(',', ':'))
    for x in r:
        print(f"{x[0]}：{x[2]}{'／' + str(x[3]) if x[3] else ''} {x[4]}" + (f'（{x[6]}）' if x[6] else ''))
