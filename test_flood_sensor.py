"""淹水感測器：事件（開始、最深、退到 0.3 公尺以下、退完）、單筆雜訊、讀數待確認、跨輪接續、分頁、驗證頁不繞過、永久保存"""
import gzip, json, os, shutil, sys, tempfile
from datetime import datetime, timedelta, timezone
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import flood_sensor as F
bad = 0
def ok(c, m):
    global bad
    print(('✓ ' if c else '✗ ') + m); bad += not c
D = os.path.dirname(os.path.abspath(__file__)); W = tempfile.mkdtemp(); NOW = int(datetime(2026, 12, 30, 1, 40, tzinfo=timezone.utc).timestamp() // 60)
E = F.events([(0, 0), (60, 0), (100, 12), (105, 25), (110, 48), (115, 52), (120, 41), (130, 28), (140, 14), (150, 6), (160, 2), (220, 0)])
ok(len(E) == 1 and (E[0]['t0'], E[0]['tp'], E[0]['p'], E[0]['t3on'], E[0]['t3'], E[0]['t1']) == (100, 115, 52, 110, 130, 150), '開始、最深、退到 0.3 公尺以下、退完的時間都對')
ok(F.events([(0, 0), (10, 80), (15, 0), (60, 0)]) == [], '單獨一筆跳高（車子、雜訊）不算淹水')
E = F.events([(0, 15), (5, 20), (10, 4), (15, 3), (40, 18), (45, 16), (50, 2), (55, 0)]); ok(len(E) == 1 and E[0]['t0'] == 0 and E[0]['t1'] == 50, '一小時內又淹起來算同一次')
E = F.events([(0, 15), (5, 40), (10, 38), (15, 5)]); ok(len(E) == 1 and E[0]['t1'] is None, '只有一筆低於 0.1 公尺，先不宣布退完')
P = json.load(open(os.path.join(D, 'town_polys.json'), encoding='utf-8'))
ok(F.town(P, 120.3534, 22.686167) == '高雄市仁武區' or F.town(P, 120.3534, 22.686167).startswith('高雄市'), f"座標對到鄉鎮（{F.town(P, 120.3534, 22.686167)}）")
H = [(datetime(2026, 12, 30, 9) - timedelta(hours=h)).isoformat() for h in range(168)][::-1]
class R:
    def __init__(s, d): s.d = d
    def raise_for_status(s): pass
    def json(s):
        if s.d is None: raise ValueError('不是 JSON')
        return s.d
Z = lambda m: datetime.fromtimestamp(m * 60, timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
SITE = [(i, 120.2 + (i % 40) * .01, 22.98 + (i // 40) * .01) for i in range(1, 401)]
class Fake:
    def __init__(s, obs, html=False): s.obs, s.html, s.u = obs, html, []
    def get(s, url, params=None, timeout=None):
        s.u.append(url)
        if s.html: return R(None)
        if 'Datastreams' in url:
            if 'Observations' in str((params or {}).get('$expand')) or '#o' in url:            # 每支最新 6 筆（由新到舊）
                k = int(url.split('#o')[1]) if '#o' in url else 0
                return R({'value': [{'@iot.id': i, 'Observations': [{'phenomenonTime': Z(t), 'result': v} for j, t, v in sorted(s.obs, key=lambda o: -o[1]) if j == i][:6]} for i, _, _ in SITE[k:k + 250]], '@iot.nextLink': F.BASE + f'Datastreams#o{k + 250}' if k + 250 < len(SITE) else None})
            k = int(url.split('#')[1]) if '#' in url else 0; q = SITE[k:k + 250]
            return R({'value': [{'@iot.id': i, 'Thing': {'properties': {'stationName': f'測站{i}', 'authority': '台南市政府水利局'}, 'Locations': [{'location': {'coordinates': [x, y]}}]}} for i, x, y in q], **({'@iot.nextLink': f'{url}#{k + 250}'} if k + 250 < len(SITE) else {})})
        t0 = F.minute(params['$filter'].split('gt ')[1].split(' ')[0]); assert 'result ge 5' in params['$filter'] and 'desc' in params['$orderby']
        return R({'value': [{'phenomenonTime': Z(t), 'result': v, 'Datastream': {'@iot.id': i}} for i, t, v in sorted(s.obs, key=lambda o: -o[1]) if t > t0 and v is not None and v >= 5] + [{'phenomenonTime': 'x', 'result': None}]})
os.chdir(W); shutil.copy(os.path.join(D, 'town_polys.json'), W); T = F.town(P, SITE[0][1], SITE[0][2]); json.dump({'hours': H, 'max': {T: [0] * 167 + [12]}}, open('rain_town.json', 'w'))
obs = [(i, NOW - 30, 0) for i, _, _ in SITE if i != 1] + [(1, NOW - 50 + 5 * k, v) for k, v in enumerate((0, 12, 34, 61, 58, 47))] + [(2, NOW - 20, 2382), (3, NOW - 20, 30)]
out, meta = {}, {}; F.run('', out, meta, lambda a, b: None, Fake(obs), NOW); w = json.loads(out[F.OUT]); m = meta['flood']
ok(m['n'] == 400 and m['wet'] == 1 and m['deep'] == 1 and m['down'] == 1, f"400 支（兩頁）、正在淹 1 支、正在退（{m}）")
c = w['cur'][0]; ok(w['sites'][c[0]][2] == '測站1' and c[1] == 47 and c[5] == 61 and w['sites'][c[0]][4] == '臺南市政府水利局', '站名、深度、最深；機關名稱用「臺」'); ok(all(w['sites'][x[0]][2] != '測站2' for x in w['cur']), '2,382 公分這種讀數不採用')
ok(m['ok'] == 400, f"沒有水的感測器也算有回報（{m['ok']}／400）：讀的是最新一筆，不是最舊的")
st = out[F.STATE]; n2 = NOW + 30; out2, m2 = {}, {}; F.run('s', out2, m2, lambda a, b: st, Fake([(1, NOW + 5 * k, v) for k, v in enumerate((40, 26, 18, 7, 3, 0))]), n2); w2 = json.loads(out2[F.OUT])
ok(m2['flood']['wet'] == 0 and len(w2['ev']) == 1 and w2['ev'][0][3] == 61 and w2['ev'][0][4] == NOW + 5 and w2['ev'][0][5] == NOW + 15, f"下一輪接著算：退到 0.3 公尺以下與退完的時間（{w2['ev']}）")
out3, m3 = {}, {}; F.run('s', out3, m3, lambda a, b: out2[F.STATE], Fake([(1, n2 + 5, 0)]), n2 + 10); ok(len(json.loads(out3[F.OUT])['ev']) == 1, '同一次事件不重複記')
Sx = [(NOW - 600 + 10 * k, 21 + (k % 2)) for k in range(61)]; ok(F.doubt(Sx, T, {'hours': H, 'max': {T: [0] * 168}}, NOW) and not F.doubt(Sx, T, {'hours': H, 'max': {T: [2] * 168}}, NOW), '水位十小時不動又沒下雨＝讀數待確認；有下雨就不是')
try: F.run('', {}, {}, lambda a, b: None, Fake([], True), NOW); ok(False, '')
except ValueError: ok(True, '回來的是驗證頁或網頁就停下來，不繞過')
ok(F.keep(lambda p: out3[F.STATE], 'fl') == 1 and F.keep(lambda p: out3[F.STATE], 'fl') == 0 and json.load(open('fl/2026.json'))['site']['1'][2] == '測站1', '事件永久保存，不重複')
os.chdir('/'); shutil.rmtree(W); print('全部通過' if not bad else f'{bad} 項失敗'); sys.exit(1 if bad else 0)
