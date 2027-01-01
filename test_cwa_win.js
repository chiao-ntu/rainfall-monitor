// 氣象署官方時段（cwa_win.js）：時段對應、鄉鎮值就是官方那一張圖、跨午夜的雨不會被切掉、格點雨區總量守恆
// 用固定的測試資料在 Node 直接跑，不開瀏覽器
const fs = require('fs'), vm = require('vm'), zlib = require('zlib');
let ok = 0, n = 0; const chk = (t, a)=>{ n++; if(a) ok++; console.log(a ? '✔' : '✘', t); };
const T0 = Date.parse('2026-12-31T00:00:00+08:00'), H = 36e5, iso = h=>new Date(T0 + (h + 8) * H).toISOString().slice(0, 13) + ':00';
const z = a=>zlib.deflateSync(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).toString('base64');
const nx = 12, ny = 12, N = nx * ny, land = new Uint8Array(Math.ceil(N / 8)).fill(255), U = (f)=>Uint16Array.from({length:N}, (_, i)=>2 * f(i % nx, Math.floor(i / nx)));      // 格點檔以 0.5 毫米為單位存整數（cwa_field.pack）
const win = [[-4, 8], [8, 20], [20, 32], [32, 44]], v12 = [U(()=>2), U(x=>x > 5 ? 20 : 0), U(()=>40), U(()=>0)];
const W = win.map(([a, b], i)=>({s:iso(a).slice(0, 13), e:iso(b).slice(0, 13), v:z(v12[i])}));
//  第 3 張（20–08 時）有 6 小時圖：前半 30、後半 10，也就是 3：1
W.push({s:iso(20).slice(0, 13), e:iso(26).slice(0, 13), v:z(U(()=>30))}, {s:iso(26).slice(0, 13), e:iso(32).slice(0, 13), v:z(U(()=>10))});
const grid = {issued:'2026-12-30T17:00', x0:120, y0:23, d:.02, nx, ny, land:z(land), win:W};
const ctx = {console, Uint8Array, Uint16Array, Float32Array, Map, Set, Math, Date, Promise, Blob, Response, DecompressionStream, atob, encodeURIComponent, isFinite, Object, Array, Number, String, JSON, RegExp, Error,
  winKey:'cw2', forecastModel:'cwa', mode:'rain', _hourIdx:null, segFrom:0, segTo:3, document:{getElementById:()=>null, createElement:()=>({}), head:{appendChild(){}}, addEventListener(){}},
  SEG_EPOCH:()=>new Date(T0), _tpeMs:s=>Date.parse(s.slice(0, 16) + ':00+08:00'), getQpfArr:(t, f)=>t[f] || [], renderLayer(){}, fetch:async()=>({ok:true, json:async()=>grid})};
