"""氣象署 WRF 3 公里讀取（cwa_wrf.py，2026-12-25）

  ① 只用 Range 讀需要的那幾段：總下載量遠小於整檔
  ② 欄位位置在各檔不同（白天多了輻射欄位）也找得到降水；24 位元與 16 位元壓縮都解得開
  ③ 起報 20 時、分段對到臺灣時間 6 小時段；起報前與 84 小時後留空，不補 0
  ④ 累積值與分段值兩種存法結果相同
  ⑤ 同一報不重抓；檔案更新到一半、格式不符、連線失敗時只略過，不拋錯
執行：python3 test_cwa_wrf.py
"""
import json, os, struct, sys, tempfile
from datetime import datetime
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cwa_wrf as W

FAILS = []
def check(ok, m):
    print(('  OK  ' if ok else '  FAIL ') + m)
    if not ok: FAILS.append(m)

NX, NY = 400, 420
s4 = lambda v: struct.pack('>I', abs(int(v)) | (0x80000000 if v < 0 else 0))
def msg(cat, num, h, val, bits=16, span=None, ref=(2026, 12, 24, 12)):
    v = np.asarray(val, float).ravel(); R = float(v.min()); E = 0
    top = v.max() - R
    if top > 0:
        E = int(np.ceil(np.log2(top / (2 ** bits - 1))))
        x = np.rint((v - R) / 2.0 ** E).astype(np.uint64)
        d = b''.join([]) if bits == 0 else (np.stack([(x >> (8 * (bits // 8 - 1 - a))) & 255 for a in range(bits // 8)], 1).astype('u1').tobytes())
    else:
        bits, d = 0, b''
    sec = lambda n, b: struct.pack('>IB', len(b) + 5, n) + b
    s1 = sec(1, struct.pack('>HHBBBHBBBBBBB', 135, 0, 2, 1, 1, ref[0], ref[1], ref[2], ref[3], 0, 0, 0, 1))
    g = b'\x00' + struct.pack('>I', NX * NY) + b'\0\0' + struct.pack('>H', 30) + b'\x06' + b'\xff' * 15 + struct.pack('>II', NX, NY) \
        + s4(19e6) + s4(116e6) + b'\x00' + s4(10e6) + s4(120e6) + struct.pack('>II', 3000000, 3000000) + b'\x00\x40' + s4(10e6) + s4(40e6) + s4(-90e6) + s4(0)
    p = struct.pack('>HHBBBBBHBB', 0, 8 if span else 0, cat, num, 2, 0, 0, 0, 0, 1) + s4(h - (span or 0)) + b'\x01\0\0\0\0\0\xff\0\0\0\0\0'
    p = p[:29]
    if span: p += struct.pack('>HBBBBBBI', 2026, 12, 25, 0, 0, 0, 1, 0) + struct.pack('>BBBI', 1, 2, 1, span) + b'\x01' + b'\0' * 4
    s = s1 + sec(3, g) + sec(4, p) + sec(5, struct.pack('>IHf', NX * NY, 0, R) + struct.pack('>H', abs(E) | (0x8000 if E < 0 else 0)) + b'\0\0' + bytes([bits, 0])) \
        + sec(6, b'\xff') + sec(7, d) + b'7777'
    return b'GRIB\0\0\0\x02' + struct.pack('>Q', len(s) + 16) + s

rng = np.random.default_rng(3)
yy, xx = np.mgrid[0:NY, 0:NX]
RATE = 2 + 1.5 * np.sin(xx / 30) * np.cos(yy / 25)                  # 每 6 小時的雨量，隨地點不同
def files(mode='cum', bits=16, ref2=None):
    F = {}
    for h in W.HOURS:
        a = msg(0, 0, h, 280 + rng.random((NY, NX)) * 9, 24); sun = msg(4, 192, h, rng.random((NY, NX)) * 500) if h % 24 in (12, 18) else msg(4, 192, h, np.zeros((NY, NX)))
        r = RATE * h / 6 if mode == 'cum' else RATE
        ref = ref2 if ref2 and h > 40 else (2026, 12, 24, 12)
        F[W.URL.format(h)] = a + sun + msg(1, 8, h, r, bits, h if mode == 'cum' else 6, ref) + msg(2, 2, h, rng.random((NY, NX)), 24)
    return F
def server(F):
    n = [0, 0]
    def get(u, a, b):
        r = F[u][a:b + 1]; n[0] += 1; n[1] += len(r); return r
    return get, n

lat, lon = np.meshgrid(np.linspace(22.1, 25.2, 20), np.linspace(120.2, 121.8, 18)); lat, lon = lat.ravel(), lon.ravel()
T = lambda: [{'lat': float(a), 'lng': float(b)} for a, b in zip(lat, lon)]
tmp = tempfile.mkdtemp(); c = lambda k: (os.path.join(tmp, k + '.json'), os.path.join(tmp, k + '_inv.json'))
base = datetime(2026, 12, 25)

F = files(); get, n = server(F); t = T(); s = W.attach(t, base, get, *c('a'))
Q = np.array([x.get('qpf_wrf') or [None] * 16 for x in t], float)
size = sum(len(v) for v in F.values())
check('略過' not in s, s)
check(n[1] < size * .35, f'①下載 {n[1]/1e6:.1f}MB／全檔 {size/1e6:.1f}MB')
g = W.parse_head(msg(1, 8, 6, RATE, 16, 6)[:400])['grid']
i, j = (np.rint(v).astype(int) for v in W.grid_index(g, lat, lon))
want = np.array([RATE[b - 1:b + 2, a - 1:a + 2].mean() for a, b in zip(i, j)])
check(np.nanmax(np.abs(Q - want[:, None])) < .12, f'②③各段雨量正確（最大差 {np.nanmax(np.abs(Q - want[:, None])):.2f}mm）')
check(np.isfinite(Q[:, :13]).all() and np.isnan(Q[:, 13:]).all(), '③起報 20 時 → 前 13 段有值，84 小時之後留空')
Q2 = W.to_segments(np.arange(15)[None] * 6.0, W.HOURS, datetime(2026, 12, 24, 18), base)
check(np.isnan(Q2[0, 0]) and np.isfinite(Q2[0, 1]), '③起報 02 時 → 00–06 時那段留空，不補 0')
t2 = T(); get, _ = server(files('inc', 24)); W.attach(t2, base, get, *c('b'))
check(np.nanmax(np.abs(np.array([x['qpf_wrf'] for x in t2], float) - Q)) < .15, '④分段存法（24 位元）與累積存法結果相同')
m0 = n[0]; get, n = server(F); W.attach(T(), base, get, *c('a')); check(n[0] == 1, f'⑤同一報只確認起報時間（{n[0]} 次請求）')
t3 = T(); get, _ = server(files(ref2=(2026, 12, 24, 18))); s = W.attach(t3, base, get, *c('d')); check('略過' in s and 'qpf_wrf' not in t3[0], '⑤更新到一半：' + s)
s = W.attach(T(), base, lambda u, a, b: b'<html>', *c('e')); check('略過' in s, '⑤格式不符：' + s)
def boom(*a): raise ConnectionError('x')
s = W.attach(T(), base, boom, *c('f')); check('略過' in s, '⑤連線失敗：' + s)
inv = json.load(open(c('a')[1])); check(len(inv['rows']) == 3 and inv['rows'][2][:3] == [0, 1, 8], '欄位清單有存下來（供日後核對）')
print('全部通過' if not FAILS else f'失敗 {len(FAILS)} 項'); sys.exit(1 if FAILS else 0)
