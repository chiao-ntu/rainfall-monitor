#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""中央氣象署 CODiS 氣候觀測資料查詢服務 → 逐站日雨量（直接向官方查詢，夜間慢慢補，2026-12-25）。

做的事和在官網點開測站、看「逐日月報表」相同：一次問一個測站的一段期間，記下每天的「降水量」。
官方資料經品質檢核，日雨量定義為 00–24 時。查詢服務：https://codis.cwa.gov.tw/StationData（使用時註明出處：中央氣象署）

抓取順序：先抓今年（立刻用得到），再補去年、前年；接著 2019 往回到 2000 年（配 NOAA 再預報，reforecast.py），最後 2023–2020。
  官網一次可查一整年：近三年約 2,800 次查詢，一晚約 1,400 次，兩個晚上左右；全部約 1.6 萬次，兩週內補完。
  之後每 30 天把今年的重抓一次（官方會訂正）。

★ 原則：不造成對方負擔、對方不同意就停
  ・一次只有一個查詢，兩次之間停 3 秒；每輪最多 20 分鐘；平日只在 22 時至隔日 5 時，週六、週日整天
  ・氣象署發布警報、特報期間不執行
  ・回 401、403、429 → 立刻停止並寫入 blocked，不再自動執行，由人決定
  ・連不上就結束這一輪；連續 3 輪都連不上，停 3 天再試（期間由 NCDR 檔提供觀測，見 obs_official.py）
  ・停用：在儲存庫放一個檔名為 codis_stop 的檔案
★ 存檔前核對：站數、日期、以及官網上人工查過的幾個值；對不起來就不存。

產出：archive/obs/codis/YYYY.npz（整年；sid、day、mm：日×站，0.1 mm，65535＝缺測），寫入後不再改動
      archive/obs/codis/recent.npz（今年到 3 天前）、stations.json、part.npz（進行中）、state.json
執行：python3 codis_obs.py            （由 probe_api_latency.py 呼叫）
      python3 codis_obs.py --now --max 5   （手動試跑 5 站，不看時段）
