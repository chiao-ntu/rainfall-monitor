"""FORMOSA 分時距校驗與分時距權重（2026-12-24）

這支處理「愈遠的預報，誰比較可信」：

  ① 用「當時真的發布出去的預報」（archive/maps 的 05:30 快照）對照後來的實測，
     逐日、逐模式、逐時距（D+0 到 D+15）算校驗統計 → lead_stats.json
  ② 由 ① 算出各模式在不同時距的權重倍率 → data.json 的 blend_lead
     （前端 _blendQpf 每一段乘上去；沒有這個鍵時行為與舊版相同）
  ③ 後端版的 FORMOSA 融合 formosa_blend()，與前端 _blendQpf 同一套規則，
     讓融合結果本身也進存檔、也被校驗（test_lead_parity.js 逐鄉鎮比對兩邊）

★ 為什麼需要 ②：
   原本權重只看「昨日回算」（時距接近 0），同一組權重用到第 15 天。
   但短時距最準的模式，到第 5 天、第 10 天不一定最準。
★ 為什麼 ECMWF 在 D+0–3 乘 2：
   原本的成員清單裡 best 與 ecmwf 其實是同一個模式（Open-Meteo 在臺灣的
   best_match 就是 ECMWF IFS HRES），ECMWF 等於被算了兩次。直接拿掉一份，
   短時距的大雨會變差；所以把 best 併掉，但短時距明訂給 ECMWF 兩倍權重，
   第 4 天起回到一倍，由 ② 的實際校驗成績決定。
"""
import gzip
import json
import os
from datetime import datetime, timedelta

import numpy as np

LEAD_STATS_FILE = 'lead_stats.json'
MAP_DIR = os.path.join('archive', 'maps')
ISSUE_HH = '05'                       # 只用 05:30 那一報（一天一報，各日可比）
NLEAD = 16                            # D+0 … D+15
KEEP_DAILY = 120                      # 逐日統計保留天數；更早的併成月統計（永久）

ZONES = ('山區', '淺山區', '平地', '沿海地區')
ISLANDS = ('金門縣', '連江縣', '澎湖縣')   # 離島距離遠、樣本少，不併入本島的鄰域統計
MODELS = ('ecmwf', 'gfs', 'jma', 'aifs', 'aigfs', 'gem', 'ukmo', 'mf', 'icon', 'cma', 'cwa')
FIELD = {'graphcast': 'qpf_gc', 'cwa': 'qpf_cwa_q'}
BLOCK = ('cma', 'icon')               # 與 ADAPT_BLOCK／前端 BLEND_BLOCK 一致
AI = ('aifs', 'aigfs', 'gc', 'graphcast')
CWA_BLEND_W = 1.5                     # 與前端 CWA_BLEND_W 一致

# 分時距權重
EC_SHORT_W = 2.0                      # ECMWF 在 D+0–3 的倍率（見檔頭說明）
EC_SHORT_DAYS = 4
LEAD_GROUPS = ((0, 1), (2, 3), (4, 7), (8, 14))
LEAD_WIN_DAYS = 60                    # 用最近幾天的校驗成績
LEAD_N0 = 20                          # 樣本少時往 1 倍收縮
LEAD_CAP = 2.0                        # 倍率上下限：0.5–2.0

THR = (10, 30)                        # 日雨量門檻（mm）
ACC = {'w1': (0, 6), 'mid': (4, 7), 'w2': (7, 13)}   # 多日累積：第 1 週、D+4–7、第 2 週
ACC_THR = 50                          # 累積雨量門檻（mm）
FSS_KM = 50.0
MIN_OBS = 150                         # 有效鄉鎮數少於此不計

COLS = ('n', 'h10', 'm10', 'f10', 'h30', 'm30', 'f30', 'ae', 'fc', 'ob',
        'num10', 'den10', 'num30', 'den30')
ACC_COLS = ('n', 'h', 'm', 'f', 'ae', 'fc', 'ob', 'num', 'den')


# ══════════════════════════════════════════════════════════
#  快照 → 陣列
# ══════════════════════════════════════════════════════════
def _field(m):
    return FIELD.get(m, 'qpf_' + m)


def seg_array(towns, field, nseg=64):
    a = np.full((len(towns), nseg), np.nan)
    for i, t in enumerate(towns):
        q = t.get(field)
        if not isinstance(q, list):
            continue
        for j, v in enumerate(q[:nseg]):
            if v is not None:
                a[i, j] = v
    return a


