"""trigger_formosa.py：觸發時刻規劃、錯誤處理、看門狗、token 不外洩。"""
import io, os, sys, contextlib
from datetime import datetime, timezone, timedelta
os.environ['GH_TOKEN'] = 'ghp_SECRET_SHOULD_NOT_PRINT_1234'
import importlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import trigger_formosa as T
importlib.reload(T)
TPE = timezone(timedelta(hours=8))
fails = 0
def ok(c, m):
    global fails
    print(('  OK ' if c else '  !! ') + m); fails += (not c)

P = lambda h, mi: T.plan(datetime(2026, 11, 8, h, mi, tzinfo=TPE))
ok(P(19, 3) == [T.WF_QPE], ':03 只有雷達')
ok(P(19, 23) == [T.WF_QPE, T.WF_RAIN, T.WF_LAT], ':23 雷達＋主排程＋延遲量測')
ok(P(17, 43) == [T.WF_QPE, T.WF_RAIN, T.WF_LAT], '17:43 發布班次補抓主排程＋量延遲')
ok(P(18, 43) == [T.WF_QPE], '18:43 非發布班次不補抓')
ok(P(2, 43) == [T.WF_QPE, T.WF_RAIN, T.WF_LAT], '02:43 加強作業班次也補抓')
# 一天內：主排程每小時至少一次、雷達 144 次
n_rain = n_qpe = 0
for h in range(24):
    for mi in (3, 13, 23, 33, 43, 53):
        p = P(h, mi); n_rain += p.count(T.WF_RAIN); n_qpe += p.count(T.WF_QPE)
ok(n_qpe == 144 and n_rain == 32, f'一天觸發次數：雷達 {n_qpe}、主排程 {n_rain}（24＋8 班次補抓）')

class R:
    def __init__(s, code, text='', js=None): s.status_code, s.text, s._js = code, text, js
    def json(s): return s._js
calls = []
def fake_post(url, headers=None, json=None, timeout=None):
    calls.append(url); return fake_post.resp.pop(0)
T.requests.post = fake_post
T.time.sleep = lambda s: None
buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    fake_post.resp = [R(204)]; a = T.dispatch('x.yml')
    fake_post.resp = [R(502, 'bad gw'), R(204)]; b = T.dispatch('x.yml')
    fake_post.resp = [R(422, '{"message":"Workflow does not have workflow_dispatch trigger"}')]; c = T.dispatch('x.yml')
    fake_post.resp = [R(403, 'Resource not accessible')]; d = T.dispatch('x.yml')
out = buf.getvalue()
ok(a and b and not c and not d, '204 成功、5xx 重試後成功、422/403 失敗')
ok('workflow_dispatch trigger' in out, '422 會印出 GitHub 回傳的原因')
ok('SECRET' not in out, 'token 不出現在輸出')

now = datetime(2026, 11, 8, 11, 47, tzinfo=timezone.utc)
def fake_get(url, headers=None, timeout=None, params=None):
    t = (now - timedelta(minutes=fake_get.age[url.split('/')[-2]])).strftime('%Y-%m-%dT%H:%M:%SZ')
    if params and params.get('status') == 'success':
        return R(200, js={'workflow_runs': [{'updated_at': t, 'created_at': t}]})
    st = 'in_progress' if getattr(fake_get, 'busy', False) else 'completed'
    return R(200, js={'workflow_runs': [{'updated_at': t, 'created_at': t, 'status': st,
                                         'conclusion': None if st == 'in_progress' else 'failure', 'event': 'schedule'}]})
T.requests.get = fake_get
fake_get.age = {T.WF_RAIN: 252, T.WF_QPE: 10}
fake_get.busy = False
ok(round(T.last_success_age_min(T.WF_RAIN, now)) == 252, '看門狗：讀最近一次成功時間')
class FDT(datetime):
    @classmethod
    def now(cls, tz=None): return now
T.datetime = FDT
fake_post.resp = [R(204)] * 5; calls.clear()
buf = io.StringIO()
with contextlib.redirect_stdout(buf): rc = T.main()
out = buf.getvalue()
ok(rc == 0 and '[WARN] 已逾時未成功更新：update_rainfall.yml' in out, '19:47 逾時只記 WARN、不算失敗（每小時只在 :2x 那輪報警）')
ok(any(c.endswith('/update_rainfall.yml/dispatches') for c in calls) and '[補跑]' in out, '主排程 252 分未成功且無執行中 → 立即補觸發')
ok('最近幾次：' in out and 'GitHub排程 失敗' in out, 'log 列出最近幾次執行狀態（看得到是沒跑還是跑失敗）')
fake_get.busy = True; fake_post.resp = [R(204)] * 5; calls.clear()
with contextlib.redirect_stdout(io.StringIO()): T.main()
ok(not any(c.endswith('/update_rainfall.yml/dispatches') for c in calls), '已有執行中的主排程 → 不重複補觸發')
fake_get.busy = False
class FDT2(datetime):
    @classmethod
    def now(cls, tz=None): return datetime(2026, 11, 8, 15, 23, tzinfo=timezone.utc)
