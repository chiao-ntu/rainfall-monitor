#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""往後 10 天逐段（每 6 小時）的災害條件 → archive/outlook.json。主排程每小時寫一次；網頁的「預測時段」可以自己選起訖，選多長就取那一段的最高值，網頁只查表不計算。

為什麼要逐段：原本只算「未來 24、48、72 小時、7 天」這幾個固定長度的最高值，沒辦法回答「後天晚上到大後天」這種問題。
  e  ETR2%（低、中、高）：遞推式與固定時段相同（formosa_lead.etr_peak），範圍用同一份歷史誤差（etr_table），每一段依離現在多久取對應的誤差；
     不高於包含這一段的固定時段最高值，兩種看法才不會互相矛盾
  r  過去 24 小時累積雨量（強降雨時，毫米）
  f  淹水潛勢對應到哪一個模擬情境（預報中間值、強降雨），規則與 flood_pack.now 相同；[[情境序號，淹水面積由小到大], [段, 中間值第幾級, 強降雨第幾級], …]，-1＝還沒到最小的情境
  c  各級對應整備量能的哪一種情境（1–4＝24 小時 200、350、500、650 毫米），規則與 capacity.gate 相同
  q  每 6 小時的雨量 [預報中間值, 強降雨]（毫米）：網頁依任意延時（6、12、24 小時）算累積雨量，直接查 flood/r{小時}.bin 的深度
格式：{at, d0 第 0 段是哪一天 0 時, k0 目前是第幾段, n 到第幾段為止, r, e, f, c}；r、e 的第 0 格＝第 k0 段"""
import json
import os
from datetime import date, datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
OUT, N, STEP = os.path.join('archive', 'outlook.json'), 40, ((4, '24h'), (8, '48h'), (12, '72h'), (99, '7d'))
RAIN = (200, 350, 500, 650)


def etr(towns, k0, left, tab):
    import numpy as np
    import formosa_lead as FL
    T = [t for t in towns if t.get('etr2') is not None and FL.etr_den(t) == FL.etr_den(t)]
    if not T or not tab:
        return {}
    a = np.array([FL.etr_den(t) for t in T], float)
    Q = np.array([[(v or 0) for v in (t.get('qpf_blend') or [])[:N]] + [0] * max(0, N - len(t.get('qpf_blend') or [])) for t in T], float)
    b = np.array([t['etr2'] for t in T], float)
    f, V = b + Q[:, k0] * left / 6, []
    for s in range(k0, N):
        if s > k0:
            b, f = b * FL.ETR_KEEP, f * FL.ETR_KEEP + Q[:, s]
        w = next(w for m, w in STEP if s - k0 <= m and tab.get(w)) if any(tab.get(w) for m, w in STEP if s - k0 <= m) else None
        x = np.stack(FL.etr_bounds(b, f, tab[w]), 1) / a[:, None] * 100 if w else np.repeat((f / a * 100)[:, None], 3, 1)
        cap = np.array([((t.get('etr_rng') or {}).get(w) or [1e9] * 3) for t in T], float)
        V.append(np.minimum(np.maximum.accumulate(x, 1), cap))
    V = np.round(np.stack(V, 1)).astype(int)                                     # 鄉鎮 × 段 × 低中高
    return {t['county'] + t['township']: [V[i, :, j].tolist() for j in range(3)] for i, t in enumerate(T)}


def floods(towns, k0, FT):
    import flood_pack as FP
    F, C, names = {}, {}, FT['sc']
    ix = [names.index(f'24h{m}') for m in RAIN]
    for w in towns:
        k = w['county'] + w['township']
        A = FT['t'].get(k)
        if not A:
            continue
        area = [v[0] for v in A[1]]
        od = sorted(range(len(area)), key=lambda i: (area[i], i))
        rk, L = {j: n for n, j in enumerate(od)}, []
        for s in range(k0, N):
            r = []
            for f in (w.get('qpf_blend'), w.get('qpf_hi')):
                best = -1
                for h, n in ((6, 1), (12, 2), (24, 4)):
                    if not f or s >= len(f) or s - n + 1 < 0:
                        continue
                    x = sum(v or 0 for v in f[s - n + 1:s + 1])
                    M = [m for m in FP.SC[h] if x >= m]
                    if M:
                        best = max(best, rk[names.index(f'{h}h{M[-1]}')])
                r.append(best)
            if max(r) >= 0:
                L.append([s, r[0], max(r)])
        if L:
            F[k] = [od, *L]
            C[k] = [next((n for n, i in enumerate(ix, 1) if area[i] >= area[j]), len(ix)) for j in od]
    return F, C


def build(data, now, FT):
    """now：臺灣時間（無時區）"""
    d0 = date.fromisoformat((data.get('base_time') or data['generated_at'])[:10])
    k0 = max(0, (now.date() - d0).days * 4 + now.hour // 6)
    towns = data.get('townships') or []
    out = {'at': now.isoformat(timespec='minutes'), 'd0': str(d0), 'k0': k0, 'n': N, 'r': {}, 'q': {}}
    for w in towns:
        f = w.get('qpf_hi') or w.get('qpf_blend') or []
        v = [round(sum(x or 0 for x in f[max(0, i - 3):i + 1])) for i in range(k0, min(N, len(f)))]
        if v:
            out['r'][w['county'] + w['township']] = v
    for w in towns:
        a, b = w.get('qpf_blend') or [], w.get('qpf_hi') or w.get('qpf_blend') or []
        k = max(0, k0 - 3)                                                       # 多給前 18 小時：剛開始的幾段要往回加
        if a:
            out['q'][w['county'] + w['township']] = [[round(x or 0) for x in v[k:N]] for v in (a, [max(x or 0, y or 0) for x, y in zip(a, b)])]
    out['q0'] = max(0, k0 - 3)
    out['e'] = etr(towns, k0, 6 - now.hour % 6 - now.minute / 60, (data.get('blend_lead') or {}).get('etr'))
    out['f'], out['c'] = floods(towns, k0, FT)
    return out


def write(data, now=None, path=None):
    now = now or (datetime.now(timezone.utc) + timedelta(hours=8)).replace(tzinfo=None)
    with open(os.path.join(HERE, 'flood', 'town.json'), encoding='utf-8') as f:
        o = build(data, now, json.load(f))
    path = path or os.path.join(HERE, OUT)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(o, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(path + '.tmp', path)
    return o


if __name__ == '__main__':
    with open(os.path.join(HERE, 'data.json'), encoding='utf-8') as f:
        o = write(json.load(f))
    print(f"逐段災害條件：第 {o['k0']}–{o['n']} 段，ETR2% {len(o['e'])} 個、淹水情境 {len(o['f'])} 個鄉鎮市區")
