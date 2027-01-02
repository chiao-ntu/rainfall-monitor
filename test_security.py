#!/usr/bin/env python3
# 資安檢查 security_check.py：放入各種問題都要抓得到；目前的檔案要全部通過；結果不可以印出金鑰
import os, shutil, sys, tempfile
import security_check as S
bad = 0
def ok(c, m):
    global bad
    print(('  OK  ' if c else '  !!  ') + m); bad += not c
def run(fs):
    d = tempfile.mkdtemp()
    for f, s in fs.items():
        os.makedirs(os.path.dirname(os.path.join(d, f)) or d, exist_ok=True); open(os.path.join(d, f), 'w', encoding='utf-8').write(s)
    b = [x for x in S.check(d)]; shutil.rmtree(d); return b
W = '.github/workflows/a.yml'; good = 'name: a\npermissions:\n  contents: read\njobs:\n  x:\n    steps:\n      - uses: actions/checkout@v4\n      - run: pip install -c requirements.txt requests\n'
K = 'CWA-' + 'ABCDEF12-3456-7890-ABCD-EF1234567890'
b = run({'x.py': 'a = 1\nKEY = "' + K + '"\n'}); ok(len(b) == 1 and '第 2 行' in b[0] and K not in b[0], '氣象署授權碼：抓得到、指出行號、不印出內容')
ok(len(run({W: good + '    env: {T: ' + 'ghp_' + 'a' * 36 + '}\n'})) == 1, 'GitHub 權杖')
ok(len(run({'b.js': 'const access_token = "' + 'Ab1' * 10 + '";'})) == 1 and not run({'b.js': 'const access_token = process.env.T;'}), '寫死的權杖抓得到，讀環境變數不誤報')
ok(not run({W: good}), '正常的排程檔通過')
ok(any('權限' in x for x in run({W: good.replace('permissions:\n  contents: read\n', '')})), '沒寫權限')
ok(any('非官方' in x for x in run({W: good.replace('actions/checkout@v4', 'someone/thing@main')})), '非官方的 action')
ok(any('固定版本' in x for x in run({W: good.replace('-c requirements.txt ', '')})) and any('固定版本' in x for x in run({W: good + '      - run: npm install puppeteer\n'})), '套件沒有固定版本')
ok(any('pull_request_target' in x for x in run({W: good + 'on:\n  pull_request_target:\n'})), 'pull_request_target')
ok(any('外部程式' in x for x in run({'p.html': '<script src="https://cdn.example.com/a.js"></script>'})), '載入外部程式')
ok(any('內容安全政策' in x for x in run({'index.html': '<html></html>'})), '主要頁面缺少內容安全政策')
import json, tempfile; from datetime import datetime
def log(**k):
    d = tempfile.mkdtemp(); os.mkdir(os.path.join(d, 'archive')); json.dump(k, open(os.path.join(d, 'archive', 'slow_log.json'), 'w')); return d
T = datetime(2027, 1, 3, 9); ok(len(S.stale(log(at='2027-01-02 08:00', v=2), T)) == 1 and not S.stale(log(at='2027-01-02 20:00', v=2), T) and not S.stale(log(at='2026-12-31 21:23'), T) and not S.stale(tempfile.mkdtemp(), T), '每小時的排程超過一天沒有存回時會提醒；修正以前的紀錄不算')
now = S.check('.'); ok(not now, '目前的檔案全部通過 ' + '；'.join(now))
print('全部通過' if not bad else f'FAIL {bad}'); sys.exit(bool(bad))
