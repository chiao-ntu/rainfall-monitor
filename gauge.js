/* 水位尺：點地圖上任何一點，看那裡的地面多高、水會淹到哪裡
   · 左邊是一比一的尺（1.7 公尺的人、一樓、二樓），右邊是這一點左右各 500 公尺的地面剖面，水畫在地面上；拉雨量時水位跟著升降
   · 3D 開著時，那一點立一根同樣比例的水位標尺（一格 0.5 公尺）和一個 1.7 公尺高的人
   · 深度：水利署淹水潛勢（rain-core.js，約 17 公尺一格）。地面高度：與 3D 地形同一份（內政部 20 公尺數值地形模型，dtm.bin） */
(function(){
'use strict';
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches, is3 = ()=>!!(window.View3D && View3D.V.on), Z = 14, FT = '"Noto Sans TC",sans-serif', {TS, N1, ZT} = FR, C = new Map(), N = 41, R = 500, mLat = 110900, mLng = la=>111320 * Math.cos(la * Math.PI / 180);
// ── 地面高度（公尺） ───────────────────────────
function dem(z, x, y){ const k = `${z}/${x}/${y}`; let p = C.get(k); if(!p){ p = (async()=>{ const im = await createImageBitmap(await DTM.get(z, x, y), {premultiplyAlpha:'none', colorSpaceConversion:'none'}), c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', {willReadFrequently:true}); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, 256, 256).data, A = new Float32Array(65536); for(let i = 0; i < 65536; i++) A[i] = Math.max(0, d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768); return A; })(); C.set(k, p); p.catch(()=>C.delete(k)); if(C.size > 30) C.delete(C.keys().next().value); } return p; }
async function ground(lo, la){ await DTM.ready; const z = DTM.z(Z), n = 2 ** z * 256, X = FR.lng2x(lo) * n - .5, Y = FR.lat2y(la) * n - .5, x = Math.floor(X), y = Math.floor(Y), fx = X - x, fy = Y - y, at = async(i, j)=>(await dem(z, i >> 8, j >> 8))[(j & 255) * 256 + (i & 255)], [a, b, c, d] = await Promise.all([at(x, y), at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)]); return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy; }
//  這個情境在這裡淹多深（公尺）；需要的圖磚先載好，之後每一格都直接查
const need = (lo, la)=>{ const X = Math.floor(FR.lng2x(lo) * TS * 2 ** ZT), Y = Math.floor(FR.lat2y(la) * TS * 2 ** ZT); const O = []; for(let j = -1; j <= 1; j++) for(let i = -1; i <= 1; i++) O.push([(X + i) >> 8, (Y + j) >> 8, ((Y + j) & 255) * TS + ((X + i) & 255)]); return O; };      // 周圍約 25 公尺，和卡片上「周圍會淹多深」同一個算法
const wetAt = (Q, T)=>{ let m = 0; for(const t of T) for(const q of Q){ const p = FR.tile(t.h, ZT, q[0], q[1]); if(p.v) m = Math.max(m, FR.depth(p.v, t.h, t.mm, q[2], N1)); } return m; };
const rains = tw=>{ if(!Rain.src() || !_haz.flood) return []; if(Rain.per()) return Rain.town(tw); const [h, mm] = Rain.sim(); return [{h, mm}]; };

// ── 卡片裡的圖 ──────────────────────────────
let cur = null;
async function mount(box, c, tw){
  stop(); const me = cur = {box, c, tw, d:0, D:null, sig:''}; let P; try{
    const A = [[1, 0], [0, 1], [.7071, .7071], [.7071, -.7071]].map(([u, v])=>Array.from({length:N}, (_, i)=>{ const s = (i / (N - 1) - .5) * 2 * R; return [c[0] + u * s / mLng(c[1]), c[1] + v * s / mLat]; })), G = await Promise.all(A.map(L=>Promise.all(L.map(p=>ground(...p))))), span = G.map(g=>Math.max(...g) - Math.min(...g)), k = span.indexOf(Math.max(...span)); P = {L:A[k], g:G[k], q:A[k].map(p=>need(...p)), way:[['西', '東'], ['南', '北'], ['西南', '東北'], ['西北', '東南']][k]}; }catch(e){ console.warn('地面高度', e.message); }
  if(cur !== me || !box.isConnected) return; if(!P){ box.hidden = true; return; } me.P = P; me.h = P.g[(N - 1) / 2]; me.q = need(...c); const cv = document.createElement('canvas'); cv.className = 'gg'; cv.setAttribute('role', 'img'); box.replaceChildren(cv); box.hidden = false; me.cv = cv; pole(me); tick();
}
function tick(){
  const m = cur; if(!m) return; if(!m.box.isConnected){ stop(); return; } m.raf = requestAnimationFrame(tick); const T = rains(m.tw), s = T.map(t=>t.h + '_' + Math.round(t.mm)).join() + m.cv.clientWidth + document.visibilityState; if(s !== m.sig){ m.sig = s; m.wait = 1; }
  if(m.wait){ const K = new Set(m.P.q.flat().map(q=>q[0] + '/' + q[1])); let ok = true; for(const t of T) for(const k of K){ const p = FR.tile(t.h, ZT, ...k.split('/').map(Number)); if(p.v === undefined) ok = false; } m.T = m.P.q.map(q=>wetAt(q, T)); m.t = wetAt(m.q, T); if(ok) m.wait = 0; m.go = 1; } if(!m.go) return;
  if(!m.D || CALM){ m.D = m.T.slice(); m.d = m.t; m.go = 0; } else{ let mv = 0; const f = (a, b)=>{ const d = b - a; if(Math.abs(d) < .004) return b; mv = 1; return a + d * .18; }; m.d = f(m.d, m.t); m.D = m.D.map((v, i)=>f(v, m.T[i])); m.go = mv; } draw(m); label(m);
}
function stop(){ if(cur){ cancelAnimationFrame(cur.raf); cur = null; } unpole(); }
const nice = v=>{ const p = 10 ** Math.floor(Math.log10(v)), m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }, T1 = d=>d < .05 ? '沒有淹水' : `水深約 ${d < 1 ? d.toFixed(1) : (Math.round(d * 2) / 2).toFixed(1).replace('.0', '')} 公尺`;
function draw(m){
  const cv = m.cv, w = cv.clientWidth || 340, h = 168, s = Math.min(2, devicePixelRatio || 1); if(cv.width !== Math.round(w * s)){ cv.width = Math.round(w * s); cv.height = h * s; } const g = cv.getContext('2d'); g.setTransform(s, 0, 0, s, 0, 0); g.clearRect(0, 0, w, h); g.textBaseline = 'middle'; const ink = '#22313f', sub = '#5b6b7a', top = Math.max(6.6, Math.ceil(m.d + 1)), B = h - 30, k = (B - 24) / top, W = Math.min(150, w * .4), y = v=>B - v * k, water = (a, b)=>{ const G = g.createLinearGradient(0, a, 0, b); G.addColorStop(0, 'rgba(61,139,214,.62)'); G.addColorStop(1, 'rgba(16,66,140,.78)'); return G; };
  //  左：一比一的尺
  g.fillStyle = '#e9eef2'; g.fillRect(58, y(6.6), W - 62, 6.6 * k); g.fillStyle = '#cfd9e1'; g.fillRect(58, y(3.3) - 1, W - 62, 2); g.fillStyle = '#b9c7d2'; for(const f of [0, 3.3]) for(let i = 0; i < 2; i++) g.fillRect(66 + i * (W - 78) / 2, y(f + 2.3), (W - 92) / 2, 1.1 * k); g.font = `11px ${FT}`; g.fillStyle = sub; g.textAlign = 'right'; g.fillText('一樓', W - 7, y(.45)); g.fillText('二樓', W - 7, y(3.75));
  g.fillStyle = '#34495b'; const px = 44; g.beginPath(); g.arc(px, y(1.58), .13 * k + .6, 0, 7); g.fill(); g.beginPath(); g.roundRect(px - .2 * k, y(1.42), .4 * k, .72 * k, .1 * k); g.fill(); g.fillRect(px - .17 * k, y(.75), .14 * k, .75 * k); g.fillRect(px + .03 * k, y(.75), .14 * k, .75 * k);
  if(m.d > .03){ g.fillStyle = water(y(m.d), B); g.fillRect(30, y(m.d), W - 30, m.d * k); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); for(let x = 30; x <= W; x += 3) g[x === 30 ? 'moveTo' : 'lineTo'](x, y(m.d) + Math.sin(x * .35 + performance.now() / 260) * 1.1); g.stroke(); }
  g.strokeStyle = '#8fa0af'; g.lineWidth = 1; for(let v = 0; v <= top; v += .5){ g.beginPath(); g.moveTo(30, y(v)); g.lineTo(v % 1 ? 26 : 22, y(v)); g.stroke(); if(v % 1 === 0){ g.fillStyle = sub; g.textAlign = 'right'; g.fillText(v, 19, y(v)); } } g.beginPath(); g.moveTo(30, y(top)); g.lineTo(30, B); g.stroke(); g.fillStyle = '#7d6a4f'; g.fillRect(30, B, W - 30, 3); g.font = `600 13px ${FT}`; g.textAlign = 'left'; g.fillStyle = m.d > .05 ? '#0f4f96' : sub; g.fillText(T1(m.d), 4, h - 12);
  //  右：地面剖面
  const L = W + 40, P = m.P.g, lo = Math.min(...P), hi = Math.max(...P.map((v, i)=>v + m.D[i])), st = nice(Math.max(2, hi - lo) / 3), a = Math.floor(lo / st) * st, b = Math.max(a + st * 2, Math.ceil(hi / st) * st), X = i=>L + i / (N - 1) * (w - L - 6), Y = v=>B - (v - a) / (b - a) * (B - 24); g.font = `11px ${FT}`; for(let v = a; v <= b + 1e-6; v += st){ g.strokeStyle = '#e1e8ee'; g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(w - 6, Y(v)); g.stroke(); g.fillStyle = sub; g.textAlign = 'right'; g.fillText(+v.toFixed(1), L - 5, Y(v)); } g.textAlign = 'left'; g.fillText('海拔（公尺）', L - 30, 9);
  if(m.D.some(v=>v > .03)){ g.beginPath(); m.D.forEach((v, i)=>g[i ? 'lineTo' : 'moveTo'](X(i), Y(P[i] + v))); for(let i = N - 1; i >= 0; i--) g.lineTo(X(i), Y(P[i])); g.closePath(); g.fillStyle = 'rgba(47,126,205,.72)'; g.fill(); } g.beginPath(); P.forEach((v, i)=>g[i ? 'lineTo' : 'moveTo'](X(i), Y(v))); g.strokeStyle = '#7d6a4f'; g.lineWidth = 2; g.stroke(); g.lineTo(X(N - 1), B); g.lineTo(L, B); g.closePath(); g.fillStyle = 'rgba(158,136,104,.3)'; g.fill();
  const q = (N - 1) / 2; g.fillStyle = '#d9402b'; g.beginPath(); g.moveTo(X(q), Y(P[q] + m.D[q]) - 3); g.lineTo(X(q) - 5, Y(P[q] + m.D[q]) - 12); g.lineTo(X(q) + 5, Y(P[q] + m.D[q]) - 12); g.closePath(); g.fill(); g.fillStyle = sub; g.textAlign = 'left'; g.fillText(`往${m.P.way[0]} 500 公尺`, L, h - 12); g.textAlign = 'right'; g.fillText(`往${m.P.way[1]} 500 公尺`, w - 6, h - 12); g.textAlign = 'center'; g.fillStyle = ink; g.font = `600 12px ${FT}`; g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.9)'; { const t = `地面 ${Math.round(m.h)} 公尺`, y1 = Math.max(22, Y(P[q] + m.D[q]) - 20); g.strokeText(t, X(q), y1); g.fillText(t, X(q), y1); }
  cv.setAttribute('aria-label', `地面海拔約 ${Math.round(m.h)} 公尺，${T1(m.d)}`); if(m.d > .03 && !CALM && Date.now() % 3 === 0) m.go = 1;
}

// ── 3D 的標尺 ───────────────────────────────
let mk = null; const sq = (c, dx, dy, w, d = w)=>{ const X = v=>c[0] + (dx + v) / mLng(c[1]), Y = v=>c[1] + (dy + v) / mLat; return [[[X(-w), Y(-d)], [X(w), Y(-d)], [X(w), Y(d)], [X(-w), Y(d)], [X(-w), Y(-d)]]]; };
function pole(m){
  if(!is3()) return; const gl = View3D.gl, F = [], f = (g, a, b, col)=>F.push({type:'Feature', properties:{a, b, c:col}, geometry:{type:'Polygon', coordinates:g}}); for(let i = 0; i < 12; i++) f(sq(m.c, 0, 0, .55), i * .5, i * .5 + .5, i % 2 ? '#ffffff' : '#e0382a'); f(sq(m.c, 1.5, 0, .26, .18), 0, .78, '#2c3e50'); f(sq(m.c, 1.5, 0, .32, .2), .78, 1.42, '#f2b134'); f(sq(m.c, 1.5, 0, .15, .15), 1.44, 1.7, '#f0c9a4');
  const d = {type:'FeatureCollection', features:F}; if(gl.getSource('gauge')) gl.getSource('gauge').setData(d); else{ gl.addSource('gauge', {type:'geojson', data:d}); gl.addLayer({id:'gauge', type:'fill-extrusion', source:'gauge', minzoom:14, paint:{'fill-extrusion-color':['get', 'c'], 'fill-extrusion-base':['*', ['get', 'a'], View3D.V.ex], 'fill-extrusion-height':['*', ['get', 'b'], View3D.V.ex], 'fill-extrusion-vertical-gradient':false}}, 'top'); }
  if(mk) map.removeLayer(mk); mk = L.marker([m.c[1], m.c[0]], {pane:'plPane', interactive:false, keyboard:false, icon:L.divIcon({className:'gg-l', iconSize:[0, 0], html:'<span></span>'})}).addTo(map); mk._v3h = 6.4; label(m);
}
function label(m){ if(!mk || !mk._icon) return; const e = mk._icon.firstChild, t = `${T1(m.d)}　海拔 ${Math.round(m.h)} 公尺`; if(e && e.textContent !== t) e.textContent = t; }
function unpole(){ if(mk){ map.removeLayer(mk); mk = null; } const gl = window.View3D && View3D.gl, s = gl && gl.getSource && gl.getSource('gauge'); if(s) s.setData({type:'FeatureCollection', features:[]}); }
const st = document.createElement('style'); st.textContent = `.gg{display:block;width:100%;height:168px;margin:2px 0 8px}.gg-l span{position:absolute;transform:translate(-50%,-100%);white-space:nowrap;background:rgba(7,24,42,.9);color:#fff;border:1px solid #6bc8ff;border-radius:13px;padding:5px 11px;font:600 13px/1.2 ${FT}}`; document.head.appendChild(st);
window.Gauge = {mount, stop, ground, get cur(){ return cur; }};
})();
