#!/usr/bin/env python3
"""存回儲存庫（git_push.sh）：重現 2026-12-30 主排程第 2498 次失敗的情況，確認現在存得回去，而且不會蓋掉別人剛上傳的檔案"""
import os, shutil, subprocess, sys, tempfile

H = os.path.dirname(os.path.abspath(__file__)); bad = 0
def ok(c, m):
    global bad
    bad += not c
    print(('✓ ' if c else '✗ ') + m)


ENV = {**os.environ, 'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@t', 'GIT_COMMITTER_NAME': 't', 'GIT_COMMITTER_EMAIL': 't@t', 'GITHUB_REF_NAME': 'main', 'GIT_PUSH_WAIT': '0', 'GIT_CONFIG_NOSYSTEM': '1'}
def sh(cmd, d, env=None):
    return subprocess.run(['bash', '-c', cmd], cwd=d, env={**ENV, **(env or {})}, capture_output=True, text=True)
def put(d, f, s):
    p = os.path.join(d, f); os.makedirs(os.path.dirname(p) or d, exist_ok=True); open(p, 'w', encoding='utf-8').write(s)
def show(f): return sh(f'git show main:"{f}"', R).stdout


T = tempfile.mkdtemp(); R, A, B, U = (os.path.join(T, x) for x in ('r.git', 'a', 'b', 'u'))
sh(f'git init -q --bare -b main {R}; git init -q -b main {A}', T)
for f, s in (('data.json', '{"v":0}'), ('index.html', '舊網頁'), ('archive/old.json', '1'), ('archive/保留.json', '1'), ('rain.json', '0')): put(A, f, s)
shutil.copy(os.path.join(H, 'git_push.sh'), A)
sh(f'git add -A; git commit -qm 0; git remote add origin file://{R}; git push -q origin main', A)
for d in (B, U): sh(f'git clone -q --depth 1 file://{R} {d}', T)                       # 和 GitHub 一樣只抓最後一版；這時 B 開始跑
# 前一輪主排程、10 分鐘排程、使用者上傳都先存了
put(A, 'data.json', '{"v":1}'); put(A, 'archive/run1.json', '1'); sh('git add -A; git commit -qm 1; git push -q origin main', A)
put(U, 'index.html', '新網頁'); put(U, 'new.js', 'x'); sh('git add -A; git commit -qm upload; git pull -q --rebase; git push -q origin main', U)
# B 這一輪產出
def work(d, v):
    put(d, 'data.json', '{"v":%d}' % v); put(d, 'archive/第二輪.json', '2'); os.path.exists(os.path.join(d, 'archive/old.json')) and os.remove(os.path.join(d, 'archive/old.json')); sh('git add data.json; git add -A archive', d)
