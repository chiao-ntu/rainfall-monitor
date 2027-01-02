// 縣市排序：全系統都依水保署六個分署、各分署轄下由北到南，和畫面上方「挑選區域」的選單相同
// 執行：node test_county_order.js（需先在 8899 埠提供本目錄，頁面 _local.html）
const fs = require('fs'), puppeteer = require('puppeteer'), exe = [process.env.PUPPETEER_EXECUTABLE_PATH, '/usr/bin/google-chrome', '/opt/pw-browsers/chromium/chrome-linux/chrome'].find(p=>p && fs.existsSync(p));
let n = 0, bad = 0; const ok = (c, m)=>{ n++; if(!c){ bad++; console.log('✗', m); } }, wait = t=>new Promise(r=>setTimeout(r, t)), rd = f=>fs.readFileSync(f, 'utf8');
// ── 三份順序一致（聊天服務上沒有網頁的變數，所以各存一份）
const DC = Function('return ' + rd('index.html').match(/const DISTRICT_COUNTIES = (\{[\s\S]*?\n\});/)[1])(), SEQ = ['臺北分署', '臺中分署', '南投分署', '臺南分署', '臺東分署', '花蓮分署'].flatMap(d=>DC[d]), rk = c=>SEQ.indexOf(c), CT = SEQ.join('|');
ok(SEQ.length === 22 && new Set(SEQ).size === 22, '二十二縣市都在'); for(const f of ['ask.js', 'push.js', 'line/worker.js']) ok(rd(f).includes(`CSEQ = '${SEQ.join('')}'`), `${f} 的縣市順序和網頁相同`);
// ── 一段文字裡用頓號連在一起的縣市，必須照順序（只看連續兩個以上都是縣市全名的）
const seqBad = t=>{ const B = []; for(const m of String(t).matchAll(new RegExp(`(?:${CT})(?:、(?:${CT})(?![一-鿿]{1,4}[鄉鎮市區]))+`, 'g'))){ const L = m[0].split('、'); if(L.some((c, i)=>i && rk(c) < rk(L[i - 1]))) B.push(m[0]); } return B; };
ok(seqBad('花蓮縣、基隆市').length === 1 && !seqBad('基隆市、花蓮縣').length, '檢查的方法本身有效');
// ── FORMOSA 說、推播：特報、警戒列出的縣市
const P = require('./push.js'), now = Date.parse('2027-08-20T13:40:00+08:00'), mix = [...SEQ].reverse(), D = {t:mix.map(c=>({county:c, township:'某區', etr2_pct:10, cwa_win:[], pop_3h:[]})), st:{}, ow:{counties:Object.fromEntries(['花蓮縣', '臺東縣', '屏東縣', '南投縣', '宜蘭縣'].map(c=>[c, ['豪雨']])), others:{'臺東縣':['陸上強風'], '基隆市':['陸上強風']}}, df:Object.fromEntries(['花蓮縣', '南投縣', '新竹縣'].map((c, i)=>[i, {county:c, town:'某鄉', off_level:'黃色'}])), ls:{}, cw:[], tf:{}, wf:{}, wv:{}, rd:{}, base:'2027-08-20T00:00'};
let T = ''; try{ T = P.build(D, '', now).S.map(s=>s.L.join('\n')).join('\n'); }catch(e){ T = ''; ok(false, '推播內容產生失敗：' + e.message); } ok(/宜蘭縣、南投縣、屏東縣、臺東縣、花蓮縣/.test(T) && /基隆市、臺東縣/.test(T) && /新竹縣某鄉、南投縣某鄉、花蓮縣某鄉/.test(T), '推播：特報與警戒依分署順序　' + T.slice(0, 200));
(async()=>{
  const b = await puppeteer.launch({args:['--no-sandbox', '--disable-dev-shm-usage'], ...(exe ? {executablePath:exe} : {})}), errs = [], g = await b.newPage(); g.on('pageerror', e=>errs.push(e.message)); await g.setViewport({width:1500, height:900}); await g.goto('http://127.0.0.1:8899/_local.html', {waitUntil:'domcontentloaded', timeout:60000}); await wait(8000);
  ok(JSON.stringify(await g.evaluate(()=>COUNTY_SEQ)) === JSON.stringify(SEQ), '網頁的順序');
  // 讓每個縣市都有達標的鄉鎮，數值故意和順序相反，再把各面板與匯出叫出來
  const R = await g.evaluate(async()=>{
    const out = {}, by = {}; TOWNSHIPS.forEach(t=>{ (by[t.county] = by[t.county] || []).push(t); }); const keep = TOWNSHIPS.map(t=>[t, t.alert_val, t.etr2_pct, t.etr2_mm]); const f0 = _etrPctAt; window.__n = 0; COUNTY_SEQ.forEach((c, i)=>(by[c] || []).slice(0, 3).forEach((t, j)=>{ t.alert_val = t.alert_val || 300; t.__p = 52 + i * 2 + j; })); _etrPctAt = t=>t.__p == null ? null : t.__p;
    if(document.body.classList.contains('no-lsb')) document.getElementById('u2-lsb').click(); updateEtrAlertPanel(); await new Promise(r=>setTimeout(r, 400));
    const copied = []; const c0 = _copyRich; _copyRich = (btn, t, h)=>copied.push(t); copyEtrPanel(document.createElement('button')); _copyRich = c0;
    const heads = el=>[...el.querySelectorAll('*')].filter(e=>!e.children.length && COUNTY_SEQ.includes(e.textContent.trim()) && e.tagName !== 'OPTION' && e.offsetParent).map(e=>e.textContent.trim());
    out.lsb = heads(document.getElementById('lsb')); out.copied = copied;
    await _lib('push.js').then(()=>Push.open()).catch(()=>0); await new Promise(r=>setTimeout(r, 1500));
    out.sel = [...document.querySelectorAll('select')].map(s=>[s.id || s.dataset.c || s.getAttribute('aria-label') || '', [...s.options].map(o=>o.value || o.textContent).map(v=>v.trim()).filter(v=>COUNTY_SEQ.includes(v))]).filter(x=>x[1].length > 2); out.grp = [...document.querySelectorAll('select[data-c=cty] optgroup')].map(o=>o.label); out.zone = null;
    _etrPctAt = f0; keep.forEach(([t, a])=>{ t.alert_val = a; delete t.__p; }); out.text = document.body.innerText; return out; });
  const inc = L=>L.every((c, i)=>!i || rk(c) >= rk(L[i - 1])); ok(R.sel.length >= 2 && R.sel.every(x=>inc(x[1])), '所有縣市選單：' + JSON.stringify(R.sel.filter(x=>!inc(x[1])).map(x=>[x[0], x[1].slice(0, 5)])) + R.sel.length); ok(R.grp.length === 6, '推播預覽的選單也分六個分署');
  ok(R.lsb.length >= 15 && inc(R.lsb), `提醒面板的縣市：${R.lsb.length} 個　${R.lsb.slice(0, 8)}`); ok(!seqBad(R.text).length, '畫面上用頓號列出的縣市：' + seqBad(R.text).slice(0, 3));
  for(const t of R.copied){ const L = [...t.matchAll(new RegExp(`(${CT})：`, 'g'))].map(m=>m[1]); let prev = -1, good = true; for(const s of t.split('\n')) { const q = [...s.matchAll(new RegExp(`(${CT})：`, 'g'))].map(m=>rk(m[1])); if(q.some((v, i)=>i && v < q[i - 1])) good = false; } ok(L.length > 10 && good, '複製的提醒文字依順序'); void prev; }
  const A = await g.evaluate(async()=>{ const o = []; askToggle(); for(const q of ['現在有哪些特報', '哪些縣市的省道比較可能有落石坍方']){ await askSend(q); await new Promise(r=>setTimeout(r, 2500)); } o.push(document.getElementById('ask-log').innerText); return o; }).catch(e=>['失敗 ' + e.message]); for(const t of A) ok(t.length > 60 && !seqBad(t).length, 'FORMOSA 說列出的縣市：' + seqBad(t).join('；') + t.slice(0, 200));
  ok(!errs.length, '沒有程式錯誤：' + errs.slice(0, 3)); console.log(`縣市排序：${n - bad}/${n}`); await b.close(); process.exit(bad ? 1 : 0);
})().catch(e=>{ console.log('✗', e.stack); process.exit(1); });
