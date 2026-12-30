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
  ④ 產出成品 finalize()：量的軌道、警戒軌道、強／弱降雨、各模式占比，全部在後端算好寫進 data.json，
     網頁只負責顯示。0–6 小時的「觀測接管」由每 10 分鐘的排程呼叫 nowcast()，寫進 formosa_now.json。
     ★ 融合算法只有這一份（2026-12-25 起網頁不再自己算一次），改算法只要改這支。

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
import re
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
BLOCK = ('cma', 'icon')               # 與 ADAPT_BLOCK 一致
AI = ('aifs', 'aigfs', 'gc', 'graphcast')
CWA_BLEND_W = 1.5                     # 氣象署定量降水預報的權重＝各模式平均的 1.5 倍
WARN_Q = 0.85                         # 警戒軌道取成員的加權第 85 百分位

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
RADAR_MAX_AGE_MIN = 75                # 雷達估計超過這個分鐘數就不採用
PT_Q, PT_A, PT_MAX = 0.8, (8, 15, 25, 40), 60.0   # 警戒軌道：百分位、預報雨量級距、最多對前 60 mm 作用

#  強弱降雨範圍：「強」＝約 10 次有 1 次會超過，「弱」＝約 10 次有 1 次不到
RNG_Q, RNG_MIN_DAYS = 0.10, 8
RNG_C = np.array([.5, 1.6, 2.7, 4.3, 6.5])       # 預報量的級距中心（√mm，約 0.3、2.5、7、18、42 mm）
RNG_E = np.append(np.arange(-34, 31) / 10, 3 * 1.15 ** np.arange(1, 14))      # 誤差分布的格線

#  有效累積雨量警戒比（ETR2%）：從現在的 6 小時段往後幾段的最高值
ETR_W = {'24h': 4, '48h': 8, '72h': 12, '7d': 28}
ETR_KEEP = .7 ** .25                             # 每 6 小時折減（官方日折減 0.7）
ETR_C = np.array([.5, 2, 4, 7, 11.])             # 之後增加量的級距中心（√mm）
ETR_THR = (30, 50, 70, 100)                      # 校驗門檻：占警戒值的百分比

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


def cwa_mean(towns):
    """融合用的氣象署雨量：鄉鎮面積平均。2026-12-30 起另存 qpf_cwa_m；更早的快照 qpf_cwa_q 本身就是平均。"""
    return seg_array(towns, 'qpf_cwa_m' if any('qpf_cwa_m' in t for t in towns) else 'qpf_cwa_q')


CWA_HI = {300: 300, 200: 300, 150: 200, 130: 150, 110: 130, 90: 110, 70: 90, 50: 70, 40: 50, 30: 40, 20: 30, 15: 20, 10: 15, 5: 10, 2: 5, 1: 2, .5: 1, 0: 0}


