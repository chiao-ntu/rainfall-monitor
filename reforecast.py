#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""20 年再預報（NOAA GEFSv12 Reforecast）與颱風最佳路徑（日本氣象廳）→ 大雨與颱風的訓練樣本（2026-12-25）。

為什麼要做
  FORMOSA 自己的樣本自 2026-10-26 起，沒有颱風、梅雨。NOAA 用目前作業中的同一版系集模式（GEFSv12）
  重跑了 2000–2019 年每天一報、5 個成員，配上氣象署同期的逐日雨量（codis_obs.py），就有 20 個汛期、數十個侵臺颱風。

抓什麼（只留臺灣附近，其餘不存）
  archive/hist/g/YYYYMMx.npz（x＝1、2、3 為上、中、下旬）：每天 00Z 那一報（＝臺灣 08 時），先 5–10 月、再 11–4 月
    r：報×5 成員×9 天×緯×經，日雨量（臺灣 00–24 時），開平方編碼（同 hist_fc.enc）；第 1 天是發報次日
    w：報×9 天×10 點×3，850 hPa 東西風、南北風與整層可降水量（控制成員，08、20 時平均）；點位同 hist_fc.WX_PTS
  archive/obs/bst_jma.txt.gz：日本氣象廳（西北太平洋區域專責氣象中心）颱風最佳路徑，2000 年起，每 30 天更新

