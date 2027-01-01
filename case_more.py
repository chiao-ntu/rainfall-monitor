#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""經典降雨案例的補充資料，夜間慢慢補：逐時雨量（1、3、6、12、24 小時最大值）與當時的土石流警戒。由 probe_api_latency.py 在 codis_obs.py 之後呼叫。

1. 逐時雨量：每個鄉鎮市區最大的幾場（日雨量前三名，加上當地有重大災情的），向中央氣象署 CODiS 查那一站那幾天的「逐時日報表」。
   規則和 codis_obs.py 相同：一次一個查詢、間隔 3 秒、每輪最多 20 分鐘、平日只在 22 時至隔日 5 時、警報特報期間不做、對方拒絕就停。
   ★ 核對：逐時加總要和已經存下的官方日雨量相同（差 1 毫米以內），不同就不採用。
2. 土石流警戒：農村發展及水土保持署「土石流警戒發布紀錄」（data.gov.tw 138002），一個事件查一次，查過的不再查。
產出：archive/obs/hour/YYYY.json  {鄉鎮市區: {延時: [[毫米, 站名, 時間, ''], …]}}（1 小時是那個小時的結束時間，其餘是開始時間，同官方排序集）、archive/obs/hour/state.json
      archive/obs/debris_alert.json  {"ids": [查過的事件], "a": [[潛勢溪流編號, 日期, 1 黃色 2 紅色]…]}
