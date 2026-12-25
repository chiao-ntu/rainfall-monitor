"""FORMOSA 成品（formosa_lead.finalize／nowcast，2026-12-25）

網頁不再自己算融合，畫面上的 FORMOSA 全部來自這裡，所以這支守住：
  ① 和改版前網頁算出來的逐鄉鎮、逐段相同（fixtures/blend_golden.json.gz：四個時次、三代算法各有代表）
  ② 兩條軌道：警戒軌道不低於量的軌道；單一模式的孤例大雨降權但不歸零；氣象署參與加權、不獨裁
  ③ 缺資料不等於沒下雨：沒有實測時不剔除任何模式；雷達有回波時也不剔除
  ④ 不像真實預報的模式不進融合，真實的東北季風小雨不誤判
  ⑤ 時間定義：鍵「T14」＝13–14 時的雨；Open-Meteo 的 T 時刻＝前一小時累積
  ⑥ 觀測接管：已過的小時用實測、接下來 1 小時用雷達、其餘用預報；缺一小時就不用實測；過期的雷達不用
  ⑦ 代表站在鄰近鄉鎮：每個鄉鎮都拿得到；同名不同地的站不混用；對不到站時留空、不補 0
  ⑧ 舊的回看快照補上成品，補過的不重做；校驗用的版本不含「拿實測修預報」
執行：python3 test_formosa_product.py
"""
import copy, gzip, json, os, shutil, sys, tempfile, time
from datetime import datetime, timedelta, timezone
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import fetch_rainfall as FR
import formosa_lead as FL

bad = []
def check(c, m):
    print(('  OK  ' if c else '  FAIL ') + m)
    if not c: bad.append(m)
ZN = json.load(open(os.path.join(HERE, 'terrain_zones_official.json'), encoding='utf-8')); ZN = ZN.get('zones', ZN)
arr = lambda x: np.array([np.nan if v is None else v for v in x], float)

print('① 與改版前網頁的結果相同')
for c in json.load(gzip.open(os.path.join(HERE, 'fixtures', 'blend_golden.json.gz'))):
    now = datetime.fromisoformat(c['generated_at'][:19]) + timedelta(minutes=1)
    n, _ = FL.finalize(c, ZN, now); worst = 0; gap = 0
    for t in c['townships']:
        e = c['expect'][FL.town_key(t)]
        for k, j in (('qpf_blend', 'm'), ('qpf_warn', 'w'), ('qpf_hi', 'hi'), ('qpf_lo', 'lo')):
            a, b = arr(t[k])[:len(e[j])], arr(e[j])
            gap += int((np.isfinite(a) != np.isfinite(b)).sum()); worst = max(worst, float(np.nanmax(np.abs(a - b))))
    check(n == len(c['townships']) and gap == 0 and worst <= .1001, f"{c['name']}（算法第 {(c.get('blend_lead') or {}).get('v') or 0} 版）：最大差 {worst:.1f} mm（只有四捨五入）、缺值位置相同")

print('② 兩條軌道')
Z1 = {'宜蘭縣測試鄉': '山區'}
M = ('ecmwf', 'gfs', 'jma', 'aifs', 'ukmo', 'mf')
def one(vals, v=1, **k):
    t = {'county': '宜蘭縣', 'township': '測試鄉', 'daily_rain': [12, 0], 'qpf_best': [vals.get('ecmwf', 0)] * 64,
         **{'qpf_' + m: [x] * 64 for m, x in vals.items()}, **k}
    d = {'generated_at': '2026-12-25T05:20:00', 'townships': [t], 'model_skill': {},
         'adaptive_blend': {'山區': {'models': {m: 1.0 for m in vals}}},
         'blend_lead': {'v': v, 'models': {m: [1.0] * 16 for m in vals}, 'pw': [1.0] * 16, 'cal': {}} if v >= 2 else None}
    FL.finalize(d, Z1, datetime(2026, 12, 25, 5, 21)); return t, d