來源：NOAA Open Data（https://registry.opendata.aws/noaa-gefs-reforecast/，開放授權）；JMA RSMC Tokyo Best Track Data
★ 由「API 延遲量測」排程呼叫，每輪最多 RUN_SEC 秒，不影響預報更新；一旬抓完整才存檔，中斷就下一輪重來。
★ 連續 3 輪都失敗，停 3 天再試。
★ 停用：在儲存庫放一個檔名為 reforecast_stop 的檔案。
執行：python3 reforecast.py
"""
import gzip
import io
import json
import os
import re
import sys
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import numpy as np

from hist_fc import WX_PTS, enc

HERE = os.path.dirname(os.path.abspath(__file__))
DIR, BST = os.path.join(HERE, 'archive', 'hist', 'g'), os.path.join(HERE, 'archive', 'obs', 'bst_jma.txt.gz')
S3 = 'https://noaa-gefs-retrospective.s3.amazonaws.com/GEFSv12/reforecast'
JMA = 'https://www.jma.go.jp/jma/jma-eng/jma-center/rsmc-hp-pub-eg/Besttracks/bst_all.zip'
MEM = ('c00', 'p01', 'p02', 'p03', 'p04')
LAT, LON = np.arange(21.75, 25.51, .25), np.arange(119.5, 122.51, .25)      # 臺灣本島，0.25°
YEARS, NDAY = range(2019, 1999, -1), 9
MONTHS = ((8, 7, 9, 6, 5, 10), (11, 12, 1, 2, 3, 4))      # 先補完 20 個汛期，再補東北季風季
RUN_SEC, WORKERS = 15 * 60, 4
TPE = timezone(timedelta(hours=8))


def months():
    return [f'{y}{m:02d}{x}' for M in MONTHS for y in YEARS for m in M for x in (1, 2, 3)]


def path(ym):
    return os.path.join(DIR, ym + '.npz')


def key(day, mem, var):
    return f'{S3}/{day[:4]}/{day}00/{mem}/Days:1-10/{var}_{day}00_{mem}.grib2'


# ── GRIB2 ──
def split(buf):
    """整個檔案 → 各訊息的位元組（GRIB2 第 9–16 位元組是訊息長度）。"""
    p = 0
    while p + 16 <= len(buf):
        if buf[p:p + 4] != b'GRIB':
            p = buf.find(b'GRIB', p)
            if p < 0:
                return
        n = int.from_bytes(buf[p + 8:p + 16], 'big')
        if n < 100 or p + n > len(buf):
            raise ValueError('檔案不完整')
        yield buf[p:p + n]
        p += n


def decode(msg, lat, lon, want=None):
    """一則訊息 → (起始時, 結束時, 各點數值)。want(起, 迄) 為 False 就不解碼。lat、lon 為等長的點位（必須落在格點上）。"""
    import eccodes as ec
    h = ec.codes_new_from_message(msg)
    try:
        step = str(ec.codes_get(h, 'stepRange')).split('-')
        a, b = int(step[0]), int(step[-1])
        if want and not want(a, b):
            return a, b, None
        ni, nj = ec.codes_get(h, 'Ni'), ec.codes_get(h, 'Nj')
        la1, la2 = ec.codes_get(h, 'latitudeOfFirstGridPointInDegrees'), ec.codes_get(h, 'latitudeOfLastGridPointInDegrees')
        lo1, d = ec.codes_get(h, 'longitudeOfFirstGridPointInDegrees'), ec.codes_get(h, 'iDirectionIncrementInDegrees')
        v = ec.codes_get_values(h)
        j, i = (np.asarray(lat) - la1) / ((la2 - la1) / (nj - 1)), ((np.asarray(lon) - lo1) % 360) / d
        J, I = np.round(j).astype(int), np.round(i).astype(int)
        if v.size != ni * nj or abs(j - J).max() > .01 or abs(i - I).max() > .01 or J.min() < 0 or J.max() >= nj or I.max() >= ni:
            raise ValueError('格點和預期不同')
        return a, b, v[J * ni + I]
    finally:
        ec.codes_release(h)


# ── 日雨量：臺灣 00–24 時＝16Z 至隔日 16Z ──
def need(a, b):
    """累積雨量每 6 小時歸零一次，6 小時內給兩筆（前 3 小時、整 6 小時）。日界 16Z 落在 15–18Z，要用到 12–15Z 那一筆。"""
    return (b % 6 == 0 and b - a == 6) or (b % 24 == 15 and b - a == 3)


def day_totals(P):
    """{(起, 迄): 雨量} → 9 天 × 點。第 d 天：第 24d−8 至 24d+16 小時。缺任何一筆就丟錯（KeyError）。"""
    c = {0: 0.0}
    for a, b in sorted(P, key=lambda x: (x[1], x[0])):
        if a in c:
            c[b] = c[a] + P[a, b]
    at = lambda d: c[24 * d + 15] + (c[24 * d + 18] - c[24 * d + 15]) / 3
    return np.stack([np.maximum(at(d) - at(d - 1), 0) for d in range(1, NDAY + 1)])


class Net:
    def __init__(self, get=None):
        if get is None:
            import requests
            s = requests.Session()
            s.mount('https://', requests.adapters.HTTPAdapter(pool_maxsize=32, max_retries=2))
            get = s.get
        self.get_, self.bytes = get, 0

    def get(self, url, rng=None):
        r = self.get_(url, headers={'Range': f'bytes={rng[0]}-{rng[1]}'} if rng else {}, timeout=(20, 120))
        if r.status_code == 404:
            raise FileNotFoundError(url.rsplit('/', 1)[-1])
        if r.status_code not in (200, 206):
            raise OSError(f'HTTP {r.status_code}')
        self.bytes += len(r.content)
        return r.content


def rain_member(net, day, mem):
    la, lo = np.meshgrid(LAT, LON, indexing='ij')
    P, M = {}, list(split(net.get(key(day, mem, 'apcp_sfc'))))
    every3 = any(decode(m, 0, 0, lambda a, b: False)[:2] == (3, 6) for m in M[:4])      # 若改成每 3 小時各自累積，就全部都要
    for m in M:
        a, b, v = decode(m, la.ravel(), lo.ravel(), None if every3 else need)
        if v is not None:
            P[a, b] = v
    return day_totals(P).reshape(NDAY, len(LAT), len(LON))


IDX = re.compile(r'^\d+:(\d+):d=\d+:([A-Z]+):([^:]+):(\d+) hour fcst')


def fields(net, day, var, level, hours):
    """用索引檔只抓需要的層次與時刻 → {時刻: 10 點}。"""
    u, L = key(day, 'c00', var), []
    for s in net.get(u + '.idx').decode().splitlines():
        m, o = IDX.match(s), s.split(':')
        L.append((int(o[1]), m and m.group(3).startswith(level) and int(m.group(4)) in hours and int(m.group(4))))
    la, lo = zip(*WX_PTS)
    out = {}
    for (p, h), nx in zip(L, L[1:] + [(None, 0)]):
        if h:
            a, b, v = decode(net.get(u, (p, nx[0] - 1 if nx[0] else '')), la, lo)
            if b != h:
                raise ValueError('索引和內容不符')
            out[h] = v
    if set(out) != set(hours):
        raise ValueError(f'{var} 缺 {len(set(hours) - set(out))} 個時刻')
    return out


def wind(net, day):
    H = {h for d in range(1, NDAY + 1) for h in (24 * d, 24 * d + 12)}       # 臺灣 08 時、20 時
    F = [fields(net, day, *x, H) for x in (('ugrd_pres', '850 mb'), ('vgrd_pres', '850 mb'), ('pwat_eatm', 'entire atmosphere'))]
    return np.stack([np.stack([(f[24 * d] + f[24 * d + 12]) / 2 for f in F], 1) for d in range(1, NDAY + 1)])


def dekad(k):
    d0, x = datetime.strptime(k[:6] + '01', '%Y%m%d'), int(k[6])
    return [d.strftime('%Y%m%d') for d in (d0 + timedelta(days=i) for i in range(31)) if d.month == d0.month and min(3, (d.day - 1) // 10 + 1) == x]


def fetch(k, net):
    """抓一旬；某一報缺檔就留空（編碼 255）。"""
    days = dekad(k)
    R, W = np.full((len(days), len(MEM), NDAY, len(LAT), len(LON)), np.nan, 'f4'), np.full((len(days), NDAY, len(WX_PTS), 3), np.nan, 'f4')
    with ThreadPoolExecutor(WORKERS) as ex:
        for i, d in enumerate(days):
            jobs = [ex.submit(rain_member, net, d, m) for m in MEM] + [ex.submit(wind, net, d)]
            for j, f in enumerate(jobs):
                try:
                    (R[i] if j < len(MEM) else W)[j if j < len(MEM) else i] = f.result()
                except (FileNotFoundError, KeyError, ValueError) as e:
                    print(f'  {d} {MEM[j] if j < len(MEM) else "風場"}：略過（{type(e).__name__} {str(e)[:60]}）')
    return days, R, W


# ── 颱風最佳路徑 ──
def best_track(net, now):
    if os.path.exists(BST):
        with gzip.open(BST, 'rt') as f:
            if f.readline().strip() > (now - timedelta(days=30)).strftime('# %Y-%m-%d'):
                return False
    z = zipfile.ZipFile(io.BytesIO(net.get(JMA)))
    txt = z.read(next(n for n in z.namelist() if n.endswith('.txt'))).decode('ascii', 'replace')
    if len(parse_track(txt)) < 300:
        raise ValueError('路徑檔不完整')
    os.makedirs(os.path.dirname(BST), exist_ok=True)
    keep, on = [], False
    for s in txt.splitlines():
        if s.startswith('66666'):
            on = int(s[6:8]) < 51                        # 2000 年起
        if on:
            keep.append(s.rstrip())
    with open(BST, 'wb') as f:
        f.write(gzip.compress((now.strftime('# %Y-%m-%d') + '\n' + '\n'.join(keep) + '\n').encode(), 9, mtime=0))
    return True


def parse_track(txt):
    """[(編號, 名稱, [(UTC 時刻, 緯度, 經度, 中心氣壓, 最大風速 kt)])]。格式：JMA RSMC Best Track Data。"""
    out = []
    for s in txt.splitlines():
        if s.startswith('66666'):
            out.append((s[6:10], ' '.join(re.findall(r'[A-Z][A-Z-]+', s[29:])), []))
        elif out and re.match(r'^\d{8} 002 ', s):
            y = int(s[:2])
            t = datetime(1900 + y if y >= 51 else 2000 + y, int(s[2:4]), int(s[4:6]), int(s[6:8]))
            kt = s[33:36].strip()
            out[-1][2].append((t, int(s[15:18]) / 10, int(s[19:23]) / 10, int(s[24:28]), int(kt) if kt else 0))
    return out


def main(argv=(), get=None, now=None):
    now, sp = now or datetime.now(TPE), os.path.join(DIR, 'state.json')
    if os.path.exists(os.path.join(HERE, 'reforecast_stop')):
        print('再預報：已停用'); return 0
    try:
        with open(sp, encoding='utf-8') as f:
            S = json.load(f)
    except Exception:
        S = {}
    if S.get('until', '') > now.strftime('%Y-%m-%d'):
        print(f"再預報：連續失敗，{S['until']} 再試"); return 0
    net, t0, n = Net(get), time.time(), 0
    try:
        if best_track(net, now):
            print('颱風最佳路徑：已更新')
    except Exception as e:
        print(f'颱風最佳路徑略過：{type(e).__name__} {str(e)[:100]}')
    try:
        for ym in months():
            if os.path.exists(path(ym)):
                continue
            if n and (time.time() - t0) * (n + 1) / n > RUN_SEC:      # 依這一輪的速度，下一旬做不完就不開始
                break
            days, R, W = fetch(ym, net)
            ok = np.isfinite(R).all((2, 3, 4)).mean()
            if ok < .8:
                raise ValueError(f'{ym} 只有 {ok:.0%} 完整')
            os.makedirs(DIR, exist_ok=True)
            with open(path(ym) + '.tmp', 'wb') as f:
                np.savez_compressed(f, day=np.array(days), lat=LAT, lon=LON, r=enc(R), w=np.round(W, 1).astype('<f2'))
            os.replace(path(ym) + '.tmp', path(ym)); n += 1
            print(f'  {ym}：{len(days)} 報，{ok:.0%} 完整，{os.path.getsize(path(ym)) // 1024} KB')
        S['fail'] = 0; S.pop('until', None)
    except Exception as e:
        S['fail'] = 0 if n else S.get('fail', 0) + 1
        if S['fail'] >= 3:
            S.update(until=(now + timedelta(days=3)).strftime('%Y-%m-%d'), fail=0)
        print(f'再預報：本輪中止（{type(e).__name__}：{str(e)[:120]}）')
    todo = sum(not os.path.exists(path(m)) for m in months())
    os.makedirs(DIR, exist_ok=True)
    with open(sp, 'w', encoding='utf-8') as f:
        json.dump({**S, 'left': todo, 'updated': now.strftime('%Y-%m-%d %H:%M')}, f)
    print(f'再預報：本輪 {n} 旬，下載 {net.bytes / 1e9:.1f} GB，{time.time() - t0:.0f} 秒，尚餘 {todo} 旬')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
