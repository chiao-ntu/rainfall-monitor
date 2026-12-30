#!/usr/bin/env python3
"""氣象署定量降水預報：前後半天的分配，以及可以直接疊在地圖上的官方格點

為什麼需要：FORMOSA 的「CWA」和官網對不上，查出三個原因（2026-12-30，用官方原圖逐像素比對）
  ① 時段不同：官方圖是 08–20、20–08 兩段一天，FORMOSA 是 0–24 時。12/31 20 時～1/1 08 時那張的雨橫跨午夜，
     原本平均切開；北部的雨於是分散到兩天，兩天看起來都不是熱區。
  ② 代表值不同：原本用鄉鎮面積平均，而實測用的是鄉鎮內最大的測站，官方圖上看到的也是最深的顏色。
     23 天、7,417 筆比對：總量比 0.70 → 0.92，熱區雨量抓到的比例 0.33 → 0.48（平均誤差 2.54 → 2.75 毫米）。
  ③ 官網首頁的節日圖卡是另一天 17 時發布、以整天計，和 05:30 報的時段不同。
作法
  ‧ 雨量只有一個來源：開放資料的 12 小時圖（F-C0035-015、017、023、024）。
  ‧ 官網的 6 小時圖只決定「這 12 小時的雨，多少落在前 6 小時」，不改變總量。必須是同一報、標題時間對得上、
    對位通過才用；官網改版或抓不到，就退回平均分配，雨量不受影響。
  ‧ cwa_qpf_src/grid.json：0.02 度的官方格點（逐像素讀色帶上界），網頁直接疊圖，熱區形狀與官方圖一致。"""
import base64, json, os, re, zlib
from datetime import datetime, timedelta

import numpy as np

U6 = 'https://www.cwa.gov.tw/Data/fcst_img/QPF_ChFcstPrecip_6_%02d.png'
OUT = os.path.join('cwa_qpf_src', 'grid.json')
X0, Y0, D, NX, NY = 119.30, 21.86, 0.02, 138, 174                  # 119.30–122.06、21.86–25.34：本島、澎湖、綠島、蘭嶼（金門、馬祖在官方圖的小框裡，沒有經緯度）


def title6(text):
    """6 小時圖標題 → (起, 訖)；不是剛好 6 小時就不採用"""
    m = re.search(r'(20\d\d)/(\d\d)/(\d\d)\s*(\d\d):(\d\d)\s*[~～∼\-–—]+\s*(20\d\d)/(\d\d)/(\d\d)\s*(\d\d):(\d\d)', text or '')
    if not m:
        return None
    g = [int(x) for x in m.groups()]
    try:
        a, b = datetime(*g[:5]), datetime(*g[5:])
    except ValueError:
        return None
    return (a, b) if b - a == timedelta(hours=6) and a.minute == 0 and a.hour % 6 == 2 else None


def ocr(png):
    import io, subprocess, tempfile
    from PIL import Image
    im = Image.open(io.BytesIO(png)).convert('L').crop((0, 40, 1000, 150))
    im = im.resize((im.width * 2, im.height * 2))
    with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as tf:
        im.save(tf.name)
    try:
        return subprocess.run(['tesseract', tf.name, '-', '--psm', '6'], capture_output=True, text=True, timeout=30).stdout
    finally:
        os.remove(tf.name)


def field(F, png):
    """官方圖 → (像素雨量場, 單應性)。讀不到的像素（界線、文字、等值線）用最近的有效像素補"""
    import io
    from PIL import Image
    a = np.asarray(Image.open(io.BytesIO(png)).convert('RGB')).astype(np.int32)
    if a.shape[1::-1] != tuple(F.QPF_PNG_REF_SIZE):
        return None, None
    H, info = F._png_register(a.astype(np.uint8))
    if H is None:
        return None, None
    B = F.QPF_PNG_BANDS
    d = np.stack([((a - np.array(c[:3])) ** 2).sum(2) for c in B])
    j = d.argmin(0)
    v = np.array([float(F.qpf_band_hi(c[3])) for c in B])[j]
    v[d.min(0) > F.QPF_PNG_TOL ** 2 * 3] = np.nan
    v[(a.max(2) > 235) & (a.min(2) > 225)] = 0
    return v, H


