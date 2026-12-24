// 預報校驗獨立頁 verify.html（2026-12-24）
//
// 守住：
//   ① 模式名稱、排除清單與 index.html 一致（兩個檔各有一份，漏改一邊就對不起來）
//   ② 首頁不下載校驗資料；校驗頁只讀 lead_stats.json 與 verify.json，不讀 data.json
//   ③ 比較各模式時只用「當天都有資料」的共同樣本
//   ④ 門檻、期間、模式勾選都會改變圖；顏色跟著模式走，不隨勾選改變
//   ⑤ 沒有 lead_stats.json（剛部署）時，逐日校驗照常、不跳任何警示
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
  ok(reqs.includes('lead_stats.json') && reqs.includes('verify.json') && !reqs.includes('data.json'), '②只讀兩個校驗檔，不讀 data.json');
  const R = await pg.evaluate(()=>{
    const o = {}, svg = id => document.querySelector('#' + id + ' svg').outerHTML;
    o.fss0 = svg('ld-fss'); o.head0 = $('ld-head').textContent; o.n0 = _common(['blend', 'ecmwf', 'aifs', 'gfs'], '1').n; o.nb = _common(['blend'], '1').n;
    o.manual = _days().filter(d=>['blend', 'ecmwf', 'aifs', 'gfs'].every(m=>d[m] && d[m]['1'])).length;
    $('ld-thr').value = '30'; renderLead(); o.fss30 = svg('ld-fss'); $('ld-thr').value = '10';
    setWin('30'); o.win30 = svg('ld-fss'); setWin('60');
    o.c0 = [...document.querySelectorAll('#ld-fss svg text')].map(x=>x.textContent).includes('EC-AIFS');
    toggleModel('ecmwf'); const t = document.querySelector('#ld-fss svg').outerHTML; o.aifsColor = t.includes('#9085e9'); o.noEc = !t.includes('#3987e5'); toggleModel('ecmwf');
    o.back = svg('ld-fss') === o.fss0; o.acc = document.querySelectorAll('#ld-acc svg').length; o.pod = !!document.querySelector('#ld-pod svg path');
    //  FSS 上限為 1、門檻在 0.5–1 之間
    const C = _common(['blend'], '1'), s = _score(C.sum.blend, 10); o.s = s;
    o.over = document.documentElement.scrollWidth <= innerWidth + 1;
    return o;
  });
  ok(R.n0 === R.manual && R.n0 > 0 && R.n0 <= R.nb, `③共同樣本 ${R.n0} 天（只看 FORMOSA 為 ${R.nb} 天）`);
  ok(R.fss30 !== R.fss0 && R.win30 !== R.fss0, '④門檻與期間會改變圖');
  ok(R.aifsColor && R.noEc && R.back, '④取消勾選只拿掉那一條，其他模式顏色不變，勾回來完全復原');
  ok(R.acc >= 1 && R.pod, '④累積雨量與報到／白報兩張圖都畫得出來');
  ok(R.s.fss > 0 && R.s.fss <= 1 && R.s.base >= 0.5 && R.s.base < 1 && R.s.pod >= 0 && R.s.pod <= 1, `④分數範圍合理（FSS ${R.s.fss.toFixed(2)}、門檻 ${R.s.base.toFixed(2)}）`);
  ok(R.over, '④頁面沒有橫向溢出');
  ok(!pg._e.length, '④無執行期錯誤、無彈出視窗 ' + pg._e.join('|'));
  hide.add('lead_stats.json');
  const p2 = await open();
  const Q = await p2.evaluate(()=>({h: getComputedStyle(document.getElementById('s-lead')).display, t: document.querySelectorAll('#vf-table tr').length}));
  ok(Q.h === 'none' && Q.t > 3 && !p2._e.length, `⑤沒有 lead_stats.json：分時距區塊收起、逐日校驗照常（${Q.t} 列）、不跳警示`);
  await b.close(); srv.close(); console.log(f ? `FAIL ${f}` : '全部通過'); process.exit(f ? 1 : 0);
})();
