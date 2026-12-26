#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""CODiS 官方逐站日雨量：數值判讀、抓取禮貌、斷點續抓、存檔前核對、鄉鎮歸屬（用假的官網，不連網）。"""
import json, os, tempfile
os.environ.setdefault('CWA_API_KEY', 'dummy')
from datetime import datetime
import numpy as np
import codis_obs as C
import obs_official as O
import ncdr_obs as N

fails = []
def ok(c, m):
    print(('  OK  ' if c else '  !!  ') + m)
    if not c: fails.append(m)

tmp = tempfile.mkdtemp()
C.DIR = O.DIR = os.path.join(tmp, 'codis'); C.HERE = tmp; N.DIR = os.path.join(tmp, 'ncdr')
SID = [f'C0T{i:03d}' for i in range(700)] + ['C1V580', '466900', 'G2F820']
OLD = {'C0T001': '2025-01-01'}                       # 已撤站
val = lambda s, d: C.KNOWN.get((s, d), (int(d[8:]) + len(s)) / 2)

class R:
    def __init__(s, x, code=200): s.x, s.status_code = x, code
    def json(s): return s.x
class Web:
    def __init__(s, **k): s.calls, s.k, s.wrong, s.n = [], k, None, {}
    def get(s, url, timeout):
        g = lambda a, L: {'stationAttribute': a, 'item': [{'stationID': x, 'stationName': x, 'longitude': '120.69', 'latitude': '23.10', 'countryName': '高雄市', 'stationStartDate': '2020-01-01', 'stationEndDate': OLD.get(x, '')} for x in L]}
        return R({'data': [g('cwb', ['466900']), g('auto', [x for x in SID if x[0] == 'C']), g('agr', ['G2F820'])]})
    def post(s, url, data, timeout):
        s.calls.append(data)
        if s.k.get('code'): return R({}, s.k['code'])
        if s.k.get('down'): raise ConnectionError('timed out')
        if data['stn_ID'] in s.k.get('odd', ()) or s.k.get('allodd'): return R({'code': 500, 'message': 'x'})
        d = C.span(data['start'][:10], data['end'][:10])
        v = lambda x: s.wrong if s.wrong is not None and data['stn_ID'] == 'C1V580' else val(data['stn_ID'], x)
        return R({'code': 200, 'data': [{'dts': [{'DataDate': x + 'T00:00:00', 'Precipitation': {'Accumulation': v(x)}} for x in d]}]})

clk = [0.0]
def go(w, t=datetime(2026, 12, 26, 23, 23, tzinfo=C.TPE), *a):
    C.main(a, w, lambda s: clk.__setitem__(0, clk[0] + s), t, lambda: clk[0]); return json.load(open(os.path.join(C.DIR, 'state.json')))
def reset():
    import shutil; shutil.rmtree(C.DIR, ignore_errors=True)

print('── A 數值判讀 ──')
ok([C.rain(x) for x in (12.5, 0, -9.8, -99.8, -9999.5, None, '', 'X', 3000)] == [12.5, 0, 0.0, None, None, None, None, None, None], '雨跡＝0；-99.8、-9999、空白＝缺測，不當成 0')
ok([C.stn_type(*x) for x in (('466900', 'cwb'), ('C0A520', 'auto'), ('C1V580', 'auto'), ('G2F820', 'agr'), ('12J990', 'auto'))] == ['cwb', 'auto_C0', 'auto_C1', 'agr', 'autotypeA'], '測站類別')
x = C.parse({'code': 200, 'data': [{'dts': [{'DataDate': '2026-07-11T00:00:00', 'Precipitation': {'Accumulation': 141.0}}, {'DataDate': '2026-08-01T00:00:00', 'Precipitation': {'Accumulation': 9}}]}]}, ['2026-07-10', '2026-07-11'])
ok(x.tolist() == [65535, 1410], '依日期對位；沒回的日子是缺測；期間外的不收')

print('── B 排程與禮貌 ──')
w = Web(); reset(); s = go(w)
ok(w.calls[0]['type'] == 'report_month' and w.calls[0]['start'] == '2026-01-01T00:00:00' and w.calls[0]['end'] == '2026-12-23T00:00:00', '先抓今年（到 3 天前），一站一次')
ok(len(w.calls) * C.GAP <= C.RUN_SEC + 60 and not os.path.exists(C.path('recent')), f'每輪 {C.RUN_SEC // 60} 分鐘內問 {len(w.calls)} 站；沒抓完整段不輸出')
n = len(w.calls); clk[0] = 0; go(w); ok(w.calls[n]['stn_ID'] not in {c['stn_ID'] for c in w.calls[:n]}, '下一輪從沒問過的站接著問')
while not os.path.exists(C.path('recent')): go(w)
ids = [c['stn_ID'] for c in w.calls if c['start'][:4] == '2026']
ok(len(ids) == len(set(ids)) == len(SID) - 1 and 'C0T001' not in ids, '每站只問一次；已撤站的不問')
Q = lambda *a: C.queue(datetime(*a, 23, tzinfo=C.TPE))
ok(w.calls[-1]['start'][:10] == '2025-01-01' and w.calls[-1]['end'][:10] == '2025-12-31' and [q[0] for q in Q(2026, 12, 26)] == ['2025', '2024', *map(str, range(2019, 1999, -1)), '2023', '2022', '2021', '2020'], '接著去年、前年，再補 2019–2000（配再預報），最後 2023–2020')
ok(Q(2027, 1, 2)[0][0] == '2025' and [q[0] for q in Q(2027, 1, 3)][:3] == ['2026', '2025', '2024'], '今年過完才存成整年檔')
ok(Q(2027, 2, 1)[0] == ('recent', '2027-01-01', '2027-01-29'), '跨年後改抓新的一年')
n = len(w.calls); go(w, datetime(2026, 12, 28, 14, 23, tzinfo=C.TPE)); ok(len(w.calls) == n, '平日白天不執行'); ok(C.why({}, datetime(2026, 12, 26, 14, 23, tzinfo=C.TPE), tmp) == '', '週六、週日整天可抓（每次仍間隔 3 秒）')
json.dump({'heavy_rain_counties': {'宜蘭縣': 1}}, open(os.path.join(tmp, 'data.json'), 'w')); go(w); ok(len(w.calls) == n, '氣象署特報期間不執行')
json.dump({'typhoon_warn': [{'expires': '2026-12-27T06:00:00+08:00', 'headline': '海上颱風警報'}]}, open(os.path.join(tmp, 'data.json'), 'w')); go(w); ok(len(w.calls) == n, '颱風警報期間不執行')
json.dump({'typhoon_warn': [{'expires': '2026-12-20T06:00:00+08:00', 'headline': '海上颱風警報'}]}, open(os.path.join(tmp, 'data.json'), 'w')); go(w); ok(len(w.calls) > n, '警報已過期就恢復')
for code in (403, 429):
    reset(); w = Web(code=code); s = go(w); n = len(w.calls); go(w); ok(n == 1 and len(w.calls) == 1 and str(code) in s['blocked'], f'HTTP {code} → 一次就停，之後不再自動執行')
