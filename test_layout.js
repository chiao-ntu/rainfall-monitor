// 版面（layout.js）、影響建物（impact.js）、3D 檢視（view3d.js）：搬動後不可少任何一個按鈕，日期、模式、手機面板都要能用。
// 執行：node test_layout.js（需先在 8899 埠提供本目錄，頁面 _local.html）
const fs = require('fs'), puppeteer = require('puppeteer');
const exe = [process.env.PUPPETEER_EXECUTABLE_PATH, '/usr/bin/google-chrome', '/opt/pw-browsers/chromium/chrome-linux/chrome'].find(p=>p && fs.existsSync(p));
let n = 0, bad = 0;
const ok = (c, m)=>{ n++; if(!c){ bad++; console.log('✗', m); } }, wait = t=>new Promise(r=>setTimeout(r, t));
(async()=>{
  const b = await puppeteer.launch({args:['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], ...(exe ? {executablePath:exe} : {})}), errs = [];
  const open = async(q, w, h, touch, raw)=>{ const c = await b.createBrowserContext(), g = await c.newPage(); g.on('pageerror', e=>errs.push(e.message)); if(raw){ await g.setRequestInterception(true); g.on('request', r=>/layout\.js/.test(r.url()) ? r.abort() : r.continue()); } await g.setViewport({width:w, height:h, isMobile:!!touch, hasTouch:!!touch}); await g.goto(`http://127.0.0.1:8899/_local.html${q}`, {waitUntil:'domcontentloaded', timeout:60000}); await wait(8000); return g; };
  const all = ()=>[...document.querySelectorAll('button,select,input,a')].map(e=>(e.id || '') + '|' + (e.getAttribute('onclick') || e.getAttribute('onchange') || e.getAttribute('oninput') || e.getAttribute('href') || '')).filter(x=>x !== '|' && !/^\|javascript|focusTown/.test(x));
  //  layout.js 沒載入時就是原本的排列：搬動後不可少任何一個
  const o = await open('', 1500, 850, false, true), d = await open('', 1500, 850), A = await o.evaluate(all), B = new Set(await d.evaluate(all));
  ok(!(await o.evaluate(()=>document.body.classList.contains('ui2'))) && A.length > 100, 'layout.js 載入失敗時，原本的排列照常可用'); ok(A.filter(x=>!B.has(x)).length === 0, '搬動後少了：' + A.filter(x=>!B.has(x)).slice(0, 5));
  await o.close();
  ok(await d.evaluate(()=>{ const r = document.getElementById('map').getBoundingClientRect(); return r.width === innerWidth && r.height === innerHeight; }), '地圖滿版');
  ok(await d.evaluate(()=>{ const R = ['hdr', 'u2-rail', 'lsb', 'sb', 'ctrl'].map(k=>[k, document.getElementById(k).getBoundingClientRect()]); return R.every(([k, r])=>r.width > 40 && r.height > 40 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight) && R.every(([k, r], i)=>R.slice(i + 1).every(([, q])=>r.right <= q.left + 1 || q.right <= r.left + 1 || r.bottom <= q.top + 1 || q.bottom <= r.top + 1)); }), '五個面板都在畫面內、互不重疊');
  ok(await d.evaluate(()=>!document.getElementById('bLayout') && !localStorage.getItem('formosa-ui') && [...document.querySelectorAll('#hdr .sub a')].map(a=>a.textContent).join() === '臺大天災中心,林得恩,許博超,周貝珊,趙俊傑'), '沒有新舊版面切換；署名順序');
  ok(await d.evaluate(()=>[...document.querySelectorAll('#u2-rail>button')].map(x=>x.textContent).join() === '警戒,短時監測,影響建物,災害潛勢,颱風,公共設施,交通,底圖'), '左側圖示列');
  for(const s of ['#bAr6', '#u2-rail>button:last-child', '.u2-mdl .dd-btn', '#hdr .dd-btn']){ await d.click(s); await wait(300); ok(await d.evaluate(()=>{ const m = [...document.querySelectorAll('.dd-menu')].filter(e=>e.style.display === 'block'); if(m.length !== 1) return false; const r = m[0].getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height > 30; }), s + ' 的選單打開後在畫面內'); await d.click(s); await wait(100); }
  ok(await d.evaluate(()=>{ const x = i=>document.getElementById(i).getBoundingClientRect().left; return x('bpast3') < x('bpast0') && x('bpast0') < x('bToday') && x('bToday') < x('bday2') && x('bday2') < x('bday5'); }), '由左到右：觀測、預測，日期由舊到新');
  await d.evaluate(()=>document.getElementById('bpast2').click()); await wait(500);
  ok(await d.evaluate(()=>winKey === 'past2' && document.getElementById('model-row-wrap').classList.contains('u2-off') && /觀測/.test(document.getElementById('u2-val').textContent)), '看觀測時模式變成不可選');
  await d.evaluate(()=>document.getElementById('bday3').click()); await d.evaluate(()=>document.getElementById('mEcmwf').click()); await wait(500);
  ok(await d.evaluate(()=>winKey === 'day3' && forecastModel === 'ecmwf' && !document.getElementById('model-row-wrap').classList.contains('u2-off') && [...document.querySelectorAll('.u2-mdl .dd-btn')].some(x=>/ECMWF/.test(x.textContent) && x.classList.contains('on')) && /ECMWF/.test(document.getElementById('u2-val').textContent)), '選了日期與模式，按鈕與右側文字都看得到');
  ok(await d.evaluate(()=>document.getElementById('bCust').nextElementSibling === document.getElementById('bCustomScale') && document.getElementById('mCwaf').parentElement === document.getElementById('mBlend').parentElement), '範圍與色階相鄰；CWA+F 屬於融合');
  await d.evaluate(()=>setWin('today')); await d.click('#u2-play'); await wait(2200); await d.click('#u2-play'); const k1 = await d.evaluate(()=>winKey); await wait(1200); ok(k1 !== 'today' && await d.evaluate(k=>winKey === k, k1), `播放：往後切換，按了暫停就停（${k1}）`);
  await d.click('#sb-toggle'); ok(await d.evaluate(()=>getComputedStyle(document.getElementById('sb')).display === 'none' && document.getElementById('dock').getBoundingClientRect().right > innerWidth - 30), '右側面板可以收起來，時間列跟著變寬'); await d.click('#sb-toggle');
  await d.click('#sb-full'); await wait(400); ok(await d.evaluate(()=>document.getElementById('sb').getBoundingClientRect().width > innerWidth * .8), '右側面板可以放到全螢幕'); await d.click('#sb-full'); await wait(400);
  //  縮放到縣市時避開面板
  await d.evaluate(()=>pickCounty('南投縣')); await wait(1500); ok(await d.evaluate(()=>{ const s = document.getElementById('sb').getBoundingClientRect(), l = document.getElementById('lsb').getBoundingClientRect(), a = map.latLngToContainerPoint([23.45, 120.62]), c = map.latLngToContainerPoint([24.24, 121.35]); return a.x > l.right - 2 && c.x < s.left + 2; }), '縮放到縣市時，範圍落在面板之間');
  // 過了半夜、資料還是前一天的：地圖時間列與按鈕必須是同一天
  const lbl = await d.evaluate(()=>{ const R = [], keep = BASE_TIME; for(const n of [0, 1]){ BASE_TIME = new Date(Date.now() - n * 864e5); for(const k of ['today', 'day2', 'day4', 'past1']){ setWin(k); _syncTimeNav(); const m = k.match(/\d+/), x = DATA_DAY(); x.setDate(x.getDate() + (k === 'today' ? 0 : k[0] === 'd' ? +m[0] - 1 : -+m[0] - 1)); const w = `${x.getMonth() + 1}/${x.getDate()}`, t = document.getElementById('time-nav-label').textContent; if(!t.startsWith(w + '（')) R.push([n, k, w, t]); } } BASE_TIME = keep; setWin('today'); return R; }); ok(!lbl.length, '時間列日期以資料日為準 ' + JSON.stringify(lbl));
  // 對話附圖不可以改到面板自己的設定
  ok(await d.evaluate(()=>{ const g = ()=>['ct-metric', 'ct-from', 'ct-to', 'margin-metric'].map(i=>document.getElementById(i).value).join() + [winKey, forecastModel, _pickedCounty, _hourIdx, _ctForce].join(), a = g(); askToggle(); ['countyMargin', 'countyObs', 'countyEtr', 'county'].forEach(k=>_askChart(k, {c:'宜蘭縣', t:''}, [0, 2])); _askChart('margin', {c:'宜蘭縣', t:'南澳鄉'}, [0, 0]); return a === g() && document.querySelectorAll('#ask-log canvas').length === 5; }), '對話附圖畫得出來，且不影響面板設定');
  // 影響建物：面板、村里彙整、清單
  await d.evaluate(()=>{ if(document.getElementById('ask').classList.contains('on')) askToggle(); });
  ok(await d.evaluate(()=>toggleImpact(true).then(()=>Ahead.load()).then(()=>Impact.S.fcmax != null && Math.abs(Impact.S.R - Math.min(650, Impact.S.fcmax)) < 1 && /未來 72 小時/.test(document.getElementById('im-fcm').textContent))), '影響建物：打開時先看預測時段的雨量');
  await d.evaluate(()=>toggleImpact(true, {R:500}).then(()=>Impact.go('嘉義縣民雄鄉'))); await wait(6000);
  ok(await d.evaluate(()=>/^1,040/.test(document.querySelector('.im-big').textContent) && document.querySelectorAll('.im-tb tr[data-v]').length === 8 && /下載 1,040 棟清單/.test(document.querySelector('.im-csv').textContent)), '影響建物：嘉義縣民雄鄉 500 毫米 1,040 棟，村里彙整與清單');
  ok(await d.evaluate(()=>{ let t = ''; const c = URL.createObjectURL; URL.createObjectURL = x=>{ window._b = x; return 'blob:x'; }; const a = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function(){ window._n = this.download; }; document.querySelector('.im-csv').click(); URL.createObjectURL = c; HTMLAnchorElement.prototype.click = a; return window._b.text().then(s=>{ const L = s.trim().split('\r\n'); return L.length === 1041 && /村里/.test(L[0]) && L[1].split('","').length === L[0].split('","').length && /民雄鄉/.test(L[1]) && /500毫米\.csv$/.test(window._n); }); }), '下載的清單：每一棟一列，欄位對齊');
  await d.click('.im-tb tr[data-v]'); await wait(500); ok(await d.evaluate(()=>document.querySelectorAll('.im-b').length > 0), '點村里列出每一棟'); await d.evaluate(()=>{ const e = document.getElementById('im-r'); e.value = 180; e.oninput({target:e}); }); await wait(600); ok(await d.evaluate(()=>/^—/.test(document.querySelector('.im-big').textContent) && /沒有官方的淹水模擬/.test(document.getElementById('body-impact').textContent)), '200 毫米以下不給數字');
  await d.evaluate(()=>Impact.haz('slope').then(()=>Impact.go('花蓮縣秀林鄉'))); await wait(5000); ok(await d.evaluate(()=>{ const t = document.getElementById('body-impact').textContent; return /影響範圍內總共 882 棟/.test(t) && /下載 882 棟清單/.test(t); }), '坡地：同一棟不重複計算，面板和清單相同');
  // 2D／3D 切換：圖層都帶過去、點選與切回來都正常
  if(await d.evaluate(()=>can3d())){
    await d.evaluate(()=>{ toggleImpact(false); map.setView([23.7, 120.95], 8, {animate:false}); }); await wait(800); await d.evaluate(()=>toggle3d(true)); await wait(9000);
    ok(await d.evaluate(()=>document.body.classList.contains('is3d') && View3D.V.on && View3D.src.VtownPane && View3D.src.VtownPane.ids.split(',').length === 368 && document.getElementById('b3d').classList.contains('on')), '3D：368 個鄉鎮市區的著色都帶過去');
    ok(await d.evaluate(()=>{ const s = View3D.src.VtownPane, l = Object.values(map._layers).find(x=>x instanceof L.Polygon && x._renderer && x._renderer.options.pane === 'townPane'), g = s.ids; l.setStyle({fillColor:'#123456'}); View3D.sync(); return View3D.src.VtownPane.st.get(l._leaflet_id).fc === '#123456' && View3D.src.VtownPane.ids === g; }), '2D 換顏色，3D 跟著換，形狀不重傳');
    const p = await d.evaluate(()=>{ const c = map.latLngToContainerPoint([23.72, 120.95]), r = document.getElementById('map').getBoundingClientRect(), e = map.containerPointToLatLng(c); return [r.left + c.x, r.top + c.y, e.lat, e.lng]; }); ok(Math.abs(p[2] - 23.72) < .03 && Math.abs(p[3] - 120.95) < .03, '畫面位置與經緯度可以來回換算');
    await d.mouse.move(p[0] - 4, p[1]); await d.mouse.move(p[0], p[1]); await wait(1500); await d.mouse.click(p[0], p[1]); await wait(2500); ok(await d.evaluate(()=>!!selected && ['南投縣'].includes(selected.county)), '3D 點得到鄉鎮市區');
    await d.evaluate(()=>toggle3d(false)); await wait(3000); ok(await d.evaluate(()=>!document.body.classList.contains('is3d') && map.dragging.enabled() && !Object.prototype.hasOwnProperty.call(map, 'latLngToLayerPoint') && document.getElementById('b2d').classList.contains('on')), '切回 2D，地圖操作還原');
  }else console.log('  （這個環境沒有 WebGL 2，略過 3D 測試）');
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
