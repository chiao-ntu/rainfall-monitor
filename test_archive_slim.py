"""archive/ 快照瘦身與分級保留（2026-12-14）

背景：快照原本存整份 data.json（約 11MB），每小時一份保留 60 天 → archive/ 長到 9.2GB，
GitHub Pages 發布上限 1GB、部署 10 分鐘逾時，網站因此停在舊資料（顯示「已 N 小時未更新」）。

這支測試守住四件事：
  ① 精簡快照保留了兩個用途需要的欄位：CWA 校驗回補、audit_data_sources [D]
  ② 用精簡快照算出的 CWA 校驗配對，與用完整快照算出的完全相同
  ③ 保留規則：60 天外刪除、48 小時內全留、更早每天留「最後一份」與「最後一份有 CWA 的」
  ④ 每小時一輪、連跑 62 天的穩態總量必須在 ARCHIVE_BUDGET_MB 內（防止再長回去）
  ⑥ 地圖回看快照：只存 05/11/17/23 時次、取最接近 :30 的一輪、05:30 永久保存、其餘 14 天、索引與檔案一致
  ⑥b 索引壞掉或遺失時，永久保存的檔案不得被當成殘檔刪掉，索引要能自己補回來
  ⑦ 升級第一輪：舊的完整快照在瘦身前先補建成地圖回看快照（過去 60 天的 05 時不會消失）
另外檢查：舊格式（大檔）會被就地轉精簡；workflow 仍會 git add -A archive（刪除才會被 commit）。

執行：python3 test_archive_slim.py
"""
import json, os, random, shutil, sys, tempfile
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import fetch_rainfall as FR

TPE = timezone(timedelta(hours=8))
FAILS = []


def check(ok, msg):
    print(('  OK  ' if ok else '  FAIL ') + msg)
    if not ok:
        FAILS.append(msg)


def fake_full(ts, n_town=368, with_cwa=True, pad_mb=0.0, seed=0):
    """仿 data.json：含快照用不到的大欄位（模擬 11MB 的來源）"""
    rnd = random.Random(seed)
    base = ts.replace(hour=0, minute=0, second=0, microsecond=0)
    T = []
    for i in range(n_town):
        T.append({
            'county': f'縣{i // 20}', 'township': f'鄉{i}',
            'qpf_cwa_q': [round(rnd.random() * 5, 2) if with_cwa else None for _ in range(12)],
            'daily_rain': [round(rnd.random() * 30, 1) for _ in range(15)],
            'etr2': round(rnd.random() * 100, 1),
            'obs_src': rnd.choice([None, 'neighbor', 'qpesums']) if i % 7 == 0 else None,
            'stations': [{'name': f's{j}', 'daily_rain': [1.0] * 15} for j in range(5)],
            'qpf_formosa': [1.0] * 64, 'qpf_ecmwf': [2.0] * 64,
        })
    d = {'base_time': base.strftime('%Y-%m-%dT%H:%M:%S'),
         'generated_at': ts.strftime('%Y-%m-%dT%H:%M:%S'),
         'cwa_qpf_active': with_cwa, 'townships': T,
         'all_stations': {f'S{i}': {'n': 'x', 'r': 1.0} for i in range(500)}}
    if pad_mb:
        d['_pad'] = 'x' * int(pad_mb * 1e6)
    return d


def write(dirp, ts, d):
    p = os.path.join(dirp, ts.strftime('%Y%m%d%H') + '.json')
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(d, f, ensure_ascii=False, separators=(',', ':'))
    return p


print('① 精簡快照欄位')
full = fake_full(datetime(2026, 12, 1, 23, tzinfo=TPE))
slim = FR.archive_slim(full)
t0 = slim['townships'][0]
check(slim.get('slim') == 1 and 'all_stations' not in slim, '精簡快照不帶 all_stations 等大欄位，且標記 slim')
check(all(k in slim for k in ('base_time', 'generated_at')), '保留 base_time、generated_at')
check(all(k in t0 for k in ('county', 'township', 'qpf_cwa_q', 'etr2', 'daily_rain')),
      '鄉鎮保留 county/township/qpf_cwa_q/etr2/daily_rain')
