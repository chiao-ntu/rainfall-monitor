#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""逐站日雨量：和氣象署官方日雨量（00–24 時）同一個定義；缺測不當成 0。

A 日界線（2026-12-25 根因：近 24 小時會把午夜後的雨算進昨天）
B 缺測（2026-12-25 根因：-99、X 原本寫成 0 mm）
C 跨日與排程延遲
D 鄉鎮層級：缺測、實測 0、沒有測站，三者分得出來
E 以官方值更正（CODiS，codis_obs.py）"""
import json, os, tempfile
os.environ.setdefault('CWA_API_KEY', 'dummy')
from datetime import datetime, timedelta
import numpy as np
import fetch_rainfall as F
import fetch_qpesums_hourly as Q
import obs_official as O

fails = []
def ok(c, m):
    print(('  OK  ' if c else '  !!  ') + m)
    if not c: fails.append(m)

tmp = tempfile.mkdtemp()
F.HISTORY_FILE = os.path.join(tmp, 'obs_history.json')
F._official_days, real_off = (lambda *a, **k: 0), F._official_days
S = 'C0F9O0'
def st(now, r24, r2, r3, t=None):
    return {S: {'county': '臺中市', 'township': '潭子區', 'rain_now': now, 'rain_24h': r24, 'rain_2d': r2, 'rain_3d': r3, 'obs_time': t}}
def fresh(): 
    if os.path.exists(F.HISTORY_FILE): os.remove(F.HISTORY_FILE)
H = lambda: json.load(open(F.HISTORY_FILE))[S]

print('── A 日界線 ──')
#  潭子 2026-12-20 01:23 的實際數值：今日 2.0、前 1 日 0 時至今 20.5；官方 12/19＝18.5
fresh(); F.update_history(st(2.0, 20.0, 20.5, 20.5), datetime(2026, 12, 20, 1, 23))
ok(H()['2026-12-19'] == 18.5 and H()['2026-12-20'] == 2.0, f"昨天＝前 1 日 0 時至今 − 今日 → {H()['2026-12-19']}（官方 18.5；近 24 小時是 20.0）")
ok(H()['2026-12-18'] == 0.0, '前天＝前 2 日至今 − 前 1 日至今')
F.update_history(st(5.0, 9.0, 23.5, 23.5), datetime(2026, 12, 20, 15, 23))
ok(H()['2026-12-19'] == 18.5, '下午再跑一次，昨天的值不變')
fresh(); F.update_history(st(19.0, 19.0, 19.0, 19.0), datetime(2026, 10, 1, 19, 5)); F.update_history(st(5.0, 40.0, 105.0, 105.0), datetime(2026, 10, 2, 8, 5))
ok(H()['2026-10-01'] == 100.0, '昨天最後一輪只跑到 19 時：隔天任何時候執行都能補成整日')

print('── B 缺測 ──')
ok([F.cwa_rain(x) for x in ('12.5', '0.0', 'T', '-98', '-98.00', '-99', '-99.0', 'X', None, '', '-998')] == [12.5, 0.0, 0.0, 0.0, 0.0, None, None, None, None, None, 0.0],
   'T、-98（連續 6 小時無降水）＝0；-99、X、空白＝沒有資料')
doc = lambda v: {'records': {'Station': [{'StationName': '潭子', 'StationId': S, 'ObsTime': {'DateTime': '2026-12-20T14:10:00+08:00'},
       'GeoInfo': {'CountyName': '臺中市', 'TownName': '潭子區', 'Coordinates': [{'CoordinateName': 'WGS84', 'StationLatitude': '24.2', 'StationLongitude': '120.7'}]},
       'RainfallElement': {k: {'Precipitation': v} for k in ('Now', 'Past1hr', 'Past3hr', 'Past6Hr', 'Past12hr', 'Past24hr', 'Past2days', 'Past3days')}}]}}
class R:
    def __init__(s, x): s.x = x
    def raise_for_status(s): pass
    def json(s): return s.x
F.CWA_API_KEY = 'dummy'
def obs(v): F.cwa_get = lambda *a, **k: R(doc(v)); return F.fetch_obs()[S]
ok(obs('-99')['rain_now'] is None and obs('X')['rain_24h'] is None and obs('-98')['rain_now'] == 0.0 and obs('7.5')['rain_3d'] == 7.5, '抓進來就分清楚')
ok(obs('7.5')['obs_time'] == datetime(2026, 12, 20, 14, 10), '帶觀測時刻')
fresh(); F.update_history(st(8.0, 8.0, 8.0, 8.0), datetime(2026, 12, 20, 10, 0)); F.update_history(st(None, None, None, None), datetime(2026, 12, 20, 14, 0))
ok(H()['2026-12-20'] == 8.0, '下午開始故障：保留上午量到的 8 mm，不被改成 0')
fresh(); F.update_history(st(None, None, None, None), datetime(2026, 12, 20, 14, 0))
a = F.get_daily_rain_array(S, {S: H()}, datetime(2026, 12, 20, 15), days=3)
ok(a == [None, None, None], '整天故障：回報沒有資料')
ok(F.calc_etr2(S, {S: {'2026-12-20': 50.0}}, datetime(2026, 12, 20, 15)) is None, '7 天內有缺日就不自算 ETR2（不低估）')

print('── C 跨日與排程延遲 ──')
fresh(); F.update_history(st(30.0, 30.0, 30.0, 30.0, datetime(2026, 12, 19, 23, 50)), datetime(2026, 12, 20, 0, 5))
ok(H().get('2026-12-19') == 30.0 and '2026-12-20' not in H(), '00:05 執行但測站最後一筆是 23:50 → 記在 19 日，不會寫成 20 日的雨')
fresh(); F.update_history(st(30.0, 30.0, 30.0, 30.0, datetime(2026, 12, 20, 0, 0)), datetime(2026, 12, 20, 0, 5))
ok(not H(), '剛好 00:00 的觀測分不出屬於哪一天 → 等下一輪')
fresh(); F.update_history(st(30.0, 30.0, 30.0, 30.0, datetime(2026, 12, 10, 8, 0)), datetime(2026, 12, 20, 9, 0))
ok(not H(), '停擺多日的測站，不會把舊的雨量記到今天')
fresh(); F.update_history(st(0.0, 100.0, None, None), datetime(2026, 12, 20, 0, 25))
ok(H()['2026-12-19'] == 100.0 and H()['FINAL'] == '2026-12-19', '沒有「前 1 日 0 時至今」時，才用近 24 小時代替')

print('── D 鄉鎮層級 ──')
ok(F._max_known(None, None) is None and F._max_known(None, 0.0) == 0.0 and F._max_known(3.0, None) == 3.0, '取最大值時，缺測不當成 0')
tw = lambda k, la, dr, **x: dict(county='臺中市', township=k, lat=la, lng=120.7, daily_rain=dr, **x)
A = [tw('甲', 24.20, [0.0] * 15), tw('乙', 24.24, [30.0] * 15), tw('丙', 24.22, [None] * 15)]
est, n = F._neighbor_daily_rain(24.22, 120.7, A)
ok(n == 2 and 10 < est[0] < 20, f'沒有測站的鄉鎮由鄰居內插，沒下雨的鄰居也算（{est[0]} mm，不是 30）')
A[1]['daily_rain'] = [None, 30.0] + [0.0] * 13
ok(F._neighbor_daily_rain(24.22, 120.7, A)[0][:2] == [0.0, 15.0], '鄰居某天缺測，那天就不用它')
ok(F._daily_rain_or_qpesums({'daily_rain': [0.0] * 15}, '臺中市', '甲', {}) == [0.0] * 15 and F._daily_rain_or_qpesums({}, '臺中市', '丙', {}) == [None] * 15, '實測 0 是 0；沒有測站是沒有資料')
ok(F.calc_bias_24h([1.0, None], 20.0) is None, '昨天缺測不算偏差比')
el = {'Past1hr': {'Precipitation': '-98'}, 'Past3hr': {'Precipitation': '-99'}}
Q.requests = type('q', (), {'get': staticmethod(lambda *a, **k: type('r', (), {'status_code': 200, 'content': json.dumps({'records': {'Station': [{'StationName': '潭子', 'StationId': S, 'RainfallElement': el}]}}).encode()})())})
v = Q.fetch_cwa_hourly()['潭子']
ok(v['r1'] == 0.0 and v['r3'] is None, '逐時排程的定義相同')

print('── E 以官方值更正 ──')
O.DIR = os.path.join(tmp, 'codis'); os.makedirs(O.DIR)
np.savez(os.path.join(O.DIR, 'recent.npz'), sid=np.array(['C0C710', S]), day=np.array(['2026-12-19', '2026-12-20']), mm=np.array([[65535, 185], [915, 65535]], '<u2'))
x = O.station_days(['2026-12-19', '2026-12-20', '2026-12-21'])
ok(x == {'2026-12-19': {S: 18.5}, '2026-12-20': {'C0C710': 91.5}}, '官方缺測的站不列；還沒抓到的日子不列')
h = {'C0C710': {'2026-12-20': 0.0, '2026-12-19': 3.0}, '沒有這站': {'2026-12-20': 5.0}}
n = real_off(h, datetime(2026, 12, 25, 12))
ok(h['C0C710'] == {'2026-12-20': 91.5, '2026-12-19': 3.0} and h['沒有這站']['2026-12-20'] == 5.0 and n == 1, '大溪永福 12/20：缺測被記成 0 → 更正為官方 91.5；官方沒有值的不動')
O.DIR = os.path.join(tmp, '沒有這個資料夾')
ok(real_off({'C0C710': {'2026-12-20': 0.0}}, datetime(2026, 12, 25, 12)) == 0, 'CODiS 還沒抓到：什麼都不改')
print('\n' + ('全過' if not fails else f'FAIL {len(fails)}：{fails}'))
raise SystemExit(bool(fails))
