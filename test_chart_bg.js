// 圖表的底色要畫進圖裡：座標軸那一圈如果是透明的，在系統裡看起來正常，複製出去貼到白底就看不到字。
// 執行：node test_chart_bg.js（需先在 8899 埠提供本目錄，頁面 _local.html）
const fs = require('fs'), puppeteer = require('puppeteer');
const exe = [process.env.PUPPETEER_EXECUTABLE_PATH, '/usr/bin/google-chrome', '/opt/pw-browsers/chromium/chrome-linux/chrome'].find(p=>p && fs.existsSync(p));
let n = 0, bad = 0; const ok = (c, m)=>{ n++; if(!c) bad++; console.log(c ? '✓' : '✗', m); }, wait = t=>new Promise(r=>setTimeout(r, t));
(async()=>{
  const b = await puppeteer.launch({args:['--no-sandbox', '--disable-dev-shm-usage'], protocolTimeout:240000, ...(exe ? {executablePath:exe} : {})}), g = await b.newPage(), errs = []; g.on('pageerror', e=>errs.push(e.message));
  await g.setViewport({width:1500, height:1000}); await g.goto('http://127.0.0.1:8899/_local.html', {waitUntil:'domcontentloaded', timeout:60000}); await wait(8000);
  //  看得到的圖表都檢查（地圖上的疊圖本來就該透明，不算）
  const clear = ()=>g.evaluate(()=>[...document.querySelectorAll('canvas')].filter(c=>c.offsetParent && c.width > 40 && !c.closest('.leaflet-pane,.maplibregl-map') && !c.classList.contains('flow')).map(c=>{ const x = c.getContext('2d'); if(!x) return null; const d = x.getImageData(0, 0, c.width, c.height).data; let t = 0; for(let i = 3; i < d.length; i += 4) if(d[i] < 250) t++; return [c.id || (c.closest('[id]') || {}).id, t]; }).filter(Boolean));
  const all = (r, m, k)=>ok(r.length >= k && r.every(q=>q[1] === 0), `${m}：${r.length} 張圖都沒有透明的地方${r.some(q=>q[1]) ? '；有問題：' + r.filter(q=>q[1]).map(q=>q[0]) : ''}`);
  all(await clear(), '全臺圖表', 2);
  await g.evaluate(()=>{ const t = TOWNSHIPS.find(x=>x.township === '烏來區'); selected = t; updateInfo(t); document.querySelectorAll('#info canvas, #sb details').forEach(e=>{ if('open' in e) e.open = true; }); }); await wait(2500); all(await clear(), '鄉鎮圖表', 2);
  await g.evaluate(()=>typeof CwaWin !== 'undefined' && CwaWin.open()); await wait(2500); const c = (await clear()).filter(q=>q[0] === 'cwc'); all(c, '氣象署對照', 2);
  //  剖面：合成一條線，不靠即時資料
  const s = fs.readFileSync('short.js', 'utf8'), a = s.slice(s.indexOf('async function section'), s.indexOf('\n}', s.indexOf('async function section')));
  ok(a.indexOf("fillStyle = '#071421'; g.fillRect(0, 0, W, Hh)") > 0 && a.indexOf('g.fillText(head') > 0 && /g\/kg·m\/s/.test(a) && /資料：中央氣象署/.test(a), '水氣剖面：底色、標題、單位、資料來源都畫在同一張圖裡');
  ok(!errs.length, '沒有程式錯誤 ' + errs.slice(0, 2)); await b.close(); console.log(`${n - bad}/${n} 通過`); process.exit(bad ? 1 : 0);
})();
