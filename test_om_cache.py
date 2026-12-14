"""Open-Meteo 新鮮度快取（2026-12-14）

背景：每輪都把 10 個模式 × 368 點全部重抓、昨日回算 14 個模式 × 209 點也每輪重抓，
一天約 16 萬次呼叫，遠超免費額度（每日 1 萬）→ 429 → 模式隨機整批消失，FORMOSA 組成每輪不同。

守住的事：
  ① 沒快取 → 全量抓並存起來
  ② 同一報（探測序列在相同有效時刻上相同）→ 不打全量、結果與上次完全相同、副作用（逐段警特報）補回
  ③ 有新報 → 全量抓
  ④ 全量抓失敗 → 沿用上一報（不再整個模式消失）
  ⑤ 同一報超過 OM_FROZEN_H → 視為上游凍結、回空（不拿舊報冒充新報）
  ⑥ 跨日：同一報、快取起點是昨天 → 平移一天（6h 段移 4 格、逐時移 24 格）
  ⑦ 昨日回算：當天已齊就不抓；部分失敗只補缺的；同一模式一天最多試 YDAY_MAX_TRIES 次
  ⑧ 系集：6 小時內沿用、失敗沿用當天的；模式名不是決定性的 'ecmwf_ifs'
  ⑨ 24 輪、模式一天換 4 報 → 全量抓取 ≤ 4 次（原本 24 次）

執行：python3 test_om_cache.py
"""
import os, sys, tempfile
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import fetch_rainfall as FR

TPE = timezone(timedelta(hours=8))
FAILS = []


def check(ok, msg):
    print(('  OK  ' if ok else '  FAIL ') + msg)
    if not ok:
        FAILS.append(msg)


tmp = tempfile.mkdtemp()
os.chdir(tmp)
TOWNS = [{'lat': 23.0 + i * 0.01, 'lng': 121.0} for i in range(5)]
KEYS = [f"{t['lat']:.4f}_{t['lng']:.4f}" for t in TOWNS]

state = {'run': 'A', 'full_calls': 0, 'fail': False, 'probe_fail': False}


def fake_probe(model):
    if state['probe_fail']:
        return None
    # 有效時刻 → [氣溫, 雨量]；換報＝數值改變。序列起點跟著「今天」移動。
    base = state['today']
    v = {'A': 20.0, 'B': 21.0, 'C': 22.0, 'D': 23.0, 'E': 24.0}[state['run']]
    out = {}
    for h in range(16 * 24):
        t = base + timedelta(hours=h)
        out[t.strftime('%Y-%m-%dT%H:%M')] = [v, 0.0]
    return out


def fake_full(townships, model='best_match'):
    state['full_calls'] += 1
    if state['fail']:
        return {}, {}, {}
    tag = {'A': 1.0, 'B': 2.0, 'C': 3.0, 'D': 4.0, 'E': 5.0}[state['run']]
    res = {k: [tag + i for i in range(64)] for k in KEYS}
    mh = {k: [tag] * 64 for k in KEYS}
    hr = {k: [tag + i for i in range(96)] for k in KEYS}
    for k in KEYS:
        FR.WARN_SEG_CACHE.setdefault(model, {})[k] = [int(tag)] * 64
    return res, mh, hr


FR.om_probe = fake_probe
FR.fetch_openmeteo_model = fake_full


def run_at(dt, model='ecmwf_ifs'):
    state['today'] = dt.replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)
    return FR.fetch_openmeteo_model_cached(TOWNS, model, now_tpe=dt)


print('① 首次：全量抓')
t0 = datetime(2026, 12, 14, 5, 25, tzinfo=TPE)
r = run_at(t0)
check(state['full_calls'] == 1 and r[0][KEYS[0]][0] == 1.0, '沒快取 → 全量抓 1 次')

print('② 同一報：不重抓、結果相同、副作用補回')
FR.WARN_SEG_CACHE.clear()
r2 = run_at(t0 + timedelta(hours=1))
check(state['full_calls'] == 1, '同一報 → 沒有再打全量')
check(r2[0] == r[0] and r2[2] == r[2], '沿用的結果與上次全量完全相同')
check(FR.WARN_SEG_CACHE.get('ecmwf_ifs', {}).get(KEYS[0]) == [1] * 64, '逐段警特報（WARN_SEG_CACHE）由快取補回')

print('③ 新報：全量抓')
state['run'] = 'B'
r3 = run_at(t0 + timedelta(hours=2))
check(state['full_calls'] == 2 and r3[0][KEYS[0]][0] == 2.0, '探測值變了 → 全量抓新報')

print('④ 全量失敗：沿用上一報')
state['run'] = 'C'; state['fail'] = True
r4 = run_at(t0 + timedelta(hours=3))
check(r4[0] and r4[0][KEYS[0]][0] == 2.0, '429 抓不到 → 沿用上一報（B），不是整個模式消失')
check(FR._OM_CACHE_LOG[-1]['use'] == 'reuse_after_fail', '記錄標明「抓不到沿用上一報」')
state['fail'] = False