low = dict(zip(M, (5, 6, 4, 5, 5, 5)))
for v in (1, 4):
    t, d = one(dict(zip(M, (5, 10, 20, 30, 40, 45))), v)
    check(t['qpf_warn'][0] == 45 and 20 < t['qpf_blend'][0] < 30, f"第 {v} 版：成員 5–45 mm → 量 {t['qpf_blend'][0]}、警戒 {t['qpf_warn'][0]}")
    t, d = one({**low, 'mf': 300}, v)
    check(10 < t['qpf_blend'][0] < 40 and t['qpf_warn'][0] >= t['qpf_blend'][0], f"第 {v} 版：只有一個模式報 300 → 量 {t['qpf_blend'][0]}（降權、沒有歸零），警戒 {t['qpf_warn'][0]} 不低於量")
    t2, _ = one({**low, 'mf': 300, 'ukmo': 280}, v)
    check(t2['qpf_blend'][0] > 2 * t['qpf_blend'][0], f"第 {v} 版：第二個模式也報 280 → 量升到 {t2['qpf_blend'][0]}（有佐證就採計）")
    t, d = one(low, v, qpf_cwa=[90, 90, 50, 50], qpf_cwa_q=[55, 55, 35, 35], band_segs=[0, 1, 2, 3])
    x = (30 + 55 * 1.5 * .35) / (6 + 1.5 * .35)
    check(abs(t['qpf_blend'][0] - x) < .06, f"第 {v} 版：氣象署 55（可加量）參與加權，孤例同樣降權 → {t['qpf_blend'][0]}（手算 {x:.1f}），不是色帶下界 90、也不是全用氣象署")
    check(abs(d['blend']['cwa']['山區'][0] - 1.5 / 7.5 * 100) < .1 and abs(sum(d['blend']['mix']['山區'][0].values()) - 100) < .6, '占比：氣象署 1.5 份、六個模式各 1 份；模式合計 100%')
    t, d = one(low, v, qpf_cwa=[88.0, 88.0], qpf_cwa_q=[88.0, 88.0], official_segs=[0, 1])
    check(t['qpf_blend'][:2] == [88.0, 88.0] and t['qpf_warn'][0] == 88.0 and t['qpf_blend'][2] < 10, '官方真實數值（颱風格點）那幾段直接採用')
t, d = one({**low, 'cma': 200, 'icon': 200})
check(t['qpf_blend'][0] == 5 and d['blend']['skip'][:2] == ['cma', 'icon'], '排除名單的模式不進融合，並列在 skip')
t, d = one({'ecmwf': 7}); check(t['qpf_blend'][0] == t['qpf_warn'][0] == t['qpf_hi'][0] == 7, '只剩一個成員 → 直接用它')
t, d = one({'ecmwf': 7}, 4); t['qpf_ecmwf'] = []; FL.finalize(d, Z1, datetime(2026, 12, 25, 5))
check(t['qpf_blend'][0] == 7 and d['blend']['mix']['山區'][0] == {}, '沒有任何成員 → 退回基準序列')

print('③ 缺資料不等於沒下雨')
TW = lambda **k: [{'county': 'A', 'township': 'a', 'lat': 24, 'lng': 121, 'stations': [{'name': '甲', 'lat': 24.0, 'lng': 121.0}], **k}]
now = datetime(2026, 12, 25, 14, 20)
H = lambda **k: {'hours': sorted(f'2026-12-25T{h[1:]}' for h in k), 'cwa': {f'2026-12-25T{h[1:]}': {'甲': v} for h, v in k.items()}}
ev = lambda tw, h=None, r=None: tuple(bool(x[0]) for x in FL.rain_evidence(tw, h, r, now))
check(ev(TW()) == (False, False), '沒有逐時實測、也沒有當日累積 → 無從判定，不剔除')
check(ev(TW(daily_rain=[0.5])) == (True, False) and ev(TW(daily_rain=[3.0])) == (False, False), '有當日累積可佐證：0.5 mm 算無雨、3 mm 不算')
check(ev(TW(), H(h12=0, h13=0, h14=0)) == (True, False) and ev(TW(), H(h12=0, h13=0, h14=2)) == (False, False), '三小時實測齊全才算；最近一小時（T14）有雨就不算')
check(ev(TW(), H(h12=0, h13=0)) == (False, False), '三小時缺一小時、又沒有當日累積 → 不判定')
R1 = {'radar_qpf_time': '2026-12-25T14:10:00+08:00', 'townships': {'Aa': 3.0}}
check(ev(TW(daily_rain=[0]), None, R1) == (False, True), '雷達估計 1 mm 以上 → 不算無雨')
check(ev(TW(daily_rain=[0]), None, {**R1, 'radar_qpf_time': '2026-12-25T12:00:00+08:00'}) == (True, False), '過期的雷達不採用')
t, d = one({**low, 'mf': 60}); wet = t['qpf_blend'][:4]; t['daily_rain'] = [0, 0]; FL.finalize(d, Z1, datetime(2026, 12, 25, 5, 21))
check(t['qpf_blend'][:2] == [5.0, 5.0] and t['qpf_blend'][2:4] == wet[2:4], f'實測無雨、孤例報 60 → 只有目前與下一段剔除（{wet[0]} → {t["qpf_blend"][0]}），之後照舊')

