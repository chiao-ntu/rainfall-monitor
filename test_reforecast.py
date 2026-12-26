#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""20 年再預報與颱風路徑：GRIB2 解碼、日界線、索引抓取、斷點續抓（自己編一份全球 GRIB2，不連網）。"""
import gzip, io, json, os, tempfile, zipfile
os.environ.setdefault('CWA_API_KEY', 'dummy')
from datetime import datetime
import numpy as np
try:
    import eccodes as ec
except ImportError:
    print('略過：這個環境沒有 eccodes'); raise SystemExit(0)
import reforecast as G
import hist_fc as H

fails = []
def ok(c, m):
    print(('  OK  ' if c else '  !!  ') + m)
    if not c: fails.append(m)

LA, LO = np.meshgrid(np.linspace(90, -90, 721), np.arange(0, 360, .25), indexing='ij')
def grib(v, a, b, cat=1, num=8):
    h = ec.codes_grib_new_from_samples('regular_ll_sfc_grib2')
    for k, x in dict(Ni=1440, Nj=721, latitudeOfFirstGridPointInDegrees=90, latitudeOfLastGridPointInDegrees=-90, longitudeOfFirstGridPointInDegrees=0,
                     longitudeOfLastGridPointInDegrees=359.75, iDirectionIncrementInDegrees=.25, jDirectionIncrementInDegrees=.25, productDefinitionTemplateNumber=8 if a != b else 0,
                     discipline=0, parameterCategory=cat, parameterNumber=num, bitsPerValue=16).items(): ec.codes_set(h, k, x)
    if a != b: ec.codes_set(h, 'stepRange', f'{a}-{b}')
    else: ec.codes_set(h, 'step', b)
    ec.codes_set_values(h, np.asarray(v, float).ravel()); m = ec.codes_get_message(h); ec.codes_release(h); return m

#  雨強（mm/時）＝1 + 緯度/100 + 經度/1000，第 42 小時起加倍
base = 1 + LA / 100 + LO / 1000
cum = lambda h: min(h, 42) + 2 * max(0, h - 42)
def rain(every3=False):
    out = b''
    for h in range(3, 241, 3):
        a = h - 3 if every3 or h % 6 else h - 6
        out += grib(base * (cum(h) - cum(a)), a, h)
    return out
RAIN = rain()
def lev(var, f):
    b, ix, n = b'', [], 0
    for h in range(12, 241, 12):
        for L in (['850 mb', '700 mb'] if var != 'PWAT' else ['entire atmosphere (considered as a single layer)']):
            m = grib(np.full(LA.shape, f(h) + (0 if L != '700 mb' else 99)), h, h); n += 1
            ix.append(f'{n}:{len(b)}:d=2009080500:{var}:{L}:{h} hour fcst:ENS=low-res ctl'); b += m
    return b, ('\n'.join(ix) + '\n').encode()
WIND = {'ugrd_pres': lev('UGRD', lambda h: 10 + h / 100), 'vgrd_pres': lev('VGRD', lambda h: -5), 'pwat_eatm': lev('PWAT', lambda h: 60)}
BST = ''.join(f"66666 {y:02d}{k:02d}  002 {k:04d} {y:02d}{k:02d} 0 6               MORAKOT              20100101\n{y:02d}080{k % 9 + 1}06 002 5 236 1217  955     075     00000 0000 30270 0190 \n{y:02d}080{k % 9 + 1}12 002 2 240 1210  998             \n" for y in (98, 99, 0, 9, 24) for k in range(1, 70))
CALLS = []
class R:
    def __init__(s, c, code=200): s.content, s.status_code = c, code
def web(url, headers, timeout, gone=(), down=False):
    CALLS.append((url, headers.get('Range')))
    if down: raise ConnectionError('x')
    if url == G.JMA:
        f = io.BytesIO(); z = zipfile.ZipFile(f, 'w'); z.writestr('bst_all.txt', BST); z.close(); return R(f.getvalue())
    if any(g in url for g in gone): return R(b'', 404)
    if 'apcp' in url: return R(RAIN)
    v = next(k for k in WIND if k in url)
    if url.endswith('.idx'): return R(WIND[v][1])
    a, b = headers['Range'][6:].split('-'); return R(WIND[v][0][int(a):int(b) + 1 if b else None], 206)