print('⑤ 凍結：同一報超過 OM_FROZEN_H')
state['run'] = 'D'
run_at(t0 + timedelta(hours=4))
calls = state['full_calls']
r5 = run_at(t0 + timedelta(hours=4 + FR.OM_FROZEN_H + 1))
check(r5 == ({}, {}, {}), f'同一報 {FR.OM_FROZEN_H + 1} 小時沒換 → 回空（視為上游凍結）')
check(state['full_calls'] == calls, '凍結判定不需要再打全量')

print('⑥ 跨日：同一報 → 平移一天')
FR._OM_CACHE = None
for f in ('om_cache.json',):
    if os.path.exists(f):
        os.remove(f)
state['run'] = 'E'
d1 = datetime(2026, 12, 14, 22, 25, tzinfo=TPE)
ra = run_at(d1, 'gfs_seamless')
rb = run_at(d1 + timedelta(hours=2), 'gfs_seamless')       # 隔天 00:25，同一報
check(state['full_calls'] == calls + 1, '跨日但仍是同一報 → 不重抓')
check(rb[0][KEYS[0]][:60] == ra[0][KEYS[0]][4:64] and rb[0][KEYS[0]][60:] == [None] * 4,
      '6h 段往前移 4 格、尾端補無資料（不補 0）')
check(rb[2][KEYS[0]][:72] == ra[2][KEYS[0]][24:96], '逐時往前移 24 格')
FR.om_cache_save()
check(os.path.exists('om_cache.json'), '快取寫入 om_cache.json')

print('⑦ 昨日回算：當天抓過沿用、部分失敗只補缺的')
FR._OM_CACHE = {}
calls_y = []


def fake_yday(townships, only=None):
    calls_y.append(set(only or []))
    got = {}
    for m in (only or []):
        if m in ('graphcast', 'bom'):      # 上游沒資料的模式
            continue
        got.setdefault(KEYS[0], {})[m] = 1.0
    return got


d = datetime(2026, 12, 14, 5, 25, tzinfo=TPE)
a = FR.models_yesterday_cached(TOWNS, d, fake_yday)
check(len(calls_y[0]) == len(FR.YDAY_TAGS), '第一輪抓全部模式')
FR.models_yesterday_cached(TOWNS, d + timedelta(hours=1), fake_yday)
check(calls_y[1] == {'graphcast', 'bom'}, '第二輪只補抓缺的兩個')
for i in range(FR.YDAY_MAX_TRIES + 2):
    FR.models_yesterday_cached(TOWNS, d + timedelta(hours=2 + i), fake_yday)
check(len(calls_y) == FR.YDAY_MAX_TRIES, f'同一模式一天最多試 {FR.YDAY_MAX_TRIES} 次，之後不再每輪重試')
FR.models_yesterday_cached(TOWNS, d + timedelta(days=1), fake_yday)
check(len(calls_y[-1]) == len(FR.YDAY_TAGS), '隔天重新抓全部')

print('⑧ 系集比值')
calls_e = []


def fake_ens(townships):
    calls_e.append(1)
    return {} if fake_ens.fail else {'臺北市': {'hi': [1.5], 'lo': [0.5]}}


fake_ens.fail = False
e1 = FR.ensemble_ratios_cached(TOWNS, d, fake_ens)
e2 = FR.ensemble_ratios_cached(TOWNS, d + timedelta(hours=2), fake_ens)
check(len(calls_e) == 1 and e2 == e1, f'{FR.ENSEMBLE_REFRESH_H} 小時內沿用')
fake_ens.fail = True
e3 = FR.ensemble_ratios_cached(TOWNS, d + timedelta(hours=7), fake_ens)
check(len(calls_e) == 2 and e3 == e1, '過時重抓失敗 → 沿用當天的')
check('ecmwf_ifs' not in FR.ENSEMBLE_MODELS and FR.ENSEMBLE_MODELS[0].endswith('_ensemble'),
      f'系集模式名 {FR.ENSEMBLE_MODELS}（不是決定性 HRES 的 ecmwf_ifs）')

print('⑨ 一天 24 輪、模式換 4 報')
FR._OM_CACHE = {}
state['full_calls'] = 0
seq = ['A'] * 6 + ['B'] * 6 + ['C'] * 6 + ['D'] * 6
for h, rn in enumerate(seq):
    state['run'] = rn
    run_at(datetime(2026, 12, 15, h, 25, tzinfo=TPE), 'jma_seamless')
check(state['full_calls'] == 4, f'全量抓取 {state["full_calls"]} 次（原本每輪都抓＝24 次）')

print('\n' + ('全部通過' if not FAILS else f'{len(FAILS)} 項失敗'))
sys.exit(1 if FAILS else 0)
