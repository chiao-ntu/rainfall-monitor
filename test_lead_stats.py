"""分時距校驗、分時距權重與雨量還原（formosa_lead.py，2026-12-24；2026-12-25 第 2 版）

守住的事：
  ① 統計正確：完美預報＝全命中、FSS 1；完全報錯位置＝FSS 0；D+N 對到正確的有效日
  ② 逐日補算＝一次算完（中斷幾天再跑，結果相同）；缺一天的快照不影響其他天
  ③ 預報長度之外不列入統計（舊快照的假 0、新快照的空值都不算「報了 0」）
  ④ 權重：成績好的加重、上下限內、樣本少時接近 1
  ⑤ 只用「當時已經有實測」的日子，不偷看未來
  ⑥ 雨量還原：總量回到實測、單調、沒雨不生雨、官方真值段不動；統計每月一檔永久保存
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
va = os.path.join(tmp, 'va')
bl = FL.update(ZN, now, va, md)
rd = lambda d: {k: v for f in sorted(os.listdir(d)) if f[:4].isdigit() for k, v in json.load(open(os.path.join(d, f), encoding='utf-8'))['days'].items()}
DD = rd(va)
def tot(r, n=30):
    a = np.zeros(n)
    for q in r: a[:len(q)] += q
    return a

print('① 統計正確（四種地形相加＝全臺）')
c = DD[day(20)]
r = tot(c['aifs']['3'])
check(r[0] == N and r[5] == 150 and r[6] == 0 and r[7] == 0 and r[8] == 0, 'D+3 完美預報：全命中、無漏報誤報、FSS 分子 0')
g = tot(c['gfs']['3'])
check(g[5] == 0 and g[6] == 150 and g[7] == 150, 'D+3 報錯另一半：全漏報＋全誤報')
check(0 <= 1 - g[8] / g[9] < 0.35, f'報錯位置的 FSS 很低（{1 - g[8] / g[9]:.2f}）')
check(all(tot(c['ecmwf'][str(L)])[5] == 150 for L in range(4)), '有效日對齊：ECMWF D+0–3 命中')
check(tot(c['aifs']['w1'])[5] > 0 and tot(c['aifs']['w1'])[6] == 0 and 'w2' in DD[day(30)]['aifs'] and 'w12' in DD[day(30)]['aifs'], '第 1 週、第 2 週、兩週累積有算')
half = np.where(np.arange(N) < 200, 5.0, np.nan)
nb1 = np.eye(N, dtype=bool); Zs = np.array([ZN[a + b] for a, b, _, _ in TOWNS])
check(FL.score_rows(half, np.full(N, 5.0), np.ones(N, bool), nb1, Zs) is None, '只抓到三分之二鄉鎮的預報不計分')

print('② 逐日補算、缺快照、不重算')
vb = os.path.join(tmp, 'vb')
for stop in (12, 13, 25, 39):
    b2 = FL.update(ZN, D0 + timedelta(days=stop, hours=6), vb, md)
strip = lambda D: {d: {m: x for m, x in r.items() if not m.startswith('formosa')} for d, r in D.items()}
check(strip(rd(vb)) == strip(DD), '分 4 次補算＝一次算完')
same = [np.abs(tot(rd(vb)[d]['formosa'][L]) - tot(DD[d]['formosa'][L])).max() for d in DD for L in DD[d].get('formosa', {})]
check(max(same) < 1e-6, 'FORMOSA 重算結果與補算次數無關')
check(day(21) in DD, '隔天快照缺（第 22 天）→ 第 21 天的實測由後一天快照補上')
check('0' not in DD[day(22)].get('aifs', {}) and '1' in DD[day(22)]['aifs'], '缺的那一報不算，其他時距照常')
check(bl['through'] == day(38), f"算到昨天為止（{bl['through']}）")
m0 = {f: os.path.getmtime(os.path.join(va, f)) for f in os.listdir(va)}
os.utime(os.path.join(va, 'index.json'), (1, 1)); again = FL.update(ZN, now + timedelta(hours=3), va, md)
check(os.path.getmtime(os.path.join(va, 'index.json')) == 1 and again['models'] == bl['models'], '沒有新的校驗日 → 不重算、不改檔（版本歷史不會白白長大）')

print('③ 預報長度之外')
check(all(str(L) not in d.get('ukmo', {}) for d in DD.values() for L in range(6, 16)), 'UKMO 第 6 天以後沒有統計（新舊快照都是）')
check('14' not in c['aifs'] and '14' in c['gfs'], 'AIFS 到 D+13、GFS 到 D+14')

print('④ 分時距權重')
M = bl['models']
check(M['aifs'][6] > M['ecmwf'][6] > M['gfs'][6], f"D+6：AIFS {M['aifs'][6]} > ECMWF {M['ecmwf'][6]} > GFS {M['gfs'][6]}")
pr = {g: r for g, r in zip(FL.LEAD_GROUPS, FL.LEAD_RULE)}
ok = True
for (g0, g1), (p, n0, cap, prior, _) in pr.items():
    for m in M:
        q = prior if m == 'aifs' else 1
        ok &= 1 / cap - 1e-3 <= M[m][g0] / q <= cap + 1e-3
check(ok, '都在各組的上下限內')
few = FL.lead_factors({day(38): DD[day(38)]})[0]
check(all(abs(few['ecmwf'][L] - 1) < 0.35 for L in range(15)), '只有 1 天樣本 → 接近 1 倍，不因一天的好運偏掉')
none = FL.lead_factors({})[0]
check(none['ecmwf'] == [1.0] * 16 and none['aifs'][0] == pr[(0, 1)][3], '完全沒有樣本 → 只剩起始倍率')
check(M['ukmo'][5] <= M['aifs'][5] / pr[(4, 7)][3] + 1e-9, f"預報長度短的模式不占便宜（UKMO {M['ukmo'][5]}）")

print('⑤ 不偷看未來')
S1, sn = FL.Store(va), FL.Snapshots(md, ZN)
a = FL.blend_params(S1, sn, day(20))
S2 = FL.Store(va); S2.idx['wx'] = {k: v for k, v in S2.idx['wx'].items() if k < day(20)}
sn2 = FL.Snapshots(md, ZN); ob0 = sn2.obs
sn2.obs = lambda d: ob0(d) if d < day(20) else (_ for _ in ()).throw(AssertionError('讀到未來的實測'))
b = FL.blend_params(S2, sn2, day(20))
check(a['models'] == b['models'] and a['cal'] == b['cal'], '第 20 天的權重與還原表只用第 19 天以前的資料')

print('⑥ 雨量還原')
rg = np.random.default_rng(5); Z = np.array([FL.ZONES[i % 4] for i in range(N)]); main = np.ones(N, bool)
ob = np.where(rg.random((30, N)) < .4, rg.gamma(.8, 25, (30, N)), 0.0)
fc = ob * .45 * rg.uniform(.7, 1.3, (30, N))                       # 融合把雨量壓成一半以下
T = FL.cal_fit(fc, ob, Z, main); X, Y = T['山區']
check(all(p < q for p, q in zip(X, X[1:])) and all(p <= q for p, q in zip(Y, Y[1:])), '還原表單調遞增：不會把雨多的地方改成比雨少的地方還少')
raw = np.repeat(np.nan_to_num(fc[0])[:, None] / 4, 64, 1)
cal = {'0-1': {'s': 1.0, 't': T}}
out = FL.calibrate(raw, Z, cal, [[1]] + [[] for _ in range(N - 1)])
D1, D0_ = FL.daily(out), FL.daily(raw)
check(abs(D1[1:, 0].sum() / ob[0][1:].sum() - 1) < .15, f'還原後總雨量回到實測的 {D1[1:, 0].sum() / ob[0][1:].sum():.2f} 倍（還原前 {D0_[1:, 0].sum() / ob[0][1:].sum():.2f}）')
check(np.allclose(out[0], raw[0]), '有官方真值段的那一天不動')
check(np.allclose(out[:, 8:], raw[:, 8:]), '沒有還原表的時距不動')
check(np.all(D1[D0_ < .1] == D0_[D0_ < .1]) and np.all(D1 <= np.maximum(D0_ * FL.CAL_CAP, D0_ + 5) + 1e-9), '沒雨的地方不生雨、放大不超過上限')
check(np.allclose(FL.calibrate(raw, Z, None), raw) and np.allclose(FL.cal_apply(np.array([20.0]), X, Y, 0), 20), '沒有表、強度 0 → 原值')

print('⑥之二 降雨型態與永久保存')
reg = np.array(['NCSE'[i % 4] for i in range(N)]); z0 = np.zeros(N)
f = lambda x: FL.rain_type(x, main, np.array(['平地'] * N), reg)[0]
check(f(z0) == 'dry' and f(np.where(reg == 'N', 25.0, 0)) == 'N' and f(np.full(N, 30.0)) == 'wide', '少雨、北部為主、全臺大範圍')
ix = json.load(open(os.path.join(va, 'index.json'), encoding='utf-8'))
check(set(ix['wx']) == set(DD) and ix['months'] == sorted({d[:7] for d in DD}), '每月一檔、索引與內容一致；沒有刪除舊資料的規則')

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
    x = FR.lead_weights({}, now)
finally:
    builtins.__import__ = real
check(x['models']['ecmwf'][:5] == [2.0, 2.0, 2.0, 2.0, 1.0], '回傳固定規則、不丟例外')

print('\n' + ('全部通過' if not FAILS else f'{len(FAILS)} 項失敗'))
sys.exit(1 if FAILS else 0)
