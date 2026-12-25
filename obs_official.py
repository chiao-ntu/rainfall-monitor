#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""官方逐日雨量 → 逐站、逐鄉鎮日雨量。只用兩個官方來源，都由本系統直接向官網查詢：

  1. 中央氣象署 CODiS（archive/obs/codis/，codis_obs.py）：氣象署的有人站、自動站、雨量站與農業站，約 900 站，經品質檢核
  2. 國家災害防救科技中心 測站日雨量（archive/ncdr/，ncdr_obs.js）：另含水保署、公路等單位的測站
有氣象署資料時一律以氣象署為準；NCDR 只補氣象署沒有的測站，或 CODiS 還沒抓到的日子。

用途：station_days(['2026-12-20']) → {日: {站號: mm}}（氣象署）；town_max('2024-07-25') → {'高雄市桃源區': 864.0, …}
"""
import glob
import json
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
DIR = os.path.join(HERE, 'archive', 'obs', 'codis')
MISS, FAR_KM = 65535, 3.0            # 測站座標落在鄉鎮界外（海岸、河口）時，取 3 公里內最近的鄉鎮
_MEM, _TOWN = {}, {}


def _files(d=None):
    d = d or DIR
    ps = sorted(p for p in glob.glob(os.path.join(d, '*.npz')) if os.path.basename(p) != 'part.npz')      # 進行中的不讀
    k = tuple((p, os.path.getmtime(p)) for p in ps)
    if _MEM.get(d, (None,))[0] != k:
        F = {}
        for p in sorted(ps, key=lambda p: os.path.basename(p) != 'recent.npz'):      # 整年檔後讀：跨年後重疊的日子以較晚抓的整年檔為準
            with np.load(p, allow_pickle=False) as z:
                sid, mm = z['sid'].tolist(), z['mm']
                for i, x in enumerate(z['day'].tolist()):
                    F[x] = (sid, mm[i])
        _MEM[d] = (k, F)
    return _MEM[d][1]


def days(d=None):
    """氣象署已抓到的日子。"""
    return sorted(_files(d))


def station_days(want, d=None):
    """{日: {站號: mm}}；缺測的站不列。"""
    F = _files(d)
    return {x: {s: float(v) / 10 for s, v in zip(*F[x]) if v != MISS} for x in want if x in F}


# ── 測站 → 鄉鎮 ──
#  以氣象署即時資料標示的鄉鎮為準（和 FORMOSA 的實測同一個歸屬；稜線上的站，座標常落在隔壁鄉鎮）。
#  已撤站、不在即時清單的，才用座標落在哪個鄉鎮界內判定（內政部界線）；1,342 站核對，兩種方法 96% 相同。
def _polys():
    with open(os.path.join(HERE, 'town_moi.geojson'), encoding='utf-8') as f:
        for x in json.load(f)['features']:
            g, p = x['geometry'], x['properties']
            for poly in ([g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']):
                yield p['COUNTYNAME'].replace('台', '臺') + p['TOWNNAME'], [np.array(r, float)[:, :2] for r in poly]


def _inside(x, y, r):
    a, b = r, np.roll(r, -1, 0)
    k = (a[:, 1] > y) != (b[:, 1] > y)
    return bool((x < (b[k, 0] - a[k, 0]) * (y - a[k, 1]) / (b[k, 1] - a[k, 1]) + a[k, 0]).sum() % 2)


def _edge_km(x, y, r):
    s = np.array([111.32 * np.cos(np.radians(y)), 110.8])
    a, b = (r - [x, y]) * s, (np.roll(r, -1, 0) - [x, y]) * s
    d = b - a
    u = np.clip(-(a * d).sum(1) / np.maximum((d * d).sum(1), 1e-12), 0, 1)
    return float(np.hypot(*(a + d * u[:, None]).T).min())


def town_of(pts):
    """{站號: (經度, 緯度)} → {站號: 縣市鄉鎮}；離所有鄉鎮都超過 3 公里、或離鄉鎮中心太遠的離島站不列。"""
    import fetch_rainfall as FR
    P = [(n, rs, rs[0].min(0), rs[0].max(0)) for n, rs in _polys()]
    out = {}
    for s, (x, y) in pts.items():
        hit = [n for n, rs, lo, hi in P if lo[0] <= x <= hi[0] and lo[1] <= y <= hi[1] and _inside(x, y, rs[0]) and not any(_inside(x, y, h) for h in rs[1:])]
        if not hit:
            near = min(((_edge_km(x, y, rs[0]), n) for n, rs, lo, hi in P if lo[0] - .05 <= x <= hi[0] + .05 and lo[1] - .05 <= y <= hi[1] + .05), default=(99, None))
            hit = [near[1]] if near[0] <= FAR_KM else []
        if hit and not FR.is_remote_station({'lng': x, 'lat': y, 'county': hit[0][:3], 'township': hit[0][3:]}):
            out[s] = hit[0]
    return out


def _listed():
    import fetch_rainfall as FR
    try:
        with open(os.path.join(HERE, 'data.json'), encoding='utf-8') as f:
            A = json.load(f).get('all_stations') or {}
    except Exception:
        return {}
    R = {s: {'lng': v.get('lo'), 'lat': v.get('la'), 'county': (v.get('c') or '').replace('台', '臺'), 'township': v.get('t') or ''} for s, v in A.items()}
    return {s: None if FR.is_remote_station(v) else v['county'] + v['township'] for s, v in R.items() if v['county'] and v['township']}


def towns(d=None):
    p = os.path.join(d or DIR, 'stations.json')
    k = (p, os.path.getmtime(p)) if os.path.exists(p) else None
    if k and _TOWN.get('k') != k:
        with open(p, encoding='utf-8') as f:
            S, L = json.load(f), _listed()
        T = {**{s: L.get(s) for s in S}, **town_of({s: r[:2] for s, r in S.items() if s not in L})}
        _TOWN.update(k=k, v={s: t for s, t in T.items() if t})
    return _TOWN['v'] if k else {}


def town_max(day, d=None, ncdr=True):
    """當日各鄉鎮測站最大日雨量。ncdr=True：氣象署沒有的測站由 NCDR 補；CODiS 還沒抓到那天就全部用 NCDR。"""
    own, out = station_days([day], d).get(day) or {}, {}
    if own:
        T = towns(d)
        for s, v in own.items():
            if s in T:
                out[T[s]] = max(out.get(T[s], 0.0), v)
    if ncdr:
        import ncdr_obs
        for t, v in ncdr_obs.day_max(day, skip=set(own)).items():
            out[t] = max(out.get(t, 0.0), v)
    return out


if __name__ == '__main__':
    D = days()
    print(f"氣象署 CODiS 逐站日雨量：{len(D)} 天" + (f'（{D[0]} 至 {D[-1]}）' if D else ''))
