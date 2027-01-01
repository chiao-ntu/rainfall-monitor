/* 短時監測（按「短時監測」才載入；水氣也在這裡，2026-12-30 起不再另外放一個入口）：雷達降雨過去 3 小時到未來 3 小時、雲頂溫度（臺灣周邊、西北太平洋；颱風接近時 2.5 分鐘一張）與快速發展的雲、整層水氣通量、迎風坡抬升、水氣剖面
   資料由 nowcast.py、vapor.py 產生，放在 live 分支的 now/，每 10 分鐘更新；前端只負責把成品畫出來。
   水氣的畫法和雨分開：雨是一塊一塊的彩色，水氣是同一個青色調、愈強愈亮，加上會流動的寬光帶（畫法與依據見 flow.js、vapor.py）。
   看水氣時地面風場先收起來，兩種流動同時畫會分不出是哪一種。 */
(function(){
'use strict';
const LIVE = (()=>{ const h = location.hostname, m = /^([\w-]+)\.github\.io$/.exec(h), r = location.pathname.split('/')[1]; return window.FORMOSA_LIVE || (m && r ? `https://raw.githubusercontent.com/${m[1]}/${r}/live/now/` : /^(|localhost|127\..*)$/.test(location.hostname) ? 'https://raw.githubusercontent.com/chiao-ntu/rainfall-monitor/live/now/' : 'live/now/'); })();      // 最後一種：搬到 Cloudflare 之後（cloud/worker.js）
const T8 = s=>new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10) - 8, +(s.slice(10, 12) || 0))), p2 = n=>('0' + n).slice(-2);
const loc = d=>new Date(d.getTime() + 8 * 3600e3), hm = d=>{ d = loc(d); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; }, md = d=>{ d = loc(d); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
const S = {on:false, k:'rain', i:0, play:false, meta:null, F:[], img:new Map(), bmp:new Map(), ov:{}, fast:false, ci:null, sec:null, pick:null, tm:0};
const NAME = {rain:'降雨', cloud:'雲頂溫度', ivt:'水氣'}, moist = ()=>S.k === 'ivt' || S.k === 'up';      // 看未來幾小時的雨：已經在下的（雷達）、快要下的（雲頂）、還會不會繼續下（水氣從哪裡來、哪一面山坡接到）
const get = (f, t)=>fetch(`${LIVE}${f}?v=${t || Math.floor(Date.now() / 3e5)}`).then(r=>{ if(!r.ok) throw new Error(`${f} HTTP ${r.status}`); return r; });
const gunz = async b=>new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
//  圖檔留著原檔，要畫的時候才解開，解開的只留最近 6 張（一張就要 3 MB 記憶體）
const blob = (f, t)=>{ const k = f + t; let p = S.img.get(k); if(!p){ p = get(f, t).then(r=>r.blob()); S.img.set(k, p); p.catch(()=>S.img.delete(k)); if(S.img.size > 140) S.img.delete(S.img.keys().next().value); } return p; };
const image = (f, t)=>{ const k = f + t; let p = S.bmp.get(k); if(p){ S.bmp.delete(k); S.bmp.set(k, p); return p; } p = blob(f, t).then(createImageBitmap); S.bmp.set(k, p); p.catch(()=>S.bmp.delete(k)); if(S.bmp.size > 6){ const [o, q] = S.bmp.entries().next().value; S.bmp.delete(o); q.then(b=>setTimeout(()=>b.close(), 1500), ()=>0); } return p; };
const bin = {}, cube = k=>bin[k] || (bin[k] = get(`x${k}.bin`, S.meta.vapor.init.slice(0, 13)).then(r=>r.arrayBuffer()).then(gunz).then(u=>{ const V = S.meta.vapor, [ay, ax] = V.arrow, n = ay * ax * 2, L = V.lev.length, N = V.nx * V.ny; return {a:new Int16Array(u.buffer.slice(0, n * 2)), q:u.subarray(n * 2, n * 2 + L * N), w:new Int8Array(u.buffer, n * 2 + L * N, 3 * L * N)}; }).catch(e=>{ delete bin[k]; throw e; }));
const arr = {}, wideArr = k=>arr[k] || (arr[k] = get(`a${k}.bin`, S.meta.vapor.wide.init.slice(0, 13)).then(r=>r.arrayBuffer()).then(gunz).then(u=>new Int16Array(u.buffer)).catch(e=>{ delete arr[k]; throw e; }));
let ter = null; const land = ()=>ter || (ter = get('terrain.bin', 1).then(r=>r.arrayBuffer()).then(gunz).then(u=>new Int16Array(u.buffer)).catch(e=>{ ter = null; throw e; }));

//  把一張畫布貼在地圖上
const Canvas = L.ImageOverlay.extend({_initImage(){ const c = this._image = this._url; L.DomUtil.addClass(c, 'leaflet-image-layer'); if(this._zoomAnimated) L.DomUtil.addClass(c, 'leaflet-zoom-animated'); c.onselectstart = c.onmousemove = ()=>false; }});
//  n＝'far' 大範圍墊在下面、'near' 臺灣周邊疊在上面
function overlay(n, box, w, h){
  const k = `${box}|${w}|${h}`, o = S.ov[n]; if(o && o.k === k) return o; if(o) map.removeLayer(o.l); const c = document.createElement('canvas'); c.width = w; c.height = h;
  return S.ov[n] = {k, c, g:c.getContext('2d'), l:new Canvas(c, [[box[1], box[0]], [box[3], box[2]]], {pane:n === 'far' ? 'stFar' : 'stPane', zIndex:n === 'fast' ? 3 : 1, interactive:false}).addTo(map)};
}
const clear = n=>{ if(S.ov[n]){ map.removeLayer(S.ov[n].l); delete S.ov[n]; } };
const paint = (n, box, im, z, then)=>{ const w = im.width * z, h = im.height * z, o = overlay(n, box, w, h); o.g.clearRect(0, 0, w, h); o.g.imageSmoothingEnabled = true; o.g.drawImage(im, 0, 0, w, h); if(then) then(o.g, w, h); o.c._v = (o.c._v || 0) + 1; };
function frames(){
  const M = S.meta || {}, r = M.radar, s = M.sat, v = M.vapor && M.vapor.step && M.vapor; S.F = [];
  if(S.k === 'rain' && r){ S.F = r.past.map(k=>({t:T8(k), f:`r${k}.png`})); const t0 = +S.F[S.F.length - 1].t; for(let n = 0; n < r.fc; n++) S.F.push({t:new Date(t0 + (n + 1) * r.step * 6e4), f:`f${p2(n)}.png`, fc:n, d:(n + 1) * r.step}); S.i0 = r.past.length - 1; }
  else if(S.k === 'cloud' && s){ const far = s.wide || [], near = new Set(s.past);
    if(S.fast && s.fast){ const ks = [...new Set([...far, ...near])].sort(); S.F = s.fast.map(([k, b])=>({t:T8(k), g:`g${k}.webp`, gb:b, w:ks.filter(x=>x <= k).pop()})); S.F.forEach(f=>{ f.f = f.w && near.has(f.w) ? `s${f.w}.webp` : null; f.w = f.w && far.includes(f.w) ? `w${f.w}.webp` : null; }); }
    else S.F = [...new Set([...far, ...near])].sort().map(k=>({t:T8(k), f:near.has(k) ? `s${k}.webp` : null, w:far.includes(k) ? `w${k}.webp` : null})); S.i0 = S.F.length - 1; }
  else if(v){ const W = v.wide && v.wide.step ? new Map(v.wide.step.map(q=>[q[0], q])) : new Map(); S.F = v.step.map(([k, a, b])=>({t:T8(k), f:`${S.k === 'ivt' ? 'v' : 'u'}${k}.png`, k, a, b, w:S.k === 'ivt' && W.has(k) ? `i${k}.png` : null})); const n = S.F.findIndex(x=>+x.t >= Date.now() - 3 * 3600e3); S.i0 = Math.max(0, n); }
  S.i = Math.min(S.F.length - 1, Math.max(0, S.i0 || 0));
}
let seq = 0;
const ver = F=>S.k === 'ivt' || S.k === 'up' ? S.meta.vapor.init.slice(0, 13) : F.fc != null ? S.meta.radar.t : 1;
async function draw(){
  const F = S.F[S.i], M = S.meta, n = ++seq; label(); if(!F){ ['far', 'near', 'fast'].forEach(clear); marks(); stream(); return; }
  try{
    const V = M.vapor, X = V && V.wide, u = ver(F), box = S.k === 'rain' ? M.radar.box : S.k === 'cloud' ? M.sat.box : [V.box[0] - .025, V.box[1], V.box[2] + .025, V.box[3]];
    const [im, far, g, A, B] = await Promise.all([F.f && image(F.f, u), F.w && image(F.w, S.k === 'ivt' ? X.init.slice(0, 13) : 1).catch(()=>null), F.g && image(F.g, 1), S.k === 'ivt' && cube(F.k), S.k === 'ivt' && F.w && wideArr(F.k).catch(()=>null)]);
    if(n !== seq || !S.on) return; stream(S.k === 'ivt' && V, A, B, X);
    if(far) S.k === 'ivt' ? paint('far', [X.box[0] - .125, X.box[1], X.box[2] + .125, X.box[3]], far, 2, feather) : paint('far', M.sat.wbox, far, 1); else clear('far');
    if(im) paint('near', box, im, S.k === 'ivt' ? 2 : 1, S.k === 'ivt' && far && feather); else clear('near');
    if(g) paint('fast', F.gb, g, 1); else clear('fast');
  }catch(e){ console.warn('短時監測', e.message); }
  marks(); if(S.sec) section().catch(x=>console.warn('剖面', x.message)); const q = S.F[S.i + 1]; if(q && q.f && S.play) image(q.f, ver(q)).catch(()=>0);
}
//  臺灣附近的細網格疊在大範圍上面：邊緣約 0.5 度慢慢淡出，才不會有一圈硬邊
function feather(g, w, h){ g.globalCompositeOperation = 'destination-out'; const m = w * .09; for(const [x0, y0, x1, y1] of [[0, 0, m, 0], [w, 0, w - m, 0], [0, 0, 0, m], [0, h, 0, h - m]]){ const q = g.createLinearGradient(x0, y0, x1, y1); q.addColorStop(0, 'rgba(0,0,0,1)'); q.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = q; g.fillRect(0, 0, w, h); } g.globalCompositeOperation = 'source-over'; }
//  某一點的水氣通量 [往東, 往北]：臺灣附近用 3 公里模式、外面用 15 公里模式，交界處漸漸換過去
let VF = null, flow = null;
const bil = (a, [ny, nx], st, o, lo, la)=>{ const X = (lo - o[0]) / st, Y = (la - o[1]) / st; if(X < 0 || Y < 0 || X > nx - 1 || Y > ny - 1) return null; const i = Math.min(nx - 2, X | 0), j = Math.min(ny - 2, Y | 0), f = X - i, h = Y - j, p = j * nx + i, g = q=>(a[q] * (1 - f) + a[q + 1] * f) * (1 - h) + (a[q + nx] * (1 - f) + a[q + nx + 1] * f) * h; return [g(p), g(p + ny * nx)]; };
function ivtAt(lo, la){ if(!VF) return null; const {A, B, V, X} = VF, n = A && bil(A.a, V.arrow, .2, V.box, lo, la), f = B && bil(B, X.arrow, X.dx, X.box, lo, la); if(!n || !f) return n || f; const b = V.box, w = Math.max(0, Math.min(1, Math.min(lo - b[0], b[2] - lo, la - b[1], b[3] - la) / .5)); return [0, 1].map(k=>n[k] * w + f[k] * (1 - w)); }
function stream(V, A, B, X){
  if(!V || !window.Flow){ VF = null; if(flow){ flow.stop(); flow = null; } return; } VF = {A, B, V, X}; lines(); if(flow){ flow.still = false; return; }
  flow = new Flow({id:'vp-canvas', z:640, under:iso, moved:()=>lines(), life:170, nodes:28, every:2, bands:9, inertia:.2, count:(w, h)=>Math.max(50, Math.min(w < 760 ? 100 : 230, Math.round(w * h / 5400))), take:m=>Math.min(1, m / 420),      // 水氣愈多的地方光帶愈密、流得愈快；多少看底色和等值線上的數字，不看粗細
    vel(x, y){ const q = ivtAt(Flow.x2lng(x), Flow.y2lat(y)), m = q && Math.hypot(q[0], q[1]); if(!m || m < 60) return null; const k = (.35 + m / 1000 * 2.1) / m; return [q[0] * k, -q[1] * k, m, 1]; },
    look:m=>({w:2.6, a:.34 + .4 * Math.min(1, m / 600), c:m > 780 ? '9,70,82' : '232,255,250', taper:true})}).start();
}
//  250、500、750、1000 的等值線與數字
let ISO = {}, _it = 0; const TK = ()=>S.meta.vapor.tick || [250, 500, 750, 1000], lines = ()=>{ clearTimeout(_it); _it = setTimeout(()=>{ if(!VF) return; ISO = Flow.contour((lo, la)=>{ const q = ivtAt(lo, la); return q && Math.hypot(q[0], q[1]); }, TK()); if(flow) flow.still = false; }, 30); };
function iso(g, V){ g.lineCap = 'round'; g.font = '700 12px "Noto Sans TC",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; for(const t in ISO){ const A = ISO[t], hi = t >= 750; g.strokeStyle = hi ? 'rgba(8,62,73,.8)' : 'rgba(205,255,245,.8)'; g.lineWidth = 1.4; g.beginPath(); let L = null, best = 1e9; for(let i = 0; i < A.length; i += 4){ const p = V.to(A[i], A[i + 1]), q = V.to(A[i + 2], A[i + 3]); if(!p || !q) continue; g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); const d = Math.hypot(p[0] - V.w * .5, p[1] - V.h * .3); if(d < best && p[1] > 90 && p[1] < V.h * .66 && p[0] > V.w * .27 && p[0] < V.w * .7){ best = d; L = p; } } g.stroke();
    if(L){ g.lineWidth = 4; g.strokeStyle = hi ? 'rgba(225,250,225,.9)' : 'rgba(8,40,52,.85)'; g.strokeText(t, L[0], L[1]); g.fillStyle = hi ? '#083e49' : '#d9fff6'; g.fillText(t, L[0], L[1]); } } }
