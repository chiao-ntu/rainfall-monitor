"""FORMOSA 融合、分時距校驗與校正（2026-12-24 建立；2026-12-25 加入鄉鎮地形倍率、點雨量分布與氣象署 WRF）

這支處理「愈遠的預報該信誰、雨量大小怎麼還原到鄉鎮」：

  ① 用「當時真的發布出去的預報」（archive/maps 的 05:30 快照）對照後來的實測，
     逐日、逐模式、逐時距、逐地形、逐雨量門檻算校驗統計 → archive/verify/
  ② 由 ① 算出各模式在不同時距的權重 → blend_lead.models
  ③ 融合之後做三層校正（都只用過去 60 天、當時已有實測的日子）：
       a. 雨量分布：多模式平均會把雨量攤平，依「地形 × 時距」把分布對回實測 → blend_lead.cal
       b. 鄉鎮地形：同樣的天氣型態下，哪些鄉鎮的實測總是比預報多／少 → blend_lead.loc
          倍率只在 50 公里內重新分配雨量：該帶總雨量若因此變少，全數補回；變多則只收回一半
          （少了這一步，第 4–7 天達 30 mm 的雨區會縮到實測的一半，大範圍豪雨日也會報得太小）→ blend_lead.con
       c. 點雨量分布（只用在警戒軌道）：同樣的預報雨量，實測落點的第 80 百分位 → blend_lead.pt
     b、c 依「這次預報的雨區型態」與過去各次預報的相似度加權（類比法），概念同 ECMWF 的 ecPoint：
     網格平均的預報，要依當時的天氣條件換算成地面一個點實際會量到的雨。
     天氣型態和過去 60 天都不像時（例如冬季資料遇到颱風），倍率會自動回到 1，不硬套。
  ④ 後端版的 FORMOSA 融合 formosa_blend()，與前端 _blendQpf 同一套規則，
     讓融合結果本身也進存檔、也被校驗（test_lead_parity.js 逐鄉鎮比對兩邊）

★ 各項設定依 50 份 05:30 存檔的滾動回測選定：
  - 權重＝成績比的 4 次方（上限 4 倍），並給 EC-AIFS 起始倍率（愈遠愈高）。
  - 第 4–7 天各模式的雨帶位置開始錯開 → 在開平方後的雨量上平均。
  - 第 8 天以後位置誤差大，校正雨量只會把錯的地方放大 → 不做 ③。
  - 氣象署 WRF 3 公里（只到第 4 天）直接參與融合，成績差時權重自動降到 0，成績回升再自動加入。
★ 沒有 blend_lead、或 v=1（舊快照回看）時，一律用當時的算法。
"""
import gzip
import json
import os
import warnings
from datetime import datetime, timedelta

import numpy as np

MAP_DIR = os.path.join('archive', 'maps')
#  ★ 統計放在 archive/ 底下：workflow 本來就會把 archive/ 整個存回 repo，
#    不必另外改 workflow（lead_stats.json 就是因為 workflow 沒跟著更新而停在 12/23）。
VERIFY_DIR = os.path.join('archive', 'verify')
ISSUE_HH = '05'                       # 只用 05:30 那一報（一天一報，各日可比）
NLEAD = 16                            # D+0 … D+15
NSCORE = 15                           # 校驗到 D+14（D+15 只有部分時段）

ZONES = ('山區', '淺山區', '平地', '沿海地區')
ISLANDS = ('金門縣', '連江縣', '澎湖縣')   # 離島距離遠、樣本少，不併入本島的鄰域統計
MODELS = ('ecmwf', 'gfs', 'jma', 'aifs', 'aigfs', 'gem', 'ukmo', 'mf', 'icon', 'cma', 'cwa', 'wrf')
FIELD = {'graphcast': 'qpf_gc', 'cwa': 'qpf_cwa_q'}
BLOCK = ('cma', 'icon')               # 與 ADAPT_BLOCK／前端 BLEND_BLOCK 一致
AI = ('aifs', 'aigfs', 'gc', 'graphcast')
CWA_BLEND_W = 1.5                     # 與前端 CWA_BLEND_W 一致

# ── 融合與校正的設定 ──
BLEND_V = 4                           # 演算法代號：改了算法就加 1，歷史成績會自動用新算法重算
LEAD_GROUPS = ((0, 1), (2, 3), (4, 7), (8, 14))
LEAD_WIN_DAYS = 60                    # 用最近幾天的校驗成績
#   每一組：成績比的次方、收縮樣本數、倍率上限、EC-AIFS 起始倍率、雨量還原強度
LEAD_RULE = ((4, 30, 4.0, 3.0, .85), (4, 30, 4.0, 4.0, .85), (4, 30, 4.0, 4.0, .85), (2, 40, 2.0, 6.0, 0.0))
BLEND_PW = [1.0] * 4 + [0.5] * 4 + [1.0] * 8   # 平均用的次方：1＝直接平均、0.5＝開平方後平均
CAL_Q = np.append(np.linspace(0, 1, 41)[:-1] ** .5, .995)   # 還原表的分位點（高雨量端較密）
CAL_N0 = 6                            # 樣本（日×時距）少時往「不還原」收縮
CAL_MIN_PAIRS = 4
CAL_CAP = 3.0                         # 單日雨量最多放大 3 倍（或 +5 mm）
WRF_PRIOR = (2.0, 2.0, 1.0, 1.0)      # 氣象署 WRF 3 公里的起始倍率（還沒有成績時）
WRF_DROP = (0.3, 20)                  # 成績倍率低於 0.3、且已有 20 筆以上 → 權重歸零
SIM_H = 1.5                           # 天氣型態相似度的寬度（標準化距離）
LOC_K, LOC_CAP = 60.0, 3.0            # 鄉鎮地形倍率：收縮量（mm）、上下限倍數
CON_KM, CON_MM, CON_DOWN = 50.0, 5.0, 0.5   # 鄰域守恆：半徑（km）、收縮量（mm）、「變多時」收回的比例
PT_Q, PT_A, PT_MAX = 0.8, (8, 15, 25, 40), 60.0   # 警戒軌道：百分位、預報雨量級距、最多對前 60 mm 作用

