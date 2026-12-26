// 新版面（layout.js）：搬動後不可少任何一個按鈕，日期、模式、手機面板都要能用。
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
  ok(!(await o.evaluate(()=>document.body.classList.contains('ui2'))) && !(await (await open('', 1500, 850)).evaluate(()=>document.body.classList.contains('ui2'))), '電腦沒選過時用舊版面');
  const seq = await d.evaluate(()=>['past-btns', 'future1h-btns', 'day-btns'].map(k=>document.getElementById(k).getBoundingClientRect().left));
  ok(seq[0] < seq[1] && seq[1] < seq[2], '由左到右：觀測、逐時、預測');
  ok(await d.evaluate(()=>{ const x = i=>document.getElementById(i).getBoundingClientRect().left; return x('bpast3') < x('bpast0') && x('bToday') < x('bday2') && x('bday2') < x('bday5'); }), '日期由舊到新');
  await d.evaluate(()=>document.getElementById('bpast2').click()); await wait(500);
  ok(await d.evaluate(()=>winKey === 'past2' && document.getElementById('model-row-wrap').classList.contains('u2-off')), '看觀測時模式變成不可選');
  await d.evaluate(()=>document.getElementById('bday3').click()); await d.evaluate(()=>document.getElementById('mEcmwf').click()); await wait(500);
  ok(await d.evaluate(()=>winKey === 'day3' && forecastModel === 'ecmwf' && !document.getElementById('model-row-wrap').classList.contains('u2-off') && [...document.querySelectorAll('.u2-mdl .dd-btn')].map(x=>x.classList.contains('on')).join() === 'false,true,false' && document.querySelectorAll('.u2-mdl .dd-btn')[1].textContent.includes('ECMWF')), '選到的模式寫在分類按鈕上');
  // 切換按鈕：網址不變、位置與選擇留著；自訂範圍與色階相鄰；CWA+F 屬於融合
  ok(await d.evaluate(()=>{ const a = document.getElementById('bCust'), b = document.getElementById('bCustomScale'); return a.nextElementSibling === b; }) && await o.evaluate(()=>document.getElementById('bCust').nextElementSibling === document.getElementById('bCustomScale')), '自訂範圍與自訂色階要在隔壁');
  ok(await d.evaluate(()=>document.querySelector('.u2-mdl .dd-btn') && document.getElementById('mCwaf').parentElement === document.getElementById('mBlend').parentElement) && await o.evaluate(()=>{ const x = [...document.getElementById('model-row').children].map(e=>e.id); return x.indexOf('mCwaf') === x.indexOf('mBest') + 1; }), 'CWA+F 放在融合');
  const u0 = await o.evaluate(()=>location.href); ok(!/ui=/.test(u0) && await o.evaluate(()=>document.getElementById('bLayout').textContent === '新版面'), '?ui= 進來後網址要還原');
  await o.evaluate(()=>{ setWin('day3'); setModel('ecmwf'); map.setView([23, 120.3], 11, {animate:false}); }); await wait(300);
  await Promise.all([o.waitForNavigation({timeout:60000}), o.click('#bLayout')]); await wait(8000);
  ok(await o.evaluate(u=>location.href === u && document.body.classList.contains('ui2') && winKey === 'day3' && forecastModel === 'ecmwf' && map.getZoom() === 11 && document.getElementById('bLayout').textContent === '舊版面', u0), '按鈕切到新版面：網址不變、時段與模式與位置留著');
  await Promise.all([o.waitForNavigation({timeout:60000}), o.click('#bLayout')]); await wait(5000);
  ok(await o.evaluate(u=>location.href === u && !document.body.classList.contains('ui2'), u0), '再按一次換回舊版面');
  // 過了半夜、資料還是前一天的：地圖時間列與按鈕必須是同一天
  const lbl = await o.evaluate(()=>{ const R = [], keep = BASE_TIME; for(const n of [0, 1]){ BASE_TIME = new Date(Date.now() - n * 864e5); for(const k of ['today', 'day2', 'day4', 'past1']){ setWin(k); _syncTimeNav(); const m = k.match(/\d+/), x = DATA_DAY(); x.setDate(x.getDate() + (k === 'today' ? 0 : k[0] === 'd' ? +m[0] - 1 : -+m[0] - 1)); const w = `${x.getMonth() + 1}/${x.getDate()}`, t = document.getElementById('time-nav-label').textContent; if(!t.startsWith(w + '（')) R.push([n, k, w, t]); } } BASE_TIME = keep; setWin('today'); return R; }); ok(!lbl.length, '時間列日期以資料日為準 ' + JSON.stringify(lbl));
  // 對話附圖不可以改到面板自己的設定
  ok(await o.evaluate(()=>{ const g = ()=>['ct-metric', 'ct-from', 'ct-to', 'margin-metric'].map(i=>document.getElementById(i).value).join() + [winKey, forecastModel, _pickedCounty, _hourIdx, _ctForce].join(), a = g(); askToggle(); ['countyMargin', 'countyObs', 'countyEtr', 'county'].forEach(k=>_askChart(k, {c:'宜蘭縣', t:''}, [0, 2])); _askChart('margin', {c:'宜蘭縣', t:'南澳鄉'}, [0, 0]); return a === g() && document.querySelectorAll('#ask-log canvas').length === 5; }), '對話附圖畫得出來，且不影響面板設定');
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
