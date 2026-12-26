#!/usr/bin/env python3
"""重要設施與聯外道路（infra_data.py、roads_net.py）：欄位對應、位置規則、個資、來源失效時的處理。不連網。"""
import json
import math
import os
import shutil
import sys
import tempfile
from datetime import datetime

import base_data as B
import infra_data as I
import roads_net as N

n = bad = 0


def ok(c, m):
    global n, bad
    n += 1
    if not c:
        bad += 1
        print('✗', m)


T = I.Towns()
csv = lambda h, *R: ('\ufeff' + '\n'.join(','.join(str(x) for x in r) for r in [h, *R])).encode('utf-8')
URL = lambda i, f='CSV': f'https://x.test/{i}.{f.lower()}'
FILES = {
    '170259': csv(['年度', '縣市', '鄉鎮市區', '易成孤島地區名稱', '可能形成孤島原因_水災或淹水', '可能形成孤島原因_土石流或潛勢區', '可能形成孤島原因_道路或橋梁中斷', '該處易成孤島地區代表中心點位座標WGS84經度', '該處易成孤島地區代表中心點位座標WGS84緯度',
                   '形成孤島時可通聯窗口_姓名', '形成孤島時可通聯窗口_手機號碼', '是否曾發生災例', '距離公所或相鄰公所步行時間_小時', '孤島地區總戶數', '孤島地區總人數', '孤島地區總人數_500以下', '年齡65歲以上長者人數', '嬰幼兒人數', '需緊急就醫重大傷病者人數'],
                  *[['113', '宜蘭縣', '南澳鄉', f'舊{i}', '', '', '', 121.75, 24.45, '王小明', '0912345678', '', 1, 1, 1, 1, 1, 1, 1] for i in range(60)],
                  *[['114', '宜蘭縣', '南澳鄉', f'聚落{i}', '', '是', '是', 121.75, 24.45, '王小明', '0912345678', '是', 2.5, 30, 88, 88, 20, 3, 1] for i in range(120)]),
    '156632': csv(['縣市', '鄉鎮市區', '村里', '部落名稱', 'X座標', 'Y座標', '緯度', '經度', '族別'], *[['宜蘭縣', '南澳鄉', '澳花村', f'部落{i}', 325000, 2704000, 24.45, 121.75, '泰雅族'] for i in range(520)]),
    '115950': csv(['機構名稱', '縣市別', '一般護理之家-開放床數', '產後護理床-開放床數', '機構電話', '地址', 'WGS84經度', 'WGS84緯度'], *[[f'甲{i}護理之家', '宜蘭縣', 40, 0, '03-9999999', '宜蘭縣羅東鎮某路1號', 121.766, 24.677] for i in range(310)], ['乙居家護理所', '宜蘭縣', '', 0, '03-9999999', '宜蘭縣羅東鎮某路2號', 121.766, 24.677]),
    '165355': csv(['機構名稱', '機構統一編號', '地址', '許可狀態', '經度', '緯度'], ['宜蘭縣私立甲老人長期照顧中心', '12345678', '宜蘭縣羅東鎮某路1號', '核准', 121.766, 24.677], ['宜蘭縣私立乙養護中心', '', '宜蘭縣羅東鎮某路2號', '歇業', 121.766, 24.677]),
    '8572': csv(['機構名稱', '負責人', '區域別', '地址', '電話', '核定總床位數', '實際收容總人數', '機構統一編號'], ['宜蘭縣私立甲老人長期照顧中心', '王小明', '羅東鎮', '宜蘭縣羅東鎮某路1號', '03-9999999', 49, 40, '12345678'], ['宜蘭縣私立乙養護中心', '李小華', '羅東鎮', '宜蘭縣羅東鎮某路2號', '03-9999999', 30, 20, '']),
    '36602': csv(['區處別', '淨水場名稱', 'X座標(TWD97)', 'Y座標(TWD97)', '主要供水轄區', '原水來源'], *[['第八區', f'場{i}', 325000, 2730000, '羅東鎮', '地下水'] for i in range(5)]),
}


def get(u, *a):
    k = u.rsplit('/', 1)[1]
    if 'api/v2/rest/dataset' in u and k in FILES:
        return json.dumps({'result': {'distribution': [{'resourceDownloadUrl': URL(k, 'JSON'), 'resourceFormat': 'JSON'}, {'resourceDownloadUrl': URL(k), 'resourceFormat': 'CSV'}]}}).encode()
    if k.split('.')[0] in FILES and k.endswith('.csv'):
        return FILES[k.split('.')[0]]
    raise RuntimeError('連不到')


