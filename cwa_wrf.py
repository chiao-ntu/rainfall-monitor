"""中央氣象署區域模式 WRF 3 公里（開放資料 M-A0064）→ 各鄉鎮 6 小時雨量（2026-12-25）

  來源：https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Model/M-A0064-{000..084}.grb2
        政府資料開放授權、免金鑰；每日 4 報、0–84 小時、每 6 小時一檔。
  為什麼要它：全球模式格距 9–25 公里，臺灣的中小尺度對流與地形雨在格點上就被攤平；
        這是目前公開資料裡唯一涵蓋全臺、格距 3 公里、而且由氣象署自己發布的模式。

★ 檔案大小反推的格式（2026-12-24 12Z 各檔）：1158×673 格、藍伯特投影、簡單壓縮，
  78 個訊息中只有 1 個帶累積時段（＝降水）。每檔約 180MB，不整檔下載：GRIB2 每個欄位的開頭都寫了長度，
  用 HTTP Range 逐欄位讀開頭 400 bytes，找到「總降水」才抓那一欄（約 1.5MB）。
★ 目前只進快照、只參加校驗，不進 FORMOSA：累積到有成績之後才決定權重。
★ 格式和預期不同時（欄位、壓縮方式、投影）只記錄欄位清單並略過，不影響主流程。
"""
import json
import os
import struct
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

import numpy as np

URL = 'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Model/M-A0064-{:03d}.grb2'
HOURS = tuple(range(6, 85, 6))
HEAD = 400
BUDGET_S = 240                         # 整體時間上限；超過就放棄這一輪，下一輪再試
CACHE = os.path.join('archive', 'verify', 'wrf.json')
INVENTORY = os.path.join('archive', 'verify', 'wrf_inventory.json')


class Unsupported(Exception):
    pass


def _i(b, a, n):                       # GRIB2 有號整數：最高位是正負號（不是二補數）；a＝1 起算的 octet
    v = int.from_bytes(b[a - 1:a - 1 + n], 'big')
    top = 1 << (8 * n - 1)
    return -(v - top) if v & top else v


def _u(b, a, n):
    return int.from_bytes(b[a - 1:a - 1 + n], 'big')


def parse_head(b):
    """讀一個 GRIB2 訊息的開頭，回傳各節內容（不含資料）。"""
    if b[:4] != b'GRIB' or b[7] != 2:
        raise Unsupported('不是 GRIB2 訊息')
    m = {'disc': b[6], 'len': int.from_bytes(b[8:16], 'big')}
    p = 16
    while p + 5 <= len(b):
        n, s = struct.unpack('>IB', b[p:p + 5])
        q = b[p:p + n]
        if s == 1:
            m['ref'] = datetime(_u(q, 13, 2), q[14], q[15], q[16], q[17], q[18])
        elif s == 3:
            m['npt'], m['gt'] = _u(q, 7, 4), _u(q, 13, 2)
            if m['gt'] == 30:
                m['grid'] = dict(shape=q[14], rsf=q[15], r=_u(q, 17, 4), nx=_u(q, 31, 4), ny=_u(q, 35, 4),
                                 la1=_i(q, 39, 4) / 1e6, lo1=_i(q, 43, 4) / 1e6, lad=_i(q, 48, 4) / 1e6,
                                 lov=_i(q, 52, 4) / 1e6, dx=_u(q, 56, 4) / 1e3, dy=_u(q, 60, 4) / 1e3,
                                 scan=q[64], l1=_i(q, 66, 4) / 1e6, l2=_i(q, 70, 4) / 1e6)
        elif s == 4:
            m['pt'], m['cat'], m['num'] = _u(q, 8, 2), q[9], q[10]
            m['unit'], m['ft'] = q[17], _i(q, 19, 4)
            if n >= 28 and q[22] == 100:                            # 等壓面（百帕）
                m['hpa'] = _u(q, 25, 4) / 10.0 ** _i(q, 24, 1) / 100
            if n >= 28 and q[22] == 103:                            # 離地高度（公尺）
                m['hag'] = _u(q, 25, 4) / 10.0 ** _i(q, 24, 1)
            if m['pt'] == 8 and n >= 53:
                m['stat'], m['span'] = q[46], _u(q, 50, 4)
        elif s == 5:
            m['nv'], m['dt'] = _u(q, 6, 4), _u(q, 10, 2)
            if m['dt'] == 0:
                m['R'], m['E'], m['D'], m['bits'] = struct.unpack('>f', q[11:15])[0], _i(q, 16, 2), _i(q, 18, 2), q[19]
        elif s == 6:
            m['bm'], m['bm_at'], m['bm_n'] = q[5], p + 6, n - 6
        elif s == 7:
            m['at'], m['dn'] = p + 5, n - 5
            return m
        if n < 5:
            break
        p += n
    if m.get('bm') == 0:               # 有遮罩：第 7 節在 400 bytes 之後，由遮罩長度推得
        m['at'] = None
        return m
    raise Unsupported('訊息開頭不完整')


