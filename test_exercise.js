// 自訂情境兵推（exercise.js）、Word／Excel 產檔（ooxml.js）、影響人口（effect.js）、經典案例（cases.js）、淹水警戒值（cases.js 的 Warn）、warn_obs.js 的欄位解析
// 執行：node test_exercise.js（需先在 8899 埠提供本目錄，頁面 _local.html）
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), puppeteer = require('puppeteer'), J = f=>JSON.parse(fs.readFileSync(f, 'utf8'));
const exe = [process.env.PUPPETEER_EXECUTABLE_PATH, '/usr/bin/google-chrome', '/opt/pw-browsers/chromium/chrome-linux/chrome'].find(p=>p && fs.existsSync(p));
let n = 0, bad = 0; const ok = (c, m)=>{ n++; if(!c){ bad++; console.log('✗', m); } }, wait = t=>new Promise(r=>setTimeout(r, t));
// 1. 產檔（不開瀏覽器）：壓縮檔格式正確、特殊字元有跳脫、Excel 儲存格型別
{ global.window = global.window || {}; const X = require('./ooxml.js'), d = fs.mkdtempSync(path.join(os.tmpdir(), 'ox')), py = s=>cp.execFileSync('python3', ['-I', '-c', s, d], {encoding:'utf8'});
  const D = X.Doc('測試 <&>'); D.h1('標題 <&>').p('內文 **粗體** "引號"').table([['甲', '乙'], ['<1>', '&2']], [1, 2], {cap:'表名', src:'本團隊彙整'}).ul(['一', '二']); fs.writeFileSync(path.join(d, 'a.docx'), D.bytes()); fs.writeFileSync(path.join(d, 'b.xlsx'), X.Xlsx('清單', [{n:'狀況', w:[10, 30], rows:[['編號', '內容'], [1, '<雨&水>']], freeze:[1, 0]}]));
  ok(/^1 <雨&水>/.test(py("import sys,openpyxl;w=openpyxl.load_workbook(sys.argv[1]+'/b.xlsx').active;print(w['A2'].value,w['B2'].value)")), 'Excel：數字是數字、文字原樣');  ok(/True/.test(py("import sys,zipfile,xml.dom.minidom as m;z=zipfile.ZipFile(sys.argv[1]+'/a.docx');[m.parseString(z.read(n)) for n in z.namelist() if n.endswith(('.xml','.rels'))];print(z.testzip() is None and 'word/document.xml' in z.namelist())")), 'Word：壓縮檔完整、每個 XML 都讀得通'); fs.rmSync(d, {recursive:true}); }
// 2. 水利署警戒值查詢頁（NCDR）：一列 → 鄉鎮與六個數字；做完的縣市不再查
{ const W = require('./warn_obs.js'); const nm = new Set(['臺東縣臺東市', '臺南市安南區']), r = W.row(['台東市', '500', '450', '60', '50', '120', '100', '180', '150', '250'], '臺東縣', nm); ok(r && r[0] === '臺東縣臺東市' && r[1][2] === 60 && r[1][6] === 180 && !W.row(['安南區', '--', '--', '150', '50', '120', '100', '180', '150', '250'], '臺南市', nm) && !W.row(['沒有區', '500', '450', '60', '50', '120', '100', '180', '150', '250'], '臺南市', nm), '淹水警戒值：不合理或對不到的一列不採用');
  const t = W.todo({t:{'基隆市仁愛區':[]}}, {'基隆市':'2026-12-31'}, '2027-01-01'); ok(t.length === 5 && !t.includes('基隆市') && W.todo({t:Object.fromEntries(W.CTY.map(c=>[c + '甲', []]))}, Object.fromEntries(W.CTY.map(c=>[c, '2026-12-31'])), '2027-01-01').length === 0, '沒有的縣市先查，齊了就不再查'); }