print('④ 不像真實預報的模式')
rd = lambda p: json.load(open(os.path.join(HERE, p), encoding='utf-8'))['townships']
r, f = FL.synthetic(rd('fixtures/real_monsoon_20261214.json')), FL.synthetic(rd('fixture_fabricated_20261011.json'))
check(not r, f"12/14 東北季風小雨的真實資料一個都不判（判出：{'、'.join(r) or '無'}）")
check({'cma', 'gem', 'icon', 'kma'} <= set(f), f"10/11 的假資料照樣抓到（{'、'.join(sorted(f))}）")
T = [{'county': 'A', 'township': str(i), 'qpf_ecmwf': [3.0] * 8, 'qpf_gfs': [2.0] * 8, 'qpf_gc': [0.0] * 8} for i in range(60)]
check(FL.drop_dead(T) == ['gc'] and T[0]['qpf_gc'] == [] and FL.drop_dead([{**t, 'qpf_ecmwf': [0.0] * 8, 'qpf_gfs': [0.0] * 8, 'qpf_gc': [0.0] * 8} for t in T]) == [], '別人有雨、它全臺全時段是 0 → 視為無資料；大家都是 0 就是真的不下雨')

print('⑤ 時間定義')
check(FL._hkeys(now, 2) == ['2026-12-25T13', '2026-12-25T14'], '14:20 往前兩小時（12–13、13–14 時）＝鍵 T13、T14')
raw = [float(i) for i in range(48)]                                 # 時刻 i 的值＝前一小時的累積
s, mx, hr, _ = FR._om_segments(FR._om_slots(raw))
check(s[0] == sum(range(1, 7)) and s[6] == sum(range(37, 43)) and hr[0] == 1.0 and s[7] is None, '00–06 時＝時刻 01…06 的和；序列最後一小時沒有值就留空')
rows = {'hourly': {'precipitation': raw}}
real = FR.om_request; FR.om_request = lambda *a, **k: ([rows], '')
try: got = FR._om_bulk([{'lat': 24, 'lng': 121}], ['ecmwf_ifs'], days=2)
finally: FR.om_request = real
check(got[0][1]['ecmwf_ifs'][:3] == [1.0, 2.0, 3.0] and len(got[0][1]['ecmwf_ifs']) == 48, '讀進來的當下就對齊，後面的 6 小時段、逐時、昨日回算用同一個時間定義')
ser = {'hours': ['2026-12-24T00', '2026-12-24T01', '2026-12-25T00', '2026-12-25T01'], 'cwa': {'2026-12-24T00': {'甲': 99}, '2026-12-24T01': {'甲': 3}, '2026-12-25T00': {'甲': 7}, '2026-12-25T01': {'甲': 88}}}
check(FR._obs_max_hourly_yday(ser, ['甲'], now) == 7.0, '昨日最大時雨量＝昨天 T01 到今天 T00')

print('⑥ 觀測接管')
def now_of(h, r, n=now, gen='2026-12-25T13:25:00', **k):
    t = {'county': 'A', 'township': 'a', 'lat': 24, 'lng': 121, 'daily_rain': [9.0], 'stations': [{'name': '甲', 'lat': 24.0, 'lng': 121.0}, {'name': '乙', 'lat': 24.1, 'lng': 121.0}],
         **{'qpf_' + m: [6.0] * 64 for m in ('ecmwf', 'gfs', 'jma', 'aifs')}}
    return FL.nowcast({'generated_at': gen, 'townships': [t], 'adaptive_blend': {}, 'model_skill': {}, 'blend': {'skip': ['cma', 'icon']}}, {'Aa': '平地'}, n, h, r)
