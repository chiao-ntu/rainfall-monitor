#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""資安檢查：上傳檔案時自動執行（.github/workflows/security.yml），有問題回傳 1。

  ① 明文金鑰：氣象署授權碼、GitHub 權杖、LINE／雲端金鑰、私鑰不可以寫在檔案裡
     （2026-08-21 曾把授權碼直接貼進 probe_qpf.yml，雖然 3 分鐘後就改掉，舊版本仍查得到）
  ② 排程權限：每支都要寫明權限；不用 pull_request_target；只用 GitHub 官方的 actions
  ③ 套件：固定版本
  ④ 網頁：只載入本站的程式；主要頁面有內容安全政策（CSP）
用法：python3 security_check.py [目錄]
"""
import json
import os
import re
import subprocess
import sys

KEYS = {
    '氣象署授權碼': r'CW[AB]-[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-',
    'GitHub 權杖': r'gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}',
    'Render 金鑰': r'rnd_[A-Za-z0-9]{20,}',
    '雲端金鑰': r'AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9_-]{32,}',
    '私鑰': r'-----BEGIN [A-Z ]*PRIVATE KEY',
    '密碼或權杖': r'''(?i)(?:client_secret|channel_secret|access_token|api_key|passw(?:or)?d)["']?\s*[:=]\s*["'][A-Za-z0-9+/=_-]{20,}["']''',
}
BINARY = ('.png', '.jpg', '.jpeg', '.gif', '.gz', '.npz', '.zip', '.ico', '.woff', '.woff2', '.pdf')
CSP_PAGES = ('index.html', 'verify.html', 'taiwan_blank_map.html')
CDN_OK = ('index-backup.html',)               # 不再使用的備份頁


def files(root):
    try:
        out = subprocess.run(['git', '-C', root, '-c', 'core.quotepath=off', 'ls-files', '-co', '--exclude-standard'], capture_output=True, text=True, check=True).stdout
        return [f for f in out.split('\n') if f]
    except Exception:
        return [os.path.relpath(os.path.join(d, f), root) for d, _, fs in os.walk(root) for f in fs]      # 不是 git 儲存庫：含隱藏資料夾


def check(root='.'):
    bad = []
    for f in files(root):
        p = os.path.join(root, f)
        if f.lower().endswith(BINARY) or not os.path.isfile(p):
            continue
        with open(p, encoding='utf-8', errors='replace') as fp:
            s = fp.read()
        for name, rx in KEYS.items():
            m = re.search(rx, s)
            if m:                                     # 只報檔名與行號，不把金鑰印到公開的執行紀錄
                bad.append(f'① {f} 第 {s.count(chr(10), 0, m.start()) + 1} 行有{name}：改放 GitHub 的 Secrets，並到原網站重新產生一組')
        if f.startswith('.github/workflows/') and f.endswith(('.yml', '.yaml')):
            if not re.search(r'^\s*permissions:', s, re.M):
                bad.append(f'② {f} 沒有寫明權限（permissions）')
            if re.search(r'^\s*pull_request_target\s*:', s, re.M):
                bad.append(f'② {f} 用了 pull_request_target，外人送的修改可能取得權限')
            for u in re.findall(r'uses:\s*([^\s#]+)', s):
                if not u.startswith(('actions/', './')):
                    bad.append(f'② {f} 用了非官方的 {u}')
            for line in s.split('\n'):
                if line.strip().startswith('#'):
                    continue
                if re.search(r'\bpip install\b', line) and 'requirements.txt' not in line and '--upgrade pip' not in line:
                    bad.append(f'③ {f} 的套件沒有固定版本：{line.strip()[:60]}')
                if re.search(r'\bnpm (install|i) ', line) and not re.search(r'@\d+\.\d+\.\d+', line):
                    bad.append(f'③ {f} 的套件沒有固定版本：{line.strip()[:60]}')
        if f.endswith('.html') and '/' not in f and f not in CDN_OK:
            for t in re.findall(r'<script[^>]*\bsrc=["\']?https?://[^>]*>', s):
                if 'integrity=' not in t:
                    bad.append(f'④ {f} 載入外部程式：{t[:80]}')
            if f in CSP_PAGES and 'http-equiv="Content-Security-Policy"' not in s:
                bad.append(f'④ {f} 缺少內容安全政策')
    return bad


def stale(root='.', now=None):
    """⑥ 每小時的資料排程有沒有真的存回（2026-12-31 起有 43 小時每一輪都顯示成功，卻沒有存回任何資料）"""
    from datetime import datetime, timedelta, timezone
    try:
        with open(os.path.join(root, 'archive', 'slow_log.json'), encoding='utf-8') as f:
            d = json.load(f)
        if d.get('v', 0) < 2:                                                     # 修正以前留下的紀錄
            return []
        h = ((now or datetime.now(timezone(timedelta(hours=8))).replace(tzinfo=None)) - datetime.strptime(d['at'], '%Y-%m-%d %H:%M')).total_seconds() / 3600
        return [f'⑥ 每小時的資料排程已經 {round(h)} 小時沒有存回，到 Actions 看「API 延遲量測」最近一次的紀錄'] if h > 24 else []
    except (OSError, ValueError, KeyError):
        return []


if __name__ == '__main__':
    root = sys.argv[1] if len(sys.argv) > 1 else '.'
    B = check(root)
    if os.path.exists(os.path.join(root, 'sources.json')):                     # ⑤ 每個外部網址與資料檔都要登錄來源（見 audit_sources.py）
        try:
            import audit_sources
            B += ['⑤ ' + x for x in audit_sources.check(root)[0]]
        except ImportError:
            pass
    B += stale(root)
    print('\n'.join(B) if B else '資安檢查：全部通過')
    sys.exit(1 if B else 0)
