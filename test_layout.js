// 精簡版面（layout.js）：搬動後不可少任何一個按鈕，日期、模式、手機面板都要能用。
// 執行：node test_layout.js（需先在 8899 埠提供本目錄，頁面 _local.html）
const fs = require('fs'), puppeteer = require('puppeteer');
const exe = [process.env.PUPPETEER_EXECUTABLE_PATH, '/usr/bin/google-chrome', '/opt/pw-browsers/chromium/chrome-linux/chrome'].find(p=>p && fs.existsSync(p));
let n = 0, bad = 0;
const ok = (c, m)=>{ n++; if(!c){ bad++; console.log('✗', m); } }, wait = t=>new Promise(r=>setTimeout(r, t));
(async()=>{
  const b = await puppeteer.launch({args:['--no-sandbox', '--disable-dev-shm-usage'], ...(exe ? {executablePath:exe} : {})}), errs = [];
  const open = async(q, w, h, touch)=>{ const c = await b.createBrowserContext(), g = await c.newPage(); g.on('pageerror', e=>errs.push(e.message)); await g.setViewport({width:w, height:h, isMobile:!!touch, hasTouch:!!touch}); await g.goto('http://127.0.0.1:8899/_local.html' + q, {waitUntil:'domcontentloaded'}); await wait(6500); return g; };
  const all = ()=>[...document.querySelectorAll('button,select,input,a')].map(e=>(e.id || '') + '|' + (e.getAttribute('onclick') || e.getAttribute('onchange') || e.getAttribute('oninput') || e.getAttribute('href') || '') + '|' + (e.id ? '' : e.textContent.trim()));
  const o = await open('?ui=old', 1500, 850), d = await open('?ui=new', 1500, 850), A = await o.evaluate(all), B = new Set(await d.evaluate(all));
  ok(A.filter(x=>!B.has(x)).length === 0, '搬動後少了：' + A.filter(x=>!B.has(x)).slice(0, 5));
  const top = g=>g.evaluate(()=>document.getElementById('main').getBoundingClientRect().top), t0 = await top(o), t1 = await top(d);
  ok(t1 < t0 * .6, `上方控制列要變矮：${t0} → ${t1}`);
  ok(!(await o.evaluate(()=>document.body.classList.contains('ui2'))) && !(await (await open('', 1500, 850)).evaluate(()=>document.body.classList.contains('ui2'))), '電腦預設維持原版面');
  const seq = await d.evaluate(()=>['past-btns', 'future1h-btns', 'day-btns'].map(k=>document.getElementById(k).getBoundingClientRect().left));
  ok(seq[0] < seq[1] && seq[1] < seq[2], '由左到右：觀測、逐時、預測');
  ok(await d.evaluate(()=>{ const x = i=>document.getElementById(i).getBoundingClientRect().left; return x('bpast3') < x('bpast0') && x('bToday') < x('bday2') && x('bday2') < x('bday5'); }), '日期由舊到新');
  await d.evaluate(()=>document.getElementById('bpast2').click()); await wait(500);
  ok(await d.evaluate(()=>winKey === 'past2' && document.getElementById('model-row-wrap').classList.contains('u2-off')), '看觀測時模式變成不可選');
  await d.evaluate(()=>document.getElementById('bday3').click()); await d.evaluate(()=>document.getElementById('mEcmwf').click()); await wait(500);
  ok(await d.evaluate(()=>winKey === 'day3' && forecastModel === 'ecmwf' && !document.getElementById('model-row-wrap').classList.contains('u2-off') && [...document.querySelectorAll('.u2-mdl .dd-btn')].map(x=>x.classList.contains('on')).join() === 'false,true,false' && document.querySelectorAll('.u2-mdl .dd-btn')[1].textContent.includes('ECMWF')), '選到的模式寫在分類按鈕上');
  const m = await open('', 390, 780, true), size = ()=>m.evaluate(()=>{ const r = document.getElementById('map').getBoundingClientRect(); return [r.width, r.height]; }), s = await size();
  ok(await m.evaluate(()=>document.body.classList.contains('ui2')) && s[0] === 390 && s[1] > 600, '手機：地圖占滿 ' + s);
  for(const k of ['ctrl', 'lsb', 'sb']){ await m.click(`#u2-nav [data-k=${k}]`); await wait(250); ok(await m.evaluate(k=>{ const r = document.getElementById(k).getBoundingClientRect(); return r.width === 390 && r.height > 200 && document.documentElement.scrollWidth <= 390; }, k), '手機面板 ' + k); }
  await m.click('#u2-nav [data-k=ctrl]'); await wait(250); await m.evaluate(()=>document.getElementById('bday3').click()); await wait(300);
  ok(await m.evaluate(()=>winKey === 'day3' && !document.body.className.includes('u2s-')), '手機選了日期就回到地圖');
  await m.click('#u2-nav [data-k=ask]'); await wait(900);
  ok(await m.evaluate(()=>document.getElementById('ask').classList.contains('on') && document.querySelectorAll('#ask-log p').length === 1), '手機開 FORMOSA 說');
  ok(!errs.length, '頁面錯誤：' + errs.slice(0, 3));
  await b.close(); console.log(`${n - bad}/${n} 通過`); process.exit(bad ? 1 : 0);
})();
