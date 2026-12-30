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
for f in ('update_rainfall', 'update_qpesums', 'probe_latency', 'fetch_opendata', 'audit_etr2'):
    s = open(os.path.join(H, '.github', 'workflows', f + '.yml'), encoding='utf-8').read(); ok('bash git_push.sh' in s and 'ref: ${{ github.ref_name }}' in s and 'pull --rebase' not in s, f'{f}：開跑拿最新版，用同一支存回')
shutil.rmtree(T); print('全部通過' if not bad else f'{bad} 項失敗'); sys.exit(1 if bad else 0)
