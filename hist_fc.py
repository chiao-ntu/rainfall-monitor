#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""歷史預報補抓＋系集成員逐日留存（2026-12-25）。

為什麼要做
  FORMOSA 目前只有 2026-10-26 起的樣本，最大日雨量不到 200 mm，沒有看過颱風與梅雨。
  官方實測由 codis_obs.py（氣象署）與 ncdr_obs.js（NCDR）補到 2024-01-01；這支補「當時各模式怎麼報」，兩邊配成一對才能訓練。

抓什麼（Open-Meteo 轉發各國氣象單位的原始預報，和 FORMOSA 每小時用的是同一個來源、同一組點位，學到的偏差才適用）
  ① 單一報次：2026-04 起，每天取前一日 12Z 那一報 —— 等同 05:30 發報當時拿得到的那一報，第 1–15 天
     → archive/hist/s/YYYYMMDD.npz（mm：模式×日×鄉鎮，0.1 mm）
  ② 歷次預報：2024-01 至 2026-04，提前 1–7 天的預報 → archive/hist/p/YYYYMMDD.npz（mm：模式×提前天數×鄉鎮）
  ③ 系集：今天起每天一份，五套共 228 個成員的逐日雨量。上游只保留 3 天，過了就拿不到
     → archive/ens/YYYY/YYYYMMDD.npz（各套：格點×成員×日，開平方編碼）
  ④ 臺灣外圍 10 點的風場與水氣（850、925 hPa 風，850、700 hPa 濕度，整層可降水量，CAPE），每日一組
     雨下在哪一側、下多大，主要看風吹向哪面山坡、帶多少水氣；這是迎風坡地形雨因子的原料
     → archive/hist/w/YYYYMMDD.npz（單一報次，2026-04 起每天一份：模式×日×點×變數）
     → archive/hist/a/YYYYMM.npz（2024-01 起逐月，各報最前面幾小時接成的實際天氣：模式×日×點×變數）

