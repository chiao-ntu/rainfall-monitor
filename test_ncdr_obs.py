#!/usr/bin/env python3
# NCDR 測站日雨量匯入（ncdr_obs.py）與排程掛載：鄉鎮最大值、離島站排除、台→臺、時數不足不用、與自有實測比對
import gzip, json, os, shutil, sys, tempfile
import numpy as np
import ncdr_obs as N, formosa_lead as FL, probe_api_latency as P
bad = 0
def check(c, m):
    global bad
    print(('  OK  ' if c else '  !!  ') + m); bad += not c
d = tempfile.mkdtemp()
try:
    T = {r['county'] + r['township']: r for r in json.load(open('all_townships.json', encoding='utf-8'))}
    st = {}
    for i, k in enumerate(sorted(T)):
        r = T[k]; st[f'A{i}'] = [r['lng'], r['lat'], k, r['county'].replace('臺', '台'), r['township']]
        st[f'B{i}'] = [r['lng'] + .02, r['lat'], k, r['county'].replace('臺', '台'), r['township']]
    for q in ('01U120', 'O1D570'): st[q] = [T[k0_ := sorted(T)[0]]['lng'], T[k0_]['lat'], '水利署站', T[k0_]['county'], T[k0_]['township']]
    st['DS'] = [116.73, 20.7, '東沙島', '高雄市', '旗津區']; st['X'] = [121.0, 24.0, '無鄉鎮', '', '']
    json.dump(st, open(os.path.join(d, 'stations.json'), 'w', encoding='utf-8'))
    rng, own = np.random.default_rng(0), {}
    for day in ('2026-12-20', '2026-12-21'):
        os.makedirs(os.path.join(d, day[:4]), exist_ok=True); L, own[day] = ['DS,400,24', 'X,300,24'], {}
        for i, k in enumerate(sorted(T)):
            v = round(float(rng.gamma(.6, 30)), 1); own[day][k] = v; L += [f'A{i},{v},24', f'B{i},{round(v * .7, 1)},24']
        L += ['A0,999,3', '01U120,249,24', 'O1D570,79,24']
        with gzip.open(os.path.join(d, day[:4], day.replace('-', '') + '.csv.gz'), 'wt', encoding='utf-8') as f: f.write('\n'.join(L) + '\n')
    a = N.day_max('2026-12-20', d); k0 = sorted(T)[0]
    check(N.days(d) == ['2026-12-20', '2026-12-21'] and len(a) == len(T) and all(k in T for k in a), f'{len(a)} 個鄉鎮、名稱與 FORMOSA 一致（台→臺）')
    check(a['高雄市旗津區'] == own['2026-12-20']['高雄市旗津區'], '東沙的雨量沒有算進旗津區')
    check(a[k0] == own['2026-12-20'][k0], '取鄉鎮最大值；有效時數不足 20 小時、水利署的測站不用')
    n, m, mae, r, hit = N.check(d, own)
    check(n == 2 and m == 2 * len(T) and mae == 0 and r > .999 and hit == 1, f'與自有實測比對（{n} 天、{m} 個鄉鎮日）')
    check(N.day_max('2020-01-01', d) == {}, '沒有那一天：回空，不中斷')
    t2 = os.path.join(d, 'v'); ks = sorted(T)[:5]
    FL.save_train(t2, ks, {0: [np.ones(5)]}, {0: [('2026-12-20', np.arange(5.))]}); old, FL.VERIFY_DIR = FL.VERIFY_DIR, t2
    check(N.own_obs() == {'2026-12-20': dict(zip(ks, map(float, range(5))))}, '讀得到 FORMOSA 自己記錄的逐日實測'); FL.VERIFY_DIR = old
    os.environ.pop('GITHUB_ACTIONS', None); ran = []
    P.SLOW, keep = tuple((n, (lambda n=n: ran.append(n) or n), f, d) for n, _, f, d in P.SLOW), P.SLOW
    P.slow_jobs(); check(ran == [], '不在 GitHub 排程內：不執行')
    P._sub, sub = (lambda *a, **k: ''), P._sub; os.environ['GITHUB_ACTIONS'] = 'true'; P.HERE, here = tempfile.mkdtemp(), P.HERE
    [open(os.path.join(P.HERE, x[2]), 'w').close() for x in keep]; os.makedirs(os.path.join(P.HERE, 'archive', 'obs'))
    P.SLOW = tuple((n, (lambda n=n: 1 / 0) if n == '再預報' else f0, f, d) for n, f0, f, d in P.SLOW)
    P.slow_jobs(); check(sorted(ran) == sorted(x[0] for x in keep if x[0] != '再預報'), '幾件事同時進行，其中一件失敗不影響其他件')
    P.HERE, P._sub, P.SLOW = here, sub, keep
    os.environ['CWA_API_KEY'] = 'secret'; os.environ['GITHUB_TOKEN'] = 'secret'
    check('secret' not in P._sub([sys.executable, '-c', 'import os;print(dict(os.environ))'], 20), '連外部網站的程式拿不到授權碼與權杖'); os.environ.pop('GITHUB_ACTIONS')
    y = open('.github/workflows/probe_latency.yml', encoding='utf-8').read()
    check('python probe_api_latency.py\n' in y and ('bash git_push.sh' in y or 'git commit -m' in y) and 'git commit -a' not in y, '量測時順便執行，暫存的檔案一起存回')
finally:
    shutil.rmtree(d)
print('全部通過' if not bad else f'FAIL {bad}'); sys.exit(bool(bad))