"""
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
DIR = os.path.join(HERE, 'archive', 'obs', 'codis')
BASE = 'https://codis.cwa.gov.tw'
HEAD = {'User-Agent': 'Mozilla/5.0 (compatible; rainfall-monitor; +https://github.com/chiao-ntu/rainfall-monitor)',
        'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'Referer': BASE + '/StationData'}
YEARS = [2025, 2024, *range(2019, 1999, -1), 2023, 2022, 2021, 2020]      # 2026 年起，每過完一年自動排到最前面
REFRESH, LAG = 30, 3      # 3 天前以前的才抓（官方次日中午後提供，並會訂正）
GAP, RUN_SEC, MIN_STN = 3.0, 20 * 60, 600
MISS = 65535
#  2026-12-25 在官網逐一查過的值；程式抓到的必須相同才存檔
KNOWN = {('C1V580', '2026-03-03'): 38.0, ('C1V580', '2026-04-04'): 66.0, ('C1V580', '2026-06-09'): 109.5,
         ('C1V580', '2026-06-15'): 123.0, ('C1V580', '2026-07-11'): 141.0, ('C1V580', '2026-09-01'): 77.0}
TPE = timezone(timedelta(hours=8))


class Stop(Exception):
    """對方拒絕，或這一輪不該再試。"""


def add(d, k):
    return (datetime.strptime(d, '%Y-%m-%d') + timedelta(days=k)).strftime('%Y-%m-%d')


def span(a, b):
    return [add(a, i) for i in range((datetime.strptime(b, '%Y-%m-%d') - datetime.strptime(a, '%Y-%m-%d')).days + 1)]


def _read(p, v):
    try:
        with open(p, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return v


def _write(p, x):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(x, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(p + '.tmp', p)


def _save(p, **kw):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p + '.tmp', 'wb') as f:
        np.savez_compressed(f, **kw)
    os.replace(p + '.tmp', p)


def path(name):
    return os.path.join(DIR, name + '.npz')


def load(p):
    if not os.path.exists(p):
        return None
    with np.load(p, allow_pickle=False) as z:
        return {k: z[k] for k in z.files}


# ── 官方回應 → 數值 ──
def rain(v):
    """日雨量欄位 → mm。-9.8（雨跡，不足 0.1 mm）＝0；其他負值（-99.8、-9999 等）＝缺測，不當成 0。"""
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    if v in (-9.8, -98.0):
        return 0.0
    return v if 0 <= v <= 2000 else None


def parse(j, days):
    """一站的回應 → 與 days 對齊的 uint16；格式不對就丟錯，不猜。"""
    if not isinstance(j, dict) or j.get('code') not in (200, '200', None):
        raise ValueError(f"官方回應 {str(j)[:80]}")
    ix, out = {d: i for i, d in enumerate(days)}, np.full(len(days), MISS, '<u2')
    for blk in j.get('data') or []:
        for r in (blk or {}).get('dts') or []:
            i, v = ix.get(str(r.get('DataDate'))[:10]), rain((r.get('Precipitation') or {}).get('Accumulation'))
            if i is not None and v is not None:
                out[i] = round(v * 10)
    return out


def stn_type(sid, attr):
    return attr if attr != 'auto' else 'auto_C0' if sid.startswith('C0') else 'auto_C1' if sid.startswith('C1') else 'autotypeA'


def parse_list(j):
    """測站清單 → {站號: [經度, 緯度, 站名, 縣市, 查詢類別, 設站日, 撤站日]}"""
    out = {}
    for g in j.get('data') or []:
        for s in g.get('item') or []:
            sid = str(s.get('stationID') or '')
            try:
                xy = [round(float(s['longitude']), 4), round(float(s['latitude']), 4)]
            except (KeyError, TypeError, ValueError):
                continue
            if sid:
                out[sid] = xy + [s.get('stationName') or '', (s.get('countryName') or s.get('countyName') or '').replace('台', '臺'),
                                 stn_type(sid, str(g.get('stationAttribute') or '')), str(s.get('stationStartDate') or '')[:10], str(s.get('stationEndDate') or '')[:10]]
    return out


def active(S, a, b):
    """這段期間有在運作的測站。"""
    return sorted(k for k, v in S.items() if not (v[5] and v[5].replace('/', '-') > b) and not (v[6] and v[6].replace('/', '-') < a))


# ── 排程 ──
def why(state, t, here=None):
    here = here or HERE
    if os.path.exists(os.path.join(here, 'codis_stop')):
        return '已停用（codis_stop）'
    if state.get('blocked'):
        return f"對方拒絕存取（{state['blocked']}），不再自動執行"
    if state.get('bad'):
        return f"上次抓到的資料核對不通過（{state['bad']}），待人工確認；確認後刪除 state.json 即可繼續"
    if state.get('until', '') > t.strftime('%Y-%m-%d'):
        return f"連續連不上，{state['until']} 再試"
    if 5 < t.hour < 22 and t.weekday() < 5:
        return '只在 22 時至隔日 5 時，以及週六、週日執行'
    w = _read(os.path.join(here, 'data.json'), {})
    for x in w.get('typhoon_warn') or []:                # 這個清單會留著已解除的警報，要看有效時間
        try:
            if datetime.fromisoformat(str(x.get('expires'))) > t and '解除' not in str(x.get('headline')):
                return '氣象署警報期間不執行'
        except (ValueError, TypeError):
            pass
    return '氣象署特報期間不執行' if w.get('heavy_rain_counties') else ''


def queue(t):
    """還沒完成的段落：[(檔名, 起, 迄)]，先近後遠。"""
    last = add(t.strftime('%Y-%m-%d'), -LAG)
    y, r = int(last[:4]), load(path('recent'))
    full = [(str(k), f'{k}-01-01', f'{k}-12-31') for k in [*range(y, YEARS[0], -1), *YEARS] if f'{k}-12-31' <= last and not os.path.exists(path(str(k)))]
    now = [('recent', f'{y}-01-01', last)] if last[5:] != '12-31' and (r is None or str(r['day'][-1]) < add(last, -REFRESH)) else []
    return now + full


def check(sid, day, mm, total=None):
    """存檔前核對；有問題回說明，沒問題回空字串。"""
    n = int((mm != MISS).any(0).sum())
    if n < min(MIN_STN, .6 * (total or 1e9)) or n < 150:      # 早年測站少，改看比例
        return f'只有 {n} 站有資料'
    if len(day) >= 20 and (mm != MISS).any(1).mean() < .9:
        return '有整天沒有任何測站資料的日子'
    si, di = {s: i for i, s in enumerate(sid)}, {d: i for i, d in enumerate(day)}
    for (s, d), v in KNOWN.items():
        if s in si and d in di and mm[di[d], si[s]] != round(v * 10):
            return f'{s} {d} 應為 {v}，抓到 {mm[di[d], si[s]] / 10}'
    return ''


class Client:
    def __init__(self, http=None, sleep=time.sleep):
        if http is None:
            import requests
            http = requests.Session(); http.headers.update(HEAD)
        self.http, self.sleep, self.n = http, sleep, 0

    def _ok(self, r):
        if r.status_code in (401, 403, 429):
            raise Stop(f'HTTP {r.status_code}')
        if r.status_code >= 400:
            raise ValueError(f'HTTP {r.status_code}')
        return r.json()

    def stations(self):
        return parse_list(self._ok(self.http.get(BASE + '/api/station_list', timeout=(20, 60))))

    def days(self, sid, typ, a, b):
        self.n += 1
        return self._ok(self.http.post(BASE + '/api/station', timeout=(20, 60), data={
            'date': a + 'T00:00:00.000+08:00', 'type': 'report_month', 'stn_ID': sid, 'stn_type': typ,
            'start': a + 'T00:00:00', 'end': b + 'T00:00:00'}))


def run(S, cl, t, clock=time.time, limit=None):
    """做一輪。回傳 (這一輪問了幾站, 完成了哪些段落)。進行中的段落存 part.npz，下一輪接著做。"""
    t0, done, n, net, odd = clock(), [], 0, 0, 0
    sp = os.path.join(DIR, 'stations.json')
    while clock() - t0 < RUN_SEC and (limit is None or n < limit):
        P = load(path('part'))
        if P is None:
            q = queue(t)
            if not q:
                break
            name, a, b = q[0]
            L = cl.stations(); cl.sleep(GAP)
            if len(L) < MIN_STN:
                raise ValueError(f'測站清單只有 {len(L)} 站')
            _write(sp, {**_read(sp, {}), **L})
            sid = active(L, a, b)
            P = {'name': np.array(name), 'day': np.array(span(a, b)), 'sid': np.array(sid), 'i': np.array(0), 'mm': np.full((len(span(a, b)), len(sid)), MISS, '<u2')}
        L, name, day, sid, i, mm = _read(sp, {}), str(P['name']), P['day'].tolist(), P['sid'].tolist(), int(P['i']), P['mm']
        try:
            while i < len(sid) and clock() - t0 < RUN_SEC and (limit is None or n < limit):
                try:
                    mm[:, i] = parse(cl.days(sid[i], L[sid[i]][4], day[0], day[-1]), day); net = odd = 0
                except Stop:
                    raise
                except ValueError as e:            # 有回應但沒有可用的內容：這一站記為缺測，繼續下一站
                    odd += 1
                    print(f'  {sid[i]}：沒有可用資料（{str(e)[:80]}）')
                    if odd >= 10:
                        i -= 9; raise              # 連續 10 站都這樣：查詢方式可能已改變，退回重來
                except Exception as e:             # 連不上：同一站再試，連續三次就結束這一輪
                    net += 1
                    print(f'  {sid[i]}：連線失敗（{type(e).__name__} {str(e)[:80]}）')
                    if net >= 3:
                        raise
                    cl.sleep(GAP * 5); continue
                i += 1; n += 1
                if i == 40 and not (mm[:, :40] != MISS).any():
                    raise ValueError('前 40 站都沒有資料，查詢方式可能已改變')
                cl.sleep(GAP)
        finally:
            _save(path('part'), name=np.array(name), day=np.array(day), sid=np.array(sid), i=np.array(i), mm=mm)
        if i < len(sid):
            break
        k = (mm != MISS).any(0)
        msg = check([s for s, x in zip(sid, k) if x], day, mm[:, k], len(sid))
        os.remove(path('part'))
        if msg:
            S['bad'] = f'{name}：{msg}'
            raise ValueError('核對不通過，不存檔 — ' + S['bad'])
        _save(path(name), sid=np.array(sid)[k], day=np.array(day), mm=mm[:, k]); done.append(name); S.pop('bad', None)
        print(f'  {day[0]}～{day[-1]}：{int(k.sum())} 站，存檔')
    return n, done


def main(argv=(), http=None, sleep=time.sleep, t=None, clock=time.time):
    t, sp = t or datetime.now(TPE), os.path.join(DIR, 'state.json')
    S = _read(sp, {})
    msg = why(S, t)
    if msg and not ('--now' in argv and msg.startswith('只在')):
        print('CODiS 逐站日雨量：' + msg); return 0
    n, cl = 0, Client(http, sleep)
    try:
        n, done = run(S, cl, t, clock, int(argv[argv.index('--max') + 1]) if '--max' in argv else None)
        S['fail'] = 0; S.pop('until', None)
    except Stop as e:
        S['blocked'] = f'{e} {t:%Y-%m-%d}'
        print(f'CODiS 逐站日雨量：對方拒絕存取（{e}），停止並不再自動執行')
    except Exception as e:
        S['fail'] = 0 if cl.n > 20 else S.get('fail', 0) + 1
        if S['fail'] >= 3:
            S.update(until=add(t.strftime('%Y-%m-%d'), 3), fail=0)
        print(f'CODiS 逐站日雨量：本輪中止（{type(e).__name__}：{str(e)[:120]}）')
    q = queue(t)
    S.update(left=len(q), updated=t.strftime('%Y-%m-%d %H:%M'))
    _write(sp, S)
    print(f'CODiS 逐站日雨量：本輪查詢 {cl.n} 次，尚餘 {len(q)} 段' + (f'（下一段 {q[0][1]}～{q[0][2]}）' if q else ''))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