check(t0['daily_rain'] == full['townships'][0]['daily_rain'][:2], 'daily_rain 只留 [0]、[1]（回補用 [1]、稽核用 [0]）')
check(sum(1 for t in slim['townships'] if t.get('obs_src')) ==
      sum(1 for t in full['townships'] if t.get('obs_src')), 'obs_src（排除推估值）保留')
check(FR.archive_slim(slim) is slim, '已是精簡快照不會再處理')
sz = len(json.dumps(slim, ensure_ascii=False, separators=(',', ':')).encode())
check(sz < 150_000, f'368 鄉鎮精簡快照 {sz // 1024}KB < 150KB')
import audit_data_sources as AD
check(len(AD.towns_of(slim)) == 368, 'audit_data_sources.towns_of() 讀得到精簡快照的鄉鎮')

print('② 精簡前後 CWA 校驗配對一致')
tmp = tempfile.mkdtemp()
try:
    a_full, a_slim = os.path.join(tmp, 'full'), os.path.join(tmp, 'slim')
    os.makedirs(a_full); os.makedirs(a_slim)
    for day in (1, 2, 3):
        for h in (5, 11, 17, 23):
            ts = datetime(2026, 12, day, h, tzinfo=TPE)
            d = fake_full(ts, with_cwa=(h != 23), seed=day * 100 + h)   # 23 時那份沒有 CWA
            write(a_full, ts, d); write(a_slim, ts, FR.archive_slim(d))
    for vd in ('2026-12-02',):
        pf = FR.cwa_pairs_from_archive(vd, a_full)
        ps = FR.cwa_pairs_from_archive(vd, a_slim)
        check(bool(pf) and pf == ps, f'{vd} 配對 {len(pf)} 鄉鎮，完整與精簡結果相同')
finally:
    shutil.rmtree(tmp)

print('③ 保留規則與舊檔轉精簡')
tmp = tempfile.mkdtemp()
try:
    now = datetime(2026, 12, 14, 8, 25, tzinfo=TPE)
    start = now - timedelta(days=65)
    t = start.replace(minute=0)
    small = FR.archive_slim(fake_full(t, n_town=20))
    while t <= now:
        d = dict(small); d['generated_at'] = t.strftime('%Y-%m-%dT%H:%M:%S')
        if t.hour == 23:            # 每天最後一份沒有 CWA → 必須另外留一份有 CWA 的
            d = FR.archive_slim(fake_full(t, n_town=20, with_cwa=False))
        write(tmp, t, d)
        t += timedelta(hours=1)
    # 兩份舊格式大檔（模擬升級前的完整快照）
    big_ts = [now - timedelta(hours=5), now - timedelta(days=10, hours=-14)]  # 後者＝當天 22 時
    big_ts[1] = big_ts[1].replace(hour=22)
    for bt in big_ts:
        write(tmp, bt, fake_full(bt, n_town=20, pad_mb=2.5))
    st = FR.archive_maintain(now, tmp)
    names = sorted(os.listdir(tmp))
    oldest = (now - timedelta(days=FR.ARCHIVE_KEEP_DAYS)).strftime('%Y%m%d%H')
    check(all(n[:-5] >= oldest for n in names), f'{FR.ARCHIVE_KEEP_DAYS} 天外全部刪除')
    cut_h = (now - timedelta(hours=FR.ARCHIVE_KEEP_HOURLY_H)).strftime('%Y%m%d%H')
    recent = [n for n in names if n[:-5] >= cut_h]
    check(len(recent) == FR.ARCHIVE_KEEP_HOURLY_H + 1, f'近 {FR.ARCHIVE_KEEP_HOURLY_H} 小時逐時全留（{len(recent)} 份）')
    old_days = {}
    for n in names:
        if n[:-5] < cut_h:
            old_days.setdefault(n[:8], []).append(n[8:10])
    old_days.pop(cut_h[:8], None)   # 跨 48 小時界線那天：當天最後一份本來就在逐時區內
    ok = all(sorted(v) == ['22', '23'] for v in old_days.values())
    if not ok: print('    ', {k: v for k, v in old_days.items() if sorted(v) != ['22', '23']})
    check(ok, f'更早的 {len(old_days)} 天，每天只留最後一份（23 時）與最後一份有 CWA 的（22 時）')
    check(st['slimmed'] == 2 and all(os.path.getsize(os.path.join(tmp, b.strftime('%Y%m%d%H') + '.json')) < 1_000_000
                                     for b in big_ts), '舊格式大檔就地轉成精簡快照')
