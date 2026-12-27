#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""道路預警：門檻解析、達成度、接上預報後的時間、鄉鎮道路災害潛勢、物資據點分類與對外中斷時還走得到的據點。"""
import json
import os
import re
import sys
import tempfile
from datetime import datetime, timedelta

import base_data as B
import infra_data as I
import road_now as R
import roads_net as N
import supply_data as S

n = f = 0


def ok(c, m):
    global n, f
    n += 1
    if not c:
        f += 1
        print('✗', m)


# 1. 門檻：公路局的各種寫法都要解析得到，而且重寫後意思不變
mon = json.load(open('road_risk.json', encoding='utf-8'))['mon']
bad = [v for m in mon for v in (m['rule'] or {}).values() if not R.parse(v) or R.parse(R.text(R.parse(v))) != R.parse(v)]
ok(not bad, f'門檻解析後重寫不一致：{bad[:3]}')
A = R.parse('1小時雨量(mm)大於等於40且3小時雨量(mm)大於等於100或24小時雨量(mm)大於等於280')
ok(A == [[[60, 0, 40.0], [180, 0, 100.0]], [[1440, 0, 280.0]]], f'且、或的先後 {A}')
ok(R.reach(A, {60: 40, 180: 50, 1440: 60}) == 50 and R.reach(A, {60: 0, 180: 0, 1440: 280}) == 100, '同時成立的取最低，任一成立的取最高')
C = R.parse('3 小時 150 且 1 小時 不超過 50 毫米')
ok(R.reach(C, {60: 60, 180: 160}) < 100 <= R.reach(C, {60: 45, 180: 160}), '「不超過」的條件不成立就不算達到')
D = R.parse('10 分鐘 10 且 1 小時 40 毫米')
ok(R.reach(D, {60: 40}) == 100 and R.reach(D, {10: 5, 60: 40}) == 50, '10 分鐘雨量沒有預報時，用其餘條件判斷；有實測時要一起看')
ok(R.reach(A, {}) is None and R.reach(R.parse('1 小時 40 且 24 小時 200 毫米'), {60: 40}) is None, '沒有資料不可以當成沒有雨')

# 2. 接上預報：過去 24 小時的雨要留在累積裡，時間由最後一個實測整點起算
now = datetime(2026, 9, 1, 6, 30)
hrs = [(now - timedelta(hours=i)).strftime('%Y-%m-%dT%H') for i in range(23, -1, -1)]
st = {'C0X001': {'n': '甲', 'c': '宜蘭縣', 't': '大同鄉'}}
H = {'hours': hrs, 'cwa': {h: {'甲': 5.0} for h in hrs}}
q1 = [0.0] * 7 + [10.0] * 20 + [0.0] * 69
data = {'base_time': '2026-09-01T06:00', 'generated_at': '2026-09-01T06:10', 'all_stations': st,
        'townships': [{'county': '宜蘭縣', 'township': '大同鄉', 'qpf_1h': q1, 'qpf_1h_lo': [x / 2 for x in q1], 'qpf_1h_hi': [x * 2 for x in q1], 'qpf_blend': [0, 60, 60, 80] + [0] * 24, 'qpf_hi': [0, 120, 120, 160] + [0] * 24}]}
m = [{'n': '臺7線1K~2K', 'lv': '一級監控路段', 'tw': '宜蘭縣大同鄉', 'stn': '甲（C0X001）', 'rule': {'預警': '24 小時 150 毫米', '警戒': '24 小時 200 毫米', '行動': '24 小時 350 毫米'}}]
g = R.segments(m, data, H, {}, now)['臺7線1K~2K|一級監控路段']
ok(g['r'][3] == 120 and g['p'] == [80, 60, 34] and g['lv'] == 0, f'目前：實測 24 小時 120 毫米 {g}')
ok(g['f'][0][3] == 8 and g['f'][0][4] == 4, f'第 1 小時沒雨降到 115；之後中間值每小時淨增 5，第 8 小時到 150；強降雨淨增 15，第 4 小時到 {g["f"][0]}')
ok(g['f'][2][3] is None and g['f'][2][4] is not None and g['f'][2][0] <= g['f'][2][1] <= g['f'][2][2], f'中間值到不了、強降雨到得了，要分開 {g["f"][2]}')
g = R.segments(m, data, H, {'C0X001': {'r1': 60.0, 'r3': 90.0, 'r6': 100.0, 'r24': 360.0, 'r10': 20.0}}, now)['臺7線1K~2K|一級監控路段']
ok(g['lv'] == 3 and g['p'][2] >= 100, '官方累積雨量達到行動門檻')
ok(R.segments(m, data, {'hours': [], 'cwa': {}}, {}, now) == {}, '沒有實測就不判斷')

