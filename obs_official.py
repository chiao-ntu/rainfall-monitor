#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""氣象署官方逐日雨量（archive/obs/cwa_daily.npz）→ 逐站、逐鄉鎮日雨量。

來源：中央氣象署 CODiS 氣候觀測資料查詢服務（00–24 時日雨量，經氣象署品質檢核），
      2024-01-01 起；取自 Raingel/historical_weather 依 CODiS 整理的逐站檔，抽 6 天和 CODiS 網頁核對完全相同。
涵蓋：氣象署的有人站、自動站、雨量站與農業站，約 940 站；不含水保署、水利署、公路等單位的測站。
      那些站由 archive/ncdr/ 補（ncdr_obs.py），有氣象署資料時一律以氣象署為準。

用途：station_days(['2026-12-20']) → {日: {站號: mm}}；town_max('2024-07-25') → {'高雄市桃源區': 864.0, …}
"""
import os

import numpy as np

FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'archive', 'obs', 'cwa_daily.npz')
_MEM = {}


def _open(path=None):
    path = path or FILE
    if path not in _MEM:
        if not os.path.exists(path):
            _MEM[path] = None
        else:
            with np.load(path, allow_pickle=False) as z:
                _MEM[path] = {'sid': z['sid'].tolist(), 'day': {d: i for i, d in enumerate(z['day'].tolist())},
                              'town': z['town'].tolist(), 'mm': z['mm']}
    return _MEM[path]


def days(path=None):
    z = _open(path)
    return sorted(z['day']) if z else []


def station_days(want, path=None):
    """{日: {站號: mm}}；缺測的站不列。"""
    z = _open(path)
    return {} if not z else {d: {s: float(v) / 10 for s, v in zip(z['sid'], z['mm'][z['day'][d]]) if v != 65535}
                             for d in want if d in z['day']}


def town_max(day, path=None, ncdr=True):
    """當日各鄉鎮測站最大日雨量。ncdr=True 時，氣象署沒有的測站（水保署、公路等）由 NCDR 檔補。"""
    z = _open(path)
    if not z or day not in z['day']:
        return {}
    out, seen = {}, set()
    for s, t, v in zip(z['sid'], z['town'], z['mm'][z['day'][day]]):
        if v != 65535:
            seen.add(s)
            if t:
                out[t] = max(out.get(t, 0.0), float(v) / 10)
    if ncdr:
        import ncdr_obs
        for t, v in ncdr_obs.day_max(day, skip=seen).items():
            out[t] = max(out.get(t, 0.0), v)
    return out