h2 = {'hours': ['2026-12-25T12', '2026-12-25T13', '2026-12-25T14'], 'cwa': {'2026-12-25T12': {'甲': 50, '乙': 50}, '2026-12-25T13': {'甲': 10, '乙': 2}, '2026-12-25T14': {'甲': 4, '乙': 0}}}
x = now_of(h2, R1); v = x['t']['Aa']
check((x['seg'], x['hours'], x['date']) == (2, 2, '2026-12-25') and v[4:] == [8, 14, 3], f'14:20：已過 2 小時的實測平均 8、最大 14（不含 11–12 時的 50），雷達 3')
check(v[0] == 8 + 3 + 3 and v[1] == 14 + 3 + 3, f'量 {v[0]}＝實測平均 8＋雷達 3＋預報 3 小時 3；警戒 {v[1]}＝實測最大 14＋3＋3')
check(v[2] == 6 and v[3] == 6, '下一段照預報')
v = now_of({**h2, 'cwa': {k: q for k, q in h2['cwa'].items() if k != '2026-12-25T13'}}, R1)['t']['Aa']
check(v[4] is None and v[0] == 2 + 3 + 3, '已過的小時缺一小時 → 整段不用實測')
v = now_of(None, {**R1, 'radar_qpf_time': '2026-12-25T12:30:00+08:00'})['t']['Aa']; check(v[0] == 6 and v[6] is None, '沒有實測、雷達過期 → 就是原本的預報')
check(now_of(h2, R1, datetime(2026, 12, 26, 0, 3)) is None, '跨日後 data.json 還是昨天的 → 不寫')
v = now_of(h2, R1, datetime(2026, 12, 25, 12, 5))['t']['Aa']; check(v[4] is None and v[0] == 6, '剛進入新的一段（已過 0 小時）→ 沒有實測可接')

print('⑦ 測站歸屬')
tw = [{'county': 'A', 'township': 'a', 'stations': [{'name': '共用s', 'lat': 24.0, 'lng': 121.0}, {'name': '同名', 'lat': 24.0, 'lng': 121.0}]},
      {'county': 'A', 'township': 'b', 'stations': [{'name': '共用s', 'lat': None, 'lng': None}]},
      {'county': 'B', 'township': 'c', 'stations': [{'name': '同名', 'lat': 23.0, 'lng': 120.5}]}]
_, m = FL.town_hours(tw, {'cwa': {'T': {'共用': 5.0, '同名': 9.0}}}, ['T'])
check(m[0, 0] == 5 and m[1, 0] == 5 and np.isnan(m[2, 0]), '同一站是兩個鄉鎮的代表站 → 兩邊都有；同名不同地 → 不用')
z = FL.town_series(tw, {'hours': ['T'], 'cwa': {'T': {'共用': 5.0}}}); check(z == {'hours': ['T'], 'max': {'Aa': [5], 'Ab': [5]}}, '逐時序列檔只留有值的鄉鎮')
AS = {'S1': {'name': '貴子坑', 'lat': 25.14, 'lng': 121.49, 'alt': 30}, 'S2': {'name': '貴子坑', 'lat': 23.0, 'lng': 120.3}, 'S3': {'name': '淡水', 'lat': 25.17, 'lng': 121.44}}
ex = [{'name': '貴子坑tp', 'alert_val': 500}, {'name': '查無此站', 'alert_val': 500}]
for nm, ob in (('一般', {'stations': ['S3'], 'station_daily': {'S3': [1.0] * 15}}), ('鄉鎮內沒有任何測站', {})):
    a, b = FR.enrich_stations_with_etr2(ex, ob, AS, 500, (25.18, 121.44), lambda s: [24.0] * 15 if s == 'S1' else [0.0] * 15)
    check(a['sid'] == 'S1' and a['daily_rain'][0] == 24.0 and a['lat'] == 25.14, f'{nm}：代表站在鄰近鄉鎮 → 取最近的同名站（24 mm，不是 0）')
    check(b['sid'] == '' and b['daily_rain'] == [], f'{nm}：真的對不到站 → 日雨量留空，不補 0')

