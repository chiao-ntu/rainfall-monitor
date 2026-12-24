// 預報校驗獨立頁 verify.html（2026-12-24）
//
// 守住：
//   ① 模式名稱、排除清單與 index.html 一致（兩個檔各有一份，漏改一邊就對不起來）
//   ② 首頁不下載校驗資料；校驗頁只讀 archive/verify/ 與 verify.json，不讀 data.json
//   ③ 共同樣本固定：勾選、取消模式只會多一條、少一條線，其他數值一個都不變
//   ④ 雨量、門檻、指標、範圍、期間、降雨型態、圖的種類都有作用；分數等於由原始統計直接計算的結果
//   ⑤ 交叉比對六種面向都畫得出來，與上方圖同一套數字
//   ⑥ 沒有 archive/verify（剛部署）時，逐日校驗照常、不跳任何警示
// 執行：node test_verify_page.js
const fs = require('fs'), path = require('path'), http = require('http');
const puppeteer = require('puppeteer');
const _EXEC = [process.env.PUPPETEER_EXECUTABLE_PATH, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find(p=>p && fs.existsSync(p));
const L = {args: ['--no-sandbox', '--disable-dev-shm-usage']}; if(_EXEC) L.executablePath = _EXEC;
let f = 0; const ok = (c, m)=>{ console.log((c ? 'OK  ' : '!!  ') + m); if(!c) f++; };
const idx = fs.readFileSync('index.html', 'utf8'), ver = fs.readFileSync('verify.html', 'utf8');
const obj = (s, n)=>{ const i = s.indexOf(`const ${n} = {`), j = s.indexOf('};', i); return new Function('return ' + s.slice(s.indexOf('{', i), j + 1))(); };
const blk = s => /const BLEND_BLOCK = new Set\((\[[^\]]*\])\)/.exec(s)[1].replace(/\s/g, '');

const A = obj(idx, 'MODEL_LABEL'), B = obj(ver, 'MODEL_LABEL');
ok(Object.keys(B).every(k=>A[k] === B[k]), '①模式名稱與首頁一致' + Object.keys(B).filter(k=>A[k] !== B[k]).map(k=>` ${k}`));
ok(blk(idx) === blk(ver), '①排除清單與首頁一致');
const py = fs.readFileSync('fetch_rainfall.py', 'utf8');
ok(/ADAPT_BLOCK = \('cma', 'icon'\)/.test(py) && /BLOCK = \('cma', 'icon'\)/.test(fs.readFileSync('formosa_lead.py', 'utf8')), '①排除清單與後端兩支程式一致');