# 05:30 那一報各模式「完整的預報天數」（由 50 份快照逐段量到；最後一天只有部分時段的不算完整）
OLD_FULL_DAYS = {'gfs': 15, 'ecmwf': 14, 'aifs': 14, 'jma': 10, 'gem': 9, 'icon': 7,
                 'ukmo': 6, 'mf': 4, 'cma': 4}


def mask_zero_tail(a, m):
    """舊快照：模式預報長度之後被補成 0 → 還原成「無資料」。

    ★ 2026-12-24 以前，後端把「沒有值」加總成 0。UKMO 只報到第 6 天、JMA 到第 10 天，
      之後的 0 不是「預報不下雨」。新快照（有 om_v）本來就留空，不經過這裡。"""
    a = a.copy()
    a[:, 4 * OLD_FULL_DAYS.get(m, NLEAD):] = np.nan
    return a


def daily(a):
    """(鄉鎮, 64 段) → (鄉鎮, 16 日)；四段有缺就是缺，不補 0。"""
    return a[:, :4 * NLEAD].reshape(len(a), NLEAD, 4).sum(2)


def town_key(t):
    return (t.get('county') or '') + (t.get('township') or '')


# ══════════════════════════════════════════════════════════
#  FORMOSA 融合（後端版；規則與前端 _blendQpf 相同）
# ══════════════════════════════════════════════════════════
def _mix(a, b):
    return b if a is None else a if b is None else a * 0.6 + b * 0.4


def _skill(sk, zone, m):
    v = ((sk or {}).get(zone) or {}).get(m) or {}
    s, l = v.get('short'), v.get('long')
    if not s and not l:
        return None, 0
    s, l = s or {}, l or {}
    return _mix(s.get('bias'), l.get('bias')), (s.get('n') or l.get('n') or 0)


def _bias_factor(v, bias, n, ai):
    if bias is None or not bias > 0 or n < 10:
        return np.ones_like(v)
    full = max(0.5, min(3.0 if ai else 2.0, bias))
    return 1 + (full - 1) * np.clip((np.abs(v) - 1.0) / 6.5, 0, 1)


def lead_table(blend_lead, m):
    """某模式 16 日的倍率；沒有 blend_lead（舊資料）時全為 1。"""
    x = ((blend_lead or {}).get('models') or {}).get(m)
    return np.array(x, float) if x else np.ones(NLEAD)