map.on('moveend', ()=>VF && lines());
const DIR = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'], grade = m=>m >= 1000 ? '很強' : m >= 750 ? '強' : m >= 500 ? '偏強' : m >= 250 ? '明顯' : '弱';
function point(e){ const el = document.getElementById('st-p'); if(!el) return; const q = S.on && S.k === 'ivt' && e && ivtAt(e.latlng.lng, e.latlng.lat), m = q && Math.hypot(q[0], q[1]); el.innerHTML = m ? `這裡 <b>${Math.round(m / 10) * 10}</b>（${grade(m)}），往${DIR[Math.round(Math.atan2(q[0], q[1]) / Math.PI * 4 + 8) % 8]}送` : ''; }
//  看水氣時地面風場先收起來，離開再放回去
function hold(v){ document.body.classList.toggle('st-vap', v); if(typeof _wfHold === 'undefined' || _wfHold === v) return; _wfHold = v; if(_windFieldOn) _wfStart(); }
function marks(){                                             // 正在快速往上長的雲
  if(S.ci){ map.removeLayer(S.ci); S.ci = null; } const L0 = S.meta && S.meta.sat && S.meta.sat.ci; if(!S.on || !L0 || !(S.k === 'cloud' || S.k === 'rain') || S.i < S.i0) return;
  S.ci = L.layerGroup(L0.map(([x, y, d, t])=>L.marker([y, x], {pane:'stMark', icon:L.divIcon({className:'st-ci', iconSize:[18, 18], html:'<svg viewBox="0 0 18 18"><path d="M9 2l6.500 12h-13z" fill="#ff3d7f" stroke="#fff" stroke-width="1.600"/></svg>'})}).bindTooltip(`<b>對流正在快速發展</b><br>雲頂 ${t} 度，15 分鐘降了 ${Math.round(d)} 度${d >= 8 ? '（很快）' : ''}<br>雷達可能還看不到，但之後半小時內可能出現短延時強降雨`, {sticky:true}))).addTo(map);
}

