#!/usr/bin/env python3
"""淹水感測器：哪裡正在淹、多深、還在漲或正在退、退掉花了多久（每 10 分鐘，由 nowcast.py 呼叫）

資料：經濟部水利署與各縣市政府的路面淹水感測器，由「民生公共物聯網」以 OGC SensorThings API 公開（不需金鑰），單位公分，
      約 1,980 支。沒有水時約每小時回報一次，有水時 5–10 分鐘一次；平臺只保留約一天，所以每次把事件存下來。
為什麼看得到「退水」：影響多大不只看淹多深，也看淹多久，而淹水延時常常沒有納入損失評估（NHESS 18, 2057, 2018）。
      用街道上的感測器量有沒有淹、多深、多久，是紐約 FloodNet 的作法（Mydlarz et al. 2024, Water Resour. Res. 60, e2023WR036806）。
規則
  ‧ 0.1 公尺以上、連續兩筆才算開始淹（單獨一筆跳高通常是車子或雜訊）；低於 0.1 公尺連續兩筆才算退完；一小時內又淹起來算同一次。
  ‧ 另外記下「退到 0.3 公尺以下」的時間：0.3 公尺是一般車輛和行人還能不能走的界線，也是 FORMOSA 影響建物的起點。
  ‧ 讀數小於 0 或超過 3 公尺的不採用；水位長時間不動、當地又沒下雨的，標成「讀數待確認」，不算淹水。
輸出 now/flood.json；結束的事件由主排程每小時存進 archive/flood/（永久）。"""
import gzip, json, os, time
from datetime import datetime, timedelta, timezone

BASE = 'https://sta.colife.org.tw/STA_WaterResource_v2/v1.0/'
FILT = "name eq '淹水深度'"
ON, DEEP, TOP, GAP = 10.0, 30.0, 300.0, 60                          # 公分；同一次事件容許的間隔（分）
KEEP, OPENMAX = 36 * 60, 10 * 24 * 60                                # 序列保留 36 小時；一直沒退的最多留 10 天
STATE, OUT, DIR = 'now/flood_state.json.gz', 'now/flood.json', os.path.join('archive', 'flood')
TPE = timezone(timedelta(hours=8))


def session():
    import requests
    s = requests.Session()
    s.headers.update({'User-Agent': 'FORMOSA (NTU disaster research)', 'Accept': 'application/json'})
    return s


def pages(s, path, params, cap, end):
    """跟著 nextLink 一頁一頁讀；cap＝最多幾頁、end＝時間上限"""
    url, q = BASE + path, params
    for _ in range(cap):
        r = s.get(url, params=q, timeout=(8, 40))
        r.raise_for_status()
        d = r.json()                                                 # 不是 JSON（例如驗證頁）就直接失敗，不繞過
        yield from d.get('value') or []
        url, q = d.get('@iot.nextLink'), None
        if not url or time.time() > end:
            return


def inside(rings, x, y):
    c = False
    for r in rings:
        j = len(r) - 1
        for i in range(len(r)):
            (xi, yi), (xj, yj) = r[i], r[j]
            if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                c = not c
            j = i
    return c


def town(P, x, y):
    for k, v in P.items():
        if v[0] <= x <= v[2] and v[1] <= y <= v[3] and inside(v[4], x, y):
            return k
    return ''


def sites(s, end, polys='town_polys.json'):
    P, out = json.load(open(polys, encoding='utf-8')), {}
    for d in pages(s, 'Datastreams', {'$filter': FILT, '$select': '@iot.id', '$top': 500,
                                      '$expand': 'Thing($select=properties;$expand=Locations($select=location))'}, 12, end):
        T = d.get('Thing') or {}
        p, L = T.get('properties') or {}, T.get('Locations') or []
        try:
            x, y = (float(v) for v in L[0]['location']['coordinates'][:2])
        except Exception:
            continue
        if not (117 < x < 123 and 21 < y < 27):
            continue
        out[str(d['@iot.id'])] = [round(x, 5), round(y, 5), str(p.get('stationName') or '').strip()[:40], town(P, x, y), str(p.get('authority') or '').replace('台', '臺')[:20]]
    return out


