// NCDR 測站日雨量慢慢抓（ncdr_obs.js）——以仿真頁測試，不連真實網站
//   ① 依序填起訖時間、按「繪圖」、等標題換成那一天、按「雨量站資料」、存檔；由近到遠、一次一個
//   ② 期間不符、站數不足、數值不合理都不存
//   ③ 連續 2 次失敗就結束；連續 3 輪失敗停 7 天；403 立刻停止且不再自動執行
//   ④ 停用檔、時段、氣象署警報特報期間不執行
//   ⑤ 已有的日子不重抓、不改寫
// 執行：node test_ncdr_obs.js
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), zlib = require('zlib'), {spawn} = require('child_process');
const N = require('./ncdr_obs.js');
let f = 0; const ok = (c, m)=>{ console.log((c ? 'OK  ' : '!!  ') + m); if(!c) f++; };
const body = (day, n = 700)=>`${day} 00:00 - ${N.add(day, 1)} 00:00\n` + Array.from({length: n}, (_, i)=>`S${String(i).padStart(4, '0')},${(120.5 + i / 1000).toFixed(4)},${(23 + i / 1000).toFixed(4)},${(i % 60) + .5},24,測站${i},台中市,和平區,66,66000290`).join('\n') + '\nBAD1,120.9,23.9,-998,24,壞站,台中市,和平區,66,1\nBAD2,120.9,23.9,,0,缺站,台中市,和平區,66,1\n';
const PAGE = `<!DOCTYPE html><meta charset=utf-8><button>全部</button><input type=checkbox><div><input type=text value=2012-01-01><input type=text value=00:00><input type=text value=2012-01-02><input type=text value=00:00>
<button onclick="go()">繪 圖</button></div><h4 id=t></h4><a href="#" onclick="window.open('/txt?d='+D);return false">雨量站資料</a><script>let D='';const T=(a,b)=>document.getElementById('t').textContent=a+' 00:00 - '+b+' 00:00 ( 24 Hours )';T('2026-12-24','2026-12-25');
async function go(){const v=[...document.querySelectorAll('input[type=text]')].map(e=>e.value);const r=await fetch('/draw?a='+v.join('|'));if(!r.ok)return;await new Promise(r=>setTimeout(r,300));D=v[0];T(v[0],v[2])}</script>`;
let mode = 'ok', log = [], busy = 0, peak = 0;
const srv = http.createServer(async (q, r)=>{
  const u = new URL(q.url, 'http://x');
  if(u.pathname === '/draw'){ busy++; peak = Math.max(peak, busy); await new Promise(z=>setTimeout(z, 200)); busy--; log.push(decodeURIComponent(u.search.slice(3))); r.writeHead(mode === '403' ? 403 : mode === 'down' ? 500 : 200); return r.end(); }
  r.writeHead(200, {'Content-Type': (u.pathname === '/txt' ? 'text/plain' : 'text/html') + '; charset=utf-8'});
  r.end(u.pathname === '/txt' ? (mode === 'few' ? body(u.searchParams.get('d'), 50) : mode === 'wrong' ? body('2025-01-01') : body(u.searchParams.get('d'))) : PAGE);
}).listen(0, '127.0.0.1');
(async()=>{
  await new Promise(r=>srv.on('listening', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ncdr'));
  const run = (days, now = true)=>new Promise(res=>{ let o = ''; const p = spawn('node', ['ncdr_obs.js', '--days', String(days), ...(now ? ['--now'] : [])], {cwd: __dirname, env: Object.assign({}, process.env, {NCDR_URL: `http://127.0.0.1:${srv.address().port}/`, NCDR_DIR: dir, NCDR_GAP_MS: '50', NCDR_WAIT_MS: '2500'})}); p.stdout.on('data', d=>o += d); p.stderr.on('data', d=>o += d); p.on('close', c=>res([c, o])); });
  const files = ()=>fs.readdirSync(dir, {recursive: true}).filter(x=>x.endsWith('.gz')).map(x=>path.basename(x)).sort(), st = ()=>JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  const d0 = N.add(new Date(Date.now() + 288e5).toISOString().slice(0, 10), -3);
  let [c, o] = await run(3);
  ok(c === 0 && files().length === 3 && files()[2] === d0.replace(/-/g, '') + '.csv.gz', `①抓到 3 天，由 ${d0} 往前`);
  ok(log.length === 3 && log.every(x=>/^\d{4}-\d\d-\d\d\|00:00\|\d{4}-\d\d-\d\d\|00:00$/.test(x)) && peak === 1, '①起訖時間填對、一次只有一個查詢');
  const g = path.join(dir, d0.slice(0, 4), files()[2]), txt = zlib.gunzipSync(fs.readFileSync(g)).toString(), S = JSON.parse(fs.readFileSync(path.join(dir, 'stations.json'), 'utf8'));
  ok(txt.split('\n').length === 701 && /^S0000,0.5,24$/m.test(txt) && !/BAD/.test(txt) && S.S0001[2] === '測站1', `②缺值與負值不存；每日檔 ${(fs.statSync(g).size / 1024).toFixed(1)} KB`);
  const m0 = fs.statSync(g).mtimeMs; log = []; await run(2);
  ok(files().length === 5 && fs.statSync(g).mtimeMs === m0 && !log.some(x=>x.startsWith(d0)) && st().fail === 0, `⑤已有的不重抓，接著往前抓（連續紀錄起自 ${st().oldest}）`);
  for(const m of ['few', 'wrong', 'down']){ mode = m; log = []; [c, o] = await run(5); ok(c === 0 && files().length === 5 && log.length === 2, `②③${{few: '站數不足', wrong: '期間不符', down: '對方伺服器錯誤'}[m]}：不存檔，連續 2 次就結束`); }
  ok(st().until > d0 && /連續失敗/.test(N.why(st(), new Date('2026-06-01T23:00:00Z'))), `③連續 3 輪失敗：${st().until} 才再試`);
  fs.unlinkSync(path.join(dir, 'state.json')); mode = '403'; log = []; [c, o] = await run(5); mode = 'ok'; const nb = log.length; await run(5);
  ok(nb === 1 && log.length === 1 && /403/.test(st().blocked) && files().length === 5, '③回 403：立刻停止，之後不再自動執行');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nw')), at = h=>new Date(`2026-06-01T${String(h).padStart(2, '0')}:23:00Z`);
  ok(N.why({}, at(23), tmp) === '' && N.why({}, at(4), tmp) === '' && /時段|時至/.test(N.why({}, at(12), tmp)), '④只在 22 時至隔日 5 時執行');
  fs.writeFileSync(path.join(tmp, 'data.json'), '{"heavy_rain_counties":{"宜蘭縣":"大雨"}}'); ok(/特報/.test(N.why({}, at(23), tmp)), '④特報期間不執行');
  const ty = (h, e)=>fs.writeFileSync(path.join(tmp, 'data.json'), JSON.stringify({heavy_rain_counties: {}, typhoon_warn: [{headline: h, expires: e}]}));
  ty('海上陸上颱風警報', '2026-06-02T02:30:00+08:00'); ok(/警報/.test(N.why({}, at(23), tmp)), '④颱風警報期間不執行');
  ty('解除颱風警報', '2026-06-02T02:30:00+08:00'); const a1 = N.why({}, at(23), tmp); ty('海上颱風警報', '2026-05-24T20:40:00+08:00'); ok(!a1 && !N.why({}, at(23), tmp), '④已解除、已過期的警報不影響');
  fs.writeFileSync(path.join(tmp, 'ncdr_stop'), ''); ok(/停用/.test(N.why({}, at(23), tmp)), '④放 ncdr_stop 就停用');
  srv.close(); fs.rmSync(dir, {recursive: true}); fs.rmSync(tmp, {recursive: true});
  console.log(f ? `FAIL ${f}` : '全部通過'); process.exit(f ? 1 : 0);
})();