def cwa_top(d, towns=None, nseg=64):
    """校驗用的氣象署雨量：鄉鎮內雨最大的一成面積（和實測「鄉鎮內最大測站」同一個定義）。

    新快照直接讀 qpf_cwa_q。舊快照只存了面積平均和各段色帶，用色帶還原：官方窗是 08–20、20–08，
    完整落在窗內的那一段（12–18 時、00–06 時）的色帶就是那張圖的色帶。還原不了回 None，不拿平均值充數。"""
    T = towns if towns is not None else d.get('townships') or []
    if any('qpf_cwa_m' in t for t in T):
        return seg_array(T, 'qpf_cwa_q', nseg)
    W = [w for w in d.get('cwa_qpf_windows') or [] if not w.get('gap_fill')]
    if not W or not any(t.get('qpf_cwa') for t in T):
        return None
    base = datetime.fromisoformat(str(d.get('base_time'))[:10] + 'T00:00:00')
    band, out = seg_array(T, 'qpf_cwa', nseg), np.zeros((len(T), nseg))
    hrs = np.zeros(nseg)
    for w in W:
        a = datetime.fromisoformat(w['start'][:19])
        if a.hour not in (8, 20) or datetime.fromisoformat(w['end'][:19]) - a != timedelta(hours=12):
            return None
        h0 = int((a - base).total_seconds() // 3600)
        k = (h0 + 4) // 6
        if not 0 <= k < nseg:
            continue
        v = np.array([CWA_HI.get(round(float(x), 1), x) if np.isfinite(x) else np.nan for x in band[:, k]])
        for h in range(h0, h0 + 12):
            if 0 <= h < nseg * 6:
                out[:, h // 6] += v / 12
                hrs[h // 6] += 1
    out[:, hrs < 4] = np.nan                         # 第一段只有 08 時以後才在窗內，少 2 小時仍算；其餘不完整的不算
    return out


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


def mix_core(V, W, c, pw, drop=None, echo=None):
    """多模式合成一個數字。V、W：(模式, 鄉鎮, 64) 雨量與權重；c：氣象署定量降水預報的可加量。

    ‧ 氣象署的值以「可加量」加入加權（不是取代模式），權重＝各模式平均 × CWA_BLEND_W
    ‧ 只有一個成員遠高於中位數時降權（雷達已有回波 echo 時不降）
    ‧ drop：近程、而且實測沒有雨的鄉鎮 → 報 30 mm 以上又沒有其他成員佐證的不採用
    ‧ 各模式分歧過大、而氣象署有發布時，以氣象署為準
    回傳 (加權平均, 加權第 85 百分位)；以氣象署為準的時段沒有百分位。"""
    W = np.where(np.isfinite(V), W, 0.0)
    V = np.where(W > 0, V, np.nan)                         # 權重歸零的模式完全不參與（含中位數與分歧判斷）
    k = np.isfinite(V).sum(0)
    wa = np.where(np.isfinite(c) & (k > 0), W.sum(0) / np.maximum(1, k) * CWA_BLEND_W, 0)
    VV, WW = np.concatenate([V, np.where(k > 0, c, np.nan)[None]]), np.concatenate([W, wa[None]])
    has = np.isfinite(VV)
    cnt = has.sum(0)
    srt = np.sort(np.where(has, VV, np.inf), 0)
    med = np.take_along_axis(srt, np.minimum(cnt // 2, np.maximum(cnt - 1, 0))[None], 0)[0]
    use = has
    if drop is not None:
        keep = has & ~(drop & (VV >= 30) & (med < 10))
        use = np.where(keep.any(0), keep, has)
    WW = np.where(use, WW, 0)
    hi = use & (VV > np.maximum(50, 3 * med))              # 唯一一個遠高於中位數者降權
    one = hi.sum(0) == 1
    if echo is not None:
        one = one & ~np.asarray(echo, bool)[:, None]
    WW = np.where(hi & one, WW * 0.35, WW)
    sw = WW.sum(0)
    x = np.where(use, np.maximum(np.where(use, VV, 0), 0) ** pw, 0)
    with np.errstate(all='ignore'):
        r = ((x * WW).sum(0) / np.where(sw > 0, sw, np.nan)) ** (1 / pw)
        o = np.argsort(np.where(use, VV, np.inf), 0, kind='stable')
        cum = np.cumsum(np.take_along_axis(WW, o, 0), 0)
        j = np.where((cum >= sw * WARN_Q).any(0), (cum >= sw * WARN_Q).argmax(0), np.maximum(use.sum(0) - 1, 0))
        q = np.take_along_axis(np.take_along_axis(VV, o, 0), j[None], 0)[0]
        vm = np.where(use[:-1], V, np.nan)
        lo_, hi_ = np.fmin.reduce(vm, 0), np.fmax.reduce(vm, 0)
        far = np.isfinite(c) & (hi_ > 30) & (hi_ > lo_ * 6)
    return np.where(far, c, r), np.where(far | ~np.isfinite(r), np.nan, q)


def members(ab, zone, have, models=None, skip=()):
    """這個地形參與融合的模式：每日自適應名單（排除近期亂報者）∩ 這一報有資料的，再加氣象署 WRF。

    ★ WRF 不經過自適應名單（那份名單只看 Open-Meteo 的模式），去留由分時距成績決定；
      blend_lead.models 沒有 wrf（12/25 以前的快照）就不加入，回看時仍是當時的算法。"""
    ws = ((ab or {}).get(zone) or {}).get('models') or {m: 1.0 for m in ('ecmwf', 'gfs', 'jma', 'aifs')}
    out = [m for m in ws if m not in BLOCK and m not in skip and m in have]
    return out + ['wrf'] if 'wrf' in have and 'wrf' in (models or {}) and 'wrf' not in out else out


def blend_raw(segs, cwa, Z, ab, models, pw, drop=None, echo=None, skip=(), skill=None):
    """分時距權重融合（尚未校正雨量）。segs：{模式: (鄉鎮, 64)}；回傳兩個 (鄉鎮, 64)：加權平均、第 85 百分位。

    skill 給 model_skill 時走第 1 版（blend_lead 沒有或 v=1 的舊快照）：
    權重＝自適應名單的權重，且逐模式做偏差校正。"""
    n = len(Z)
    out, q85 = np.full((n, 64), np.nan), np.full((n, 64), np.nan)
    pw = np.repeat(np.array(pw, float), 4)[None, :64]
    for z in ZONES:
        ix = np.where(Z == z)[0]
        if not len(ix):
            continue
        mem = [m for m in members(ab, z, segs, models, skip) if np.isfinite(segs[m][ix]).any()]
        if not mem:
            continue
        V = np.stack([segs[m][ix] for m in mem])
        w0 = ((ab or {}).get(z) or {}).get('models') or {}
        W = np.stack([np.broadcast_to(np.repeat(lead_table({'models': models}, m), 4)[None, :]
                                      * (w0.get(m, 1.0) if skill is not None else 1.0), V.shape[1:]) for m in mem])
        c = cwa[ix] if cwa is not None else np.full((len(ix), 64), np.nan)
        X = V
        if skill is not None:
            X = np.stack([x * _bias_factor(x, *_skill(skill, z, m), m in AI) for x, m in zip(V, mem)])
        r, q = mix_core(X, W, c, pw, None if drop is None else drop[ix], None if echo is None else echo[ix])
        if skill is not None:
            q = np.where(np.isfinite(r), np.fmax(q, r), np.nan)      # 警戒軌道不得低於量的軌道
            one = np.isfinite(V).any(2).sum(0) == 1        # 只有一個成員：直接用它
            if one.any():
                r[one] = q[one] = np.fmax.reduce(V[:, one], 0)
        out[ix], q85[ix] = r, q
    return out, q85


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
    """單日雨量 x（陣列）套還原表；s＝強度 0–1。"""
    v = np.interp(x, X, Y)
    v = np.where(x > X[-1], x + (Y[-1] - X[-1]), v)
    v = np.clip(v, x / CAL_CAP, np.maximum(x * CAL_CAP, x + 5))
    y = (1 - s) * x + s * np.maximum(v, 0)
    return np.where(x < 0.1, x, y)


def add_loc(y, r, top):
    """鄉鎮地形倍率 r：只作用在訓練資料看過的雨量範圍（top＝該地形還原表的最大實測值）內，
    超出的部分不放大 —— 颱風等級的雨量不會被冬季學到的倍率再乘一次。"""
    return y + (r - 1) * np.minimum(y, top)


def conserve(y0, y1, near):
    """鄰域守恆倍率：y0＝地形倍率之前、y1＝之後的日雨量（最後一維是鄉鎮）；near：50 公里內的本島鄉鎮 (N, N)。

    地形倍率代表的是「同一帶之內，哪裡比較多、哪裡比較少」，不應該改變這一帶總共下多少雨。"""
    a, b = (np.where(np.isfinite(v), v, 0) @ near.T for v in (y0, y1))
    q = np.clip((a + CON_MM) / (b + CON_MM), .5, 2.0)
    q = np.where(q < 1, q ** CON_DOWN, q)
    return np.where(near.any(1), q, 1.0)               # 離島不調整


def calibrate(raw, Z, cal, official=None, loc=None, con=None, info=None):
    """逐日校正雨量：一天四段用同一個倍率。有官方真值段的那一天不動。loc、con：(鄉鎮, 16) 的地形倍率、鄰域守恆倍率。

    info 給空字典時，填入逐日的 x（多模式平均）、y（校正後）、r（地形倍率），供明細面板與警戒軌道使用。"""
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
                see = np.isfinite(d) & ~off[ix, L]
                ok = see & (d >= 0.1)
                if info is not None:
                    for k in ('x', 'y', 'r'):
                        info.setdefault(k, np.full(D.shape, np.nan))
                    info['x'][ix[see], L] = info['y'][ix[see], L] = d[see]
                    info['r'][ix[see], L] = 1.0
                if not ok.any():
                    continue
                x = np.where(ok, d, 1.0)
                y = y0 = cal_apply(x, X, Y, c['s'])
                if loc is not None:
                    y = add_loc(y, loc[ix, L], Y[-1])
                if con is not None:
                    y = y * con[ix, L]
                if info is not None:
                    info['y'][ix[ok], L] = y[ok]
                    info['r'][ix[ok], L] = np.where(y0 > 0, y / np.where(y0 > 0, y0, 1), 1.0)[ok]
                j = ix[ok]
                out[j, 4 * L:4 * L + 4] = out[j, 4 * L:4 * L + 4] * y[ok, None] / x[ok, None]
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
    """校正後日雨量 y → 點雨量分布的第 80 百分位（警戒軌道用）。"""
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


def _town_zone(towns, zones):
    return np.array([zones.get(town_key(t)) or '平地' for t in towns])


def _blend_input(data, zones, drop=None, echo=None, skip=()):
    """data.json → 融合後、校正前的兩條軌道。回傳 (平均, 第 85 百分位, 地形, 各模式陣列)。"""
    bl, towns, ab = data.get('blend_lead') or {}, data.get('townships') or [], data.get('adaptive_blend')
    Z = _town_zone(towns, zones)
    names = {m for z in ZONES for m in (((ab or {}).get(z) or {}).get('models') or {})} | {'ecmwf', 'gfs', 'jma', 'aifs', 'wrf'}
    segs = {m: seg_array(towns, _field(m)) for m in names if m not in BLOCK}
    segs = {m: a for m, a in segs.items() if np.isfinite(a).any()}
    v1 = (bl.get('v') or 0) < 2
    r, q = blend_raw(segs, cwa_mean(towns), Z, ab, bl.get('models'),
                     [1.0] * NLEAD if v1 else bl.get('pw') or BLEND_PW, drop, echo, skip,
                     (data.get('model_skill') or {}) if v1 else None)
    return r, q, Z, segs


def prepare(data, zones, verify_dir=VERIFY_DIR):
    """依這一輪的預報算鄉鎮地形倍率、鄰域守恆倍率與點雨量分布，寫進 data['blend_lead']（loc、con、pt）。回傳說明文字。"""
    bl = data.get('blend_lead') or {}
    if (bl.get('v') or 0) != BLEND_V:
        return '略過（沒有可用的分時距權重）'
    tr = load_train(verify_dir, [town_key(t) for t in data.get('townships') or []])
    if tr is None:
        return '略過（還沒有訓練樣本）'
    raw, _, Z, _ = _blend_input(data, zones)
    towns = data['townships']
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


def _round1(a):
    return np.floor(a * 10 + 0.5) / 10


def tracks(data, zones, drop=None, echo=None, skip=()):
    """兩條軌道的 64 段雨量。回傳 (量, 警戒, 逐日明細, 各模式陣列, 地形)。

    量的軌道：最貼近實測的雨量。警戒軌道：成員第 85 百分位、點雨量第 80 百分位、量的軌道三者取大 ——
    平均會把極端雨量平滑掉，拿它發警戒會在最該發的時候縮手，所以分成兩條。"""
    bl, towns = data.get('blend_lead') or {}, data.get('townships') or []
    raw, q85, Z, segs = _blend_input(data, zones, drop, echo, skip)
    off, day = [t.get('official_segs') or [] for t in towns], {}
    mean, warn = raw, q85
    if (bl.get('v') or 0) >= 2:
        mean = calibrate(raw, Z, bl.get('cal'), off, _loc_table(bl, towns), _loc_table(bl, towns, 'con'), day)
        up = np.ones((len(towns), NLEAD))
        if day:
            y, pt = day['y'], bl.get('pt') or {}
            day['p'] = p = y.copy()
            for L in range(NLEAD):
                for z, row in (pt.get(str(L)) or pt.get(L) or {}).items():
                    i = (Z == z) & (y[:, L] > 0)
                    p[i, L] = point_q(y[i, L], row)
            with np.errstate(all='ignore'):
                up = np.where((y >= 0.1) & (p > y), p / y, 1.0)
        warn = np.where(np.isfinite(mean), np.fmax(mean * np.repeat(up, 4, 1), q85), np.nan)
    none = ~np.isfinite(raw).any(1)                        # 沒有任何成員的鄉鎮：退回基準序列（ECMWF）
    if none.any():
        best = seg_array(towns, 'qpf_best')
        mean, warn = np.where(none[:, None], best, mean), np.where(none[:, None], best, warn)
    cwa_raw = seg_array(towns, 'qpf_cwa')
    for i, s in enumerate(off):                            # 官方真值段直接採用
        for k in s:
            if 0 <= k < 64 and np.isfinite(cwa_raw[i, k]):
                mean[i, k] = warn[i, k] = cwa_raw[i, k]
    return _round1(mean), _round1(warn), day, segs, Z


def formosa_blend(data, zones):
    """校驗用的 FORMOSA：不含「實測無雨的剔除」與觀測接管。

    ★ 那兩步用到當時的雷達與實測，只影響目前這 1–2 段；事後拿實測去修預報再來校驗，等於拿答案改考卷。"""
    return tracks(data, zones)[0]


# ══════════════════════════════════════════════════════════
#  成品：網頁顯示的 FORMOSA 一律由這裡產出
# ══════════════════════════════════════════════════════════
ONE_MODEL = ('best', 'ecmwf', 'gfs', 'jma', 'aifs', 'aigfs', 'wrf', 'gc', 'icon', 'kma', 'gem', 'ukmo', 'mf', 'cma', 'bom')
FC_MODELS = ('wrf', 'jma', 'ukmo', 'mf', 'gfs', 'ecmwf', 'gem', 'icon', 'kma', 'bom', 'cma', 'aifs', 'aigfs')


def drop_dead(towns):
    """整個模式全臺、全時段都是 0，而至少 2 個其他模式有雨 → 上游沒送資料，清空（不是「預報不下雨」）。"""
    A = {m: seg_array(towns, 'qpf_' + m) for m in ONE_MODEL}
    n = {m: np.isfinite(a).any(1).sum() for m, a in A.items()}
    tot = {m: float(np.nansum(a)) for m, a in A.items()}
    dead = [m for m in A if n[m] >= 50 and not np.nan_to_num(A[m]).any()
            and sum(tot[o] > 100 for o in A if o != m) >= 2]
    for m in dead:
        for t in towns:
            if isinstance(t.get('qpf_' + m), list):
                t['qpf_' + m] = []
    return dead


def synthetic(towns):
    """不像真實預報的模式（數值跟著鄉鎮警戒值走、而且到處都有雨）→ 不進融合。回傳 {模式: 原因}。

    ★ 只看前 48 小時。只有「三個真實資料不會同時出現的特徵」都成立才判定，乾季小雨不會誤判。"""
    al = np.array([t.get('alert_val') or 0 for t in towns], float)
    out = {}
    for m in ONE_MODEL:
        a = seg_array(towns, 'qpf_' + m)
        ok = np.isfinite(a[:, :8]).any(1)
        i, j = ok & (al > 0), ok & (al <= 0)
        if i.sum() < 20:
            continue
        with np.errstate(all='ignore'), warnings.catch_warnings():
            warnings.simplefilter('ignore', RuntimeWarning)
            mx, mean = np.nanmax(a, 1), np.nanmean(a[:, :8], 1)
            r = np.corrcoef(al[i], mean[i])[0, 1] if mean[i].std() > 0 and al[i].std() > 0 else 0.0
            pos_all = (np.where(np.isfinite(a[i, :8]), a[i, :8], 1) > 0).all(1).sum()
        rat = np.sort(mx[i] / al[i])
        med, mr = rat[len(rat) // 2], np.sort(mean[i] / al[i])[i.sum() // 2]
        if r > .25 and med > .01 and (rat <= .1081).all() and pos_all >= i.sum() * .95 and mr >= .015:
            out[m] = f'與警戒值相關 {r:.2f}、最大值全數貼近警戒值的固定比例'
        elif j.sum() >= 20 and med > .01 and (mean[i] > 0).all() and (mx[j] == 0).all():
            out[m] = '有警戒值的鄉鎮全部有雨、沒有警戒值的全部恰為 0'
    return out


def _stn_norm(x):
    return re.sub(r'[()（）\s]', '', re.sub(r'[sSwWtTpP]+$', '', str(x or '').strip()))


def _stn_towns(towns):
    """站名或站號 → 屬於哪幾個鄉鎮。同一站可能是好幾個鄉鎮的代表站 → 每個都算；名稱相同、位置不同的站分不出是哪一站 → 不用。"""
    name, norm = {}, {}
    for i, t in enumerate(towns):
        for s in t.get('stations') or []:
            at = (s.get('lat') or np.nan, s.get('lng') or np.nan)
            for d, k in ((name, s.get('name')), (norm, _stn_norm(s.get('name'))), (name, s.get('sid'))):
                if k:
                    d.setdefault(k, {})[i] = at
    for d in (name, norm):
        for k, v in d.items():
            a = np.array([x for x in v.values() if x[0] == x[0]], float)
            d[k] = list(v) if len(a) < 2 or np.ptp(a, 0).max() < .02 else []
    return lambda n: name.get(n) or norm.get(_stn_norm(n)) or (name.get(n[:5]) if len(n) > 5 else None) or ()   # 警戒表的站名截斷成 5 個字


def town_hours(towns, hourly, keys):
    """rain_hourly.json 的測站時雨量 → 各鄉鎮在 keys 這幾個小時的 (平均, 最大)，(鄉鎮, 小時)。缺的小時為缺值。

    ★ 鍵「…T14」記的是 13–14 時的雨量（氣象署的「過去 1 小時雨量」，14 時多抓到）。"""
    of = _stn_towns(towns)
    tot, cnt, mx = (np.zeros((len(towns), len(keys))) for _ in range(3))
    mx[:] = np.nan
    for h, k in enumerate(keys):
        for n, v in (((hourly or {}).get('cwa') or {}).get(k) or {}).items():
            if v is None:
                continue
            for i in of(n):
                tot[i, h] += v
                cnt[i, h] += 1
                mx[i, h] = np.fmax(mx[i, h], v)
    return np.where(cnt > 0, tot / np.maximum(cnt, 1), np.nan), mx


def town_total(towns, hourly, keys):
    """keys 這幾個小時的累積雨量：先逐站加總，再取鄉鎮內最大的那一站；沒有任何一站時數齊全的鄉鎮為缺值。

    ★ 2026-12-30：原本量的軌道取各站平均（會把致災的極端值抹平），警戒軌道取「每小時各自的最大」再相加
      （不同小時可能是不同測站，加起來比任何一站實際下的都多）。兩條軌道都改用同一個實測值，和日雨量的定義一致。"""
    out, S = np.full(len(towns), np.nan), {}
    H = (hourly or {}).get('cwa') or {}
    for k in keys:
        for n, v in (H.get(k) or {}).items():
            if v is not None:
                S.setdefault(n, []).append(v)
    of = _stn_towns(towns)
    for n, v in S.items():
        if keys and len(v) == len(keys):
            for i in of(n):
                out[i] = np.fmax(out[i], sum(v))
    return out


def town_series(towns, hourly):
    """逐時實測的鄉鎮序列（各鄉鎮最大的那一站）→ rain_town.json 的內容，網頁的逐時圖直接讀。

    ★ 測站原始序列約 7 MB，網頁每次都整包下載再自己彙整；在後端彙整後只剩約 0.1 MB。"""
    hs = (hourly or {}).get('hours') or []
    _, mx = town_hours(towns, hourly, hs)
    return {'hours': hs, 'max': {town_key(t): [None if not np.isfinite(v) else _num(v) for v in mx[i]]
                                 for i, t in enumerate(towns) if np.isfinite(mx[i]).any()}}


def _hkeys(now, back):
    """now 之前 back 個整點小時的鍵（由舊到新）。14:20 往前 2 小時＝12–13、13–14 → T13、T14。"""
    h = now.replace(minute=0, second=0, microsecond=0, tzinfo=None)
    return [(h - timedelta(hours=k)).strftime('%Y-%m-%dT%H') for k in range(back - 1, -1, -1)]


def _radar_now(towns, radar, now):
    """雷達估計的未來 1 小時雨量；發布超過 75 分鐘就不用（那一小時已經過去，也已被實測涵蓋）。"""
    out = np.full(len(towns), np.nan)
    try:
        t0 = datetime.fromisoformat(str((radar or {}).get('radar_qpf_time')).replace(' ', 'T')).replace(tzinfo=None)
        age = (now.replace(tzinfo=None) - t0).total_seconds() / 60
    except Exception:
        return out
    if -10 <= age <= RADAR_MAX_AGE_MIN:
        x = radar.get('townships') or {}
        for i, t in enumerate(towns):
            v = x.get(town_key(t))
            if v is not None:
                out[i] = v
    return out


def rain_evidence(towns, hourly, radar, now):
    """目前有沒有在下雨。回傳 (實測確定無雨, 雷達有回波)，各 (鄉鎮,)。

    ★ 缺資料不等於沒下雨：三小時逐時實測齊全、或有當日累積可佐證，才算「確定無雨」。"""
    _, mx = town_hours(towns, hourly, _hkeys(now, 3))
    today = np.array([np.nan if (t.get('daily_rain') or [None])[0] is None else t['daily_rain'][0] for t in towns], float)
    echo = _radar_now(towns, radar, now) >= 1
    known = np.isfinite(mx).all(1) | np.isfinite(today)
    return known & (np.nansum(mx, 1) < 1) & ~(today >= 2) & ~echo, echo


def _near(dry, seg):
    """「實測無雨的剔除」只作用在目前這一段與下一段。"""
    d = np.zeros((len(dry), 64), bool)
    d[:, :seg + 2] = np.asarray(dry)[:, None]
    return d


def _num(v, k=1):
    v = round(float(v), k)
    return int(v) if v == int(v) else v


def _shares(data, segs, Z, skip):
    """明細面板與 F-c 用的表：每個地形的成員、逐日占比（%）、近期表現、F-c 起始權重與自動權重。"""
    bl, ab, sk = data.get('blend_lead') or {}, data.get('adaptive_blend') or {}, data.get('model_skill') or {}
    pat, v2 = data.get('pattern_skill') or {}, (bl.get('v') or 0) >= 2
    out = {k: {} for k in ('members', 'mix', 'cwa', 'skill', 'fc', 'fc_auto', 'part')}
    for z in ZONES:
        ix = np.where(Z == z)[0]
        if not len(ix):
            continue
        have = {m for m, a in segs.items() if np.isfinite(a[ix]).any()}
        mem, w0 = members(ab, z, have, bl.get('models'), skip), (ab.get(z) or {}).get('models') or {}
        w = {m: (1.0 if v2 else w0.get(m, 1.0)) * lead_table(bl, m) for m in mem}
        #  這個地形哪些模式、哪幾天有資料；個別鄉鎮缺了某個模式（抓取不完整）時另外記它自己的占比
        on = np.stack([(x > 0) & np.isfinite(segs[m][ix].reshape(len(ix), NLEAD, 4)).any(2) for m, x in w.items()], 1) \
            if mem else np.zeros((len(ix), 0, NLEAD), bool)

        def mix(a):
            r, c = [], []
            for d in range(NLEAD):
                u = {m: w[m][d] for j, m in enumerate(mem) if a[j, d]}
                tot = sum(u.values())
                r.append({m: _num(x / tot * 100, 2) for m, x in u.items()})
                c.append(_num(CWA_BLEND_W / (len(u) + CWA_BLEND_W) * 100, 2) if u else 0)
            return r, c
        full = on.any(0)
        out['members'][z] = mem
        out['mix'][z], out['cwa'][z] = mix(full)
        seen = {}
        for k in np.where((on != full).any((1, 2)))[0]:
            b = on[k].tobytes()
            if b not in seen:
                seen[b] = dict(zip(('mix', 'cwa'), mix(on[k])))
            out['part'][ix[k]] = seen[b]
        for m in mem:
            v = (sk.get(z) or {}).get(m) or {}
            b, n = _skill(sk, z, m)
            e = _mix((v.get('short') or {}).get('mae'), (v.get('long') or {}).get('mae'))
            if b is not None and n:
                out['skill'][z] = {**out['skill'].get(z, {}), m: [round(b, 2), None if e is None else round(e), n]}
        f = {m: round(float((1.0 if v2 else w0[m]) * lead_table(bl, m)[0]), 2) if m in w0 and m not in BLOCK and m not in skip else 0
             for m in FC_MODELS}
        on = [x for x in f.values() if x > 0]
        out['fc'][z] = {'cwa': round(sum(on) / len(on) * CWA_BLEND_W, 2) if on else 0, **f}
        out['fc_auto'][z] = {m: _auto_weight((sk.get(z) or {}).get(m) or {}, (pat.get(z) or {}).get(m) or {}) for m in FC_MODELS}
    return out


def _auto_weight(v, p):
    """F-c 勾選一個模式時的建議權重：近期偏差比、平均誤差與型態技術得分；資料不支持的給 0.2。"""
    v = v.get('decay') or v.get('short') or {}
    bias, mae, n = v.get('bias'), v.get('mae'), v.get('n') or 0
    vo, vm = v.get('eobs', v.get('obs')), v.get('emod', v.get('mod'))
    if bias is None or n < 20 or (vo is not None and vo < 100) or (vm is not None and vm < 20):
        return 0.6
    far, ets, fc, ob = p.get('far'), p.get('ets'), p.get('fc') or 0, p.get('ob') or 0
    if (mae is not None and mae > 60) or (fc >= 8 and far is not None and far >= .75) or (ob >= 5 and ets is not None and ets <= .05):
        return 0.2
    if .80 <= bias < 1.25:
        w = 1.0
    elif 1.25 <= bias < 2.5 or .4 <= bias < .8:
        w = 0.45
    else:
        return 0.2
    if mae is not None:
        w *= max(.5, min(1.2, 30 / max(10, mae)))
    if ob >= 5 and ets is not None:
        w *= max(.7, min(1.3, .8 + ets))
    return round(w, 2)


def spread(segs, cwa, Z, mem, best):
    """各成員（含氣象署）的第 75／25 百分位。強弱降雨在還沒有誤差紀錄時用它；有紀錄之後只用來決定小雨日的雨落在哪個時段。"""
    hi, lo = best.copy(), best.copy()
    for z, ms in mem.items():
        ix = np.where(Z == z)[0]
        A = np.stack([segs[m][ix] for m in ms] + [cwa[ix]]) if ms else np.zeros((0, len(ix), 64))
        ok = np.isfinite(A)
        n, few = ok.sum(0), ok[:-1].any(2).sum(0) + np.array([bool(len(cwa))]) < 2 if ms else np.ones(len(ix), bool)
        S = np.sort(np.where(ok, A, np.inf), 0) if ms else A
        for q, out in ((.75, hi), (.25, lo)):
            if not ms:
                continue
            pos = np.maximum(n - 1, 0) * q
            a = np.take_along_axis(S, np.floor(pos).astype(int)[None], 0)[0]
            b = np.take_along_axis(S, np.ceil(pos).astype(int)[None], 0)[0]
            with np.errstate(all='ignore'):
                v = np.where(n > 0, np.where(a == b, a, a + (b - a) * (pos - np.floor(pos))), np.nan)
            out[ix[~few]] = _round1(v[~few])
    return hi, lo


# ══════════════════════════════════════════════════════════
#  強弱降雨範圍：用過去的實際誤差決定要多寬（保形預測，conformal prediction）
# ══════════════════════════════════════════════════════════
# ★★ 2026-12-25 根因修正：原本的範圍是「各模式的第 25–75 百分位」。各模式同時報太少時彼此仍然很接近，
#   範圍就跟著變窄 —— 11/28–12/24 實測只有約三成落在範圍內；預報 30 mm 以上時，六成的實測超過「強降雨」。
#   改為：同樣時距、同樣預報量級距，過去實際偏了多少，範圍就給多寬。不假設誤差的分布形狀；
#   每天加入新的一天重新估，範圍太窄時隔天會自己變寬。滾動回測（只用發報前的資料）：落在範圍內 79–90%，
#   預報 30 mm 以上時超過「強降雨」由 62% 降為 5%（今明天）；區間分數（太寬和漏掉都扣分，愈低愈好）由 192 降為 91。
#   誤差以 (√實測 − √預報) ÷ (0.5 ＋ 0.3√預報) 計：雨愈大、範圍愈寬；超過樣本中最大雨量時仍會等比例放寬。
def _rng_unit(rf):
    return .5 + .3 * rf


def rng_hist(f, o, main):
    """一天、一個時距：各預報量級距的誤差分布（5 × 格數）。"""
    k = main & np.isfinite(f) & np.isfinite(o)
    return _err_hist(f[k], o[k], RNG_C, .35, .18)


def rng_table(H, lo, hi):
    """lo ≤ 日 < hi 的誤差分布 → {時距組: {'n': 天數, 'q': [各級距的下界], [各級距的上界]}}。"""
    out = {}
    for g0, g1 in LEAD_GROUPS:
        g = f'{g0}-{g1}'
        x = [np.array(r[g], float) for d, r in H.items() if lo <= d < hi and g in r]
        if len(x) < RNG_MIN_DAYS:
            continue
        c = np.cumsum(np.sum(x, 0), 1)
        if (c[:, -1] <= 0).any():
            continue
        q = [[round(float(np.interp(p * row[-1], np.append(0, row), RNG_E)), 3) for row in c] for p in (RNG_Q, 1 - RNG_Q)]
        out[g] = {'n': len(x), 'q': q}
    return out


def rng_bounds(D, tab):
    """日雨量（鄉鎮×日）→ (弱, 強)；沒有對應表的日子回 NaN。"""
    lo, hi = np.full(D.shape, np.nan), np.full(D.shape, np.nan)
    rf = np.sqrt(np.maximum(D, 0))
    for g, t in (tab or {}).items():
        g0, g1 = map(int, g.split('-'))
        s = slice(g0, NLEAD if g1 == LEAD_GROUPS[-1][1] else g1 + 1)
        a, b = (rf[:, s] + np.interp(rf[:, s], RNG_C, q) * _rng_unit(rf[:, s]) for q in t['q'])
        lo[:, s], hi[:, s] = np.minimum(np.maximum(a, 0) ** 2, D[:, s]), np.maximum(np.maximum(b, 0) ** 2, D[:, s])
    return lo, hi


def rng_segs(mean, hi0, lo0, tab):
    """把每天的範圍分回四個 6 小時段。預報 1 mm 以上按預報的比例分；更小時按各模式較強的那幾個怎麼分。"""
    D = daily(mean)
    lo, hi = rng_bounds(D, tab)
    H, L = hi0.copy(), lo0.copy()
    for d in range(NLEAD):
        s = slice(d * 4, d * 4 + 4)
        k = np.isfinite(hi[:, d])
        if not k.any():
            continue
        m, x = mean[k, s], np.nan_to_num(hi0[k, s])
        shape = np.where((D[k, d] >= 1)[:, None], m, x + 1e-3)
        H[k, s] = np.maximum(shape / shape.sum(1, keepdims=True) * hi[k, d][:, None], m)
        L[k, s] = m * np.where(D[k, d] > 0, lo[k, d] / np.maximum(D[k, d], 1e-9), 0)[:, None]
    return _round1(H), _round1(L)


# ══════════════════════════════════════════════════════════
#  有效累積雨量警戒比（ETR2%）：直接以「幾天內最高到幾成警戒值」為預報對象
# ══════════════════════════════════════════════════════════
# ★ 水保署的警戒看的是連續多日的有效累積雨量，不是單日雨量。把每天的「強降雨」相加會高估（每天都偏強的機率很低），
#   各日誤差又會互相抵銷或累加，所以不能由單日範圍推；這裡直接拿「當時推估的最高值」和「後來官方公布的最高值」比，
#   學出誤差有多大，再給範圍。已經落在地上的雨照公式折減就知道，誤差只算在之後增加的那一部分。
#   滾動驗證（2026-10-26 至 12-24，只用發報前的資料）：四個時段落在範圍內 84–87%。
def _err_hist(f, o, C, w0, w1):
    rf = np.sqrt(np.maximum(f, 0))
    r = np.clip((np.sqrt(np.maximum(o, 0)) - rf) / _rng_unit(rf), RNG_E[0], RNG_E[-1] - 1e-6)
    ix = np.searchsorted(RNG_E, r, 'right') - 1
    return np.stack([np.bincount(ix, np.exp(-.5 * ((rf - c) / (w0 + w1 * c)) ** 2), len(RNG_E) - 1) for c in C])


def etr_peak(e0, q, ns, n, rest=None):
    """現在在第 ns 段、有效累積雨量 e0（mm），往後 n 段的最高值；q 為 None 表示之後完全不下雨。

    rest：目前這一段 6 小時裡還沒下的雨（mm）。★ 2026-12-30 以前沒有算進去：官方值只到「現在」，
      往後卻從下一段才開始加，中間最多 6 小時的雨憑空消失，颱風時會明顯低估。"""
    e, top = np.asarray(e0, float), None
    if q is not None and rest is not None:
        e = top = e + np.nan_to_num(rest)
    for s in range(ns + 1, ns + n + 1):
        e = e * ETR_KEEP + (0 if q is None else q[:, s])
        top = e if top is None else np.maximum(top, e)
    return top


def etr_den(t):
    return t.get('etr2_alert') or t.get('alert_val') or np.nan


def etr_table(R, w, before):
    """before 那天發報時已經知道結果的紀錄 → {'n': 天數, 'q': 第 10、50、90 百分位的誤差}。"""
    lag, lo = ETR_W[w] // 4 + 1, shift(before, -LEAD_WIN_DAYS - 8)
    x = [np.array(r[w], float) for i, r in R.items() if w in r and lo <= i and shift(i, lag) <= before]
    if len(x) < RNG_MIN_DAYS:
        return None
    c = np.cumsum(np.sum(x, 0), 1)
    if (c[:, -1] <= 0).any():
        return None
    return {'n': len(x), 'q': [[round(float(np.interp(p * r[-1], np.append(0, r), RNG_E)), 3) for r in c] for p in (RNG_Q, .5, 1 - RNG_Q)]}


def etr_bounds(b, f, tab):
    """b：之後不下雨的最高值；f：預報的最高值。回傳 (低, 中, 高)，mm。"""
    rf = np.sqrt(np.maximum(f - b, 0))
    return [b + np.maximum(rf + np.interp(rf, ETR_C, q) * _rng_unit(rf), 0) ** 2 for q in tab['q']]


def etr_obs(snap, issue, n):
    """issue 那天第 1 段起 n 段的官方有效累積雨量最高值；缺超過兩成就不算。"""
    H = np.full((len(snap.keys), n), np.nan)
    for j in range(1, n // 4 + 3):
        s = snap.get(shift(issue, j))
        if s is None:
            continue
        for k in range(1, n + 1):
            i = 32 - 4 * j + k
            if 0 <= i < 32:                                 # 第 32 段是當時還沒走完的那一段，不用
                H[:, k - 1] = np.where(np.isfinite(H[:, k - 1]), H[:, k - 1], s['etr']['h'][:, i])
    ok = np.isfinite(H).mean(1) >= .8
    return np.where(ok, np.max(np.where(np.isfinite(H), H, -1), 1), np.nan)


def etr_update(X, snap, segs64, today):
    """補上結果已經揭曉的發報日。X['d']：誤差分布；X['s']：校驗統計（永久保留，供校驗頁）。回傳新增幾筆。

    統計欄位：樣本數、Σ誤差、Σ|誤差|、低於範圍、高於範圍、有範圍的樣本數，再來是各門檻的（命中、誤報、實際發生）。單位：警戒值的百分比。"""
    n_new, last = 0, max(snap.dates)
    for i in snap.dates:
        todo = [w for w, n in ETR_W.items() if w not in X['s'].get(i, {}) and shift(i, n // 4 + 1) <= last]
        if not todo or i < shift(today, -LEAD_WIN_DAYS - 8):
            continue
        q, s = segs64(i), snap.get(i)
        for w in todo:
            rec = [0] * (6 + 3 * len(ETR_THR))
            if q is not None and s is not None:
                e0, a, n = s['etr']['e0'], s['etr']['a'], ETR_W[w]
                b, f, o = etr_peak(e0, None, 0, n), etr_peak(e0, q, 0, n), etr_obs(snap, i, n)
                k = np.isfinite(f) & np.isfinite(o) & np.isfinite(a)
                if k.sum() >= 50:
                    b, f, o, a = b[k], f[k], np.maximum(o[k], b[k]), a[k]
                    X['d'].setdefault(i, {})[w] = np.round(_err_hist(f - b, o - b, ETR_C, .5, .2) * 10).astype(int).tolist()
                    tab, F, O = etr_table(X['d'], w, i), f / a * 100, o / a * 100
                    m = (F >= 5) | (O >= 5)                  # 兩邊都很低的不計，免得成績被沒下雨的日子灌水
                    rec[:3] = [int(m.sum()), round(float((F - O)[m].sum()), 1), round(float(abs(F - O)[m].sum()), 1)]
                    if tab:
                        lo, _, hi = (x / a * 100 for x in etr_bounds(b, f, tab))
                        m = F >= 5
                        rec[3:6] = [int((O < lo - .1)[m].sum()), int((O > hi + .1)[m].sum()), int(m.sum())]
                    rec[6:] = [int(v) for t in ETR_THR for v in (((F >= t) & (O >= t)).sum(), ((F >= t) & (O < t)).sum(), (O >= t).sum())]
            X['s'].setdefault(i, {})[w] = rec; n_new += 1
    for i in [i for i in X['d'] if i < shift(today, -LEAD_WIN_DAYS - 8)]:
        del X['d'][i]
    return n_new


def etr_range(towns, mean, ns, tab, left=0.):
    """每個有警戒值的鄉鎮：etr_rng = {時段: [低, 中, 高]}，單位為警戒值的百分比。left：目前這一段還剩幾小時。"""
    e0 = np.array([np.nan if t.get('etr2') is None else t['etr2'] for t in towns], float)
    a, out = np.array([etr_den(t) for t in towns], float), [{} for _ in towns]
    v = np.zeros((len(towns), 3))
    for w, n in ETR_W.items():
        if (tab or {}).get(w):
            b, f = etr_peak(e0, None, ns, n), etr_peak(e0, mean, ns, n, mean[:, ns] * left / 6)
            v = np.maximum(v, np.stack(etr_bounds(b, f, tab[w]), 1) / a[:, None] * 100)      # 時段愈長，最高值只會更高
            for i in np.where(np.isfinite(v).all(1))[0]:
                out[i][w] = [round(float(x), 1) for x in v[i]]
    for t, r in zip(towns, out):
        t.pop('etr_rng', None)
        if r:
            t['etr_rng'] = r


def rng_update(R, snap, formosa, today, through):
    """補上還沒算過的日子（由舊到新），刪掉視窗外的。回傳新增幾天。

    R['d'][日]：各時距組的誤差分布；R['c'][日]：當時的範圍事後看準不準 [樣本數, 超過「強」, 不到「弱」]（預報 1 mm 以上）。"""
    lo, n = shift(today, -LEAD_WIN_DAYS), 0
    for k in ('d', 'c'):
        for d in [d for d in R[k] if d < lo]:
            del R[k][d]
    v = max(lo, snap.dates[0])
    while v <= through and v < today:
        ob = None if v in R['d'] else snap.obs(v)
        if ob is not None:
            tab, eh, cov = rng_table(R['d'], shift(v, -LEAD_WIN_DAYS), v), {}, np.zeros(3, int)
            for g0, g1 in LEAD_GROUPS:
                for L in range(g0, g1 + 1):
                    a = formosa(shift(v, -L)) if shift(v, -L) >= snap.dates[0] else None
                    if a is None:
                        continue
                    f, g = np.asarray(a, float)[:, L], f'{g0}-{g1}'
                    eh[g] = eh.get(g, 0) + rng_hist(f, ob, snap.main)
                    b0, b1 = (b[:, L] for b in rng_bounds(np.asarray(a, float), tab))
                    k = snap.main & np.isfinite(ob) & np.isfinite(b1) & (f >= 1)
                    cov += [k.sum(), (ob > b1 + .05)[k].sum(), (ob < b0 - .05)[k].sum()]
            if eh:
                R['d'][v] = {g: np.round(h * 10).astype(int).tolist() for g, h in eh.items()}; n += 1
                if cov[0]:
                    R['c'][v] = cov.tolist()
        v = shift(v, 1)
    return n


def finalize(data, zones, now, hourly=None, radar=None):
    """把網頁要顯示的 FORMOSA 全部算好，寫進 data。回傳說明文字。

    每個鄉鎮：qpf_blend（量）、qpf_warn（警戒）、qpf_hi／qpf_lo（強／弱降雨）、
              blend_day（第 1–8 天：[多模式平均, 校正後, 地形倍率, 點雨量第 80 百分位]）
    data['blend']：各地形的成員、逐日占比、近期表現、F-c 的起始與建議權重、這一輪排除的模式"""
    towns = data.get('townships') or []
    dead, fake = drop_dead(towns), synthetic(towns)
    skip = tuple(fake)
    dry, echo = rain_evidence(towns, hourly, radar, now)
    seg = now.hour // 6
    mean, warn, day, segs, Z = tracks(data, zones, _near(dry, seg), echo, skip)
    out = _shares(data, segs, Z, skip)
    hi, lo = spread(segs, cwa_mean(towns), Z, out['members'], seg_array(towns, 'qpf_best'))
    hi, lo = rng_segs(mean, hi, lo, (data.get('blend_lead') or {}).get('rng'))      # 還沒有誤差紀錄時才用各模式的 25–75 百分位
    etr_range(towns, mean, seg, (data.get('blend_lead') or {}).get('etr'), 6 - now.hour % 6 - now.minute / 60)
    L4 = {'qpf_blend': to_lists(mean), 'qpf_warn': to_lists(warn), 'qpf_hi': to_lists(hi), 'qpf_lo': to_lists(lo)}
    nd, part = LEAD_GROUPS[2][1] + 1, out.pop('part')
    for i, t in enumerate(towns):
        t.pop('blend_mix', None)
        if i in part:
            t['blend_mix'] = part[i]
        for k, v in L4.items():
            t[k] = v[i]
        if day:
            t['blend_day'] = [None if not np.isfinite(day['y'][i, d]) else
                              [_num(day['x'][i, d]), _num(day['y'][i, d]), _num(day['r'][i, d], 2), _num(day['p'][i, d])]
                              for d in range(nd)]
    out.update(v=(data.get('blend_lead') or {}).get('v') or 0, skip=[*BLOCK, *skip])
    if dead or fake:
        out['why'] = {**{m: '全時段恰為 0，視為無資料' for m in dead}, **fake}
    data['blend'] = out
    n = int(np.isfinite(mean[:, :8]).any(1).sum())
    return n, (f"{n} 個鄉鎮；48 小時內最大 {np.nanmax(mean[:, :8]) if n else 0:.0f} mm（量）、"
               f"{np.nanmax(warn[:, :8]) if n else 0:.0f} mm（警戒）；實測確定無雨 {int(dry.sum())}、雷達有回波 {int(echo.sum())} 個鄉鎮"
               + (f"；排除 {'、'.join(out['why'])}" if dead or fake else ''))


def nowcast(data, zones, now, hourly=None, radar=None):
    """0–6 小時的觀測接管（每 10 分鐘算一次）→ formosa_now.json 的內容；資料不是今天的回 None。

    目前這一段 6 小時拆成三塊：已過的小時用測站實測、接下來 1 小時用雷達、其餘用融合預報。
    已經發生的雨是事實，不需要預報；兩條軌道都用鄉鎮內累積最多的那一站（見 town_total）。
    ★ 已過的小時只要缺一小時就整段不用實測：一半實測一半預報會系統性少算。"""
    towns = data.get('townships') or []
    if str(data.get('generated_at') or '')[:10] != now.strftime('%Y-%m-%d') or not towns:
        return None
    seg, el = now.hour // 6, now.hour % 6
    skip = tuple(m for m in (data.get('blend') or {}).get('skip') or [] if m not in BLOCK)
    dry, echo = rain_evidence(towns, hourly, radar, now)
    mean, warn, *_ = tracks(data, zones, _near(dry, seg), echo, skip)
    rad = _radar_now(towns, radar, now)
    obs = town_total(towns, hourly, _hkeys(now, el)) if el else np.full(len(towns), np.nan)
    full = np.isfinite(obs)
    val = []
    for a in (mean, warn):
        per = a[:, seg] / 6
        past = np.where(full, obs, per * el)
        nxt = np.where(np.isfinite(rad), rad, per)
        v = _round1(past + nxt + per * (5 - el))
        val.append(np.where(full | np.isfinite(rad), v, a[:, seg]))
    f = lambda v, k=1: None if not np.isfinite(v) else _num(v, k)
    T = {}
    for i, t in enumerate(towns):
        T[town_key(t)] = [f(val[0][i]), f(val[1][i]), f(mean[i, seg + 1]), f(warn[i, seg + 1]), f(obs[i]), f(obs[i]), f(rad[i])]
    return {'at': now.strftime('%Y-%m-%dT%H:%M'), 'date': now.strftime('%Y-%m-%d'), 'seg': seg, 'hours': el,
            'base': data.get('generated_at'), 'cols': ['量', '警戒', '下一段量', '下一段警戒', '實測最大', '實測最大', '雷達1h'], 't': T}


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
            a = cwa_top(d, T) if m == 'cwa' else seg_array(T, _field(m))      # 氣象署：校驗用鄉鎮內雨最大的一成
            if a is None:
                continue
            if old and m not in ('cwa', 'wrf'):
                a = mask_zero_tail(a, m)
            if np.isfinite(a).any() and np.nansum(a) > 0:
                segs[m] = a.astype('f4')
        a = cwa_mean(T)                              # 融合用的另外放（replay 取用），不進校驗
        if np.isfinite(a).any():
            segs['cwam'] = a.astype('f4')
        b = seg_array([t if t.get('qpf_formosa') else {'qpf_formosa': t.get('qpf_blend')} for t in T], 'qpf_formosa')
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
        eh = np.full((len(T), 32), np.nan)                 # 官方有效累積雨量：前 8 天逐 6 小時
        for i, t in enumerate(T):
            if t.get('etr2_hist') and t.get('etr2_hist_base') == 32:
                eh[i] = [np.nan if v is None else v for v in t['etr2_hist'][:32]]
        etr = {'h': eh, 'a': np.array([etr_den(t) for t in T], float),
               'e0': np.array([t['etr2'] if t.get('etr2_src') == 'swcb' and t.get('etr2') is not None else np.nan for t in T], float)}
        have = same and np.isfinite(b).any()
        self.mem[date] = {'segs': segs, 'ab': ab, 'obs': ob, 'off': [t.get('official_segs') or [] for t in T], 'etr': etr,
                          'formosa': daily(b) if have else None, 'seg64': b if have else None}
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
    segs = {m: a.astype(float) for m, a in s['segs'].items() if m not in ('cwa', 'cwam')}
    cwa = s['segs'].get('cwam')
    return blend_raw(segs, None if cwa is None else cwa.astype(float), snap.Z, s['ab'], models, BLEND_PW)[0]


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


def replay(store, snap, issue, obs=None, segs=False):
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
    a = calibrate(raw, snap.Z, p['cal'], s['off'], loc, con)
    return a if segs else np.round(daily(a), 1)


def redo_cwa(st, snap):
    """氣象署的代表值改了定義（面積平均 → 鄉鎮內雨最大的一成）：過去每一天都用新定義重算一次，前後才能比。只做一次。"""
    if st.idx.get('cwa') == 2 or not st.idx.get('wx'):
        st.idx['cwa'] = 2
        return 0
    n = 0
    for v in sorted(st.idx['wx']):
        ob, day = snap.obs(v), st.month(v[:7])['days'].get(v)
        if ob is None or day is None:
            continue
        rec = {}
        for L in range(NSCORE):
            s = snap.get(shift(v, -L))
            a = s and s['segs'].get('cwa')
            if a is None:
                continue
            a = daily(a.astype(float))
            r = score_rows(a[:, L], ob, snap.main, snap.nb, snap.Z)
            if r:
                rec[str(L)] = r
            for k, (a0, a1) in ACC.items():
                os_ = [snap.obs(shift(v, -i)) for i in range(a1 - a0 + 1)] if a1 == L else [None]
                if all(o is not None for o in os_):
                    r = score_rows(a[:, a0:L + 1].sum(1), np.sum(os_, axis=0), snap.main, snap.nb, snap.Z, ACC_THR)
                    if r:
                        rec[k] = r
        if rec:
            day['cwa'] = rec
            n += 1
        else:
            day.pop('cwa', None)
        st.dirty.add(v[:7])
        snap.trim(shift(v, -NSCORE - 3))
    st.idx['cwa'] = 2
    print(f"  氣象署的校驗改用鄉鎮內雨最大的一成：重算 {n} 天")
    return 1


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
    R = st._load('rng.json.gz') or {}                # 強弱降雨範圍：每天的誤差分布
    R = R if R.get('v') == BLEND_V else {'v': BLEND_V, 'd': {}, 'c': {}}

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

    redo = redo_cwa(st, snap)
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
            fc = {m: daily(a.astype(float)) for m, a in s['segs'].items() if m != 'cwam'}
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
    if redo and not n_new:
        st.save(now)
    if n_new or not cur or cur.get('v') != BLEND_V:
        cur = blend_params(st, snap, today, obs)
        save_train(verify_dir, snap.keys, *cur.pop('_train'))
        cur['through'] = st.idx.get('through')
        cur['members'] = {z: sorted({*(v.get('models') or {}), 'wrf'}) for z, v in (adaptive or {}).items()}   # 校驗頁標示哪些模式參與融合
        st._save('blend_lead.json', cur)
        st.save(now)
    X = st._load('etr_err.json.gz') or {}            # ETR2% 最高值：誤差分布與校驗統計
    X = {'v': BLEND_V, 'd': X.get('d') or {} if X.get('v') == BLEND_V else {}, 's': (st._load('etr.json') or {}).get('d') or {}}

    def segs64(i):
        s = snap.get(i)
        return None if s is None else s['seg64'] if s['seg64'] is not None else replay(st, snap, i, obs, True)

    if etr_update(X, snap, segs64, today) or 'etr' not in cur:
        cur['etr'] = {w: t for w in ETR_W for t in [etr_table(X['d'], w, today)] if t}
        st._save('blend_lead.json', cur)
        st._save('etr_err.json.gz', {'v': BLEND_V, 'd': X['d']})
        st._save('etr.json', {'cols': ['樣本', 'Σ誤差', 'Σ絕對誤差', '低於範圍', '高於範圍', '範圍樣本'] + [f'{c}{t}' for t in ETR_THR for c in ('命中', '誤報', '發生')],
                              'thr': ETR_THR, 'w': ETR_W, 'd': X['s']})
    if rng_update(R, snap, formosa, today, st.idx.get('through') or '') or 'rng' not in cur:
        cur['rng'] = rng_table(R['d'], shift(today, -LEAD_WIN_DAYS), today)
        st._save('blend_lead.json', cur)
        st._save('rng.json.gz', R)
        n, up, dn = np.sum([x for d, x in R['c'].items() if d >= shift(today, -30)] or [[0, 0, 0]], 0)
        if n:
            print(f"  強弱降雨範圍：近 30 天實測落在範圍內 {1 - (up + dn) / n:.0%}（目標 {1 - 2 * RNG_Q:.0%}），超過「強」{up / n:.0%}、不到「弱」{dn / n:.0%}")
    old = shift(today, -NSCORE - 2)
    if set(rolled) != ro0 or any(k < old for k in rolled):
        st._save('rolled.json.gz', {'v': BLEND_V, 'd': {k: x for k, x in rolled.items() if k >= old}})
    return cur
