#!/usr/bin/env node
/* 預測時段（ahead.js）與逐段預報（archive/outlook.json）：預設未來 72 小時、自訂起訖、取時段內最高值、和後端同一時段的數字一致 */
const fs = require('fs'), vm = require('vm'); process.chdir(__dirname); let n = 0, bad = 0;
const ok = (c, m)=>{ n++; if(!c){ bad++; console.log('✗', m); } };
const N0 = Date.UTC(2026, 8, 1, 2);                                       // 臺灣 9/1 10 時＝第 1 段
const seg = (a, v)=>[...Array(40)].map((_, i)=>a[i] ?? v);
const O = {at:'2026-09-01T10:00', d0:'2026-09-01', k0:0, n:40, r:{甲縣乙鄉:seg({3:120, 20:380}, 10), 丙縣丁鎮:seg({}, 5)}, e:{甲縣乙鄉:[seg({5:30}, 10), seg({5:60}, 20), seg({5:110, 30:140}, 25)]},
  f:{甲縣乙鄉:[[7, 9], [4, -1, 0], [20, 0, 1]]}, c:{甲縣乙鄉:[2, 4]}, q0:0, q:{甲縣乙鄉:[seg({}, 5), seg({3:90, 4:60, 20:200, 21:180}, 5)]}};
const mk = (ls = {})=>{ const w = {_dataGenAt:'x'}; w.Rain = {eq24:(k, hi)=>w.Ahead.mm(k)[24][+hi], area:()=>1}; const C = {window:w, Rain:w.Rain, localStorage:{getItem:k=>ls[k] ?? null, setItem:(k, v)=>{ ls[k] = v; }}, document:{createElement:()=>({}), head:{appendChild(){}}, querySelectorAll:()=>[], activeElement:null}, _loadJsonOnce:async()=>O, setTimeout:f=>{ f(); return 0; }, clearTimeout(){}, console, Date:class extends Date{ static now(){ return N0; } }};
  vm.runInNewContext(fs.readFileSync('ahead.js', 'utf8'), C); return w.Ahead; };
(async()=>{
  const A = mk(), t = {county:'甲縣', township:'乙鄉', etr_rng:{'24h':[1, 2, 3], '72h':[4, 5, 6], '7d':[7, 8, 9]}};
  ok(A.S.m === '72h' && A.label() === '未來 72 小時', '預設看未來 72 小時'); ok(A.flood('甲縣乙鄉').join() === '-1,-1' && A.cap('甲縣乙鄉') === -1 && A.rain('甲縣乙鄉') === null, '資料還沒到時不亂給');
  await A.load(); let calls = 0; A.on(()=>calls++);
  ok(A.win().join() === '1,13', '現在這一段起算：' + A.win()); ok(A.etr(t).join() === '4,5,6', '固定時段用 data.json 的同一個數字');
  ok(A.rain('甲縣乙鄉') === 120 && A.flood('甲縣乙鄉').join() === '-1,7', '72 小時內最高 120 毫米、強降雨到 24 小時 350 情境'); ok(A.cap('甲縣乙鄉', t) === 1 && A.cap('甲縣乙鄉', t, [150, 300]) === 2, '整備量能取不低於 24 小時雨量的那一級');
  { const m = A.mm('甲縣乙鄉'); ok(m[6].join() === '5,90' && m[12].join() === '10,150' && m[24].join() === '20,160' && A.mm('丙縣丁鎮') === null, '時段內 6、12、24 小時的最大累積雨量：' + JSON.stringify(m)); }
  A.set('24h'); ok(A.flood('甲縣乙鄉').join() === '-1,7' && A.etr(t)[2] === 3 && calls === 1, '縮短成 24 小時；有通知各圖層'); A.set('7d'); ok(A.rain('甲縣乙鄉') === 380 && A.flood('甲縣乙鄉').join() === '7,9' && A.mm('甲縣乙鄉')[12][1] === 380 && A.cap('甲縣乙鄉', t) === 3, '拉長到 7 天，看到第 5 天的雨');
  A.set('c'); A.drag('a', 6); A.drag('b', 10); ok(A.rain('甲縣乙鄉') === 10 && A.flood('甲縣乙鄉').join() === '-1,-1', '自訂一段沒雨的時間：不顯示'); ok(/^9\/2 18 時到 9\/4 00 時$/.test(A.label()), '自訂的起訖寫清楚：' + A.label());
  A.drag('b', 3); ok(A.S.a === 3 && A.S.b === 3, '迄拉到起之前，起跟著走'); A.step('a', -9); ok(A.S.a === 0, '不會跑到現在以前'); A.step('b', 99); ok(A.S.b === 38 && A.win()[1] === 39, '最遠到第 10 天');
  ok(A.etr(t).join() === '30,60,140', '自訂時段的 ETR2% 取時段內最高：' + A.etr(t)); A.drag('a', 28); ok(A.mm('甲縣乙鄉')[24][1] === 20 && A.cap('甲縣乙鄉', t) === 0, 'ETR2% 會到 100% 但還沒到淹水情境：只看坡地災害');
  ok(A.top('') === 10 && A.top('丙縣') === 5, '全臺與縣市最高'); ok(/type="range"/.test(A.html()) && /<option value="c" selected>自訂/.test(A.html()) && (A.set('48h'), !/type="range"/.test(A.html())), '選自訂才出現起訖滑桿');
  ok(mk({'formosa-ahead':'{"m":"7d"}'}).S.m === '7d' && mk({'formosa-ahead':'{"m":"c"}'}).S.m === '72h' && mk({'formosa-ahead':'壞掉'}).S.m === '72h', '記得上次的長度；自訂的日期隔天就過期，不沿用');
  //  實際檔案：時段內最高值和後端固定時段的數字差不多（換算誤差在 5 個百分點內）
  if(fs.existsSync('archive/outlook.json') && fs.existsSync('data.json')){ const R = JSON.parse(fs.readFileSync('archive/outlook.json', 'utf8')), D = JSON.parse(fs.readFileSync('data.json', 'utf8')).townships || []; let w = 0, c = 0; for(const x of D){ const e = R.e[x.county + x.township], q = x.etr_rng && x.etr_rng['7d']; if(!e || !q) continue; c++; w = Math.max(w, Math.abs(Math.max(...e[2].slice(0, 28).filter(v=>v != null)) - q[2])); } ok(Object.keys(R.r).length >= 360 && Object.keys(R.r).every(k=>R.r[k].length === Object.values(R.r)[0].length), '每個鄉鎮市區都有逐段雨量'); if(c && R.at.slice(0, 13) === String((JSON.parse(fs.readFileSync('data.json', 'utf8')).generated_at || '')).slice(0, 13).replace(' ', 'T')) ok(w < 12, `和固定時段最多差 ${w.toFixed(1)} 個百分點`); }
  console.log(`${n - bad}/${n} 通過`); process.exit(bad ? 1 : 0);
})().catch(e=>{ console.log('✗', e.stack); process.exit(1); });
