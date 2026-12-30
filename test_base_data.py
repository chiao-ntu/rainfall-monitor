#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""官方基礎資料、查詢摘要：幾何不可縮成一點、座標轉換、個資不外流、百分等級、摘要數字與 data.json 一致。執行：python3 test_base_data.py"""
import io
import json
import math
import os
import re
import struct
import sys
import tempfile
import zipfile

import base_data as B
import brief

HERE = os.path.dirname(os.path.abspath(__file__))
n = bad = 0


def ok(c, m):
    global n, bad
    n += 1
    if not c:
        bad += 1
        print('✗', m)


# 1. 封閉環簡化：2026-12-26 查出所有影響範圍都被縮成一個點，因此從沒畫出來過
circ = [(121 + .002 * math.cos(i * math.pi / 60), 23 + .002 * math.sin(i * math.pi / 60)) for i in range(120)]
circ.append(circ[0])
for tol in (.00003, .0002, .0008):
    q = B.simplify(circ, tol)
    ok(len(q) >= 4 and q[0] == q[-1] and B.area(q) > .5 * B.area(circ), f'封閉環簡化（公差 {tol}）剩 {len(q)} 點')
ok(B.simplify([(0, 0), (1, 0.0001), (2, 0), (3, 1), (4, 0)], .01) == [(0, 0), (2, 0), (3, 1), (4, 0)], '折線簡化')


def empty(r):
    return len({(round(p[0], 6), round(p[1], 6)) for p in r}) < 3 or B.area(r) <= 0


#    任何圖層的多邊形都不可以是一個點
def rings(o):
    if isinstance(o, list) and o and isinstance(o[0], list) and o[0] and isinstance(o[0][0], (int, float)) and len(o) > 1:
        yield o
    elif isinstance(o, (list, dict)):
        for x in (o.values() if isinstance(o, dict) else o):
            yield from rings(x)


for f in ('risk_vill.json', 'impact_geo.json'):
    if os.path.exists(os.path.join(HERE, f)):
        d = B.rd(f)
        G = [[r for r in v['p']] for v in d['v']] if 'v' in d else [R for k in ('df', 'la', 'lp', 'ws') for R in d[k].values()]
        e = sum(empty(r) for R in G for r in R)
        ok(e == 0 and len(G) > 600, f'{f}：{e} 個多邊形沒有面積')
ok('from base_data import simplify' in open('convert_gis.py', encoding='utf-8').read(), 'convert_gis.py 要用修正後的簡化')

# 2. TWD97 二度分帶反算：中央子午線與對稱性，並用正算驗證
x, y = B.tm2(250000, 2655023.0)
ok(abs(x - 121) < 1e-9 and 23.9 < y < 24.1, f'中央子午線 {x},{y}')
a, b = B.tm2(300000, 2700000), B.tm2(200000, 2700000)
ok(abs((a[0] - 121) + (b[0] - 121)) < 1e-9 and abs(a[1] - b[1]) < 1e-9, '左右對稱')


