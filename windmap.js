/* 地面風場：跟著風走的彩色細線（2D、3D 共用）
   資料是中央氣象署 WRF 模式離地 10 公尺的風：臺灣附近 3 公里、外圍 15 公里，海上和陸地是連續的（vapor.py 的 wind10，存在 live 分支）；
     超過模式的 84 小時、或還沒抓到時，退回用 368 個鄉鎮市區的官方預報內插。
   怎麼看：方向看線往哪裡走；強弱同時用密度、顏色、粗細、速度表示，不必讀數字、也不必把滑鼠移過去。
     靜態與動態的風場圖比較實驗裡，用間距均勻的流線、並讓粗細和顏色跟著風速變，看方向和強弱都最準（Ware, Kelley & Pilar 2014, BAMS 95, 1187）；
     線的密度和風級成正比（dens）：平常天氣線少、看得到底圖，風大的地方才密；同級風的地方間距一致，
     作法是新的線優先從還不夠密的地方長出來（Jobard & Lefer 1997, Visualization in Scientific Computing 43）。
     色階從灰藍、藍、紫、粉紅、橘到黃，亮度前後單向變化、色盲也分得出來（Crameri et al. 2020, Nature Communications 11, 5444 的原則），
     而且避開雨量用的青、綠、紅。陸地上底色是雨量，線改用同一色相的深色加白邊，不會蓋住雨量也不會看不見。
   陸地上最強的地方超過 7、10、13 級時，仍以等風速線圍出範圍（flow.js 的 ring）。 */
