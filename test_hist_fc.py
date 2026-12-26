#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""歷史預報補抓與系集留存：時間定義、額度、缺模式、斷點續抓（用假的上游，不連網）。"""
import json, os, tempfile
os.environ.setdefault('CWA_API_KEY', 'dummy')
from datetime import datetime, timedelta
import numpy as np
import hist_fc as H
import fetch_rainfall as F

fails = []
def ok(c, m):
    print(('  OK  ' if c else '  !!  ') + m)
    if not c: fails.append(m)

T = {'甲縣甲鄉': [24.61, 121.62], '乙縣乙鄉': [23.08, 120.79], '丙縣丙鄉': [23.11, 120.71]}
CALLS = []
class R:
    def __init__(s, x, code=200): s.x, s.status_code, s.text = x, code, 'err'
    def json(s): return s.x
    def raise_for_status(s): pass

def rain(m, t, lead=0):          # 每小時雨量＝模式名長度＋日期/100＋提前天數：日雨量好驗算
    return len(m) + (t - timedelta(hours=1)).day / 100 + lead

def fake(url, params, timeout, missing=(), limit=None):
    CALLS.append((url, params))
    if limit and len(CALLS) > limit: return R(None, 429)
    n, ms = len(params['latitude'].split(',')), params['models'].split(',')
    if any(m in missing for m in ms): return R(None, 400)
    out = []
    for i in range(n):
        if url == H.ENSEMBLE:
            days = [H.add('2026-12-26', k) for k in range(params['forecast_days'])]
            d = {'time': days}
            for m, c in H.ENS_MODELS.values():
                for q in range(c):
                    d[f'precipitation_sum_{m}' if q == 0 else f'precipitation_sum_member{q:02d}_{m}'] = [float(q + k) for k in range(len(days))]
            out.append({'daily': d}); continue
        if url == H.SINGLE:
            t0 = datetime.strptime(params['run'], '%Y-%m-%dT%H:%M') + timedelta(hours=8); hrs = params['forecast_days'] * 24
        else:
            t0 = datetime.strptime(params['start_date'], '%Y-%m-%d'); hrs = 24 * ((datetime.strptime(params['end_date'], '%Y-%m-%d') - t0).days + 1)
        ts = [t0 + timedelta(hours=k) for k in range(hrs)]
        h = {'time': [t.strftime('%Y-%m-%dT%H:%M') for t in ts]}
        for m in ms:
            for v in params['hourly'].split(','):
                lead = int(v[-1]) if v[-1].isdigit() else 0
                a = [10.0 if v.startswith('wind_speed') else 240.0 if v.startswith('wind_dir') else rain(m, t, lead) for t in ts]
                if url == H.SINGLE:
                    a[0] = None
                    if m == 'ukmo_seamless': a[24 * 6:] = [None] * (hrs - 24 * 6)      # 預報長度較短的模式
                h[v if len(ms) == 1 else f'{v}_{m}'] = a
        out.append({'hourly': h})
    return R(out[0] if n == 1 else out)

tmp = tempfile.mkdtemp()
H.HIST, H.ENS = os.path.join(tmp, 'hist'), os.path.join(tmp, 'ens')
os.makedirs(H.HIST)
json.dump(T, open(os.path.join(H.HIST, 'towns.json'), 'w', encoding='utf-8'), ensure_ascii=False)
clk = [0.0]
quiet = lambda s: clk.__setitem__(0, clk[0] + s)
cl = lambda **k: H.Client({}, lambda u, params, timeout: fake(u, params, timeout, **k), quiet, lambda: clk[0])
P = list(T.values())

print('── A 時間定義 ──')
ts = ['2026-12-19T' + f'{h:02d}:00' for h in range(24)] + ['2026-12-20T00:00']
ok(H.day_sums(ts, [100] + [1] * 24) == {'2026-12-19': 24}, '00:00 那一筆屬於前一天；日雨量＝01 時到隔日 00 時共 24 筆')
ok(H.day_sums(ts, [0] + [1] * 23 + [None]) == {}, '缺一小時就不算那一天，不當成 0')
ok({k: v for k, v in H.MODELS.items()} == {k: v for k, v in F.OM_TAG.items() if k in H.MODELS} and
   set(H.MODELS) == set(F.OM_TAG) - {'kma', 'bom'}, '模式名稱和 FORMOSA 每小時用的相同')