# 3. SHP 讀取與影響範圍重建（合成檔）
def shp(recs, name='X', field='DebrisNo', extra=()):
    body, dbf = b'', b''
    for i, (no, ring) in enumerate(recs):
        c = struct.pack('<i4d2i1i', 5, 0, 0, 0, 0, 1, len(ring), 0) + b''.join(struct.pack('<2d', *p) for p in ring)
        body += struct.pack('>2i', i + 1, len(c) // 2) + c
        dbf += b' ' + no.encode('utf-8').ljust(20) + b' ' * 4 * len(extra)
    head = struct.pack('<4B', 3, 0, 0, 0) + struct.pack('<IHH', len(recs), 65 + 32 * len(extra), 21 + 4 * len(extra)) + b'\0' * 20 + b''.join(
        q.encode().ljust(11, b'\0') + b'C' + b'\0' * 4 + bytes([w]) + b'\0' * 15 for q, w in [(field, 20)] + [(q, 4) for q in extra]) + b'\r'
    z = io.BytesIO()
    with zipfile.ZipFile(z, 'w') as f:
        f.writestr(name + '.shp', b'\0' * 32 + struct.pack('<i', 5) + b'\0' * 64 + body)
        f.writestr(name + '.dbf', head + dbf)
        f.writestr(name + '.prj', 'PROJCS["TWD97"]')
    return z.getvalue()


R = [(250000 + 100 * math.cos(i * math.pi / 30), 2655000 + 100 * math.sin(i * math.pi / 30)) for i in range(60)]
R.append(R[0])
raw = shp([(f'測試DF{i:03d}', R) for i in range(5)])
B.MOA_DIR = tempfile.mkdtemp()                                        # 儲存庫裡已有真的影響範圍檔，測試時不可讀到
g = B.boundaries(lambda u, *a: raw, {'df': ('J73', 1, 5, .00003)})[0]['df']
w = (max(p[0] for p in g['測試DF000'][0]) - min(p[0] for p in g['測試DF000'][0])) * 111320 * math.cos(math.radians(24))
ok(len(g) == 5 and abs(w - 200) < 3, f'影響範圍寬度應為 200 公尺，得到 {w:.1f}')
g, lack = B.boundaries(lambda u, *a: raw, {'df': ('J73', 1, 6, .00003), 'ws': ('J72', 1, 5, .00003)})
ok('df' in lack and list(g) == ['ws'], '筆數不足的那一種不採用，其他照常')


# 3b. 人工下載的檔案：認內容、不認檔名；放進資料夾後不上網也能建立
def offline(u, *a):
    raise RuntimeError('連不到')


tmp = tempfile.mkdtemp()
for fn, z in {'下載 (1).zip': shp([(f'測試DF{i:03d}', R) for i in range(6)], 'a', extra=('Overflowno',)), '下載 (2).zip': shp([(f'測試DF{i:03d}', R) for i in range(6)], 'b'),
              '下載 (3).zip': shp([(f'測試-D{i:03d}', R) for i in range(6)], '大規模崩塌影響範圍', 'LsLNO'), '下載 (4).zip': shp([(f'測試-D{i:03d}', R) for i in range(6)], '大規模崩塌潛勢區', 'LsLNO'), '不是圖資.zip': b'PK'}.items():
    with open(os.path.join(tmp, fn), 'wb') as f:
        f.write(z)
B.MOA_DIR = tmp
ok({os.path.basename(p): B.kind_of(p) for p in B.moa_zips()} == {'下載 (1).zip': 'df', '下載 (2).zip': 'ws', '下載 (3).zip': 'la', '下載 (4).zip': 'lp', '不是圖資.zip': None}, f'種類判定 {[B.kind_of(p) for p in B.moa_zips()]}')
g, lack = B.boundaries(offline, {k: (v[0], v[1], 6, v[3]) for k, v in B.GEO.items()})
ok(sorted(g) == ['df', 'la', 'lp', 'ws'] and not lack, f'四種都由人工檔案建立 {lack}')

# 4. 收容所：個資不外流、座標要落在資料自己寫的鄉鎮市區
txt = '\ufeff序號,縣市及鄉鎮市區,村里,避難收容處所地址,經度,緯度,避難收容處所名稱,預計收容村里,預計收容人數,適用災害類別,管理人姓名,管理人電話,室內,室外,適合避難弱者安置\n' \
      '1,宜蘭縣蘇澳鎮,朝陽里,朝陽路40號,121.81,24.46,測試活動中心,朝陽里,72,"水災,土石流",王小明,0912345678,是,否,是\n' \
      '2,宜蘭縣蘇澳鎮,朝陽里,某路1號,120.3,23.0,座標錯誤中心,朝陽里,50,水災,李小華,03-9999999,是,否,否\n'
F, X = B.parse_shelters(txt)
ok(len(F) == 1 and len(X) == 1 and F[0]['properties']['cap'] == 72, f'座標規則：上圖 {len(F)}、待確認 {len(X)}')
ok([B.clean_vil(x) for x in ('甲乙里3-19鄰里長手機0900-123456', '甲乙村丙丁戊村長0900-123456己庚村', '甲乙村村長丙丁戊0900123456己庚村', '甲乙里 警衛:丙丁戊0900123456', '中正里 和平里 共2里')] == ['甲乙里', '甲乙村、己庚村', '甲乙村、己庚村', '甲乙里', '中正里 和平里 共2里'], '村里欄裡的姓名、電話要清掉')
ok(not re.search('王小明|李小華|0912|9999999', json.dumps([F, X], ensure_ascii=False)), '管理人姓名、電話不可保留')
S = B.rd('shelters.geojson')['features']
W = json.dumps([f['properties'] for f in S], ensure_ascii=False)
ok(not re.search(r'管理人|09\d{2}-?\d{3}-?\d{3}', W) and len(S) > 5000, 'shelters.geojson 不含個資且數量合理')

# 4b. 縣市名單併入：同名才更新、對不到的註明、新增的補上、個資不讀
def cityfile(head, rows):
    return ('\ufeff' + '\n'.join(','.join(x) for x in [head] + rows)).encode('utf-8')


pt = lambda nm, twn='蘇澳鎮', **k: {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [121.8, 24.5]}, 'properties': {'name': nm, 'cty': '宜蘭縣', 'twn': twn, 'addr': f'{nm}路1號', 'cap': 50, 'haz': ['水災'], **k}}
F = [pt(f'第{i}活動中心') for i in range(8)] + [pt('馬賽國民小學', addr='馬賽路10號'), pt('舊倉庫')]
q = B.city_rows(cityfile(['縣市', '鄉鎮市區', '避難收容所', '管理人', '管理人手機', '避難收容所地址(街路門牌)', '避難收容所地址(經度)', '避難收容所地址(緯度)', '適用災害', '容納人數(提供人數)', '網站名稱'],
                         [['宜蘭縣', '蘇澳鎮', f'第{i}活動中心', '王小明', '0912345678', f'第{i}活動中心路1號', '', '', '震災、土石流', '80' if i == 0 else '50', 'x'] for i in range(8)]
                         + [['宜蘭縣', '蘇澳鎮', '馬賽國小', '王小明', '0912345678', '馬賽路10號', '', '', '水災', '50', 'x'], ['宜蘭縣', '蘇澳鎮', '新設體育館', '王小明', '0912345678', '新路1號', '121.84', '24.59', '水災', '300', 'x'], ['宜蘭縣', '蘇澳鎮', '沒座標中心', '', '', '某路2號', '', '', '水災', '30', 'x']]))
