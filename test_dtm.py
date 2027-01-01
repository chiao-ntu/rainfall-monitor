"""dtm.py：投影公式、取樣、圖磚編碼，用做出來的假地形核對；已經做好的 dtm.bin 再核對幾個地方的高度"""
import json, os, struct, sys, tempfile, io
import numpy as np
from PIL import Image
import dtm

ok = bad = 0
def t(n, c, *a):
    global ok, bad
    ok, bad = ok + bool(c), bad + (not c)
    print(('  ✓ ' if c else '  ✗ ') + n, *([] if c else a))

def read(path, lo, la, z):
    with open(path, 'rb') as f:
        n = struct.unpack('<I', f.read(4))[0]; d = json.loads(f.read(n)); X = (lo + 180) / 360 * 2 ** z; Y = (1 - np.arcsinh(np.tan(np.radians(la))) / np.pi) / 2 * 2 ** z; q = d['t'].get(f'{z}/{int(X)}/{int(Y)}')
        if not q: return None
        f.seek(4 + n + q[0]); p = np.asarray(Image.open(io.BytesIO(f.read(q[1]))).convert('RGB'))[int(Y % 1 * 256), int(X % 1 * 256)].astype(float)
    return p[0] * 256 + p[1] + p[2] / 256 - 32768

x, y = dtm.tm2(np.array(121.5645), np.array(25.0340), 121)
t('二度分帶投影', abs(x - 306965) < 60 and abs(y - 2769590) < 90, x, y)
t('中央經線', abs(dtm.tm2(np.array(121.), np.array(23.5), 121)[0] - 250000) < .01)
H = lambda lo, la: 3900 * np.exp(-((lo - 120.9573) ** 2 + (la - 23.47) ** 2) / .05) + 2
gx, gy = np.meshgrid(150010 + np.arange(1200) * 200, 2799900 - np.arange(2100) * 200)
lo, la = 121 + (gx - 250000) / 101500, gy / 110750
for _ in range(4):
    px, py = dtm.tm2(lo, la, 121); lo, la = lo + (gx - px) / (111320 * np.cos(np.radians(la))), la + (gy - py) / 110750
a = H(lo, la).astype(np.float32); a[:, :30] = np.nan
g = dtm.Grid(a, 150010, 2799900, 200, 121); v = g.sample(np.array([[120.9573, 120.7]]), np.array([[23.47, 23.3]]))[0]
t('取樣高度', abs(v[0] - H(120.9573, 23.47)) < 6 and abs(v[1] - H(120.7, 23.3)) < 6, v)
t('高度檢查會通過', dtm.check([g]) == [], dtm.check([g])); t('高度檢查會擋下錯的', dtm.check([type('G', (), {'sample': lambda s, a, b: np.zeros_like(a) + 50})()]) != [])
with tempfile.TemporaryDirectory() as d:
    keep, dtm.ZMAX = dtm.ZMAX, 9; T = dtm.build([g]); p = os.path.join(d, 'a.bin'); dtm.pack(T, p); dtm.ZMAX = keep
    h = read(p, 120.9573, 23.47, 9); t('打包後讀得回來', h and abs(h - 3902) < 15, h); t('各層都有', {k.split('/')[0] for k in T} == {'7', '8', '9'})
e = dtm.encode(np.array([[3.3, 120.3, 1234.4, np.nan]]))[0]; t('平地 1/4 公尺、愈高取得愈粗', list(e[:, 0] * 256. + e[:, 1] + e[:, 2] / 256. - 32768) == [3.25, 120.5, 1234, 0], e)
if os.path.exists('dtm.bin'):
    for lo, la, a, b, n in dtm.CHECK:
        h = max((read('dtm.bin', lo + i * .0004, la + j * .0004, 12) or 0) for i in range(-3, 4) for j in range(-3, 4)) if a > 1000 else read('dtm.bin', lo, la, 12); t(f'{n}的高度', h is not None and a <= h <= b, h)
    t('單一檔案在 GitHub 網頁上傳上限內', os.path.getsize('dtm.bin') < 25e6, os.path.getsize('dtm.bin'))
print(f'dtm：{ok}/{ok + bad}'); sys.exit(bad > 0)
