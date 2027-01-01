#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""據點整併（places.py）、收容所座標核對（base_data.relocate）、逐段預報（outlook.py）、觀光署景點"""
import io
import json
import os
import re
import sys
import zipfile

import base_data as B
import places as P

n = f = 0


def ok(c, m):
    global n, f
    n += 1
    if not c:
        f += 1
        print('✗', m)


D = B.rd('ask/places.json')
K, T, S = D['k'], D['tw'], D['s']
kinds = lambda s: [K[r[0]] for r in s[6]]
# 1. 結構：每一筆原始資料都還在，沒有少也沒有重複
cnt, seen = {}, set()
for s in S:
    for r in s[6]:
        cnt[K[r[0]]] = cnt.get(K[r[0]], 0) + 1
        seen.add((r[0], r[1]))
ok(cnt == {k: v for k, v in D['n'].items() if v}, '整併前後各類筆數相同')
ok(len(seen) == sum(cnt.values()), '同一筆不會出現在兩個點')
ok(all(118 < s[1] / 1e5 < 123 and 21 < s[2] / 1e5 < 27 for s in S), '座標都在臺灣')
ok(sum(s[3] < 0 for s in S) < 10, f"沒有鄉鎮市區的 {sum(s[3] < 0 for s in S)} 處")
ok(all(re.fullmatch(r'([1-9A-Za-z-]{15})?', s[4]) for s in S), '淹水門檻 15 碼')
ok(P.first(['-----6A--------', '69-----3-------', '']) == '69---6A3-------' and P.first(['', '']) == '', '好幾筆合成一處：各級取最早淹到的')
ok(not any(any(w in s[0] for w in ('停用', '刪除', '暫停運作')) for s in S), '名冊裡已停用的不列')
F, H = B.rd('facilities.json'), B.rd('shelters.geojson')['features']
ok(all(F[K[r[0]]][r[1]]['n'].strip() == (r[3] if len(r) > 3 else s[0]) for s in S for r in s[6] if K[r[0]] in ('hosp', 'fire', 'police')), '指回原始資料的位置正確')
ok(all(H[r[1]]['properties']['name'].strip() == (r[3] if len(r) > 3 else s[0]) for s in S for r in s[6] if K[r[0]] == 'shelter'), '收容所指回名冊的位置正確')
# 2. 整併：學校＋收容所＋物資在同一點；不同地方不併
Z = B.Zones()
mk = lambda k, i, nm, c, a='', tw='嘉義市東區', x=0, p=None: {'k': k, 'i': i, 'n': nm, 'c': c, 'tw': tw, 'a': a, 'fl': '', 'z': [], 'x': x, 'p': p}
ring = [[120.45, 23.47], [120.454, 23.47], [120.454, 23.474], [120.45, 23.474], [120.45, 23.47]]
R = [mk('school', 0, '嘉義市東區民族國民小學', [120.452, 23.472], '民族路235號', p=[[ring]]), mk('shelter', 0, '民族國小活動中心', [120.4531, 23.4731], '民族路189號'), mk('stock', 0, '民族國小', [120.4522, 23.4722]),
     mk('shelter', 1, '東區區公所', [120.46, 23.48], '吳鳳北路184號'), mk('shelter', 2, '嘉義市立棒球場', [120.46, 23.48], '山仔頂249-1號'), mk('shelter', 3, '大業國中-室內', [120.47, 23.49]), mk('shelter', 4, '大業國中[室外]', [120.47, 23.49])]
