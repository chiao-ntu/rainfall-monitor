#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""查詢助理用的摘要 → archive/brief.json（每次主排程寫 data.json 時一起產出；2026-12-26）。

網頁右上角的「FORMOSA 說」與 LINE 都讀這一份，回答的數字因此必定一致；助理只查表，不自行推算。
  t  {縣市鄉鎮: [逐日雨量 [中, 弱降雨, 強降雨]（mm，0–9 天）, 24h 實測最大, ETR2% 現值, {24h/72h/7d: [低, 中, 高]}, 警戒值, [土石流潛勢溪流數, 大規模崩塌數],
                 [今天已觀測雨量, 今明兩天的 8 段預報, 今天 4 段弱降雨, 今天 4 段強降雨]]}　倒數第四項讓助理以「已觀測＋之後的預報」算今天全天，與地圖同一個算法；最後三項＝逐日最大風級、[最低, 最高] 氣溫、最高浪高（公尺，只有沿海）
  df 官方土石流紅黃警戒、ll 官方大規模崩塌紅黃警戒、hw 官方大雨豪雨特報、ow 其他特報、ty 颱風、top 24 小時雨量前 15 站"""
import json
import os
from datetime import datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
LV = {1: '大雨', 2: '豪雨', 3: '大豪雨', 4: '超大豪雨'}


def build(d):
    base = datetime.fromisoformat(d['generated_at'][:19])
    n = {}
    for k, i in (('debris_alerts', 0), ('landslide_alerts', 1)):
        for a in (d.get(k) or {}).values():
            n.setdefault((a.get('county') or '') + (a.get('town') or ''), [0, 0])[i] += 1
    T = {}

    def daily(segs, f, n=8):
        """逐時段預報 → 今天起逐日的最大值（或 [最低, 最高]）；沒有預報的日子為 None"""
        D = [[] for _ in range(n)]
        for s in segs or []:
            v = [x for x in f(s) if x is not None]
            i = (datetime.fromisoformat(s['start'][:19]).date() - base.date()).days if v and s.get('start') else -1
            if 0 <= i < n:
                D[i] += v
        while D and not D[-1]:
            D.pop()
        return D
    W, E, V = d.get('wind_fcst') or {}, d.get('temp_fcst') or {}, d.get('wave_fcst') or {}
    for t in d['townships']:
        q = t.get('qpf_blend') or t.get('qpf_best') or []
        dsum = lambda v, i: round(sum(x or 0 for x in v[i:i + 4])) if len(v) >= i + 4 else None
        day = [[round(sum(x or 0 for x in q[i:i + 4]), 1), dsum(t.get('qpf_lo') or [], i), dsum(t.get('qpf_hi') or [], i)] for i in range(0, min(len(q), 40), 4)]
        k = t['county'] + t['township']
        e = {h: [round(x) for x in v] for h, v in (t.get('etr_rng') or {}).items() if h in ('24h', '72h', '7d') and v}
        T[k] = [day, t.get('rain_24h'), t.get('etr2_pct'), e, t.get('etr2_alert') or t.get('alert_val') or None, n.get(k, [0, 0]), [(t.get('daily_rain') or [None])[0], q[:8], (t.get('qpf_lo') or [])[:4], (t.get('qpf_hi') or [])[:4]],
                [max(x) if x else None for x in daily((W.get(t['county']) or {}).get(t['township']), lambda s: [s.get('bf')])],
                [[min(x), max(x)] if x else None for x in daily((E.get(t['county']) or {}).get(t['township']), lambda s: [s.get('tmin'), s.get('t'), s.get('tmax')])],
                [round(max(x), 1) if x else None for x in daily(V.get(k), lambda s: [s.get('wave')])],
                #  官方降雨機率：今天起逐日最高（鄉鎮天氣預報，約 3–4 天）
                [max(x) if x else None for x in ([v for v in (t.get('pop_6h') or [])[i:i + 4] if v is not None] for i in range(0, 16, 4))],
                #  官方逐 3 小時降雨機率（今天 00 時起）：回答幾點開始下
                t.get('pop_3h') or []]
    lv = lambda k: sorted([a.get('off_level'), (a.get('county') or '') + (a.get('town') or '') + (a.get('vill') or a.get('village') or ''), i]
                          for i, a in (d.get(k) or {}).items() if a.get('off_level') in ('r', 'y'))
    ow = d.get('official_warn') or {}
    ty = []
    for y in d.get('typhoon_track') or []:
        c = y.get('current') or {}
        try:
            if base - datetime.fromisoformat(c['t'][:19]) <= timedelta(hours=24):           # 已結束的颱風不列
                ty.append([y.get('name_zh') or y.get('name_en') or f"第 {y.get('td_no')} 號熱帶性低氣壓", c['t'][:16], c.get('lat'), c.get('lng'), c.get('ws'), c.get('p'), c.get('r15')])
        except (KeyError, ValueError):
            pass
    top = sorted(((s.get('r') or 0, s['n'], s['c'] + s['t']) for s in (d.get('all_stations') or {}).values()), reverse=True)[:15]
    return {'at': d['generated_at'][:16], 'base': base.strftime('%Y-%m-%d'), 't': T, 'df': lv('debris_alerts'), 'll': lv('landslide_alerts'),
            'hw': {c: [v.get('phenomena') or LV.get(v.get('level'), ''), (v.get('end') or '')[:16]] for c, v in (ow.get('counties') or {}).items()},
            'ow': ow.get('others') or {}, 'ty': ty, 'top': [x for x in top if x[0] > 0]}


def write(d, path=None):
    path = path or os.path.join(HERE, 'archive', 'brief.json')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    b = build(d)
    with open(path + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(b, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(path + '.tmp', path)
    return b


if __name__ == '__main__':
    with open(os.path.join(HERE, 'data.json'), encoding='utf-8') as f:
        b = write(json.load(f))
    print(f"查詢摘要：{len(b['t'])} 個鄉鎮市區，資料時間 {b['at']}")