def sample(v, H):
    """像素場 → 0.02 度格點：每格取 3×3 個點裡有效值的平均，整格都讀不到就往外找"""
    lo = X0 + (np.arange(NX * 3) + .5) * D / 3
    la = Y0 + (np.arange(NY * 3) + .5) * D / 3
    LO, LA = np.meshgrid(lo, la)
    h = np.array(H)
    w = h[2, 0] * LO + h[2, 1] * LA + h[2, 2]
    x = np.rint((h[0, 0] * LO + h[0, 1] * LA + h[0, 2]) / w).astype(int)
    y = np.rint((h[1, 0] * LO + h[1, 1] * LA + h[1, 2]) / w).astype(int)
    ok = (x >= 0) & (x < v.shape[1]) & (y >= 0) & (y < v.shape[0])
    s = np.full(LO.shape, np.nan)
    s[ok] = v[y[ok], x[ok]]
    s = s.reshape(NY, 3, NX, 3).transpose(0, 2, 1, 3).reshape(NY, NX, 9)
    n = np.isfinite(s).sum(2)
    g = np.where(n > 0, np.nansum(s, 2) / np.maximum(n, 1), np.nan)
    for _ in range(4):                                             # 被縣市界黑線蓋滿的格子：用周圍補
        bad = ~np.isfinite(g)
        if not bad.any():
            break
        p = np.pad(g, 1, constant_values=np.nan)
        nb = np.stack([p[1 + i:NY + 1 + i, 1 + k:NX + 1 + k] for i in (-1, 0, 1) for k in (-1, 0, 1) if i or k])
        m = np.isfinite(nb).sum(0)
        g = np.where(bad & (m > 0), np.nansum(nb, 0) / np.maximum(m, 1), g)
    return np.nan_to_num(g)


def pack(g):
    """0.5 毫米一階，最大 300 毫米以上 → 位元組壓縮"""
    return base64.b64encode(zlib.compress(np.clip(np.rint(g * 2), 0, 65535).astype('<u2').tobytes(), 9)).decode()


def land(polys):
    """哪些格子在陸地上（鄉鎮界）→ 0／1"""
    from PIL import Image, ImageDraw
    k = 4
    im = Image.new('1', (NX * k, NY * k))
    dr = ImageDraw.Draw(im)
    for p in polys.values():
        for ring in p[4] or []:
            q = [((lo - X0) / D * k, (la - Y0) / D * k) for lo, la in ring]
            if len(q) > 2:
                dr.polygon(q, fill=1)
    return np.asarray(im).reshape(NY, k, NX, k).any((1, 3))


def halves(windows, six):
    """把 6 小時圖配到 12 小時窗：{窗序: (前 6 小時的鄉鎮雨量, 後 6 小時的鄉鎮雨量)}，兩張都有才配"""
    by = {s: v for s, _, v in six}
    out = {}
    for i, w in enumerate(windows):
        a, b = by.get(w['start']), by.get(w['start'] + timedelta(hours=6))
        if a is not None and b is not None and w['end'] - w['start'] == timedelta(hours=12):
            out[i] = (a, b)
    return out


def share(a, b):
    """前 6 小時占這 12 小時的比例；兩張都沒雨就平均分"""
    a, b = float(a or 0), float(b or 0)
    return a / (a + b) if a + b > 0 else .5


