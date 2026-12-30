/* 流線：地面風場與水氣通量共用的畫法（2D、3D 都用這一份）
   為什麼不再用顏色分風級：雨量、風、水氣同時出現時，三種都用「藍綠黃紅」就分不出誰是誰。
     Ware & Plumlee（2013, Information Visualization 12, 221）的作法是一種資料用一種視覺管道：顏色只留給一個量，風用會動的線表示。
     這裡照這個分工：雨量＝整塊的顏色、風＝會動的白色細線、水氣＝發亮的青色底加上寬的光帶。
   線一樣粗，只負責方向；強弱不寫在線上（粗細肉眼分不出來，數字牌又會蓋住地圖），改成兩種看法：
     平常：先看整體，需要才看細節（Shneiderman 1996, IEEE Symp. Visual Languages 336）。圖例一行寫目前幾級到幾級、哪裡最強；滑鼠移到（手機點到）哪裡就寫那裡幾級。
     風大時：7、10、13 級各用一圈虛線圍出範圍，線上標級數。這是天氣圖畫強風區的慣例（等風速線）；Ware, Kelley & Pilar（2014, BAMS 95, 1187）也是
     把看方向的流線和看強弱的圖示分開畫，各自才讀得準。
   粒子記的是地理位置，不是畫面座標：平移、旋轉、傾斜時線會留在原地，3D 也不必向顯示卡回讀位置
     （之前 3D 每一格回讀 135 次，是畫面卡住的原因之一）。 */