iso, lo = I.r_iso(get, T)
ok(len(iso) == 120 >= lo and iso[0]['n'] == '聚落0' and iso[0]['why'] == ['土石流', '道路或橋梁中斷'] and iso[0]['walk'] == 2.5 and iso[0]['pop'] == 88 and iso[0]['tw'] == '宜蘭縣南澳鄉', f'易成孤島：只取最新年度 {len(iso)} {iso[:1]}')
tr, lo = I.r_tribe(get, T)
ok(len(tr) == 520 >= lo and tr[0]['lv'] == '泰雅族', '部落')
nu, lo = I.r_nurse(get, T)
ok(len(nu) == 310 >= lo and nu[0]['beds'] == 40, '護理之家：沒有住宿床的不列')
care, miss = I.roster(get, T, '8572', I.r_coords(get, T), 'care')
ok([x['n'] for x in care] == ['宜蘭縣私立甲老人長期照顧中心'] and care[0]['beds'] == 49 and [x['n'] for x in miss] == ['宜蘭縣私立乙養護中心'], f'長照：名冊＋座標檔 {care} {miss}')
ok(not any(w in json.dumps([iso, tr, nu, care, miss], ensure_ascii=False) for w in ('王小明', '李小華', '0912', '9999999')), '聯絡人、負責人的姓名與電話不保留')

# 醫院：同名、別名、分院不可混用
MED = lambda nm, a, k='2': {'醫事機構名稱': nm, '機構地址': a, '特約類別': k, '終止合約或歇業日期': ''}
ROST = [MED('衛生福利部基隆醫院', '基隆市信義區信二路268號'), MED('基隆市立醫院', '基隆市信義區東信路282號', '3'), MED('奇美醫療財團法人柳營奇美醫院', '臺南市柳營區太康里1號'), MED('奇美醫療財團法人奇美醫院', '臺南市永康區中華路901號', '1'),
        MED('臺北榮民總醫院員山分院', '宜蘭縣員山鄉榮光路386號', '3'), MED('中山醫學大學附設醫院', '臺中市南區建國北路1段110號', '1')]
OSM = [('衛生福利部基隆醫院', 121.7494, 25.1312), ('基隆市立醫院', 121.7735, 25.1300), ('奇美醫院柳營分院', 120.3253, 23.2896), ('奇美醫院永康院區', 120.2224, 23.0206), ('員山馬偕紀念醫院', 121.7210, 24.7440), ('中山醫學大學附設醫院中興分院', 120.6790, 24.1220)]
raw = I.RAW
I.RAW = tempfile.mkdtemp()
os.makedirs(os.path.join(I.RAW, '168341'))
with open(os.path.join(I.RAW, '168341', 'a.csv'), 'wb') as f:
    f.write(csv(list(ROST[0]), *[list(r.values()) for r in ROST]))
H, M = I.hospitals(None, T, [(*x, {}) for x in OSM])
I.RAW = raw
P = {h['n']: next(o[0] for o in OSM if abs(o[1] - h['c'][0]) + abs(o[2] - h['c'][1]) < 1e-3) for h in H}
ok(P == {'衛生福利部基隆醫院': '衛生福利部基隆醫院', '基隆市立醫院': '基隆市立醫院', '奇美醫療財團法人柳營奇美醫院': '奇美醫院柳營分院', '奇美醫療財團法人奇美醫院': '奇美醫院永康院區'}, f'醫院位置 {P}')
ok({m['n'] for m in M} == {'臺北榮民總醫院員山分院', '中山醫學大學附設醫院'}, '對不到的不猜位置，列入待確認')

# 聯外道路：兩條路，近的穿過影響範圍、遠的沒有 → 應走遠的，經過 0 處；封住遠的 → 至少 1 處
A_, H_ = (121.700, 24.600), (121.720, 24.600)
box = [[121.708, 24.598], [121.712, 24.598], [121.712, 24.602], [121.708, 24.602], [121.708, 24.598]]


class Z:
    z = [('測試DF001', (121.708, 24.598, 121.712, 24.602), [box])]


tag = lambda nm: {'c': 'tertiary', 'name': nm, 'ref': '', 't': 0, 'b': 0}
near = ([A_, (121.705, 24.6), (121.715, 24.6), H_], tag('近路'))
far = ([A_, (121.700, 24.62), (121.720, 24.62), H_], tag('遠路'))
res = {}
cwd, here = os.getcwd(), B.HERE
try:
    tmp = tempfile.mkdtemp()
    for f in ('town_polys.json', 'debris_geo.json', 'landslide_geo.json'):
        shutil.copy(os.path.join(here, f), tmp)
    B.HERE = tmp
    for k, W in (('兩條路', [near, far]), ('只剩近路', [near])):
        F = {'hosp': [{'n': '測試醫院', 'c': list(H_), 'tw': '宜蘭縣'}], 'iso': [{'n': '測試聚落', 'c': list(A_), 'tw': '宜蘭縣大同鄉'}], 'tribe': []}
        N.build(F, Z(), W)
        res[k] = F['iso'][0]
finally:
    B.HERE = here
# 公路局監控路段：XML 解析、起訖點沿路網連線、是否在影響範圍內
XML = '<?xml version="1.0"?><ArrayOfItem>' + '<item><route>台7線</route><area>1K~2K</area><start_coordinate>121.700,24.600</start_coordinate><end_coordinate>121.720,24.600</end_coordinate><unit>甲工務段</unit><rainfall_station>某站</rainfall_station><rule_warning1>10分鐘15mm</rule_warning1></item>' * 8 + '</ArrayOfItem>'
FILES.update({k: XML.encode() for k in ('16193', '16194', '16195')})