def apply(F, windows, pngs, now, towns, get=None, out=OUT):
    """windows：fetch_cwa_routine_qpf 的窗（就地加上 'share'）。pngs：{窗起點: 12 小時圖}。回傳說明文字；任何失敗都不影響雨量"""
    cur = [w for w in windows if not w.get('gap_fill')]
    if not cur:
        return '沒有官方窗'
    get = get or (lambda u: F.cwa_get(u, timeout=30))
    iss = max(w['issued'] for w in cur)
    six, img6, why = [], {}, ''
    keep, reg = (dict(F.QPF_LAST_VOTES), dict(F.QPF_LAST_Q12)), len(F.CWA_PNG_REG)
    try:
        for h in range(6, 49, 6):
            r = get(U6 % h)
            if r.status_code != 200 or r.content[:8] != b'\x89PNG\r\n\x1a\n':
                why = f'第 {h // 6} 張抓不到（{r.status_code}）'
                break
            text = ocr(r.content)
            t = title6(text)
            pub = re.search(r'(20\d\d)/(\d\d)/(\d\d)\s*(\d\d):(\d\d)', (text or '').split('有效')[0] if '有效' in (text or '') else (text or '')[:60])
            if t is None:
                why = f'第 {h // 6} 張標題時間讀不到'
                break
            if t[0] != min(w['start'] for w in cur) + timedelta(hours=h - 6):
                why = f'第 {h // 6} 張是 {t[0]:%m/%d %H} 時起，和開放資料不是同一報'
                break
            if F.decode_qpf_png(r.content, f'官網6h-{h:02d}', now, towns, fname='', win_seg=0, win_nseg=1) in (None, {}):
                why = f'第 {h // 6} 張對位不過'
                break
            six.append((t[0], t[1], dict(F.QPF_LAST_Q12)))
            img6[t[0]] = r.content
    except Exception as e:                                         # 官網改版、逾時：平均分配，不影響雨量
        why = f'{type(e).__name__}: {e}'[:80]
    finally:
        F.QPF_LAST_VOTES.clear(); F.QPF_LAST_VOTES.update(keep[0])
        F.QPF_LAST_Q12.clear(); F.QPF_LAST_Q12.update(keep[1])
        del F.CWA_PNG_REG[reg:]
    n = 0
    for i, (a, b) in halves(cur, six).items():
        cur[i]['share'] = {k: round(share(a.get(k), b.get(k)), 3) for k in set(a) | set(b)}
        n += 1
    try:
        W = []
        for st, en, png in sorted([(w['start'], w['end'], pngs.get(w['start'])) for w in cur if pngs.get(w['start'])] +
                                  [(s, s + timedelta(hours=6), p) for s, p in img6.items()], key=lambda x: (x[1] - x[0], x[0])):
            v, H = field(F, png)
            if v is None:
                continue
            W.append({'s': st.strftime('%Y-%m-%dT%H:%M'), 'e': en.strftime('%Y-%m-%dT%H:%M'), 'v': pack(sample(v, H))})
        if W:
            m = land(F._load_town_polys())
            os.makedirs(os.path.dirname(out), exist_ok=True)
            with open(out + '.tmp', 'w', encoding='utf-8') as f:
                json.dump({'issued': iss.strftime('%Y-%m-%dT%H:%M'), 'x0': X0, 'y0': Y0, 'd': D, 'nx': NX, 'ny': NY,
                           'land': base64.b64encode(zlib.compress(np.packbits(m).tobytes(), 9)).decode(), 'win': W}, f, separators=(',', ':'))
            os.replace(out + '.tmp', out)
    except Exception as e:
        why = (why + '；' if why else '') + f'格點沒寫出：{type(e).__name__}: {e}'[:80]
    return f'前後半天分配：{n}/{len(cur)} 張用官網 6 小時圖' + (f'（{why}，其餘平均分）' if why else '')


TIMING = ('ecmwf', 'aifs', 'gfs', 'aigfs', 'icon', 'jma', 'gem', 'ukmo', 'mf', 'cma')