bad_ = []
st = B.merge_city(F, bad_, {'宜蘭縣': {'at': '2026-12-01', 'rows': q}})['宜蘭縣']
A_ = {f['properties']['name']: f['properties'] for f in F}
ok(A_['第0活動中心']['cap'] == 80 and A_['第0活動中心']['haz'] == ['震災', '土石流'] and A_['第0活動中心']['src'] == '2026-12-01', f"以縣市名單更新 {A_['第0活動中心']}")
ok('chk' not in A_['馬賽國民小學'] and A_['舊倉庫'].get('chk') == 1 and st['gone'] == 1, '國小＝國民小學；名單找不到的才註明')
ok('新設體育館' in A_ and [p['name'] for p in bad_] == ['沒座標中心'], '新增：有座標的上圖，沒有的列待確認')
ok('王小明' not in json.dumps([F, bad_, q], ensure_ascii=False) and '0912' not in json.dumps([F, bad_, q]), '縣市名單的管理人與電話不讀取')
q = B.city_rows(cityfile(['name', 'district', 'village', 'address', 'contact_person', 'mobiletelephone', 'person', 'suit_for_flood', 'suit_for_mudflow', 'suit_for_earthquake', 'suit_for_tsunami'], [['甲中心', '三峽區', '有木里', '有木路1號', '王小明', '0912345678', '116', 'Y', '', 'Y', '']]))
ok(q == [{'name': '甲中心', 'twn': '三峽區', 'vil': '有木里', 'addr': '有木路1號', 'cap': 116, 'haz': ['水災', '震災'], 'xy': ['', '']}], f'英文欄名 {q}')

