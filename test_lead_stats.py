"""分時距校驗與分時距權重（formosa_lead.py，2026-12-24）

守住的事：
  ① 統計正確：完美預報＝全命中、FSS 1；完全報錯位置＝FSS 0；D+N 對到正確的有效日
  ② 逐日補算＝一次算完（中斷幾天再跑，結果相同）；缺一天的快照不影響其他天
  ③ 預報長度之外不列入統計（舊快照的假 0、新快照的空值都不算「報了 0」）
  ④ 倍率：長時距準的模式只在長時距加重；上下限內；樣本少時接近 1；ECMWF D+0–3 有 2 倍基礎
  ⑤ 只用「當時已經有實測」的日子，不偷看未來
  ⑥ 超過 KEEP_DAILY 的逐日統計併成月統計，總和不變（永久保留、檔案不會無限長大）
  ⑦ 校驗紀錄清理：整天假 0 的模式移除、真的沒報雨的模式不動
  ⑧ formosa_lead.py 沒上傳或出錯時，主流程改用固定規則，不中斷

執行：python3 test_lead_stats.py
"""
import copy, gzip, json, os, sys, tempfile
from datetime import datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import numpy as np
import formosa_lead as FL
import fetch_rainfall as FR

FAILS = []


def check(ok, msg):
    print(('  OK  ' if ok else '  FAIL ') + msg)
    if not ok:
        FAILS.append(msg)


