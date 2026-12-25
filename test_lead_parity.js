// 前後端 FORMOSA 融合一致性（2026-12-24）
//
// 後端 formosa_lead.formosa_blend() 把融合結果寫進 05:30 永久快照、也拿它來校驗；
// 前端 _blendQpf() 是使用者實際看到的。兩邊各有一份實作，只要改了一邊，
// 「校驗的 FORMOSA」就不再是「播出的 FORMOSA」。這支逐鄉鎮、逐段比對兩者。
//
// 2026-12-25：目前算法（分時距權重＋氣象署 WRF＋雨量分布校正＋鄉鎮地形倍率）與退路（固定規則）各比一次；
//   警戒軌道用的點雨量分布函式另外逐點比對。
// 資料：以現有 data.json 為底，改成新格式（預報長度之外留空、沒有 best、有 blend_lead）。
// 執行：node test_lead_parity.js（需要 python3＋numpy、puppeteer）
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const {execFileSync} = require('child_process');
const puppeteer = require('puppeteer');
const _EXEC = [process.env.PUPPETEER_EXECUTABLE_PATH, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find(p=>p && fs.existsSync(p));
const L = {args: ['--no-sandbox', '--disable-dev-shm-usage']}; if(_EXEC) L.executablePath = _EXEC;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-'));
const PY = `
import json, sys
import formosa_lead as FL
d = json.load(open('data.json', encoding='utf-8')); z = json.load(open('terrain_zones_official.json', encoding='utf-8')); z = z.get('zones', z)
FULL = {'gfs': 63, 'ecmwf': 59, 'aifs': 59, 'jma': 43, 'gem': 39, 'icon': 29, 'ukmo': 27, 'mf': 16, 'cma': 19}
for v in (d.get('adaptive_blend') or {}).values():
    m = v.get('models') or {}
    b = m.pop('best', None)
    if b is not None: m.setdefault('ecmwf', b)
for i, t in enumerate(d['townships']):
    for m, n in FULL.items():
        q = t.get('qpf_' + m)
        if isinstance(q, list): t['qpf_' + m] = [x if k < n else None for k, x in enumerate(q)]
    if i % 40 == 7:                                   # 缺模式的鄉鎮：只剩一個成員、全部沒有
        for m in FULL:
            if m != 'ukmo': t['qpf_' + m] = []
    if i % 40 == 9: t['qpf_ecmwf'] = [None] * 64
    if i % 40 == 11: t['qpf_gfs'] = [x if x is None else x + (120 if k == 20 else 0) for k, x in enumerate(t['qpf_gfs'])]   # 孤例大雨
    if i % 40 == 13:                                  # 官方真值段：直接採用、那一天不還原
        t['official_segs'] = [5, 6]; c = (t.get('qpf_cwa') or [])[:64]; c += [None] * (64 - len(c)); c[5] = 33.0; c[6] = 41.5; t['qpf_cwa'] = c
for i, t in enumerate(d['townships']):                   # WRF 3 公里只有前 4 天；沒有這個欄位的資料就造一份
    if not any(v is not None for v in t.get('qpf_wrf') or []): t['qpf_wrf'] = [None if t['qpf_gfs'][k:k+1] in ([], [None]) else round(t['qpf_gfs'][k] * .8 + i % 3, 1) for k in range(14)]
    if i % 40 in (7, 15): t['qpf_wrf'] = []
VD = 'archive/verify'
if sys.argv[2] == '2':
    bl = json.load(open(VD + '/blend_lead.json', encoding='utf-8'))
    if bl.get('v') != FL.BLEND_V:                      # 剛換算法、統計還沒重算：先在暫存目錄算一份
        from datetime import datetime
        VD = sys.argv[1] + '/verify'; bl = FL.update(z, datetime.fromisoformat(d['generated_at']), VD, 'archive/maps', d.get('adaptive_blend'))
    d['blend_lead'] = {k: x for k, x in bl.items() if k != 'info'}
else:
    d['blend_lead'] = {'v': 1, 'models': {'ecmwf': [2.0] * 4 + [1.0] * 12}}
d['om_v'] = 2
if sys.argv[2] == '2':
    d['blend_lead'].pop('members', None); d['blend_lead']['models']['wrf'][8:12] = [0.0] * 4      # 成績過低歸零的時距，兩邊都要不採用
    print('   ' + FL.prepare(d, z, VD))
row = [1.3, 1.52, 1.8, 2.05]; ys = [0.3, 2, 5.5, 8, 20, 33.3, 60, 150]
json.dump({'row': row, 'y': ys, 'q': [float(FL.point_q(y, row)) for y in ys]}, open(sys.argv[1] + '/pq.json', 'w'))
json.dump(d, open(sys.argv[1] + '/data.json', 'w', encoding='utf-8'), ensure_ascii=False)
json.dump({FL.town_key(t): r for t, r in zip(d['townships'], FL.to_lists(FL.formosa_blend(d, z)))}, open(sys.argv[1] + '/py.json', 'w', encoding='utf-8'), ensure_ascii=False)
`;
const make = v=>{ execFileSync('python3', ['-c', PY, tmp, v], {stdio: 'inherit'}); return JSON.parse(fs.readFileSync(path.join(tmp, 'py.json'), 'utf8')); };

(async()=>{
  let f = 0; const ok = (c, m)=>{ console.log((c ? 'OK  ' : '!!  ') + m); if(!c) f++; };
  const srv = http.createServer((q, r)=>{
    const f = decodeURIComponent(q.url.split('?')[0]).slice(1) || 'index.html';
    const p = f === 'data.json' ? path.join(tmp, 'data.json') : path.join(__dirname, f);
    if(!p.startsWith(tmp) && !p.startsWith(__dirname) || !fs.existsSync(p) || fs.statSync(p).isDirectory()){ r.writeHead(404); return r.end(); }
    r.writeHead(200, {'Content-Type': f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'}); fs.createReadStream(p).pipe(r);
  }).listen(0, '127.0.0.1');
  await new Promise(r=>srv.on('listening', r));
  const b = await puppeteer.launch(L), errs = [];
  for(const V of ['2', '1']){
  const want = make(V), pg = await b.newPage();
  pg.on('pageerror', e=>errs.push(String(e).slice(0, 200)));
  await pg.setRequestInterception(true);                 // 只走本機，外部圖磚一律不連
  pg.on('request', q=>/^http:\/\/127\.0\.0\.1|^data:|^blob:/.test(q.url()) ? q.continue() : q.abort());
  await pg.goto(`http://127.0.0.1:${srv.address().port}/index.html`, {waitUntil: 'domcontentloaded', timeout: 90000});
  await pg.waitForFunction('window.BLEND_LEAD && window.ADAPTIVE_BLEND', {timeout: 60000});
  const got = await pg.evaluate(()=>{
    _nowcastOn = false; window._noRainEvidence = ()=>false; _noRainEvidence = ()=>false;   // 觀測接管不列入（見 formosa_blend 說明）
    const o = {}; let low = 0, cal = 0, wrf = 0, loc = 0, up = 0;
    TOWNSHIPS.forEach(t=>{ const m = o[t.county + t.township] = _blendQpf(t, 'mean'); const ci = Object.values(t._calInfo || {}); cal += ci.filter(x=>x[1] > x[0] + 1).length; loc += ci.filter(x=>x[2] !== 1 && x[1] > 5).length; up += ci.filter(x=>x[3] > x[1] + 1).length; wrf += _blendMembers(t).avail.includes('wrf') ? 1 : 0;
      const w = _blendQpf(t, 'warn'); m.forEach((v, i)=>{ if(v != null && w[i] != null && w[i] < v - 0.051) low++; }); });
    return {o, low, cal, wrf, loc, up, lead: ['ecmwf', 'aifs', 'gfs'].map(m=>[leadFactor(m, 0), leadFactor(m, 9)]), ver: performance.getEntriesByType('resource').map(r=>r.name).filter(n=>/verify\.json|archive\/verify/.test(n)),
            link: !!document.querySelector('a[href="verify.html"]')};
  });
  let n = 0, bad = 0, ex = [];
  Object.keys(want).forEach(k=>{
    const a = want[k], c = got.o[k] || [];
    for(let i = 0; i < 64; i++){
      const x = a[i], y = c[i] == null ? null : c[i]; n++;
      if((x == null) !== (y == null) || (x != null && Math.abs(x - y) > 0.051)){ bad++; if(ex.length < 6) ex.push(`${k} 段${i} 後端${x} 前端${y}`); }
    }
  });
  console.log(V === '2' ? '── 目前算法 ──' : '── 退路（固定規則）──');
  ok(Object.keys(want).length >= 368, `比對 ${Object.keys(want).length} 個鄉鎮 × 64 段`);
  ok(bad === 0, `前後端融合逐段相同（不同 ${bad}/${n}）${ex.join('；')}`);
  ok(got.lead[0][0] !== got.lead[0][1], `前端吃到分時距倍率（ECMWF D+0 ${got.lead[0][0]}、D+9 ${got.lead[0][1]}）`);
  ok(got.low === 0, '警戒軌道不低於量的軌道');
  if(V === '2'){
    const pq = JSON.parse(fs.readFileSync(path.join(tmp, 'pq.json'), 'utf8')), jq = await pg.evaluate(p=>p.y.map(y=>pointQ(y, p.row)), pq);
    ok(jq.every((v, i)=>Math.abs(v - pq.q[i]) < 1e-9), '點雨量分布函式前後端相同');
    ok(got.wrf > 300, `氣象署 WRF 參與融合（${got.wrf} 個鄉鎮）`); ok(got.loc > 50, `鄉鎮地形倍率有作用（${got.loc} 個鄉鎮日）`); ok(got.up > 50, `警戒軌道有採用點雨量第 80 百分位（${got.up} 個鄉鎮日）`);
  } else ok(got.wrf === 0 && got.loc === 0, '沒有對應鍵值時不加入 WRF、不套地形倍率');
  ok(V === '1' ? got.cal === 0 : got.cal > 0, V === '1' ? '退路不做雨量校正' : `有校正雨量（${got.cal} 個鄉鎮日上修超過 1mm）`);
  ok(got.ver.length === 0, '首頁沒有下載 verify.json／archive/verify');
  ok(got.link, '首頁有「預報校驗」連結');
  const top = await pg.evaluate(()=>{ MODEL_SKILL['平地'].aigfs = {short: {n: 3, mae: 0, bias: 1}}; return _blendOverviewHtml().replace(/<[^>]+>/g, ''); });
  ok(!/最準：NCEP-AIGFS/.test(top) && /最準：/.test(top), '樣本不足的模式不會列為「最準」');
  await pg.close();
  }
  ok(errs.length === 0, `無執行期錯誤 ${errs.join(' | ')}`);
  await b.close(); srv.close(); fs.rmSync(tmp, {recursive: true, force: true});
  console.log(f ? `FAIL ${f}` : '全部通過'); process.exit(f ? 1 : 0);
})();
