// 內容安全政策（CSP）：本站功能照常，外部程式擋得下來
//   ① 首頁、回看、校驗頁、空白地圖：沒有任何內容被擋、沒有執行期錯誤
//   ② 首頁下載影片用的畫面擷取（html2canvas，按了才載入）、背景計時（Worker）、各圖層按鈕都能用
//   ③ 塞入外部程式、改寫網址基準 → 被擋
// 執行：node test_csp.js
const fs = require('fs'), path = require('path'), http = require('http'), puppeteer = require('puppeteer');
let f = 0; const ok = (c, m)=>{ console.log((c ? 'OK  ' : '!!  ') + m); if(!c) f++; };
(async()=>{
  const srv = http.createServer((q, r)=>{ const p = path.join(__dirname, decodeURIComponent(q.url.split('?')[0]).slice(1)); if(!p.startsWith(__dirname) || !fs.existsSync(p) || fs.statSync(p).isDirectory()){ r.writeHead(404); return r.end(); }
    r.writeHead(200, {'Content-Type': ({'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png'})[path.extname(p)] || 'application/json'}); fs.createReadStream(p).pipe(r); }).listen(0, '127.0.0.1');
  await new Promise(r=>srv.on('listening', r));
  const E = [process.env.PUPPETEER_EXECUTABLE_PATH].find(p=>p && fs.existsSync(p)), b = await puppeteer.launch(Object.assign({args: ['--no-sandbox', '--disable-dev-shm-usage']}, E ? {executablePath: E} : {}));
  const open = async u=>{ const g = await b.newPage(); g._e = []; await g.setViewport({width: 1400, height: 900}); g.on('pageerror', e=>g._e.push(String(e).slice(0, 160)));
    await g.evaluateOnNewDocument(()=>{ window.__v = []; document.addEventListener('securitypolicyviolation', e=>__v.push(e.violatedDirective + ' ' + e.blockedURI)); });
    await g.goto(`http://127.0.0.1:${srv.address().port}/${u}`, {waitUntil: 'domcontentloaded', timeout: 60000}); return g; };
  const stem = fs.readdirSync('archive/maps').filter(x=>/^\d{10}\.json\.gz$/.test(x)).sort().pop().slice(0, 10);
  for(const [u, w] of [['index.html', 'window.TOWNSHIPS || typeof TOWNSHIPS !== "undefined" && TOWNSHIPS.length > 300'], ['index.html?replay=' + stem, 'typeof TOWNSHIPS !== "undefined" && TOWNSHIPS.length > 300'], ['verify.html', 'window.VERIFY_READY'], ['taiwan_blank_map.html', 'typeof L !== "undefined"']]){
    const g = await open(u); await g.waitForFunction(w, {timeout: 60000}); await new Promise(r=>setTimeout(r, 2500));
    if(u === 'index.html'){
      const R = await g.evaluate(async ()=>{ const o = {n: 0};
        for(const e of [...document.querySelectorAll('button')].filter(e=>e.offsetParent && /setModel|setView|toggle|setLayer|setMode/i.test(e.getAttribute('onclick') || ''))){ try{ e.click(); o.n++; }catch(x){ o.err = String(x); } await new Promise(r=>setTimeout(r, 30)); }
        const d = document.createElement('div'); d.textContent = 'x'; d.style.cssText = 'width:20px;height:20px'; document.body.append(d); try{ if(typeof html2canvas !== 'function') await _lib('vendor/html2canvas.min.js'); o.shot = (await html2canvas(d, {logging: false})).width > 0; }catch(x){ o.shot = String(x); } d.remove();
        o.wk = await new Promise(r=>{ try{ const w = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>postMessage(1)'], {type: 'text/javascript'}))); w.onmessage = ()=>r(true); w.onerror = ()=>r(false); w.postMessage(1); setTimeout(()=>r(false), 12000); }catch(x){ r(false); } });
        return o; });
      ok(R.n > 5 && !R.err && R.shot === true && R.wk, `②${R.n} 個按鈕、影片用的畫面擷取、背景計時正常 ${R.err || (R.shot === true && R.wk ? "" : `擷取 ${R.shot}、計時 ${R.wk}`)}`);
    }
    const v = await g.evaluate(()=>__v); ok(!v.length && !g._e.length, `①${u}：沒有內容被擋、沒有錯誤 ${v.concat(g._e).slice(0, 3).join('｜')}`);
    const x = await g.evaluate(async ()=>{ const s = document.createElement('script'); s.src = 'https://evil.example/x.js'; document.head.append(s); const h = document.baseURI, z = document.createElement('base'); z.href = 'https://evil.example/'; document.head.prepend(z); await new Promise(r=>setTimeout(r, 400)); return [__v.some(t=>/script-src.*evil/.test(t)), document.baseURI === h]; });
    ok(x[0] && x[1], `③${u}：外部程式與改寫網址基準被擋`); await g.close();
  }
  await b.close(); srv.close(); console.log(f ? `FAIL ${f}` : '全部通過'); process.exit(f ? 1 : 0);
})();