finally:
    shutil.rmtree(tmp)

print('④ 穩態總量（每小時一輪、連跑 62 天、368 鄉鎮）')
tmp = tempfile.mkdtemp()
try:
    t = datetime(2026, 10, 1, 0, 25, tzinfo=TPE)
    end = t + timedelta(days=62)
    one = FR.archive_slim(fake_full(t))
    worst = 0.0
    while t <= end:
        write(tmp, t, one)
        if t.hour % 6 == 0 or t >= end - timedelta(hours=1):
            st = FR.archive_maintain(t, tmp)
            worst = max(worst, st['mb'])
        t += timedelta(hours=1)
    st = FR.archive_maintain(end, tmp)
    check(st['mb'] <= FR.ARCHIVE_BUDGET_MB,
          f'穩態 {st["n"]} 份、{st["mb"]:.1f}MB（過程最大 {worst:.1f}MB）≤ 預算 {FR.ARCHIVE_BUDGET_MB}MB')
    check(st['mb'] < 900, '遠低於 GitHub Pages 發布上限 1GB')
finally:
    shutil.rmtree(tmp)


print('⑥ 地圖回看快照（05:30 為主）')
import gzip
tmp = tempfile.mkdtemp()
try:
    md = os.path.join(tmp, 'maps')
    d0 = datetime(2026, 12, 1, tzinfo=TPE)
    def _run(day, hh, mm, tag):
        t = d0 + timedelta(days=day, hours=hh, minutes=mm)
        d = fake_full(t, n_town=20); d['tag'] = tag
        d['temp_fcst'] = {'x': 1}; d['wind_fcst'] = {'y': 2}
        d['generated_at'] = (t + timedelta(minutes=6)).strftime('%Y-%m-%dT%H:%M:%S')
        return FR.archive_map_snapshot(d, t, md)
    check(_run(0, 4, 25, 'x') is None, '非存檔時次（04 時）不寫')
    check(_run(0, 5, 25, 'first') == 'written', '05:25 那輪（05:31 產出）寫入')
    check(_run(0, 5, 43, 'second') == 'kept', '05:43 那輪（05:49 產出）離 05:30 較遠 → 保留原檔')
    snap = json.loads(gzip.decompress(open(os.path.join(md, '2026120105.json.gz'), 'rb').read()))
    check(snap['tag'] == 'first', '檔案內容是 05:25 那一輪')
    check('temp_fcst' not in snap and 'wind_fcst' in snap and len(snap['townships']) == 20,
          '去掉氣溫等逐時預報、保留風力與鄉鎮資料')
    for day in range(1, 70):
        for hh in (5, 11, 17, 23):
            _run(day, hh, 25, f'{day}-{hh}')
    idx = json.load(open(os.path.join(md, 'index.json'), encoding='utf-8'))['maps']
    n05 = sum(1 for v in idx.values() if v['slot'] == '05:30')
    nother = sum(1 for v in idx.values() if v['slot'] != '05:30')
    check(FR.ARCHIVE_MAP_SLOTS[5] is None and n05 == 70, f'05:30 永久保存：連跑 70 天後 {n05} 份都還在')
    check(nother == 3 * FR.ARCHIVE_MAP_SLOTS[11], f'其餘三時次共保留 {nother} 份（應 {3 * FR.ARCHIVE_MAP_SLOTS[11]}）')
    files = {f for f in os.listdir(md) if f.endswith('.json.gz')}
    check(files == {v['file'] for v in idx.values()}, '目錄檔案與索引完全一致（沒有殘檔、沒有缺檔）')
    print('⑥b 索引損壞')
    open(os.path.join(md, 'index.json'), 'w').write('{壞掉')
    open(os.path.join(md, '2026120205.json.gz'), 'wb').write(b'not gzip')       # 讀不出來的永久檔也不能刪
    _run(70, 5, 25, 'after')
    idx2 = json.load(open(os.path.join(md, 'index.json'), encoding='utf-8'))['maps']
    left = [f for f in os.listdir(md) if f[8:10] == '05']
    check(len(left) == 71, f'索引壞掉後 05:30 檔案一份都沒少（{len(left)}）')
    check(sum(1 for k in idx2 if k.endswith('05')) == 70 and '2026120205' not in idx2,
          '索引由檔案自動補回；讀不出來的那一份保留原檔、不列入索引')
    check(idx2['2026120105']['generated_at'][:10] == '2026-12-01', '補回的索引帶得回產出時刻')
    print('⑥c 快照附 FORMOSA 融合結果、不影響 data.json')
    t = d0 + timedelta(days=71, hours=5, minutes=25); dd = fake_full(t, n_town=3)
    for x in dd['townships']: x.pop('qpf_formosa')
    FR.archive_map_snapshot(dd, t, md, extra={'qpf_formosa': [[1.0], [2.0], [3.0]]})
    sn = json.loads(gzip.decompress(open(os.path.join(md, t.strftime('%Y%m%d') + '05.json.gz'), 'rb').read()))
    check([x['qpf_formosa'] for x in sn['townships']] == [[1.0], [2.0], [3.0]] and 'qpf_formosa' not in dd['townships'][0],
          '融合結果只寫進快照')