# 3. 鄉鎮道路災害潛勢：雨量愈大比例不遞減、低不大於高
cv = json.load(open('road_curve.json', encoding='utf-8'))
for c in ('slope', 'flood'):
    for h in ('hill', 'flat'):
        V = cv[c][h]['rng']
        ok(len(V) == len(cv['bins']) and all(a <= b for a, b in V) and all(x[0] <= y[0] and x[1] <= y[1] for x, y in zip(V, V[1:])), f'{c} {h} 單調 {V}')
ok(cv['flood']['flat']['rng'][-1][0] > 50 and cv['slope']['hill']['rng'][0][1] < 10, '大雨與小雨要分得開')
t = R.towns(data, cv, {'宜蘭縣大同鄉': '山區'})['宜蘭縣大同鄉']
ok(len(t) == 7 and t[2] == 0 and t[0] == [cv['slope']['hill']['rng'][4][0], cv['slope']['hill']['rng'][5][1], cv['flood']['hill']['rng'][4][0], cv['flood']['hill']['rng'][5][1]], f'今天 200～400 毫米 {t[0]}')

# 4. 物資與維生服務分類
K = lambda n, **t: S.kind(t, I.norm(n))
for want, v in (('cvs', K('7-ELEVEN', shop='convenience')), ('super', K('全聯福利中心', shop='supermarket')), ('hw', K('大同五金行', shop='hardware')), ('market', K('南澳市場', amenity='marketplace')), ('', K('士林夜市', amenity='marketplace')),
                ('psvc', K('台灣電力公司南澳服務所', office='energy_supplier')), ('wsvc', K('台灣自來水公司蘇澳營運所', office='water_utility')), ('gsvc', K('某某瓦斯行', shop='gas')), ('', K('某某瓦斯爐具', shop='appliance')),
                ('tsvc', K('中華電信蘇澳服務中心', shop='mobile_phone')), ('', K('某某手機維修', shop='mobile_phone'))):
    ok(v == want, f'分類應為 {want}，得到 {v}')
T = I.Towns()
P = S.points({'cvs': [('7-ELEVEN', 121.7650, 24.6770, {'brand': '7-Eleven'}), ('統一超商', 121.7652, 24.6771, {}), ('全家便利商店', 121.7651, 24.6770, {})]}, T)
ok(len(P['cvs']) == 2 and {r[4] for r in P['cvs']} == {'統一超商', '全家'}, f'同一家畫兩次只留一筆 {P["cvs"]}')
raw = {'ResourceLocation': [{'LocationName': a, 'cityName': '宜蘭縣', 'townName': '羅東鎮', 'address': '', 'lat': '24.677', 'lon': '121.766', 'ResourceDetail': [{'resName': '大型移動式發電機(1000瓦以上)', 'Qty': 2, 'LastUpdateTime': y}]}
                            for a, y in (('羅東鎮公所', '2025-01-01'), ('王小明', '2025-01-01'), ('民政課', '2025-01-01'), ('舊資料隊', '2015-01-01'))]}
get = lambda u: json.dumps({'result': {'distribution': [{'resourceDownloadUrl': 'x', 'resourceFormat': 'JSON'}]}} if 'rest/dataset' in u else raw).encode()
r = S.relief(get, T)
ok(sorted(x[0] for x in r) == ['宜蘭縣羅東鎮民政課', '羅東鎮公所'], f'個人、過期的不列；看不出地點的補上地名 {[x[0] for x in r]}')

