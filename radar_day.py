#!/usr/bin/env python3
"""已經下的雨，範圍多大由雷達決定、量由測站決定（live 分支 now/qd年月日.bin）

為什麼：測站平均相隔 2.6 公里，日雨量在 4–6 公里外就會差兩到四成（2026 年 158 個下雨日、約 1,300 站實算）。
      兩站之間的雨有多寬，測站自己沒有答案，把高差一起算進去也只改善 1%。雷達看得到形狀，但量不準。
作法：氣象署雷達過去 1 小時雨量估計（O-B0045-001）每個整點收一張，累積成當天的格點；再用測站校正：
      先把雷達乘上「測站 ÷ 雷達」的平滑比值，剩下的差值再依距離補回去，測站那一點就等於實測（conditional merging）。
要不要用由成績決定：每天過完後遮住一成測站輪流當考題，雷達＋測站比只用測站準才採用；不準就維持只用測站。
文獻：Sinclair & Pegram 2005, Atmos. Sci. Lett. 6, 19；Goudenhoofdt & Delobbe 2009, Hydrol. Earth Syst. Sci. 13, 195（多種合併法以獨立測站驗證）"""
import base64, json, re, zlib
from datetime import datetime, timedelta

import numpy as np

X0, Y0, D, NX, NY = 119.20625, 21.80625, .025, 117, 147               # 每格 2×2 個官方格點的平均
KEEP, FULL, KAP = 9, 20, (59., 17.7, 5.31)                           # 留 9 天；收滿 20 小時才算一天；平滑尺度同 stn_rain.js


def crop(g):
    """大網格（東經 115 起、北緯 18 起、0.0125 度）→ 臺灣範圍"""
    i, j = round((119.2 - 115) / .0125), round((21.8 - 18) / .0125)
    return np.nan_to_num(np.asarray(g, float)[j:j + NY * 2, i:i + NX * 2]).reshape(NY, 2, NX, 2).mean((1, 3))


def dump(h, a):
    return zlib.compress(bytes(h) + np.clip(np.rint(a * 10), 0, 65535).astype('<u2').tobytes(), 9)


def load(b):
    u = zlib.decompress(b)
    return bytearray(u[:24]), np.frombuffer(u[24:], '<u2').reshape(NY, NX) / 10.


def _w(P, Q, k):
    return np.exp(-np.minimum(((Q[:, None] - P[None]) ** 2).sum(2) / k, 700))


def barnes(P, v, Q, raw=False):
    f, fp, r = 0., 0., v
    for n, k in enumerate(KAP):
        a, b = _w(P, Q, k), _w(P, P, k)
        s = a.sum(1)
        f = f + np.where(s > 1e-9, (a @ r) / np.maximum(s, 1e-300), 0)
        fp = fp + (b @ r) / b.sum(1)
        r = v - fp
    return f if raw else np.maximum(f, 0)


def at(g, lo, la):
    x, y = np.clip((lo - X0) / D, 0, NX - 1.001), np.clip((la - Y0) / D, 0, NY - 1.001)
    i, j = x.astype(int), y.astype(int)
    f, h = x - i, y - j
    return (g[j, i] * (1 - f) + g[j, i + 1] * f) * (1 - h) + (g[j + 1, i] * (1 - f) + g[j + 1, i + 1] * f) * h


def merge(P, v, rp, Q, rq):
    """P、v、rp：測站位置（公里）、實測、該點雷達；Q、rq：要畫的位置與該點雷達"""
    a, b = _w(P, Q, KAP[0]), _w(P, P, KAP[0])
    fq = np.clip((a @ v + .5 * a.sum(1) + 1e-9) / (a @ rp + .5 * a.sum(1) + 1e-9), .2, 5)
    fp = np.clip((b @ v + .5 * b.sum(1)) / (b @ rp + .5 * b.sum(1)), .2, 5)
    return np.maximum(rq * fq + barnes(P, v - rp * fp, Q, raw=True), 0)


km = lambda lo, la: np.c_[(lo - 121) * 101.9, (la - 23.7) * 110.8]


def exam(lo, la, v, g):
    """遮住一成測站輪流當考題 → [只用測站的平均誤差, 雷達＋測站的平均誤差, 站數]；沒什麼雨的日子回 None"""
    ok = np.isfinite(v)
    lo, la, v = lo[ok], la[ok], v[ok]
    if len(v) < 300 or np.percentile(v, 98) < 10:
        return None
    P, r, n = km(lo, la), at(g, lo, la), np.random.default_rng(0).integers(0, 10, len(v))
    a, b = np.zeros(len(v)), np.zeros(len(v))
    for k in range(10):
        t, q = n != k, n == k
        a[q], b[q] = barnes(P[t], v[t], P[q]), merge(P[t], v[t], r[t], P[q], r[q])
    w = (v >= 1) | (a >= 1) | (b >= 1)
    return [round(float(abs(a - v)[w].mean()), 2), round(float(abs(b - v)[w].mean()), 2), int(w.sum())]


def observed(day, path='data.json'):
    """data.json 的 stn：那一天每一站的實測"""
    with open(path, encoding='utf-8') as f:
        s = json.load(f).get('stn') or {}
    if not s:
        return None
    n = len(s['s'])
    k = (datetime.strptime(s['date'][:10], '%Y-%m-%d') - datetime.strptime(day, '%Y%m%d')).days
    o = np.frombuffer(zlib.decompress(base64.b64decode(s['o'])), '<u2').reshape(-1, n)
    if not 1 <= k < len(o):                                        # 當天還沒過完不考
        return None
    return np.array([q[0] for q in s['s']]), np.array([q[1] for q in s['s']]), np.where(o[k] == 65535, np.nan, o[k] / 2.)


def add(read, out, old, t, qpe, path='data.json'):
    """每 10 分鐘呼叫一次 → meta 的 qday：{'d': {日: {'n': 收到幾小時, 'cv': [只用測站, 雷達＋測站, 站數]}}, 'use': 要不要採用}"""
    m = json.loads(json.dumps(old or {'d': {}}))
    t = t.replace(tzinfo=None)
    if qpe is not None and t.minute <= 20:                         # 整點那一張；整點沒跑到就用 10 分、20 分的
        e = t.replace(minute=0, second=0, microsecond=0) - timedelta(minutes=1)
        day, h = e.strftime('%Y%m%d'), e.hour
        f = f'now/qd{day}.bin'
        b = read(f)
        H, a = load(b) if b else (bytearray(24), np.zeros((NY, NX)))
        if not H[h]:
            H[h] = 1
            out[f] = dump(H, a + crop(qpe))
            m['d'].setdefault(day, {})['n'] = sum(H)
    m['d'] = {k: m['d'][k] for k in sorted(m['d'])[-KEEP:]}
    for k, v in m['d'].items():
        if 'cv' in v or v.get('n', 0) < FULL or k == max(m['d']):
            continue
        try:
            o = observed(k, path)
            b = out.get(f'now/qd{k}.bin') or read(f'now/qd{k}.bin')
            if o and b:
                v['cv'] = exam(*o, load(b)[1])
        except Exception as x:
            print(f'    雷達雨區考核 {k} 略過：{type(x).__name__} {str(x)[:80]}')
        break                                                      # 一輪只考一天
    C = [v['cv'] for v in m['d'].values() if v.get('cv')]
    m['use'] = bool(C) and sum(c[1] * c[2] for c in C) < sum(c[0] * c[2] for c in C)
    m.update(x0=X0, y0=Y0, s=D, nx=NX, ny=NY)
    return m


def files(m):
    return {f'now/qd{k}.bin' for k in (m or {}).get('d', {})}
