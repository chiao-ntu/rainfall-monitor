#!/usr/bin/env python3
"""地圖的雨區畫在測站的位置上（data.json 的 stn）

為什麼：鄉鎮的雨量是「鄉鎮內最大的那一站」，原本把這個值放在鄉鎮中心點再平滑，等於把整個鄉鎮都當成下了一樣大的雨。
      秀林鄉 1,600 多平方公里，只要一站雨大就整片變熱區；同樣的雨在小鄉鎮只有一小塊。這是「面積單位可調整問題」
      （MAUP，Openshaw 1984）：圖上的熱區反映的是行政區大小，不是雨下在哪裡。
      用 2026 年 165 個下雨日、1,360 站驗證（遮住一成測站當考題）：
        鄉鎮最大值放中心點　沒看過的測站平均誤差 7.23 毫米、偏多 5.51 毫米；達最大值一半以上的面積 2,676 平方公里
        改用測站點位　　　　平均誤差 2.83 毫米、沒有偏差；面積 1,286 平方公里；最大測站那一點仍保留 98%
觀測：直接用每一站的實測，畫在測站的位置。
預報：預報到鄉鎮為止，再依「這個鄉鎮的雨通常落在哪幾站」分配。每一站的比例＝測站雨量 ÷ 鄉鎮內最大測站雨量，
      由過去的實測算，愈像這次雨區型態的日子權重愈高（類比法；概念同 Hunter & Meentemeyer 2005 以氣候值輔助的日雨量內插，
      以及 Hewson & Pillosu 2021 依天氣型態把網格雨量換算到點）。每個鄉鎮最大的一站固定是 1，所以圖上最大值＝表上的數字，不會抹平極端值。
      用 29 天「隔天」的預報驗證（只用發布前的觀測算比例）：在測站上的平均誤差 4.25 → 3.39 毫米，20 毫米的誤報／命中 1.58 → 1.06。
資料：氣象署與各機關測站實測（obs_history.json）、NCDR 測站歷史日雨量（archive/ncdr）。
文獻：Openshaw 1984, The Modifiable Areal Unit Problem；Barnes 1964, J. Appl. Meteor. 3, 396；Koch et al. 1983, J. Climate Appl. Meteor. 22, 1487；
      Hunter & Meentemeyer 2005, J. Appl. Meteor. 44, 1501；Hewson & Pillosu 2021, Commun. Earth Environ. 2, 132"""
import base64, glob, gzip, json, os, zlib
from datetime import datetime, timedelta

import numpy as np

HIST = os.path.join('archive', 'ncdr')
NOBS, NDAY = 16, 16                                # 觀測往前 16 天（含今天）；比例 16 天
SIM, SHRINK, MIN_MM = .05, 30., 2.                 # 型態相似度的寬度、往長期比例收縮的量（毫米）、鄉鎮最大值低於此不拿來算比例
BOX = (119.2, 122.1, 21.8, 25.45)                  # 本島與澎湖；金門、連江照原本的鄉鎮色塊


def _pack(a):
    return base64.b64encode(zlib.compress(a.tobytes(), 9)).decode()


def _town_of(P, lo, la):
    for k, v in P.items():
        if v[0] <= lo <= v[2] and v[1] <= la <= v[3]:
            c = False
            for r in v[4]:
                j = len(r) - 1
                for i in range(len(r)):
                    (xi, yi), (xj, yj) = r[i], r[j]
                    if (yi > la) != (yj > la) and lo < (xj - xi) * (la - yi) / (yj - yi) + xi:
                        c = not c
                    j = i
            if c:
                return k
    return ''


def stations(data, polys):
    """[站號, 經度, 緯度, 鄉鎮索引]；鄉鎮依氣象署的測站登記（和表上的鄉鎮雨量同一個歸屬），沒有登記的才用座標判斷"""
    T = [(t.get('county') or '') + (t.get('township') or '') for t in data['townships']]
    ix, out = {k: i for i, k in enumerate(T)}, []
    for sid, s in (data.get('all_stations') or {}).items():
        try:
            lo, la = float(s['lo']), float(s['la'])
        except (KeyError, TypeError, ValueError):
            continue
        if not (BOX[0] < lo < BOX[1] and BOX[2] < la < BOX[3]):
            continue
        k = (s.get('c') or '') + (s.get('t') or '')
        k = k if k in ix else _town_of(polys, lo, la)
        if k in ix:
            out.append([sid, round(lo, 4), round(la, 4), ix[k]])
    return out