N = 300
rng = np.random.default_rng(7)
TOWNS = [(f'縣{i // 20}', f'鄉{i}', 22.0 + (i // 20) * 0.2, 120.2 + (i % 20) * 0.08) for i in range(N)]
ZN = {c + t: FL.ZONES[i % 4] for i, (c, t, _, _) in enumerate(TOWNS)}
D0 = datetime(2026, 9, 1)
day = lambda k: (D0 + timedelta(days=k)).strftime('%Y-%m-%d')
#  每天雨下在西半或東半（每側 150 個鄉鎮、20mm）→ 位置報錯就是完全報錯
west = np.array([i % 20 < 10 for i in range(N)])
TRUE = [np.where(west if rng.random() < .5 else ~west, 20.0, 0.0) for _ in range(200)]


def snapshot(k, new=True, short=None):
    """第 k 天 05:30 的快照。aifs＝任何時距都對；ecmwf＝D+0–3 對、之後隨機；gfs＝永遠報另一半。"""
    T = []
    def segs(fn, full):
        a = np.stack([fn(L) for L in range(16)], 1) / 4
        a = np.repeat(a, 4, 1).round(2)
        a[:, 4 * full:] = 0.0 if not new else np.nan
        return a
    r = np.random.default_rng(1000 + k)
    flip = [r.random() < .5 for _ in range(16)]
    tr = lambda L: TRUE[k + L]
    M = {'aifs': segs(tr, 14), 'ecmwf': segs(lambda L: tr(L) if L < 4 or flip[L] else 20.0 - tr(L), 14),
         'gfs': segs(lambda L: 20.0 - tr(L), 15), 'ukmo': segs(tr, short or 6)}
    for i, (c, t, la, ln) in enumerate(TOWNS):
        o = {'county': c, 'township': t, 'lat': la, 'lng': ln,
             'daily_rain': [None] + [float(TRUE[k - j][i]) if k - j >= 0 else None for j in range(1, 15)]}
        for m, a in M.items():
            o['qpf_' + m] = [None if np.isnan(v) else float(v) for v in a[i]]
        T.append(o)
    d = {'townships': T, 'generated_at': day(k) + 'T05:31:00',
         'adaptive_blend': {z: {'models': {'ecmwf': 1.0, 'aifs': 1.0, 'gfs': 1.0}} for z in FL.ZONES}, 'model_skill': {}}
    if new:
        d['om_v'] = 2
    return d


def put(md, k, **kw):
    with gzip.open(os.path.join(md, day(k).replace('-', '') + '05.json.gz'), 'wt', encoding='utf-8') as f:
        json.dump(snapshot(k, **kw), f)


tmp = tempfile.mkdtemp(); md = os.path.join(tmp, 'maps'); os.makedirs(md)
for k in range(0, 40):
    if k != 22:                       # 第 22 天那份快照缺
        put(md, k, new=(k >= 10))     # 前 10 份是舊格式（長度之外補 0）
now = D0 + timedelta(days=39, hours=6)
sf = os.path.join(tmp, 'a.json')
st = FL.update_lead_stats(ZN, now, sf, md)

print('① 統計正確')
c = st['days'][day(20)]
r = c['aifs']['3']
check(r[0] == N and r[1] == 150 and r[2] == 0 and r[3] == 0 and r[10] == 0, 'D+3 完美預報：全命中、無漏報誤報、FSS 分子 0')
g = c['gfs']['3']
check(g[1] == 0 and g[2] == 150 and g[3] == 150, 'D+3 報錯另一半：全漏報＋全誤報')
check(0 <= 1 - g[10] / g[11] < 0.35, f'報錯位置的 FSS 很低（{1 - g[10] / g[11]:.2f}）')
check(all(c['ecmwf'][str(L)][1] == 150 for L in range(4)), '有效日對齊：ECMWF D+0–3 命中')
check(c['aifs']['w1'][1] + c['aifs']['w1'][2] > 0 and c['aifs']['w1'][2] == 0 and 'w2' in st['days'][day(30)]['aifs'], '第 1 週、第 2 週累積有算')

print('② 逐日補算、缺快照')
sg = os.path.join(tmp, 'b.json')
for stop in (12, 13, 25, 39):
    s2 = FL.update_lead_stats(ZN, D0 + timedelta(days=stop, hours=6), sg, md); FL.save_lead_stats(s2, sg)
check(s2['days'] == st['days'], '分 4 次補算＝一次算完')
check(day(21) in st['days'], '隔天快照缺（第 22 天）→ 第 21 天的實測由後一天快照補上')
check('0' not in st['days'][day(22)].get('aifs', {}) and '1' in st['days'][day(22)]['aifs'], '缺的那一報不算，其他時距照常')
check(st['through'] == day(38), f"算到昨天為止（{st['through']}）")

print('③ 預報長度之外')
check(all(str(L) not in d.get('ukmo', {}) for d in st['days'].values() for L in range(6, 16)), 'UKMO 第 6 天以後沒有統計（新舊快照都是）')
check('14' not in c['aifs'] and '14' in c['gfs'], 'AIFS 到 D+13、GFS 到 D+14')

print('④ 分時距倍率')
bl = FL.lead_factors(st, now); M = bl['models']
check(M['aifs'][6] > M['ecmwf'][6] > M['gfs'][6], f"D+6：AIFS {M['aifs'][6]} > ECMWF {M['ecmwf'][6]} > GFS {M['gfs'][6]}")
check(M['ecmwf'][1] >= 1.9 * max(1.0, M['ecmwf'][1] / 2.0 * 0.95) and M['ecmwf'][1] > M['ecmwf'][6], f"ECMWF D+1 {M['ecmwf'][1]}（含 2 倍基礎）")
check(all(0.5 <= x <= 2.0 for m in M for L, x in enumerate(M[m]) if not (m == 'ecmwf' and L < 4)), '都在 0.5–2.0 內')
few = {'days': {k: st['days'][k] for k in list(st['days'])[-1:]}}
fm = FL.lead_factors(few, now)['models']
check(all(abs(x - 1) < 0.25 for L, x in enumerate(fm['aifs'])), '只有 1 天樣本 → 接近 1 倍，不因一天的好運偏掉')
check(FL.lead_factors({}, now)['models']['ecmwf'] == [2.0] * 4 + [1.0] * 12, '完全沒有樣本 → 只剩固定的短時距規則')
#  UKMO 只有 D+0–5、每天都對：不能因為只有容易的時距，就在 D+4–7 組拿到比 AIFS 高的倍率
check(M['ukmo'][5] <= M['aifs'][5] + 1e-9, f"預報長度短的模式不占便宜（UKMO {M['ukmo'][5]} ≤ AIFS {M['aifs'][5]}）")

print('⑤ 不偷看未來')
t20 = D0 + timedelta(days=20)
a = FL.lead_factors(st, t20)
b = FL.lead_factors({'days': {k: v for k, v in st['days'].items() if k < day(20)}}, t20)
check(a['models'] == b['models'], '第 20 天的倍率只用第 19 天以前的校驗')

print('⑥ 月統計')
big = copy.deepcopy(st); later = now + timedelta(days=FL.KEEP_DAILY - 20)
for f in (sf,):
    FL.save_lead_stats(big, f)
s3 = FL.update_lead_stats(ZN, later, sf, md)
tot = lambda s: sum(np.array(d['aifs']['1']) for grp in (s['days'], s['months']) for d in grp.values() if '1' in d.get('aifs', {}))
check(s3['months'] and len(s3['days']) < len(st['days']), f"逐日剩 {len(s3['days'])} 天、月統計 {len(s3['months'])} 個月")
check(np.allclose(tot(s3), tot(st), atol=0.5), '併成月統計後總和不變')

print('⑦ 校驗紀錄清理')
c0 = lambda mod: {'hit': 0, 'miss': 9, 'false': 0, 'correct_neg': 1, 'amt': {'n': 10, 'mod': mod}}
V = {'d1': {'全臺': {'ecmwf': c0(900), 'gfs': c0(800), 'bom': c0(0), 'best': c0(900)}, '山區': {'bom': c0(0), 'ecmwf': c0(5)}},
     'd2': {'全臺': {'ecmwf': c0(3), 'gfs': c0(0), 'bom': c0(0)}}}
n = FR.purge_bad_records(V, FR._wet_verify)
check(set(V['d1']['全臺']) == {'ecmwf', 'gfs'} and set(V['d1']['山區']) == {'ecmwf'} and n == 3, '有雨的日子整天報 0 的模式、重複的 best 移除')
check(set(V['d2']['全臺']) == {'ecmwf', 'gfs', 'bom'}, '乾日各模式本來就接近 0 → 不動')

print('⑧ 缺檔時的退路')
import builtins
real = builtins.__import__
def broken(name, *a, **k):
    if name == 'formosa_lead': raise ImportError('沒有這個檔')
    return real(name, *a, **k)
builtins.__import__ = broken
try:
    x = FR.lead_weights({}, now, {})
finally:
    builtins.__import__ = real
check(x['models']['ecmwf'][:5] == [2.0, 2.0, 2.0, 2.0, 1.0], '回傳固定規則、不丟例外')

print('\n' + ('全部通過' if not FAILS else f'{len(FAILS)} 項失敗'))
sys.exit(1 if FAILS else 0)