M, _ = P.group(R)
G = sorted(sorted(v) for v in M.values())
ok(G == [[0, 1, 2], [3], [4], [5, 6]], f'同一處合併、只是共用座標的不合併、室內外算同一處：{G}')
ok(P.road('嘉義縣中埔鄉和睦村5鄰中山路2段44-1號') == P.road('中山路二段44之1號'), '門牌寫法不同也對得起來')
ok(sum('school' in kinds(s) and 'shelter' in kinds(s) for s in S) > 2000, '全臺有兩千多所學校同時是收容所')
# 3. 收容所座標：落在別的村里的，學校改用官方位置；改不了的標待確認
q = [x['properties'] for x in H]
ok(sum('mv' in p for p in q) > 100 and sum('dz' in p for p in q) > 200 and not any('mv' in p and 'dz' in p for p in q), f"更正 {sum('mv' in p for p in q)} 處、待確認 {sum('dz' in p for p in q)} 處")
one = [{'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [120.4552, 23.476]}, 'properties': {'name': '大業國民中學', 'cty': '嘉義市', 'twn': '東區', 'vil': '安業里', 'fl': '0001'}}]
ok(B.relocate(one, Z) == [1, 0] and one[0]['geometry']['coordinates'] != [120.4552, 23.476] and 'fl' not in one[0]['properties'], '改制成實驗學校的也認得；移動後淹水級別要重算')
two = [{'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [120.4534, 23.4787]}, 'properties': {'name': m, 'cty': '嘉義市', 'twn': '東區', 'vil': v}} for m, v in (('東區區公所', '民族里'), ('嘉義市立棒球場', '東川里'))]
B.relocate(two, Z)
ok('dz' not in two[0]['properties'] and two[1]['properties'].get('dz'), '兩處共用一個座標：不在登記村里的那一處標待確認')
C = B.rd('capacity.json')
ok(C.get('t') and len(C['t']) >= 360, '整備量能有全部鄉鎮市區')
# 4. 個資：只有名稱、位置、身分，沒有人名電話
raw = open(os.path.join(B.HERE, 'ask/places.json'), encoding='utf-8').read()
ok(not re.search(r'09\d{2}-?\d{3}-?\d{3}|管理人|聯絡人', raw), '不含個人電話與管理人')
# 5. 觀光署景點：新版 JSON（包一層或直接陣列都讀得到）；筆數太少不採用
z = io.BytesIO()
rows = [{'AttractionID': str(i), 'AttractionName': f'景點{i}', 'PositionLat': 23.5 + i % 50 * .002, 'PositionLon': 120.9 + i // 50 * .002} for i in range(2500)] + [{'AttractionName': '太平山', 'PositionLat': '24.495', 'PositionLon': '121.535'}, {'AttractionName': '壞的', 'PositionLat': None, 'PositionLon': 1}]
with zipfile.ZipFile(z, 'w') as g:
    g.writestr('Attraction.json', json.dumps({'UpdateTime': 'x', 'Attractions': rows}, ensure_ascii=False).encode('utf-8-sig'))
out, wr = {}, B.wr
B.wr = lambda p, o: out.__setitem__(p, o)
try:
    P.spots(lambda u: z.getvalue())
    s = out[P.SPOT]['s']
    ok(len(s) == 2501 and [x for x in s if x[0] == '太平山'][0][3] == '宜蘭縣大同鄉', '景點對到鄉鎮市區')
    z2 = io.BytesIO()
    with zipfile.ZipFile(z2, 'w') as g:
        g.writestr('a.json', json.dumps(rows[:10]))
    try:
        P.spots(lambda u: z2.getvalue())
        ok(False, '筆數太少要丟掉')
    except RuntimeError:
        ok(True, '')
finally:
    B.wr = wr
# 5b. 一處有好幾種身分時，淹水看收容所（在學校裡的連校地）：據點卡片、收容面板、整備量能要是同一個答案
import places as PL
import capacity as CP
_m = lambda *k: [r['k'] for r in PL.main_of([{'k': x} for x in k])]
ok(_m('shelter', 'toilet', 'mart') == ['shelter'] and _m('school', 'shelter', 'res') == ['school', 'shelter'] and _m('care', 'mart') == ['care'] and len(_m('mart', 'gas')) == 2 and _m('school', 'res') == ['school', 'res'], '合在一起的廁所不改變收容所能不能用')
_P, _S, _C = B.rd('ask/places.json'), [f['properties'] for f in B.rd('shelters.geojson')['features']], B.rd('capacity.json')
_k, _cap, _N = _P['k'].index('shelter'), {}, len(CP.RAIN)
for s in _P['s']:
    for r in s[6]:
        if r[0] == _k:
            x = _S[r[1]]
            if x.get('ind') == '是' and x.get('cap') and not x.get('dz') and '土石流' in (x.get('haz') or ()):
                _cap.setdefault(x['cty'] + x['twn'], []).append({'cap': x['cap'], 'w': s[4], 'z': x.get('z')})
ok(len(_cap) > 200 and all(e['cap'] == [sum(x['cap'] for x in _cap.get(t, ()) if not CP.lv(x, i)) for i in range(_N + 1)] for t, e in _C['t'].items() if 'cap' in e), '收得下的人數（適用土石流的收容所）：據點資料與整備量能算出來的一樣')
ok(all((_S[r[1]].get('w') or '') == s[4] for s in _P['s'] for r in s[6] if r[0] == _k) and PL.back(_P) == 0, '收容所圖資、影響建物與據點資料的門檻相同；重跑不會再變')
_A = B.rd('ask/flood.json')['t']
ok(all(x[2] == (w or '')[:5] for t, e in _A.items() for x, w in zip(e.get('s', {}).get('shelter', []), [p['w'] for p in _S if p['cty'] + p['twn'] == t and p.get('w')])), 'FORMOSA 說用的也是同一個值')
# 6. 逐段預報：和每 10 分鐘算的 72 小時情境一致
import outlook as O
if os.path.exists('archive/outlook.json') and os.path.exists('data.json'):
    o = B.rd('archive/outlook.json')
    ok(len(o['r']) >= 360 and all(len(v) == o['n'] - o['k0'] for v in o['r'].values()), '每個鄉鎮市區每一段都有雨量')
    ok(all(a <= b <= c for v in o['e'].values() for a, b, c in zip(*v)), 'ETR2% 低、中、高的順序正確')
    ok(all(len(v) == 2 and all(len(x) == o['n'] - o['q0'] for x in v) and all(b >= a for a, b in zip(*v)) for v in o['q'].values()) and len(o['q']) >= 300 if 'q' in o else True, '逐段雨量：強降雨不小於預報中間值')
    ok(all(k in o['c'] and len(o['c'][k]) == len(v[0]) for k, v in o['f'].items()), '淹水情境都有對應的整備情境')
print(f'{n - f}/{n} 通過')
sys.exit(f > 0)
