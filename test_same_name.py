#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""同名、不同地點的測站不可互相覆蓋；警戒表截斷成 5 個字的站名要對得到。

做法：用 data.json 的真實測站清單造一份氣象署時雨量（每站的雨量都不同），走完
抓取 → 逐時檔 → 警戒單元代表站 → 近 1–3 小時雨量，逐條潛勢溪流檢查拿到的是不是自己那一站。"""
import collections, contextlib, io, json, math, os, tempfile, types
from datetime import datetime, timedelta, timezone
os.environ.setdefault('CWA_API_KEY', 'dummy')
import numpy as np
import fetch_qpesums_hourly as H
import fetch_rainfall as F
import formosa_lead as FL

fails = []
def ok(c, m):
    print(('  OK  ' if c else '  !!  ') + m)
    if not c: fails.append(m)

km = lambda a, b: math.hypot((a[0] - b[0]) * 110.8, (a[1] - b[1]) * 102.0)

print('── A 拆站規則 ──')
S = H.split_same_name([('信義', 'C0AC70', 25.04, 121.56, 1), ('信義', 'C0I080', 23.69, 120.86, 2),
                       ('九份二山', 'A', 23.960, 120.840, 3), ('九份二山', 'B', 23.970, 120.846, 4), ('陽明山', 'C', 25.16, 121.54, 5),
                       ('無座標', '', None, None, 6)])
ok(S['C0AC70'] == 1 and S['C0I080'] == 2 and '信義' not in S, '兩個「信義」各有一份，沒有分不出是誰的「信義」')
ok(S['信義|23.690,120.860'] == 2, '也能依位置找到')
ok(S['九份二山'] == 4 and S['陽明山'] == 5 and S['無座標'] == 6, '同一地點的兩站、唯一站名、沒有座標的站照舊用站名')

print('── B 近 1–3 小時雨量取哪一站 ──')
hs = [f'2026-12-25T{h:02d}' for h in (12, 13, 14)]
ser = {'hours': hs, 'cwa': {h: S for h in hs}}
M = {'available': True, 'hours': 3, 'reason': ''}
g = lambda names, at=None: F.hourly_metrics(ser, M, names, at)
ok(g(['C0I080', '信義', '信義'])['r3h'] == 6 and g(['C0I080', '信義', '信義'])['station'] == '信義', '有站號：取南投信義，畫面仍顯示站名')
ok(g(['信義'], (23.7, 120.9))['r1h'] == 2 and g(['信義'], (25.0, 121.5))['r1h'] == 1, '沒有站號：取離該鄉鎮最近的')
ok(g(['信義'])['r1h'] is None and g(['信義'], (22.6, 121.0))['r1h'] is None, '分不出來或都太遠：標示對不到，不拿別縣市的雨量')
now = datetime(2026, 12, 26, 9, tzinfo=timezone(timedelta(hours=8)))
ok(F._obs_max_hourly_yday(ser, ['信義', 'C0I080'], now) == 2 and F._obs_max_hourly_yday(ser, ['信義'], now) is None, '昨日最大時雨量也用站號分')

print('── C 真實清單：全部潛勢溪流 ──')
D = json.load(open('data.json', encoding='utf-8'))
A = D['all_stations']
VAL = {s: round(1 + i * .5, 1) for i, s in enumerate(A)}
doc = {'records': {'Station': [{'StationName': v['n'], 'StationId': s, 'GeoInfo': {'Coordinates': [
    {'CoordinateName': 'TWD67', 'StationLatitude': 0, 'StationLongitude': 0},
    {'CoordinateName': 'WGS84', 'StationLatitude': str(v['la']), 'StationLongitude': str(v['lo'])}]},
    'RainfallElement': {'Past1hr': {'Precipitation': VAL[s]}}} for s, v in A.items()]}}
H.requests = types.SimpleNamespace(get=lambda *a, **k: types.SimpleNamespace(status_code=200, content=json.dumps(doc).encode()))
with contextlib.redirect_stdout(io.StringIO()):
    row = {n: v['r1'] for n, v in H.fetch_cwa_hourly().items()}
ok(set(VAL.values()) - set(row.values()) <= {VAL[s] for s, v in A.items() if sum(w['n'] == v['n'] for w in A.values()) > 1},
   '每個站的雨量都在（只有同一地點的重複站合併）')
stations = {s: {'name': v['n'], 'county': v['c'], 'township': v['t'], 'lat': v['la'], 'lng': v['lo'], 'lon': v['lo'], 'alt': v['e'],
                **{k: 0.0 for k in ('rain_now', 'rain_1h', 'rain_3h', 'rain_6h', 'rain_12h', 'rain_24h', 'rain_2d', 'rain_3d')}} for s, v in A.items()}
warn = collections.defaultdict(list)
for x in D['debris_alerts'].values():
    if x.get('station'):
        warn[x['county'] + x['town']].append({'village': x.get('village') or '', 'station': x['station'], 'alert': x.get('alert') or 400})
here = os.getcwd()
with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
    os.chdir(tmp)                      # agg_obs 會寫稽核檔，不要留在儲存庫裡
    F.agg_obs(stations, {}, {}, now, slope_warn=dict(warn), swcb_etr2={})
    os.chdir(here)
at = {t['county'] + t['township']: (t['lat'], t['lng']) for t in D['townships']}
ser = {'hours': hs, 'cwa': {h: row for h in hs}}
far, lost, same = [], collections.Counter(), 0
name_n = collections.Counter(v['n'] for v in A.values())
for x in D['debris_alerts'].values():
    T, stn = x['county'] + x['town'], x.get('station')
    if not stn: continue
    sid = F.SWCB_UNIT_SID.get((T, stn))
    m = F.hourly_metrics(ser, M, [sid, (stations.get(sid) or {}).get('name'), stn, F._stn_key2(stn)], at.get(T))
    if m['r1h'] is None:
        lost[stn] += 1; continue
    got = [s for s, v in VAL.items() if v == m['r1h']][0]
    same += name_n[A[got]['n']] > 1
    if km((A[got]['la'], A[got]['lo']), at[T]) > 40: far.append((T, stn, A[got]['c'] + A[got]['t']))
print(f'     {len(D["debris_alerts"])} 條，代表站有同名站的 {same} 條，對不到 {dict(lost)}')
ok(not far and same > 80, f'沒有任何一條取到 40 公里以外的同名站 {far[:3]}')
ok(sum(lost.values()) <= 5, '截斷成 5 個字的站名（茶改東部分、東改賓朗果、苗改生物防…）都對得到')

print('── D 鄉鎮逐時實測 ──')
tw = [{'county': a, 'township': b, 'stations': [{'name': n, 'sid': s, 'lat': A[s]['la'], 'lng': A[s]['lo']}]}
      for a, b, n, s in (('臺北市', '信義區', '信義', 'C0AC70'), ('南投縣', '信義鄉', '信義', 'C0I080'), ('臺東縣', '卑南鄉', '茶改東部分', '82S580'))]
_, mx = FL.town_hours(tw, ser, hs)
ok(np.allclose(mx[:, 0], [VAL['C0AC70'], VAL['C0I080'], VAL['82S580']]), '兩個信義、截斷的站名，各鄉鎮都拿到自己的站')
print('\n' + ('全過' if not fails else f'FAIL {len(fails)}：{fails}'))
raise SystemExit(bool(fails))