(function(){
'use strict';
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches, all = new Set();
const lng2x = v=>(v + 180) / 360, lat2y = v=>(1 - Math.asinh(Math.tan(v * Math.PI / 180)) / Math.PI) / 2, x2lng = x=>x * 360 - 180, y2lat = y=>Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
const is3 = ()=>!!(window.View3D && View3D.V.on);
//  目前的視角：to 把地理位置換成畫面座標、from 反過來；W＝整個世界現在是幾個像素寬
function view(){
  const s = map.getSize(); if(is3()){ const f = View3D.flat(); return {W:f.W, w:s.x, h:s.y, to:f.to, from:f.from}; }
  const W = 256 * 2 ** map.getZoom(), o = map.getPixelOrigin(), p = map._getMapPanePos(), a = p.x - o.x, b = p.y - o.y; return {W, w:s.x, h:s.y, to:(x, y)=>[x * W + a, y * W + b], from:(x, y)=>[(x - a) / W, (y - b) / W]};
}
//  o：id、z、count(w, h)、life 與 nodes（格）、every（每幾格記一個位置）、vel(x, y, 粒子, 視角) → [每格往東、往南幾個像素, 強度, 0–1 濃淡]、look(強度) → {w 線寬, c 顏色 'r,g,b', k 外框顏色, a 濃淡, head 箭頭}、bands
class Flow{
  constructor(o){ Object.assign(this, {life:900, nodes:100, every:3, bands:12, inertia:.12}, o); this.P = []; this.on = false; this.raf = 0; this.tick = this.tick.bind(this); this.wipe = this.wipe.bind(this); this.resize = this.resize.bind(this); this.z0 = ()=>{ this.cv.style.opacity = 0; }; }
  start(){
    this.stop(); const cv = this.cv = document.createElement('canvas'); cv.id = this.id; cv.className = 'flow'; cv.style.cssText = `position:absolute;inset:0;z-index:${this.z};pointer-events:none`; map.getContainer().appendChild(cv); this.g = cv.getContext('2d'); this.on = true; all.add(this); this.resize();
    map.on('zoomend', this.wipe); map.on('zoomstart', this.z0); map.on('resize', this.resize); this.n = performance.now(); this.t = 0; if(CALM) map.on('moveend', this.wipe); this.tick(this.n); return this;
  }
  stop(){ this.on = false; all.delete(this); cancelAnimationFrame(this.raf); this.raf = 0; map.off('zoomend', this.wipe); map.off('zoomstart', this.z0); map.off('resize', this.resize); map.off('moveend', this.wipe); if(this.cv) this.cv.remove(); this.cv = null; this.P = []; }
  resize(){ if(!this.cv) return; const s = map.getSize(), r = Math.min(is3() ? 1.25 : 2, devicePixelRatio || 1); if(this.cv.width !== Math.round(s.x * r) || this.cv.height !== Math.round(s.y * r)){ this.cv.width = Math.round(s.x * r); this.cv.height = Math.round(s.y * r); } this.cv.style.width = s.x + 'px'; this.cv.style.height = s.y + 'px'; this.r = r; const n = this.count(s.x, s.y); while(this.P.length > n) this.P.pop(); while(this.P.length < n) this.P.push({a:Math.random() * this.life, x:null}); this.still = false; }
  //  縮放之後速度和長度的比例都變了，重新撒；3D 平移、旋轉、傾斜不用
  wipe(){ if(!this.cv) return; const z = Math.log2(view().W); if(!CALM && this.zw != null && is3() && Math.abs(z - this.zw) < .8){ this.cv.style.opacity = ''; return; } this.zw = z; for(const p of this.P){ p.x = null; p.wait = 0; p.a = Math.random() * this.life; } if(this.moved) this.moved(); this.cv.style.opacity = ''; this.still = false; }
  seed(p, V){ p.tr = []; p.vx = null; p.q = null; p.k = 0; const c = V.from(Math.random() * V.w, Math.random() * V.h); if(c){ p.x = c[0]; p.y = c[1]; const v = this.vel(p.x, p.y, p, V); if(v && (!this.take || Math.random() < this.take(v[2]))) return true; } p.x = p.q = null; p.wait = this.life * .12 * Math.random() * 2; return false; }      // 落在沒有資料的地方就等一下再撒：縮得很遠時，線才不會全部擠在臺灣周圍
  move(V, dt){
    const f = 1 - (1 - this.inertia) ** dt;
    for(const p of this.P){ if(p.x == null){ if(p.wait > 0){ p.wait -= dt; continue; } if(!this.seed(p, V)) continue; p.a = this.first ? Math.random() * this.life * .5 : 0; } const v = this.vel(p.x, p.y, p, V), s = v && V.to(p.x, p.y); if(!v || !s || p.a > this.life || s[0] < -60 || s[1] < -60 || s[0] > V.w + 60 || s[1] > V.h + 60){ p.x = null; continue; }
      if(p.vx == null){ p.vx = v[0]; p.vy = v[1]; } p.vx += (v[0] - p.vx) * f; p.vy += (v[1] - p.vy) * f; if(!p.tr.length) p.tr.push(p.x, p.y); p.x += p.vx * dt / V.W; p.y += p.vy * dt / V.W; p.m = v[2]; p.s = v[3]; p.a += dt; p.k += dt; if(p.k >= this.every){ p.k = 0; p.tr.push(p.x, p.y); if(p.tr.length > this.nodes * 2) p.tr.splice(0, p.tr.length - this.nodes * 2); } } this.first = false;
  }
  paint(V){
    const g = this.g, r = this.r; g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, V.w, V.h); g.lineJoin = 'round'; const hid = !!(this.hide && this.hide(V)); if(hid !== this.hid){ this.hid = hid; if(this.shown) this.shown(!hid); } if(hid) return; if(this.under) this.under(g, V); g.globalAlpha = 1;
    for(const p of this.P){ if(p.x == null || !p.tr.length) continue; const Q = [], T = p.tr; for(let i = 0; i <= T.length; i += 2){ const c = i < T.length ? V.to(T[i], T[i + 1]) : V.to(p.x, p.y); if(c) Q.push(c); } const n = Q.length; if(n < 2) continue;
      const L = this.look(p.m, p), al = L.a * (p.s == null ? 1 : p.s) * Math.min(1, p.a / 20, (this.life - p.a) / 60), per = Math.max(1, Math.ceil((n - 1) / this.bands)); if(al <= 0) continue;
      for(const cased of L.k ? [1, 0] : [0]) for(let b = 1; b < n; b += per){ const e = Math.min(n - 1, b + per - 1), f = e / (n - 1), q = Math.min(1, al * f * f * (cased ? .85 : 1)); if(q < .02) continue; g.strokeStyle = `rgba(${cased ? L.k : L.c},${q.toFixed(3)})`; g.lineWidth = L.w * (L.taper ? .3 + .7 * f : 1) + (cased ? 2 : 0); g.lineCap = e === n - 1 ? 'round' : 'butt'; g.beginPath(); g.moveTo(Q[b - 1][0], Q[b - 1][1]); for(let k = b; k <= e; k++) g.lineTo(Q[k][0], Q[k][1]); g.stroke(); }
      if(L.head || CALM){ const a = Q[n - 1]; let b = null; for(let k = n - 2; k >= 0; k--) if(Math.hypot(a[0] - Q[k][0], a[1] - Q[k][1]) > 3){ b = Q[k]; break; } if(b){ const d = Math.hypot(a[0] - b[0], a[1] - b[1]), c = (a[0] - b[0]) / d, s = (a[1] - b[1]) / d, z = 3.5 + L.w * 1.5; g.fillStyle = `rgba(${L.c},${al.toFixed(3)})`; if(L.k){ g.strokeStyle = `rgba(${L.k},${(al * .7).toFixed(3)})`; g.lineWidth = 1; } g.beginPath(); g.moveTo(a[0] + c * z, a[1] + s * z); g.lineTo(a[0] - c * z * .7 - s * z * .75, a[1] - s * z * .7 + c * z * .75); g.lineTo(a[0] - c * z * .7 + s * z * .75, a[1] - s * z * .7 - c * z * .75); g.closePath(); if(L.k) g.stroke(); g.fill(); } } }
    if(this.over) this.over(g, V);
  }
  //  錄影時由外面一格一格推（window._wfManual），不跟真實時間
  step(){ if(!this.on) return; const V = view(); this.move(V, 1); this.paint(V); if(!this.raf && !(this.hold && this.hold())) this.raf = requestAnimationFrame(this.tick); }
  tick(n){
    this.raf = 0; if(!this.on || this.hold && this.hold()) return; this.raf = requestAnimationFrame(this.tick); if(document.hidden) return;
    if(CALM){ if(this.still || is3() && View3D.gl.isMoving()) return; const V = view(); this.first = true; for(let i = 0; i < this.nodes * this.every * .6; i++) this.move(V, 1); this.paint(V); this.still = true; return; }
    if(is3() && View3D.gl.isMoving()) return;                                    // 3D 正在動：等那一格畫完再畫，線才會貼著地圖（見下面的 follow）
    if(n - this.n < (is3() ? 30 : 0)) return; this.go(n);
  }
  go(n){ const dt = Math.min(3, Math.max(.2, (n - this.n) / 16.67)); this.n = n; const V = view(); this.move(V, dt); this.paint(V); }
}
Flow.follow = ()=>{ for(const f of all) if(f.on && !CALM && !(f.hold && f.hold())) f.go(performance.now()); };
Flow.redo = ()=>{ for(const f of all){ f.resize(); f.zw = null; f.wipe(); } };
Object.assign(Flow, {view, lng2x, lat2y, x2lng, y2lat, all, CALM}); window.Flow = Flow;

// ── 地面風場 ─────────────────────────────────
//  線一律同樣粗細，白色加深色邊，疊在哪一種底色上都看得見，也不會和雨量的顏色混在一起；WIND 的粗細只留給颱風風場用
const WIND = [[4, 1.1, .62], [7, 1.7, .8], [10, 2.5, .92], [13, 3.5, 1], [99, 4.8, 1]], INK = '6,20,34';
const windLook = ws=>{ const b = _wsToBf(ws), i = WIND.findIndex(w=>b < w[0]), q = WIND[i < 0 ? 4 : i]; return {w:q[1], a:q[2], c:'255,255,255', k:INK, head:i >= 3 || i < 0}; };
const LINE = {w:1.5, a:.72, c:'255,255,255', k:INK, head:false};
//  等風速線：7、10、13 級的範圍。用鄉鎮的風畫成格點（和地圖渲染同一套做法，StnRain.points），格點一格約 3 公里；只圍陸地和近岸，外海沒有資料不畫
const RING = [[7, 13.9, 1.4, [6]], [10, 24.5, 2, [8]], [13, 37, 2.8, [10]]], BOX = [[21.7, 118], [26.5, 122.4]], NX = 140, NY = 168, my = la=>Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360));
let RI = {v:-1, L:[]}, near = null;
//  有資料的地方＝陸地往外約 6 公里：先標出鄉鎮界線經過的格子，往外擴兩格，再把裡面圍起來的補滿
function land(m0, m1){
  const M = new Uint8Array((NX + 2) * (NY + 2)), W = NX + 2, F = typeof TOWN_GEO === 'undefined' ? null : TOWN_GEO; if(!F || !F.features) return null;
  const mark = (x, y)=>{ const i = Math.round((x - BOX[0][1]) / (BOX[1][1] - BOX[0][1]) * NX) + 1, j = Math.round((m1 - my(y)) / (m1 - m0) * NY) + 1; for(let b = -2; b <= 2; b++) for(let a = -2; a <= 2; a++) if(a * a + b * b < 6 && i + a > 0 && j + b > 0 && i + a <= NX && j + b <= NY) M[(j + b) * W + i + a] = 1; };
  for(const f of F.features){ const g = f.geometry; if(g) for(const p of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) for(const q of p) for(let k = 1; k < q.length; k++){ const a = q[k - 1], b = q[k], n = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / .03) || 1; for(let t = 0; t < n; t++) mark(a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n); } }
  const S = [0]; M[0] = 2; while(S.length){ const c = S.pop(), x = c % W; for(const d of [x > 0 ? c - 1 : -1, x < W - 1 ? c + 1 : -1, c - W, c + W]) if(d >= 0 && d < M.length && !M[d]){ M[d] = 2; S.push(d); } }
  const R = new Uint8Array(NX * NY); for(let j = 0; j < NY; j++) for(let i = 0; i < NX; i++) R[j * NX + i] = M[(j + 1) * W + i + 1] === 2 ? 0 : 1; return R;
}
function rings(N){
  if(RI.v === N._v || RI.t && performance.now() - RI.t < 220 && RI.L.length) return RI.L; RI = {v:N._v, t:performance.now(), L:[]};      // 播放時一秒最多重算四、五次
  if(!window.StnRain || !N.some(n=>n.ws >= RING[0][1])) return RI.L;
  const P = N.filter(n=>n.ws >= 0).map(n=>[n.lng, n.lat, n.ws]), G = StnRain.points(NX, NY, BOX, P), m0 = my(BOX[0][0]), m1 = my(BOX[1][0]), lng = i=>BOX[0][1] + i / NX * (BOX[1][1] - BOX[0][1]), lat = j=>(Math.atan(Math.exp(m1 - j / NY * (m1 - m0))) * 2 - Math.PI / 2) * 180 / Math.PI;
  if(!near) near = land(m0, m1);
  for(let k = 0; k < 4; k++){ const o = Float32Array.from(G), d = k & 1 ? NX : 1; for(let j = 2; j < NY - 2; j++) for(let i = 2; i < NX - 2; i++){ const c = j * NX + i; G[c] = (o[c - 2 * d] + o[c - d] + o[c] + o[c + d] + o[c + 2 * d]) / 5; } }      // 抹平小於一個鄉鎮（約 10 公里）的起伏，線才不會打結
  const val = (i, j)=>i < 0 || j < 0 || i >= NX || j >= NY || near && !near[j * NX + i] ? 0 : G[j * NX + i];
  for(const [bf, t] of RING){ const E = new Map(), at = new Map(), id = (i, j, h)=>(j + 1) * 2 * (NX + 2) + (i + 1) * 2 + h;      // 每條格線最多一個交點，用格線編號把線段接成一整圈
    const cut = (i, j, h)=>{ const k = id(i, j, h); if(!at.has(k)){ const u = val(i, j), v = h ? val(i + 1, j) : val(i, j + 1), f = Math.max(.02, Math.min(.98, (t - u) / (v - u))); at.set(k, [lng2x(lng(i + (h ? f : 0))), lat2y(lat(j + (h ? 0 : f)))]); } return k; }, link = (a, b)=>{ (E.get(a) || E.set(a, []).get(a)).push(b); (E.get(b) || E.set(b, []).get(b)).push(a); };
    for(let j = -1; j < NY; j++) for(let i = -1; i < NX; i++){ const a = val(i, j) >= t, b = val(i + 1, j) >= t, c = val(i + 1, j + 1) >= t, d = val(i, j + 1) >= t, K = []; if(a !== b) K.push(cut(i, j, 1)); if(b !== c) K.push(cut(i + 1, j, 0)); if(c !== d) K.push(cut(i, j + 1, 1)); if(d !== a) K.push(cut(i, j, 0)); if(K.length === 2) link(K[0], K[1]); else if(K.length === 4){ if(a){ link(K[0], K[1]); link(K[2], K[3]); } else { link(K[0], K[3]); link(K[1], K[2]); } } }
    const seen = new Set(); for(const k0 of E.keys()){ if(seen.has(k0)) continue; let Q = [], k = k0; while(k != null && !seen.has(k)){ seen.add(k); Q.push(at.get(k)); k = E.get(k).find(q=>!seen.has(q)); } if(Q.length < 9) continue; for(let r = 0; r < 2; r++) Q = Q.flatMap((p, i)=>{ const q = Q[(i + 1) % Q.length]; return [[p[0] * .75 + q[0] * .25, p[1] * .75 + q[1] * .25], [p[0] * .25 + q[0] * .75, p[1] * .25 + q[1] * .75]]; }); RI.L.push({bf, Q}); } }
  return RI.L;
}
function ringDraw(g, V){
  const N = window._wfNodes; if(!N || !N.length) return; const L = rings(N), T = []; g.lineJoin = 'round'; g.lineCap = 'butt';
  for(const o of L){ const R = RING.find(r=>r[0] === o.bf), P = o.Q.map(q=>V.to(q[0], q[1])).filter(Boolean); if(P.length < 5) continue; let len = 0; for(let i = 1; i < P.length; i++) len += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); if(len < 24) continue;
    g.beginPath(); P.forEach((p, i)=>i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); g.lineWidth = R[2]; for(const [st, of] of [['#ffffff', 0], [`rgb(${INK})`, R[3][0]]]){ g.strokeStyle = st; g.setLineDash([R[3][0], R[3][0]]); g.lineDashOffset = of; g.stroke(); } g.setLineDash([]); g.lineDashOffset = 0;      // 白、深色一段一段交替：在白色陸地和深色海面上都看得見，不必加粗外框
    if(len > 90){ const I = P.filter(p=>p[0] > 30 && p[1] > (V.w < 760 ? 150 : 80) && p[0] < V.w - 30 && p[1] < V.h - 20).sort((a, b)=>a[1] - b[1]), c = I.find(p=>!T.some(q=>Math.hypot(q[0] - p[0], q[1] - p[1]) < 60)); if(c){ T.push([c[0], c[1], o.bf]); } } }
  g.font = '700 12px "Noto Sans TC",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; for(const [x, y, bf] of T){ g.lineWidth = 4; g.strokeStyle = `rgb(${INK})`; g.strokeText(`${bf} 級`, x, y); g.fillStyle = '#ffffff'; g.fillText(`${bf} 級`, x, y); }
}
//  常駐的風向與風級：全臺視野時，各縣市最強的風標在外海（邊界標註，Bekos et al. 2007, Comput. Geom. 36, 215；不壓到陸地上的雨量），南投、臺北不靠海或海岸太擠，用細線拉出來；
//  放大後改標在各鄉鎮市區的位置，擠在一起時先標風大的。箭頭是風吹去的方向，和流線一致；7 級以上用黃字
const SEA = [['基隆', 121.80, 25.16, 1], ['新北', 121.56, 25.30, 0], ['臺北', 121.38, 25.19, -1, 1], ['桃園', 121.08, 25.07, -1], ['新竹', 120.90, 24.83, -1], ['苗栗', 120.68, 24.59, -1], ['臺中', 120.50, 24.34, -1], ['彰化', 120.34, 24.09, -1], ['南投', 120.20, 23.86, -1, 1], ['雲林', 120.13, 23.64, -1], ['嘉義', 120.08, 23.40, -1], ['臺南', 120.03, 23.12, -1], ['高雄', 120.22, 22.72, -1], ['屏東', 120.52, 22.36, -1], ['臺東', 121.20, 22.78, 1], ['花蓮', 121.64, 23.90, 1], ['宜蘭', 121.90, 24.60, 1], ['澎湖', 119.62, 23.72, 0], ['金門', 118.36, 24.53, 0], ['連江', 119.95, 26.24, 0]], FAR_Z = 9.2;
let box = [], CM = {v:-1}; const tops = N=>{ if(CM.v === N._v) return CM.m; const m = {}; for(const n of N) if(n.ws >= 0){ const c = n.key.slice(0, 2); if(!m[c] || n.ws > m[c].ws) m[c] = n; } CM = {v:N._v, m}; return m; };
function tag(g, V, n, x, y, name, side){      // 一個標示＝縣市名、箭頭、級數
  const b = _wsToBf(n.ws), hot = b >= 7, a = V.to(lng2x(n.lng), lat2y(n.lat)), r = (n.wd + 180) * Math.PI / 180, q = V.to(lng2x(n.lng + Math.sin(r) * .02), lat2y(n.lat + Math.cos(r) * .02)); if(!a || !q) return; const t = Math.atan2(q[1] - a[1], q[0] - a[0]), f = hot ? 15 : 13, L = hot ? 9 : 7.5;
  g.font = `600 12px "Noto Sans TC",sans-serif`; const wn = name ? g.measureText(name).width + 5 : 0; g.font = `700 ${f}px system-ui,sans-serif`; const tx = String(b), wt = g.measureText(tx).width, W = wn + 2 * L + 4 + wt; let X = side < 0 ? x - W : side > 0 ? x : x - W / 2; if(name){ X = Math.max(4, Math.min(V.w - W - 4, X)); if(box.some(q=>X < q[2] + 4 && X + W > q[0] - 4 && Math.abs(y - q[1]) < 15)) return; box.push([X, y, X + W]); }
  g.lineJoin = 'round'; g.lineCap = 'round'; g.textAlign = 'left'; g.textBaseline = 'middle'; const col = hot ? '#ffd54a' : '#ffffff'; for(const [st, w] of [[`rgba(${INK},.85)`, 3.6], [col, 0]]){
    g.strokeStyle = st; g.fillStyle = st; if(name){ g.font = '600 12px "Noto Sans TC",sans-serif'; w ? (g.lineWidth = w, g.strokeText(name, X, y)) : (g.fillStyle = '#dcebf7', g.fillText(name, X, y), g.fillStyle = col); }
    g.save(); g.translate(X + wn + L, y); if(b > 0){ g.rotate(t); g.lineWidth = w ? w + 2 : 2; g.beginPath(); g.moveTo(-L, 0); g.lineTo(L - 3, 0); g.stroke(); g.beginPath(); g.moveTo(L, 0); g.lineTo(L - 6.5, -4.2); g.lineTo(L - 6.5, 4.2); g.closePath(); if(w){ g.lineWidth = w; g.stroke(); } g.fill(); } else { g.lineWidth = w ? w + 2 : 2; g.beginPath(); g.arc(0, 0, 3.5, 0, 7); g.stroke(); } g.restore();
    g.font = `700 ${f}px system-ui,sans-serif`; w ? (g.lineWidth = w, g.strokeText(tx, X + wn + 2 * L + 4, y)) : g.fillText(tx, X + wn + 2 * L + 4, y); }
}
function tags(g, V){
  const N = window._wfNodes; if(!N || !N.length) return; const z = Math.log2(V.W / 256), R = Flow.tags = [];
  if(z < FAR_Z){ box = []; const m = tops(N); for(const [c, x, y, side, line] of SEA){ const n = m[c], p = n && V.to(lng2x(x), lat2y(y)); if(!p || p[0] < -40 || p[1] < 0 || p[0] > V.w + 40 || p[1] > V.h) continue; if(!side && (p[0] < 34 || p[0] > V.w - 34)) continue; const X = p[0] + side * 9, Y = p[1] - (side ? 0 : 11); if(line){ const q = V.to(lng2x(n.lng), lat2y(n.lat)); if(q){ g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.moveTo(p[0] - 5, p[1]); g.lineTo(q[0], q[1]); g.stroke(); } } tag(g, V, n, X, Y, c, side); R.push([c, n.key, _wsToBf(n.ws), X, Y]); } return; }
  const B = []; for(const n of [...N].sort((a, b)=>b.ws - a.ws)){ if(!(n.ws >= 0)) continue; const p = V.to(lng2x(n.lng), lat2y(n.lat)); if(!p || p[0] < 10 || p[1] < 60 || p[0] > V.w - 10 || p[1] > V.h - 10 || B.some(q=>Math.abs(q[0] - p[0]) < 62 && Math.abs(q[1] - p[1]) < 34)) continue; B.push(p); tag(g, V, n, p[0], p[1], '', 0); R.push(['', n.key, _wsToBf(n.ws), p[0], p[1]]); if(B.length > 60) break; }
}
//  各鄉鎮的風 → 0.12 度的格網（換時間才重算）。鄰站用高斯權重平均（約 50 公里），並記下鄰站風向一不一致
let GR = null, VN = 0;
function grid(N){
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for(const n of N){ a = Math.min(a, n.lng); c = Math.max(c, n.lng); b = Math.min(b, n.lat); d = Math.max(d, n.lat); } a -= 1.25; b -= 1.25; c += 1.25; d += 1.25; const s = .12, nx = Math.ceil((c - a) / s) + 1, ny = Math.ceil((d - b) / s) + 1, F = new Float32Array(nx * ny * 5);
  const E = N.map(n=>{ const r = (n.wd + 180) * Math.PI / 180; return [n.lng, n.lat, Math.sin(r) * n.ws, -Math.cos(r) * n.ws, n.ws]; });
  for(let j = 0; j < ny; j++) for(let i = 0; i < nx; i++){ const x = a + i * s, y = b + j * s; let w = 0, u = 0, v = 0, m = 0, near = 9; for(const e of E){ const q = (e[0] - x) ** 2 + (e[1] - y) ** 2; if(q < near) near = q; if(q > 1.44) continue; const k = Math.exp(-q / .405); w += k; u += k * e[2]; v += k * e[3]; m += k * e[4]; } const o = (j * nx + i) * 5; if(w){ F[o] = u / w; F[o + 1] = v / w; F[o + 2] = m / w; } F[o + 3] = Math.sqrt(near); F[o + 4] = w ? 1 : 0; }
  return {a, b, s, nx, ny, F};
}
function at(x, y){ const G = GR, X = (x2lng(x) - G.a) / G.s, Y = (y2lat(y) - G.b) / G.s; if(X < 0 || Y < 0 || X >= G.nx - 1 || Y >= G.ny - 1) return null; const i = X | 0, j = Y | 0, f = X - i, h = Y - j, o = (j * G.nx + i) * 5, F = G.F, q = G.nx * 5; const R = [0, 1, 2, 3].map(k=>(F[o + k] * (1 - f) + F[o + 5 + k] * f) * (1 - h) + (F[o + q + k] * (1 - f) + F[o + q + 5 + k] * f) * h); return R; }
//  每顆粒子跟著附近抽到的一個鄉鎮走，再依鄰站一致的程度混進平均風：風向一致就走整齊的流線，不一致就照實分開，不會平均出假的旋渦
function pick(x, y, N){ const X = x2lng(x), Y = y2lat(y); let t = 0; const C = []; for(const n of N){ const d = (n.lng - X) ** 2 + (n.lat - Y) ** 2; if(d > 1.44) continue; const w = Math.exp(-d / .405); t += w; C.push([n, w]); } if(!C.length) return null; let r = Math.random() * t; for(const [n, w] of C){ r -= w; if(r <= 0) return n; } return C[C.length - 1][0]; }
//  o：pxPerFrame(緯度, W) → 每秒 1 公尺的風每格走幾個像素、count、life、nodes…（沿用 index.html 的 WF_ 設定）
Flow.wind = o=>{
  const f = new Flow({id:'wf-canvas', z:650, ...o, look:()=>LINE, over:(g, V)=>{ ringDraw(g, V); tags(g, V); }, hold:()=>!!window._wfManual, hide:V=>V.W > 256 * 2 ** 13.4,      // 放大到街道時不畫：資料只到鄉鎮，畫在建物上反而誤導
    vel(x, y, p, V){ const N = window._wfNodes; if(!GR || !N.length) return null; if(!p.q) p.q = pick(x, y, N); const A = at(x, y), n = p.q; if(!A || !n || A[3] > 1.2) return null; const r = (n.wd + 180) * Math.PI / 180, m = Math.hypot(A[0], A[1]), co = A[2] > 0 ? Math.min(1, m / A[2]) : 0, k = .25 + .75 * co; let u = Math.sin(r) * (1 - k), v = -Math.cos(r) * (1 - k); if(m > 1e-6){ u += A[0] / m * k; v += A[1] / m * k; } const ws = n.ws * (1 - co) + m * co, l = Math.hypot(u, v) || 1e-6, px = o.speed(ws, V); return [u / l * px, v / l * px, ws, Math.max(0, Math.min(1, (1.2 - A[3]) / .5))]; }});
  return f;
};
//  等值線：在目前看得到的範圍取樣（約每 14 個像素一點），所以放多大都是平滑的線。val(經度, 緯度) → 數值；回傳 {門檻:[x1, y1, x2, y2, …]}（地理位置）
Flow.contour = (val, ticks)=>{
  const V = view(), C = []; for(const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1], [.5, .02], [.5, .5]]) for(const dy of [0, .15, .3, .5]){ const c = V.from(x * V.w, Math.min(1, y + (y < .5 ? dy : 0)) * V.h); if(c){ C.push(c); break; } } if(C.length < 3) return {};
  let a = Math.min(...C.map(c=>c[0])), c = Math.max(...C.map(c=>c[0])), b = Math.min(...C.map(c=>c[1])), d = Math.max(...C.map(c=>c[1])); const m = .12; [a, c] = [a - (c - a) * m, c + (c - a) * m]; [b, d] = [Math.max(.3, b - (d - b) * m), Math.min(.6, d + (d - b) * m)]; if(c - a > .16){ a = Math.max(a, lng2x(100)); c = Math.min(c, lng2x(150)); }
  const nx = Math.max(12, Math.min(150, Math.round((c - a) * V.W / 14))), ny = Math.max(12, Math.min(110, Math.round((d - b) * V.W / 14))), sx = (c - a) / nx, sy = (d - b) / ny, G = []; for(let j = 0; j <= ny; j++){ const la = y2lat(b + j * sy); for(let i = 0; i <= nx; i++) G.push(val(x2lng(a + i * sx), la)); }
  const R = {}; for(const t of ticks){ const S = R[t] = []; for(let j = 0; j < ny; j++) for(let i = 0; i < nx; i++){ const o = j * (nx + 1) + i, p = [G[o], G[o + 1], G[o + nx + 2], G[o + nx + 1]]; if(p.some(v=>v == null)) continue; const q = [[0, 0], [1, 0], [1, 1], [0, 1]], E = []; for(let k = 0; k < 4; k++){ const n = (k + 1) % 4, u = p[k], v = p[n]; if((u >= t) === (v >= t)) continue; const f = (t - u) / (v - u); E.push(a + (i + q[k][0] + (q[n][0] - q[k][0]) * f) * sx, b + (j + q[k][1] + (q[n][1] - q[k][1]) * f) * sy); } if(E.length === 4) S.push(...E); else if(E.length === 8) S.push(...E.slice(0, 4), ...E.slice(4)); } } return R;
};
//  換到別的時間、風向轉了很多時重新撒：舊的尾巴接著新的風向走，會折成「く」字形，看起來像風在那裡急轉彎。播放時一小步一小步變的不用
Flow.windField = N=>{
  const o = GR; GR = N && N.length > 2 ? grid(N) : null; if(N) N._v = ++VN; if(el) Flow.windKey(el); let t = 0, n = 0;
  if(o && GR && o.nx === GR.nx && o.ny === GR.ny) for(let i = 0; i < GR.F.length; i += 5 * 7){ const a = o.F, b = GR.F; if(!a[i + 4] || !b[i + 4]) continue; const l = Math.hypot(a[i], a[i + 1]) * Math.hypot(b[i], b[i + 1]); if(l < 1e-3) continue; t += Math.acos(Math.max(-1, Math.min(1, (a[i] * b[i] + a[i + 1] * b[i + 1]) / l))); n++; }
  const turn = n && t / n > .35; for(const f of all){ f.still = false; if(turn && f.id === 'wf-canvas') for(const p of f.P){ p.x = null; p.wait = 0; p.a = Math.random() * f.life; } }
};
//  圖例：目前全臺幾級到幾級、哪裡最強，地圖上的箭頭與數字是什麼；滑鼠移到（手機點到）哪裡就換成那裡的風
const DIR = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'], say = n=>{ const b = _wsToBf(n.ws); return b < 1 ? '無風' : `${DIR[Math.round((n.wd % 360) / 45) % 8]}風 <b>${b} 級</b>`; }, nm = n=>n.key.replace(/^(..[縣市])/, '$1 ');
let HERE = null, el = null;
Flow.windKey = e=>{ el = e; if(!e) return; const N = (window._wfNodes || []).filter(n=>n.ws >= 0); if(!N.length){ e.innerHTML = ''; return; } let a = 99, b = N[0]; for(const n of N){ a = Math.min(a, _wsToBf(n.ws)); if(n.ws > b.ws) b = n; } const m = _wsToBf(b.ws), h = HERE && N.find(n=>n.key === HERE), R = RING.filter(r=>m >= r[0]).map(r=>r[0]);
  e.innerHTML = `<div class="wk"><span>${h ? `${nm(h)}　${say(h)}` : `風力　全臺 <b>${a === m ? m : `${a}–${m}`} 級</b>　最強 ${nm(b)}`}</span><span class="wr">${Math.log2(view().W / 256) < FAR_Z ? '海上標示：各縣市最強的風' : '地圖標示：各鄉鎮市區的風'}，數字是級數</span>${R.length ? `<span class="wr"><svg width="26" height="8" aria-hidden="true"><path d="M0 4H26" stroke="currentColor" stroke-width="2" stroke-dasharray="7 4"/></svg>${R.join('、')} 級以上的範圍</span>` : ''}</div>`; };
