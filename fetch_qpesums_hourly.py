#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
雷達1h QPF 高頻更新腳本（輕量，供 GitHub Actions 每 10 分鐘執行）
抓 F-B0046（未來1h雷達定量降雨預報，~1.4km格點）→ 取各鄉鎮最近格點值 → 寫 radar.json
前端載入時併入。與主腳本 fetch_rainfall.py（6h）分寫不同檔，避免競態。
（原 QPESUMS 觀測補值 O-A0038 已於 2026-07 停用：CWA 該 dataid 改回傳溫度圖，
  opendata 未提供校正後 QPE 雨量網格；無測站鄉鎮改以雨量站聚合＋模式為準。）
"""
import os, json, requests, subprocess, sys, time, re
from datetime import datetime, timezone, timedelta

CWA_API_KEY  = os.environ.get('CWA_API_KEY', '')
BASE_URL     = "https://opendata.cwa.gov.tw/api/v1/rest/datastore"
# 網格「檔案型」產品走 fileapi（datastore 會 404）
QPESUMS_URL  = "https://opendata.cwa.gov.tw/fileapi/v1/opendataapi/O-A0038-001"
# F-B0046 未來1h雷達QPF（每10分更新，走 fileapi）——併入本每小時腳本以提升即時性
FB0046_URL   = "https://opendata.cwa.gov.tw/fileapi/v1/opendataapi/F-B0046-001"
DATA_FILE    = "data.json"
RADAR_FILE   = "radar.json"   # 雷達獨立檔（避免與主腳本搶寫 data.json）
HIST_FILE    = "qpesums_history.json"
TOWNS_FILE   = "all_townships.json"
# ── 逐時雨量快照（解鎖近2h/近3h、降雨無減緩、動態調降、解除/再發布判定）──
#   本腳本每小時第12分執行，是全系統唯一的逐時序列來源。
#   主腳本 fetch_rainfall.py 只讀不寫；兩支各寫各檔，永不搶寫。
HOURLY_FILE   = "rain_hourly.json"
# ── ETR2 官方現值（每 10 分鐘更新，獨立檔）──────────────
#   ETR2 是官方權威現值且每小時都在變，等主排程 6 小時才更新太慢。
#   本腳本本來就在抓水保署站級 STRT，只需再做「逐官方警戒單元→鄉鎮」聚合。
#   寫獨立檔，與 radar.json 同策略：兩支 workflow 各寫各檔，永不搶寫 data.json。
ETR2_FILE     = "etr2_now.json"
ETR2_HIST_FILE = "etr2_history.json"   # 官方 ETR2 逐段歷史（唯一寫入者＝本腳本）
# ── 颱風資料（每小時更新，獨立檔）──────────────────────
#   颱風動態變化快，等主排程 6 小時才更新對應變判讀太慢。
#   ★ 不複製一份解析程式：直接沿用 fetch_rainfall.py 的 fetch_typhoon_track /
#     fetch_typhoon_warning，確保兩處永遠同一套解析邏輯（欄位大小寫、
#     警報單段落結構等都很容易改一邊漏一邊）。
TYPHOON_FILE  = "typhoon_now.json"
# ── 風力歷史（每小時累積，保留 72h）───────────────────
#   ★ CWA 只發布「預報」，不提供過去的風力預報值。
#     要在圖上呈現過去兩天，只能由本系統逐時保存快照自行累積。
WIND_HIST_FILE = "wind_hist.json"
SLOPE_WARN_FILE = "slope_warning_stations.json"
# (縣市, 鄉鎮, 站名) → ETR2(mm)：由 fetch_swcb_hourly 填充，供聚合精準對站
SWCB_BY_LOC = {}
OBS_URL       = "https://opendata.cwa.gov.tw/api/v1/rest/datastore/O-A0002-001"
SWCB_RAIN_URL = "https://246.ardswc.gov.tw/webService/GetDebrisRainData.ashx"
KEEP_SERIES_HOURS = 168   # 保留7日＝官方有效累積雨量的前期降雨時段（α=0.7、7日）
# 網格參數（與 fetch_rainfall.py 保持一致）
QP_LON0, QP_LAT0, QP_D, QP_NX, QP_NY = 118.0, 20.0, 0.0125, 441, 561
KEEP_HOURS   = 50   # 保留50小時（過去48h逐時觀測+24h合成餘裕）


def fetch_grid():
    """
    二段式抓取：
    1. fileapi 取後設資料（dataset.GeoInfo 網格定義 + dataset.Resource.ProductURL）
    2. 下載 ProductURL 實際網格檔（自動判斷 zip/gzip/純文字）
    回傳 values(list) 或 None；同時動態更新網格參數。
    """
    global QP_LON0, QP_LAT0, QP_D, QP_NX, QP_NY
    r = requests.get(QPESUMS_URL, params={'Authorization': CWA_API_KEY,
                                          'downloadType': 'WEB', 'format': 'JSON'}, timeout=90)
    r.raise_for_status()
    raw = r.json()
    ds = raw.get('cwaopendata', {}).get('dataset', {})
    geo = ds.get('GeoInfo', {}) or {}
    res = ds.get('Resource', {}) or {}
    print(f"ObsTime: {json.dumps(ds.get('ObsTime',''), ensure_ascii=False)[:120]}")
    print(f"GeoInfo: {json.dumps(geo, ensure_ascii=False)[:400]}")
    print(f"Resource: {json.dumps(res, ensure_ascii=False)[:300]}")

    # 動態網格參數（GeoInfo 欄位命名有多種變體，逐一嘗試）
    def _num(d, *names):
        for n in names:
            v = d.get(n)
            if v is not None:
                try: return float(v)
                except (ValueError, TypeError): pass
        return None
    lon0 = _num(geo, 'BottomLeftLongitude', 'LowerLeftLongitude', 'MinLongitude')
    lat0 = _num(geo, 'BottomLeftLatitude',  'LowerLeftLatitude',  'MinLatitude')
    dres = _num(geo, 'GridResolution', 'Resolution', 'CellSize')
    nx   = _num(geo, 'GridDimensionX', 'NumberOfColumns', 'Columns', 'Nx')
    ny   = _num(geo, 'GridDimensionY', 'NumberOfRows', 'Rows', 'Ny')
    if lon0 is not None: QP_LON0 = lon0
    if lat0 is not None: QP_LAT0 = lat0
    if dres is not None and dres > 0: QP_D = dres
    if nx: QP_NX = int(nx)
    if ny: QP_NY = int(ny)
    print(f"網格參數: lon0={QP_LON0} lat0={QP_LAT0} d={QP_D} {QP_NX}x{QP_NY}")

    # ── 修復 v6.1：優先嘗試「內嵌網格」（同 fetch_rainfall.py，7/20 ProductURL 事件）──
    def _longest_str(o, best=''):
        if isinstance(o, dict):
            for v in o.values(): best = _longest_str(v, best)
        elif isinstance(o, list):
            for v in o: best = _longest_str(v, best)
        elif isinstance(o, str) and len(o) > len(best):
            best = o
        return best
    blob = _longest_str(ds)
    if blob and len(blob) > 100000:
        vals = []
        for tok in blob.replace(',', ' ').split():
            try: v = float(tok)
            except ValueError: continue
            vals.append(None if v < 0 else v)
        print(f"內嵌網格：{len(vals)} 值（期望 {QP_NX*QP_NY}）")
        if QP_NX*QP_NY*0.9 <= len(vals) <= QP_NX*QP_NY:
            return vals
        if len(vals) > QP_NX*QP_NY:
            return vals[-QP_NX*QP_NY:]

    # ProductURL（可能是 dict / list / 直接字串）
    if isinstance(res, list):
        res = res[0] if res else {}
    url = None
    if isinstance(res, dict):
        url = res.get('ProductURL') or res.get('productUrl') or res.get('uri') or res.get('URI')
    elif isinstance(res, str):
        url = res
    if not url:
        print("找不到 ProductURL")
        return None
    print(f"下載: {url}")

    r2 = requests.get(url, timeout=120)
    r2.raise_for_status()
    data = r2.content
    text = None
    if data[:2] == b'PK':          # zip
        import zipfile, io
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            name = z.namelist()[0]
            print(f"zip 內容: {z.namelist()[:3]}")
            text = z.read(name).decode('utf-8', errors='replace')
    elif data[:2] == b'\x1f\x8b':  # gzip
        import gzip as _gz
        text = _gz.decompress(data).decode('utf-8', errors='replace')
    else:
        text = data.decode('utf-8', errors='replace')
    print(f"內容開頭: {text[:200]!r}")

    # 解析：抓出所有數值（逗號/空白/換行分隔皆可；跳過非數值行）
    vals = []
    for tok in text.replace(',', ' ').split():
        try:
            v = float(tok)
        except ValueError:
            continue
        vals.append(None if v < 0 else v)
    print(f"網格：{len(vals)} 值（期望 {QP_NX*QP_NY}）")
    if len(vals) < QP_NX*QP_NY*0.9:
        return None
    # 若解析出的值比預期多（檔案含座標欄），只取尾端網格段長度
    if len(vals) > QP_NX*QP_NY:
        print(f"  值多於網格數，可能含座標欄——保守起見放棄本次（貼log給開發者調整）")
        return None
    return vals

def grid_at(vals, lat, lng):
    ix = round((lng - QP_LON0) / QP_D)
    iy = round((lat - QP_LAT0) / QP_D)
    if ix < 0 or ix >= QP_NX or iy < 0 or iy >= QP_NY:
        return None
    idx = iy * QP_NX + ix
    return vals[idx] if idx < len(vals) else None


def fetch_radar_qpf_1h(townships):
    """抓 F-B0046 未來1h雷達QPF格點 → 取各鄉鎮最近格點值。
    回傳 (town_vals: {county+township: mm}, datetime_str)；失敗回 ({}, '')。"""
    print("抓取 F-B0046 未來1h雷達定量降雨預報...")
    doc = None
    for attempt in range(3):
        try:
            r = requests.get(FB0046_URL, params={'Authorization': CWA_API_KEY,
                             'downloadType': 'WEB', 'format': 'JSON'}, timeout=60)
            if r.status_code != 200:
                print(f"    HTTP {r.status_code}")
                if attempt < 2: time.sleep(3); continue
                return {}, ''
            doc = json.loads(r.content.decode('utf-8', 'replace'))
            break
        except Exception as e:
            print(f"    失敗（{attempt+1}/3）：{e}")
            if attempt == 2: return {}, ''
            time.sleep(3)
    if doc is None:
        return {}, ''
    try:
        root = doc.get('cwaopendata', doc)
        ds = root.get('dataset') or root.get('Dataset') or {}
        info = ds.get('datasetInfo') or ds.get('DatasetInfo') or {}
        ps = info.get('parameterSet') or info.get('ParameterSet') or {}
        lon0 = float(ps.get('StartPointLongitude', 118.0))
        lat0 = float(ps.get('StartPointLatitude', 20.0))
        res  = float(ps.get('GridResolution', 0.0125))
        nx   = int(ps.get('GridDimensionX', 441))
        ny   = int(ps.get('GridDimensionY', 561))
        dtstr = ps.get('DateTime', '')
        conts = ds.get('contents') or ds.get('Contents') or {}
        content = conts.get('content') or conts.get('Content') or ''
        if isinstance(content, dict):
            content = content.get('#text') or content.get('ContentText') or ''
        nums = re.findall(r'-?\d+\.?\d*[Ee][+-]?\d+', str(content))
        vals = [float(x) for x in nums]
        if len(vals) < nx*ny*0.5:
            print(f"    格點數異常：{len(vals)}（期望 {nx*ny}）"); return {}, dtstr
        gl0 = lon0 - res/2
        gb0 = lat0 - res/2
        town_vals = {}
        for t in townships:
            lat = t.get('lat'); lng = t.get('lng')
            if lat is None or lng is None: continue
            gx = round((lng - gl0) / res)
            gy = round((lat - gb0) / res)
            if 0 <= gx < nx and 0 <= gy < ny:
                v = vals[gy*nx + gx]
                town_vals[f"{t['county']}{t['township']}"] = round(v, 1) if v >= 0 else None
        n_rain = sum(1 for v in town_vals.values() if v and v > 0)
        print(f"    雷達QPF：{len(town_vals)} 鄉鎮取值，{n_rain} 個有雨（時間 {dtstr}）")
        return town_vals, dtstr
    except Exception as e:
        print(f"    解析失敗：{e}"); return {}, ''


# ══════════════════════════════════════════════════════════
#  逐時雨量快照
#    必須同時抓 CWA 與水保署兩個來源：官方代表站有一批是自建站
#    （s水保/w水利/f林保/sr石門/fr翡翠），氣象署 opendata 沒有它們的即時雨量。
#    只抓 CWA 會讓那批站的時序永遠是洞，解除判定就會失真。
# ══════════════════════════════════════════════════════════
def _stn_key(n):
    """站名正規化：去尾端機關代碼字母、再去尾端 (數字) 或 空白數字。
    與 fetch_rainfall.py / landslide_warning_stations.json 保持一致。"""
    import unicodedata
    s = unicodedata.normalize('NFKC', (n or '')).strip()
    prev = None
    while prev != s:
        prev = s
        s = re.sub(r'[A-Za-z]+$', '', s).strip()
        s = re.sub(r'\(\s*\d+\s*\)$', '', s).strip()
        s = re.sub(r'\s+\d+$', '', s).strip()
    return s


SAME_PLACE_KM = 2.0      # 同名而且在這個距離內＝同一地點（不同機關各設一站），沿用站名；更遠就是不同的站


def split_same_name(rows):
    """[(站名, 站號, 緯度, 經度, 值)] → {鍵: 值}。

    ★ 2026-12-25 根因修正：原本一律以站名為鍵，全臺有 24 組同名、不同地點的測站（信義：臺北市／南投縣，
      復興：桃園市／高雄市，梅山：嘉義縣／高雄市……），後面那一站會蓋掉前面那一站，
      約 90 條潛勢溪流的近 1–3 小時雨量因此可能取到別的縣市。
      這些站改用兩個鍵各存一份：站號（測站清單對站用）、「站名|緯度,經度」（潛勢溪流依位置取最近的）。"""
    by = {}
    for nm, sid, la, lo, v in rows:
        by.setdefault(nm, []).append((sid, la, lo, v))
    out = {}
    for nm, x in by.items():
        pos = [(a, b) for _, a, b, _ in x if a is not None and b is not None]
        far = any(((a - c) * 110.8) ** 2 + ((b - d) * 102.0) ** 2 > SAME_PLACE_KM ** 2 for a, b in pos for c, d in pos)
        if not far:
            out[nm] = x[-1][3]
            continue
        for sid, la, lo, v in x:
            if sid:
                out[sid] = v
            if la is not None and lo is not None:
                out[f'{_stn_key(nm)}|{la:.3f},{lo:.3f}'] = v
    return out


def _latlng(st):
    """測站 WGS84 座標；沒有就回 (None, None)。"""
    for c in ((st.get('GeoInfo') or {}).get('Coordinates') or []):
        if str(c.get('CoordinateName', '')).upper() == 'WGS84':
            try:
                return float(c['StationLatitude']), float(c['StationLongitude'])
            except (KeyError, TypeError, ValueError):
                break
    return None, None


OBS_NOW = {}


def fetch_cwa_hourly():
    """CWA O-A0002：取各站 Past1hr（與 Now/3h/24h 供交叉檢查）。
    回傳 {站名: {'r1':mm,'r3':mm,'r24':mm,'now':mm}}；失敗回 {}。"""
    print("抓取 CWA 觀測站時雨量（O-A0002）...")
    for attempt in range(3):
        try:
            r = requests.get(OBS_URL, params={'Authorization': CWA_API_KEY, 'format': 'JSON'},
                             timeout=90)
            if r.status_code != 200:
                print(f"    HTTP {r.status_code}")
                if attempt < 2: time.sleep(3); continue
                return {}
            doc = json.loads(r.content.decode('utf-8', 'replace'))
            break
        except Exception as e:
            print(f"    失敗（{attempt+1}/3）：{e}")
            if attempt == 2: return {}
            time.sleep(3)
    # ★ O-A0002 的 RainfallElement 值是**嵌套**在 'Precipitation' 下，且鍵名大小寫不一致
    #   （Past6Hr 大寫 H、Past24hr 小寫 h）。早期版本寫 float(el.get(k)) 直接對 dict
    #   取 float → 每一站都是 None → cwa 桶全空 → r1h/r2h/r3h 永遠算不出來。
    #   本函式與 fetch_rainfall.py 的 gp() 行為必須一致。
    def gp(el, key):
        for k in (key, key.replace('hr', 'Hr'), key.replace('Hr', 'hr')):
            node = el.get(k)
            if isinstance(node, dict):
                v = node.get('Precipitation')
            else:
                v = node          # 萬一哪天 CWA 改成直接給值也吃得下
            if v is None:
                continue
            try:
                f = float(v)
            except (TypeError, ValueError):
                continue
            #  官方定義：-98＝連續 6 小時無降水 → 0；-99＝缺值或異常 → 沒有資料（X、T 等非數值已在上面跳過）
            return 0.0 if round(f) in (-98, -998) else None if f < -90 else max(0.0, f)
        return None
    out, rows = {}, []
    try:
        for st in doc.get('records', {}).get('Station', []) or []:
            nm = (st.get('StationName') or '').strip()
            if not nm: continue
            el = st.get('RainfallElement', {}) or {}
            rows.append((nm, (st.get('StationId') or '').strip(), *_latlng(st),
                         {'r1': gp(el, 'Past1hr'), 'r3': gp(el, 'Past3hr'),
                          'r6': gp(el, 'Past6hr'), 'r10': gp(el, 'Past10Min'),
                          'r24': gp(el, 'Past24hr'), 'now': gp(el, 'Now')}))
        out = split_same_name(rows)
        OBS_NOW.clear()
        OBS_NOW.update({r[1]: r[4] for r in rows if r[1]})          # 道路預警用：站號 → 官方 10 分鐘、1、3、6、24 小時雨量
    except Exception as e:
        print(f"    解析失敗：{e}"); return {}
    n_val = sum(1 for v in out.values() if v['r1'] is not None)
    n1 = sum(1 for v in out.values() if v['r1'])
    print(f"    {len(out)} 站，有時雨量值：{n_val} 站，時雨量>0：{n1} 站")
    if out and n_val == 0:
        print("    ★ 警告：所有站的 Past1hr 都取不到值——欄位結構可能改變，請貼 log 檢查")
    return out


def fetch_swcb_hourly():
    """水保署土石流參考雨量站 API：取 STRT 並換算為 ETR2(mm)。

    ★★ STRT **直接就是有效累積雨量（毫米）**，切勿做任何比例換算。
       實測佐證：曾誤乘 AlertValue，全臺 ETR2% 變成數千至上萬
       （宜蘭南澳 13163%），恰為放大約警戒值倍數，證明原值即為毫米。
    回傳 {站名: ETR2(mm)}；失敗回 {}。"""
    print("抓取水保署參考雨量站 ETR2...")
    for attempt in range(3):
        try:
            r = requests.get(SWCB_RAIN_URL, timeout=60)
            if r.status_code != 200:
                print(f"    HTTP {r.status_code}")
                if attempt < 2: time.sleep(3); continue
                return {}
            data = json.loads(r.content.decode('utf-8', 'replace'))
            break
        except Exception as e:
            print(f"    失敗（{attempt+1}/3）：{e}")
            if attempt == 2: return {}
            time.sleep(3)
    if not isinstance(data, list): return {}
    # ★ 2026-11-12：欄位讀取與 API 停住偵測跟主腳本共用同一套規則（不另立一套）。
    #   同義欄位值不同 → 不採用；整份站值連續 150 分鐘不變 → 判定停住、本輪當作失敗，
    #   etr2_now.json 不會被舊值覆寫。狀態檔用本流程專屬的 swcb_state_qpe.json。
    try:
        import fetch_rainfall as FR
        pick = FR._row_pick
        _stale, _msg = FR.swcb_rain_is_stale(data, state_file='swcb_state_qpe.json')
        print(f"    {_msg}")
        if _stale:
            return {}
    except Exception as e:
        FR = None
        print(f"    無法匯入 fetch_rainfall 的共用規則（停住偵測略過）：{e}")
        pick = lambda row, *n: next((row.get(k) for k in n if row.get(k) not in (None, '')), None)
    # ★★ 以 STID（測站唯一代號）為主鍵，站名僅作備援。
    #   全臺有同名不同站的情形，例如「武陵」：
    #     臺中和平 STID=A0F010（STRT 33.7，警戒值350）
    #     臺東延平 STID=01S130（STRT 162 ，警戒值450）
    #   舊版以站名為鍵，臺東的值覆蓋臺中，使和平區 ETR2 憑空放大數倍
    #   （官網 51mm/14%，本系統卻顯示 305mm/87%）。
    #   STRT 本身即為有效累積雨量（毫米），不需任何比例換算。
    by_id, by_name, name_ids = {}, {}, {}
    for row in data:
        if not isinstance(row, dict): continue
        for ik, nk, vk in (('STID1', 'STName1', 'STRT1'), ('STID2', 'STName2', 'STRT2')):
            nm = (pick(row, nk) or '').strip()
            sid = (pick(row, ik) or '').strip()
            try: v = float(pick(row, vk))
            except (TypeError, ValueError): continue
            if not nm and not sid: continue
            if sid: by_id[sid] = v
            if nm:
                name_ids.setdefault(nm, set()).add(sid or nm)
                by_name[nm] = v
    # ★ 地理索引：(縣市, 鄉鎮, 站名) → 值。
    #   警戒表只有站名沒有 STID，故聚合時以「該鄉鎮自己的那筆」為準，
    #   同名站便由地理位置自然區分（臺中武陵 vs 臺東武陵）。
    global SWCB_BY_LOC
    SWCB_BY_LOC = {}
    for row in data:
        if not isinstance(row, dict): continue
        cty = (pick(row, 'County', 'CountyName') or '').strip()
        twn = (pick(row, 'Town', 'TownName', 'Township') or '').strip()
        if not cty or not twn: continue
        for nk, vk in (('STName1', 'STRT1'), ('STName2', 'STRT2')):
            nm = (pick(row, nk) or '').strip()
            try: v = float(pick(row, vk))
            except (TypeError, ValueError): continue
            if nm: SWCB_BY_LOC[(cty, twn, nm)] = v

    out, clash = {}, {}
    out.update(by_id)                       # STID 鍵（權威）
    # 站名鍵：僅在該名稱全臺對應唯一 STID 時才建立，避免跨縣市覆蓋
    n_amb = 0
    for nm, ids in name_ids.items():
        if len(ids) > 1:
            n_amb += 1
            clash[nm] = tuple(sorted(ids))[:2]
            continue
        out[nm] = by_name[nm]
    # ★ 正規化鍵只在「不會撞名」時才建立。
    #   全臺有 6 組站去尾字母後同名但屬不同機關、不同地點：
    #     武陵/武陵w、關山/關山w、南庄/南庄w、外大坪/外大坪w、寒溪/寒溪s、雙溪/雙溪tp
    #   舊版無條件 setdefault(_stn_key(nm), v)，使兩站塌成同一鍵，
    #   對站時可能取到「另一個同名站」的 ETR2 —— 臺中和平區（武陵）即因此
    #   出現本系統破百、水保署官網個位數的重大落差。
    norm_owner = {}
    for nm in list(by_name.keys()):
        if nm not in out: continue          # 同名多站者已排除，不建正規化鍵
        k = _stn_key(nm)
        if k == nm or not k: continue
        norm_owner.setdefault(k, set()).add(nm)
    n_norm = 0
    for k, owners in norm_owner.items():
        if k in out: continue                 # 正規化名本身就是一個實際站名 → 不可覆蓋
        if len(owners) > 1: continue          # ★ 撞名 → 不建立正規化鍵，寧可對不到也不可對錯
        out[k] = out[next(iter(owners))]; n_norm += 1
    skipped = sum(1 for k, o in norm_owner.items() if len(o) > 1 or k in out)
    if FR: FR._report_row_conflicts('水保署參考雨量站（10 分鐘流程）')
    print(f"    {len(out)} 個站名鍵（正規化鍵 {n_norm} 個，"
          f"因撞名或與實際站名衝突而略過 {skipped} 個）")
    if clash:
        print(f"    ⚠ {n_amb} 個站名對應多個 STID（已改用 STID 區分，不建站名鍵）："
              + "、".join(f"{k}{list(v)}" for k, v in list(clash.items())[:4]))
    # ★ 退步偵測：2026-08-27 全臺稽核實測共 30 個同名多站。
    #   若本次偵測數明顯偏低，代表 STID 解析或對站邏輯出了問題
    #   （例如 API 欄位改名導致 STID 讀不到，退回站名對站 → 又會互相覆蓋）。
    if data and n_amb < 20:
        print(f"    ★ 警告：僅偵測到 {n_amb} 個同名多站（實測基準為 30 個）。"
              "STID 可能未正確讀取，對站結果恐失真，請檢查 API 欄位。")
    return out



def write_etr2_now(swcb, now_tpe):
    """由站級 ETR2 聚合成「鄉鎮→官方現值」，寫 etr2_now.json。

    聚合方式與 fetch_rainfall.py 的 agg_obs 一致（勿另立一套）：
      逐官方警戒單元取其代表站的 ETR2，單元百分比 = ETR2 / 該單元警戒值，
      鄉鎮值取「百分比最高」的那個單元（最保守，不漏報）。
    對站順序：原名 → 正規化名 → _stn_key 正規化。
    """
    if not swcb:
        print("    無站級 ETR2，跳過 etr2_now.json")
        return
    if not os.path.exists(SLOPE_WARN_FILE):
        print(f"    找不到 {SLOPE_WARN_FILE}，無法聚合鄉鎮 ETR2（跳過）")
        return
    try:
        with open(SLOPE_WARN_FILE, encoding='utf-8') as f:
            tw = json.load(f).get('townships', {})
    except Exception as e:
        print(f"    {SLOPE_WARN_FILE} 讀取失敗：{e}")
        return

    out, n_miss = {}, 0
    for town, regions in tw.items():
        best = None
        for r in regions:
            alert = r.get('alert')
            if not alert or alert <= 0:
                continue
            v = None
            # ★ 先用 (縣市,鄉鎮,站名) 精準對站——同名站由地理位置區分，
            #   避免臺東「武陵」的值被套用到臺中和平區的「武陵」。
            for nm in (r.get('station'), r.get('station_norm')):
                if nm and (town[:3], town[3:], nm) in SWCB_BY_LOC:
                    v = SWCB_BY_LOC[(town[:3], town[3:], nm)]
                    break
            if v is None:
                for nm in (r.get('station'), r.get('station_norm'),
                           _stn_key(r.get('station') or '')):
                    if nm and nm in swcb:
                        v = swcb[nm]
                        break
            if v is None:
                continue
            pct = v / alert
            if best is None or pct > best['pct']:
                best = {'etr2': round(v, 1), 'alert': alert, 'pct': round(pct, 4),
                        'station': r.get('station', ''), 'unit': r.get('village', '')}
        if best:
            out[town] = best
        else:
            n_miss += 1

    # ★ 量級防呆：ETR2% 理論上極少超過 300%（達 100% 即發布紅色警戒）。
    #   曾因誤把 STRT 當比值再乘警戒值，全臺變成數千至上萬 %，
    #   而該錯誤在單站數值上不易察覺。此處主動攔下並拒寫，避免污染前端。
    _over = {k: round(v['pct']*100) for k, v in out.items() if v['pct'] > 3.0}
    if _over:
        top = sorted(_over.items(), key=lambda kv: -kv[1])[:5]
        print(f"    ★ 異常：{len(_over)} 個鄉鎮 ETR2% 超過 300%（"
              + "、".join(f"{k} {v}%" for k, v in top) + "）")
        if len(_over) > max(5, len(out) * 0.2):
            print("    ★★ 逾兩成鄉鎮異常，判定為單位或換算錯誤，不寫入 "
                  f"{ETR2_FILE}（保留前一份，避免污染前端）")
            return

    payload = {'updated': now_tpe.strftime('%Y-%m-%dT%H:%M'),
               'src': SWCB_RAIN_URL, 'townships': out, 'n': len(out)}
    # ★★ 2026-10-06：官方 ETR2 歷史由這裡維護（每 10 分鐘一次，粒度最細），
    #   fetch_rainfall.py 只讀不寫 —— 一個寫入者，不會兩邊打架。
    #   為什麼要有歷史：前端「過去幾天的 ETR2%」原本用我們的逐日觀測回推，
    #   但官方 ETR2 的代表站未必在我們的觀測集合裡，回推必然失真；
    #   而把落差攤回過去會憑空生出雨量（曾顯示 107%）。
    #   過去的官方值我們本來就抓得到，存下來就好，不要重建。
    try:
        _ver = 2        # 聚合規則變更時 +1，舊歷史整份作廢
        _h = {}
        if os.path.exists(ETR2_HIST_FILE):
            try:
                with open(ETR2_HIST_FILE, encoding='utf-8') as f: _raw = json.load(f)
                if _raw.get('_ver') == _ver:
                    _h = {k: v for k, v in _raw.items() if not k.startswith('_')}
                else:
                    print(f"    ETR2 歷史版本不符，整份重建")
            except Exception:
                _h = {}
        # 以 6 小時段為鍵（與前端段索引一致），同段內取最後一次
        _dt = now_tpe.replace(tzinfo=None)
        _k = _dt.replace(hour=(_dt.hour // 6) * 6, minute=0, second=0,
                         microsecond=0).strftime('%Y-%m-%dT%H')
        for _t, _v in out.items():
            _h.setdefault(_t, {})[_k] = _v['etr2']
        _cut = (_dt - timedelta(days=10)).strftime('%Y-%m-%dT%H')
        for _t in list(_h):
            _h[_t] = {d: x for d, x in _h[_t].items() if d > _cut}
            if not _h[_t]: del _h[_t]
        _sv = dict(_h); _sv['_ver'] = _ver
        with open(ETR2_HIST_FILE, 'w', encoding='utf-8') as f:
            json.dump(_sv, f, ensure_ascii=False, separators=(',', ':'))
        _cov = sum(1 for t in _h if len(_h[t]) >= 8)
        print(f"    已寫 {ETR2_HIST_FILE}：{len(_h)} 鄉鎮"
              f"（{_cov} 個涵蓋 ≥2 天）")
    except Exception as _e:
        print(f"    ETR2 歷史寫入失敗（不影響本輪）：{_e}")

    with open(ETR2_FILE, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))
    top = sorted(out.items(), key=lambda kv: -kv[1]['pct'])[:3]
    print(f"    已寫 {ETR2_FILE}：{len(out)} 鄉鎮有官方 ETR2"
          + (f"、{n_miss} 鄉鎮對不到代表站" if n_miss else "")
          + ("｜最高：" + "、".join(f"{k} {v['pct']*100:.0f}%" for k, v in top) if top else ""))


ENV_HIST_FILE = "env_hist.json"     # 氣溫與浪高的歷史快照


def update_env_history(now_tpe):
    """把當前的氣溫與浪高預報存成歷史快照，供圖表呈現過去兩天。

    ★ 為何需要：與風力同理 —— CWA 只提供未來預報，沒有「過去的預報」查詢。
      先前只做了風力，氣溫與浪高圖因此只有「現在」之後的線段，
      過去段整片空白，與風力圖不一致。
    結構：{"hours": {"2026-09-01T19": {"南投縣仁愛鄉": {"t":26.0},
                                       "宜蘭縣蘇澳鎮": {"wave":1.5,"dir":60,"period":9}}}}
    """
    if not os.path.exists("data.json"):
        print("    找不到 data.json，跳過氣溫/浪高歷史")
        return
    try:
        with open("data.json", encoding='utf-8') as f:
            d = json.load(f)
    except Exception as e:
        print(f"    data.json 讀取失敗：{e}")
        return

    tf = d.get('temp_fcst') or {}
    vf = d.get('wave_fcst') or {}
    if not tf and not vf:
        print("    data.json 無 temp_fcst／wave_fcst，跳過")
        return

    hist = {'hours': {}}
    if os.path.exists(ENV_HIST_FILE):
        try:
            with open(ENV_HIST_FILE, encoding='utf-8') as f:
                hist = json.load(f) or {'hours': {}}
        except Exception:
            hist = {'hours': {}}
    hist.setdefault('hours', {})

    hkey = now_tpe.strftime('%Y-%m-%dT%H')
    now_iso = now_tpe.isoformat()

    def _seg_at(segs):
        """取涵蓋「現在」的那一段；沒有就取最接近的前一段。"""
        best = None
        for sg in segs or []:
            st, en = sg.get('start') or '', sg.get('end') or ''
            if st <= now_iso <= en:
                return sg
            if st <= now_iso:
                best = sg
        return best

    snap = {}
    for cty, towns in tf.items():
        for twn, segs in (towns or {}).items():
            sg = _seg_at(segs)
            if not sg:
                continue
            v = sg.get('t')
            if v is None and sg.get('tmax') is not None and sg.get('tmin') is not None:
                v = (sg['tmax'] + sg['tmin']) / 2
            if v is not None:
                snap.setdefault(cty + twn, {})['t'] = round(float(v), 1)
    # 浪高的鍵已是「縣市+鄉鎮」
    for key, segs in vf.items():
        sg = _seg_at(segs)
        if not sg or sg.get('wave') is None:
            continue
        rec = snap.setdefault(key, {})
        rec['wave'] = sg['wave']
        if sg.get('dir') is not None:    rec['dir'] = sg['dir']
        if sg.get('period') is not None: rec['period'] = sg['period']

    if not snap and not hist['hours'].get(hkey):
        print("    本時無可存的氣溫/浪高值")
        return
    #  ★★ 2026-10-09：同一小時必須「逐欄合併」，不可整包覆寫。
    #    與 rain_hourly 的事故同一類：本輪只抓到部分欄位時，
    #    整包覆寫會把前一輪已經抓到的值洗掉；而這些歷史檔每 10 分鐘寫一次，
    #    一小時有 6 次機會，任何一次部分失敗都不該讓該小時倒退。
    _prev = hist['hours'].get(hkey) or {}
    for _k, _v in list(snap.items()):
        _m = dict(_prev.get(_k) or {}); _m.update(_v); snap[_k] = _m
    for _k, _v in _prev.items():
        if _k not in snap: snap[_k] = _v
    hist['hours'][hkey] = snap

    # 滾動保留 72 小時
    cut = (now_tpe - timedelta(hours=72)).strftime('%Y-%m-%dT%H')
    hist['hours'] = {k: v for k, v in hist['hours'].items() if k >= cut}
    hist['updated'] = now_tpe.isoformat()
    try:
        with open(ENV_HIST_FILE, 'w', encoding='utf-8') as f:
            json.dump(hist, f, ensure_ascii=False, separators=(',', ':'))
        n_t = sum(1 for v in snap.values() if 't' in v)
        n_w = sum(1 for v in snap.values() if 'wave' in v)
        print(f"    已寫 {ENV_HIST_FILE}：氣溫 {n_t} 鄉鎮、浪高 {n_w} 鄉鎮、"
              f"序列 {len(hist['hours'])} 小時")
    except Exception as e:
        print(f"    {ENV_HIST_FILE} 寫入失敗：{e}")


def update_wind_history(now_tpe):
    """把 data.json 內的當前風力預報存成歷史快照，供圖表呈現過去兩天。

    ★ 為何需要：CWA 只給未來預報，沒有「過去的風力預報」查詢。
      故每小時取當前時刻對應的那筆預報值存檔，滾動保留 72 小時。
    結構：{"hours": {"2026-08-30T12": {"南投縣仁愛鄉": {"ws":12,"bf":6}}}, "updated": ...}
    """
    if not os.path.exists("data.json"):
        print("    找不到 data.json，跳過風力歷史")
        return
    try:
        with open("data.json", encoding='utf-8') as f:
            d = json.load(f)
    except Exception as e:
        print(f"    data.json 讀取失敗：{e}")
        return
    wf = d.get('wind_fcst') or {}
    if not wf:
        print("    data.json 無 wind_fcst，跳過風力歷史")
        return

    hist = {'hours': {}}
    if os.path.exists(WIND_HIST_FILE):
        try:
            with open(WIND_HIST_FILE, encoding='utf-8') as f:
                hist = json.load(f) or {'hours': {}}
        except Exception:
            hist = {'hours': {}}
    hist.setdefault('hours', {})

    hkey = now_tpe.strftime('%Y-%m-%dT%H')
    now_iso = now_tpe.isoformat()
    snap = {}
    for cty, towns in wf.items():
        for twn, segs in (towns or {}).items():
            # 取涵蓋「現在」的那一段；沒有就取最接近的前一段
            best = None
            for sg in segs or []:
                st, en = sg.get('start') or '', sg.get('end') or ''
                if st <= now_iso <= en: best = sg; break
                if st <= now_iso: best = sg
            if not best: continue
            rec = {}
            if best.get('ws') is not None: rec['ws'] = best['ws']
            if best.get('bf') is not None: rec['bf'] = best['bf']
            if rec: snap[cty + twn] = rec
    if not snap and not hist['hours'].get(hkey):
        print("    本時無可存的風力值")
        return
    #  ★★ 2026-10-09：同一小時必須「逐欄合併」，不可整包覆寫。
    #    與 rain_hourly 的事故同一類：本輪只抓到部分欄位時，
    #    整包覆寫會把前一輪已經抓到的值洗掉；而這些歷史檔每 10 分鐘寫一次，
    #    一小時有 6 次機會，任何一次部分失敗都不該讓該小時倒退。
    _prev = hist['hours'].get(hkey) or {}
    for _k, _v in list(snap.items()):
        _m = dict(_prev.get(_k) or {}); _m.update(_v); snap[_k] = _m
    for _k, _v in _prev.items():
        if _k not in snap: snap[_k] = _v
    hist['hours'][hkey] = snap

    # 滾動保留 72 小時
    cutoff = (now_tpe - timedelta(hours=72)).strftime('%Y-%m-%dT%H')
    hist['hours'] = {k: v for k, v in hist['hours'].items() if k >= cutoff}
    hist['updated'] = now_tpe.strftime('%Y-%m-%dT%H:%M')
    with open(WIND_HIST_FILE, 'w', encoding='utf-8') as f:
        json.dump(hist, f, ensure_ascii=False, separators=(',', ':'))
    print(f"    已寫 {WIND_HIST_FILE}：{len(snap)} 鄉鎮、"
          f"序列 {len(hist['hours'])} 小時")


def write_typhoon_now(now_tpe):
    """每小時更新颱風路徑與警報單，寫 typhoon_now.json。

    直接呼叫主腳本的解析函式，避免兩份實作分歧。
    主腳本匯入失敗時（例如檔案不在同目錄）僅印警告並跳過，不影響雨量流程。
    """
    try:
        import fetch_rainfall as FR
    except Exception as e:
        print(f"    無法匯入 fetch_rainfall（跳過颱風更新）：{e}")
        return
    try:
        track = FR.fetch_typhoon_track()
    except Exception as e:
        print(f"    颱風路徑抓取失敗：{e}"); track = None
    try:
        warn = FR.fetch_typhoon_warning()
    except Exception as e:
        print(f"    颱風警報單抓取失敗：{e}"); warn = None

    # ★ 兩者皆失敗才跳過；只有一項失敗仍寫入另一項，並保留前一份的失敗項，
    #   避免「暫時抓不到」讓畫面上的颱風整個消失。
    if track is None and warn is None:
        print("    颱風資料兩項皆失敗，保留前一份 typhoon_now.json")
        return
    prev = {}
    if os.path.exists(TYPHOON_FILE):
        try:
            with open(TYPHOON_FILE, encoding='utf-8') as f:
                prev = json.load(f) or {}
        except Exception:
            prev = {}
    if track is None: track = prev.get('typhoon_track') or []
    if warn  is None: warn  = prev.get('typhoon_warn') or []

    payload = {'updated': now_tpe.strftime('%Y-%m-%dT%H:%M'),
               'typhoon_track': track, 'typhoon_warn': warn}
    with open(TYPHOON_FILE, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))
    names = "、".join((t.get('name_zh') or t.get('name_en') or
                      (f"TD{t.get('td_no')}" if t.get('td_no') else '未命名'))
                     for t in track) or '無'
    print(f"    已寫 {TYPHOON_FILE}：{len(track)} 個系統（{names}）、"
          f"{len(warn)} 份警報單")


#  ★★ 2026-10-09：逐時版的 ETR2 自算已移除。
#    它需要 168 小時逐時雨量、每日覆蓋 ≥90%，但實跑的序列只有 34 小時、
#    缺格 130（10 分鐘排程常被跳過）—— 那個條件從部署以來一次都沒成立，
#    log 的「自算 vs 官方：無共同站可比對」就是證據。
#    正確的作法在 fetch_rainfall.calc_etr2_at()：官方公式要的是**日雨量**，
#    而 obs_history.json 保留 16 天逐站日雨量、由主排程可靠維護。
#    逐時資料只在「當日累積到某時刻」這一項才有加值，不是必要條件。
#    一個計算只留一份實作，放在資料取得得到的那一端。


def update_hourly_series(now_tpe):
    """把本小時的 CWA 時雨量與水保署 ETR2 併入 rain_hourly.json 滾動序列。

    結構（刻意用「時戳→站→值」而非「站→時戳」，缺跑的整個小時一眼可辨）：
      {"updated": "2026-08-08T14:12",
       "hours": ["2026-08-08T13", ...],            ← 升冪，最多 168 筆
       "cwa":  {"2026-08-08T13": {"六龜": 12.5, ...}},   ← Past1hr
       "swcb": {"2026-08-08T13": {"六龜": 431.2, ...}}}  ← STRT(ETR2)

    絕不覆寫既有小時（該小時已寫過就跳過），避免同小時重跑污染序列。
    """
    hour_key = now_tpe.strftime('%Y-%m-%dT%H')
    ser = {'updated': '', 'hours': [], 'cwa': {}, 'swcb': {}}
    if os.path.exists(HOURLY_FILE):
        try:
            with open(HOURLY_FILE, encoding='utf-8') as f:
                old = json.load(f)
            if isinstance(old, dict) and 'hours' in old:
                ser = old
                ser.setdefault('cwa', {}); ser.setdefault('swcb', {})
        except Exception as e:
            print(f"    既有 {HOURLY_FILE} 讀取失敗，重建序列：{e}")

    # ★★ 2026-10-09 根本修正：兩個來源必須**各自**判定成敗、各自補寫。
    #
    #   原本的邏輯有兩層缺陷，合起來造成「時雨量有、ETR2 空白」：
    #     (1) `if not cwa and not swcb` —— 只有兩個都失敗才算失敗。
    #         水保署 API 單獨失敗時，仍會寫入 ser['swcb'][hour_key] = {}，
    #         把「抓不到」記錄成「這小時沒有 ETR2」。
    #     (2) `if hour_key in ser['hours']: 不覆寫` —— 整個小時直接跳過。
    #         腳本每 10 分鐘跑一次，一小時有 6 次機會，但第一次跑若水保署失敗，
    #         後面 5 次全部因為「已存在」而不再嘗試 → 那一小時永久沒有 ETR2。
    #
    #   新規則：
    #     - 已經有值的來源不重抓、不覆寫（保留原本「不污染同小時」的用意）
    #     - 缺的來源每一輪都重試，直到該小時被修剪掉為止
    #     - 抓不到就讓鍵不存在，絕不寫空字典（空字典會被下游當成「查過，沒有」）
    _hc = ser['cwa'].get(hour_key)
    _hs = ser['swcb'].get(hour_key)
    need_cwa  = not (isinstance(_hc, dict) and _hc)
    need_swcb = not (isinstance(_hs, dict) and _hs)
    if not need_cwa and not need_swcb:
        print(f"    {hour_key} 兩個來源都已寫入 → 不重抓")
    else:
        if not need_cwa or not need_swcb:
            print(f"    {hour_key} 補抓缺漏來源："
                  f"{'CWA時雨量 ' if need_cwa else ''}{'水保署ETR2' if need_swcb else ''}")
        cwa  = fetch_cwa_hourly()  if need_cwa  else {}
        swcb = fetch_swcb_hourly() if need_swcb else {}
        wrote = []
        if need_cwa:
            _row = {k: v['r1'] for k, v in cwa.items() if v.get('r1') is not None}
            if _row:
                ser['cwa'][hour_key] = _row; wrote.append(f'CWA {len(_row)} 站')
            else:
                ser['cwa'].pop(hour_key, None)      # 不留空字典，下一輪再試
        if need_swcb:
            if swcb:
                ser['swcb'][hour_key] = swcb; wrote.append(f'水保署 {len(swcb)} 站')
                # 同一次 API 結果順便產出鄉鎮級官方 ETR2 現值（不另外發請求）
                write_etr2_now(swcb, now_tpe)
            else:
                ser['swcb'].pop(hour_key, None)     # 不留空字典，下一輪再試
        if wrote:
            ser['hours'] = sorted(set(ser['hours']) | {hour_key})
            print(f"    本輪寫入：{'、'.join(wrote)}")
        # 仍然缺的來源要講出來，不能靜悄悄
        _still = []
        if not ser['cwa'].get(hour_key):  _still.append('CWA時雨量')
        if not ser['swcb'].get(hour_key): _still.append('水保署ETR2')
        if _still:
            print(f"    ⚠ {hour_key} 仍缺：{'、'.join(_still)}"
                  f"（本小時後續每 10 分鐘會再試）")

    # 修剪：只留最近 KEEP_SERIES_HOURS 小時
    cutoff = (now_tpe - timedelta(hours=KEEP_SERIES_HOURS)).strftime('%Y-%m-%dT%H')
    keep = [h for h in ser['hours'] if h >= cutoff]
    dropped = len(ser['hours']) - len(keep)
    ser['hours'] = keep
    for bucket in ('cwa', 'swcb'):
        if bucket in ser:
            ser[bucket] = {h: v for h, v in ser[bucket].items() if h in keep}
    ser['updated'] = now_tpe.strftime('%Y-%m-%dT%H:%M')
    ser['keep_hours'] = KEEP_SERIES_HOURS

    # 完整度：判定端據此決定「資料不足」而非「未達標」
    span = len(keep)
    expected = min(span, KEEP_SERIES_HOURS)
    gaps = []
    if keep:
        t = datetime.strptime(keep[0], '%Y-%m-%dT%H')
        end = datetime.strptime(keep[-1], '%Y-%m-%dT%H')
        have = set(keep)
        while t <= end:
            k = t.strftime('%Y-%m-%dT%H')
            if k not in have: gaps.append(k)
            t += timedelta(hours=1)
    ser['gaps'] = gaps[-48:]          # 只留最近的缺格清單，避免無限長
    ser['gap_count'] = len(gaps)

    with open(HOURLY_FILE, 'w', encoding='utf-8') as f:
        json.dump(ser, f, ensure_ascii=False, separators=(',', ':'))
    sz = os.path.getsize(HOURLY_FILE) // 1024
    print(f"    已寫 {HOURLY_FILE}：{span} 小時序列（清除{dropped}筆過期），"
          f"缺格 {len(gaps)} 小時，{sz}KB")
    if span < 12:
        print(f"    ⚠ 暖機中（{span}/12h）：解除判定需12h、自算ETR2需168h，"
              f"未達前判定端會回『資料不足』而非『未達解除標準』")


def write_formosa_now(now_tpe, out_file='formosa_now.json'):
    """逐時實測的鄉鎮序列（rain_town.json），以及 0–6 小時的觀測接管（formosa_now.json）：
    已過的小時用測站實測、接下來 1 小時用雷達、其餘用融合預報。

    ★ 2026-12-25 起由這裡算好，網頁直接顯示。算法在 formosa_lead.nowcast()，與主排程同一份。
      data.json 還是昨天的、或還沒有成品時不寫（網頁就顯示主排程的結果）。"""
    import formosa_lead as FL
    read = lambda fn: json.load(open(fn, encoding='utf-8')) if os.path.exists(fn) else None
    data, z = read(DATA_FILE), read('terrain_zones_official.json')
    hourly = read(HOURLY_FILE)
    if data and hourly:
        s = FL.town_series(data.get('townships') or [], hourly)
        with open('rain_town.json', 'w', encoding='utf-8') as f:
            json.dump(s, f, ensure_ascii=False, separators=(',', ':'))
        print(f"    已寫 rain_town.json：{len(s['max'])} 個鄉鎮 × {len(s['hours'])} 小時")
    if not data or not data.get('blend') or not z:
        print("    data.json 還沒有 FORMOSA 成品，本輪略過"); return
    r = FL.nowcast(data, z.get('zones', z), now_tpe, hourly, read(RADAR_FILE))
    if not r:
        print("    data.json 不是今天的，本輪略過"); return
    try:
        import road_now
        if not OBS_NOW:                          # 逐時快照每小時只抓一次；道路門檻有 10 分鐘與 1 小時雨量，每輪都要用最新的
            fetch_cwa_hourly()
        r['road'] = road_now.build(data, hourly or {}, OBS_NOW, now_tpe.replace(tzinfo=None))
        print(f"    道路預警：{len(r['road']['mon'])} 段，達到門檻 {sum(q['lv'] > 0 for q in r['road']['mon'].values())} 段")
    except Exception as e:
        print(f"    道路預警略過：{type(e).__name__} {str(e)[:120]}")
    try:                                         # 淹水潛勢：預報雨量對應到哪一個模擬情境
        import flood_pack
        r['flood'] = flood_pack.now(data, read('flood/town.json'), now_tpe.replace(tzinfo=None))
        print(f"    淹水潛勢：{len(r['flood'])} 個鄉鎮市區達到模擬情境")
    except Exception as e:
        print(f"    淹水潛勢略過：{type(e).__name__} {str(e)[:120]}")
    try:                                         # 3D 災害情境：過去 24 小時累積雨量的預報曲線
        import flood_pack
        r['r24'] = flood_pack.curve(data, now_tpe.replace(tzinfo=None))
    except Exception as e:
        print(f"    3D 雨量曲線略過：{type(e).__name__} {str(e)[:120]}")
    try:                                         # 整備量能：未來 3 天強降雨時要看哪一種情境（capacity.json）
        import capacity
        r['cap'] = capacity.gate(data, r.get('flood') or {}, read('flood/town.json'))
        print(f"    整備量能：{len(r['cap'])} 個鄉鎮市區要看情境")
    except Exception as e:
        print(f"    整備量能略過：{type(e).__name__} {str(e)[:120]}")
    with open(out_file, 'w', encoding='utf-8') as f:
        json.dump(r, f, ensure_ascii=False, separators=(',', ':'))
    v = list(r['t'].values())
    print(f"    已寫 {out_file}：第 {r['seg']} 段，已過 {r['hours']} 小時；"
          f"用到實測 {sum(x[4] is not None for x in v)}、用到雷達 {sum(x[6] is not None for x in v)} 個鄉鎮")


def patch_radar_into_data(radar_vals, radar_dt):
    """寫獨立的 radar.json（只有本每小時腳本寫、主腳本不碰）。
    前端載入時併入——兩個 workflow 各寫各檔，永不在 data.json 上撞車。"""
    out = {
        'radar_qpf_time': radar_dt,
        'townships': radar_vals,   # {county+township: mm}
    }
    with open(RADAR_FILE, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print(f"    已寫 {RADAR_FILE}：{len(radar_vals)} 鄉鎮雷達值，時間 {radar_dt}")


def main():
    now = datetime.now(timezone.utc) + timedelta(hours=8)
    hour_key = now.strftime('%Y-%m-%dT%H')
    print(f"雷達1h QPF 高頻更新  {now.strftime('%Y-%m-%d %H:%M')} TST")

    if not CWA_API_KEY:
        print("無 CWA_API_KEY，跳過")
        return
    if not os.path.exists(TOWNS_FILE):
        print(f"找不到 {TOWNS_FILE}")
        return

    with open(TOWNS_FILE, encoding='utf-8') as f:
        towns = json.load(f)

    # ── F-B0046 未來1h雷達QPF（每10分更新）→ 寫獨立 radar.json ──
    #   註：QPESUMS 觀測網格（O-A0038）已於 2026-07 停用——CWA 該 dataid 現回傳
    #   溫度圖而非雨量網格，且 opendata 未提供校正後的 QPE 雨量文字網格
    #   （O-A0059 僅未校正回波 dBZ，Z-R 換算誤差達2倍以上，不宜當補值）。
    #   無測站鄉鎮改以雨量站聚合＋模式預測為準，不再嘗試 QPESUMS 補值。
    radar_vals, radar_dt = fetch_radar_qpf_1h(towns)
    if radar_vals:
        patch_radar_into_data(radar_vals, radar_dt)
    else:
        print("    雷達QPF 本次未取得，radar.json 維持原值")

    # ── 逐時雨量快照（獨立於雷達成敗；雷達掛掉不該讓序列斷格）──
    print("逐時雨量快照...")
    try:
        update_hourly_series(now)
    except Exception as e:
        print(f"    逐時快照失敗（不影響 radar.json）：{e}")

    print("FORMOSA 觀測接管...")
    try:
        write_formosa_now(now)
    except Exception as e:
        print(f"    觀測接管略過（網頁沿用主排程的結果）：{e}")

    # ── 颱風路徑與警報單（每小時更新，獨立於雨量流程成敗）──
    print("氣溫／浪高歷史累積...")
    try:
        update_env_history(now)
    except Exception as e:
        print(f"    氣溫/浪高歷史失敗（不影響其他）：{e}")

    print("風力歷史累積...")
    try:
        update_wind_history(now)
    except Exception as e:
        print(f"    風力歷史失敗（不影響其他資料）：{e}")

    print("颱風動態更新...")
    try:
        write_typhoon_now(now)
    except Exception as e:
        print(f"    颱風更新失敗（不影響其他資料）：{e}")

    # ── 短時降雨外延、衛星雲頂溫度、水氣通量 → live 分支（不進主分支的歷史）；獨立執行，失敗或逾時都不影響上面的資料 ──
    print("短時監測...", flush=True)
    try:
        subprocess.run([sys.executable, 'nowcast.py'], timeout=330)
    except Exception as e:
        print(f"    短時監測失敗（不影響其他資料）：{type(e).__name__}")


if __name__ == '__main__':
    main()