執行：python3 case_more.py            （--now 不看時段、--max 5 只查 5 次）
"""
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta

import numpy as np

import base_data as B
import codis_obs as O

OUT = os.path.join(B.HERE, 'archive', 'obs', 'hour')
ALERT = os.path.join(B.HERE, 'archive', 'obs', 'debris_alert.json')
API = 'https://246.ardswc.gov.tw/api/DebrisAlertDetail/List/'
TOP, HS, FROM = 3, (1, 3, 6, 12, 24), 98                       # 土石流警戒紀錄從民國 98 年（莫拉克颱風）查起


def targets():
    """要查的 [(鄉鎮市區, 站號, 起日, 迄日)]：那一場在這個鄉鎮市區雨量最大的測站，前後各多一天（跨日的 24 小時才算得到）"""
    import obs_official as OO
    C, S = B.rd('cases.json'), B.rd('archive/obs/codis/stations.json')
    T, ix = OO.town_of({k: v[:2] for k, v in S.items()}), {n: i for i, n in enumerate(C['towns'])}
    want = {}
    for t, i in ix.items():
        L = sorted((n for n in range(len(C['ev'])) if C['d'][n][i] >= 80), key=lambda n: -C['d'][n][i])[:TOP]
        for n in {*L, *(C.get('hit') or {}).get(t, [])}:
            if C['d'][n][i] > 0:
                want.setdefault(O.add(C['ev'][n][0], int(C['day'][n][i])), []).append(t)
    by, out, cache = {}, [], {}
    for s, t in T.items():
        by.setdefault(t, []).append(s)
    for day in sorted(want, reverse=True):
        y = day[:4]
        if y not in cache:
            cache = {y: O.load(O.path(y)) or O.load(O.path('recent'))}
        Z = cache[y]
        d = Z['day'].tolist() if Z else []
        if day not in d:
            continue
        j, sid = d.index(day), {s: i for i, s in enumerate(Z['sid'].tolist())}
        for t in want[day]:
            v = [(int(Z['mm'][j, sid[s]]), s) for s in by.get(t, ()) if s in sid and Z['mm'][j, sid[s]] != O.MISS]
            if v:
                s = max(v)[1]
                k = sid[s]
                out.append((t, s, day, [(x, int(Z['mm'][d.index(x), k])) for x in (O.add(day, -1), day, O.add(day, 1)) if x in d and Z['mm'][d.index(x), k] != O.MISS]))
    return out, S


def hours(j):
    """逐時日報表的回應 → 24 個時雨量（毫米）；格式不對或有缺就回 None"""
    for blk in (j or {}).get('data') or []:
        R = (blk or {}).get('dts') or []
        if len(R) == 24:
            v = [O.rain((r.get('Precipitation') or {}).get('Accumulation')) for r in R]
            return None if sum(x is None for x in v) else v
    return None


def peaks(days):
    """[(日期, 24 個時雨量)]（連續的日子）→ {延時: [毫米, 時間]}"""
    v, out = [x for _, h in days for x in h], {}
    t0 = datetime.strptime(days[0][0], '%Y-%m-%d')
    for h in HS:
        if len(v) >= h:
            s = [sum(v[i:i + h]) for i in range(len(v) - h + 1)]
            i = max(range(len(s)), key=s.__getitem__)
            if s[i] > 0:
                out[str(h)] = [round(s[i], 1), (t0 + timedelta(hours=i + (1 if h == 1 else 0))).strftime('%Y-%m-%d %H:%M')]
    return out


def rain_run(S, cl, clock=time.time, limit=None):
    L, st = targets()
    done, t0, n, net = set(S.get('done') or []), clock(), 0, 0
    todo = [x for x in L if f'{x[0]}|{x[2]}' not in done]
    for t, s, day, ref in todo:
        if clock() - t0 > O.RUN_SEC or limit is not None and n >= limit:
            break
        D = []
        for x, mm in ref:
            try:
                n += 1
                cl.n += 1
                v = hours(cl._ok(cl.http.post(O.BASE + '/api/station', timeout=(20, 60), data={
                    'date': x + 'T00:00:00.000+08:00', 'type': 'report_date', 'stn_ID': s, 'stn_type': st[s][4], 'start': x + 'T00:00:00', 'end': x + 'T23:59:59'})))
                net = 0
            except O.Stop:
                raise
            except Exception as e:
                net += 1
                print(f'  {s} {x}：{type(e).__name__} {str(e)[:60]}')
                if net >= 3:
                    raise
                v = None
            cl.sleep(O.GAP)
            if v and abs(sum(v) - mm / 10) <= 1:
                D.append((x, v))
            elif x == day:                                         # 主要那一天對不起來，這一筆不用
                D = []
                break
            else:
                D = D if D and D[-1][0] >= day else []             # 前一天缺：從當天開始算
        done.add(f'{t}|{day}')
        if D:
            p = os.path.join(OUT, day[:4] + '.json')
            J = O._read(p, {})
            for h, (mm, when) in peaks(D).items():
                A = J.setdefault(t, {}).setdefault(h, [])
                A[:] = [a for a in A if a[2][:10] != when[:10]] + [[mm, st[s][2], when, '']]
            O._write(p, J)
            S['ok'] = S.get('ok', 0) + 1
    S['done'] = sorted(done)
    return n, len([x for x in L if f'{x[0]}|{x[2]}' not in done])


def rows(j):
    """警戒發布紀錄的回應（清單，或包在某個欄位裡）→ [[溪流編號, 日期, 1|2]…]；看不懂回 None"""
    if isinstance(j, dict):
        j = next((v for v in j.values() if isinstance(v, list)), None)
    if not isinstance(j, list):
        return None
    out = set()
    for r in j:
        q = {str(k).lower(): v for k, v in r.items()} if isinstance(r, dict) else {}
        m, lv = re.search(r'(\d{4})[-/](\d{1,2})[-/](\d{1,2})', str(q.get('createtime') or '')), str(q.get('alerttype') or '').strip().lower()[:1]
        if q.get('debrisno') and m and lv in ('y', 'r'):
            out.add((str(q['debrisno']).strip(), f'{m[1]}-{int(m[2]):02d}-{int(m[3]):02d}', 2 if lv == 'r' else 1))
    return [list(x) for x in sorted(out)]


def alert_run(http, sleep, now, limit=12):
    """一輪最多查 12 個事件：編號是民國年加英文字母（98A、98B…），連續兩個沒有資料就換下一年"""
    J = O._read(ALERT, {'ids': [], 'end': {}, 'a': []})
    y1, n, A = now.year - 1911, 0, {tuple(x) for x in J['a']}
    for y in range(y1, FROM - 1, -1):
        k, miss = str(y), 0
        if J['end'].get(k) and y < y1:
            continue
        for c in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ':
            i = f'{y:03d}{c}'
            if i in J['ids']:
                continue
            if n >= limit:
                O._write(ALERT, {**J, 'a': sorted(map(list, A))})
                return n
            n += 1
            r = http.get(API + i, timeout=(20, 60))
            if r.status_code in (401, 403, 429):
                raise O.Stop(f'水保署 HTTP {r.status_code}')
            try:
                v = rows(r.json()) if r.status_code == 200 else []
            except ValueError:
                v = []
            sleep(O.GAP)
            if v is None:
                raise ValueError('土石流警戒發布紀錄的格式變了')
            if v:
                A |= {tuple(x) for x in v}
                miss = 0
                if y < y1:
                    J['ids'].append(i)
            else:
                miss += 1
                if miss >= 2:
                    break
        if y < y1:
            J['end'][k] = 1
    O._write(ALERT, {**J, 'a': sorted(map(list, A))})
    return n


def main(argv=(), http=None, sleep=time.sleep, t=None, clock=time.time):
    t, sp = t or datetime.now(O.TPE), os.path.join(OUT, 'state.json')
    S, C = O._read(sp, {}), O._read(os.path.join(O.DIR, 'state.json'), {})
    msg = O.why({**C, 'until': max(S.get('until', ''), C.get('until', ''))}, t) or S.get('blocked') and f"對方拒絕存取（{S['blocked']}）"
    if msg and not ('--now' in argv and str(msg).startswith('只在')):
        print(f'案例補充資料：{msg}')
        return 0
    if C.get('left'):
        print('案例補充資料：日雨量還沒補完，先讓它做')
        return 0
    lim = int(argv[argv.index('--max') + 1]) if '--max' in argv else None
    cl = O.Client(http, sleep)
    try:
        if t.strftime('%Y-%m-%d') != S.get('alert'):
            n = alert_run(http or cl.http, sleep, t)
            S['alert'] = t.strftime('%Y-%m-%d') if n < 12 else ''
            print(f'土石流警戒發布紀錄：查詢 {n} 個事件')
    except O.Stop as e:
        S['alert'] = '9999'
        print(f'土石流警戒發布紀錄：{e}，停止')
    except Exception as e:
        S['alert'] = t.strftime('%Y-%m-%d')
        print(f'土石流警戒發布紀錄：未取得（{type(e).__name__}：{str(e)[:100]}）')
    try:
        n, left = rain_run(S, cl, clock, lim)
        S.update(fail=0, left=left)
        print(f"逐時雨量：查詢 {n} 次，已有 {S.get('ok', 0)} 筆，尚餘 {left} 筆")
    except O.Stop as e:
        S['blocked'] = f'{e} {t:%Y-%m-%d}'
        print(f'逐時雨量：對方拒絕存取（{e}），停止並不再自動執行')
    except Exception as e:
        S['fail'] = S.get('fail', 0) + 1
        if S['fail'] >= 3:
            S.update(until=O.add(t.strftime('%Y-%m-%d'), 3), fail=0)
        print(f'逐時雨量：本輪中止（{type(e).__name__}：{str(e)[:100]}）')
    O._write(sp, S)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