(function(){
'use strict';
const {lng2x, lat2y, x2lng, y2lat, CALM} = Flow, is3 = ()=>!!(window.View3D && View3D.V.on);
//  級數 → 海上（深色底）與陸地（淺色底）的顏色
const STOP = [[0, '9db8cc', '6d8597'], [2, '8fc1ee', '4a7ba3'], [4, '6fa0ff', '2f5bd0'], [6, 'a487ff', '6a35d6'], [8, 'f47bc4', 'b81f7c'], [10, 'ff9a5c', 'c2480f'], [12, 'ffd64d', '9a6400'], [14, 'fff6cf', '5c3b00']];
const hex = h=>[0, 2, 4].map(i=>parseInt(h.slice(i, i + 2), 16)), at = (b, k)=>{ for(let i = 1; i < STOP.length; i++) if(b <= STOP[i][0]){ const p = STOP[i - 1], q = STOP[i], f = (b - p[0]) / (q[0] - p[0]), A = hex(p[k]), B = hex(q[k]); return A.map((v, j)=>Math.round(v + (B[j] - v) * f)); } return hex(STOP[STOP.length - 1][k]); };
const NB = 15, SEA0 = [...Array(NB)].map((_, b)=>at(b, 1).join()), LAND0 = [...Array(NB)].map((_, b)=>at(b, 2).join());
//  「風力預測」分頁的鄉鎮已經用 4、7、10、13 級的顏色分級，海上沿用同一組，陸地上的線改成深灰：同一張圖只有一套風力色階
const STD = b=>hex((typeof BF_BANDS === 'undefined' ? '#FFFFFF' : BF_BANDS.find(q=>b < q.max).color).slice(1)), tab = ()=>typeof mode !== 'undefined' && mode === 'wind', SEA1 = [...Array(NB)].map((_, b)=>b), LAND1 = [...Array(NB)].fill('40,52,64');
let was = null, SEA = SEA0, LAND = LAND0; const WID = b=>1.05 + Math.min(b, 14) * .15;
//  風速 → 級數（帶小數，色階才連續）：蒲福風級 v＝0.836·B^1.5
const bf = v=>Math.min(14.4, (v / .836) ** (2 / 3));

// ── 資料 ─────────────────────────────────
const LIVE = (()=>{ const h = location.hostname, m = /^([\w-]+)\.github\.io$/.exec(h), r = location.pathname.split('/')[1]; return window.FORMOSA_LIVE || (m && r ? `https://raw.githubusercontent.com/${m[1]}/${r}/live/now/` : /^(|localhost|127\..*)$/.test(location.hostname) ? 'https://raw.githubusercontent.com/chiao-ntu/rainfall-monitor/live/now/' : 'live/now/'); })();
let META = null, mt = 0; const bin = new Map(), F = {t:null, f:null, w:null};      // F.f、F.w：目前時刻的格點 {a 西、b 南、s 間距、nx, ny, D:[u, v, …]}
async function meta(){ if(META && Date.now() - mt < 9e5) return META; try{ const r = await fetch(LIVE + 'meta.json?t=' + Math.floor(Date.now() / 6e5)); if(r.ok){ META = (await r.json()).wind || null; mt = Date.now(); } }catch(e){ console.warn('風場', e.message); } return META; }
const file = k=>{ if(!bin.has(k)){ bin.set(k, fetch(`${LIVE}b${k}.bin`).then(async r=>{ if(!r.ok) throw new Error('HTTP ' + r.status); return new Int8Array(await new Response(r.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); }).catch(e=>{ bin.delete(k); return null; })); if(bin.size > 40) bin.delete(bin.keys().next().value); } return bin.get(k); };
const ms = k=>Date.parse(`${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}T${k.slice(8, 10)}:00:00+08:00`);
let want = 0; async function load(t){      // 取前後兩個時刻，依時間內插
  const me = ++want, M = await meta(); if(me !== want) return; const R = {}; for(const tag of ['f', 'w']){ const q = M && M[tag], S = q && q.step; if(!S || !S.length) continue; const T = S.map(s=>ms(s[0])); if(t < T[0] - 36e5 * 3.5 || t > T[T.length - 1] + 36e5 * 3) continue;
    let i = T.findIndex(v=>v >= t); if(i < 0) i = T.length - 1; const j = Math.max(0, i - 1), f = i === j ? 1 : Math.max(0, Math.min(1, (t - T[j]) / (T[i] - T[j]))), [A, B] = await Promise.all([file(tag + S[j][0]), file(tag + S[i][0])]); if(me !== want) return; if(!A || !B) continue;
    const n = q.nx * q.ny, D = new Float32Array(n * 2), s = M.s || 2; for(let k = 0; k < n; k++){ D[2 * k] = (A[k] * (1 - f) + B[k] * f) / s; D[2 * k + 1] = (A[n + k] * (1 - f) + B[n + k] * f) / s; } R[tag] = {a:q.box[0], b:q.box[1], s:q.dx, nx:q.nx, ny:q.ny, D};
    if(i + 1 < S.length) file(tag + S[i + 1][0]); }      // 先載下一張，播放時不必等
  const had = !!F.f; F.f = R.f || null; F.w = R.w || null; F.t = t; F.v = (F.v || 0) + 1; if(cur){ cur.still = false; if(had !== !!F.f) cur.wipe(); } shade(); key();
}
const grid = (G, x, y)=>{ const X = (x - G.a) / G.s, Y = (y - G.b) / G.s; if(!(X >= 0 && Y >= 0 && X < G.nx - 1 && Y < G.ny - 1)) return null; const i = X | 0, j = Y | 0, f = X - i, h = Y - j, o = (j * G.nx + i) * 2, q = o + G.nx * 2, D = G.D, a = (1 - f) * (1 - h), b = f * (1 - h), c = (1 - f) * h, d = f * h; return [D[o] * a + D[o + 2] * b + D[q] * c + D[q + 2] * d, D[o + 1] * a + D[o + 3] * b + D[q + 1] * c + D[q + 3] * d, Math.min(X, Y, G.nx - 1 - X, G.ny - 1 - Y) * G.s]; };
//  → [往東, 往北]（m/s）；兩種解析度的交界在 0.6 度內漸變
function wind(x, y){ const a = F.f && grid(F.f, x, y), b = F.w && (!a || a[2] < .6) && grid(F.w, x, y); if(a && b){ const k = a[2] / .6; return [a[0] * k + b[0] * (1 - k), a[1] * k + b[1] * (1 - k)]; } if(a || b) return a || b; const g = Flow.townWind && Flow.townWind(x, y); return g ? [g[0], -g[1]] : null; }

// ── 陸地在哪裡：決定線用淺色還是深色 ────────────────────
const LB = [117.9, 21.4, 122.7, 26.6], LS = 180; let LM = null;
function land(x, y){
  if(!LM){ const T = typeof TOWN_GEO === 'undefined' ? null : TOWN_GEO; if(!T || !T.features) return false; const w = Math.round((LB[2] - LB[0]) * LS), h = Math.round((LB[3] - LB[1]) * LS), c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', {willReadFrequently:true}); g.beginPath(); for(const f of T.features){ const q = f.geometry; if(q) for(const p of q.type === 'Polygon' ? [q.coordinates] : q.coordinates) p[0].forEach((v, i)=>g[i ? 'lineTo' : 'moveTo']((v[0] - LB[0]) * LS, (LB[3] - v[1]) * LS)); } g.fill(); const d = g.getImageData(0, 0, w, h).data; LM = {w, h, A:new Uint8Array(w * h)}; for(let i = 0; i < LM.A.length; i++) LM.A[i] = d[i * 4 + 3] > 90 ? 1 : 0; }
  const i = Math.round((x - LB[0]) * LS), j = Math.round((LB[3] - y) * LS); return i >= 0 && j >= 0 && i < LM.w && j < LM.h && LM.A[j * LM.w + i] === 1;
}

// ── 海面的風速底色：很淡，只襯托線條，強風區遠遠就看得出來 ──────────
//  放在鄉鎮色塊下面，陸地自然蓋住，不影響雨量；固定在地理位置上，平移、縮放、3D 都不必重畫
//  鄉鎮色塊是半透明的，底色透上來會改變雨量的顏色，所以陸地的部分整塊挖掉
const GB = [[14, 110], [34, 133]], GX = 414, GY = 390, GS = 4; let glow = null, HL = null;
function hole(w, h, y0, y1){ if(HL) return HL; const T = typeof TOWN_GEO === 'undefined' ? null : TOWN_GEO; if(!T || !T.features) return null; HL = document.createElement('canvas'); HL.width = w; HL.height = h; const g = HL.getContext('2d'); g.beginPath(); for(const f of T.features){ const q = f.geometry; if(q) for(const p of q.type === 'Polygon' ? [q.coordinates] : q.coordinates) p[0].forEach((v, i)=>g[i ? 'lineTo' : 'moveTo']((v[0] - GB[0][1]) / (GB[1][1] - GB[0][1]) * w, (lat2y(v[1]) - y0) / (y1 - y0) * h)); } g.fill(); return HL; }
const Glow = L.ImageOverlay.extend({_initImage(){ const c = this._image = this._url; L.DomUtil.addClass(c, 'leaflet-image-layer'); if(this._zoomAnimated) L.DomUtil.addClass(c, 'leaflet-zoom-animated'); c.style.pointerEvents = 'none'; }});
function shade(){
  if(!cur) return; if(was || !F.f && !F.w){ if(glow){ map.removeLayer(glow); glow = null; } return; }
  if(!map.getPane('windPane')){ const p = map.createPane('windPane'); p.style.zIndex = 392; p.style.pointerEvents = 'none'; }
  const c = document.createElement('canvas'); c.width = GX; c.height = GY; const g = c.getContext('2d'), I = g.createImageData(GX, GY), y0 = lat2y(GB[1][0]), y1 = lat2y(GB[0][0]);
  for(let j = 0; j < GY; j++){ const la = y2lat(y0 + (y1 - y0) * (j + .5) / GY); for(let i = 0; i < GX; i++){ const lo = GB[0][1] + (GB[1][1] - GB[0][1]) * (i + .5) / GX, w = wind(lo, la); if(!w) continue; const b = bf(Math.hypot(w[0], w[1])), q = at(b, 1), o = (j * GX + i) * 4, k = .62 + .3 * Math.min(1, b / 12), e = Math.min(1, i / 30, j / 30, (GX - i) / 30, (GY - j) / 30); I.data[o] = q[0] * k; I.data[o + 1] = q[1] * k; I.data[o + 2] = q[2] * k; I.data[o + 3] = 255 * e * Math.max(0, Math.min(.62, (b - 1.5) * .062)); } }
  g.putImageData(I, 0, 0); const o = glow ? glow._image : document.createElement('canvas'), q = GX * GS; if(!glow){ o.width = q; o.height = GY * GS; } const h = o.getContext('2d'); h.globalCompositeOperation = 'copy'; h.imageSmoothingQuality = 'high'; h.drawImage(c, 0, 0, q, GY * GS); const m = hole(q, GY * GS, y0, y1); if(m){ h.globalCompositeOperation = 'destination-out'; h.drawImage(m, 0, 0); }
  o._v = (o._v || 0) + 1; if(!glow) glow = new Glow(o, GB, {pane:'windPane', interactive:false, opacity:1}).addTo(map); if(window.View3D && View3D.V.on && View3D.sync) View3D.sync();
}

// ── 粒子 ─────────────────────────────────
//  密度跟著風級走：每一級、每 58×58 像素 0.025 條（3 級約 0.08 條、10 級 0.25 條），平常疏、風大的地方才密，底圖和雨量都看得清楚；
//  走得慢、線一樣長：每 5 格記一節，看得出方向又不搶畫面
const K = 22, EV = 5, CELL = 58, SLOW = .6, dens = b=>Math.max(.015, b * .025) * (is3() ? .6 : 1); let cur = null;                      // 每條線 22 節、每 5 格記一節
class Wind{
  constructor(){ this.id = 'wf-canvas'; this.on = false; this.P = []; this.tick = this.tick.bind(this); this.wipe = this.wipe.bind(this); this.resize = this.resize.bind(this); this.z0 = ()=>{ if(this.cv) this.cv.style.opacity = 0; }; }
  start(){ this.stop(); const c = this.cv = document.createElement('canvas'); c.id = this.id; c.className = 'flow'; c.style.cssText = 'position:absolute;inset:0;z-index:650;pointer-events:none;transition:opacity .25s'; map.getContainer().appendChild(c); this.g = c.getContext('2d'); this.on = true; cur = this; Flow.all.add(this); map.on('zoomend', this.wipe); map.on('zoomstart', this.z0); map.on('resize', this.resize); this.resize(); if(CALM) map.on('moveend', this.wipe); this.n = performance.now(); this.wipe(); this.tick(this.n); if(F.f || F.w) shade(); return this; }
  stop(){ this.on = false; Flow.all.delete(this); cancelAnimationFrame(this.raf); this.raf = 0; map.off('zoomend', this.wipe); map.off('zoomstart', this.z0); map.off('resize', this.resize); map.off('moveend', this.wipe); if(this.cv) this.cv.remove(); this.cv = null; this.P = []; if(cur === this){ cur = null; if(glow){ map.removeLayer(glow); glow = null; } } }
  hold(){ return !!window._wfManual; }
  resize(){ if(!this.cv) return; const s = map.getSize(), r = Math.min(is3() ? 1.25 : 2, devicePixelRatio || 1), w = Math.round(s.x * r), h = Math.round(s.y * r); if(this.cv.width !== w || this.cv.height !== h){ this.cv.width = w; this.cv.height = h; } this.cv.style.width = s.x + 'px'; this.cv.style.height = s.y + 'px'; this.r = r; const n = Math.round(Math.max(18, Math.min(150, s.x * s.y / 10400)) * (is3() ? .6 : 1) * (this.slow || 1)); while(this.P.length > n) this.P.pop(); while(this.P.length < n) this.P.push({x:null, a:0, L:320 + Math.random() * 260, T:new Float64Array(K * 2), B:new Uint8Array(K), n:0}); this.still = false; }
  //  縮放後重新撒，並先往前推幾十格：一出現就是完整的線，不是一堆點慢慢長出來
  wipe(){ if(!this.cv) return; for(const p of this.P){ p.x = null; p.wait = 0; } this.cv.style.opacity = ''; this.still = false; const V = Flow.view(); if(this.hid = V.W > 256 * 2 ** 13.4) return; for(let i = 0; i < (is3() ? 24 : 46); i++) this.move(V, 1 / SLOW); for(const p of this.P) p.a = Math.random() * p.L * .75; }
  //  隨機找幾個位置，挑「該有的條數」比現有條數多最多的地方長出來：風多大、線就多密，同級風的地方間距一致
  seed(p, V, C, cw, ch){
    let best = null, bn = 0; for(let i = 0; i < 5; i++){ const sx = Math.random() * V.w, sy = Math.random() * V.h, c = V.from(sx, sy); if(!c || !(c[1] > .3 && c[1] < .6)) continue; const w = wind(x2lng(c[0]), y2lat(c[1])); if(!w) continue;
      const X = Math.min(cw - 1, sx / CELL | 0), Y = Math.min(ch - 1, sy / CELL | 0); let q = 0, m = 0; for(let j = Math.max(0, Y - 1); j <= Math.min(ch - 1, Y + 1); j++) for(let h = Math.max(0, X - 1); h <= Math.min(cw - 1, X + 1); h++){ q += C[j * cw + h]; m++; }
      const t = dens(bf(Math.hypot(w[0], w[1]))), k = (t - q / m) / t; if(k > bn){ bn = k; best = [c, Y * cw + X]; } }
    p.n = 0; p.a = 0; p.k = 0; p.L = 310 + Math.random() * 280; if(!best){ p.x = null; p.s = null; p.wait = 12 + 40 * Math.random(); return false; } p.x = best[0][0]; p.y = best[0][1]; C[best[1]]++; return true; }
  move(V, dt){
    const cw = Math.max(1, Math.ceil(V.w / CELL)), ch = Math.max(1, Math.ceil(V.h / CELL)), C = new Uint16Array(cw * ch), z = Math.log2(V.W / 256), sc = Math.min(1.5, .72 + Math.max(0, z - 6.5) * .16);
    for(const p of this.P) if(p.s) C[Math.min(ch - 1, Math.max(0, p.s[1] / CELL | 0)) * cw + Math.min(cw - 1, Math.max(0, p.s[0] / CELL | 0))]++;
    for(const p of this.P){ if(p.x == null){ if(p.wait > 0){ p.wait -= dt; p.s = null; continue; } if(!this.seed(p, V, C, cw, ch)) continue; }
      const lo = x2lng(p.x), la = y2lat(p.y), w = wind(lo, la), s = V.to(p.x, p.y); if(!w || !s || p.a > p.L || s[0] < -40 || s[1] < -40 || s[0] > V.w + 40 || s[1] > V.h + 40){ p.x = null; p.s = null; p.wait = 0; continue; }
      const v = Math.hypot(w[0], w[1]); if(p.k <= 0){ if(p.n === K){ p.T.copyWithin(0, 2); p.B.copyWithin(0, 1); p.n--; } p.T[p.n * 2] = p.x; p.T[p.n * 2 + 1] = p.y; p.B[p.n] = Math.round(bf(v)) | (land(lo, la) ? 32 : 0); p.n++; p.k = EV; } p.k -= dt;
      const px = (.46 + v * .12) * sc * SLOW; p.x += w[0] / (v || 1) * px * dt / V.W; p.y -= w[1] / (v || 1) * px * dt / V.W; p.a += dt; p.s = s; }
  }
  paint(V){
    if(was !== tab()){ was = tab(); SEA = was ? SEA1.map(b=>STD(b).join()) : SEA0; LAND = was ? LAND1 : LAND0; shade(); key(); }
    const g = this.g, r = this.r; g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, V.w, V.h); const hid = V.W > 256 * 2 ** 13.4; if(hid !== this.hid0){ this.hid0 = hid; if(this.shown) this.shown(!hid); } this.hid = hid; if(hid) return;      // 放大到街道時不畫：模式解析度 3 公里，畫在建物上會誤導
    const Q = {}; for(const p of this.P){ if(p.x == null || p.n < 2) continue; const life = Math.min(1, p.a / 40, (p.L - p.a) / 64); if(life <= 0) continue; let a = V.to(p.T[0], p.T[1]); const n = p.n;
      for(let i = 1; i <= n; i++){ const b = i < n ? V.to(p.T[i * 2], p.T[i * 2 + 1]) : p.s; if(a && b){ const f = i / n * life, A = Math.min(5, f * 6 | 0), k = p.B[Math.min(i, n - 1)] * 8 + A; (Q[k] || (Q[k] = [])).push(a[0], a[1], b[0], b[1]); } a = b; } }
    g.lineCap = 'round'; g.lineJoin = 'round'; const path = S=>{ g.beginPath(); for(let i = 0; i < S.length; i += 4){ g.moveTo(S[i], S[i + 1]); g.lineTo(S[i + 2], S[i + 3]); } g.stroke(); }, KS = Object.keys(Q).map(Number);
    for(const k of KS){ const l = k >> 3 & 32, b = k >> 3 & 31, A = (k & 7) / 5; if(l && A > .3){ g.strokeStyle = `rgba(255,255,255,${(.62 * A).toFixed(2)})`; g.lineWidth = WID(b) + 1.8; path(Q[k]); } }
    for(const k of KS){ const l = k >> 3 & 32, b = Math.min(NB - 1, k >> 3 & 31), A = (k & 7) / 5; g.strokeStyle = `rgba(${l ? LAND[b] : SEA[b]},${((l ? .14 : .10) + (l ? .76 : .85) * A * A).toFixed(2)})`; g.lineWidth = WID(b) * (.55 + .45 * A); path(Q[k]); }
    if(Flow.ring) Flow.ring(g, V);
  }
  step(){ if(!this.on) return; const V = Flow.view(); this.move(V, 1); this.paint(V); if(!this.raf && !this.hold()) this.raf = requestAnimationFrame(this.tick); }
  tick(n){
    this.raf = 0; if(!this.on || this.hold()) return; this.raf = requestAnimationFrame(this.tick); if(document.hidden) return;
    if(CALM){ if(this.still || is3() && View3D.gl.isMoving()) return; this.wipe(); this.paint(Flow.view()); this.still = true; return; }      // 系統設定「減少動態」時畫一張靜止的
    if(is3() && View3D.gl.isMoving() || window.Fx && Fx.nap || n - this.n < (is3() ? 30 : 24)) return; this.go(n);
  }
  go(n){ const dt = Math.min(3, Math.max(.3, (n - this.n) / 16.67)); this.n = n; const V = Flow.view(), t0 = performance.now(); if(!(V.W > 256 * 2 ** 13.4)) this.move(V, dt); this.paint(V);
    const c = performance.now() - t0; this.ema = this.ema == null ? c : this.ema * .95 + c * .05; if(this.ema > 11 && (this.slow || 1) > .4){ this.slow = (this.slow || 1) * .8; this.ema = 7; this.resize(); } }      // 電腦跑不動時自動減少線的數量
}

// ── 圖例：一條色帶，指到哪裡就在色帶上標出來 ─────────────────
const DIR = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'], name = n=>n.key.replace(/^(..[縣市])/, innerWidth <= 600 ? '' : '$1 '), LV = v=>_wsToBf(v); let el = null, here = null;
function key(){
  if(!el) return; const N = (window._wfNodes || []).filter(n=>n.ws >= 0); let b = null; for(const n of N) if(!b || n.ws > b.ws) b = n; const h = here || b && {n:name(b), ws:b.ws, wd:b.wd, top:1}, v = h ? LV(h.ws) : 0;
  if(!el.querySelector('.wl')) el.innerHTML = `<div class="wl"><div class="wl-h"><b>風力</b><span></span></div><div class="wl-b" style="background:linear-gradient(90deg,${STOP.map(s=>`#${s[1]} ${(s[0] / 14 * 100).toFixed(1)}%`).join(',')})"><i></i></div><div class="wl-t">${[0, 2, 4, 6, 8, 10, 12, 14].map(k=>`<span>${k}</span>`).join('')}</div></div>`;
  el.querySelector('.wl-h span').innerHTML = h ? `${h.top ? '最強 ' : ''}${h.n}　${v < 1 ? '無風' : `${DIR[Math.round((h.wd % 360 + 360) % 360 / 45) % 8]}風 ${v} 級`}` : ''; const i = el.querySelector('.wl-b i'); i.style.left = `${Math.min(100, bf(h ? h.ws : 0) / 14 * 100)}%`; i.style.display = h ? '' : 'none'; for(const c of ['.wl-b', '.wl-t']) el.querySelector(c).style.display = was ? 'none' : ''; el.firstChild.style.width = was ? 'auto' : '';
}
function hover(x, y){ if(!el || !cur) return; const c = Flow.view().from(x, y); if(!c) return; const lo = x2lng(c[0]), la = y2lat(c[1]), t = typeof _townAtLatLng === 'function' && _townAtLatLng(la, lo), n = t && (window._wfNodes || []).find(n=>n.key === (t.county || '') + (t.township || '')); if(n) here = {n:name(n), ws:n.ws, wd:n.wd}; else{ const w = wind(lo, la); here = w && (F.f || F.w) ? {n:'海上', ws:Math.hypot(w[0], w[1]), wd:(Math.atan2(-w[0], -w[1]) * 180 / Math.PI + 360) % 360} : null; } key(); }
{ let q = 0; const on = e=>{ if(!el || q) return; const r = map.getContainer().getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; q = setTimeout(()=>{ q = 0; hover(x, y); }, 60); }; const bind = ()=>{ if(typeof map === 'undefined' || !map.getContainer) return setTimeout(bind, 300); const c = map.getContainer(); c.addEventListener('pointermove', on, {passive:true}); c.addEventListener('pointerdown', on, {passive:true}); c.addEventListener('pointerleave', ()=>{ if(here){ here = null; key(); } }); }; bind(); }
const st = document.createElement('style'); st.textContent = `.wl{width:236px;padding:1px 3px 0}.wl-h{display:flex;gap:9px;align-items:baseline;font-size:12px;line-height:1.5;white-space:nowrap}.wl-h b{font-weight:700}.wl-h span{opacity:.9;overflow:hidden;text-overflow:ellipsis}.wl-b{position:relative;height:7px;border-radius:4px;margin:5px 0 2px}.wl-b i{position:absolute;top:50%;width:11px;height:11px;margin:-6.5px 0 0 -6.5px;border-radius:50%;background:#fff;border:2px solid #0b1d2c;box-shadow:0 0 0 1px rgba(255,255,255,.7);transition:left .25s ease;box-sizing:content-box}.wl-t{display:flex;justify-content:space-between;font-size:10px;line-height:1.3;opacity:.75;font-variant-numeric:tabular-nums}.wl-t span{width:0;display:flex;justify-content:center}@media (max-width:1000px){.wl{width:196px}.wl-h{font-size:12px}}`; document.head.appendChild(st);
//  windField(時間)：換時段時呼叫；播放時一秒會叫很多次，同一段時間（10 分鐘內）不重算
window.WindMap = {start(e){ el = e || null; const w = new Wind(); if(el) el.innerHTML = ''; key(); return w; }, time(t){ if(F.t != null && Math.abs(t - F.t) < 6e5 && META) { key(); return; } load(t); key(); }, off(){ el = null; here = null; }, wind, land, bf, SEA, LAND, STOP, F, get meta(){ return META; }, get cur(){ return cur; }};
})();