print('── B 單一報次 ──')
m, a = H.single(cl(), P, '2026-07-10')
ok(CALLS[-1][1]['run'] == '2026-07-09T12:00', '7/10 05:30 發報 → 用 7/9 12Z 那一報')
g = m.index('gfs')
ok(abs(a[g, 0, 1] - 24 * (len('gfs_seamless') + .10)) < 1e-6 and abs(a[g, 14, 2] - 24 * (len('gfs_seamless') + .24)) < 1e-6, '第 1 天是 7/10、第 15 天是 7/24，鄉鎮順序正確')
ok(np.isnan(a[m.index('ukmo'), 7:]).all() and np.isfinite(a[m.index('ukmo'), :5]).all(), '預報長度較短的模式，後面留空')
m2, _ = H.single(cl(missing=('ncep_aigfs025',)), P, '2026-07-10')
ok('aigfs' not in m2 and len(m2) == len(H.MODELS) - 1, '那天沒有的模式略過，其他照抓')

print('── C 歷次預報 ──')
d, m, a = H.previous(cl(), P, '2024-07-20', '2024-07-25')
ok(d[0] == '2024-07-20' and d[-1] == '2024-07-25' and a.shape == (6, len(H.PREV_MODELS), 7, 3), f'形狀 {a.shape}')
ok(abs(a[5, m.index('jma'), 2, 1] - 24 * (len('jma_seamless') + .25 + 3)) < 1e-6, '7/25 提前 3 天的值放在對的位置')

print('── D 系集 ──')
f, G, e = H.ensemble(cl(), P)
ok(f == '2026-12-26' and len(G) == 2 and sum(x.shape[1] for x in e.values()) == 228, '五套 228 個成員，同一格點只抓一次')
ok(abs(H.dec(e['wn2'])[0, 63, 2] - 65) < 1.5, '成員與日期的位置正確（編碼誤差在 1 mm 上下）')
x = np.array([0, .3, 5, 10, 50, 100, 200, 500, 900.]); y = H.dec(H.enc(x))
ok((abs(y - x) <= .13 * np.sqrt(x) + .02).all() and np.isnan(H.dec(H.enc(np.array([np.nan]))))[0], f'編碼誤差 {np.round(abs(y - x), 1).tolist()}')

print('── E 控速與額度 ──')
clk[0] = 0; c = cl(); t0 = clk[0]
for _ in range(4): c.get(H.SINGLE, {**H._loc(P), 'hourly': 'precipitation', 'models': 'gfs_seamless', 'run': '2026-07-09T12:00', 'forecast_days': 1}, 400)
ok(clk[0] >= 180, '每分鐘不超過上限：4 次各 400 的請求至少拉開 3 分鐘')
try: H.Client({'day': datetime.now(H.timezone.utc).strftime('%Y-%m-%d'), 'spent': 7900}, fake).get(H.SINGLE, {}, 200); ok(False, '')
except H.Quota: ok(True, '超過每日額度就不送出')

print('── G 風場與水氣 ──')
m, x = H.wx_single(cl(), '2026-07-10'); c = CALLS[-1][1]
ok(c['run'] == '2026-07-09T12:00' and c['wind_speed_unit'] == 'ms' and x.shape == (2, 15, 10, 8), f'和雨量用同一報；形狀 {x.shape}')
u, v = x[0, 3, 0, :2]
ok(abs(u - 8.66) < .01 and abs(v - 5.0) < .01, '西南西風 240° 10 m/s → 東向 8.66、北向 5.0（風向是「從哪裡吹來」）')
h = {'time': [f'2026-07-10T{k:02d}:00' for k in range(24)]}
for q in H.WX_RAW: h[q + '_m'] = [10.0] * 24
h['wind_direction_850hPa_m'] = [350.0, 10.0] * 12; h['cape_m'] = [0.0] * 23 + [2000.0]; h['relative_humidity_700hPa_m'] = [80.0] * 10 + [None] * 14
y = dict(zip(H.WX_COLS, H.wx_days(h, 'm', ['2026-07-10'])[0]))
ok(abs(y['u850']) < 1e-9 and abs(y['v850'] + 9.848) < .01, '350° 和 10° 平均是北風，不是 180° 南風')
ok(y['cape'] == 2000 and np.isnan(y['rh700']), 'CAPE 取日最大；當天資料不足 18 小時就不算')
m, x = H.wx_month(cl(), '2024-07-01', '2024-07-31')
ok(x.shape == (2, 31, 10, 8) and CALLS[-1][0] == H.PAST, '2024 年起逐月補實際天氣')
q = H.todo(today='2026-12-26'); k = [z[0] for z in q]
ok([z for z in q if z[0] == 'w'][0][1] == '2026-12-25' and [z for z in q if z[0] == 'a'][0] == ('a', '2026-11-01', '2026-11-30') and k.index('w') > k.index('s') and k.index('p') > max(i for i, z in enumerate(k) if z == 'a'),
   '順序：單一報次 → 風場 → 歷次預報')