THR = (10, 30, 50, 80, 200)           # 日雨量門檻（mm）
ACC = {'w1': (0, 6), 'mid': (4, 7), 'w2': (7, 13), 'w12': (0, 13)}   # 第 1 週、D+4–7、第 2 週、兩週合計
ACC_THR = (50, 100, 200, 350, 500)    # 累積雨量門檻（mm）
FSS_KM = 50.0
#  2026-12-25 以前：旗津區的座標落在東沙、口湖鄉落在外海；旗津區與中正區的雨量混入遠方離島測站
GEO_BAD_FC = ('高雄市旗津區', '雲林縣口湖鄉')
GEO_BAD_OB = ('高雄市旗津區', '基隆市中正區')
GEO_FIX = {'高雄市旗津區': (22.5823, 120.2891), '雲林縣口湖鄉': (23.5726, 120.1716)}   # 舊快照的座標改用更正後的位置
MIN_OBS = 150                         # 有效鄉鎮數少於此不計
MIN_COVER = 0.9                       # 模式要涵蓋九成以上有實測的鄉鎮才計分
COLS = ('n', 'ae', 'se', 'fc', 'ob')  # 之後每個門檻接 命中、漏報、誤報、FSS 分子、FSS 分母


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


def _blend_v1(data, zones):
    """第 1 版融合（blend_lead 沒有或 v=1）：回看舊快照、或分時距統計不可用時的退路。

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


def members(ab, zone, have, models=None):
    """這個地形參與融合的模式：每日自適應名單（排除近期亂報者）∩ 這一報有資料的，再加氣象署 WRF。

    ★ WRF 不經過自適應名單（那份名單只看 Open-Meteo 的模式），去留由分時距成績決定；
      blend_lead.models 沒有 wrf（12/25 以前的快照）就不加入，回看時仍是當時的算法。"""
    ws = ((ab or {}).get(zone) or {}).get('models') or {m: 1.0 for m in ('ecmwf', 'gfs', 'jma', 'aifs')}
    out = [m for m in ws if m not in BLOCK and m in have]
    return out + ['wrf'] if 'wrf' in have and 'wrf' in (models or {}) and 'wrf' not in out else out


def blend_raw(segs, cwa, Z, ab, models, pw):
    """分時距權重融合（尚未校正雨量）。segs：{模式: (鄉鎮, 64)}；回傳 (鄉鎮, 64)。"""
    n = len(Z)
    out = np.full((n, 64), np.nan)
    pw = np.repeat(np.array(pw, float), 4)[None, :64]
    for z in ZONES:
        ix = np.where(Z == z)[0]
        if not len(ix):
            continue
        mem = [m for m in members(ab, z, segs, models) if np.isfinite(segs[m][ix]).any()]
        if not mem:
            continue
        V = np.stack([segs[m][ix] for m in mem])
        W = np.stack([np.isfinite(segs[m][ix]) * np.repeat(lead_table({'models': models}, m), 4)[None, :] for m in mem])
        V = np.where(W > 0, V, np.nan)                     # 權重歸零的模式完全不參與（含中位數與分歧判斷）
        c = cwa[ix] if cwa is not None else np.full((len(ix), 64), np.nan)
        k = np.isfinite(V).sum(0)
        wa = np.where(np.isfinite(c) & (k > 0), W.sum(0) / np.maximum(1, k) * CWA_BLEND_W, 0)
        VV, WW = np.concatenate([V, np.where(k > 0, c, np.nan)[None]]), np.concatenate([W, wa[None]])
        has = np.isfinite(VV)
        cnt = has.sum(0)
        srt = np.sort(np.where(has, VV, np.inf), 0)
        med = np.take_along_axis(srt, np.minimum(cnt // 2, np.maximum(cnt - 1, 0))[None], 0)[0]
        hi = has & (VV > np.maximum(50, 3 * med))          # 唯一一個遠高於中位數者降權
        WW = np.where(hi & (hi.sum(0) == 1), WW * 0.35, WW)
        sw = WW.sum(0)
        x = np.where(has, np.maximum(np.where(has, VV, 0), 0) ** pw, 0)
        r = ((x * WW).sum(0) / np.where(sw > 0, sw, np.nan)) ** (1 / pw)
        with np.errstate(all='ignore'):
            lo_, hi_ = np.fmin.reduce(V, 0), np.fmax.reduce(V, 0)
            r = np.where(np.isfinite(c) & (hi_ > 30) & (hi_ > lo_ * 6), c, r)   # 分歧過大以 CWA 為準
        out[ix] = r
    return out


def cal_fit(f, o, Z, main):
    """雨量還原表：每個地形一組 [融合分位值, 實測分位值]。f、o：(日×時距, 鄉鎮)。"""
    T = {}
    for z in ZONES:
        k = (Z == z) & main
        a, b = f[:, k].ravel(), o[:, k].ravel()
        ok = np.isfinite(a) & np.isfinite(b)
        if ok.sum() < 300:
            continue
        x, y = np.quantile(a[ok], CAL_Q), np.quantile(b[ok], CAL_Q)
        X, Y = [], []
        for u, v in zip(np.round(x, 2), np.round(y, 1)):      # 同一個 x 只留一點（取較大的 y）
            if X and u <= X[-1]:
                Y[-1] = max(Y[-1], float(v))
            else:
                X.append(float(u)); Y.append(float(v))
        if len(X) >= 3:
            T[z] = [X, Y]
    return T


def cal_apply(x, X, Y, s):
    """單日雨量 x（陣列）套還原表；s＝強度 0–1。與前端 calDay() 同一條公式。"""
    v = np.interp(x, X, Y)
    v = np.where(x > X[-1], x + (Y[-1] - X[-1]), v)
    v = np.clip(v, x / CAL_CAP, np.maximum(x * CAL_CAP, x + 5))
    y = (1 - s) * x + s * np.maximum(v, 0)
    return np.where(x < 0.1, x, y)


def add_loc(y, r, top):
    """鄉鎮地形倍率 r：只作用在訓練資料看過的雨量範圍（top＝該地形還原表的最大實測值）內，
    超出的部分不放大 —— 颱風等級的雨量不會被冬季學到的倍率再乘一次。與前端 _calibrate 相同。"""
    return y + (r - 1) * np.minimum(y, top)


def conserve(y0, y1, near):
    """鄰域守恆倍率：y0＝地形倍率之前、y1＝之後的日雨量（最後一維是鄉鎮）；near：50 公里內的本島鄉鎮 (N, N)。

    地形倍率代表的是「同一帶之內，哪裡比較多、哪裡比較少」，不應該改變這一帶總共下多少雨。"""
    a, b = (np.where(np.isfinite(v), v, 0) @ near.T for v in (y0, y1))
    q = np.clip((a + CON_MM) / (b + CON_MM), .5, 2.0)
    q = np.where(q < 1, q ** CON_DOWN, q)
    return np.where(near.any(1), q, 1.0)               # 離島不調整


def calibrate(raw, Z, cal, official=None, loc=None, con=None):
    """逐日校正雨量：一天四段用同一個倍率。有官方真值段的那一天不動。loc、con：(鄉鎮, 16) 的地形倍率、鄰域守恆倍率。"""
    out = raw.copy()
    if not cal:
        return out
    D = daily(raw)
    off = np.zeros(D.shape, bool)
    for i, s in enumerate(official or []):
        for k in s:
            if 0 <= k < 64:
                off[i, k >> 2] = True
    for g0, g1 in LEAD_GROUPS:
        c = cal.get(f'{g0}-{g1}')
        if not c or not c.get('s'):
            continue
        for z, (X, Y) in (c.get('t') or {}).items():
            ix = np.where(Z == z)[0]
            for L in range(g0, NLEAD if g1 == 14 else g1 + 1):
                d = D[ix, L]
                ok = np.isfinite(d) & (d >= 0.1) & ~off[ix, L]
                if not ok.any():
                    continue
                x = np.where(ok, d, 1.0)
                y = cal_apply(x, X, Y, c['s'])
                if loc is not None:
                    y = add_loc(y, loc[ix, L], Y[-1])
                if con is not None:
                    y = y * con[ix, L]
                k = np.where(ok, y / x, 1.0)
                out[ix, 4 * L:4 * L + 4] *= k[:, None]
    return out


# ══════════════════════════════════════════════════════════
#  鄉鎮地形倍率與點雨量分布（依天氣型態相似度加權）
# ══════════════════════════════════════════════════════════
def rain_shape(D, Z, reg):
    """雨區型態：北、中、南、東 × 山區／平地沿海 八個區塊的平均雨量（開平方）。D：(…, 鄉鎮)。"""
    y = np.sqrt(np.maximum(D, 0))
    hi = np.isin(Z, ZONES[:2])
    out = []
    for r in 'NCSE':
        for h in (True, False):
            k = (reg == r) & (hi == h)
            out.append(np.nanmean(y[..., k], -1) if k.any() else np.full(y.shape[:-1], np.nan))
    return np.stack(out, -1)


def wquantile(v, w, q):
    s = np.argsort(v)
    v, w = v[s], w[s]
    return float(np.interp(q, (np.cumsum(w) - .5 * w) / w.sum(), v))


def localize(p, tr, D, Z, reg, main, near):
    """這一報的鄉鎮地形倍率、鄰域守恆倍率與點雨量分布。

    p：blend_params 的結果；tr：訓練樣本 {'f': (樣本, 鄉鎮) 融合日雨量, 'o': 對應實測, 'L': 時距}；
    D：這一報融合後、校正前的日雨量 (鄉鎮, 16)；near：50 公里內的本島鄉鎮。
    回傳 (loc (鄉鎮, 16), con (鄉鎮, 16), pt {時距: {地形: 倍率}})。
    ★ 相似的過去樣本才有份量：總和不夠時倍率往 1 收縮，天氣型態沒出現過就等於不校正。"""
    loc, con, pt = np.ones((len(Z), NLEAD)), np.ones((len(Z), NLEAD)), {}
    near = near.astype(float)
    for g0, g1 in LEAD_GROUPS:
        c = (p.get('cal') or {}).get(f'{g0}-{g1}')
        k = (tr['L'] >= g0) & (tr['L'] <= g1)
        if not c or not c.get('t') or k.sum() < CAL_MIN_PAIRS:
            continue
        f, o = tr['f'][k], tr['o'][k]
        C, top = np.full(f.shape, np.nan), np.zeros(len(Z))
        for z, (X, Y) in c['t'].items():
            i = Z == z
            C[:, i], top[i] = cal_apply(f[:, i], X, Y, c['s']), Y[-1]
        ok = np.isfinite(C) & np.isfinite(o)
        with warnings.catch_warnings():               # 整區缺資料時回傳缺值即可，不必警告
            warnings.simplefilter('ignore', RuntimeWarning)
            S = rain_shape(f, Z, reg)
            sd = np.nanstd(S, 0) + .3
        for L in range(g0, g1 + 1):
            if not np.isfinite(D[main, L]).mean() > .5:
                continue
            with warnings.catch_warnings():
                warnings.simplefilter('ignore', RuntimeWarning)
                d2 = np.nanmean(((S - rain_shape(D[:, L], Z, reg)) / sd) ** 2, 1)
            w = np.nan_to_num(np.exp(-.5 * d2 / SIM_H ** 2))
            W = w[:, None] * ok
            r = ((W * np.where(ok, o, 0)).sum(0) + LOC_K) / ((W * np.where(ok, C, 0)).sum(0) + LOC_K)
            loc[:, L] = r = np.round(np.clip(r, 1 / LOC_CAP, LOC_CAP), 2)
            y0 = np.full(len(Z), np.nan)
            for z, (X, Y) in c['t'].items():
                i = Z == z
                y0[i] = cal_apply(D[i, L], X, Y, c['s'])
            con[:, L] = np.round(conserve(y0, add_loc(y0, r, top), near), 2)
            CC = add_loc(C, r, top)
            CC = CC * conserve(C, CC, near)
            for z in c['t']:
                i = (Z == z) & main
                a, b, ww = CC[:, i].ravel(), o[:, i].ravel(), np.repeat(w, i.sum())
                g = np.isfinite(a) & np.isfinite(b) & (a >= 5)
                a, b, ww = a[g], b[g], ww[g]
                row = []
                for u in PT_A:
                    kw = ww * np.exp(-.5 * (np.log(a / u) / .35) ** 2)
                    row.append(round(max(1.0, wquantile(b / a, kw, PT_Q)), 2) if kw.sum() > 15 else 1.0)
                pt.setdefault(str(L), {})[z] = row
    return loc, con, pt


def point_q(y, row):
    """校正後日雨量 y → 點雨量分布的第 80 百分位（警戒軌道用；與前端 pointQ() 相同）。"""
    m = np.interp(y, (2,) + PT_A, [1.0] + list(row))
    return y + (m - 1) * np.minimum(y, PT_MAX)


def _loc_table(bl, towns, key='loc'):
    x = bl.get(key)
    if not x:
        return None
    out = np.ones((len(towns), NLEAD))
    for i, t in enumerate(towns):
        v = x.get(town_key(t))
        if v:
            out[i, :len(v)] = np.array(v, float) / 100
    return out


def _blend_input(data, zones):
    """data.json → 融合前的各模式陣列。"""
    bl, towns, ab = data.get('blend_lead') or {}, data.get('townships') or [], data.get('adaptive_blend')
    Z = np.array([zones.get(town_key(t)) or '平地' for t in towns])
    names = {m for z in ZONES for m in (((ab or {}).get(z) or {}).get('models') or {})} | {'ecmwf', 'gfs', 'jma', 'aifs', 'wrf'}
    segs = {m: seg_array(towns, _field(m)) for m in names if m not in BLOCK}
    segs = {m: a for m, a in segs.items() if np.isfinite(a).any()}
    return blend_raw(segs, seg_array(towns, 'qpf_cwa_q'), Z, ab, bl.get('models'), bl.get('pw') or BLEND_PW), Z, towns, bl


def prepare(data, zones, verify_dir=VERIFY_DIR):
    """依這一輪的預報算鄉鎮地形倍率、鄰域守恆倍率與點雨量分布，寫進 data['blend_lead']（loc、con、pt）。回傳說明文字。"""
    bl = data.get('blend_lead') or {}
    if (bl.get('v') or 0) != BLEND_V:
        return '略過（沒有可用的分時距權重）'
    tr = load_train(verify_dir, [town_key(t) for t in data.get('townships') or []])
    if tr is None:
        return '略過（還沒有訓練樣本）'
    raw, Z, towns, _ = _blend_input(data, zones)
    reg = np.array([REGION.get(t.get('county') or '', '-') for t in towns])
    main = np.array([(t.get('county') or '') not in ISLANDS for t in towns])
    loc, con, pt = localize(bl, tr, daily(raw), Z, reg, main, near_main(_neigh(towns), main))
    n = LEAD_GROUPS[2][1] + 1
    for k, a in (('loc', loc), ('con', con)):
        bl[k] = {town_key(t): [int(round(v * 100)) for v in a[i, :n]] for i, t in enumerate(towns) if (a[i, :n] != 1).any()}
    bl['pt'] = pt
    return f"{len(bl['loc'])} 個鄉鎮有倍率，第 1 天中位數 {np.median(loc[:, 0]):.2f}、範圍 {loc[:, 0].min():.2f}–{loc[:, 0].max():.2f}"


def save_train(d, keys, F, V):
    """訓練樣本：過去 60 天每一報的融合日雨量（目前的權重）與當天實測。每天更新一次。"""
    days = sorted({v for x in V.values() for v, _ in x})
    q = lambda a: np.where(np.isfinite(a), np.minimum(np.round(np.nan_to_num(a) * 10), 65534), 65535).astype('<u2')
    ob = {v: o for x in V.values() for v, o in x}
    L = [k for k in sorted(F) for _ in F[k]]
    if not L:
        return
    os.makedirs(d, exist_ok=True)
    np.savez_compressed(os.path.join(d, 'train.npz'), keys=np.array(keys), days=np.array(days), L=np.array(L, 'u1'),
                        day=np.array([days.index(v) for k in sorted(F) for v, _ in V[k]], '<u2'),
                        f=q(np.stack([x for k in sorted(F) for x in F[k]])), o=q(np.stack([ob[v] for v in days])))


def load_train(d, keys):
    try:
        with np.load(os.path.join(d, 'train.npz'), allow_pickle=False) as z:
            at = {k: i for i, k in enumerate(z['keys'].tolist())}
            ix = np.array([at.get(k, -1) for k in keys])
            un = lambda a: np.where((a == 65535) | (ix < 0)[None], np.nan, a / 10.0)
            return {'L': z['L'].astype(int), 'f': un(z['f'][:, ix]), 'o': un(z['o'][z['day']][:, ix])}
    except Exception:
        return None


def formosa_blend(data, zones):
    """由 data.json／快照算出 FORMOSA 的 64 段雨量 (鄉鎮, 64)。

    ★ 不含「發布當下的觀測接管與無雨佐證剔除」：那兩步用到當時的雷達與實測，
      只影響目前這 1–2 段，而且事後拿實測去修預報再來校驗，等於拿答案改考卷。"""
    bl = data.get('blend_lead') or {}
    if (bl.get('v') or 0) < 2:
        return _blend_v1(data, zones)
    raw, Z, towns, bl = _blend_input(data, zones)
    off = [t.get('official_segs') or [] for t in towns]
    out = calibrate(raw, Z, bl.get('cal'), off, _loc_table(bl, towns), _loc_table(bl, towns, 'con'))
    cwa_raw = seg_array(towns, 'qpf_cwa')
    for i, s in enumerate(off):                            # 官方真值段直接採用
        for k in s:
            if 0 <= k < 64 and np.isfinite(cwa_raw[i, k]):
                out[i, k] = cwa_raw[i, k]
    return np.floor(out * 10 + 0.5) / 10


def to_lists(a):
    return [[None if not np.isfinite(v) else float(v) for v in row] for row in a]


# ══════════════════════════════════════════════════════════
#  校驗統計
# ══════════════════════════════════════════════════════════
def _neigh(towns):
    pos = [GEO_FIX.get(town_key(t)) or (t.get('lat') or np.nan, t.get('lng') or np.nan) for t in towns]
    lat, lng = np.array(pos, float).T
    dx = (lng[:, None] - lng[None]) * 111.32 * np.cos(np.radians(23.7))
    dy = (lat[:, None] - lat[None]) * 110.8
    return np.hypot(dx, dy) <= FSS_KM


def near_main(nb, main):
    """50 公里內的本島鄉鎮（離島不參與，也不受影響）。"""
    return nb & main[None, :] & main[:, None]


def _trim(r):
    while r and not r[-1]:
        r.pop()
    return r


def score_rows(f, o, main, nb, Z, thr=THR):
    """一報對一天（或一段累積）的統計：四種地形各一列。有效鄉鎮不足回 None。

    每列＝[鄉鎮數, 絕對誤差和, 平方誤差和, 預報和, 實測和, 然後每個門檻 命中, 漏報, 誤報, FSS分子, FSS分母]，
    尾端的 0 省略。FSS 的鄰域用全臺鄉鎮，分子分母依「中心鄉鎮」的地形分開記，所以任何地形都能合併。"""
    ok = np.isfinite(f) & np.isfinite(o) & main
    #  只抓到一部分鄉鎮的預報不列入：和其他模式不是同一批鄉鎮，分數不能比
    if ok.sum() < max(MIN_OBS, MIN_COVER * (np.isfinite(o) & main).sum()):
        return None
    a, b, z = f[ok], o[ok], Z[ok]
    w = nb[np.ix_(ok, ok)].astype(float)
    k = w.sum(1)
    e = a - b
    per = []
    for t in thr:
        A, B = a >= t, b >= t
        if A.any() or B.any():
            pf, po = (w @ A) / k, (w @ B) / k
            per.append((A & B, ~A & B, A & ~B, (pf - po) ** 2, pf ** 2 + po ** 2))
        else:
            per.append(None)
    out = []
    for q in ZONES:
        m = z == q
        r = [int(m.sum()), round(float(np.abs(e[m]).sum())), round(float((e[m] ** 2).sum())),
             round(float(a[m].sum())), round(float(b[m].sum()))]
        for p in per:
            r += [0] * 5 if p is None else [int(p[0][m].sum()), int(p[1][m].sum()), int(p[2][m].sum()),
                                            round(float(p[3][m].sum()), 2), round(float(p[4][m].sum()), 2)]
        out.append(_trim(r))
    return out


REGION = {**{c: 'N' for c in ('基隆市', '臺北市', '新北市', '桃園市', '新竹市', '新竹縣', '宜蘭縣')},
          **{c: 'C' for c in ('苗栗縣', '臺中市', '彰化縣', '南投縣', '雲林縣')},
          **{c: 'S' for c in ('嘉義市', '嘉義縣', '臺南市', '高雄市', '屏東縣')},
          **{c: 'E' for c in ('花蓮縣', '臺東縣')}}
WX = {'dry': '少雨', 'wide': '全臺大範圍', 'N': '北部與宜蘭為主', 'C': '中部為主', 'S': '南部為主', 'E': '花東為主', 'mt': '山區為主'}


def rain_type(o, main, Z, reg):
    """依當天實測雨區分類（不用模式、不用人工判讀），供校驗頁依降雨型態與降雨過程切分。

    回傳 [型別, 日雨量 10mm 以上的鄉鎮比例(%), 最大雨量]。"""
    ok = np.isfinite(o) & main
    x, r, z = o[ok], reg[ok], Z[ok]
    p10, mx = float((x >= 10).mean()), float(x.max())
    share = {k: float((x[r == k] >= 10).mean()) for k in 'NCSE' if (r == k).any()}
    if p10 < .03 and mx < 40:
        t = 'dry'
    elif not share or sum(v >= .3 for v in share.values()) >= 3:
        t = 'wide'
    else:
        mt, pl = x[z == '山區'], x[(z == '平地') | (z == '沿海地區')]
        if mt.size and pl.size and (mt >= 10).mean() >= .15 and (mt >= 10).mean() >= 3 * max(.02, (pl >= 10).mean()) \
                and max(share.values()) < .5:
            t = 'mt'
        else:
            t = max(share, key=share.get)
    return [t, round(p10 * 100), round(mx)]


class Snapshots:
    """讀 archive/maps 的 05:30 快照；只留校驗與融合要用的陣列，不把整份 JSON 留在記憶體。"""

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
            self.Z = np.array([self.zones.get(k) or '平地' for k in keys])
            self.reg = np.array([REGION.get(t.get('county') or '', '-') for t in T])
        if keys != self.keys:                       # 順序不同就依鍵重排；缺的鄉鎮留空
            by = dict(zip(keys, T))
            T = [by.get(k) or {'county': '', 'township': ''} for k in self.keys]
            d['townships'] = T
        old = not d.get('om_v')                     # 舊快照：預報長度之後被補 0
        segs = {}
        for m in MODELS:
            a = seg_array(T, _field(m))
            if old and m not in ('cwa', 'wrf'):
                a = mask_zero_tail(a, m)
            if np.isfinite(a).any() and np.nansum(a) > 0:
                segs[m] = a.astype('f4')
        b = seg_array(T, 'qpf_formosa')
        same = ((d.get('blend_lead') or {}).get('v') or 0) == BLEND_V      # 用目前算法播出的才直接採用，其餘重算
        ab = d.get('adaptive_blend') or {}
        for v in ab.values():                       # 舊名單的 best 就是 ECMWF
            m = v.get('models') or {}
            if 'best' in m:
                m.setdefault('ecmwf', m.pop('best'))
        if (d.get('geo_v') or 0) < 2:               # 座標更正前：這幾個鄉鎮的預報或實測不是本地的
            for i, k in enumerate(self.keys):
                if k in GEO_BAD_FC:
                    for x in segs.values():
                        x[i] = np.nan
                if k in GEO_BAD_OB:
                    T[i]['obs_src'] = 'neighbor'
        ob = {}
        for j in range(1, 6):
            ob[j] = np.array([np.nan if (len(t.get('daily_rain') or []) <= j or t['daily_rain'][j] is None
                                         or t.get('obs_src') in ('neighbor', 'qpesums')) else t['daily_rain'][j]
                              for t in T], float)
        self.mem[date] = {'segs': segs, 'ab': ab, 'obs': ob, 'off': [t.get('official_segs') or [] for t in T],
                          'formosa': daily(b) if same and np.isfinite(b).any() else None}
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


def shift(d, k):
    return (datetime.strptime(d, '%Y-%m-%d') + timedelta(days=k)).strftime('%Y-%m-%d')


class Store:
    """archive/verify/：index.json（每日降雨型態、已算到哪天）＋每月一檔統計＋目前採用的權重。"""

    def __init__(self, d=VERIFY_DIR):
        self.d, self.mon, self.dirty = d, {}, set()
        self.idx = self._load('index.json') or {}
        if self.idx.get('v') != BLEND_V:
            self.idx = {'v': BLEND_V, 'wx': {}, 'months': []}

    def _load(self, fn):
        try:
            p = os.path.join(self.d, fn)
            with (gzip.open(p, 'rt', encoding='utf-8') if fn.endswith('.gz') else open(p, encoding='utf-8')) as f:
                return json.load(f)
        except Exception:
            return None

    def _save(self, fn, o):
        os.makedirs(self.d, exist_ok=True)
        raw = json.dumps(o, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        with open(os.path.join(self.d, fn), 'wb') as f:
            f.write(gzip.compress(raw, 9, mtime=0) if fn.endswith('.gz') else raw)

    def month(self, k):
        if k not in self.mon:
            x = self._load(k + '.json')
            self.mon[k] = x if x and x.get('v') == BLEND_V else {'v': BLEND_V, 'days': {}}
        return self.mon[k]

    def put(self, day, rec, wx):
        self.month(day[:7])['days'][day] = rec
        self.dirty.add(day[:7])
        self.idx['wx'][day] = wx

    def days(self, lo, hi):
        """lo ≤ 日 < hi 的統計。"""
        out = {}
        for k in sorted({d[:7] for d in self.idx['wx'] if lo <= d < hi}):
            out.update({d: r for d, r in self.month(k)['days'].items() if lo <= d < hi})
        return out

    def save(self, now):
        for k in self.dirty:
            self._save(k + '.json', self.mon[k])
        self.idx.update(months=sorted({d[:7] for d in self.idx['wx']}), cols=list(COLS), thr=list(THR),
                        acc={k: list(x) for k, x in ACC.items()}, acc_thr=list(ACC_THR), fss_km=FSS_KM,
                        zones=list(ZONES), wx_name=WX, issue=ISSUE_HH + ':30',
                        updated=now.isoformat(timespec='minutes'))
        self._save('index.json', self.idx)
        self.dirty.clear()


# ══════════════════════════════════════════════════════════
#  分時距權重與雨量還原表
# ══════════════════════════════════════════════════════════
def lead_factors(days):
    """由校驗統計算各模式 16 日的權重。days：{日: {模式: {時距: 四種地形的列}}}，只放當時已有實測的日子。

    ★ 逐時距和「同一時距的各模式平均」比，再在組內合併 —— 各模式預報長度不同
      （UKMO 只到第 6 天、GEM 到第 9 天），直接合併會讓只有短時距成績的模式占便宜。
    ★ 樣本少時往 1 倍收縮、上下限依組別：前期不會因為幾天的好運大幅偏向某個模式。
    """
    skip = BLOCK + ('formosa', 'cwa')
    names = sorted({m for d in days.values() for m in d if m not in skip} | {'ecmwf', 'aifs', 'wrf'})
    out = {m: [1.0] * NLEAD for m in names}
    info = {}
    for (g0, g1), (p, n0, cap, prior, _), wp in zip(LEAD_GROUPS, LEAD_RULE, WRF_PRIOR):
        acc = {m: [0.0, 0] for m in names}
        for L in range(g0, g1 + 1):
            c = {}
            for d in days.values():
                for m in names:
                    r = (d.get(m) or {}).get(str(L))
                    if r:
                        h = sum(q[5] if len(q) > 5 else 0 for q in r)
                        u = sum(sum(q[5:8]) for q in r)
                        a = c.setdefault(m, [0, 0, 0])
                        a[0] += h; a[1] += u; a[2] += 1
            q = {m: h / max(1, u) for m, (h, u, _) in c.items()}
            base = [x for m, x in q.items() if m != 'wrf']     # WRF 只有前 4 天，不列入比較基準
            if len(base) < 3:
                continue
            mu = sum(base) / len(base)
            if mu <= 0:
                continue
            for m in c:
                acc[m][0] += q[m] / mu * c[m][2]; acc[m][1] += c[m][2]
        for m, (s, n) in acc.items():
            x = min(cap, max(1 / cap, ((s + n0) / (n + n0)) ** p))
            if m == 'wrf' and x < WRF_DROP[0] and n >= WRF_DROP[1]:
                x = 0.0
            x *= prior if m == 'aifs' else wp if m == 'wrf' else 1
            for L in range(g0, NLEAD if g1 == 14 else g1 + 1):
                out[m][L] = round(x, 3)
            if n:
                info.setdefault(f'D+{g0}-{g1}', {})[m] = {'x': round(x, 2), 'n': n}
    return out, info


def _raw_daily(snap, issue, models):
    s = snap.get(issue)
    if s is None or not s['segs']:
        return None
    segs = {m: a.astype(float) for m, a in s['segs'].items() if m != 'cwa'}
    cwa = s['segs'].get('cwa')
    return blend_raw(segs, None if cwa is None else cwa.astype(float), snap.Z, s['ab'], models, BLEND_PW)


def blend_params(store, snap, issue, obs=None):
    """issue 那天 05:30 應採用的權重與還原表 —— 只用 issue 之前已有實測的日子。

    ★ 還原表用「目前這組權重」把過去的融合重算一次再對實測：
      權重會逐日更新，若拿舊權重的融合去配新權重，雨量分布會對不上。"""
    obs = {} if obs is None else obs
    lo = shift(issue, -LEAD_WIN_DAYS)
    models, info = lead_factors(store.days(lo, issue))
    F, V = {}, {}
    for i in [d for d in snap.dates if shift(lo, -NSCORE) <= d < issue]:
        need = [L for L in range(8) if lo <= shift(i, L) < issue]
        if not need:
            continue
        raw = _raw_daily(snap, i, models)
        if raw is None:
            continue
        D = daily(raw)
        for L in need:
            v = shift(i, L)
            if v not in obs:
                obs[v] = snap.obs(v)
            if obs[v] is not None and np.isfinite(D[snap.main, L]).mean() > .5:
                F.setdefault(L, []).append(D[:, L]); V.setdefault(L, []).append((v, obs[v]))
    cal = {}
    for (g0, g1), rule in zip(LEAD_GROUPS, LEAD_RULE):
        f = [x for L in range(g0, g1 + 1) for x in F.get(L, [])]
        o = [x for L in range(g0, g1 + 1) for _, x in V.get(L, [])]
        if not rule[4] or len(f) < CAL_MIN_PAIRS:
            continue
        cal[f'{g0}-{g1}'] = {'s': round(rule[4] * len(f) / (len(f) + CAL_N0), 3), 'n': len(f),
                             't': cal_fit(np.stack(f), np.stack(o), snap.Z, snap.main)}
    return {'v': BLEND_V, 'asof': issue, 'models': models, 'pw': BLEND_PW, 'cal': cal, 'info': info, '_train': (F, V)}


def replay(store, snap, issue, obs=None):
    """用目前的算法重算某一報的 FORMOSA（逐日）—— 只用那天以前的成績，不偷看答案。"""
    s = snap.get(issue)
    p = blend_params(store, snap, issue, obs)
    raw = _raw_daily(snap, issue, p['models'])
    if raw is None:
        return None
    F, V = p['_train']
    loc = con = None
    if F:
        tr = {'L': np.array([L for L in sorted(F) for _ in F[L]]), 'f': np.stack([x for L in sorted(F) for x in F[L]]),
              'o': np.stack([o for L in sorted(F) for _, o in V[L]])}
        loc, con, _ = localize(p, tr, daily(raw), snap.Z, snap.reg, snap.main, near_main(snap.nb, snap.main))
    return np.round(daily(calibrate(raw, snap.Z, p['cal'], s['off'], loc, con)), 1)


def update(zones, now, verify_dir=VERIFY_DIR, map_dir=MAP_DIR, adaptive=None):
    """補算還沒算過的日子、寫檔，回傳 data.json 的 blend_lead。

    缺幾天就補幾天，不需要人工回補。校驗日沒有往前推進時直接用上次算好的結果（不重算、不改檔）。"""
    st, snap = Store(verify_dir), Snapshots(map_dir, zones)
    today = now.strftime('%Y-%m-%d')
    cur = st._load('blend_lead.json')
    if not snap.dates:
        return cur
    obs = {}
    rolled = st._load('rolled.json.gz') or {}        # 目前算法上線前各報的重算結果（只留還會用到的 15 天）
    rolled = rolled.get('d') or {} if rolled.get('v') == BLEND_V else {}
    ro0 = set(rolled)

    def formosa(i):
        s = snap.get(i)
        if s is None:
            return None
        if s['formosa'] is not None:
            return s['formosa']
        if i not in rolled:
            a = replay(st, snap, i, obs)
            rolled[i] = None if a is None else to_lists(a)
        return None if rolled[i] is None else np.array(rolled[i], float)

    v = max(snap.dates[0], shift(st.idx['through'], 1) if st.idx.get('through') else snap.dates[0])
    n_new = 0
    while v < today:
        ob = snap.obs(v)
        if ob is None:
            #  隔天的快照還沒出來就先停；已經過了 5 天仍沒有實測，代表那天真的缺，跳過
            if shift(v, 5) >= today:
                break
            st.idx['through'] = v
            v = shift(v, 1)
            continue
        ACCO = {}
        for k, (a0, a1) in ACC.items():             # 累積視窗在最後一天結束時計算
            os_ = [snap.obs(shift(v, -i)) for i in range(a1 - a0 + 1)]
            if all(o is not None for o in os_):
                ACCO[k] = np.sum(os_, axis=0)
        rec = {}
        for L in range(NSCORE):
            i = shift(v, -L)
            s = snap.get(i)
            if s is None:
                continue
            fc = {m: daily(a.astype(float)) for m, a in s['segs'].items()}
            fc['formosa'] = formosa(i)
            for m, a in fc.items():
                if a is None:
                    continue
                r = score_rows(a[:, L], ob, snap.main, snap.nb, snap.Z)
                if r:
                    rec.setdefault(m, {})[str(L)] = r
                for k, oa in ACCO.items():
                    if ACC[k][1] == L:
                        r = score_rows(a[:, ACC[k][0]:L + 1].sum(1), oa, snap.main, snap.nb, snap.Z, ACC_THR)
                        if r:
                            rec.setdefault(m, {})[k] = r
        if rec:
            st.put(v, rec, rain_type(ob, snap.main, snap.Z, snap.reg))
            n_new += 1
        st.idx['through'] = v
        v = shift(v, 1)
        snap.trim(shift(v, -LEAD_WIN_DAYS - NSCORE - 1))
    if n_new:
        print(f"  分時距校驗：新增 {n_new} 天，累積到 {st.idx.get('through')}（共 {len(st.idx['wx'])} 天）")
    if n_new or not cur or cur.get('v') != BLEND_V:
        cur = blend_params(st, snap, today, obs)
        save_train(verify_dir, snap.keys, *cur.pop('_train'))
        cur['through'] = st.idx.get('through')
        cur['members'] = {z: sorted({*(v.get('models') or {}), 'wrf'}) for z, v in (adaptive or {}).items()}   # 校驗頁標示哪些模式參與融合
        st._save('blend_lead.json', cur)
        st.save(now)
    old = shift(today, -NSCORE - 2)
    if set(rolled) != ro0 or any(k < old for k in rolled):
        st._save('rolled.json.gz', {'v': BLEND_V, 'd': {k: x for k, x in rolled.items() if k >= old}})
    return cur
