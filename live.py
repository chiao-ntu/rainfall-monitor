#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""每 10 分鐘更新的圖檔放在 live 分支，不進主分支的歷史

為什麼：短時降雨的圖每 10 分鐘換一次，一天 144 次，放進主分支的話歷史會一直長大。
      live 分支每次都用「沒有上一版的單一提交」整個換掉，只保留最新的內容；主分支、GitHub Pages 和其他排程都不受影響。
網頁讀 https://raw.githubusercontent.com/{擁有者}/{儲存庫}/live/…（公開儲存庫，允許跨網站讀取，快取 5 分鐘）。
只用 git 的底層指令，不會動到工作目錄；推送沿用排程本來的權限（contents: write）。
"""
import subprocess

BRANCH = 'live'


def _git(*a, data=None, ok=True):
    r = subprocess.run(['git', *a], input=data, capture_output=True, timeout=120)
    if ok and r.returncode:
        raise RuntimeError(f"git {a[0]}：{r.stderr.decode('utf-8', 'replace').strip()[-200:]}")
    return r.stdout


def head():
    """抓 live 分支目前的版本；還沒有這個分支時回空字串"""
    try:
        r = _git('ls-remote', 'origin', f'refs/heads/{BRANCH}').split()
    except Exception:
        return ''
    if not r:
        return ''
    _git('fetch', '--quiet', '--depth=1', 'origin', f'refs/heads/{BRANCH}')
    return r[0].decode()


def read(sha, path):
    """讀 live 分支上的一個檔；沒有就回 None"""
    if not sha:
        return None
    r = subprocess.run(['git', 'cat-file', 'blob', f'{sha}:{path}'], capture_output=True, timeout=60)
    return r.stdout if r.returncode == 0 else None


def names(sha, prefix=''):
    return [q.split('\t')[1] for q in _git('ls-tree', '-r', sha).decode().splitlines() if q.split('\t')[1].startswith(prefix)] if sha else []


def tree(files):
    """{路徑: (模式, 物件)} → 樹狀物件（路徑可以有一層以上的資料夾）"""
    here, sub = [], {}
    for p, v in files.items():
        a, _, b = p.partition('/')
        if b:
            sub.setdefault(a, {})[b] = v
        else:
            here.append(f'{v[0]} blob {v[1]}\t{a}')
    here += [f'040000 tree {tree(v)}\t{k}' for k, v in sub.items()]
    return _git('mktree', data=('\n'.join(here) + '\n').encode()).decode().strip()


def publish(files, keep=lambda p: True, note='', tries=3):
    """files＝{路徑: 內容}；其他檔案由 keep(路徑) 決定要不要留。別的排程同時在寫時重抓一次再推"""
    err = None
    for _ in range(tries):
        sha = head()
        F = {}
        for q in _git('ls-tree', '-r', sha).decode().splitlines() if sha else []:
            m, p = q.split('\t')
            if p not in files and keep(p):
                F[p] = (m.split()[0], m.split()[2])
        for p, b in files.items():
            F[p] = ('100644', _git('hash-object', '-w', '--stdin', data=b).decode().strip())
        c = _git('-c', 'user.name=github-actions[bot]', '-c', 'user.email=github-actions[bot]@users.noreply.github.com', 'commit-tree', tree(F), '-m', note or '即時圖檔').decode().strip()
        try:
            _git('push', '--quiet', f'--force-with-lease=refs/heads/{BRANCH}:{sha}', 'origin', f'{c}:refs/heads/{BRANCH}')
            return c
        except RuntimeError as e:
            err = e
    raise err