def decode(m, raw):
    """raw＝第 7 節的資料；只支援簡單壓縮（5.0），沒有遮罩。"""
    if m.get('dt') != 0:
        raise Unsupported(f"資料壓縮方式 5.{m.get('dt')} 尚未支援")
    if m.get('bm') not in (255, None):
        raise Unsupported('有遮罩的欄位尚未支援')
    n, k = m['nv'], m['bits']
    if k == 0:
        return np.full(n, m['R'] / 10.0 ** m['D'])
    if k % 8 == 0:
        q = np.frombuffer(raw, 'u1', n * k // 8).reshape(n, k // 8)
        x = sum(q[:, a].astype(float) * 256.0 ** (k // 8 - 1 - a) for a in range(k // 8))
    else:
        b = np.unpackbits(np.frombuffer(raw, 'u1'))[:n * k].reshape(n, k)
        x = b.astype(float) @ (2.0 ** np.arange(k - 1, -1, -1))
    return (m['R'] + x * 2.0 ** m['E']) / 10.0 ** m['D']


def grid_index(g, lat, lon):
    """經緯度 → 格點座標 (i, j)（浮點）。藍伯特投影，球面。"""
    if g['shape'] == 1 and g['r']:
        R = g['r'] / 10.0 ** g['rsf']
    else:
        R = 6371229.0
    d = np.radians
    p1, p2 = d(g['l1']), d(g['l2'])
    n = np.sin(p1) if abs(g['l1'] - g['l2']) < 1e-6 else \
        np.log(np.cos(p1) / np.cos(p2)) / np.log(np.tan(np.pi / 4 + p2 / 2) / np.tan(np.pi / 4 + p1 / 2))
    F = np.cos(p1) * np.tan(np.pi / 4 + p1 / 2) ** n / n
    rho = lambda la: R * F / np.tan(np.pi / 4 + d(np.asarray(la, float)) / 2) ** n
    dl = lambda lo: n * d((np.asarray(lo, float) - g['lov'] + 540) % 360 - 180)
    x = lambda la, lo: rho(la) * np.sin(dl(lo))
    y = lambda la, lo: -rho(la) * np.cos(dl(lo))
    sx = -1 if g['scan'] & 0x80 else 1
    sy = 1 if g['scan'] & 0x40 else -1
    return (sx * (x(lat, lon) - x(g['la1'], g['lo1'])) / g['dx'],
            sy * (y(lat, lon) - y(g['la1'], g['lo1'])) / g['dy'])


class Reader:
    def __init__(self, get, t0=None):
        self.get, self.t0 = get, t0 or time.time()   # get(url, 起, 迄) → bytes

    def _late(self):
        if time.time() - self.t0 > BUDGET_S:
            raise TimeoutError('WRF 讀取超過時間上限')

    def walk(self, url, inventory=None, start=0, stop=None):
        """逐訊息往後走，回傳總降水那一欄 (位置, 開頭)。"""
        p = start
        for _ in range(600):
            self._late()
            b = self.get(url, p, p + HEAD - 1)
            if len(b) < 16:
                break
            m = parse_head(b)
            if inventory is not None:
                inventory.append([m['disc'], m.get('cat'), m.get('num'), m.get('pt'), m.get('ft'), m.get('span'),
                                  m.get('dt'), m.get('bits'), m['len']])
            #  總降水＝0.1.8；保險起見，水氣類裡「有累積時段」的欄位也算
            if (m['disc'], m.get('cat')) == (0, 1) and (m.get('num') == 8 or m.get('stat') == 1):
                return p, m
            p += m['len']
            if stop and p >= stop:
                break
        return None

    def precip(self, h, hint=None):
        url = URL.format(h)
        if hint is not None:                         # 各檔欄位順序相同，先試同一個位置
            try:
                r = self.walk(url, start=hint, stop=hint + 1)
                if r:
                    return self._field(url, r)
            except Unsupported:
                pass
        r = self.walk(url)
        if not r:
            raise Unsupported(f'{h:03d} 檔找不到總降水欄位')
        return self._field(url, r)

    def _field(self, url, r):
        p, m = r
        if m.get('gt') != 30 or not m.get('grid'):
            raise Unsupported(f"格網種類 3.{m.get('gt')} 尚未支援")
        if m['at'] is None:
            raise Unsupported('有遮罩的欄位尚未支援')
        raw = self.get(url, p + m['at'], p + m['at'] + m['dn'] - 1) if m.get('bits') else b''
        g = m['grid']
        return p, m, decode(m, raw).reshape(g['ny'], g['nx'])


def http_get():
    import requests
    s = requests.Session()
    s.mount('https://', requests.adapters.HTTPAdapter(pool_connections=8, pool_maxsize=8, max_retries=2))

    def get(url, a, b):
        r = s.get(url, headers={'Range': f'bytes={a}-{b}'}, timeout=30)
        if r.status_code == 416:
            return b''
        if r.status_code != 206:
            raise Unsupported(f'HTTP {r.status_code}（預期 206）')
        return r.content
    return get


def town_curve(fields, hours, lat, lon, grid, spans=()):
    """各鄉鎮自模式起報後的累積雨量曲線 (鄉鎮, 1+時次)；取鄉鎮中心周圍 3×3 格平均。"""
    i, j = grid_index(grid, lat, lon)
    i, j = np.rint(i).astype(int), np.rint(j).astype(int)
    ok = (i >= 1) & (j >= 1) & (i < grid['nx'] - 1) & (j < grid['ny'] - 1)
    if ok.mean() < .95:
        raise Unsupported('鄉鎮落在格網外，投影判讀可能有誤')
    ii, jj = np.clip(i, 1, grid['nx'] - 2), np.clip(j, 1, grid['ny'] - 2)
    V = []
    for f in fields:
        v = sum(f[jj + b, ii + a] for a in (-1, 0, 1) for b in (-1, 0, 1)) / 9
        V.append(np.where(ok, v, np.nan))
    V = np.stack(V, 1)
    if np.nanmin(V) < -0.5 or np.nanmax(V) > 4000:
        raise Unsupported(f'雨量超出合理範圍（{np.nanmin(V):.1f}–{np.nanmax(V):.1f}）')
    V = np.maximum(V, 0)
    #  這個欄位是「起報到該時刻的累積」還是「每 6 小時一段」：先看欄位自己寫的累積時段，
    #  沒寫才用數值判斷（累積值不會往回掉）
    if len(spans) == len(hours) and all(spans):
        cum = spans[-1] == hours[-1]
    else:
        cum = (np.nan_to_num(np.diff(V, axis=1)) >= -0.2).mean() > .99
    C = V if cum else np.cumsum(V, 1)
    return np.concatenate([np.zeros((len(V), 1)), np.maximum.accumulate(C, 1)], 1), bool(cum)


def to_segments(C, hours, init_utc, base_local, nseg=16):
    """累積曲線 → FORMOSA 的 6 小時段（base_local＝今天 00 時臺灣時間）。起報之前、84 小時之後留空。"""
    t = np.array((0,) + tuple(hours), float)
    init = init_utc + timedelta(hours=8)
    out = []
    for k in range(nseg):
        a = (base_local + timedelta(hours=6 * k) - init).total_seconds() / 3600
        b = a + 6
        if a < 0 or b > t[-1]:
            out.append(np.full(len(C), np.nan))
        else:
            f = lambda h: np.array([np.interp(h, t, row) for row in C])
            out.append(f(b) - f(a))
    return np.stack(out, 1)


def fetch(lat, lon, get=None, cache=CACHE, inventory=INVENTORY):
    """回傳 {'init': 起報時間(UTC), 'cum': 各鄉鎮累積曲線}。同一報只抓一次（結果存 cache）。"""
    get = get or http_get()
    R = Reader(get)
    last = parse_head(get(URL.format(HOURS[-1]), 0, HEAD - 1))
    init = last['ref'].isoformat()
    try:
        with open(cache, encoding='utf-8') as f:
            old = json.load(f)
    except Exception:
        old = None
    if old and old.get('init') == init and len(old.get('cum') or []) == len(lat):
        return old
    inv = []
    try:
        r = R.walk(URL.format(HOURS[0]), inv)
    finally:
        if inv and inventory:
            os.makedirs(os.path.dirname(inventory) or '.', exist_ok=True)
            with open(inventory, 'w', encoding='utf-8') as f:
                json.dump({'file': 'M-A0064-006', 'init': init,
                           'cols': ['discipline', 'category', 'number', 'product', 'fcst', 'span', 'packing', 'bits', 'bytes'],
                           'rows': inv}, f, separators=(',', ':'))
    if not r:
        raise Unsupported('006 檔找不到總降水欄位')
    first = R._field(URL.format(HOURS[0]), r)
    with ThreadPoolExecutor(6) as ex:
        rest = list(ex.map(lambda h: R.precip(h, first[0]), HOURS[1:]))
    A = [first] + rest
    if len({a[1]['ref'] for a in A} | {last['ref']}) != 1:
        raise Unsupported('檔案正在更新（各時次起報時間不同），下一輪再抓')
    C, cum = town_curve([a[2] for a in A], HOURS, np.asarray(lat, float), np.asarray(lon, float), first[1]['grid'],
                        [a[1].get('span') for a in A])
    out = {'init': init, 'cumulative': cum, 'cum': [[None if not np.isfinite(v) else round(float(v), 1) for v in r] for r in C]}
    os.makedirs(os.path.dirname(cache) or '.', exist_ok=True)
    with open(cache, 'w', encoding='utf-8') as f:
        json.dump(out, f, separators=(',', ':'))
    return out


def attach(towns, base_local, get=None, cache=CACHE, inventory=INVENTORY):
    """把 qpf_wrf（前 16 段）寫進各鄉鎮。回傳說明文字；任何失敗都只略過這個模式。"""
    try:
        d = fetch([t.get('lat') or np.nan for t in towns], [t.get('lng') or np.nan for t in towns], get, cache, inventory)
        C = np.array([[np.nan if v is None else v for v in r] for r in d['cum']], float)
        S = to_segments(C, HOURS, datetime.fromisoformat(d['init']), base_local)
        for t, r in zip(towns, S):
            t['qpf_wrf'] = [None if not np.isfinite(v) else round(max(0.0, float(v)), 1) for v in r]
        return f"起報 {d['init'][:13]}Z，{int(np.isfinite(S).any(1).sum())} 個鄉鎮、{int(np.isfinite(S).any(0).sum())} 段"
    except Exception as e:
        return f"略過（{type(e).__name__}：{e}）"