// ── 控制列 ─────────────────────────────────
function ui(){
  if(document.getElementById('st-bar')) return; const st = document.createElement('style');
  st.textContent = `#st-bar{position:relative;padding:9px 14px 9px;color:#e3eef8;font-size:13px;cursor:default}

#st-bar .r{display:flex;align-items:center;gap:7px;flex-wrap:wrap}#st-play{width:42px;height:42px;border-radius:50%!important;padding:0!important;color:#fff!important;background:#1b6fa8!important;font-size:16px!important}#st-r{flex:1;min-width:110px;accent-color:#5bb8e6;margin:0}
#st-t{min-width:9.5em;text-align:right;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.25}#st-t small{display:block;font-weight:400;color:#a9c6dc;font-size:11.500px}#st-t.fc{color:#ffd08a}#st-k{display:flex;font-size:10.500px;color:#a9c6dc;margin:7px 0 0;gap:0}#st-k span{flex:1;text-align:left}#st-k i{display:block;height:7px;margin-bottom:1px}#st-k .vk{position:relative;flex:1;height:24px}#st-k .vk i{height:9px;border-radius:5px}#st-k .vk span{position:absolute;top:11px;transform:translateX(-50%);white-space:nowrap;font-size:11px}#st-k .vu{flex:0 0 auto;padding-left:10px;align-self:flex-end}#st-p{margin-left:auto;font-size:12.500px;color:#cfeee6;white-space:nowrap}#st-p b{color:#fff;font-size:14px}
#st-x{width:30px;height:30px;padding:0!important;font-size:17px!important;line-height:1!important;border:0!important;background:none!important}#st-n{font-size:11.500px;color:#8ba7bd;margin-top:4px;line-height:1.45}
.st-ci svg{width:18px;height:18px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.5));animation:stp 1.5s ease-in-out infinite}@keyframes stp{50%{transform:translateY(-3px)}}@media (prefers-reduced-motion:reduce){.st-ci svg{animation:none}}
body.st-on #colorbar{display:none!important}
body.st-on .leaflet-overlay-pane canvas{filter:drop-shadow(0 0 1px #000) drop-shadow(0 0 1px #000)}body.st-vap .leaflet-overlay-pane canvas{filter:drop-shadow(0 0 1px #04222b)}body.st-vap .town-tip{display:none!important}
#st-sec{position:absolute;left:calc(var(--L,8px) + 54px);top:70px;z-index:1210;padding:9px 12px;color:#e3eef8;font-size:12px;width:min(560px,calc(100% - var(--L,0px) - var(--R,0px) - 80px))}#st-sec canvas{width:100%;display:block;margin-top:5px}#st-sec button{float:right;background:none;border:0!important;padding:0 4px!important;color:#a9c6dc;font-size:17px;line-height:1;cursor:pointer}
@media (max-width:1000px){#st-k .vk span:nth-of-type(5){display:none}#st-sec{left:8px;width:calc(100% - 16px);top:6px}#st-bar{padding:8px 10px 7px}#st-n{display:none}}`; document.head.appendChild(st);
  for(const [n, z] of [['stFar', 397], ['stPane', 398], ['stLine', 399], ['stMark', 620]]) if(!map.getPane(n)){ map.createPane(n); map.getPane(n).style.zIndex = z; } map.getPane('stPane').style.pointerEvents = map.getPane('stFar').style.pointerEvents = 'none'; map.getPane('stLine').style.pointerEvents = 'none'; map.on('zoomend', far);
  const b = document.createElement('div'); b.id = 'st-bar'; b.className = 'pn'; b.innerHTML = `<div class="r"><button id="st-play" aria-label="播放">▶</button><input id="st-r" type="range" min="0" max="1" step="1" aria-label="時間"><div id="st-t"></div><button id="st-x" aria-label="關閉">×</button></div><div id="st-k"></div><div class="r" style="margin-top:7px"><span class="seg" role="group" aria-label="看什麼">${Object.keys(NAME).map(k=>`<button data-k="${k}">${NAME[k]}</button>`).join('')}</span><button id="st-fast" style="display:none" aria-pressed="false">颱風加密 2.5 分鐘</button><button id="st-up" style="display:none" aria-pressed="false">哪一側是迎風坡</button><button id="st-line" style="display:none">拉一條線看剖面</button><span class="seg" role="group" aria-label="範圍" style="margin-left:auto"><button data-z="tw">臺灣</button><button data-z="sea">西北太平洋</button></span></div><div class="r" style="flex-wrap:nowrap;align-items:baseline"><div id="st-n"></div><div id="st-p"></div></div>`; map.on('mousemove click', point); map.on('mouseout', ()=>point());
  dockEl().appendChild(b); L.DomEvent.disableClickPropagation(b); L.DomEvent.disableScrollPropagation(b); b.addEventListener('mousemove', e=>e.stopPropagation()); document.getElementById('st-fast').onclick = ()=>{ stop(); S.fast = !S.fast; document.getElementById('st-fast').setAttribute('aria-pressed', S.fast); frames(); draw(); };
  b.querySelectorAll('[data-z]').forEach(e=>e.onclick = ()=>zoom(e.dataset.z)); b.querySelectorAll('[data-k]').forEach(e=>e.onclick = ()=>layer(e.dataset.k)); document.getElementById('st-x').onclick = ()=>toggle(false); document.getElementById('st-line').onclick = pickLine; document.getElementById('st-up').onclick = ()=>layer(S.k === 'up' ? 'ivt' : 'up');
  document.getElementById('st-play').onclick = ()=>S.play ? stop() : play(); document.getElementById('st-r').oninput = e=>{ stop(); S.i = +e.target.value; draw(); };
}
//  西北太平洋：雲頂溫度與水氣通量看得到颱風、鋒面從哪裡來；雷達最遠只到東經 115–126.5、北緯 18–29
function zoom(z){ const M = S.meta || {}, r = M.radar && M.radar.box, B = z === 'tw' ? [[21.7, 119.4], [25.5, 122.4]] : S.k === 'rain' && r ? [[r[1], r[0]], [r[3], r[2]]] : S.k === 'cloud' && M.sat && M.sat.wbox ? [[6, 104], [38, 146]] : [[8, 107], [38, 143]]; const sn = map.options.zoomSnap; map.options.zoomSnap = .1; map.fitBounds(B, {padding:[4, 4]}); map.options.zoomSnap = sn; if(z !== 'tw') coast(); }
//  大範圍看得到海岸線，才知道雲和水氣在哪裡（第一次用到才載入）
let _cst = null; function coast(){ if(_cst) return; _cst = (typeof EAST_ASIA_GEO === 'object' && EAST_ASIA_GEO && EAST_ASIA_GEO.provinces ? Promise.resolve(EAST_ASIA_GEO) : fetch('east_asia_geo.json').then(r=>r.json())).then(d=>{ _cst = L.polyline(d.provinces.flatMap(p=>p.rings.filter(r=>r.length > 8).map(r=>[...r, r[0]])), {renderer:L.canvas({pane:'stLine', padding:.2}), interactive:false, color:'#ffe9a8', weight:.8, opacity:.7}); far(); }).catch(e=>{ _cst = null; console.warn('短時監測 海岸線', e.message); }); }
function far(){ const z = map.getZoom() < 6.4; document.body.classList.toggle('st-far', S.on && z); if(S.on && z) coast(); if(!_cst || !_cst.addTo) return; if(S.on && z){ if(!map.hasLayer(_cst)) _cst.addTo(map); } else map.removeLayer(_cst); }
function key(){                                               // 色階
  const M = S.meta || {}, el = document.getElementById('st-k'); let c = [], t = [], u = '';
  if(S.k === 'rain' && M.radar){ c = M.radar.col; t = M.radar.rate; u = '毫米／小時'; } else if(S.k === 'cloud'){ c = ['a5afba', 'cdd4dc', 'f5f7fa', '6fb0ff', '286ee6', '1eaa3c', 'ffd700', 'e11e1e', 'aa1eaa']; t = [0, -15, -25, -32, -40, -50, -60, -70, -80]; u = '雲頂溫度（度）'; }
  else if(M.vapor && M.vapor.ivt){ c = S.k === 'ivt' ? M.vapor.icol : M.vapor.ucol; t = S.k === 'ivt' ? M.vapor.ivt : M.vapor.up; u = S.k === 'ivt' ? 'kg/(m·s)' : '毫米／小時（上限）'; }
  if(S.k === 'ivt' && M.vapor && M.vapor.tick){ const T = M.vapor.ivt, hi = T[T.length - 1]; el.innerHTML = `<div class="vk"><i style="background:linear-gradient(90deg,${c.map((x, i)=>`#${x} ${(T[i] / hi * 100).toFixed(1)}%`).join()})"></i>${[[0, '0'], [250, '250 明顯'], [500, '500'], [750, '750 強'], [1000, '1000'], [hi, hi + ' 以上']].map(([v, q])=>`<span style="left:${v / hi * 100}%${v ? v === hi ? ';transform:translateX(-100%)' : '' : ';transform:none'}">${q}</span>`).join('')}</div><span class="vu">kg/(m·s)</span>`; return; }
  el.innerHTML = c.map((x, i)=>`<span><i style="background:#${x}"></i>${t[i]}</span>`).join('') + (u ? `<span style="flex:0 0 auto;padding-left:7px;align-self:flex-end">${u}</span>` : '');
}
function label(){
  const F = S.F[S.i], M = S.meta || {}, e = document.getElementById('st-t'), r = document.getElementById('st-r'); if(!e) return; r.max = Math.max(0, S.F.length - 1); r.value = S.i; e.className = F && (F.fc != null || F.k) ? 'fc' : '';
  const old = F && F.fc == null && !F.k && S.i === S.F.length - 1 && Date.now() - F.t > 45 * 6e4;
  e.innerHTML = !F ? '—' : F.fc != null ? `${hm(F.t)}<small>外延 ${F.d < 60 ? `${F.d} 分鐘後` : `${Math.floor(F.d / 60)} 小時${F.d % 60 ? ` ${F.d % 60} 分` : ''}後`}</small>` : F.k ? `${md(F.t)} ${hm(F.t)}<small>氣象署 WRF 預報</small>` : `${hm(F.t)}<small>${old ? `${md(F.t)} 觀測，資料停在這裡` : '觀測'}</small>`;
  document.getElementById('st-n').textContent = !S.meta ? '' : S.k === 'rain' ? (!M.radar ? '還沒有雷達資料' : M.radar.warm ? '剛開始累積回波，約 30 分鐘後開始外延' : !M.radar.fc ? '現在沒有明顯降雨，不外延' : '外延約 2 小時內比較可靠；新生對流要看粉紅色三角形') : S.k === 'cloud' ? '顏色愈往紅、紫，雲頂愈高、對流愈強。粉紅色三角形是 20 分鐘內雲頂快速變冷的地方，通常比雷達強回波早；按「西北太平洋」看颱風和鋒面從哪裡來' : !(M.vapor && M.vapor.step) ? '還沒有水氣資料' : S.k === 'ivt' ? `光帶往水氣送過去的方向流，愈亮、愈密水氣愈多，線上的數字就是大小；與山脈正交的迎風坡降雨潛勢最高${F && F.a ? `。這時陸地上最大 ${Math.round(F.a / 10) * 10}` : ''}` : '水氣受地形舉升、全部凝結成雨時的上限，用來看哪一側迎風坡的降雨潛勢較高，不是雨量預報';
}
function layer(k){ stop(); S.k = k; document.querySelectorAll('#st-bar [data-k]').forEach(e=>e.setAttribute('aria-pressed', e.dataset.k === (k === 'up' ? 'ivt' : k))); const up = document.getElementById('st-up'); up.style.display = document.getElementById('st-line').style.display = moist() ? '' : 'none'; up.setAttribute('aria-pressed', k === 'up'); document.getElementById('st-fast').style.display = k === 'cloud' && S.meta && S.meta.sat && S.meta.sat.fast ? '' : 'none'; if(k !== 'cloud') S.fast = false; document.querySelector('#st-bar [data-z=sea]').textContent = k === 'rain' ? '雷達全圖' : '西北太平洋'; if(k !== 'ivt' && k !== 'up') closeSec(); hold(S.on && k === 'ivt'); lit(); point(); frames(); key(); draw(); }
const lit = ()=>{ const b = document.getElementById('bShort'); if(b) b.classList.toggle('on', S.on); };
function play(){ if(S.F.length < 2) return; S.play = true; document.getElementById('st-play').textContent = '❚❚'; if(S.i >= S.F.length - 1) S.i = -1; const step = ()=>{ if(!S.play) return; S.i = S.i + 1; if(S.i >= S.F.length) S.i = 0; draw(); S.tm = setTimeout(step, S.i === S.F.length - 1 ? 1500 : S.k === 'ivt' || S.k === 'up' ? 1100 : S.fast ? 170 : 300); }; S.F.forEach(f=>[f.f, f.g, S.k === 'cloud' && f.w].forEach(q=>q && blob(q, ver(f)).catch(()=>0))); step(); }
function stop(){ S.play = false; clearTimeout(S.tm); const b = document.getElementById('st-play'); if(b) b.textContent = '▶'; }

// ── 剖面 ─────────────────────────────────
function pickLine(){ stop(); S.pick = []; const c = map.getContainer(); c.style.cursor = 'crosshair'; document.getElementById('st-n').textContent = '在地圖上點起點，再點終點'; unpick(); let d = null; const dn = e=>{ d = [e.clientX, e.clientY]; };
  const ck = e=>{ if(e.target.closest('#st-bar,#st-sec,.leaflet-control,.pn')) return; e.stopPropagation(); e.preventDefault(); if(d && Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 6) return; const p = map.mouseEventToLatLng(e); S.pick.push([p.lng, p.lat]); if(S.pick.length === 1){ document.getElementById('st-n').textContent = '再點終點'; return; } S.sec = S.pick; unpick(); label(); section().catch(x=>console.warn('剖面', x.message)); };      // 在捕捉階段攔下來，不會選到鄉鎮
  c.addEventListener('mousedown', dn, true); c.addEventListener('click', ck, true); S.un = ()=>{ c.removeEventListener('mousedown', dn, true); c.removeEventListener('click', ck, true); }; }
function unpick(){ if(S.un) S.un(); S.un = null; if(S.sec) S.pick = null; map.getContainer().style.cursor = S.pick ? 'crosshair' : ''; }
function closeSec(){ S.sec = S.pick = null; unpick(); if(S.ln){ map.removeLayer(S.ln); S.ln = null; } const e = document.getElementById('st-sec'); if(e) e.remove(); }
const QCOL = [[0, 7, 20, 33], [40, 9, 36, 52], [90, 11, 56, 75], [180, 14, 90, 112], [280, 22, 128, 146], [390, 48, 170, 174], [500, 104, 212, 200]];      // 最強也只到中等亮度：水氣多的時候整張圖才不會變成一片白
const shade = v=>{ for(let i = 1; i < QCOL.length; i++) if(v <= QCOL[i][0]){ const a = QCOL[i - 1], b = QCOL[i], t = (v - a[0]) / (b[0] - a[0]); return [1, 2, 3].map(k=>a[k] + (b[k] - a[k]) * t); } return QCOL[QCOL.length - 1].slice(1); };
async function section(){
  const F = S.F[S.i], V = S.meta.vapor; if(!F || !F.k || !S.sec) return; const [A, B] = S.sec, D = await cube(F.k), H = await land(); if(!S.sec) return;
  if(S.ln) map.removeLayer(S.ln); S.ln = L.layerGroup([L.polyline([[A[1], A[0]], [B[1], B[0]]], {color:'#fff', weight:5, pane:'stMark', interactive:false}), L.polyline([[A[1], A[0]], [B[1], B[0]]], {color:'#e8432e', weight:2.5, pane:'stMark', interactive:false}), ...[['起', A], ['終', B]].map(([t, p])=>L.marker([p[1], p[0]], {pane:'stMark', interactive:false, icon:L.divIcon({className:'', iconSize:[20, 20], html:`<div style="width:20px;height:20px;border-radius:50%;background:#e8432e;color:#fff;font:700 12px/20px sans-serif;text-align:center;border:1.5px solid #fff">${t}</div>`})}))]).addTo(map);
  let e = document.getElementById('st-sec'); if(!e){ e = document.createElement('div'); e.id = 'st-sec'; e.innerHTML = '<button aria-label="關閉剖面">×</button><span class="grip" style="color:#7f9db6">拖曳移動</span><canvas role="img"></canvas>'; e.className = 'pn'; (document.getElementById('main') || document.getElementById('map')).appendChild(e); L.DomEvent.disableClickPropagation(e); e.querySelector('button').onclick = closeSec; if(window.dragPanel) dragPanel(e, e.querySelector('.grip')); }
  const co = Math.cos((A[1] + B[1]) / 2 * Math.PI / 180), dx = (B[0] - A[0]) * 111.32 * co, dy = (B[1] - A[1]) * 110.9, km = Math.hypot(dx, dy) || 1, ex = dx / km, ey = dy / km;
  //  標題、座標、說明和底色全部畫在同一張圖裡：複製或另存出去，和在這裡看到的一樣（以前座標軸那一圈是透明的，貼到白底就看不到字）
  const cv = e.querySelector('canvas'), W = Math.round(Math.max(300, Math.min(540, e.clientWidth - 24))), dp = 2, F0 = '"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif', head = `水氣剖面　${md(F.t)} ${hm(F.t)}　${Math.round(km)} 公里`, g = cv.getContext('2d');
  g.font = `11.5px ${F0}`; const note = []; for(const t of ['顏色是水氣通量（比濕 × 風速），箭頭是沿線的風，垂直方向放大 15 倍；灰色是地形。', '資料：中央氣象署 WRF 3 公里模式預報']){ let l = ''; for(const c of t){ if(g.measureText(l + c).width > W - 16){ note.push(l); l = ''; } l += c; } note.push(l); }
  const y0 = 38, Hp = 208, y1 = y0 + Hp, Hh = y1 + 28 + note.length * 17; cv.width = W * dp; cv.height = Hh * dp; cv.setAttribute('aria-label', head); g.scale(dp, dp);
  g.fillStyle = '#071421'; g.fillRect(0, 0, W, Hh); g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillStyle = '#ffffff'; g.font = `700 14px ${F0}`; g.fillText(head, 8, 14); g.font = `11.5px ${F0}`; g.fillStyle = '#8ba7bd'; note.forEach((l, k)=>g.fillText(l, 8, y1 + 34 + k * 17)); const x0 = 34, x1 = W - 60, top = 9000, N = V.nx * V.ny, X = t=>x0 + (x1 - x0) * t, Y = z=>y1 - (y1 - y0) * z / top;
  const at = (a, o, t)=>{ const x = (A[0] + (B[0] - A[0]) * t - V.box[0]) / .05, y = (A[1] + (B[1] - A[1]) * t - V.box[1]) / .05; if(x < 0 || y < 0 || x > V.nx - 1 || y > V.ny - 1) return null; const i = Math.min(V.nx - 2, x | 0), j = Math.min(V.ny - 2, y | 0), f = x - i, q = y - j, p = o + j * V.nx + i; return (a[p] * (1 - f) + a[p + 1] * f) * (1 - q) + (a[p + V.nx] * (1 - f) + a[p + V.nx + 1] * f) * q; };
  const col = t=>V.z.map((z, k)=>{ const q = at(D.q, k * N, t); if(q == null) return null; return [q * .1, at(D.w, k * N, t) / 1.5, at(D.w, (7 + k) * N, t) / 1.5, at(D.w, (14 + k) * N, t) / 25]; });      // 比濕 g/kg、東西風、南北風、垂直速度 m/s
  const lev = (C, z)=>{ let k = 0; while(k < V.z.length - 2 && z > V.z[k + 1]) k++; const f = Math.max(0, Math.min(1, (z - V.z[k]) / (V.z[k + 1] - V.z[k]))); return C[k] && C[k + 1] ? C[k].map((v, n)=>v * (1 - f) + C[k + 1][n] * f) : null; };
  const n = 180, cw = (x1 - x0) / n + .6; for(let i = 0; i < n; i++){ const C = col((i + .5) / n); for(let z = 0; z < top; z += 150){ const v = lev(C, z + 75); if(!v) continue; const s = v[0] * Math.hypot(v[1], v[2]); g.fillStyle = `rgb(${shade(s).map(Math.round)})`; g.fillRect(X(i / n), Y(z + 150), cw, (y1 - y0) * 150 / top + .6); } }
  g.lineWidth = 1.2; const na = Math.max(9, Math.round((x1 - x0) / 24)); for(let i = 0; i < na; i++){ const t = (i + .5) / na, C = col(t); for(const z of [300, 1000, 1800, 2800, 4000, 5500, 7200]){ const v = lev(C, z); if(!v) continue; const a = (v[1] * ex + v[2] * ey) * .62, b = v[3] * .62 * 15, l = Math.hypot(a, b); if(l < 2) continue; const m = Math.min(1, 20 / l), x = X(t), y = Y(z), u = a * m, w = -b * m, k = Math.hypot(u, w); g.lineCap = 'round'; for(const [lw, st] of [[3.4, 'rgba(5,18,30,.7)'], [1.3, '#f2fffb']]){ g.lineWidth = lw; g.strokeStyle = st; g.beginPath(); g.moveTo(x - u / 2, y - w / 2); g.lineTo(x + u / 2, y + w / 2); g.stroke(); } g.fillStyle = '#f2fffb'; const c = u / k, d = w / k; g.beginPath(); g.moveTo(x + u / 2 + c * 2, y + w / 2 + d * 2); g.lineTo(x + u / 2 - c * 4 + d * 2.6, y + w / 2 - d * 4 - c * 2.6); g.lineTo(x + u / 2 - c * 4 - d * 2.6, y + w / 2 - d * 4 + c * 2.6); g.fill(); } }
  g.fillStyle = '#5b6670'; g.beginPath(); g.moveTo(x0, y1); for(let i = 0; i <= n; i++){ const h = at(H, 0, i / n); g.lineTo(X(i / n), Y(Math.max(0, h || 0))); } g.lineTo(x1, y1); g.fill();
  g.font = `11px ${F0}`; g.fillStyle = '#a9c6dc'; g.textAlign = 'right'; g.textBaseline = 'middle'; for(let z = 0; z <= 8000; z += 2000) g.fillText(z ? z / 1000 : '0', x0 - 5, Y(z)); g.textAlign = 'left'; g.fillText('公里', 6, y0 - 9); g.textBaseline = 'top'; g.textAlign = 'center'; const st = [5, 10, 20, 50, 100, 200, 500].find(v=>km / v * 34 < x1 - x0 - 30) || 1000; for(let k = 0; k <= km; k += st) g.fillText(k, X(k / km), y1 + 5); g.textAlign = 'right'; g.fillText('起', x0 - 6, y1 + 5); g.textAlign = 'left'; g.fillText('終', x1 + 4, y1 + 5);
  for(let i = 0; i < 100; i++){ g.fillStyle = `rgb(${shade(i * 5).map(Math.round)})`; g.fillRect(x1 + 16, y1 - (y1 - y0) * (i + 1) / 100, 9, (y1 - y0) / 100 + .6); } g.fillStyle = '#a9c6dc'; g.textBaseline = 'middle'; g.textAlign = 'right'; g.fillText('g/kg·m/s', W - 6, y0 - 9); g.textAlign = 'left'; for(const v of [0, 100, 200, 300, 400, 500]) g.fillText(v, x1 + 28, y1 - (y1 - y0) * v / 500 + (v ? v === 500 ? 5 : 0 : -4));
}

// ── 開關、更新、面板 ───────────────────────────
async function load(){ try{ const m = await (await get('meta.json', Math.floor(Date.now() / 12e4))).json(); const ch = !S.meta || m.at !== S.meta.at; S.meta = m; return ch; }catch(e){ console.warn('短時監測', e.message); return false; } }
async function toggle(v){
  S.on = v == null ? !S.on : v; lit(); ui(); document.getElementById('st-bar').style.display = S.on ? '' : 'none'; const tp = map.getPane('townPane'); if(tp) tp.style.opacity = S.on ? 0 : ''; document.body.classList.toggle('st-on', S.on);
  clearInterval(S.poll); far(); if(!S.on){ stop(); closeSec(); ['far', 'near', 'fast'].forEach(clear); marks(); stream(); hold(false); point(); return; }
  document.getElementById('st-n').textContent = '讀取中…'; await load(); if(!S.meta){ document.getElementById('st-n').style.display = 'block'; document.getElementById('st-n').textContent = '還沒有短時資料。第一次更新後約 30 分鐘開始有外延，之後每 10 分鐘更新。'; return; }
  layer(S.k); if(!secOpen.short && !moist()) toggleSec('short'); panel(); far(); S.poll = setInterval(async ()=>{ if(document.hidden || S.play || !await load()) return; const e = S.i === S.i0; frames(); if(!e) S.i = Math.min(S.i, S.F.length - 1); key(); draw(); panel(); }, 12e4);
}
const rg = ([a, b])=>b < 1 ? '—' : Math.round(a) >= Math.round(b) ? `${Math.round(b)}` : a < 1 ? `到 ${Math.round(b)}` : `${Math.round(a)}–${Math.round(b)}`;
async function panel(){
  const el = document.getElementById('body-short'); if(!el || !secOpen.short) return; if(!S.meta) await load(); const M = S.meta, r = M && M.radar; if(!r){ el.innerHTML = '<div style="font-size:12px;color:#8ab0cc">還沒有短時資料。第一次更新後約 30 分鐘開始有外延。</div>'; return; }
  const c = selected ? selected.county : typeof _pickedCounty === 'string' ? _pickedCounty : '', t = selected ? selected.county + selected.township : '', t0 = T8(r.past[r.past.length - 1]), H = [1, 2, 3].map(h=>hm(new Date(+t0 + h * 36e5)));
  const row = (n, v, b)=>`<tr${b ? ' style="color:#fff;font-weight:700"' : ''}><td style="padding:3px 0;text-align:left">${b ? n : `<a href="javascript:void 0" style="color:#7ec8ff;text-decoration:none" onclick="focusTownship('${n.slice(0, 3)}','${n.slice(3)}')">${c ? n.slice(3) : n}</a>`}</td>${v.map(x=>`<td style="text-align:right;color:${x[1] >= 40 ? '#ff8f8f' : x[1] >= 20 ? '#ffd08a' : 'inherit'}">${rg(x)}</td>`).join('')}</tr>`;
  const K = Object.entries(r.towns).filter(([k])=>k.startsWith(c)).sort((a, b)=>Math.max(...b[1].map(v=>v[1])) - Math.max(...a[1].map(v=>v[1]))).slice(0, 10), me = t && r.towns[t];
  let h = `<div style="font-size:11px;color:#8ab0cc;margin-bottom:4px">${md(t0)} ${hm(t0)} 的雷達，未來 3 小時每小時雨量（毫米）</div>`;
  if(!r.fc) h += `<div style="font-size:12px;color:#a9c2d6">${r.warm ? '剛開始累積回波，約 30 分鐘後開始外延。' : '現在沒有明顯降雨。'}</div>`;
  else if(!K.length) h += `<div style="font-size:12px;color:#a9c2d6">${c || '全臺'}未來 3 小時沒有明顯降雨。</div>`;
  else h += `<table style="width:100%;border-collapse:collapse;font-size:12px;color:#cfe4f5;font-variant-numeric:tabular-nums"><tr style="color:#8ab0cc;font-size:11px"><td style="text-align:left">到</td>${H.map(x=>`<td style="text-align:right">${x}</td>`).join('')}</tr>${t ? me ? row(t, me, 1) : `<tr><td colspan="4" style="text-align:left;color:#a9c2d6;padding:3px 0">${t}沒有明顯降雨</td></tr>` : ''}${K.filter(([k])=>k !== t).map(([k, v])=>row(k, v)).join('')}</table>`;
  const v = r.verify || {}, w = Object.keys(v); h += `<div style="font-size:10px;color:#5a7a95;margin-top:6px;line-height:1.5">前面是鄉鎮市區平均，後面是可能最大。${r.cwa ? '第 1 小時用氣象署的雷達降雨預報，' : ''}第 2、3 小時是回波外延，預報時效愈長、不確定性愈大。${w.length ? `<br>近三個月命中率（每小時 5 毫米以上，1 是全對）：${w.map(k=>`${k} 小時 ${v[k][0].toFixed(2)}（維持現在的雨 ${v[k][1].toFixed(2)}）`).join('、')}` : ''}</div>`;
  el.innerHTML = h;
}
window.Short = {toggle, panel, S, layer, draw, load, ivtAt};
})();