reset(); w = Web(down=1); [go(w) for _ in range(5)]; s = json.load(open(os.path.join(C.DIR, 'state.json')))
ok(len(w.calls) == 9 and s['until'] == '2026-12-29', '連不上：每輪試 3 次；連續 3 輪後停 3 天')

print('── C 異常 ──')
reset(); w = Web(odd=('C0T005', 'C0T300'))
while not os.path.exists(C.path('recent')): go(w)
with np.load(C.path('recent')) as z: ok('C0T005' not in z['sid'].tolist() and len(z['sid']) == len(SID) - 3, '個別站沒有資料：記為缺測、繼續下一站')
reset(); w = Web(allodd=1); go(w); ok(len(w.calls) == 10, '連續 10 站都沒有資料就結束，不空轉')
reset(); w = Web(); w.wrong = 999.0
while not os.path.exists(C.path('recent')) and not C._read(os.path.join(C.DIR, 'state.json'), {}).get('bad'): go(w)
s = json.load(open(os.path.join(C.DIR, 'state.json'))); n = len(w.calls); go(w)
ok('C1V580 2026-03-03' in s['bad'] and not os.path.exists(C.path('recent')) and len(w.calls) == n, f"和官網人工查過的值不同 → 不存檔、停下來等人看（{s['bad']}）")

print('── D 鄉鎮歸屬與鄉鎮最大值 ──')
O._TOWN.clear(); T = O.town_of({'a': (120.7885, 23.0850), 'b': (121.8574, 24.5967), 'sea': (119.0, 22.0), 'dongsha': (116.73, 20.70)})
ok(T == {'a': '高雄市桃源區', 'b': '宜蘭縣蘇澳鎮'}, f'以座標判定鄉鎮：{T}；外海與東沙不算')
reset(); os.makedirs(C.DIR)
np.savez(C.path('2025'), sid=np.array(['C1V580', 'X1']), day=np.array(['2026-07-11', '2026-07-12']), mm=np.array([[1410, 300], [65535, 5]], '<u2'))
json.dump({'C1V580': [120.7885, 23.0850, '溪南'], 'X1': [120.78, 23.09, 'x']}, open(os.path.join(C.DIR, 'stations.json'), 'w'))
O._TOWN.clear(); real = N.day_max; seen = []
N.day_max = lambda day, d=None, skip=(): seen.append(set(skip)) or {'高雄市桃源區': 155.0, '屏東縣霧臺鄉': 80.0}
ok(O.town_max('2026-07-11', ncdr=False) == {'高雄市桃源區': 141.0}, '鄉鎮值＝鄉鎮內測站最大')
ok(O.town_max('2026-07-11') == {'高雄市桃源區': 155.0, '屏東縣霧臺鄉': 80.0} and seen[-1] == {'C1V580', 'X1'}, 'NCDR 只補氣象署沒有的測站（水保署、公路等）')
ok(O.town_max('2025-07-11')['屏東縣霧臺鄉'] == 80.0 and seen[-1] == set(), 'CODiS 還沒抓到的日子，先用 NCDR')
N.day_max = real
np.savez(C.path('recent'), sid=np.array(['C1V580']), day=np.array(['2026-07-11']), mm=np.array([[1]], '<u2')); ok(O.station_days(['2026-07-11'])['2026-07-11']['C1V580'] == 141.0, '整年檔和今年檔重疊時，以較晚抓的整年檔為準')
os.remove(C.path('recent'))
np.savez(C.path('part'), sid=np.array(['Z']), day=np.array(['2020-01-01']), mm=np.zeros((1, 1), '<u2')); ok(O.days() == ['2026-07-11', '2026-07-12'], '進行中的檔案不會被當成資料')
root = os.path.dirname(os.path.abspath(C.__file__))
ok(not [f for f in os.listdir(root) if f.endswith('.py') and not f.startswith('test_') and "np.load(FILE" in open(os.path.join(root, f), encoding='utf-8').read()], '沒有程式再讀他人整理的觀測檔')
print('\n' + ('全過' if not fails else f'FAIL {len(fails)}：{fails}'))
raise SystemExit(bool(fails))