ctx.window = ctx; vm.createContext(ctx); vm.runInContext(fs.readFileSync(__dirname + '/cwa_win.js', 'utf8'), ctx);
(async()=>{
  const C = ctx.CwaWin; C.setData({cwa_qpf_issued:'2026-12-30T17:00', cwa_qpf_windows:win.map(([a, b])=>({start:iso(a), end:iso(b)}))});
  chk('四張官方圖加兩個 24 小時', [0, 1, 2, 3, 4, 5].every(k=>C.per(k)) && !C.per(6));
  chk('第 3 張是 20 時到隔天 8 時，跨午夜不切開', C.per(2).a === 20 && C.per(2).b === 32);
  chk('24 小時＝相鄰兩張', C.per(4).a === -4 && C.per(4).b === 20 && C.per(5).a === 20 && C.per(5).b === 44);
  const t = {cwa_win:[2, 20, 40, 0], qpf:[0, 0, 12, 24, 36, 6, 0, 0]};
  chk('氣象署的值就是官方那一張圖', C.rain(t, 2, 'qpf', 'cwa') === 40);
  chk('24 小時是兩張相加', C.rain(t, 5, 'qpf', 'cwa') === 40 && C.rain(t, 4, 'qpf', 'cwa') === 22);
  chk('其他模式依小時重疊加總，比的是同一段時間', C.rain(t, 2, 'qpf', 'blend') === Math.round((24 * 4 / 6 + 36 + 6 * 2 / 6) * 10) / 10);
  chk('官方缺一張就不給數字', C.rain({cwa_win:[2, 20, null, 0]}, 5, 'qpf', 'cwa') === null);
  await C.grid(); const s = f=>f && f.reduce((a, b)=>a + b, 0) / N;
  chk('雨區總量與官方圖相同', Math.abs(s(C.field(20, 32)) - 40) < 1e-3);
  chk('前後半天依 6 小時圖分配（3：1）', Math.abs(s(C.field(20, 26)) - 30) < 1e-3 && Math.abs(s(C.field(26, 32)) - 10) < 1e-3);
  chk('沒有 6 小時圖就平均分配', Math.abs(s(C.field(32, 38)) - 0) < 1e-3 && Math.abs(C.field(8, 14)[11] - 10) < 1e-3);
  chk('超出官方涵蓋的時段不給數字', C.field(40, 60) === null);
  //  跨午夜的那一格：依多模式的時間分布切，總量不變；模式都沒雨就平均分
  ctx.TOWNSHIPS = [...Array(4)].map((_, i)=>({county:'新北市', township:'甲' + i, lat:23.05 + i * .05, lng:120.05 + i * .05, qpf_ecmwf:[0, 0, 0, 0, 0, 9, 3], qpf_gfs:[0, 0, 0, 6, 0, 3, 3], pop_3h:[...Array(8).fill(10), 10, 10, 20, 80, 80, 80, 70, 40]})); C.setData({cwa_qpf_issued:'2026-12-30T17:01', cwa_qpf_windows:win.map(([a, b])=>({start:iso(a), end:iso(b)}))}); await C.grid();
  //  第 4 張 32–44 時沒有 6 小時圖：各段多模式平均 32–36 時為 6、36–42 時為 3（第 5、6 段），42 時以後沒有資料當 0
  chk('跨午夜的一格：前後相加仍是官方總量', Math.abs(s(C.field(20, 24)) + s(C.field(24, 32)) - 40) < 1e-3);
  chk('20–24 時占前 6 小時的比例跟著模式走（20–24 時每小時 .5、24–26 時沒有雨 → 全部在午夜前）', Math.abs(s(C.field(20, 24)) - 30) < .2);
  ctx.TOWNSHIPS.forEach(t=>{ t.qpf_ecmwf = [0, 0, 0, 0, 0, 0, 0]; t.qpf_gfs = [0, 0, 0, 0, 0, 0, 0]; }); C.setData({cwa_qpf_issued:'2026-12-30T17:02', cwa_qpf_windows:win.map(([a, b])=>({start:iso(a), end:iso(b)}))}); await C.grid(); chk('模式都沒雨就平均分（4／6）', Math.abs(s(C.field(20, 24)) - 20) < 1e-3);
  const RD = ctx.Date; ctx.Date = class extends RD{ constructor(...a){ super(...(a.length ? a : [T0 + 20 * H])); } static now(){ return T0 + 20 * H; } }; const on = C.onset({a:24, b:36}); const h1 = C.onsetHtml({a:24, b:36}, ['基北北']), h2 = C.onsetHtml({a:36, b:48}, ['基北北']); ctx.Date = RD; const r0 = on && on.rows[0]; chk('什麼時候開始下：找到由低轉高的那 3 小時（33–36 時，前一段 20%、這一段 80%）', r0 && r0.s && r0.s.k === 11 && r0.s.v === 80 && r0.s.f === 20);
  chk('時段裡才開始下：說幾點起', /1\/1 09 時<\/strong>起降雨機率升到 80%，前 3 小時是 20%/.test(h1)); chk('時段一開始就在下：說到幾點', /開始時降雨機率就有 80%，<strong>1\/1 21 時<\/strong>以後降到 40%/.test(h2));
  console.log(`${ok}/${n} 通過`); process.exit(ok === n ? 0 : 1);
})().catch(e=>{ console.log('✘', e.stack); process.exit(1); });