try:
    import osmium
    from osmium.osm import mutable as mt
    pbf = os.path.join(tempfile.mkdtemp(), 't.osm.pbf')
    w = osmium.SimpleWriter(pbf)
    P = [(121.7650, 24.6770, {'shop': 'convenience', 'brand': '7-Eleven', 'name': '7-ELEVEN'}), (121.7680, 24.6780, {'shop': 'hardware', 'name': '羅東五金行'}), (121.7690, 24.6790, {'office': 'energy_supplier', 'name': '台灣電力公司羅東服務所'}),
         (121.7600, 24.6700, {}), (121.7604, 24.6700, {}), (121.7604, 24.6704, {}), (121.7600, 24.6704, {}), (121.7700, 24.6700, {'amenity': 'restaurant', 'name': '不相干'})]
    for i, (x, y, t) in enumerate(P, 1):
        w.add_node(mt.Node(id=i, location=(x, y), tags=t, version=1))
    w.add_way(mt.Way(id=1, nodes=[4, 5, 6, 7, 4], tags={'building': 'yes', 'shop': 'supermarket', 'name': '全聯福利中心'}, version=1))
    w.add_way(mt.Way(id=2, nodes=[1, 2, 3], tags={'highway': 'tertiary', 'name': '路'}, version=1))
    w.close()
    ways, pt = I.osm_parse(pbf)
    P = S.points(pt, T)
    ok(len(ways) == 1 and {k: len(v) for k, v in P.items() if v} == {'cvs': 1, 'super': 1, 'hw': 1, 'psvc': 1} and P['cvs'][0][4] == '統一超商' and abs(P['super'][0][1] - 121.7602) < 1e-4, f'圖資檔讀出的據點 { {k: v for k, v in P.items() if v} }')
except ImportError:
    print('（沒有 osmium，略過圖資檔測試）')

# 5. 對外中斷時還走得到的據點
box = [[121.708, 24.598], [121.712, 24.598], [121.712, 24.602], [121.708, 24.602], [121.708, 24.598]]


class Z:
    z = [('測試DF001', (121.708, 24.598, 121.712, 24.602), [box])]


here = B.HERE
B.HERE = tempfile.mkdtemp()
try:
    for x in ('town_polys.json', 'debris_geo.json', 'landslide_geo.json'):
        os.symlink(os.path.join(here, x), os.path.join(B.HERE, x))
    tag = {'c': 'tertiary', 'name': '路', 'ref': '', 't': 0, 'b': 0}
    F = {'hosp': [{'n': '醫院', 'c': [121.72, 24.6], 'tw': '宜蘭縣'}], 'iso': [{'n': '聚落', 'c': [121.70, 24.6], 'tw': '宜蘭縣大同鄉'}], 'tribe': []}
    N.build(F, Z(), [([(121.70, 24.6), (121.705, 24.6), (121.715, 24.6), (121.72, 24.6)], tag)], None, {'cvs': [['內', 121.7050, 24.6], ['外', 121.7199, 24.6]], 'fuel': [['外', 121.7195, 24.6]], 'res': []})
    x = F['iso'][0]
    ok(x['out'] == 1 and x['self'] == {'cvs': 1, 'fuel': 0}, f'斷路後只算得到同一側的 {x}')
finally:
    B.HERE = here
# 6. 省道容易落石坍方的路段：雨愈大級別愈高、同樣的雨歷史多的路段較高、沒有雨時在平常程度
RS = B.rd('road_seg.json')
seg = {'cls': RS['cls'], 'w': RS['w'], 'seg': [{'tw': '甲縣乙鄉', 'h': 1.2}, {'tw': '甲縣乙鄉', 'h': -2.0}, {'tw': '沒有這個鄉', 'h': 1}]}


def tn(mm, hi=None):
    d = [0.0] * 28
    d[4:8] = [mm / 4] * 4
    e = [0.0] * 28
    e[4:8] = [(hi or mm) / 4] * 4
    return {'townships': [{'county': '甲縣', 'township': '乙鄉', 'qpf_blend': d, 'qpf_hi': e, 'daily_rain': [0.0] * 15}]}


L = [R.slopes(tn(x), seg) for x in (0, 80, 200, 400, 800)]
ok(L[0] == {} and [x.get(0, [0, 0])[1] for x in L] == sorted(x.get(0, [0, 0])[1] for x in L) and L[-1][0][1] == 3, f'雨量愈大級別愈高 {[x.get(0) for x in L]}')
ok(all(x.get(0, [0, 0])[1] >= x.get(1, [0, 0])[1] for x in L) and L[3][0][1] > L[3].get(1, [0, 0])[1] and all(2 not in x for x in L), '歷史較多的路段級別較高、找不到鄉鎮的不列')
x = R.slopes(tn(100, 400), seg)[0]
ok(x[0] < x[1] and x[2] == 1, f'強降雨情境另外給，日期是雨最大的那天 {x}')
ok(all(a[2] >= .8 and a[3] >= a[2] - .02 for a in RS['check']) and sum(a[5] - a[4] for a in RS['check']) > .05 and [c[0] for c in RS['cal']] == sorted((c[0] for c in RS['cal']), reverse=True), f"留一年驗證 {RS['check']}、級別 {RS['cal']}")
C = B.rd('ask/road_seg.json')
ok(C['asof'] == RS['asof'] and len(C['s']) == len(RS['seg']) and all(s['k'][0] <= s['k'][1] and s['p'][0] and s['tw'] for s in RS['seg']), '網頁與對話的路段清單同一版')