finally:
    shutil.rmtree(tmp)

print('⑦ 升級第一輪：舊的完整快照先補建地圖快照再瘦身')
tmp = tempfile.mkdtemp()
try:
    now = datetime(2026, 12, 14, 8, 25, tzinfo=TPE)
    for back, hh in ((1, 5), (2, 5), (3, 11), (20, 11), (70, 5)):
        t = (now - timedelta(days=back)).replace(hour=hh, minute=43)
        d = fake_full(t, n_town=20, pad_mb=2.2); d['generated_at'] = t.strftime('%Y-%m-%dT%H:%M:%S')
        write(tmp, t, d)
    n = FR.archive_map_backfill(now, tmp)
    check(n == 4, f'補建 {n} 份（05 時三天，70 天前的也補＝永久保存；11 時 3 天前；20 天前的 11 時超過保留期不補）')
    FR.archive_maintain(now, tmp)
    idx = json.load(open(os.path.join(tmp, 'maps', 'index.json'), encoding='utf-8'))['maps']
    check(all(os.path.exists(os.path.join(tmp, 'maps', v['file'])) for v in idx.values()),
          '瘦身之後地圖快照仍在')
finally:
    shutil.rmtree(tmp)

print('⑤ workflow 仍會把 archive 的刪除一起 commit')
wf = open(os.path.join(HERE, '.github', 'workflows', 'update_rainfall.yml'), encoding='utf-8').read()
check('git add -A archive' in wf, 'update_rainfall.yml 用 git add -A archive（刪檔才會進 commit）')

print('\n' + ('全部通過' if not FAILS else f'{len(FAILS)} 項失敗'))
sys.exit(1 if FAILS else 0)