print('── A 解碼與日界線 ──')
net = G.Net(web)
r = G.rain_member(net, '20090805', 'c00')
i, j = 9, 6                                              # 24.0N, 121.0E
x = 1 + 24.0 / 100 + 121.0 / 1000
ok(r.shape == (9, 16, 13) and abs(G.LAT[i] - 24) < 1e-9 and abs(G.LON[j] - 121) < 1e-9, f'裁切範圍 {G.LAT[0]}–{G.LAT[-1]}N、{G.LON[0]}–{G.LON[-1]}E')
ok(abs(r[0, i, j] - 24 * x) < .05 and abs(r[1, i, j] - 46 * x) < .05 and abs(r[8, i, j] - 48 * x) < .05, f'第 1 天＝第 16–40 小時（臺灣 00–24 時）：{r[0, i, j]:.1f} mm；第 2 天 {r[1, i, j]:.1f} mm')
keep, RAIN = RAIN, rain(True)
ok(abs(G.rain_member(net, '20090805', 'c00') - r).max() < .05, '來源若改成每 3 小時各自累積，結果相同')
RAIN = keep[:len(keep) // 2]
try: G.rain_member(net, '20090805', 'c00'); ok(False, '')
except (KeyError, ValueError): ok(True, '檔案不完整就丟錯，不會少算')
RAIN = keep; CALLS.clear()
w = G.wind(net, '20090805')
ok(w.shape == (9, 10, 3) and abs(w[0, 0, 0] - (10 + .30)) < .01 and abs(w[0, 0, 1] + 5) < .01 and abs(w[0, 0, 2] - 60) < .05, '850 hPa 風與可降水量：只取 850 hPa，08 時與 20 時平均')
ok(len([c for c in CALLS if c[1]]) == 18 * 3 and all(c[1] or c[0].endswith('.idx') for c in CALLS), '風場檔 470 MB，只抓需要的 54 小段')

print('── B 颱風路徑 ──')
T = G.parse_track(BST); t = [z for z in T if z[0] == '0901'][0]
ok(len(T) == 345 and t[1] == 'MORAKOT' and t[2][0] == (datetime(2009, 8, 2, 6), 23.6, 121.7, 955, 75) and t[2][1][4] == 0, f'{t[2][0]}')
tmp = tempfile.mkdtemp(); G.DIR, G.BST, G.HERE = os.path.join(tmp, 'g'), os.path.join(tmp, 'obs', 'bst.txt.gz'), tmp
now = datetime(2026, 12, 26, 23, tzinfo=G.TPE)
ok(G.best_track(net, now) and len(G.parse_track(gzip.open(G.BST, 'rt').read())) == 207 and not G.best_track(net, now), '只留 2000 年起；30 天內不重抓')

print('── C 分旬、斷點續抓 ──')
m = G.months()
ok(m[:4] == ['2019081', '2019082', '2019083', '2019071'] and len(m) == len(set(m)) == 720 and all(4 < int(k[4:6]) < 11 for k in m[:360]) and [len(G.dekad(k)) for k in ('2019081', '2019082', '2019083', '2009063')] == [10, 10, 11, 10], '先 2019 年 8 月；20 個汛期 360 旬補完，再補東北季風季 360 旬')
G.dekad = lambda k, f=G.dekad: f(k)[:2]; G.RUN_SEC = 0
G.main((), lambda *a, **k: web(*a, gone=('20190802', ), **k) if '20190802' not in a[0] or 'p03' in a[0] else web(*a, **k), now)
z = np.load(G.path('2019081')); q = H.dec(z['r'])
ok(q.shape == (2, 5, 9, 16, 13) and np.isnan(q[1, 3]).all() and np.isfinite(q[1, 2]).all() and abs(q[0, 0, 0, i, j] - 24 * x) < 1.5 and z['w'].dtype == np.float16, f'存檔格式；缺檔的成員留空（{os.path.getsize(G.path("2019081")) // 1024} KB）')
ok(not os.path.exists(G.path('2019082')), '時間用完就停，下一輪接著下一旬')
for _ in range(3): G.main((), lambda *a, **k: web(*a, down=True, **k), now)
n = len(CALLS); G.main((), web, now); ok(len(CALLS) == n and json.load(open(os.path.join(G.DIR, 'state.json')))['until'] == '2026-12-29', '連續 3 輪連不上 → 停 3 天')
open(os.path.join(tmp, 'reforecast_stop'), 'w').close(); G.main((), web, datetime(2027, 1, 9, tzinfo=G.TPE)); ok(len(CALLS) == n, '放 reforecast_stop → 停用')
print('\n' + ('全過' if not fails else f'FAIL {len(fails)}：{fails}'))
raise SystemExit(bool(fails))