O = os.path.join(T, 'o'); shutil.copytree(B, O); work(O, 2)
q = sh('git commit -qm x; for i in 1 2; do git push -q && exit 0; git pull -q --rebase --autostash || true; done; exit 1', O); ok(q.returncode == 1, '舊作法：重現當時的合併衝突，存不回去')
work(B, 2); q = sh('bash git_push.sh "自動更新"', B); ok(q.returncode == 0, '新作法：存得回去　' + q.stdout.strip().split('\n')[-1])
ok(show('data.json') == '{"v":2}' and show('archive/第二輪.json') == '2', '這一輪的資料是最新的')
ok(show('index.html') == '新網頁' and show('new.js') == 'x' and show('archive/run1.json') == '1', '使用者剛上傳的檔、前一輪存的檔都還在')
ok(sh('git cat-file -e main:archive/old.json', R).returncode != 0 and show('archive/保留.json') == '1', '這一輪刪掉的舊快照有刪，其他不動')
ok(sh('git log --format=%s main', R).stdout.split() == ['自動更新', 'upload', '1', '0'], '歷史是一直線，沒有多餘的合併')
# 存回的當下又被搶先一次
C = os.path.join(T, 'c'); sh(f'git clone -q --depth 1 file://{R} {C}', T); put(C, 'data.json', '{"v":3}'); sh('git add data.json', C)
hook = os.path.join(R, 'hooks', 'pre-receive'); open(hook, 'w').write(f'#!/bin/bash\nif [ ! -f {T}/n2 ]; then if [ -f {T}/n1 ]; then touch {T}/n2; else touch {T}/n1; fi; exit 1; fi\n'); os.chmod(hook, 0o755)
q = sh('bash git_push.sh "搶先"', C); ok(q.returncode == 0 and '第 3 次' in q.stdout and show('data.json') == '{"v":3}', '連續兩次被搶先，第三次存回')
q = sh('bash git_push.sh "沒變"', C); ok(q.returncode == 0 and '無變更' in q.stdout, '沒有變更就不存')
open(hook, 'w').write('#!/bin/bash\nexit 1\n'); put(C, 'rain.json', '9'); sh('git add rain.json', C); q = sh('bash git_push.sh "一直失敗"', C); ok(q.returncode == 1 and '連續 6 次' in q.stdout, '真的存不回去時回報失敗，不會假裝成功')
# 排隊後開跑：程式自己換成最新版（git_latest.py，不必改 .github）
L = os.path.join(T, 'late'); sh(f'git clone -q --depth 1 file://{R} {L}', T); open(hook, 'w').write('#!/bin/bash\nexit 0\n')
sh('git reset -q --hard origin/main', C); put(C, 'data.json', '{"v":9}'); sh('git add -A; git commit -qm newer; git push -q origin main', C)
shutil.copy(os.path.join(H, 'git_latest.py'), L); put(L, 'job.py', "import json, git_latest\ngit_latest.latest()\nprint('RUN', json.load(open('data.json'))['v'])\n")
q = sh(f'{sys.executable} job.py', L, {'GITHUB_ACTIONS': 'true'}); ok(q.stdout.count('RUN') == 1 and 'RUN 9' in q.stdout, '排隊時別人存了新版：開跑先換成最新版，而且只重新開始一次')
q = sh(f'{sys.executable} job.py', L); ok('RUN 9' in q.stdout and '改用最新版' not in q.stdout, '自己電腦上執行不會動到檔案')
put(L, 'data.json', '{"v":10}'); q = sh('git add data.json; git commit -qm 10; git pull -q --rebase --autostash; git push -q origin HEAD:main', L); ok(q.returncode == 0 and show('data.json') == '{"v":10}', '換成最新版之後，原本的存回步驟就不會衝突')
# 一輪跑很久、期間別人存了新版，最後又印一次統計：抓到的資料不能被清掉（2026-12-31 到 2027-01-02 每小時的排程都顯示成功，卻一筆也沒有存回）
P = os.path.join(T, 'long'); sh(f'git clone -q --depth 1 file://{R} {P}', T); shutil.copy(os.path.join(H, 'git_latest.py'), P); put(P, 'job.py', "import git_latest\ngit_latest.latest()\n"); put(P, 'data.json', '{"v":11}'); put(P, 'slow.json', '1'); sh('git add slow.json', P)
sh('git fetch -q; git reset -q --hard origin/main', C); put(C, 'radar.json', '7'); sh('git add -A; git commit -qm radar; git push -q origin HEAD:main', C)
q = sh(f'{sys.executable} job.py', P, {'GITHUB_ACTIONS': 'true'}); ok('還沒存回' in q.stdout and open(os.path.join(P, 'data.json')).read() == '{"v":11}' and os.path.exists(os.path.join(P, 'slow.json')), '手上有還沒存回的結果時，不會換版本把它清掉')
q = sh('git add data.json; git commit -qm 11; git pull -q --rebase --autostash origin main; git push -q origin HEAD:main', P); ok(q.returncode == 0 and show('data.json') == '{"v":11}' and show('slow.json') == '1' and show('radar.json') == '7', '最後存回去時，兩邊的資料都在')
s = open(os.path.join(H, 'probe_api_latency.py'), encoding='utf-8').read(); ok("if not {'--report', '--self-test'} & set(sys.argv)" in s, '印統計時不換版本')
# 抓取程式逾時：連同它開的瀏覽器一起結束，不會卡住整輪；已經印出來的訊息留著
import time; sys.path.insert(0, H); import probe_api_latency as PL
t = time.time(); o = PL._sub([sys.executable, '-c', 'import subprocess,time\nprint("x1",flush=True)\nsubprocess.Popen(["sleep","40"])\ntime.sleep(40)'], 2); ok(time.time() - t < 8 and 'x1' in o and '超過 2 秒' in o, '逾時的程式連同子程序一起停')
for f in ('fetch_rainfall.py', 'fetch_qpesums_hourly.py', 'probe_api_latency.py', 'fetch_opendata.py', 'audit_etr2_stations.py'):
    s = open(os.path.join(H, f), encoding='utf-8').read(); ok('git_latest.latest()' in s[s.index("__name__"):] , f'{f} 開跑時先換成最新版')
shutil.rmtree(T); print('全部通過' if not bad else f'{bad} 項失敗'); sys.exit(1 if bad else 0)