def retime(split, towns, windows, today00):
    """官方圖一格 6 小時（或 12 小時）裡，雨落在哪幾個小時：依多模式平均的時間分布分，每一格的總量仍是官方的。

    為什麼：20–02 時那一格橫跨午夜，官方圖沒有說是前半還是後半。原本平均切（三分之二算前一天），是沒有根據的假設。
    依據：用模式的時間型態把較長時段的雨量細分，是水文上既有的作法（Vormoor & Skaugen 2013, J. Hydrometeorol. 14, 989）。
    驗證：2026 年 10 月下旬至 12 月 72 份 05:30 的預報、隔天全日雨量對照測站實測（8,393 個鄉鎮日）：
      平均切 平均誤差 9.59 毫米、相關 .510；多模式時間分布 9.04、.539；只用 ECMWF 逐時 9.40；用官方降雨機率 9.72。
    只改 qpf_cwa_q（顯示與校驗用）；融合用的 qpf_cwa_m 不動，它的權重是用平均切學出來的。"""
    n = ch = 0
    for t in towns:
        q = t.get('qpf_cwa_q')
        if not q:
            continue
        S = [t.get('qpf_' + m) or [] for m in TIMING]
        tw = []
        for j in range(min(16, len(q))):
            v = [s[j] for s in S if j < len(s) and s[j] is not None]
            tw.append(sum(v) / len(v) if v else 0.)
        k = (t.get('county') or '') + (t.get('township') or '')
        old, new = split(k, windows, today00, len(q))[1], split(k, windows, today00, len(q), tw=tw)[1]
        hit = False
        for j, v in new.items():
            if q[j] is not None and j in old and abs(q[j] - old[j]) < .02:                      # 颱風格點等其他官方來源的時段不動
                hit |= abs(v - q[j]) > .05
                q[j] = v
        n += 1
        ch += hit
    return f'{n} 個鄉鎮市區依多模式的時間分布切分，{ch} 個和平均切不同'


def town_top(vals, x0, y0, d, nx, ny, keys, polys='town_polys.json'):
    """經緯度格點（由南往北、由西往東；x0、y0＝左下角格點中心）→ {鄉鎮: 範圍內雨最大的一成格點平均}。負值是無效格；鄉鎮小於一格取最近的格。"""
    P = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), polys), encoding='utf-8'))
    V, out = np.asarray(vals, float)[:nx * ny].reshape(ny, nx), {}
    for k in keys:
        if k not in P:
            continue
        lo0, la0, lo1, la1, rings = P[k]
        i0, i1 = max(0, int(np.floor((lo0 - x0) / d))), min(nx - 1, int(np.ceil((lo1 - x0) / d)))
        j0, j1 = max(0, int(np.floor((la0 - y0) / d))), min(ny - 1, int(np.ceil((la1 - y0) / d)))
        if i1 < i0 or j1 < j0:
            continue
        X, Y = np.meshgrid(x0 + np.arange(i0, i1 + 1) * d, y0 + np.arange(j0, j1 + 1) * d)
        M = np.zeros(X.shape, bool)
        for r in rings:
            a = np.asarray(r, float)
            b, inside = np.roll(a, 1, 0), np.zeros(X.shape, bool)
            for (xi, yi), (xj, yj) in zip(a, b):
                if yi != yj:
                    inside ^= ((yi > Y) != (yj > Y)) & (X < (xj - xi) * (Y - yi) / (yj - yi) + xi)
            M |= inside
        if not M.any():
            M[np.unravel_index(np.argmin((X - (lo0 + lo1) / 2) ** 2 + (Y - (la0 + la1) / 2) ** 2), X.shape)] = True
        v = V[j0:j1 + 1, i0:i1 + 1][M]
        v = np.sort(v[v >= 0])[::-1]
        out[k] = round(float(v[:max(1, int(np.ceil(len(v) * .1)))].mean()), 1) if len(v) else None
    return out