T.datetime = FDT2; now = datetime(2026, 11, 8, 15, 23, tzinfo=timezone.utc)
fake_post.resp = [R(204)] * 5
with contextlib.redirect_stdout(io.StringIO()): rc = T.main()
ok(rc == 1, '23:23 那一輪仍逾時 → 非 0 結束（每小時報警一次）')
T.datetime = FDT; now = datetime(2026, 11, 8, 11, 47, tzinfo=timezone.utc)
fake_get.age = {T.WF_RAIN: 40, T.WF_QPE: 10}
fake_post.resp = [R(204)] * 5
with contextlib.redirect_stdout(io.StringIO()): rc = T.main()
ok(rc == 0, '都在門檻內 → 0')

# ── 網站看門狗（2026-12-14）：排程成功但 Pages 沒部署 → 網站停在舊資料 ──
ok(T.parse_generated_at(b'{"base_time":"2026-12-14T06:00:00","generated_at":"2026-12-14T07:31:03","source"')
   == datetime(2026, 12, 14, 7, 31, 3, tzinfo=TPE), '從 data.json 開頭讀出 generated_at（臺灣時間）')
ok(T.parse_generated_at(b'{"base_time":"x"') is None, '開頭沒有 generated_at → None（不判定）')
class RS:
    def __init__(s, code, body): s.status_code = code; s.raw = io.BytesIO(body)
    def close(s): pass
site_hdr = {}
def fake_get2(url, headers=None, timeout=None, params=None, stream=False):
    if url.endswith('/data.json'):
        site_hdr.update(headers or {})
        g = (now - timedelta(minutes=fake_get2.site_age)).astimezone(TPE).strftime('%Y-%m-%dT%H:%M:%S')
        return RS(206, ('{"base_time":"x","generated_at":"%s","source":"' % g).encode() + b'x' * 2000)
    return fake_get(url, headers=headers, timeout=timeout, params=params)
T.requests.get = fake_get2
T.datetime = FDT2; now = datetime(2026, 11, 8, 15, 23, tzinfo=timezone.utc)
fake_get.age = {T.WF_RAIN: 40, T.WF_QPE: 10}
fake_get2.site_age = 30
fake_post.resp = [R(204)] * 5
buf = io.StringIO()
with contextlib.redirect_stdout(buf): rc = T.main()
ok(rc == 0 and '[網站] 網站上的資料產出距今 30 分' in buf.getvalue(), '網站資料 30 分前產出 → 正常')
ok(site_hdr.get('Range') == 'bytes=0-399', '只讀前 400 bytes，不下載整份 data.json')
fake_get2.site_age = 300
fake_post.resp = [R(204)] * 5
buf = io.StringIO()
with contextlib.redirect_stdout(buf): rc = T.main()
out = buf.getvalue()
ok(rc == 1 and '網站（Pages 部署）' in out and 'pages build and deployment' in out,
   '排程都正常、網站資料已 300 分 → 非 0 結束並指出是 Pages 部署（12 月這次原看門狗沒抓到的情況）')
T.datetime = FDT; now = datetime(2026, 11, 8, 11, 47, tzinfo=timezone.utc)

# ── 儲存庫改名（2026-12-25）：不管 Render 設的是新名稱、舊名稱或沒設，都要觸發到現在的儲存庫 ──
class RJ:
    def __init__(s, code, j=None): s.status_code = code; s._j = j or {}; s.text = ''
    def json(s): return s._j
def renamed(alive):                       # alive：GitHub 認得的名稱（舊名稱會轉到目前的名稱）
    def g(url, headers=None, timeout=None, params=None, stream=False):
        n = url.split('/repos/')[-1]
        return RJ(200, {'full_name': alive[n]}) if n in alive else RJ(404)
    return g
OLD, NEW = 'chiao-ntu/rainfall-monitor', 'chiao-ntu/formosa'
T.requests.get = renamed({OLD: OLD})
ok(T.resolve_repo(NEW) == OLD, '還沒改名、程式已經是新名稱 → 自動用目前的舊名稱')
T.requests.get = renamed({OLD: NEW, NEW: NEW})
ok(T.resolve_repo(OLD) == NEW and T.resolve_repo(NEW) == NEW, '改名後，Render 還設著舊名稱 → 自動換成新名稱')
T.requests.get = renamed({})
ok(T.resolve_repo('a/b') == 'a/b', '查不到 → 照原本的設定執行')
ok(T.site_url(NEW, '') == 'https://chiao-ntu.github.io/formosa/' == T.site_url(NEW, 'https://chiao-ntu.github.io/rainfall-monitor/')
   and T.site_url(NEW, 'https://example.org/x/') == 'https://example.org/x/', '要檢查的網址跟著名稱走；自訂網址不動')
print('ALL PASS' if not fails else f'{fails} FAIL'); sys.exit(1 if fails else 0)