def formosa_blend(data, zones):
    """由 data.json／快照算出 FORMOSA 的 64 段雨量 (鄉鎮, 64)。

    ★ 不含「發布當下的觀測接管與無雨佐證剔除」：那兩步用到當時的雷達與實測，
      只影響目前這 1–2 段，而且事後拿實測去修預報再來校驗，等於拿答案改考卷。"""
    towns = data.get('townships') or []
    ab, sk, bl = data.get('adaptive_blend') or {}, data.get('model_skill') or {}, data.get('blend_lead')
    Z = np.array([zones.get(town_key(t)) or '平地' for t in towns])
    out = np.full((len(towns), 64), np.nan)
    cwa, cwa_raw = seg_array(towns, 'qpf_cwa_q'), seg_array(towns, 'qpf_cwa')
    cache = {}

    def arr(m):
        if m not in cache:
            cache[m] = seg_array(towns, _field(m))
        return cache[m]

    for z in ZONES:
        ix = np.where(Z == z)[0]
        if not len(ix):
            continue
        ws = (ab.get(z) or {}).get('models') or {m: 1.0 for m in ('ecmwf', 'gfs', 'jma', 'aifs')}
        mem = [(m, w) for m, w in ws.items() if m not in BLOCK and np.isfinite(arr(m)[ix]).any()]
        if not mem:
            continue
        V, W = [], []
        for m, w in mem:
            x = arr(m)[ix]
            b, n = _skill(sk, z, m)
            V.append(x * _bias_factor(x, b, n, m in AI))
            W.append(np.isfinite(x) * (w * np.repeat(lead_table(bl, m), 4))[None, :])
        V, W = np.stack(V), np.stack(W)
        navail = np.isfinite(V).any(2).sum(0)              # 每個鄉鎮有資料的成員數
        c = cwa[ix]
        wa = np.where(np.isfinite(c), W.sum(0) / np.maximum(1, np.isfinite(V).sum(0)) * CWA_BLEND_W, 0)
        VV, WW = np.concatenate([V, c[None]]), np.concatenate([W, wa[None]])
        has = np.isfinite(VV)
        cnt = has.sum(0)
        srt = np.sort(np.where(has, VV, np.inf), 0)
        med = np.take_along_axis(srt, np.minimum(cnt // 2, np.maximum(cnt - 1, 0))[None], 0)[0]
        hi = has & (VV > np.maximum(50, 3 * med))          # 唯一一個遠高於中位數者降權
        WW = np.where(hi & (hi.sum(0) == 1), WW * 0.35, WW)
        sw = WW.sum(0)
        r = (np.where(has, VV, 0) * WW).sum(0) / np.where(sw > 0, sw, np.nan)
        vm = np.where(np.isfinite(V), V, np.nan)
        with np.errstate(all='ignore'):
            lo_, hi_ = np.fmin.reduce(vm, 0), np.fmax.reduce(vm, 0)
            r = np.where(np.isfinite(c) & (hi_ > 30) & (hi_ > lo_ * 6), c, r)   # 分歧過大以 CWA 為準
        one = navail == 1                                  # 只有一個成員：直接用它（與前端相同）
        if one.any():
            raw = np.stack([arr(m)[ix] for m, _ in mem])
            r[one] = np.nansum(np.where(np.isfinite(raw), raw, 0), 0)[one]
            r[one] = np.where(np.isfinite(raw).any(0)[one], r[one], np.nan)
        out[ix] = r
    for i, t in enumerate(towns):                          # 官方真值段直接採用
        for s in t.get('official_segs') or []:
            if 0 <= s < 64 and np.isfinite(cwa_raw[i, s]):
                out[i, s] = cwa_raw[i, s]
    return np.floor(out * 10 + 0.5) / 10


def to_lists(a):
    return [[None if not np.isfinite(v) else float(v) for v in row] for row in a]


# ══════════════════════════════════════════════════════════
#  校驗統計
# ══════════════════════════════════════════════════════════
def _neigh(towns):
    lat = np.array([t.get('lat') or np.nan for t in towns], float)
    lng = np.array([t.get('lng') or np.nan for t in towns], float)
    dx = (lng[:, None] - lng[None]) * 111.32 * np.cos(np.radians(23.7))
    dy = (lat[:, None] - lat[None]) * 110.8
    return np.hypot(dx, dy) <= FSS_KM


def _cmp(f, o, main, nb, thr):
    """一個門檻：命中、漏報、誤報、FSS 分子與分母。"""
    ok = np.isfinite(f) & np.isfinite(o) & main
    if ok.sum() < MIN_OBS:
        return None
    a, b = f[ok] >= thr, o[ok] >= thr
    w = nb[np.ix_(ok, ok)]
    k = w.sum(1)
    pf, po = (w @ a.astype(float)) / k, (w @ b.astype(float)) / k
    return (int((a & b).sum()), int((~a & b).sum()), int((a & ~b).sum()),
            round(float(((pf - po) ** 2).sum()), 2), round(float((pf ** 2 + po ** 2).sum()), 2))


def day_row(f, o, main, nb):
    ok = np.isfinite(f) & np.isfinite(o) & main
    if ok.sum() < MIN_OBS:
        return None
    c1, c2 = _cmp(f, o, main, nb, THR[0]), _cmp(f, o, main, nb, THR[1])
    return [int(ok.sum()), *c1[:3], *c2[:3], round(float(np.abs(f[ok] - o[ok]).sum()), 1),
            round(float(f[ok].sum()), 1), round(float(o[ok].sum()), 1), c1[3], c1[4], c2[3], c2[4]]


def acc_row(f, o, main, nb):
    ok = np.isfinite(f) & np.isfinite(o) & main
    if ok.sum() < MIN_OBS:
        return None
    c = _cmp(f, o, main, nb, ACC_THR)
    return [int(ok.sum()), *c[:3], round(float(np.abs(f[ok] - o[ok]).sum()), 1),
            round(float(f[ok].sum()), 1), round(float(o[ok].sum()), 1), c[3], c[4]]


def _add(dst, src):
    for m, by in src.items():
        d = dst.setdefault(m, {})
        for k, row in by.items():
            d[k] = [round(a + b, 2) for a, b in zip(d[k], row)] if k in d else list(row)


class Snapshots:
    """讀 archive/maps 的 05:30 快照；只留校驗要用的陣列，不把整份 JSON 留在記憶體。"""

    def __init__(self, map_dir, zones):
        self.dir, self.zones, self.mem = map_dir, zones, {}
        self.keys = None
        self.dates = sorted(f'{f[:4]}-{f[4:6]}-{f[6:8]}' for f in os.listdir(map_dir)
                            if f.endswith(ISSUE_HH + '.json.gz') and len(f) == 18) if os.path.isdir(map_dir) else []

    def get(self, date):
        if date in self.mem:
            return self.mem[date]
        if date not in self.dates:
            return None
        p = os.path.join(self.dir, date.replace('-', '') + ISSUE_HH + '.json.gz')
        try:
            with gzip.open(p, 'rt', encoding='utf-8') as f:
                d = json.load(f)
        except Exception as e:
            print(f"    分時距校驗：{date} 快照讀取失敗，略過（{e}）")
            self.mem[date] = None
            return None
        T = d.get('townships') or []
        keys = [town_key(t) for t in T]
        if self.keys is None:
            self.keys = keys
            self.main = np.array([(t.get('county') or '') not in ISLANDS for t in T])
            self.nb = _neigh(T)
        if keys != self.keys:                       # 順序不同就依鍵重排；缺的鄉鎮留空
            by = dict(zip(keys, T))
            T = [by.get(k) or {'county': '', 'township': ''} for k in self.keys]
            d['townships'] = T
        old = not d.get('om_v')                     # 舊快照：預報長度之後被補 0
        fc = {}
        for m in MODELS:
            a = seg_array(T, _field(m))
            if old and m != 'cwa':
                a = mask_zero_tail(a, m)
            if np.isfinite(a).any():
                fc[m] = daily(a)
        b = seg_array(T, 'qpf_formosa')
        fc['blend'] = daily(b if np.isfinite(b).any() else formosa_blend(d, self.zones))
        ob = {}
        for j in range(1, 6):
            v = np.array([np.nan if (len(t.get('daily_rain') or []) <= j or t['daily_rain'][j] is None
                                     or t.get('obs_src') in ('neighbor', 'qpesums')) else t['daily_rain'][j]
                          for t in T], float)
            ob[j] = v
        self.mem[date] = {'fc': fc, 'obs': ob}
        return self.mem[date]

    def obs(self, date):
        """date 當天的實測：優先取隔天 05:30 快照，隔天沒有就往後找（最多 5 天）。"""
        d0 = datetime.strptime(date, '%Y-%m-%d')
        for j in range(1, 6):
            s = self.get((d0 + timedelta(days=j)).strftime('%Y-%m-%d'))
            if s is not None and np.isfinite(s['obs'][j]).sum() >= MIN_OBS:
                return s['obs'][j]
        return None

    def trim(self, before):
        for k in [k for k in self.mem if k < before]:
            del self.mem[k]


def update_lead_stats(zones, now, stats_file=LEAD_STATS_FILE, map_dir=MAP_DIR):
    """補算還沒算過的日子並寫檔。回傳 stats。缺幾天就補幾天，不需要人工回補。"""
    try:
        with open(stats_file, encoding='utf-8') as f:
            st = json.load(f)
    except Exception:
        st = {}
    st.setdefault('days', {}); st.setdefault('months', {})
    snap = Snapshots(map_dir, zones)
    if not snap.dates:
        return st
    shift = lambda d, k: (datetime.strptime(d, '%Y-%m-%d') + timedelta(days=k)).strftime('%Y-%m-%d')
    today = now.strftime('%Y-%m-%d')
    v = max(snap.dates[0], shift(st['through'], 1) if st.get('through') else snap.dates[0])
    n_new = 0
    while v < today:
        ob = snap.obs(v)
        if ob is None:
            #  隔天的快照還沒出來就先停；已經過了 5 天仍沒有實測，代表那天真的缺，跳過
            if shift(v, 5) >= today:
                break
            st['through'] = v
            v = shift(v, 1)
            continue
        day = {}
        for L in range(NLEAD):
            s = snap.get(shift(v, -L))
            if s is None:
                continue
            for m, a in s['fc'].items():
                r = day_row(a[:, L], ob, snap.main, snap.nb)
                if r:
                    day.setdefault(m, {})[str(L)] = r
        for k, (a0, a1) in ACC.items():             # 累積視窗在最後一天結束時計算
            s = snap.get(shift(v, -a1))
            os_ = [snap.obs(shift(v, -i)) for i in range(a1 - a0 + 1)]
            if s is None or any(o is None for o in os_):
                continue
            oa = np.sum(os_, axis=0)
            for m, a in s['fc'].items():
                r = acc_row(a[:, a0:a1 + 1].sum(1), oa, snap.main, snap.nb)
                if r:
                    day.setdefault(m, {})[k] = r
        if day:
            st['days'][v] = day
            n_new += 1
        st['through'] = v
        v = shift(v, 1)
        snap.trim(shift(v, -NLEAD))
    cut = (now - timedelta(days=KEEP_DAILY)).strftime('%Y-%m-%d')
    for d in sorted(k for k in st['days'] if k < cut):
        _add(st['months'].setdefault(d[:7], {}), st['days'].pop(d))
    st.update(v=1, cols=list(COLS), acc_cols=list(ACC_COLS), thr=list(THR), acc={k: list(x) for k, x in ACC.items()},
              acc_thr=ACC_THR, fss_km=FSS_KM, issue=ISSUE_HH + ':30')
    if n_new:
        print(f"  分時距校驗：新增 {n_new} 天，累積到 {st.get('through')}"
              f"（逐日 {len(st['days'])} 天、月統計 {len(st['months'])} 個月）")
    return st


def save_lead_stats(st, stats_file=LEAD_STATS_FILE):
    with open(stats_file, 'w', encoding='utf-8') as f:
        json.dump(st, f, ensure_ascii=False, separators=(',', ':'))


# ══════════════════════════════════════════════════════════
#  分時距權重倍率
# ══════════════════════════════════════════════════════════
def lead_factors(st, now):
    """由校驗統計算各模式 16 日的權重倍率。

    ★ 逐時距和「同一時距的各模式平均」比，再在組內合併 —— 各模式預報長度不同
      （UKMO 只到第 6 天、GEM 到第 9 天），直接合併會讓只有短時距成績的模式占便宜。
    ★ 樣本少時往 1 倍收縮（LEAD_N0），上下限 0.5–2.0：前期不會因為幾天的好運大幅偏向某個模式。
    """
    lo = (now - timedelta(days=LEAD_WIN_DAYS)).strftime('%Y-%m-%d')
    hi = now.strftime('%Y-%m-%d')
    days = [d for k, d in (st.get('days') or {}).items() if lo <= k < hi]
    skip = BLOCK + ('blend', 'cwa')
    names = sorted({m for d in days for m in d if m not in skip} | {'ecmwf'})
    out = {m: [1.0] * NLEAD for m in names}
    info = {}
    for g0, g1 in LEAD_GROUPS:
        num, den, n = {}, {}, {}
        for L in range(g0, g1 + 1):
            c = {}
            for d in days:
                for m in names:
                    r = (d.get(m) or {}).get(str(L))
                    if r:
                        h, u = r[1], r[1] + r[2] + r[3]
                        a = c.setdefault(m, [0, 0, 0])
                        a[0] += h; a[1] += u; a[2] += 1
            if len(c) < 3:
                continue
            mu = sum(h / max(1, u) for h, u, _ in c.values()) / len(c)
            for m, (h, u, k) in c.items():
                num[m] = num.get(m, 0) + h
                den[m] = den.get(m, 0) + mu * max(1, u)
                n[m] = n.get(m, 0) + k
        for m in num:
            r = num[m] / max(1e-6, den[m])
            f = max(1 / LEAD_CAP, min(LEAD_CAP, (r * n[m] + LEAD_N0) / (n[m] + LEAD_N0)))
            for L in range(g0, (NLEAD if g1 == 14 else g1 + 1)):
                out[m][L] = f
            info.setdefault(f'D+{g0}-{g1}', {})[m] = {'x': round(f, 2), 'n': n[m]}
    for L in range(EC_SHORT_DAYS):
        out['ecmwf'][L] *= EC_SHORT_W
    return {'v': 1, 'models': {m: [round(x, 3) for x in a] for m, a in out.items()},
            'through': st.get('through'), 'info': info}