# 4c. 同一處的不同寫法要對得起來；不同的里、不同的社區不可以混在一起（2026-12-26 線上誤標過「名單裡找不到」）
Q = lambda a, b, c='臺北市', t='大安區': B.same_name(a, c, t) == B.same_name(b, c, t)
for a, b in (('民族國中', '臺北市民族實驗國中'), ('景美女中', '臺北市立景美女子高級中學'), ('松山工農', '臺北市立松山高級工農職業學校'), ('西湖國中', '臺北市西湖實驗國民中學'), ('大安國小', '臺北市大安區大安國民小學'), ('竿蓁活動中心', '竿蓁市民活動中心'), ('泰平里活動中心', '泰平市民活動中心')):
    ok(Q(a, b), f'應視為同一處：{a}／{b}（{B.same_name(a, "臺北市", "大安區")}／{B.same_name(b, "臺北市", "大安區")}）')
for a, b in (('霞雲社區活動中心', '上大社區活動中心'), ('北勢國小', '北勢國中'), ('中山里活動中心', '中正里活動中心')):
    ok(not Q(a, b), f'不可混為一處：{a}／{b}')
for a, b in (('大安區羅斯福路4段113巷13號', '羅斯福路四段113巷13號'), ('大安區木柵路4段159巷14之1號', '木柵路四段159巷14-1號'), ('大安區金光路241號之1', '臺北市大安區新山里金光路241號之1'), ('中正東路一段3巷6號', '臺北市大安區中正東路1段3巷6號2樓')):
    ok(B.road(a, '臺北市', '大安區') == B.road(b, '臺北市', '大安區') != '', f'門牌：{a}／{b}（{B.road(a, "臺北市", "大安區")}／{B.road(b, "臺北市", "大安區")}）')

# 5. 百分等級、保全戶級距
ok(B.rank([1, 2, 3]) == [0, .5, 1] and B.rank([1, None, 1]) == [.5, .5, .5], '百分等級')
V = B.rd('risk_vill.json')['v']
ok(all((v['E'] > 0) == (v['hh'] > 0) and 0 <= v['E'] <= 1 and 0 <= v['V'] <= 1 for v in V) and len(V) > 600, '沒有保全戶的村里暴露度為 0')
ok([(v['c'], v['t'], v['v'], v['hh'], v['E'], v['V']) for v in V] == [(v['c'], v['t'], v['v'], v['hh'], v['E'], v['V']) for v in B.rd('ask/risk.json')['v']], '地圖與助理的村里風險同一份')

# 6. 查詢摘要與 data.json 一致
D = B.rd('data.json')
b = brief.build(D)
ok(len(b['t']) == len(D['townships']) == 368, f"摘要 {len(b['t'])} 個鄉鎮市區")
for t in D['townships']:
    r = b['t'][t['county'] + t['township']]
    if abs(r[0][1][0] - sum(x or 0 for x in t['qpf_blend'][4:8])) > .06 or r[6][1] != t['qpf_blend'][:8]:
        ok(False, t['county'] + t['township'] + ' 雨量不一致')
        break
else:
    ok(True, '')
ok(all(b['t'][t['county'] + t['township']][4] == (t.get('etr2_alert') or t.get('alert_val') or None) for t in D['townships']), '警戒值要用官方目前最高單元的值（與網頁的 ETR2% 同一個分母）')
p = os.path.join(tempfile.mkdtemp(), 'b.json')
brief.write(D, p)
gz = len(__import__('gzip').compress(open(p, 'rb').read(), 6)) / 1e3
ok(gz < 60, f'摘要下載量 {gz:.0f} KB（網頁與 LINE 收到的是壓縮後的）')
idx = B.rd('ask/index.json')
ok(len(idx) == 22 and sum(len(v[1]) for v in idx.values()) == 368 and all(os.path.exists(f'ask/{v[0]}.json') for v in idx.values()), '查詢索引涵蓋 22 縣市、368 鄉鎮市區')

print(f'{n - bad}/{n} 通過')
sys.exit(1 if bad else 0)
