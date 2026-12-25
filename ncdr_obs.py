#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""NCDR 測站日雨量（archive/ncdr/，由 ncdr_obs.js 取得）→ 鄉鎮日最大值。

鄉鎮代表值的定義和 FORMOSA 的實測相同：鄉鎮內測站的最大值；離鄉鎮太遠的離島站不算
（東沙、南沙、彭佳嶼）；縣市「台」一律改為「臺」。

用途：
  day_max('2026-12-20')      → {'宜蘭縣南澳鄉': 86.5, …}
  python3 ncdr_obs.py --check → 和 FORMOSA 自己記錄的實測逐日比對，確認兩邊是同一種量，才可以合併使用
"""
import glob
import gzip
import json
import os
import sys

DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'archive', 'ncdr')
MIN_HOURS = 20                       # 有效時數不足的測站會低估日雨量，不用
#  水利署的站（站號 01、O1 開頭）不用：這個查詢頁是逐筆累加，這兩類站常多出一段不存在的雨量。
#  2026-12-20 逐站和氣象署資料核對：其他單位 94 站全部相同（差 1 mm 以內）；水利署 27 站有 16 站不同，
#  例如冬山新寮(1) 249 mm 對 13 mm。有氣象署資料時以氣象署為準。
SKIP = ('01', 'O1')
_ST = {}


def stations(d=None):
    d = d or DIR
    if d not in _ST:
        import fetch_rainfall as FR
        with open(os.path.join(d, 'stations.json'), encoding='utf-8') as f:
            raw = json.load(f)
        _ST[d] = {}
        for k, (lon, lat, name, county, town) in raw.items():
            r = {'lng': lon, 'lat': lat, 'county': county.replace('台', '臺'), 'township': town}
            if county and town and not k.startswith(SKIP) and not FR.is_remote_station(r):
                _ST[d][k] = r['county'] + town
    return _ST[d]


def days(d=None):
    return sorted(f'{b[:4]}-{b[4:6]}-{b[6:8]}' for b in map(os.path.basename, glob.glob(os.path.join(d or DIR, '*', '*.csv.gz'))))


def day_max(day, d=None, skip=()):
    """當日（00–24 時）各鄉鎮測站最大日雨量；沒有這一天的檔案回空字典。skip：已有氣象署官方值、不必用這裡的站號。"""
    p = os.path.join(d or DIR, day[:4], day.replace('-', '') + '.csv.gz')
    if not os.path.exists(p):
        return {}
    st, out = stations(d), {}
    with gzip.open(p, 'rt', encoding='utf-8') as f:
        for line in f:
            k, mm, hr = (line.strip().split(',') + ['', ''])[:3]
            if k in st and k not in skip and mm and not (hr and float(hr) < MIN_HOURS):
                out[st[k]] = max(out.get(st[k], 0.0), float(mm))
    return out


def check(d=None, own=None):
    """和 FORMOSA 自己記錄的實測比對。回傳 (天數, 鄉鎮日數, 平均絕對差, 相關係數, ≥50mm 是否一致的比例)。"""
    import numpy as np
    own = own if own is not None else own_obs()
    A, B, n = [], [], 0
    for x in days(d):
        if x in own:
            a, n = day_max(x, d), n + 1
            for k in a.keys() & own[x].keys():
                A.append(a[k]); B.append(own[x][k])
    if len(A) < 100:
        return n, len(A), None, None, None
    A, B = np.array(A), np.array(B)
    big = (A >= 50) | (B >= 50)
    return n, len(A), float(abs(A - B).mean()), float(np.corrcoef(A, B)[0, 1]), float(((A >= 50) == (B >= 50))[big].mean()) if big.any() else None


def own_obs():
    """FORMOSA 自己記錄的逐日實測（archive/verify/train.npz）。"""
    import numpy as np
    import formosa_lead as FL
    p, out = os.path.join(FL.VERIFY_DIR, 'train.npz'), {}
    if not os.path.exists(p):
        return out
    with np.load(p, allow_pickle=False) as z:
        if 'days' not in z.files:
            return out
        for i, x in enumerate(z['days'].tolist()):
            out[x] = {k: v / 10 for k, v in zip(z['keys'].tolist(), z['o'][i].tolist()) if v != 65535}
    return out


if __name__ == '__main__':
    ds = days()
    print(f"NCDR 測站日雨量：{len(ds)} 天" + (f"（{ds[0]} 至 {ds[-1]}）" if ds else ''))
    if '--check' in sys.argv and ds:
        n, m, mae, r, hit = check()
        print(f"  與 FORMOSA 實測重疊 {n} 天、{m} 個鄉鎮日" + (f"：平均差 {mae:.1f} mm、相關 {r:.3f}" + (f"、≥50 mm 判定一致 {hit:.0%}" if hit is not None else '') if mae is not None else '，樣本不足'))