★ 不影響預報更新：由「API 延遲量測」排程呼叫，①②只在 22 時至隔日 5 時執行。
★ 額度自己記帳：一天最多 DAY_MAX（上游免費上限 10,000），每分鐘不超過 RATE；被限流就停，下一小時再試。
★ 停用：在儲存庫放一個檔名為 hist_stop 的檔案。
執行：python3 hist_fc.py          python3 hist_fc.py --check（和 FORMOSA 當時存檔比對，確認兩邊是同一種量）
"""
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
HIST, ENS = os.path.join(HERE, 'archive', 'hist'), os.path.join(HERE, 'archive', 'ens')
SINGLE = 'https://single-runs-api.open-meteo.com/v1/forecast'
PREV = 'https://previous-runs-api.open-meteo.com/v1/forecast'
ENSEMBLE = 'https://ensemble-api.open-meteo.com/v1/ensemble'
PAST = 'https://historical-forecast-api.open-meteo.com/v1/forecast'
#  短名與 fetch_rainfall.OM_TAG 相同（test_hist_fc.py 會核對）
MODELS = {'ecmwf': 'ecmwf_ifs', 'gfs': 'gfs_seamless', 'jma': 'jma_seamless', 'aifs': 'ecmwf_aifs025_single',
          'aigfs': 'ncep_aigfs025', 'gem': 'gem_seamless', 'ukmo': 'ukmo_seamless', 'mf': 'meteofrance_seamless',
          'icon': 'icon_seamless', 'cma': 'cma_grapes_global'}
PREV_MODELS = {**{k: v for k, v in MODELS.items() if k != 'aigfs'}, 'ecmwf': 'ecmwf_ifs025'}
ENS_MODELS = {'ifs': ('ecmwf_ifs025_ensemble', 51), 'aifs': ('ecmwf_aifs025_ensemble', 51),
              'wn2': ('google_weathernext2_ensemble', 64), 'aigefs': ('ncep_aigefs025', 31),
              'gefs': ('ncep_gefs025', 31)}      # 與 20 年再預報（reforecast.py）同一個模式：學到的關係直接套用
#  臺灣外圍 10 點（緯度, 經度）：北、東北、東、東南、南、西南、西、西北各方向的來風
WX_PTS = ((25.75, 120.5), (25.75, 122.0), (24.75, 119.75), (24.75, 122.5), (23.75, 119.25),
          (23.75, 122.25), (22.75, 119.5), (22.75, 121.75), (21.5, 120.0), (21.5, 121.5))
WX_MODELS = {'ecmwf': 'ecmwf_ifs025', 'gfs': 'gfs_seamless'}
WX_RAW = ('wind_speed_850hPa', 'wind_direction_850hPa', 'wind_speed_925hPa', 'wind_direction_925hPa',
          'relative_humidity_850hPa', 'relative_humidity_700hPa', 'total_column_integrated_water_vapour', 'cape')
WX_COLS = ('u850', 'v850', 'u925', 'v925', 'rh850', 'rh700', 'pw', 'cape')      # 風與濕度取日平均；可降水量、CAPE 取日最大
S_FIRST, S_LAST = '2026-04-03', '2026-10-25'      # 單一報次 2026-04-02 起；10-26 起 FORMOSA 自己有存
P_FIRST, P_LAST = '2024-01-02', '2026-04-02'
CHECK = ('2026-12-19', '2026-12-12')              # 先抓兩天和自己的存檔重疊的，用來核對
NDAY, NPREV, CHUNK = 15, 7, 14
DAY_MAX, RUN_MAX, RATE = 8000, 2600, 560          # 每日、每輪、每分鐘的呼叫額度
ENS_KEEP = 1850                                   # 每日留給系集的額度：系集錯過就永遠補不回來，歷史預報晚一天沒關係
TPE = timezone(timedelta(hours=8))


def now():
    return datetime.now(TPE)


def add(d, k):
    return (datetime.strptime(d, '%Y-%m-%d') + timedelta(days=k)).strftime('%Y-%m-%d')


def cost(points, nvar, days):
    w = nvar / 10.0
    return points * max(1.0, w, w * days / 14.0)


class Quota(Exception):
    pass


class Down(Exception):
    """這個來源現在連不上（重試過了）。"""


class Client:
    """打 Open-Meteo：記帳、控速；被限流或拒絕就丟 Quota，不硬撞。"""

    def __init__(self, state, get=None, sleep=time.sleep, clock=time.time):
        self.s, self.sleep, self.clock, self.log, self.run = state, sleep, clock, [], 0.0
        if get is None:
            import requests
            get = requests.get
        self.http = get

    def left(self):
        d = datetime.now(timezone.utc).strftime('%Y-%m-%d')      # 上游以 UTC 日計額度
        if self.s.get('day') != d:
            self.s.update(day=d, spent=0)
        return min(DAY_MAX - self.s['spent'], RUN_MAX - self.run)

    def get(self, url, params, c):
        if c > self.left():
            raise Quota('本輪或本日額度已用完')
        while True:
            t = self.clock()
            self.log = [(a, b) for a, b in self.log if t - a < 61]
            if not self.log or sum(b for _, b in self.log) + c <= RATE:
                break
            self.sleep(max(1.0, 61 - (t - self.log[0][0])))
        self.log.append((self.clock(), c)); self.run += c; self.s['spent'] = round(self.s['spent'] + c)
        #  ★ 2026-12-26 根因修正：上游偶爾連線逾時或回 5xx，原本一遇到就整輪放棄，一個晚上只抓到 24 天風場。
        #    改為隔 10、30、60 秒再試；每分鐘的限流等一分鐘再試；每小時、每日的限流才停。
        for k, wait in enumerate((10, 30, 60, 0)):
            try:
                r = self.http(url, params=params, timeout=90)
                if r.status_code < 500 and not (r.status_code == 429 and 'inutely' in r.text and wait):
                    break
                why = f'HTTP {r.status_code}'
                wait = 65 if r.status_code == 429 else wait
            except OSError as e:                                 # requests 的連線與逾時錯誤都屬於這一類
                why = type(e).__name__
            if k == 3:
                raise Down(why)
            self.sleep(wait)
        if r.status_code == 429:
            raise Quota('上游限流：' + r.text[:80])
        if r.status_code in (401, 403):
            self.s['blocked'] = f'HTTP {r.status_code} {now():%Y-%m-%d}'
            raise Quota('上游拒絕存取')
        if r.status_code == 400:
            return None                                          # 參數不被接受（多半是那天沒有這個模式）
        r.raise_for_status()
        x = r.json()
        return x if isinstance(x, list) else [x]


# ── 時間：上游「時刻 T 的雨量＝前一小時累積」→ 00:00 那一筆屬於前一天 ──
def day_sums(times, vals):
    """逐時 → {日期: 日雨量}；24 小時有任何一小時沒有值，那天就不算。"""
    out = {}
    for t, v in zip(times, vals or []):
        d = (datetime.strptime(t, '%Y-%m-%dT%H:%M') - timedelta(hours=1)).strftime('%Y-%m-%d')
        out.setdefault(d, []).append(v)
    return {d: sum(x) for d, x in out.items() if len(x) == 24 and all(v is not None for v in x)}


def u16(a):
    return np.where(np.isfinite(a), np.minimum(np.round(np.nan_to_num(a) * 10), 65534), 65535).astype('<u2')


def enc(a):
    """日雨量 → 1 byte：開平方後量化，10 mm 誤差約 0.4、100 mm 約 1.3、最大 1,008 mm；255＝沒有資料。"""
    return np.where(np.isfinite(a), np.minimum(np.round(np.sqrt(np.maximum(np.nan_to_num(a), 0)) * 8), 254), 255).astype('u1')


def dec(b):
    return np.where(b == 255, np.nan, (b / 8.0) ** 2)


def save(path, **kw):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.tmp', 'wb') as f:
        np.savez_compressed(f, **kw)
    os.replace(path + '.tmp', path)


def points():
    """點位固定存在 archive/hist/towns.json：之後鄉鎮座標再調整，歷史樣本仍對得起來。"""
    p = os.path.join(HIST, 'towns.json')
    if not os.path.exists(p):
        with open(os.path.join(HERE, 'data.json'), encoding='utf-8') as f:
            T = json.load(f)['townships']
        os.makedirs(HIST, exist_ok=True)
        with open(p, 'w', encoding='utf-8') as f:
            json.dump({t['county'] + t['township']: [t['lat'], t['lng']] for t in T}, f, ensure_ascii=False)
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def _loc(pts):
    return {'latitude': ','.join(str(a) for a, _ in pts), 'longitude': ','.join(str(b) for _, b in pts), 'timezone': 'Asia/Taipei'}


def _series(h, var, model, n):
    a = h.get(f'{var}_{model}')
    return a if a is not None else h.get(var) if n == 1 else None


# ── ① 單一報次 ──
def single(cl, pts, issue):
    base = {'hourly': 'precipitation', 'run': add(issue, -1) + 'T12:00', 'forecast_days': 16}
    ms = list(MODELS.items())
    raw = cl.get(SINGLE, {**_loc(pts), **base, 'models': ','.join(m for _, m in ms)}, cost(len(pts), len(ms), 16))
    if raw is None:                               # 有模式沒有這一報：各用一個點試，只留有的
        ms = [(k, m) for k, m in ms if cl.get(SINGLE, {**_loc(pts[:1]), **base, 'models': m}, 2) is not None]
        raw = cl.get(SINGLE, {**_loc(pts), **base, 'models': ','.join(m for _, m in ms)}, cost(len(pts), len(ms), 16)) if ms else None
    if not raw or len(raw) != len(pts):
        return None
    a = np.full((len(ms), NDAY, len(pts)), np.nan)
    for j, loc in enumerate(raw):
        h = loc.get('hourly') or {}
        for i, (_, m) in enumerate(ms):
            s = day_sums(h.get('time') or [], _series(h, 'precipitation', m, len(ms)))
            for L in range(NDAY):
                a[i, L, j] = s.get(add(issue, L), np.nan)
    ok = [i for i in range(len(ms)) if np.isfinite(a[i]).any()]
    return ([ms[i][0] for i in ok], a[ok]) if len(ok) >= 3 else None


# ── ② 歷次預報（提前 1–7 天）──
def previous(cl, pts, d0, d1):
    ms, V = list(PREV_MODELS.items()), [f'precipitation_previous_day{k}' for k in range(1, NPREV + 1)]
    days = [add(d0, i) for i in range((datetime.strptime(d1, '%Y-%m-%d') - datetime.strptime(d0, '%Y-%m-%d')).days + 1)]
    a, nvar = np.full((len(days), len(ms), NPREV, len(pts)), np.nan), len(V) * len(ms)
    B = max(1, int(RATE // cost(1, nvar, len(days) + 1)))
    for b in range(0, len(pts), B):
        P = pts[b:b + B]
        raw = cl.get(PREV, {**_loc(P), 'hourly': ','.join(V), 'models': ','.join(m for _, m in ms), 'start_date': d0, 'end_date': add(d1, 1)},
                     cost(len(P), nvar, len(days) + 1))
        if not raw or len(raw) != len(P):
            return None
        for j, loc in enumerate(raw):
            h = loc.get('hourly') or {}
            for i, (_, m) in enumerate(ms):
                for k, v in enumerate(V):
                    s = day_sums(h.get('time') or [], h.get(f'{v}_{m}'))
                    for x, d in enumerate(days):
                        a[x, i, k, b + j] = s.get(d, np.nan)
    return days, [k for k, _ in ms], a


# ── ④ 風場與水氣 ──
def wx_days(h, m, days):
    """一個點、一個模式的逐時資料 → (日, 8)。風先拆成東西、南北分量再平均；當天不到 18 小時就不算。"""
    out, ix = np.full((len(days), len(WX_COLS)), np.nan), {d: i for i, d in enumerate(days)}
    T = h.get('time') or []
    A = np.array([[np.nan if x is None else x for x in (h.get(f'{v}_{m}') or [None] * len(T))] for v in WX_RAW], float)
    if not T:
        return out
    for s, d, k in ((0, 1, 0), (2, 3, 2)):
        r = np.radians(A[d]); A[s], A[d] = -A[s] * np.sin(r), -A[s] * np.cos(r)
    day = np.array([ix.get(t[:10], -1) for t in T])
    for i in range(len(days)):
        x = A[:, day == i]
        n = np.isfinite(x).sum(1)
        for j in range(len(WX_COLS)):
            if n[j] >= 18:
                out[i, j] = np.nanmax(x[j]) if WX_COLS[j] in ('pw', 'cape') else np.nanmean(x[j])
    return out


def wx(cl, url, days, extra):
    ms = list(WX_MODELS.items())
    raw = cl.get(url, {**_loc(WX_PTS), 'hourly': ','.join(WX_RAW), 'models': ','.join(m for _, m in ms), 'wind_speed_unit': 'ms', **extra},
                 cost(len(WX_PTS), len(WX_RAW) * len(ms), len(days) + 1))
    if not raw or len(raw) != len(WX_PTS):
        return None
    a = np.stack([np.stack([wx_days(loc.get('hourly') or {}, m, days) for loc in raw], 1) for _, m in ms])
    ok = [i for i in range(len(ms)) if np.isfinite(a[i, 0, :, :4]).all()]          # 至少第一天的風要齊
    return ([ms[i][0] for i in ok], a[ok]) if ok else None


def wx_single(cl, issue):
    return wx(cl, SINGLE, [add(issue, L) for L in range(NDAY)], {'run': add(issue, -1) + 'T12:00', 'forecast_days': 16})


def wx_month(cl, a, b):
    days = [add(a, i) for i in range((datetime.strptime(b, '%Y-%m-%d') - datetime.strptime(a, '%Y-%m-%d')).days + 1)]
    return wx(cl, PAST, days, {'start_date': a, 'end_date': b})


# ── ③ 系集成員 ──
def ens_points(P):
    return sorted({(round(a * 4) / 4, round(b * 4) / 4) for a, b in P})


def ensemble(cl, pts):
    G = ens_points(pts)
    n = sum(k for _, k in ENS_MODELS.values())
    B = max(1, int(RATE // cost(1, n, NDAY)))
    out = {k: np.full((len(G), m, NDAY), np.nan) for k, (_, m) in ENS_MODELS.items()}
    first = None
    for b in range(0, len(G), B):
        raw = cl.get(ENSEMBLE, {**_loc(G[b:b + B]), 'daily': 'precipitation_sum', 'models': ','.join(m for m, _ in ENS_MODELS.values()),
                                'forecast_days': NDAY, 'cell_selection': 'nearest'}, cost(len(G[b:b + B]), n, NDAY))
        if not raw or len(raw) != len(G[b:b + B]):
            return None
        for j, loc in enumerate(raw):
            d = loc.get('daily') or {}
            first = first or (d.get('time') or [None])[0]
            for k, (m, cnt) in ENS_MODELS.items():
                for q in range(cnt):
                    v = d.get(f'precipitation_sum_{m}' if q == 0 else f'precipitation_sum_member{q:02d}_{m}') or []
                    out[k][b + j, q, :len(v)] = [np.nan if x is None else x for x in v[:NDAY]]
    out = {k: enc(a) for k, a in out.items() if np.isfinite(a).mean() > .5}
    return (first, G, out) if first and len(out) >= 2 else None


def ens_path(d):
    return os.path.join(ENS, d[:4], d.replace('-', '') + '.npz')


def s_path(d):
    return os.path.join(HIST, 's', d.replace('-', '') + '.npz')


def p_path(d):
    return os.path.join(HIST, 'p', d.replace('-', '') + '.npz')


def w_path(d):
    return os.path.join(HIST, 'w', d.replace('-', '') + '.npz')


def a_path(d):
    return os.path.join(HIST, 'a', d[:7].replace('-', '') + '.npz')


PATH = {'s': s_path, 'p': p_path, 'w': w_path, 'a': a_path}


def key(x):
    return x[1] if x[0] in 'sp' else x[0] + x[1]


def todo(skip=(), today=None):
    """還沒抓的：先兩天核對用；風場與水氣很便宜（一兩個晚上抓完三年），排第二；再今年 4–10 月（最接近現在的模式版本）；
    最後歷次預報，5–10 月（梅雨、颱風季）優先。"""
    today = today or now().strftime('%Y-%m-%d')
    out = [('s', d, d) for d in CHECK]
    d = add(today, -1)                            # 昨天的報次一定已經齊了
    while d >= S_FIRST:
        out.append(('w', d, d)); d = add(d, -1)
    m = add(today[:8] + '01', -1)                 # 上個月月底往回，一次一個月
    while m >= P_FIRST:
        out.append(('a', m[:8] + '01', m)); m = add(m[:8] + '01', -1)
    d = S_LAST
    while d >= S_FIRST:
        out.append(('s', d, d)); d = add(d, -1)
    P, d = [], P_LAST
    while d >= P_FIRST:
        P.append(('p', max(P_FIRST, add(d, 1 - CHUNK)), d)); d = add(d, -CHUNK)
    out += sorted(P, key=lambda x: not 5 <= int(x[1][5:7]) <= 10)      # 穩定排序：季節內仍由近到遠
    return [x for x in out if key(x) not in skip and not os.path.exists(PATH[x[0]](x[1]))]


def check():
    """補抓的單一報次 vs FORMOSA 當天 05:30 存檔：{模式: [相關係數, 平均絕對差, 樣本]}，取第 1–5 天。"""
    import formosa_lead as FL
    with open(os.path.join(HERE, 'terrain_zones_official.json'), encoding='utf-8') as f:
        Z = json.load(f)
    snap, K, R = FL.Snapshots(os.path.join(HERE, 'archive', 'maps'), Z.get('zones', Z)), list(points()), {}
    for d in CHECK:
        s = snap.get(d) if os.path.exists(s_path(d)) else None
        if s is None:
            continue
        ix = [snap.keys.index(k) for k in K]
        with np.load(s_path(d), allow_pickle=False) as z:
            for i, m in enumerate(z['m'].tolist()):
                if m in s['segs']:
                    x = np.where(z['mm'][i, :5] == 65535, np.nan, z['mm'][i, :5] / 10.0)
                    y = FL.daily(s['segs'][m].astype(float))[ix, :5].T
                    R.setdefault(m, []).append((x.ravel(), y.ravel()))
    out = {}
    for m, v in R.items():
        x, y = (np.concatenate([p[j] for p in v]) for j in (0, 1))
        k = np.isfinite(x) & np.isfinite(y)
        if k.sum() > 100 and x[k].std() > 0 and y[k].std() > 0:
            out[m] = [round(float(np.corrcoef(x[k], y[k])[0, 1]), 3), round(float(abs(x - y)[k].mean()), 2), int(k.sum())]
    return out


def main(argv=(), get=None, sleep=time.sleep, t=None, clock=time.time):
    if '--check' in argv:
        print(json.dumps(check(), ensure_ascii=False)); return 0
    sp = os.path.join(HIST, 'state.json')
    try:
        with open(sp, encoding='utf-8') as f:
            S = json.load(f)
    except Exception:
        S = {}
    if os.path.exists(os.path.join(HERE, 'hist_stop')) or S.get('blocked'):
        print('歷史預報：已停用' + (f"（{S['blocked']}）" if S.get('blocked') else '')); return 0
    t, cl, n = t or now(), Client(S, get, sleep, clock), 0
    pts, today = list(points().values()), t.strftime('%Y-%m-%d')
    try:
        if t.hour >= 5 and not os.path.exists(ens_path(today)):
            r = ensemble(cl, pts)                      # 05 時起，前一日 12Z 的系集都已齊
            if r and r[0] == today:
                save(ens_path(today), pts=np.array(r[1]), at=np.array(t.strftime('%H:%M')), **r[2])
                print(f"系集成員：{today} 已存（{'、'.join(f'{k} {a.shape[1]}' for k, a in r[2].items())}；{len(r[1])} 格點）")
            else:
                print('系集成員：這一輪資料不完整，下一小時再試')
        skip = S.setdefault('skip', {})
        HOST, down, t0 = {'s': SINGLE, 'w': SINGLE, 'p': PREV, 'a': PAST}, set(), clock()
        while (t.hour >= 22 or t.hour < 5) and clock() - t0 < 800:
            q = [x for x in todo([k for k, v in skip.items() if v >= 3], today) if HOST[x[0]] not in down]
            if not q:
                print('歷史預報：沒有可抓的了'); break
            kind, a, b = q[0]
            need = {'s': cost(len(pts), len(MODELS), 16), 'p': cost(len(pts), NPREV * len(PREV_MODELS), CHUNK + 1)}.get(
                kind, cost(len(WX_PTS), len(WX_RAW) * len(WX_MODELS), 32))
            if need > cl.left() or S['spent'] + need > DAY_MAX - ENS_KEEP:      # 不夠抓完整一批就不開始，免得白花
                break
            try:
                r = single(cl, pts, a) if kind == 's' else previous(cl, pts, a, b) if kind == 'p' else wx_single(cl, a) if kind == 'w' else wx_month(cl, a, b)
            except Down as e:                              # 這個來源先放著，改抓別的來源；下一輪再回來
                down.add(HOST[kind]); print(f'  {HOST[kind].split("/")[2]} 連不上（{e}），這一輪改抓其他來源'); continue
            K = key(q[0])
            if r is None:
                skip[K] = skip.get(K, 0) + 1           # 連續 3 次拿不到就跳過，不卡住後面的
                print(f'  {K}：上游沒有完整資料（第 {skip[K]} 次）'); continue
            skip.pop(K, None)
            if kind in 'wa':
                save(PATH[kind](a), m=np.array(r[0]), v=np.array(WX_COLS), pts=np.array(WX_PTS), x=r[1].astype('<f2')); n += 1
                continue
            if kind == 's':
                save(s_path(a), m=np.array(r[0]), mm=u16(r[1])); n += 1
            else:
                for d, x in zip(r[0][::-1], r[2][::-1]):       # 第一天最後寫：它的檔案代表整段完成
                    save(p_path(d), m=np.array(r[1]), mm=u16(x)); n += 1
            if a == CHECK[1]:
                try:
                    S['check'] = check(); print('  和自己的存檔比對（相關、平均差、樣本）：', S['check'])
                except Exception as e:
                    print(f'  比對略過：{e}')
    except Quota as e:
        print(f'歷史預報：{e}')
    except Exception as e:
        print(f'歷史預報：本輪中止（{type(e).__name__}：{str(e)[:120]}）')
    S['left'] = len(todo(today=today)); S['updated'] = t.strftime('%Y-%m-%d %H:%M')
    os.makedirs(HIST, exist_ok=True)
    with open(sp, 'w', encoding='utf-8') as f:
        json.dump(S, f, ensure_ascii=False, separators=(',', ':'))
    print(f"歷史預報：本輪 {n} 天，用額度 {cl.run:.0f}（今日累計 {S.get('spent', 0)}），尚餘 {S['left']} 批")
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