(async()=>{
  let hide = new Set(), reqs = [];
  const srv = http.createServer((q, r)=>{
    const n = decodeURIComponent(q.url.split('?')[0]).slice(1); reqs.push(n);
    const p = path.join(__dirname, n);
    if(hide.has(n) || !p.startsWith(__dirname) || !fs.existsSync(p)){ r.writeHead(404); return r.end(); }
    r.writeHead(200, {'Content-Type': n.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/json'}); fs.createReadStream(p).pipe(r);
  }).listen(0, '127.0.0.1');
  await new Promise(r=>srv.on('listening', r));
  const url = `http://127.0.0.1:${srv.address().port}/verify.html`, b = await puppeteer.launch(L);
  const open = async ()=>{ const pg = await b.newPage(); pg._e = []; pg.on('pageerror', e=>pg._e.push(String(e))); pg.on('dialog', d=>{ pg._e.push('dialog ' + d.message()); d.dismiss(); });
    await pg.setViewport({width: 1280, height: 900}); await pg.goto(url, {waitUntil: 'domcontentloaded'}); await pg.waitForFunction('window.VERIFY_READY', {timeout: 30000}); return pg; };
  const pg = await open();
  const seen = n => reqs.some(r=>r.includes(n));
  ok(seen('archive/verify/index.json') && seen('verify.json') && !seen('data.json') && !seen('lead_stats.json'), '②只讀 archive/verify 與 verify.json，不讀 data.json');
  const R = await pg.evaluate(async ()=>{
    const o = {}, set = (id, v)=>{ $(id).value = v; }, fig = ()=>$('ld-fig').innerHTML, line = m=>{ const c = colorOf(m); return [...document.querySelectorAll('#ld-fig svg path')].filter(p=>p.getAttribute('stroke') === c).map(p=>p.getAttribute('d')).join('|'); };
    //  ③ 固定共同樣本
    const f0 = fig(), a0 = line('aifs'), me0 = line('formosa'), t0 = $('cx-tab').innerHTML;
    toggleModel('ecmwf'); o.noEc = !fig().includes(COLOR.ecmwf); o.keep = line('aifs') === a0 && line('formosa') === me0 && $('cx-tab').innerHTML === t0;
    toggleModel('jma'); toggleModel('ukmo'); o.keep2 = line('aifs') === a0 && line('formosa') === me0; toggleModel('ukmo'); toggleModel('jma'); toggleModel('ecmwf'); o.back = fig() === f0;
    //  ④ 每個條件都有作用
    o.chg = {}; const chk = async (id, v, f)=>{ const b = fig() + $('cx-tab').innerHTML, k = $(id).value; set(id, v); await f(); o.chg[id + '=' + v] = fig() + $('cx-tab').innerHTML !== b && !/NaN|undefined/.test(fig() + $('cx-tab').innerHTML + $('ld-note').textContent + $('ld-head').textContent); set(id, k); await f(); };
    for(const v of ['1', '2']) await chk('ld-thr', v, renderAll);
    for(const v of Object.keys(MET).slice(1)) await chk('ld-met', v, renderAll);
    for(const v of ['0', '1', '2', '3']) await chk('ld-zone', v, renderAll);
    for(const v of ['30', 'm' + IX.months[IX.months.length - 1], [...$('ld-win').options].find(x=>x.value[0] === 'e').value]) await chk('ld-win', v, setWin);
    for(const x of [...$('ld-wx').options].slice(1)) await chk('ld-wx', x.value, renderAll);
    for(const v of ['day', 'rank']) await chk('ld-view', v, renderAll);
    for(const v of ['w1', 'mid', 'w2', 'w12']) await chk('ld-scale', v, setScale);
    o.same = fig() === f0;
    //  分數與原始統計直接計算相同（全臺、10mm、提前 1 天、FORMOSA）
    const D = common(pick(), '1').days, q = [0, 0, 0, 0, 0, 0]; D.forEach(d=>DAYS[d].formosa['1'].forEach(r=>{ q[0] += r[0] || 0; for(let i = 0; i < 5; i++) q[i + 1] += r[5 + i] || 0; }));
    const T = tally(pick(), ['1'], [0, 1, 2, 3], 0).m.formosa.r; o.fss = [MET.fss.f(T), 1 - q[4] / q[5]]; o.pod = [MET.pod.f(T), q[1] / (q[1] + q[2])]; o.n = D.length;
    const e = (q[1] + q[3]) * (q[1] + q[2]) / q[0]; o.ets = [MET.ets.f(T), (q[1] - e) / (q[1] + q[2] + q[3] - e)];
    o.core = [...common(pick(), '1').core]; o.all = D.every(d=>o.core.every(m=>DAYS[d][m] && DAYS[d][m]['1']));
    //  ⑤ 交叉比對
    o.cx = {}; for(const v of ['lead', 'met', 'zone', 'thr', 'wx', 'month']){ set('cx-dim', v); renderCross(); o.cx[v] = [document.querySelectorAll('#cx-tab tr').length, document.querySelectorAll('#cx-tab th').length, document.querySelectorAll('#cx-tab td.top').length, /NaN|undefined/.test($('cx-tab').innerHTML)]; }
    set('cx-dim', 'lead'); renderCross(); const cell = [...document.querySelectorAll('#cx-tab tr.me td')][2].textContent; o.cell = [cell, fmt('fss', o.fss[0])];
    //  線要細：FORMOSA 不超過 2、其他不超過 1.5
    o.w = Math.max(...[...document.querySelectorAll('#ld-fig svg path')].map(p=>+(p.getAttribute('stroke-width') || 1)));
    o.over = document.documentElement.scrollWidth <= innerWidth + 1;
    o.txt = document.body.innerText;
    return o;
  });
  ok(R.noEc && R.keep && R.keep2, '③增減勾選：其他模式的線與交叉比對表完全不變');
  ok(R.back && R.same, '③勾回來、條件調回來，圖完全復原');
  const bad = Object.keys(R.chg).filter(k=>!R.chg[k]);
  ok(!bad.length, `④${Object.keys(R.chg).length} 種條件都會改變結果、沒有 NaN ${bad.join('、')}`);
  const eq = a => Math.abs(a[0] - a[1]) < 1e-9;
  ok(eq(R.fss) && eq(R.pod) && eq(R.ets) && R.n > 0, `④分數等於原始統計直接計算（FSS ${R.fss[0].toFixed(2)}、命中率 ${R.pod[0].toFixed(2)}、ETS ${R.ets[0].toFixed(2)}，${R.n} 天）`);
  ok(R.all && R.core.length >= 5, `③共同樣本內 ${R.core.length} 個模式每天都有資料`);
  ok(Object.values(R.cx).every(x=>x[0] > 4 && x[1] > 2 && x[2] > 0 && !x[3]), '⑤交叉比對六種面向 ' + JSON.stringify(R.cx));
  ok(R.cell[0] === R.cell[1], `⑤交叉比對與上方圖同一套數字（${R.cell.join(' = ')}）`);
  ok(R.w <= 2, `④線寬上限 ${R.w}`);
  ok(!/白報|報到幾成/.test(R.txt), '④用語：命中率／誤報率');
  ok(R.over, '④頁面沒有橫向溢出');
  ok(!pg._e.length, '④無執行期錯誤、無彈出視窗 ' + pg._e.join('|'));
  await pg.setViewport({width: 390, height: 800}); await new Promise(r=>setTimeout(r, 400));
  ok(await pg.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1), '④手機寬度沒有橫向溢出');
  hide.add('archive/verify/index.json');
  const p2 = await open();
  const Q = await p2.evaluate(()=>({h: getComputedStyle(document.getElementById('s-lead')).display + getComputedStyle(document.getElementById('s-cross')).display, t: document.querySelectorAll('#vf-table tr').length}));
  ok(Q.h === 'nonenone' && Q.t > 3 && !p2._e.length, `⑥沒有 archive/verify：分時距區塊收起、逐日校驗照常（${Q.t} 列）、不跳警示`);
  await b.close(); srv.close(); console.log(f ? `FAIL ${f}` : '全部通過'); process.exit(f ? 1 : 0);
})();