ok(len([z for z in q if z[0] == 'a']) == 35, f"2024-01 至 2026-11 共 {len([z for z in q if z[0] == 'a'])} 個月")

print('── F 整輪執行 ──')
H.points()
run = lambda t, **k: H.main((), lambda u, params, timeout: fake(u, params, timeout, **k), quiet, t, lambda: clk[0])
H.check = lambda: {}
H.RUN_MAX = 60                    # 3 個點的請求很便宜，把每輪上限調小才看得出「分批」
night = datetime(2026, 12, 26, 23, 23, tzinfo=H.TPE)
q0 = len(H.todo()); run(night); S = json.load(open(os.path.join(H.HIST, 'state.json')))
got = [x for x in os.listdir(os.path.join(H.HIST, 's'))]
ok('20261219.npz' in got and '20261212.npz' in got and S['left'] < q0, f'先抓兩天核對用的，再由近到遠（本輪 {len(got)} 批，餘 {S["left"]}）')
ok(os.path.exists(H.ens_path('2026-12-26')), '系集當天還沒存 → 補存')
n = len(CALLS); run(datetime(2026, 12, 26, 14, 23, tzinfo=H.TPE))
ok(len(CALLS) == n, '白天：系集已存、歷史預報不在執行時段 → 完全不連線')
CALLS.clear(); s = json.load(open(os.path.join(H.HIST, 'state.json'))); s['spent'] = 0; json.dump(s, open(os.path.join(H.HIST, 'state.json'), 'w'))
left = len(H.todo()); run(night, limit=1)
ok(left - len(H.todo()) <= 1 and not json.load(open(os.path.join(H.HIST, 'state.json'))).get('blocked'), '被限流 → 停下來，下一輪從沒抓完的地方繼續')
z = np.load(os.path.join(H.HIST, 's', '20261219.npz'))
ok(z['mm'].dtype == np.uint16 and z['mm'].shape == (len(H.MODELS), 15, 3), '檔案格式')
real, H.todo = H.todo, lambda skip=(), today=None: [q for q in [('w', '2026-12-25', '2026-12-25'), ('a', '2026-11-01', '2026-11-30')] if H.key(q) not in skip and not os.path.exists(H.PATH[q[0]](q[1]))]
run(night); H.todo = real
z = np.load(H.w_path('2026-12-25'))
ok(z['v'].tolist() == list(H.WX_COLS) and z['x'].dtype == np.float16 and os.path.exists(H.a_path('2026-11-01')), '風場存檔格式')
print('── H 上游不穩 ──')
seq = []
class T(R):
    text = ''
def flaky(url, params, timeout):
    x = seq.pop(0) if seq else 200
    if x == 'x': raise ConnectionError('timed out')
    if x == 200: return fake(url, params, timeout)
    q = T(None, x); q.text = 'Minutely API request limit exceeded' if x == 429 else 'Daily API request limit exceeded' if x == 4290 else ''; q.status_code = 429 if x == 4290 else x; return q
C = lambda: H.Client({}, flaky, quiet, lambda: clk[0])
seq[:] = ['x', 502, 429]; a = clk[0]; ok(H.wx_single(C(), '2026-07-10') is not None and clk[0] - a >= 100, '逾時、5xx、每分鐘限流：等一下再試，最後抓到')
seq[:] = [4290]
try: H.wx_single(C(), '2026-07-10'); ok(False, '')
except H.Quota: ok(not seq, '每日限流：立刻停，不重試')
real, H.todo = H.todo, lambda skip=(), today=None: [q for q in [('w', '2026-12-24', '2026-12-24'), ('w', '2026-12-23', '2026-12-23'), ('a', '2026-10-01', '2026-10-31')] if H.key(q) not in skip and not os.path.exists(H.PATH[q[0]](q[1]))]
CALLS.clear()
def half(url, params, timeout):
    if url == H.SINGLE: CALLS.append((url, params)); raise ConnectionError('x')
    return fake(url, params, timeout)
H.RUN_MAX = 2600; H.main((), half, quiet, night, lambda: clk[0]); H.todo = real
ok(sum(c[0] == H.SINGLE for c in CALLS) == 4 and os.path.exists(H.a_path('2026-10-01')) and not json.load(open(os.path.join(H.HIST, 'state.json'))).get('skip', {}).get('w2026-12-24'), '一個來源連不上（試 4 次）→ 改抓別的來源，也不會被記成「沒有資料」')
open(os.path.join(tmp, 'hist_stop'), 'w').close(); H.HERE = tmp; CALLS.clear(); run(night)
ok(not CALLS, '放 hist_stop → 停用')
print('\n' + ('全過' if not fails else f'FAIL {len(fails)}：{fails}'))
raise SystemExit(bool(fails))
