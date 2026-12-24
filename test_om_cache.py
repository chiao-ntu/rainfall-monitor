"""Open-Meteo 抓取與新鮮度快取（2026-12-14；2026-12-24 改為多模式併成一個請求）

背景：免費額度每分鐘 600、每小時 5,000、每日 1 萬，以 IP 計，而且「每個點不滿 1 次以 1 次計」。
逐模式抓 368 點＝每個模式 368 次，兩個模式就破每分鐘額度 → 429 → 模式隨機整批消失。

守住的事：
  ① 沒快取 → 全量抓並存起來；需要抓的模式併成「一個」請求
  ② 同一報（探測序列在相同有效時刻上相同）→ 不打全量、結果與上次完全相同、逐段警特報補回
  ③ 只有換報的模式才進全量請求
  ④ 全量抓失敗 → 沿用上一報（不再整個模式消失）
  ④b 探測失敗 → 沿用上一報，不得變成全量重抓（愈被擋抓愈多）
  ④c 上游沒有資料的模式 → 不浪費額度去抓、也不補 0
  ⑤ 同一報超過 OM_FROZEN_H → 視為上游凍結、回空（不拿舊報冒充新報）
  ⑥ 跨日：同一報、快取起點是昨天 → 平移一天（6h 段移 4 格、逐時移 24 格）
  ⑦ 昨日回算：當天已齊就不抓；部分失敗只補缺的；同一模式一天最多試 YDAY_MAX_TRIES 次
  ⑧ 系集：6 小時內沿用、失敗沿用當天的；模式名不是決定性的 'ecmwf_ifs'
  ⑨ 24 輪、模式一天換 4 報 → 全量抓取 ≤ 4 次
  ⑩ 預報長度之外是「無資料」，不是 0；一段 6 小時缺任一小時也算無資料
  ⑪ 一輪的計費在每分鐘額度之內；429 依上游給的秒數等；模式名失效時其他模式照常
  ⑫ 基準序列＝ECMWF 為主、GFS 補尾；模式清單裡沒有 best_match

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
TAG = {'A': 1.0, 'B': 2.0, 'C': 3.0, 'D': 4.0, 'E': 5.0}

state = {'run': 'A', 'calls': [], 'fail': False, 'probe_fail': False, 'nodata': set(), 'runs': {}}


def run_of(m):
    return state['runs'].get(m, state['run'])


def fake_probe(models):
    if state['probe_fail']:
        return None
    # 有效時刻 → [氣溫, 雨量]；換報＝數值改變。序列起點跟著「今天」移動。
    out = {}
    for m in models:
        out[m] = {} if m in state['nodata'] else {
            (state['today'] + timedelta(hours=h)).strftime('%Y-%m-%dT%H:%M'): [19 + TAG[run_of(m)], 0.0]
            for h in range(16 * 24)}
    return out


def fake_full(townships, models):
    state['calls'].append(list(models))
    if state['fail']:
        return {}
    out = {}
    for m in models:
        tag = TAG[run_of(m)]
        out[m] = ({k: [tag + i for i in range(64)] for k in KEYS}, {k: [tag] * 64 for k in KEYS},
                  {k: [tag + i for i in range(96)] for k in KEYS})
        for k in KEYS:
            FR.WARN_SEG_CACHE.setdefault(m, {})[k] = [int(tag)] * 64
    return out


real_models, real_probe = FR.fetch_openmeteo_models, FR.om_probe
FR.om_probe, FR.fetch_openmeteo_models = fake_probe, fake_full
EC, GF = 'ecmwf_ifs', 'gfs_seamless'


def run_at(dt, models=(EC,)):
    state['today'] = dt.replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)
    return FR.fetch_openmeteo_models_cached(TOWNS, list(models), now_tpe=dt)


print('① 首次：全量抓、多模式一個請求')
t0 = datetime(2026, 12, 14, 5, 25, tzinfo=TPE)
r = run_at(t0, (EC, GF))
check(state['calls'] == [[EC, GF]], '兩個模式都沒快取 → 併成 1 個請求')
check(r[EC][0][KEYS[0]][0] == 1.0, '數值正確')

print('② 同一報：不重抓、結果相同、副作用補回')
FR.WARN_SEG_CACHE.clear()
r2 = run_at(t0 + timedelta(hours=1), (EC, GF))
check(len(state['calls']) == 1, '同一報 → 沒有再打全量')
check(r2 == r, '沿用的結果與上次全量完全相同')
check(FR.WARN_SEG_CACHE.get(EC, {}).get(KEYS[0]) == [1] * 64, '逐段警特報（WARN_SEG_CACHE）由快取補回')

print('③ 新報：只抓換報的模式')
state['runs'] = {EC: 'B'}
r3 = run_at(t0 + timedelta(hours=2), (EC, GF))
check(state['calls'][-1] == [EC] and len(state['calls']) == 2, '只有 ECMWF 換報 → 只抓 ECMWF')
check(r3[EC][0][KEYS[0]][0] == 2.0 and r3[GF][0][KEYS[0]][0] == 1.0, 'ECMWF 用新報、GFS 沿用')

print('④ 全量失敗：沿用上一報')
state['runs'] = {}; state['run'] = 'C'; state['fail'] = True
r4 = run_at(t0 + timedelta(hours=3))
check(r4.get(EC) and r4[EC][0][KEYS[0]][0] == 2.0, '429 抓不到 → 沿用上一報（B），不是整個模式消失')
check(FR._OM_CACHE_LOG[-1]['use'] == 'reuse_after_fail', '記錄標明「抓不到沿用上一報」')
state['fail'] = False

print('④b 探測失敗：沿用上一報，不得全量重抓')
n = len(state['calls']); state['probe_fail'] = True
r4b = run_at(t0 + timedelta(hours=3, minutes=30))
check(len(state['calls']) == n and r4b[EC][0][KEYS[0]][0] == 2.0, '探測沒回來 → 用快取、不打 368 點')
check(FR._OM_CACHE_LOG[-1]['use'] == 'probe_failed', '記錄標明「探測失敗沿用上一報」')
r4b2 = run_at(t0 + timedelta(hours=4 + FR.OM_STALE_REUSE_H))
check(len(state['calls']) == n + 1, f'上一報超過 {FR.OM_STALE_REUSE_H} 小時 → 才全量抓')
state['probe_fail'] = False

print('④c 上游沒有資料的模式')
n = len(state['calls']); state['nodata'] = {'bom_access_global'}
r4c = run_at(t0 + timedelta(hours=5), ('bom_access_global',))
check(len(state['calls']) == n and 'bom_access_global' not in r4c, '探測就知道沒有 → 不抓、不回傳（不補 0）')
check(FR._OM_CACHE_LOG[-1]['use'] == 'nodata', '記錄標明「上游無資料」')

print('⑤ 凍結：同一報超過 OM_FROZEN_H')
FR._OM_CACHE = {'v': FR.OM_FORMAT_V}
state['run'] = 'D'
run_at(t0 + timedelta(hours=4))
n = len(state['calls'])
r5 = run_at(t0 + timedelta(hours=4 + FR.OM_FROZEN_H + 1))
check(EC not in r5, f'同一報 {FR.OM_FROZEN_H + 1} 小時沒換 → 不使用（視為上游凍結）')
check(len(state['calls']) == n, '凍結判定不需要再打全量')

print('⑥ 跨日：同一報 → 平移一天')
FR._OM_CACHE = None
if os.path.exists('om_cache.json'):
    os.remove('om_cache.json')
state['run'] = 'E'
d1 = datetime(2026, 12, 14, 22, 25, tzinfo=TPE)
ra = run_at(d1, (GF,))[GF]
rb = run_at(d1 + timedelta(hours=2), (GF,))[GF]            # 隔天 00:25，同一報
check(len(state['calls']) == n + 1, '跨日但仍是同一報 → 不重抓')
check(rb[0][KEYS[0]][:60] == ra[0][KEYS[0]][4:64] and rb[0][KEYS[0]][60:] == [None] * 4,
      '6h 段往前移 4 格、尾端補無資料（不補 0）')
check(rb[2][KEYS[0]][:72] == ra[2][KEYS[0]][24:96], '逐時往前移 24 格')
check(all(isinstance(x, int) for x in FR.WARN_SEG_CACHE[GF][KEYS[0]]), '平移後的警特報等級沒有空值')
FR.om_cache_save()
check(os.path.exists('om_cache.json'), '快取寫入 om_cache.json')
import json
c = json.load(open('om_cache.json', encoding='utf-8')); c['v'] = 1
json.dump(c, open('om_cache.json', 'w', encoding='utf-8')); FR._OM_CACHE = None
check(not FR._om_cache().get('models'), '舊格式快取（預報長度外是假 0）整份不用')

print('⑦ 昨日回算：當天抓過沿用、部分失敗只補缺的')
FR._OM_CACHE = {'v': FR.OM_FORMAT_V}
calls_y = []


def fake_yday(townships, only=None):
    calls_y.append(set(only or []))
    got = {}
    for m in (only or []):
        if m in ('kma', 'bom'):      # 上游沒資料的模式
            continue
        got.setdefault(KEYS[0], {})[m] = 1.0
    return got


d = datetime(2026, 12, 14, 5, 25, tzinfo=TPE)
a = FR.models_yesterday_cached(TOWNS, d, fake_yday)
check(len(calls_y[0]) == len(FR.YDAY_TAGS), '第一輪抓全部模式')
FR.models_yesterday_cached(TOWNS, d + timedelta(hours=1), fake_yday)
check(calls_y[1] == {'kma', 'bom'}, '第二輪只補抓缺的兩個')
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
FR._OM_CACHE = {'v': FR.OM_FORMAT_V}
state['calls'] = []
seq = ['A'] * 6 + ['B'] * 6 + ['C'] * 6 + ['D'] * 6
for h, rn in enumerate(seq):
    state['run'] = rn
    run_at(datetime(2026, 12, 15, h, 25, tzinfo=TPE), ('jma_seamless',))
check(len(state['calls']) == 4, f"全量抓取 {len(state['calls'])} 次（原本每輪都抓＝24 次）")

print('⑩⑪ 真正的請求層（模擬上游回應）')
FR.om_probe, FR.fetch_openmeteo_models = real_probe, real_models


class Resp:
    def __init__(s, code, body, headers=None):
        s.status_code, s._b, s.headers, s.text = code, body, headers or {}, str(body)
    def json(s): return s._b
    def raise_for_status(s):
        if s.status_code >= 400: raise RuntimeError(s.status_code)


HOURS = {EC: 15 * 24 - 4, GF: 16 * 24, 'ukmo_seamless': 6 * 24 + 20, 'kma_seamless': 0}   # 各模式預報長度
sent, slept = [], []
mode = {'429': 0, 'bad': None}


def fake_get(url, params=None, timeout=None, **k):
    ms = params['models'].split(',')
    npt = len(str(params['latitude']).split(','))
    sent.append((npt, ms))
    if mode['429']:
        mode['429'] -= 1
        return Resp(429, {'error': True, 'reason': 'Minutely API request limit exceeded. Please try again in one minute.'},
                    {'Retry-After': '17'})
    if mode['bad'] in ms:
        return Resp(400, {'error': True, 'reason': f"Cannot initialize MultiDomains from invalid String value {mode['bad']}"})
    nh = 16 * 24
    loc = {'hourly': {'time': [f'h{i}' for i in range(nh)]}}
    for v in params['hourly'].split(','):
        for m in ms:
            key = f'{v}_{m}' if len(ms) > 1 else v
            n = HOURS.get(m, nh)
            loc['hourly'][key] = [0.5 if i < n else None for i in range(nh)]
    return Resp(200, [loc] * npt if npt > 1 else loc)


FR.cwa_get = fake_get
FR.time = type('T', (), {'sleep': staticmethod(slept.append), 'time': staticmethod(__import__('time').time)})
ALL = [EC, GF, 'ukmo_seamless', 'kma_seamless']
g = FR.fetch_openmeteo_models(TOWNS, ALL)
check(len(sent) == 1, '4 個模式 1 個請求')
u, e = g['ukmo_seamless'][0][KEYS[0]], g[EC][0][KEYS[0]]
check(u[26] == 3.0 and u[27] is None and u[28:] == [None] * 36,
      'UKMO 過了預報長度＝無資料（原本是 0）；只剩 2 小時的那一段也不算')
check(e[58] == 3.0 and e[59] is None, 'ECMWF 最後不完整的一段＝無資料')
check('kma_seamless' not in g, '完全沒有值的模式不列入')
one = FR.fetch_openmeteo_models(TOWNS, [GF])
check(one[GF][0][KEYS[0]] == g[GF][0][KEYS[0]], '單一模式的回應鍵名不同，結果相同')

mode['bad'] = 'ukmo_seamless'; sent.clear()
g2 = FR.fetch_openmeteo_models(TOWNS, [EC, GF, 'ukmo_seamless'])
check(set(g2) == {EC, GF}, '模式名失效 → 其他模式照常抓到')
p2 = FR.om_probe([EC, 'ukmo_seamless'])
check(p2 and p2[EC] and p2['ukmo_seamless'] == {}, '探測時模式名失效 → 只有那個模式當作無資料')
mode['bad'] = None

mode['429'] = 1; slept.clear(); FR._OM_SPENT.clear()
g3 = FR.fetch_openmeteo_models(TOWNS, [EC])
check(EC in g3 and slept and 17 <= slept[0] <= 20, f'429 → 依 Retry-After 等 {slept[:1]} 秒後重試成功')

yd = FR.fetch_models_yesterday(TOWNS)
HOURS['gem_seamless'] = 30                                 # 昨天只有部分小時
yd = FR.fetch_models_yesterday(TOWNS)
v = yd[KEYS[0]]
check(v.get('ecmwf') == 12.0 and 'kma' not in v and 'gem' not in v, '昨日回算：缺任何一小時就不列入，不記成 0')

n_static, n_rest = 209, 159
cost = sum(FR.om_cost(k, len(FR.OM_MODELS)) for k in (n_static, n_rest)) + FR.om_cost(1, len(FR.OM_MODELS), 2)
old = 10 * (n_static + n_rest)
check(cost < 600, f'全部 {len(FR.OM_MODELS)} 個模式 × 368 點一輪只算 {cost:.0f} 次（逐模式抓是 {old} 次），在每分鐘 600 以內')

print('⑫ 基準序列與模式清單')
b = FR.om_base_series({'k': [1.0, None, 3.0]}, {'k': [9.0, 2.0, 9.0, 4.0]})
check(b == {'k': [1.0, 2.0, 3.0, 4.0]}, 'ECMWF 為主、GFS 補缺')
check('best_match' not in FR.OM_MODELS and 'best' not in FR.OM_TAG, '模式清單沒有 best_match（在臺灣＝ECMWF，會重複計算）')
check('gfs_graphcast025' not in FR.OM_MODELS and 'ncep_aigfs025' in FR.OM_MODELS, 'GraphCast 已停更 → 用後繼 AIGFS')

print('\n' + ('全部通過' if not FAILS else f'{len(FAILS)} 項失敗'))
sys.exit(1 if FAILS else 0)
