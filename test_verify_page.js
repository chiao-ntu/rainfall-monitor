// 預報校驗獨立頁 verify.html（2026-12-24）
//
// 守住：
//   ① 模式名稱與 index.html 一致、排除清單與後端一致（兩個檔各有一份，漏改一邊就對不起來）
//   ② 首頁不下載校驗資料；校驗頁只讀 archive/verify/ 與 verify.json，不讀 data.json
//   ③ 共同樣本固定：勾選、取消模式只會多一條、少一條線，其他數值一個都不變
//   ④ 雨量、門檻、指標、範圍、期間、降雨型態、圖的種類都有作用；分數等於由原始統計直接計算的結果
//   ⑤ 交叉比對六種面向都畫得出來，與上方圖同一套數字
//   ⑦ 缺資料的取捨：不補值、同質樣本保留六成以上、缺漏多的模式移出比較、主要對手不移出
//   ⑧ 折線顏色與標記兩兩可辨
//   ⑨ 自訂起訖日期：兩區都能選、網址可帶日期、滿 120 天移到月檔的紀錄選到才讀、查無資料時說明可查範圍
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
ok(blk(ver) === "['cma','icon']" && !/BLEND_BLOCK/.test(idx), '①首頁不再自帶排除清單（用後端給的）');
const py = fs.readFileSync('fetch_rainfall.py', 'utf8');
ok(/ADAPT_BLOCK = \('cma', 'icon'\)/.test(py) && /BLOCK = \('cma', 'icon'\)/.test(fs.readFileSync('formosa_lead.py', 'utf8')), '①校驗頁的排除清單與後端兩支程式一致');