print('⑧ 回看快照')
tmp = tempfile.mkdtemp(); md = os.path.join(tmp, 'maps'); TPE = timezone(timedelta(hours=8))
c = json.load(gzip.open(os.path.join(HERE, 'fixtures', 'blend_golden.json.gz')))[1]; exp = c.pop('expect')
cwd = os.getcwd(); os.chdir(HERE)
try:
    t5 = datetime(2026, 11, 13, 5, 25, tzinfo=TPE)
    FR.archive_map_snapshot(copy.deepcopy(c), t5, md)
    FR.archive_map_snapshot(copy.deepcopy(c), t5 + timedelta(days=1), md)
    with open(os.path.join(md, '2026111405.json.gz'), 'wb') as f: f.write(b'broken')
    n = FR.archive_maps_finish(t5, md); s = json.load(gzip.open(os.path.join(md, '2026111305.json.gz')))
    e = exp[FL.town_key(s['townships'][0])]
    check(n == 1 and np.nanmax(np.abs(arr(s['townships'][0]['qpf_warn']) - arr(e['w']))) <= .1001, '舊快照補上成品，數字等於當時網頁顯示的')
    check(open(os.path.join(md, '2026111405.json.gz'), 'rb').read() == b'broken', '讀不出來的檔保留原樣')
    ix = json.load(open(os.path.join(md, 'index.json'), encoding='utf-8'))['maps']
    os.utime(os.path.join(md, '2026111305.json.gz'), (1, 1)); FR.archive_maps_finish(t5, md)
    check(ix['2026111305'].get('blend') == 1 and os.path.getmtime(os.path.join(md, '2026111305.json.gz')) == 1, '補過的下一輪不再重做')
    t, d = one({**low, 'mf': 60}); t['daily_rain'] = [0, 0]; t['county'], t['township'] = '宜蘭縣', '大同鄉'
    FL.finalize(d, {'宜蘭縣大同鄉': '山區'}, datetime(2026, 12, 25, 5, 21)); t2 = copy.deepcopy(t); t2['township'] = '南澳鄉'; t2['qpf_mf'] = [5.0] * 64; d['townships'].append(t2)
    FL.finalize(d, ZN, datetime(2026, 12, 25, 5, 21)); x = FR._formosa_extra(d, datetime(2026, 12, 25, 5, 25, tzinfo=TPE))['qpf_formosa']
    check(x[0] is not None and x[0][0] > 5 and x[1] is None, '校驗用的版本不含實測剔除；和畫面值相同的鄉鎮不重複存')
    FR.archive_map_snapshot(d, datetime(2026, 12, 25, 5, 25, tzinfo=TPE), md, extra={'qpf_formosa': x})
    sn = FL.Snapshots(md, ZN); sn.dates = ['2026-12-25']; d['blend_lead'] = {'v': FL.BLEND_V}
    T5 = json.load(gzip.open(os.path.join(md, '2026122505.json.gz')))['townships']
    check('qpf_formosa' in T5[0] and 'qpf_formosa' not in T5[1], '快照只在需要時多存一份')
finally:
    os.chdir(cwd); shutil.rmtree(tmp)

print('⑨ 排程')
y = open(os.path.join(HERE, '.github/workflows/update_qpesums.yml'), encoding='utf-8').read()
check('requests numpy' in y and 'git add formosa_now.json' in y and 'git add rain_town.json' in y, '10 分鐘排程：裝 numpy、兩個新檔都會存回')
y = open(os.path.join(HERE, '.github/workflows/update_rainfall.yml'), encoding='utf-8').read()
check("paths: ['fetch_rainfall.py', 'formosa_lead.py']" in y, '上傳新的後端程式後主排程馬上跑一次')
src = open(os.path.join(HERE, 'fetch_rainfall.py'), encoding='utf-8').read()
check(src.index('FL.prepare(output') < src.index('FL.finalize(output') < src.index("_abort.append(f\"FORMOSA 成品只有"), '順序：地形倍率 → 成品 → 成品沒算出來就保留前一輪')

print(f"\n{'全部通過' if not bad else str(len(bad)) + ' 項失敗'}")
sys.exit(1 if bad else 0)
