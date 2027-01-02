// 今天的雨量：已經過去的時段只看實測；全站同一個算法；ETR2 不漏掉目前這一段還沒下的雨；雨區畫在測站（stn_rain.js）
const fs = require('fs'), vm = require('vm'), zlib = require('zlib'), H = fs.readFileSync(__dirname + '/index.html', 'utf8'); let ok = 0, n = 0; const chk = (t, a)=>{ n++; if(a) ok++; console.log(a ? '✔' : '✘', t); };
const fn = k=>{ const i = H.indexOf(`function ${k}(`); if(i < 0) throw new Error('找不到 ' + k); return H.slice(i, H.indexOf('\n}\n', i) + 2); };
const T0 = Date.parse('2026-12-30T00:00:00+08:00'), HR = 36e5; let NOW = T0 + 13.5 * HR;
const C = {console, Math, Map, Set, Number, Array, Float32Array, Uint8Array, Uint16Array, Uint32Array, Int32Array, Blob, Response, DecompressionStream, atob, isFinite, isNaN, Promise, MODEL_FIELD:{blend:'qpf_blend', ecmwf:'qpf_ecmwf'}, forecastModel:'ecmwf', FORMOSA_NOW:null, ETR2_NOW_TIME:'', _dataGenAt:'2026-12-30T12:30:00', _scnActive:()=>false, _qpfFactor:()=>C._f, _f:1, SEG_EPOCH:()=>new Date(T0), BASE_TIME:new Date(T0), _tpeMs:s=>Date.parse(s + '+08:00'), _nowRec:t=>C.FORMOSA_NOW ? t.rec : null, Date:class extends Date{ constructor(...a){ super(...(a.length ? a : [NOW])); } static now(){ return NOW; } }};
C.window = C; vm.createContext(C); vm.runInContext(['_pastRain', '_segRest', '_todayParts'].map(fn).join('\n'), C);
const t = {daily_rain:[5], qpf_ecmwf:[30, 40, 12, 6], qpf_blend:[30, 40, 12, 6], qpf_1h:Array(24).fill(1)}, P = (q = t.qpf_ecmwf, f = 'qpf_ecmwf')=>C._todayParts(t, q, f);
let r = P(); chk('預報說早上會下 70 毫米、實際只下 5：今天＝5＋剩下的（不是 70）', r.obs === 5 && r.past === 5 && Math.abs(r.rest - (12 * 5.5 / 6 + 6)) < .11 && r.total < 25);
C._dataGenAt = '2026-12-30T11:59:00'; chk('資料時刻到現在之間的雨不會漏掉（資料 11:59、現在 13:30）', Math.abs(P().rest - 18) < .3); C._dataGenAt = '2026-12-30T12:30:00';
C._f = 2; r = P(t.qpf_ecmwf.map(v=>v * 2)); chk('使用者自己把雨量調成兩倍：過去時段補上他加的量', r.past > 5 + 60 && r.total > r.past); C._f = 1;
C.forecastModel = 'blend'; C.FORMOSA_NOW = {seg:2, hours:0}; t.rec = [20, 50, 6, 9, 0, 0, null]; r = P(t.qpf_blend, 'qpf_blend'); chk('有觀測接管：剩餘＝這一段總量－已經下的實測', Math.abs(r.rest - 26) < .11);
C.FORMOSA_NOW = null; C.ETR2_NOW_TIME = '2026-12-30T12:00:00+08:00'; chk('ETR2：目前這一段整段都還沒下，就全部算進去', C._segRest(t, 2, t.qpf_blend, 'qpf_warn') === 12); C.ETR2_NOW_TIME = '2026-12-30T18:00:00+08:00'; chk('ETR2：這一段已經結束，不重複加', C._segRest(t, 2, t.qpf_blend, 'qpf_warn') === 0);
chk('不再出現 max(實測, 已過時段的預報)', !/Math\.max\(obsToday,|Math\.max\(obsPro,/.test(H)); chk('地圖、逐日圖、提示、分署圖、右側面板都走同一個算法', (H.match(/_todayParts\(t, ?_?q/g) || []).length + (H.match(/_dayRainOf\(t, ?(?:_?qa|getQpfArr)/g) || []).length >= 6 && /d === 0 \? _todayParts\(t, qa, qpfField\)\.total/.test(H));
const e = fn('calcEtr2AtSeg'); chk('ETR2 推估把目前這一段的剩餘雨量算進去', /const base = anchor \+ adj \+ _segRest\(/.test(e));
// ── 測站雨區 ──
const S = [[121.0, 23.7, 0], [121.1, 23.7, 0], [121.2, 23.75, 0], [121.6, 24.2, 1], [121.65, 24.25, 1]], z = a=>zlib.deflateSync(Buffer.from(a.buffer)).toString('base64');
const o = new Uint16Array(80).fill(65535), q = new Uint8Array(80).fill(100); [[20, 60, 2], [0, 10]].flat().forEach((v, i)=>o[i] = v); [[40, 200, 10], [0, 65535]].flat().forEach((v, i)=>o[5 + i] = v); for(let d = 0; d < 16; d++){ q[d * 5 + 2] = 200; q[d * 5 + 3] = 200; }
const D = {townships:[{county:'甲縣', township:'大鄉'}, {county:'甲縣', township:'小鄉'}, {county:'甲縣', township:'無站鄉'}], stn:{s:S, o:z(o), r:z(q)}}, TW = [{county:'甲縣', township:'大鄉', lat:23.72, lng:121.1, daily_rain:[30, 100]}, {county:'甲縣', township:'小鄉', lat:24.2, lng:121.6, daily_rain:[5, 0]}, {county:'甲縣', township:'無站鄉', lat:24.6, lng:121.4, daily_rain:[0, 0]}];
for(let i = 0; i < 8; i++) TW.push({county:'乙縣', township:`外${i}`, lat:22 + i * .05, lng:120.3, daily_rain:[0, 0]});
Object.assign(C, {TOWNSHIPS:TW, mode:'rain', winKey:'past1', _hourIdx:null, segFrom:-4, segTo:-1, forecastModel:'ecmwf', getQpfArr:t=>t.q || Array(64).fill(1), _nowSeg:()=>2, key_is_today_window:(a, b)=>C.winKey === 'today', _mercY:la=>Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360))});
let val = {}; C.getAccum = t=>({totalRain:t.county === '乙縣' && Object.keys(val).length ? 0 : val[t.township]}); vm.runInContext(fs.readFileSync(__dirname + '/stn_rain.js', 'utf8'), C);
(async()=>{
  chk('讀得到測站資料，沒有測站的鄉鎮放中心點', await C.StnRain.setData(D) && C.StnRain.data().m === 14);
  val = {大鄉:100, 小鄉:0, 無站鄉:7}; let v = C.StnRain.values(); chk('昨天：每一站就是實測值', v[0] === 20 && v[1] === 100 && v[2] === 5 && v[3] === 0); chk('沒回報的測站留空，不當成沒下雨', isNaN(v[4])); chk('沒有測站的鄉鎮用鄉鎮值', v[5] === 7);
  Object.assign(C, {winKey:'day2', segFrom:4, segTo:7}); val = {大鄉:80, 小鄉:10, 無站鄉:3}; v = C.StnRain.values(); chk('預報：落在平常雨最大的站，最大值＝鄉鎮值', v[2] === 80 && v[0] === 40 && v[3] === 10);
  Object.assign(C, {winKey:'today', segFrom:0, segTo:3}); val = {大鄉:50, 小鄉:5, 無站鄉:0}; v = C.StnRain.values(); chk('今天：實測＋預報，圖上最大值＝鄉鎮值', Math.max(v[0], v[1], v[2]) === 50 && v[1] === 50 && v[0] === 10 + 10);
  const g = C.StnRain.raster(144, 192, [[21.7, 119.2], [25.45, 122.05]]); const at = (lo, la)=>{ const m = C._mercY, x = Math.round((lo - 119.2) / 2.85 * 144), y = Math.round((m(25.45) - m(la)) / (m(25.45) - m(21.7)) * 192); return g[y * 144 + x]; }; const mx = g.reduce((x, y)=>Math.max(x, y), 0); chk('畫出來的最大值保留九成五以上，而且不會高過任何測站', mx > 47.5 && mx <= 50.01); chk('同一個鄉鎮裡，雨小的那一站附近就是小的', Math.abs(at(121.0, 23.7) - 20) < 6 && at(121.1, 23.7) > 45);
  Object.assign(C, {mode:'etr'}); chk('其他圖層不受影響', C.StnRain.values() === null && C.StnRain.raster(144, 192, [[21.7, 119.2], [25.45, 122.05]]) === null); C.mode = 'rain'; val = {}; chk('整個時段沒有資料：回 false，不畫成沒下雨', C.StnRain.raster(144, 192, [[21.7, 119.2], [25.45, 122.05]]) === false);
  chk('舊快照沒有測站資料：回到鄉鎮中心點', !(await C.StnRain.setData({townships:[]})) && !C.StnRain.ready()); chk('頁面有接上', /StnRain\.raster\(NX, NY, INTERP_BOUNDS\)/.test(H) && /StnRain\.setData\(d\)/.test(H) && /src="stn_rain\.js\?v=/.test(H));
  console.log(`${ok}/${n} 通過`); process.exit(ok === n ? 0 : 1);
})().catch(e=>{ console.log('✘', e.stack); process.exit(1); });