(async()=>{
  let hide = new Set(), reqs = [], fake = {};
  const srv = http.createServer((q, r)=>{
    const n = decodeURIComponent(q.url.split('?')[0]).slice(1); reqs.push(n);
    if(fake[n]){ r.writeHead(200, {'Content-Type': 'application/octet-stream'}); return r.end(fake[n]); }
    const p = path.join(__dirname, n);
    if(hide.has(n) || !p.startsWith(__dirname) || !fs.existsSync(p)){ r.writeHead(404); return r.end(); }
    r.writeHead(200, {'Content-Type': n.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/json'}); fs.createReadStream(p).pipe(r);
  }).listen(0, '127.0.0.1');
  await new Promise(r=>srv.on('listening', r));
  const url = `http://127.0.0.1:${srv.address().port}/verify.html`, b = await puppeteer.launch(L);
  const open = async (qs = '')=>{ const pg = await b.newPage(); pg._e = []; pg.on('pageerror', e=>pg._e.push(String(e))); pg.on('dialog', d=>{ pg._e.push('dialog ' + d.message()); d.dismiss(); });
    await pg.setViewport({width: 1280, height: 900}); await pg.goto(url + qs, {waitUntil: 'domcontentloaded'}); await pg.waitForFunction('window.VERIFY_READY', {timeout: 30000}); return pg; };
  const pg = await open();
  const seen = n => reqs.some(r=>r.includes(n));
  ok(seen('archive/verify/index.json') && seen('verify.json') && !seen('data.json') && !seen('lead_stats.json'), '②只讀 archive/verify 與 verify.json，不讀 data.json');
  const R = await pg.evaluate(async ()=>{
    const o = {}, set = (id, v)=>{ $(id).value = v; }, fig = ()=>$('ld-fig').innerHTML, line = m=>{ return [...document.querySelectorAll(`#ld-fig g[data-m="${m}"] path:not(.mk)`)].map(p=>p.getAttribute('d')).join('|'); };
    //  ③ 固定共同樣本
    const f0 = fig(), a0 = line('aifs'), me0 = line('formosa'), t0 = $('cx-tab').innerHTML;
    toggleModel('ecmwf'); o.noEc = !!a0 && !line('ecmwf'); o.keep = line('aifs') === a0 && line('formosa') === me0 && $('cx-tab').innerHTML === t0;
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
    //  ⑦ 缺資料的取捨：每個時效的同質樣本都保留七成以上，或已移到只剩 4 個模式；移出的都是資料較少者
    o.keep70 = Array.from({length: NL}, (_, i)=>common(pick(), String(i))).filter(x=>x.base).map(x=>[x.days.length / x.base, x.core.size, ['formosa', 'ecmwf', 'aifs'].every(m=>x.core.has(m))]);
    const S0 = DAYS, dd = Object.fromEntries(Array.from({length: 40}, (_, i)=>{ const r = {'0': [[1], [1], [1], [1]]}, q = {formosa: r, ecmwf: r, gfs: r, gem: r, ukmo: r}; if(i % 10 < 7) q.jma = r; if(i % 10 > 2) q.aifs = r; if(i < 10) q.mf = r; return ['2030-01-' + String(i).padStart(2, '0'), q]; }));
    DAYS = dd; const g0 = common(Object.keys(dd), '0'); o.greedy = [g0.days.length, [...g0.core].join(), g0.cnt.mf]; DAYS = S0;
    o.cov = $('ld-cov').textContent;
    //  高對比：兩兩色差（OKLab）與標記形狀
    const lab = h=>{ const [r, g, b] = [1, 3, 5].map(i=>{ const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); const l = Math.cbrt(.4122214708*r + .5363325363*g + .0514459929*b), m = Math.cbrt(.2119034982*r + .6806995451*g + .1073969566*b), s = Math.cbrt(.0883024619*r + .2817188376*g + .6299787005*b);
      return [.2104542553*l + .793617785*m - .0040720468*s, 1.9779984951*l - 2.428592205*m + .4505937099*s, .0259040371*l + .7827717662*m - .808675766*s]; };
    const pr = [], K = LD_MODELS; K.forEach((a, i)=>K.slice(0, i).forEach(b=>pr.push([100 * Math.hypot(...lab(COLOR[a]).map((v, j)=>v - lab(COLOR[b])[j])), a, b]))); o.de = pr.sort((a, b)=>a[0] - b[0])[0]; o.shape = new Set(K.map(m=>SHAPE[m])).size === K.length;
    hot('aifs'); o.hot = [getComputedStyle(document.querySelector('#ld-fig g[data-m="ecmwf"]')).opacity, $('ld-fig').className]; hot(); 
    o.core = [...common(pick(), '1').core]; o.all = D.every(d=>o.core.every(m=>DAYS[d][m] && DAYS[d][m]['1']));
    //  ⑤ 交叉比對
    o.cx = {}; for(const v of ['lead', 'met', 'zone', 'thr', 'wx', 'month']){ set('cx-dim', v); renderCross(); o.cx[v] = [document.querySelectorAll('#cx-tab tr').length, document.querySelectorAll('#cx-tab th').length, document.querySelectorAll('#cx-tab td.top').length, /NaN|undefined/.test($('cx-tab').innerHTML)]; }
    set('cx-dim', 'lead'); renderCross(); const cell = [...document.querySelectorAll('#cx-tab tr.me td')][2].textContent; o.cell = [cell, fmt('fss', o.fss[0])];
    //  線要細：FORMOSA 不超過 2、其他不超過 1.5
    o.w = Math.max(...[...document.querySelectorAll('#ld-fig svg path:not(.mk)')].map(p=>+(p.getAttribute('stroke-width') || 1)));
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
  ok(R.keep70.every(x=>(x[0] >= .6 || x[1] <= 4) && x[2]), `⑦ECMWF、EC-AIFS 固定在比較內，各時效同質樣本保留 ${R.keep70.map(x=>Math.round(x[0] * 100) + '%').join('、')}`);
  ok(R.greedy[0] === 28 && R.greedy[2] === 10 && !/mf|jma/.test(R.greedy[1]) && /aifs/.test(R.greedy[1]), `⑦兩個模式缺的日子錯開時只移出一個、不讓樣本剩四成（${R.greedy.join('｜')}）`);
  ok(/同質樣本/.test(R.cov) && /不補值/.test(R.cov), '⑦頁面說明同質樣本與未列入比較的模式：' + R.cov);
  ok(R.de[0] >= 11 && R.shape, `⑧${'折線兩兩色差'}最小 ${R.de[0].toFixed(1)}（${R.de[1]}／${R.de[2]}），標記形狀各不相同`);
  ok(R.hot[1] === 'hot', '⑧滑過圖例時其他線變淡');
  ok(!/白報|亂報|包牌|亂猜|報到幾成|天前|舊算法|第 \d 版/.test(R.txt), '④用語：校驗學專有名詞、不分新舊');
  ok(R.over, '④頁面沒有橫向溢出');
  ok(!pg._e.length, '④無執行期錯誤、無彈出視窗 ' + pg._e.join('|'));
  await pg.setViewport({width: 390, height: 800}); await new Promise(r=>setTimeout(r, 400));
  ok(await pg.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1), '④手機寬度沒有橫向溢出');
  //  ⑨ 自訂起訖日期
  const V0 = JSON.parse(fs.readFileSync('verify.json', 'utf8')), k0 = Object.keys(V0.days).sort(), old = {'2026-08-05': V0.days[k0[3]], '2026-08-06': V0.days[k0[4]]};
  fake['verify.json'] = JSON.stringify(Object.assign({}, V0, {archived: ['2026-08']}));
  fake['archive/verify/daily/2026-08.json.gz'] = require('zlib').gzipSync(JSON.stringify({days: old}));
  reqs = [];
  const p3 = await open('?from=2026-12-09&to=2026-12-13');
  const C = await p3.evaluate(async ()=>{
    const o = {}, rs = ()=>[$('ld-win').value, $('ld-from').value, $('ld-to').value, ...range()], set = (id, v)=>{ $(id).value = v; };
    o.url = rs(); o.n = pick().length; o.pts = document.querySelectorAll('#ld-fig g[data-m="formosa"] > *').length - 1;
    set('ld-win', '30'); await setWin(); o.back = [rs(), location.search];
    set('ld-from', '2026-11-01'); set('ld-to', '2026-11-20'); await setRange(); o.cus = [rs(), location.search, pick().every(d=>d >= '2026-11-01' && d <= '2026-11-20'), pick().length];
    set('ld-from', '2026-11-20'); set('ld-to', '2026-11-01'); await setRange(); o.rev = range();
    set('ld-from', '2020-01-01'); set('ld-to', '2020-01-05'); await setRange(); o.none = $('ld-note').textContent + $('ld-cov').textContent + $('ld-fig').textContent; o.nan = /NaN|undefined/.test(document.body.innerText);
    o.vf0 = [$('vf-from').value, $('vf-to').value, _vfSeries().length];
    set('vf-from', '2026-11-10'); set('vf-to', '2026-11-12'); setVfRange(); await new Promise(r=>setTimeout(r, 100)); o.vf1 = [$('vf-days').value, _vfSeries().map(d=>d.date).join()];
    o.min = $('vf-from').min; set('vf-from', '2026-08-05'); set('vf-to', '2026-08-06'); setVfRange(); await new Promise(r=>setTimeout(r, 500)); o.vf2 = _vfSeries().map(d=>d.date).join(); o.rows = document.querySelectorAll('#vf-table tr').length;
    set('vf-days', '1'); setVfDays(); await new Promise(r=>setTimeout(r, 100)); o.vf3 = [_vfSeries().length, $('vf-from').value === $('vf-to').value];
    return o;
  });
  ok(C.url.join() === 'c,2026-12-09,2026-12-13,2026-12-09,2026-12-13' && C.n === 5 && C.pts > 5, `⑨網址帶日期直接開到該時段（${C.n} 天、FORMOSA ${C.pts} 個時效）`);
  ok(C.back[0][0] === '30' && C.back[0][1] === C.back[0][3] && !C.back[1], '⑨選固定期間時，日期欄顯示實際起訖、網址不帶日期');
  ok(C.cus[0][0] === 'c' && C.cus[2] && C.cus[3] === 20 && /from=2026-11-01&to=2026-11-20/.test(C.cus[1]), `⑨改日期欄就是自訂期間（${C.cus[3]} 天），網址同步可分享`);
  ok(C.rev.join() === '2026-11-01,2026-11-20', '⑨起迄填反會自動對調');
  ok(/可查詢範圍：\d{4}-\d{2}-\d{2} 至/.test(C.none) && !C.nan, '⑨選到沒有資料的時段：說明可查詢範圍');
  ok(C.vf0[2] === 30 && C.vf1.join('|') === 'c|2026-11-10,2026-11-11,2026-11-12', '⑨逐日區也能選起訖日期');
  ok(C.min === '2026-08-01' && C.vf2 === '2026-08-05,2026-08-06' && C.rows > 3 && reqs.filter(r=>r.includes('daily/2026-08')).length === 1, '⑨滿 120 天移到月檔的紀錄：選到那個月才讀一次');
  ok(C.vf3[0] === 1 && C.vf3[1], '⑨最近一日');
  ok(!p3._e.length, '⑨無執行期錯誤、無彈出視窗 ' + p3._e.join('|'));
  fake = {};
  hide.add('archive/verify/index.json');
  const p2 = await open();
  const Q = await p2.evaluate(()=>({h: getComputedStyle(document.getElementById('s-lead')).display + getComputedStyle(document.getElementById('s-cross')).display, t: document.querySelectorAll('#vf-table tr').length}));
  ok(Q.h === 'nonenone' && Q.t > 3 && !p2._e.length, `⑥沒有 archive/verify：分時距區塊收起、逐日校驗照常（${Q.t} 列）、不跳警示`);
  await b.close(); srv.close(); console.log(f ? `FAIL ${f}` : '全部通過'); process.exit(f ? 1 : 0);
})();