(async()=>{
  const b = await puppeteer.launch({args:['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], protocolTimeout:300000, ...(exe ? {executablePath:exe} : {})}), errs = [];
  const open = async(w, h, m)=>{ const c = await b.createBrowserContext(), g = await c.newPage(); g.on('pageerror', e=>errs.push(e.message + ' ' + String(e.stack || '').split('\n').slice(1, 4).join(' '))); await g.setViewport({width:w, height:h, isMobile:!!m, hasTouch:!!m}); await g.goto('http://127.0.0.1:8899/_local.html', {waitUntil:'domcontentloaded', timeout:60000}); await wait(7000); await g.evaluate(()=>{ if(_windFieldOn) toggleWindField(); }); return g; };
  const g = await open(1500, 900), req = []; g.on('request', r=>{ if(r.method() !== 'GET') req.push(r.url()); });
  // 3. 開兵推：沿用目前的雨量情境
  await g.evaluate(async()=>{ await Scene.user('flood', '24h650'); await Effect.load(); focusTownship('宜蘭縣', '蘇澳鎮'); await Rain.mode('x'); }); await wait(11000);
  const a = await g.evaluate(()=>({on:Exer.S.on, t:Exer.S.x.t, ev:Exer.S.r && Exer.S.r.ev.length, tabs:document.querySelectorAll('#ex [role=tab]').length, mm:Rain.cur().mm, r:document.getElementById('ex').getBoundingClientRect().toJSON(), rs:document.getElementById('rs').getBoundingClientRect().toJSON()}));
  ok(a.on && a.t === '宜蘭縣蘇澳鎮' && a.ev >= 12 && a.tabs === 4 && a.mm === 650, `開兵推：帶入地點與雨量，自動排出狀況（${a.ev} 則）`); ok(a.r.right <= 1500 && a.r.left >= 0 && (a.rs.right <= a.r.left + 2 || a.rs.left >= a.r.right - 2 || a.rs.bottom <= a.r.top + 2), '兵推面板不蓋住情境列');
  const ev = ()=>g.evaluate(()=>Exer.S.r.ev.filter(v=>!v.off).map(v=>({h:v.h, m:v.m, to:v.to, t:v.t, id:v.id || ''}))), e0 = await ev(); ok(e0.every((v, i)=>!i || v.h >= e0[i - 1].h) && e0.every(v=>v.t && v.to && !/undefined|NaN|null|\[object/.test(v.t + v.to)), '狀況照時間排、文字完整'); ok(!e0.some(v=>/應該|請立即|必須|建議|要先|違反/.test(v.t)), '狀況只寫事實，不寫該怎麼做');
  ok(new Set(e0.map(v=>v.t)).size === e0.length, '沒有重複的狀況');
  { const q = await g.evaluate(()=>{ const r = Exer.S.r, Q = Exer.plan(r); return {ex:Q.A.every(v=>/^\d\d:\d\d$/.test(v.ex)), n:Q.A.length, m:Exer.S.x.min, all:r.ev.length, L:Q.M.map(x=>x[2] - x[1]), c:[0, 1, 2].map(i=>Q.A.filter(v=>v.m === i).length)}; }); ok(q.ex && q.n <= (q.m - 25) / 6 + 1 && q.all > q.n && q.c.every((c, i)=>!c || q.L[i] / c >= 4) && Math.abs(q.L.reduce((a, b)=>a + b, 0) + 25 - q.m) < 1, `發放的則數配合演練長度，每則至少 4 分鐘（${JSON.stringify(q)}）`); }
  // 4. 自訂哪裡淹、多深、多大
  await g.evaluate(()=>{ Exer.S.x.zones = [{id:'a1', k:'fl', n:'冷泉公園一帶', why:'排水溝滿溢', d:2, h:10, p:[[121.8475, 24.5975], [121.8545, 24.5975], [121.8545, 24.5935], [121.8475, 24.5935]]}]; Exer.zonesDraw(); Exer.S.tab = 'zone'; Exer.again(); }); await wait(9000);
  const z = await g.evaluate(()=>({i:Exer.S.r.zones ? Exer.S.r.zones.length : Exer.inv ? 1 : 0, t:document.getElementById('ex').innerText + [...document.querySelectorAll('#ex input')].map(i=>i.value).join(), paths:Object.values(map._layers).filter(l=>l.options && l.options.pane === 'exPane' && l.getLatLngs).length, ev:Exer.S.r.ev.some(v=>/冷泉公園/.test(v.t))})); ok(z.ev && /冷泉公園/.test(z.t) && /公頃|平方公里|平方公尺/.test(z.t) && /棟/.test(z.t) && /人/.test(z.t), '自己畫的範圍：算出面積、建物、人數，並排進狀況'); ok(z.paths >= 1, '範圍畫在地圖上');
  const d1 = await g.evaluate(()=>{ Exer.S.tab = 'line'; Exer.show(); return document.getElementById('ex').innerText.length; }); ok(d1 > 400, '時間軸');
  // 5. 文件
  const O = await g.evaluate(async()=>{ await _lib('ooxml.js'); const r = Exer.S.r, A = {Q:Exer.plan(r)}; Object.assign(A, await Exer.pics(r)); const b64 = u=>{ let s = ''; for(let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }, o = {}; for(const [k] of Exer.DOCS) o[k] = b64(await Exer.make(k, r, A)); return {o, n:r.ev.filter(v=>!v.off).length, map:A.map.b.length}; });
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ex')); for(const [k, v] of Object.entries(O.o)) fs.writeFileSync(path.join(d, k), Buffer.from(v, 'base64'));
  const T = JSON.parse(cp.execFileSync('python3', ['-I', '-c', `
import sys,zipfile,re,json,os,xml.dom.minidom as m
o={}
for f in sorted(os.listdir(sys.argv[1])):
    z=zipfile.ZipFile(os.path.join(sys.argv[1],f)); assert z.testzip() is None
    x=''
    for n in z.namelist():
        if n.endswith(('.xml','.rels')):
            t=z.read(n).decode(); m.parseString(t)
            if 'document' in n or 'sharedStrings' in n or 'sheet' in n: x+=re.sub('<[^>]+>',' ',t)
    o[f]=[x,sum(n.startswith('word/media/') for n in z.namelist()),len([n for n in z.namelist() if 'worksheets/sheet' in n])]
print(json.dumps(o))`, d], {encoding:'utf8', maxBuffer:1 << 28})); fs.rmSync(d, {recursive:true});
  const all = Object.values(T).map(x=>x[0]).join(' '), sq = s=>s.replace(/\s+/g, ''); ok(Object.keys(T).length === 6, '六份文件都產得出來，內容讀得通'); ok(!/undefined|NaN|\[object|Infinity/.test(all), '文件裡沒有程式殘留的字'); ok(T.plan[1] >= 1 && T.sit[1] >= 2, `計畫與情境手冊有地圖與圖表（${T.plan[1]}、${T.sit[1]} 張）`); ok(/演習用|演習/.test(sq(T.card[0])) && /演習用/.test(sq(T.sit[0])), '狀況卡與手冊標明演習用');
  ok(T.msel[2] >= 3 && O.n > 0 && sq(T.msel[0]).includes('冷泉公園'), `狀況清單是 Excel，含影響清冊（${T.msel[2]} 張工作表）`); ok(/HSEEP/.test(all) && /FEMA/.test(all), '寫明依據');
  { const q = /(?<![\d.])09\d{2}[- ]?\d{3}[- ]?\d{3}(?![\d.])|line\.me/.exec(all); ok(!q, `文件裡沒有個人電話（${q && all.slice(q.index - 40, q.index + 30)}）`); } ok(!req.length, `產文件時沒有把資料送出去（${req.slice(0, 2)}）`);
  // 6. 關掉就回到原本的情境；草稿還在
  await g.evaluate(()=>Exer.close()); await wait(1500); ok(await g.evaluate(()=>!Exer.S.on && !Object.values(map._layers).some(l=>l.options && l.options.pane === 'exPane' && l.getLatLngs) && !!_haz.flood), '關掉兵推，自訂範圍從地圖上拿掉'); await g.evaluate(()=>Rain.mode('x')); await wait(5000); ok(await g.evaluate(()=>Exer.S.x.zones.length === 1), '再打開還在');
  // 7. 手機
  const h = await open(390, 844, true); await h.evaluate(async()=>{ await Scene.user('flood', '24h650'); await Effect.load(); focusTownship('花蓮縣', '光復鄉'); await Rain.mode('x'); }); await wait(11000); const p = await h.evaluate(()=>{ const e = document.getElementById('ex'), r = e.getBoundingClientRect(), B = [...e.querySelectorAll('button')].filter(b=>b.offsetParent).map(b=>b.getBoundingClientRect()); return {l:r.left, r:r.right, out:B.some(q=>q.left < -1 || q.right > 391), sw:e.scrollWidth - e.clientWidth, ev:Exer.S.r && Exer.S.r.ev.length}; }); ok(p.l >= 0 && p.r <= 390 && !p.out && p.sw <= 1 && p.ev >= 12, `手機：不超出畫面（${JSON.stringify(p)}）`);
  ok(!errs.length, '沒有程式錯誤：' + errs.slice(0, 3)); console.log(`${n - bad}/${n} 通過`); await b.close(); process.exit(bad ? 1 : 0);
})().catch(e=>{ console.log('✗', e.stack); process.exit(1); });