# 每天留一份預報級別，之後和新的災情檔比對
import road_learn as RL
here = B.HERE
B.HERE = tempfile.mkdtemp()
try:
    os.makedirs(os.path.join(B.HERE, 'archive', 'base'))
    B.wr('road_seg.json', {'asof': 'v', 'seg': [{'r': '臺20線', 'k': [155.0, 159.9]}, {'r': '臺8線', 'k': [75.3, 79.8]}]})
    B.wr('formosa_now.json', {'road': {'at': '2026-09-01T05:10', 'segv': 'v', 'seg': {'0': [2, 3, 1]}}})
    a = RL.snap(datetime(2026, 9, 1, 5, 23))
    B.wr('formosa_now.json', {'road': {'at': '2026-09-01T06:10', 'segv': 'v', 'seg': {'0': [2, 3, 1]}}})
    b, c = RL.snap(datetime(2026, 9, 1, 6, 23)), RL.snap(datetime(2026, 9, 1, 7, 23))
    E_ = [['2026-09-02', '臺20線', 157.2, 157.3, 1, 1, 121, 23], ['2026-09-03', '臺8線', 76, 76, 1, 1, 121, 24], ['2026-09-03', '臺8線', 76, 76, 0, 0, 121, 24]]
    ok((a, b, c) == (False, True, False) and B.rd(RL.LOG) == {'2026-09-01': {'臺20線|155': [2, 3, 1]}} and RL.verify(E_, '2026-09-03') == {'3': [1, 1], '0': [0, 1]} and RL.verify(E_, '2026-09-02') == {}, f"預報留存與檢驗 {(a, b, c)} {RL.verify(E_, '2026-09-03')}")
finally:
    B.HERE = here

# 7. 物資存放點：只用標明年份的清單、沒有個資；應備量用幾人份，不提日份
W = B.rd('opendata/stock_sites.json')['s']
t_ = json.dumps(W, ensure_ascii=False)
ok(len(W) > 70 and {w[3][:3] for w in W} == {'嘉義縣'} and all(len(w) == 4 for w in W) and not re.search(r'09\d\d-?\d{3}|\d{2,3}-\d{6,}|先生|小姐|村長|里長|鄰長', t_) and all(w[0].endswith('民宅存放點') for w in W if '宅' in w[0]), '物資存放點沒有姓名與電話')
A = B.rd('ask/supply.json')
q = [w[0] for w in W if w[3] == '嘉義縣阿里山鄉']
ok(A['嘉義縣阿里山鄉']['stock'] == [len(q), q], f"各鄉鎮合計 {A['嘉義縣阿里山鄉']['stock'][:1]}")

# 8. 級別換算成雨量：愈高級需要的雨愈多；公路局因雨封路的比例也要逐級升高
ok(all([x for x in s['mm'] if x is not None] == sorted(x for x in s['mm'] if x is not None) for s in RS['seg']) and RS['clo'] == sorted(RS['clo']) and RS['clo'][3] > 20 * RS['clo'][0], f"因雨封路比例 {RS['clo']}")
s18 = next(s for s in RS['seg'] if s['r'] == '臺18線' and s['k'][0] == 75.0)
x = R.slopes({'townships': [{'county': '甲縣', 'township': '乙鄉', 'qpf_blend': [0.0] * 4 + [s18['mm'][2] / 4 + 3] * 4 + [0.0] * 20, 'qpf_hi': None, 'daily_rain': [0.0] * 15}]}, {**seg, 'seg': [{'tw': '甲縣乙鄉', 'h': s18['h']}]})
ok(x.get(0, [0])[0] == 3, f"下到換算的雨量就會是很容易 {s18['mm']} → {x}")
print(f'{n - f}/{n} 通過')
sys.exit(1 if f else 0)