Flow.windHere = (x, y)=>{ if(!el || !window._wfNodes || typeof _townAtLatLng !== 'function') return; const c = view().from(x, y), t = c && _townAtLatLng(y2lat(c[1]), x2lng(c[0])), k = t ? (t.county || '') + (t.township || '') : null; if(k !== HERE){ HERE = k; Flow.windKey(el); } };
{ let far = null; const zm = ()=>{ if(!el) return; const f = Math.log2(view().W / 256) < FAR_Z; if(f !== far){ far = f; Flow.windKey(el); } }; const bz = ()=>typeof map === 'undefined' || !map.on ? setTimeout(bz, 400) : map.on('zoomend moveend', zm); bz(); }
{ let q = 0; const on = e=>{ if(!el || q) return; const r = map.getContainer().getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; q = setTimeout(()=>{ q = 0; Flow.windHere(x, y); }, 70); }; const bind = ()=>{ if(typeof map === 'undefined' || !map.getContainer) return setTimeout(bind, 400); const c = map.getContainer(); c.addEventListener('pointermove', on, {passive:true}); c.addEventListener('pointerdown', on, {passive:true}); c.addEventListener('pointerleave', e=>{ if(e.pointerType === 'mouse' && HERE){ HERE = null; Flow.windKey(el); } }); }; bind(); }
Flow.windLook = windLook;
})();