def minute(t):
    """'2026-12-30T01:23:51Z'（或起訖區間取後面）→ 分鐘"""
    return int(datetime.fromisoformat(str(t).split('/')[-1].replace('Z', '+00:00')).timestamp() // 60)


def events(S):
    """一支感測器的序列 [[分鐘, 公分], …]（依時間）→ 事件 [{t0, tp, p, t3on, t3, t1}]；t1＝None 還沒退、t3＝退到 0.3 公尺以下的時間"""
    E, e, low = [], None, None
    for i, (t, v) in enumerate(S):
        if v >= ON:
            low = None
            if e is None:
                if i + 1 < len(S) and S[i + 1][1] >= ON:
                    if E and t - E[-1]['t1'] <= GAP:
                        e = E.pop()
                        e['t1'] = None
                    else:
                        e = {'t0': t, 'tp': t, 'p': v, 't3on': None, 't3': None, 't1': None}
                else:
                    continue
            if v > e['p']:
                e['tp'], e['p'] = t, v
            if v >= DEEP:
                e['t3on'] = e['t3on'] or t
                e['t3'] = None
            elif e['t3on'] and not e['t3']:
                e['t3'] = t
        elif e is not None:
            if e['t3on'] and not e['t3']:
                e['t3'] = t
            if low is None:
                low = t
                if i + 1 < len(S):
                    continue
                break                                                # 只有一筆低的，下一輪再確定
            e['t1'] = low
            E.append(e)
            e = low = None
    if e is not None:
        E.append(e)
    return E


def rain24(R, k, t, h=24):
    """這個鄉鎮在時間 t（分鐘）之前 h 小時的實測雨量；沒有資料回 None"""
    v = (R.get('max') or {}).get(k)
    if not v:
        return None
    x, got = 0.0, False
    for s, r in zip(R.get('hours') or [], v):
        d = datetime.fromisoformat(str(s)[:19])
        m = int(d.replace(tzinfo=d.tzinfo or TPE).timestamp() // 60)
        if r is not None and t - h * 60 <= m <= t + 60:
            x, got = x + r, True
    return x if got else None


def doubt(S, k, R, now):
    """讀數待確認：六小時以上水位幾乎不動（上下不到 3 公分），而且當地 24 小時雨量不到 5 毫米"""
    q = [v for t, v in S if now - t <= 6 * 60]
    if len(q) < 3 or S[-1][0] - next((t for t, v in S if v >= ON), S[-1][0]) < 6 * 60 or max(q) - min(q) >= 3:
        return False
    r = rain24(R, k, now)
    return r is not None and r < 5


def trend(S):
    """最近一筆和約 10 分鐘前比：漲 1、退 −1、持平 0"""
    t, v = S[-1]
    p = [x for x in S[:-1] if 8 <= t - x[0] <= 90]
    if not p:
        return 0
    d = v - min(p, key=lambda x: abs(t - x[0] - 12))[1]
    return 1 if d >= 3 else -1 if d <= -3 else 0


def build(Z, obs, now, R):
    """Z＝上次的狀態、obs＝{id: [[分, 公分]…]} → (網頁用的成品, 新狀態)"""
    ser, last = {k: [tuple(x) for x in v] for k, v in (Z.get('s') or {}).items()}, dict(Z.get('v') or {})
    for k, v in obs.items():
        if k not in Z['sites']:
            continue
        ok = sorted({(t, round(float(c), 1)) for t, c in v if c is not None and 0 <= float(c) <= TOP})
        if not ok:
            continue
        if not last.get(k) or ok[-1][0] >= last[k][0]:
            last[k] = list(ok[-1])
        if k in ser or max(c for _, c in ok) >= ON / 2:
            ser[k] = sorted(set(ser.get(k, [])) | set(ok))
    ids = list(Z['sites'])
    ix, cur, rec, done, new = {k: i for i, k in enumerate(ids)}, [], [], list(Z.get('ev') or []), {}
    seen = {(e[0], e[1]) for e in done}
    for k, S in ser.items():
        if k not in ix:
            continue
        E, kk = events(S), Z['sites'][k][3]
        op = E[-1] if E and E[-1]['t1'] is None else None
        S = [x for x in S if now - x[0] <= (OPENMAX if op else KEEP)]
        if not S or max(c for _, c in S) < ON / 2:
            continue
        new[k] = S
        bad = doubt(S, kk, R, now)
        if S[-1][1] >= ON / 2 and now - S[-1][0] <= 180:
            cur.append([ix[k], S[-1][1], S[-1][0], trend(S), op['t0'] if op else 0, op['p'] if op else S[-1][1], op['tp'] if op else S[-1][0], 1 if bad else 0])
        for e in E:
            if e['t1'] is not None and (k, e['t0']) not in seen:
                r = rain24(R, kk, e['t0'], 12)
                done.append([k, e['t0'], e['tp'], e['p'], e['t3'] or 0, e['t1'], 0 if r is None or r >= 1 else 1])      # 最後一欄 1＝當時沒下雨（可能是潮水或感測器異常）
                seen.add((k, e['t0']))
    done = [e for e in done if now - e[5] <= 45 * 1440]
    rec = [[ix[e[0]], *e[1:]] for e in done if e[0] in ix and now - e[5] <= 3 * 1440]
    live = sum(1 for k in ids if last.get(k) and now - last[k][0] <= 180)
    wet = [c for c in cur if c[1] >= ON and c[4] and not c[7]]                  # 要連續兩筆才算
    out = {'at': now, 'n': len(ids), 'ok': live, 'sites': [Z['sites'][k] for k in ids], 'on': [1 if last.get(k) and now - last[k][0] <= 180 else 0 for k in ids],
           'cur': sorted(cur, key=lambda c: (c[7], -c[1])), 'ev': sorted(rec, key=lambda e: -e[5])}
    meta = {'at': now, 'n': len(ids), 'ok': live, 'wet': len(wet), 'deep': sum(1 for c in wet if c[1] >= DEEP), 'down': sum(1 for c in wet if c[3] < 0),
            'top': [[Z['sites'][ids[c[0]]][3], Z['sites'][ids[c[0]]][2], c[1], c[3]] for c in sorted(wet, key=lambda c: -c[1])[:6]]}
    return out, meta, {**Z, 's': {k: [list(x) for x in v] for k, v in new.items()}, 'v': last, 'ev': done}


def latest(s, end):
    """每支感測器最新的 6 筆（有水時 5–10 分鐘一筆，涵蓋到上一輪之前）→ {id: [(分鐘, 公分)…]}

    ★ 2026-12-30 修正：原本一次讀過去幾小時的全部讀數（沒有水的也一起），平臺由舊到新給、頁數又有上限，
      讀到上限時還停在 3 小時前，於是每一支都被當成「沒有回報」。改成先問每一支的最新幾筆，最新的一定拿得到。"""
    out = {}
    for d in pages(s, 'Datastreams', {'$filter': FILT, '$select': '@iot.id', '$top': 500,
                                      '$expand': 'Observations($select=phenomenonTime,result;$orderby=phenomenonTime desc;$top=6)'}, 12, end):
        for o in d.get('Observations') or []:
            try:
                out.setdefault(str(d['@iot.id']), []).append((minute(o['phenomenonTime']), float(o['result'])))
            except (KeyError, TypeError, ValueError):
                continue
    if not out:
        raise RuntimeError('讀不到感測器的最新讀數')
    return out


def deeper(s, t0, end):
    """t0 之後 5 公分以上的讀數（由新到舊），補上兩輪之間漲退的過程；沒有積水的時候只有幾十筆"""
    out = {}
    for o in pages(s, 'Observations', {'$filter': f"Datastream/{FILT} and phenomenonTime gt {datetime.fromtimestamp(t0 * 60, timezone.utc):%Y-%m-%dT%H:%M:%SZ} and result ge {ON / 2:g}",
                                       '$select': 'phenomenonTime,result', '$expand': 'Datastream($select=@iot.id)', '$orderby': 'phenomenonTime desc', '$top': 1000}, 30, end):
        try:
            out.setdefault(str(o['Datastream']['@iot.id']), []).append((minute(o['phenomenonTime']), float(o['result'])))
        except (KeyError, TypeError, ValueError):
            continue
    return out


def run(sha, out, meta, read, s=None, now=None, rain='rain_town.json'):
    s, end = s or session(), time.time() + 75
    now = now or int(time.time() // 60)
    raw = read(sha, STATE)
    Z = json.loads(gzip.decompress(raw)) if raw else {}
    if not Z.get('sites') or now - Z.get('sites_at', 0) > 24 * 60:
        q = sites(s, end)
        if len(q) >= max(200, .6 * len(Z.get('sites') or {})):
            Z.update(sites=q, sites_at=now)
    if not Z.get('sites'):
        raise RuntimeError('讀不到感測器清單')
    obs = latest(s, end)
    for k, v in deeper(s, max(now - 26 * 60, min(now - 180, Z.get('last', 0) - 60)), end).items():
        obs.setdefault(k, []).extend(v)
    try:
        R = json.load(open(rain, encoding='utf-8'))
    except Exception:
        R = {}
    web, m, Z = build(Z, obs, now, R)
    Z['last'] = now
    out[OUT] = json.dumps(web, ensure_ascii=False, separators=(',', ':')).encode()
    out[STATE] = gzip.compress(json.dumps(Z, ensure_ascii=False, separators=(',', ':')).encode(), 6, mtime=0)
    meta['flood'] = m
    print(f"    淹水感測器：{m['ok']}/{m['n']} 支有回報，0.1 公尺以上 {m['wet']} 支（0.3 公尺以上 {m['deep']}、正在退 {m['down']}）")


def keep(read=None, d=DIR):
    """把已經結束的事件存進 archive/flood/西元年.json（主排程每小時呼叫）。回傳新增幾筆"""
    if read is None:
        import live
        sha = live.head()
        read = lambda p: live.read(sha, p)
    raw = read(STATE)
    if not raw:
        return 0
    Z, n = json.loads(gzip.decompress(raw)), 0
    by = {}
    for e in Z.get('ev') or []:
        by.setdefault(datetime.fromtimestamp(e[1] * 60, TPE).year, []).append(e)
    for y, E in by.items():
        p = os.path.join(d, f'{y}.json')
        try:
            D = json.load(open(p, encoding='utf-8'))
        except Exception:
            D = {'說明': '淹水感測器事件（水利署與縣市政府，民生公共物聯網）。e：[感測器, 開始, 最深的時間, 最深（公分）, 退到 0.3 公尺以下的時間（0＝沒到過）, 退完的時間, 1＝當時沒下雨]，時間是 1970 年起的分鐘數', 'site': {}, 'e': []}
        have, m = {(x[0], x[1]) for x in D['e']}, 0
        for e in E:
            if (e[0], e[1]) not in have:
                D['e'].append(e)
                m += 1
                if e[0] in Z['sites']:
                    D['site'][e[0]] = Z['sites'][e[0]]
        if m:
            os.makedirs(d, exist_ok=True)
            D['e'].sort(key=lambda x: x[1])
            with open(p, 'w', encoding='utf-8') as f:
                json.dump(D, f, ensure_ascii=False, separators=(',', ':'))
            n += m
    return n
