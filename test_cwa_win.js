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
  console.log(`${ok}/${n} 通過`); process.exit(ok === n ? 0 : 1);
})().catch(e=>{ console.log('✘', e.stack); process.exit(1); });
