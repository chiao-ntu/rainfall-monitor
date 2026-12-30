#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""資料來源檢查：程式連到的每一個外部網址、儲存庫裡的每一個資料檔，都要在 sources.json 登錄來源機關。
沒有登錄就失敗，所以之後新增資料時不會漏寫來源，也不會有不知道哪裡來的數值混進畫面。
由 security_check.py 呼叫（每次上傳自動跑），也可以單獨執行：python3 audit_sources.py [目錄]
檢查項目
  1 對外網址：*.py、*.js、*.html（測試與備份檔除外）出現的主機，都要列在某個來源、或列為「只放連結」「網站運作」。
  2 資料檔：根目錄的 json／geojson／png，以及 archive、bld、flood 這類資料目錄，都要對得到來源。
  3 登錄內容完整：名稱、機關、類別、連結都有寫；類別只能用既有的幾種。
  4 頁面不能內建數值：index.html 的 TOWNSHIPS 只能有鄉鎮名稱與位置（以前放過 2025 年的示範資料，讀不到即時資料時會被當成現況）。
"""
import glob
import json
import os
import re
import sys

SKIP = re.compile(r'^(test_|.*-backup|_|audit_sources)')
FAKE = re.compile(r'(^|\.)(example|test|localhost)(\.|$)|^[a-z]$|^x\.')
DIRS = ('archive', 'ar6', 'bld', 'flood', 'villages', 'cwa_qpf_src', 'opendata', 'net')
CODE_JSON = {'package.json', 'package-lock.json'}


def hosts(root):
    out = {}
    for p in sorted(sum((glob.glob(os.path.join(root, g)) for g in ('*.py', '*.js', '*.html', 'line/*.js', 'chat/*.js', 'ask/*.json')), [])):
        n = os.path.basename(p)
        if SKIP.match(n):
            continue
        with open(p, encoding='utf-8', errors='replace') as f:
            for h in re.findall(r'https?://([A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9])', f.read()):
                h = h.lower()
                if '.' in h and not FAKE.search(h):
                    out.setdefault(h, set()).add(n)
    return out


def check(root='.'):
    bad = []
    with open(os.path.join(root, 'sources.json'), encoding='utf-8') as f:
        D = json.load(f)
    H, F = set(sum(D['links'].values(), [])), set(D['internal'])
    for s in D['src']:
        miss = [k for k in ('g', 'n', 'org', 'k', 'u', 'url') if not s.get(k)]
        if miss or s.get('k') not in D['kinds']:
            bad.append(f"來源登錄不完整：{s.get('n')}（{'、'.join(miss) or '類別不明'}）")
        H |= set(s.get('h') or [])
        F |= set(s.get('f') or [])
        m = re.match(r'https?://([^/]+)', s.get('url') or '')
        if m:
            H.add(m[1])
    for h, w in sorted(hosts(root).items()):
        if h not in H and not any(h.endswith('.' + x) for x in H):
            bad.append(f"沒有登錄來源的外部網址：{h}（{'、'.join(sorted(w)[:3])}）")
    for p in sorted(sum((glob.glob(os.path.join(root, g)) for g in ('*.json', '*.geojson', '*.png')), [])):
        n = os.path.basename(p)
        if n not in F and n not in CODE_JSON:
            bad.append(f'沒有登錄來源的資料檔：{n}')
    for d in DIRS:
        if os.path.isdir(os.path.join(root, d)) and not any(x == d + '/' or x.startswith(d + '/') for x in F):
            bad.append(f'沒有登錄來源的資料目錄：{d}/')
    p = os.path.join(root, 'index.html')
    if os.path.exists(p):
        with open(p, encoding='utf-8') as f:
            m = re.search(r'^const TOWNSHIPS = (\[.*\]);', f.read(), re.M)
        keys = set().union(*(set(t) for t in json.loads(m[1]))) if m else set()
        extra = keys - {'county', 'township', 'lat', 'lng'}
        if extra:
            bad.append(f"頁面內建了數值（{'、'.join(sorted(extra)[:4])}）：讀不到即時資料時會被當成現況")
    return bad, D


if __name__ == '__main__':
    bad, D = check(sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__)))
    for b in bad:
        print('✘', b)
    n = len(D['src'])
    print(f"資料來源 {n} 項：" + '、'.join(f"{v} {sum(s['k'] == k for s in D['src'])}" for k, v in D['kinds'].items()))
    print('✘ 有資料沒有登錄來源' if bad else '✔ 每個外部網址與資料檔都對得到來源')
    sys.exit(1 if bad else 0)