def getx(u, *a):
    k = u.rsplit('/', 1)[1]
    if 'api/v2/rest/dataset' in u:
        return json.dumps({'result': {'distribution': [{'resourceDownloadUrl': URL(k, 'XML'), 'resourceFormat': 'XML'}]}}).encode()
    return FILES[k.split('.')[0]]


M, lo = I.r_mon(getx, T)
ok(len(M) == 24 >= lo and M[0]['rule'] == {'警戒': '10分鐘15mm'} and M[0]['lv'] == '一級監控路段', f'監控路段 {M[:1]}')
try:
    B.HERE = tmp
    os.remove(os.path.join(tmp, 'road_risk.json'))
    o = N.build({'hosp': [], 'iso': []}, Z(), [near, far], M[:2])
    ok(len(o['mon']) == 2 and len(o['mon'][0]['p']) >= 2 and 'a' not in o['mon'][0], f"監控路段連線 {o['mon'][:1]}")
    ok([x[0] for x in o['haz']] == ['測試DF001'], '通過影響範圍的路段')
finally:
    B.HERE = here
a, b = res['兩條路'], res['只剩近路']
ok(a['out'] == 0 and a['km'] > 5 and a['hosp'] == '測試醫院', f'有路可以避開時要走那一條 {a}')
ok(b['out'] == 1 and b['via'] == ['測試DF001'] and b['km'] < 3, f'只剩一條路時，至少經過 1 處 {b}')

# 衛福部、公路局連不到時改用人工下載檔：不看檔名、只留有住宿的機構、不留統一編號以外的多餘欄位
real = I.LOCAL
I.LOCAL = tempfile.mkdtemp()
H_ = ['社福機構代碼', '機構名稱', '機構統一編號', '資料來源系統', '主類別', '次類別', '地址', '許可狀態', '經度', '緯度']
row = lambda n, st='許可', a='宜蘭縣羅東鎮某路1號': ['A1', n, '12345678', 'x', 'y', 'z', a, st, 121.766, 24.677]
NAMES = ['宜蘭縣私立甲老人長期照顧中心', '宜蘭縣私立乙居家長照機構', '宜蘭縣私立丙社區式日間照顧中心', '丁身心障礙教養院', '戊身心障礙日間作業設施', '己兒童之家', '庚托嬰中心']
with open(os.path.join(I.LOCAL, '下載.csv'), 'wb') as f:
    f.write(csv(H_, *[row(x) for x in NAMES], row('宜蘭縣私立辛養護中心', '歇業')))
with open(os.path.join(I.LOCAL, '下載 (1).csv'), 'wb') as f:
    f.write(FILES['115950'])
with open(os.path.join(I.LOCAL, '一級監控路段.xml'), 'wb') as f:
    f.write(XML.encode() if 'XML' in globals() else b'<a/>')


def dead0(u, *a):
    raise RuntimeError('連不到')


got = {k: [x['n'] for x in I.from_coords(dead0, T, k)] for k in I.KIND}
ok(got == {'care': [NAMES[0]], 'disab': [NAMES[3]], 'child': [NAMES[5]]}, f'由座標檔取出住宿型機構 {got}')
ok(len(I.r_nurse(dead0, T)[0]) == 310, '護理之家讀人工下載檔')
ok([len(I.local(k)) for k in ('165355', '115950', '8572', '16193', '16194')] == [1, 1, 0, 1, 0], '人工檔案的種類判定')
I.LOCAL = real

# 全部來源都連不到：原有資料一筆都不能少
try:
    tmp = tempfile.mkdtemp()
    os.makedirs(os.path.join(tmp, 'ask'))
    os.makedirs(os.path.join(tmp, 'archive', 'base'))
    for f in ('town_polys.json', 'debris_geo.json', 'landslide_geo.json', 'facilities.json'):
        shutil.copy(os.path.join(here, f), tmp)
    B.HERE = tmp
    a = B.rd('facilities.json')
    B.wr(I.STATE, {'osm': {'ok': '2026-12-26 03:00'}})

    def dead(u, *x):
        raise RuntimeError('連不到')
    I.main((), dead, pbf='/不存在.pbf', now=datetime(2026, 12, 27, 3, 0))
    b = B.rd('facilities.json')
    st = B.rd(I.STATE)
    ok(all([(x.get('n'), x['c']) for x in b.get(k) or []] == [(x.get('n'), x['c']) for x in a[k]] for k in a if isinstance(a[k], list) and a[k] and isinstance(a[k][0], dict) and 'c' in a[k][0]), '來源失效時保留原有資料')
    ok(st['iso']['fail'] == 1 and '連不到' in st['iso']['err'], '失敗原因有記錄')
finally:
    B.HERE = here
print(f'{n - bad}/{n} 通過')
sys.exit(1 if bad else 0)