def history(sid, d=HIST, before=None):
    """過去每一天的測站日雨量 (日, 站)；觀測不足 20 小時的不用"""
    ix, rows = {s: i for i, s in enumerate(sid)}, []
    for f in sorted(glob.glob(os.path.join(d, '[0-9]' * 4, '*.csv.gz'))):
        if before and os.path.basename(f)[:8] >= before:
            break
        v = np.full(len(sid), np.nan, 'f4')
        try:
            with gzip.open(f, 'rt') as h:
                for l in h:
                    a = l.rstrip().split(',')
                    i = ix.get(a[0])
                    if i is not None and len(a) > 2 and a[1] not in ('', '-') and int(a[2]) >= 20 and float(a[1]) >= 0:
                        v[i] = float(a[1])
        except (OSError, ValueError, EOFError):
            continue
        if np.isfinite(v).any():
            rows.append(v)
    return np.array(rows, 'f4').reshape(-1, len(sid))


def town_max(X, ti, n):
    out = np.full((len(X), n), -1.)
    for x, o in zip(X, out):
        g = np.isfinite(x)
        np.maximum.at(o, ti[g], x[g])
    return np.where(out < 0, np.nan, out)


def _norm(r, ti, n):
    m = np.zeros(n)
    g = np.isfinite(r)
    np.maximum.at(m, ti[g], r[g])
    return np.where(g & (m[ti] > 0), r / np.maximum(m[ti], 1e-9), np.nan)


def ratios(X, ti, n, F):
    """X：歷史 (日, 站)；F：預報 (鄉鎮, 天) → (天, 站) 的比例，每個鄉鎮最大的一站＝1"""
    TM = town_max(X, ti, n)
    t = TM[:, ti] if len(X) else np.zeros((0, len(ti)))
    g = np.isfinite(X) & np.isfinite(t) & (t >= MIN_MM)
    A, B = np.where(g, X, 0).astype(float), np.where(g, t, 0).astype(float)
    base, bd = A.sum(0), B.sum(0)
    r1 = np.where(bd > 0, base / np.maximum(bd, 1e-9), np.nan)
    med = np.array([np.nanmedian(r1[ti == i]) if np.isfinite(r1[ti == i]).any() else 1. for i in range(n)])
    r1 = np.where(np.isfinite(r1), r1, med[ti])                       # 沒有歷史的站：用同鄉鎮的中位數
    S = np.sqrt(np.nan_to_num(TM))
    S /= np.maximum(np.linalg.norm(S, axis=1, keepdims=True), 1e-9)
    out = np.zeros((F.shape[1], len(ti)))
    for d in range(F.shape[1]):
        f, r = np.sqrt(np.maximum(np.nan_to_num(F[:, d]), 0)), r1
        if len(X) and np.linalg.norm(f) > 1:
            c = S @ (f / np.linalg.norm(f))
            w = np.exp((c - c.max()) / SIM)
            a, b = w @ A, w @ B
            r = (a + SHRINK * r1) / (b + SHRINK)
        out[d] = _norm(r, ti, n)
    return np.clip(np.nan_to_num(out, nan=1.), 0, 1)


def build(data, hist, now, d=HIST, polys='town_polys.json'):
    """data['stn'] ← {'date', 's': [[經度, 緯度, 鄉鎮索引]…], 'o': 觀測, 'r': 比例}。

    o：uint16，(16 天, 站)，第 0 列是今天，單位 0.5 毫米，65535＝沒有資料；r：uint8，(16 天, 站)，單位 1/200。皆為 deflate 後 base64。"""
    P = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), polys), encoding='utf-8'))
    S = stations(data, P)
    if len(S) < 300:
        data.pop('stn', None)
        return f'只有 {len(S)} 個測站有座標，不採用'
    sid, ti, n = [s[0] for s in S], np.array([s[3] for s in S]), len(data['townships'])
    O = np.full((NOBS, len(S)), 65535, '<u2')
    for k in range(NOBS):
        day = (now - timedelta(days=k)).strftime('%Y-%m-%d')
        for i, s in enumerate(sid):
            v = (hist.get(s) or {}).get(day)
            if k == 0 and v is None:
                v = (data['all_stations'][s] or {}).get('r')
            if isinstance(v, (int, float)) and 0 <= v < 3000:
                O[k, i] = round(v * 2)
    F = np.full((n, NDAY), np.nan)
    for i, t in enumerate(data['townships']):
        q = [0. if v is None else v for v in (t.get('qpf_blend') or [])[:4 * NDAY]]
        q += [0.] * (4 * NDAY - len(q))
        F[i] = np.array(q).reshape(NDAY, 4).sum(1)
    X = history(sid, d)
    R = np.rint(ratios(X, ti, n, F) * 200).astype('u1')
    data['stn'] = {'date': now.strftime('%Y-%m-%d'), 's': [s[1:] for s in S], 'o': _pack(O), 'r': _pack(R), 'days': len(X)}
    return f'{len(S)} 站，分配比例依 {len(X)} 天的實測'
