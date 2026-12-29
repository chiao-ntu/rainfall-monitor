/* 流線：地面風場與水氣通量共用的畫法（2D、3D 都用這一份）
   為什麼不再用顏色分風級：雨量、風、水氣同時出現時，三種都用「藍綠黃紅」就分不出誰是誰。
     Ware & Plumlee（2013, Information Visualization 12, 221）的作法是一種資料用一種視覺管道：顏色只留給一個量，風用會動的線表示。
     這裡照這個分工：雨量＝整塊的顏色、風＝會動的白色細線（愈粗愈強）、水氣＝發亮的青色底加上寬的光帶。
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
    const g = this.g, r = this.r; g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, V.w, V.h); g.lineJoin = 'round'; const hid = !!(this.hide && this.hide(V)); if(hid !== this.hid){ this.hid = hid; if(this.shown) this.shown(!hid); } if(hid) return; if(this.under) this.under(g, V);
    for(const p of this.P){ if(p.x == null || !p.tr.length) continue; const Q = [], T = p.tr; for(let i = 0; i <= T.length; i += 2){ const c = i < T.length ? V.to(T[i], T[i + 1]) : V.to(p.x, p.y); if(c) Q.push(c); } const n = Q.length; if(n < 2) continue;
      const L = this.look(p.m, p), al = L.a * (p.s == null ? 1 : p.s) * Math.min(1, p.a / 20, (this.life - p.a) / 60), per = Math.max(1, Math.ceil((n - 1) / this.bands)); if(al <= 0) continue;
      for(const cased of L.k ? [1, 0] : [0]) for(let b = 1; b < n; b += per){ const e = Math.min(n - 1, b + per - 1), f = e / (n - 1), q = Math.min(1, al * f * f * (cased ? .85 : 1)); if(q < .02) continue; g.strokeStyle = `rgba(${cased ? L.k : L.c},${q.toFixed(3)})`; g.lineWidth = L.w * (L.taper ? .3 + .7 * f : 1) + (cased ? 2 : 0); g.lineCap = e === n - 1 ? 'round' : 'butt'; g.beginPath(); g.moveTo(Q[b - 1][0], Q[b - 1][1]); for(let k = b; k <= e; k++) g.lineTo(Q[k][0], Q[k][1]); g.stroke(); }
      if(L.head || CALM){ const a = Q[n - 1]; let b = null; for(let k = n - 2; k >= 0; k--) if(Math.hypot(a[0] - Q[k][0], a[1] - Q[k][1]) > 3){ b = Q[k]; break; } if(b){ const d = Math.hypot(a[0] - b[0], a[1] - b[1]), c = (a[0] - b[0]) / d, s = (a[1] - b[1]) / d, z = 3.5 + L.w * 1.5; g.fillStyle = `rgba(${L.c},${al.toFixed(3)})`; if(L.k){ g.strokeStyle = `rgba(${L.k},${(al * .7).toFixed(3)})`; g.lineWidth = 1; } g.beginPath(); g.moveTo(a[0] + c * z, a[1] + s * z); g.lineTo(a[0] - c * z * .7 - s * z * .75, a[1] - s * z * .7 + c * z * .75); g.lineTo(a[0] - c * z * .7 + s * z * .75, a[1] - s * z * .7 - c * z * .75); g.closePath(); if(L.k) g.stroke(); g.fill(); } } }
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
//  風級 → 線的粗細；顏色一律白色加深色邊，疊在哪一種底色上都看得見，也不會和雨量的顏色混在一起
const WIND = [[4, 1.1, .62], [7, 1.7, .8], [10, 2.5, .92], [13, 3.5, 1], [99, 4.8, 1]], INK = '6,20,34';
const windLook = ws=>{ const b = _wsToBf(ws), i = WIND.findIndex(w=>b < w[0]), q = WIND[i < 0 ? 4 : i]; return {w:q[1], a:q[2], c:'255,255,255', k:INK, head:i >= 3 || i < 0}; };
//  各鄉鎮的風 → 0.12 度的格網（換時間才重算）。鄰站用高斯權重平均（約 50 公里），並記下鄰站風向一不一致
let GR = null;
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
  const f = new Flow({id:'wf-canvas', z:650, ...o, look:windLook, hold:()=>!!window._wfManual, hide:V=>V.W > 256 * 2 ** 13.4,      // 放大到街道時不畫：資料只到鄉鎮，畫在建物上反而誤導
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
Flow.windField = N=>{ GR = N && N.length > 2 ? grid(N) : null; for(const f of all) f.still = false; };
Flow.windKey = names=>`<div style="display:flex;align-items:center;gap:9px;white-space:nowrap"><b style="font-weight:700">風級</b>${WIND.map((w, i)=>`<span style="display:inline-flex;align-items:center;gap:4px"><i style="display:inline-block;width:20px;height:${w[1] + 1.8}px;border-radius:3px;background:#fff;border:.9px solid rgb(${INK});box-sizing:border-box;opacity:${w[2]}"></i><span>${names[i]}</span></span>`).join('')}</div>`;
Flow.windLook = windLook;
})();
