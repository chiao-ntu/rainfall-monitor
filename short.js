/* 短時監測（按「短時監測」才載入）：雷達降雨過去 1 小時到未來 3 小時、雲頂溫度與快速發展的雲、整層水氣通量、迎風坡抬升、水氣剖面
   資料由 nowcast.py、vapor.py 產生，放在 live 分支的 now/，每 10 分鐘更新；前端只負責把成品畫出來。 */
(function(){
'use strict';
const LIVE = (()=>{ const h = location.hostname, m = /^([\w-]+)\.github\.io$/.exec(h), r = location.pathname.split('/')[1]; return window.FORMOSA_LIVE || (m && r ? `https://raw.githubusercontent.com/${m[1]}/${r}/live/now/` : 'https://raw.githubusercontent.com/chiao-ntu/rainfall-monitor/live/now/'); })();
const T8 = s=>new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10) - 8, +(s.slice(10, 12) || 0))), p2 = n=>('0' + n).slice(-2);
const loc = d=>new Date(d.getTime() + 8 * 3600e3), hm = d=>{ d = loc(d); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; }, md = d=>{ d = loc(d); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
const S = {on:false, k:'rain', i:0, play:false, meta:null, F:[], img:{}, ov:null, ci:null, sec:null, pick:null, tm:0};
const NAME = {rain:'降雨', cloud:'雲頂溫度', ivt:'水氣通量', up:'迎風坡抬升'};
const get = (f, t)=>fetch(`${LIVE}${f}?v=${t || Math.floor(Date.now() / 3e5)}`).then(r=>{ if(!r.ok) throw new Error(`${f} HTTP ${r.status}`); return r; });
const gunz = async b=>new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
const image = (f, t)=>S.img[f + t] || (S.img[f + t] = get(f, t).then(r=>r.blob()).then(createImageBitmap).catch(e=>{ delete S.img[f + t]; throw e; }));
const bin = {}, cube = k=>bin[k] || (bin[k] = get(`x${k}`.concat('.bin'), S.meta.vapor.init.slice(0, 13)).then(r=>r.arrayBuffer()).then(gunz).then(u=>{ const V = S.meta.vapor, [ay, ax] = V.arrow, n = ay * ax * 2, L = V.lev.length, N = V.nx * V.ny; return {a:new Int16Array(u.buffer.slice(0, n * 2)), q:u.subarray(n * 2, n * 2 + L * N), w:new Int8Array(u.buffer, n * 2 + L * N, 3 * L * N)}; }).catch(e=>{ delete bin[k]; throw e; }));
let ter = null; const land = ()=>ter || (ter = get('terrain.bin', 1).then(r=>r.arrayBuffer()).then(gunz).then(u=>new Int16Array(u.buffer)).catch(e=>{ ter = null; throw e; }));

//  把一張畫布貼在地圖上
const Canvas = L.ImageOverlay.extend({_initImage(){ const c = this._image = this._url; L.DomUtil.addClass(c, 'leaflet-image-layer'); if(this._zoomAnimated) L.DomUtil.addClass(c, 'leaflet-zoom-animated'); c.onselectstart = c.onmousemove = ()=>false; }});
function overlay(box, w, h){
  const k = `${box}|${w}|${h}`; if(S.ov && S.ov.k === k) return S.ov.c.getContext('2d');
  if(S.ov) map.removeLayer(S.ov.l); const c = document.createElement('canvas'); c.width = w; c.height = h;
  S.ov = {k, c, l:new Canvas(c, [[box[1], box[0]], [box[3], box[2]]], {pane:'stPane', interactive:false}).addTo(map)}; return c.getContext('2d');
}
function frames(){
  const M = S.meta || {}, r = M.radar, s = M.sat, v = M.vapor && M.vapor.step && M.vapor; S.F = [];
  if(S.k === 'rain' && r){ S.F = r.past.map(k=>({t:T8(k), f:`r${k}.png`})); const t0 = +S.F[S.F.length - 1].t; for(let n = 0; n < r.fc; n++) S.F.push({t:new Date(t0 + (n + 1) * r.step * 6e4), fc:n, d:(n + 1) * r.step}); S.i0 = r.past.length - 1; }
  else if(S.k === 'cloud' && s){ S.F = s.past.map(k=>({t:T8(k), f:`s${k}.webp`})); S.i0 = S.F.length - 1; }
  else if(v){ S.F = v.step.map(([k, a, b])=>({t:T8(k), f:`${S.k === 'ivt' ? 'v' : 'u'}${k}.png`, k, a, b})); const n = S.F.findIndex(x=>+x.t >= Date.now() - 3 * 3600e3); S.i0 = Math.max(0, n); }
  S.i = Math.min(S.F.length - 1, Math.max(0, S.i0 || 0));
}
let seq = 0;
async function draw(){
  const F = S.F[S.i], M = S.meta, n = ++seq; label(); if(!F){ if(S.ov){ map.removeLayer(S.ov.l); S.ov = null; } marks(); return; }
  try{
    const V = M.vapor, box = S.k === 'rain' ? M.radar.box : S.k === 'cloud' ? M.sat.box : [V.box[0] - .025, V.box[1], V.box[2] + .025, V.box[3]], fc = F.fc != null, im = await image(fc ? 'fc.png' : F.f, fc ? M.radar.t : S.k === 'ivt' || S.k === 'up' ? V.init.slice(0, 13) : 1), A = S.k === 'ivt' ? await cube(F.k) : null;
    if(n !== seq || !S.on) return; const w = fc ? im.width / 6 : im.width, h = fc ? im.height / 3 : im.height, z = S.k === 'ivt' ? 2 : 1, g = overlay(box, w * z, h * z);
    g.clearRect(0, 0, w * z, h * z); g.imageSmoothingEnabled = true; g.drawImage(im, fc ? F.fc % 6 * w : 0, fc ? Math.floor(F.fc / 6) * h : 0, w, h, 0, 0, w * z, h * z); if(A) arrows(g, A.a, V, box, w * z, h * z);
  }catch(e){ console.warn('短時監測', e.message); }
  marks(); if(S.sec) section().catch(x=>console.warn('剖面', x.message));
}
const my = a=>Math.asinh(Math.tan(a * Math.PI / 180));
function arrows(g, a, V, b, w, h){
  const [ny, nx] = V.arrow, n = ny * nx, y0 = my(b[3]), y1 = my(b[1]); g.lineWidth = 2; g.lineCap = 'round';
  for(let j = 0; j < ny; j++) for(let i = 0; i < nx; i++){ const u = a[j * nx + i], v = a[n + j * nx + i], s = Math.hypot(u, v); if(s < 80) continue; const x = (V.box[0] + i * .2 - b[0]) / (b[2] - b[0]) * w, y = (y0 - my(V.box[1] + j * .2)) / (y0 - y1) * h, l = 8 + Math.min(1000, s) * .028, c = u / s, d = -v / s, X = x + c * l / 2, Y = y + d * l / 2;
    for(const [q, k] of [['rgba(255,255,255,.85)', 4.4], ['#0b2540', 1.9]]){ g.strokeStyle = q; g.lineWidth = k; g.beginPath(); g.moveTo(x - c * l / 2, y - d * l / 2); g.lineTo(X, Y); g.moveTo(X - (c * .8 - d * .5) * 7, Y - (d * .8 + c * .5) * 7); g.lineTo(X, Y); g.lineTo(X - (c * .8 + d * .5) * 7, Y - (d * .8 - c * .5) * 7); g.stroke(); } }
}
function marks(){                                             // 正在快速往上長的雲
  if(S.ci){ map.removeLayer(S.ci); S.ci = null; } const L0 = S.meta && S.meta.sat && S.meta.sat.ci; if(!S.on || !L0 || !(S.k === 'cloud' || S.k === 'rain') || S.i < S.i0) return;
  S.ci = L.layerGroup(L0.map(([x, y, d, t])=>L.marker([y, x], {pane:'stMark', icon:L.divIcon({className:'st-ci', iconSize:[18, 18], html:'<svg viewBox="0 0 18 18"><path d="M9 2l6.500 12h-13z" fill="#ff3d7f" stroke="#fff" stroke-width="1.600"/></svg>'})}).bindTooltip(`<b>對流正在快速發展</b><br>雲頂 ${t} 度，15 分鐘降了 ${Math.round(d)} 度${d >= 8 ? '（很快）' : ''}<br>雷達可能還看不到，但之後半小時內容易下大雨`, {sticky:true}))).addTo(map);
}

// ── 控制列 ─────────────────────────────────
function ui(){
  if(document.getElementById('st-bar')) return; const st = document.createElement('style');
  st.textContent = `#st-bar{position:absolute;left:50%;transform:translateX(-50%);bottom:34px;z-index:1200;width:min(620px,calc(100% - 16px));background:rgba(7,20,33,.94);border:1px solid #1d425f;border-radius:9px;padding:8px 12px 7px;color:#e3eef8;font-size:13px;box-shadow:0 4px 16px rgba(0,0,0,.4);cursor:default}
#st-bar button{font:inherit;color:#a9c6dc;background:#0b2236;border:1px solid #28557a;border-radius:5px;padding:3px 9px;cursor:pointer;white-space:nowrap}#st-bar button[aria-pressed=true]{background:#1b5a86;color:#fff}#st-bar button:focus-visible{outline:2px solid #6bc8e8}
#st-bar .r{display:flex;align-items:center;gap:7px;flex-wrap:wrap}#st-play{width:34px;height:34px;border-radius:50%!important;padding:0!important;color:#fff!important;background:#1b6fa8!important}#st-r{flex:1;min-width:110px;accent-color:#5bb8e6;margin:0}
#st-t{min-width:9.5em;text-align:right;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.25}#st-t small{display:block;font-weight:400;color:#a9c6dc;font-size:11.500px}#st-t.fc{color:#ffd08a}#st-k{display:flex;font-size:10.500px;color:#a9c6dc;margin:7px 0 0;gap:0}#st-k span{flex:1;text-align:left}#st-k i{display:block;height:7px;margin-bottom:1px}#st-n{font-size:11.500px;color:#8ba7bd;margin-top:4px;line-height:1.45}
.st-ci svg{width:18px;height:18px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.5));animation:stp 1.5s ease-in-out infinite}@keyframes stp{50%{transform:translateY(-3px)}}@media (prefers-reduced-motion:reduce){.st-ci svg{animation:none}}
body.st-on #colorbar{display:none!important}
body.st-on .leaflet-overlay-pane canvas{filter:drop-shadow(0 0 1px #000) drop-shadow(0 0 1px #000)}
#st-sec{position:absolute;left:54px;top:46px;z-index:1210;background:rgba(7,20,33,.96);border:1px solid #1d425f;border-radius:9px;padding:8px 10px;color:#e3eef8;font-size:12px;width:min(560px,calc(100% - 62px))}#st-sec canvas{width:100%;display:block;margin-top:5px}#st-sec button{float:right;background:none;border:0;color:#a9c6dc;font-size:17px;line-height:1;cursor:pointer}
@media (max-width:760px){#st-sec{left:8px;width:calc(100% - 16px);top:6px}#st-bar{bottom:62px;padding:7px 9px 5px}#st-n{display:none}#st-bar button{padding:3px 7px}}`; document.head.appendChild(st);
  for(const [n, z] of [['stPane', 398], ['stMark', 620]]) if(!map.getPane(n)){ map.createPane(n); map.getPane(n).style.zIndex = z; } map.getPane('stPane').style.pointerEvents = 'none';
  const b = document.createElement('div'); b.id = 'st-bar'; b.innerHTML = `<div class="r"><button id="st-play" aria-label="播放">▶</button><input id="st-r" type="range" min="0" max="1" step="1" aria-label="時間"><div id="st-t"></div></div><div id="st-k"></div><div class="r" style="margin-top:6px">${Object.keys(NAME).map(k=>`<button data-k="${k}">${NAME[k]}</button>`).join('')}<button id="st-line" style="display:none">拉一條線看剖面</button><button id="st-x" style="margin-left:auto">關閉</button></div><div id="st-n"></div>`;
  document.getElementById('map').appendChild(b); L.DomEvent.disableClickPropagation(b); L.DomEvent.disableScrollPropagation(b); b.addEventListener('mousemove', e=>e.stopPropagation());
  b.querySelectorAll('[data-k]').forEach(e=>e.onclick = ()=>layer(e.dataset.k)); document.getElementById('st-x').onclick = ()=>toggle(false); document.getElementById('st-line').onclick = pickLine;
  document.getElementById('st-play').onclick = ()=>S.play ? stop() : play(); document.getElementById('st-r').oninput = e=>{ stop(); S.i = +e.target.value; draw(); };
}
function key(){                                               // 色階
  const M = S.meta || {}, el = document.getElementById('st-k'); let c = [], t = [], u = '';
  if(S.k === 'rain' && M.radar){ c = M.radar.col; t = M.radar.rate; u = '毫米／小時'; } else if(S.k === 'cloud'){ c = ['a5afba', 'cdd4dc', 'f5f7fa', '6fb0ff', '286ee6', '1eaa3c', 'ffd700', 'e11e1e', 'aa1eaa']; t = [0, -15, -25, -32, -40, -50, -60, -70, -80]; u = '雲頂溫度（度）'; }
  else if(M.vapor && M.vapor.ivt){ c = S.k === 'ivt' ? M.vapor.icol : M.vapor.ucol; t = S.k === 'ivt' ? M.vapor.ivt : M.vapor.up; u = S.k === 'ivt' ? 'kg/(m·s)' : '毫米／小時（上限）'; }
  el.innerHTML = c.map((x, i)=>`<span><i style="background:#${x}"></i>${t[i]}</span>`).join('') + (u ? `<span style="flex:0 0 auto;padding-left:7px;align-self:flex-end">${u}</span>` : '');
}
function label(){
  const F = S.F[S.i], M = S.meta || {}, e = document.getElementById('st-t'), r = document.getElementById('st-r'); if(!e) return; r.max = Math.max(0, S.F.length - 1); r.value = S.i; e.className = F && (F.fc != null || F.k) ? 'fc' : '';
  const old = F && F.fc == null && !F.k && S.i === S.F.length - 1 && Date.now() - F.t > 45 * 6e4;
  e.innerHTML = !F ? '—' : F.fc != null ? `${hm(F.t)}<small>外延 ${F.d < 60 ? `${F.d} 分鐘後` : `${Math.floor(F.d / 60)} 小時${F.d % 60 ? ` ${F.d % 60} 分` : ''}後`}</small>` : F.k ? `${md(F.t)} ${hm(F.t)}<small>氣象署 WRF 預報</small>` : `${hm(F.t)}<small>${old ? `${md(F.t)} 觀測，資料停在這裡` : '觀測'}</small>`;
  document.getElementById('st-n').textContent = !S.meta ? '' : S.k === 'rain' ? (!M.radar ? '還沒有雷達資料' : M.radar.warm ? '剛開始累積回波，約 30 分鐘後開始外延' : !M.radar.fc ? '現在沒有明顯降雨，不外延' : '外延約 2 小時內比較可靠；新長出來的對流要看粉紅色三角形') : S.k === 'cloud' ? '顏色愈往紅、紫，雲頂愈高、對流愈強。粉紅色三角形是 20 分鐘內雲頂快速變冷的地方，通常比雷達強回波早' : !(M.vapor && M.vapor.step) ? '還沒有水氣資料' : S.k === 'ivt' ? '箭頭是水氣往哪裡送。250 以上算明顯、750 以上算強；正對著山坡吹的地方雨最大' : '水氣被風吹上坡、全部變成雨時的上限，用來看哪一面山坡會接到雨，不是雨量預報';
}
function layer(k){ stop(); S.k = k; document.querySelectorAll('#st-bar [data-k]').forEach(e=>e.setAttribute('aria-pressed', e.dataset.k === k)); document.getElementById('st-line').style.display = k === 'ivt' || k === 'up' ? '' : 'none'; if(k !== 'ivt' && k !== 'up') closeSec(); frames(); key(); draw(); }
function play(){ if(S.F.length < 2) return; S.play = true; document.getElementById('st-play').textContent = '❚❚'; if(S.i >= S.F.length - 1) S.i = -1; const step = ()=>{ if(!S.play) return; S.i = S.i + 1; if(S.i >= S.F.length) S.i = 0; draw(); S.tm = setTimeout(step, S.i === S.F.length - 1 ? 1500 : S.k === 'ivt' || S.k === 'up' ? 1100 : 320); }; step(); S.F.forEach(f=>f.f && image(f.f, S.k === 'ivt' || S.k === 'up' ? S.meta.vapor.init.slice(0, 13) : 1).catch(()=>0)); }
function stop(){ S.play = false; clearTimeout(S.tm); const b = document.getElementById('st-play'); if(b) b.textContent = '▶'; }

// ── 剖面 ─────────────────────────────────
function pickLine(){ stop(); S.pick = []; const c = map.getContainer(); c.style.cursor = 'crosshair'; document.getElementById('st-n').textContent = '在地圖上點起點，再點終點'; unpick(); let d = null; const dn = e=>{ d = [e.clientX, e.clientY]; };
  const ck = e=>{ if(e.target.closest('#st-bar,#st-sec,.leaflet-control')) return; e.stopPropagation(); e.preventDefault(); if(d && Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 6) return; const p = map.mouseEventToLatLng(e); S.pick.push([p.lng, p.lat]); if(S.pick.length === 1){ document.getElementById('st-n').textContent = '再點終點'; return; } S.sec = S.pick; unpick(); label(); section().catch(x=>console.warn('剖面', x.message)); };      // 在捕捉階段攔下來，不會選到鄉鎮
  c.addEventListener('mousedown', dn, true); c.addEventListener('click', ck, true); S.un = ()=>{ c.removeEventListener('mousedown', dn, true); c.removeEventListener('click', ck, true); }; }
function unpick(){ if(S.un) S.un(); S.un = null; if(S.sec) S.pick = null; map.getContainer().style.cursor = S.pick ? 'crosshair' : ''; }
function closeSec(){ S.sec = S.pick = null; unpick(); if(S.ln){ map.removeLayer(S.ln); S.ln = null; } const e = document.getElementById('st-sec'); if(e) e.remove(); }
const QCOL = [[0, 247, 251, 255], [40, 198, 219, 239], [80, 107, 174, 214], [120, 33, 113, 181], [180, 122, 79, 192], [250, 193, 58, 168], [350, 226, 65, 59], [500, 143, 15, 26]];
const shade = v=>{ for(let i = 1; i < QCOL.length; i++) if(v <= QCOL[i][0]){ const a = QCOL[i - 1], b = QCOL[i], t = (v - a[0]) / (b[0] - a[0]); return [1, 2, 3].map(k=>a[k] + (b[k] - a[k]) * t); } return QCOL[QCOL.length - 1].slice(1); };
async function section(){
  const F = S.F[S.i], V = S.meta.vapor; if(!F || !F.k || !S.sec) return; const [A, B] = S.sec, D = await cube(F.k), H = await land(); if(!S.sec) return;
  if(S.ln) map.removeLayer(S.ln); S.ln = L.layerGroup([L.polyline([[A[1], A[0]], [B[1], B[0]]], {color:'#fff', weight:5, pane:'stMark', interactive:false}), L.polyline([[A[1], A[0]], [B[1], B[0]]], {color:'#e8432e', weight:2.5, pane:'stMark', interactive:false}), ...[['起', A], ['終', B]].map(([t, p])=>L.marker([p[1], p[0]], {pane:'stMark', interactive:false, icon:L.divIcon({className:'', iconSize:[20, 20], html:`<div style="width:20px;height:20px;border-radius:50%;background:#e8432e;color:#fff;font:700 12px/20px sans-serif;text-align:center;border:1.5px solid #fff">${t}</div>`})}))]).addTo(map);
  let e = document.getElementById('st-sec'); if(!e){ e = document.createElement('div'); e.id = 'st-sec'; e.innerHTML = '<button aria-label="關閉剖面">×</button><b id="st-sh"></b><canvas></canvas><div style="color:#8ba7bd;margin-top:3px;line-height:1.45">顏色是水氣通量（比濕 × 風速），箭頭是沿線的風；垂直方向放大 15 倍。灰色是地形。</div>'; document.getElementById('map').appendChild(e); L.DomEvent.disableClickPropagation(e); e.querySelector('button').onclick = closeSec; }
  const co = Math.cos((A[1] + B[1]) / 2 * Math.PI / 180), dx = (B[0] - A[0]) * 111.32 * co, dy = (B[1] - A[1]) * 110.9, km = Math.hypot(dx, dy) || 1, ex = dx / km, ey = dy / km;
  document.getElementById('st-sh').textContent = `水氣剖面　${md(F.t)} ${hm(F.t)}　${Math.round(km)} 公里`;
  const cv = e.querySelector('canvas'), W = 540, Hh = 240, dp = 2; cv.width = W * dp; cv.height = Hh * dp; const g = cv.getContext('2d'); g.scale(dp, dp); const x0 = 34, x1 = W - 66, y0 = 8, y1 = Hh - 24, top = 9000, N = V.nx * V.ny, X = t=>x0 + (x1 - x0) * t, Y = z=>y1 - (y1 - y0) * z / top;
  const at = (a, o, t)=>{ const x = (A[0] + (B[0] - A[0]) * t - V.box[0]) / .05, y = (A[1] + (B[1] - A[1]) * t - V.box[1]) / .05; if(x < 0 || y < 0 || x > V.nx - 1 || y > V.ny - 1) return null; const i = Math.min(V.nx - 2, x | 0), j = Math.min(V.ny - 2, y | 0), f = x - i, q = y - j, p = o + j * V.nx + i; return (a[p] * (1 - f) + a[p + 1] * f) * (1 - q) + (a[p + V.nx] * (1 - f) + a[p + V.nx + 1] * f) * q; };
  const col = t=>V.z.map((z, k)=>{ const q = at(D.q, k * N, t); if(q == null) return null; return [q * .1, at(D.w, k * N, t) / 1.5, at(D.w, (7 + k) * N, t) / 1.5, at(D.w, (14 + k) * N, t) / 25]; });      // 比濕 g/kg、東西風、南北風、垂直速度 m/s
  const lev = (C, z)=>{ let k = 0; while(k < V.z.length - 2 && z > V.z[k + 1]) k++; const f = Math.max(0, Math.min(1, (z - V.z[k]) / (V.z[k + 1] - V.z[k]))); return C[k] && C[k + 1] ? C[k].map((v, n)=>v * (1 - f) + C[k + 1][n] * f) : null; };
  const n = 180, cw = (x1 - x0) / n + .6; for(let i = 0; i < n; i++){ const C = col((i + .5) / n); for(let z = 0; z < top; z += 150){ const v = lev(C, z + 75); if(!v) continue; const s = v[0] * Math.hypot(v[1], v[2]); g.fillStyle = `rgb(${shade(s).map(Math.round)})`; g.fillRect(X(i / n), Y(z + 150), cw, (y1 - y0) * 150 / top + .6); } }
  g.strokeStyle = g.fillStyle = '#0b2540'; g.lineWidth = 1.2; for(let i = 0; i < 18; i++){ const t = (i + .5) / 18, C = col(t); for(const z of [300, 1000, 1800, 2800, 4000, 5500, 7200]){ const v = lev(C, z); if(!v) continue; const a = (v[1] * ex + v[2] * ey) * .62, b = v[3] * .62 * 15, l = Math.hypot(a, b); if(l < 2) continue; const m = Math.min(1, 20 / l), x = X(t), y = Y(z), u = a * m, w = -b * m, k = Math.hypot(u, w); g.beginPath(); g.moveTo(x - u / 2, y - w / 2); g.lineTo(x + u / 2, y + w / 2); g.stroke(); const c = u / k, d = w / k; g.beginPath(); g.moveTo(x + u / 2 + c * 2, y + w / 2 + d * 2); g.lineTo(x + u / 2 - c * 4 + d * 2.6, y + w / 2 - d * 4 - c * 2.6); g.lineTo(x + u / 2 - c * 4 - d * 2.6, y + w / 2 - d * 4 + c * 2.6); g.fill(); } }
  g.fillStyle = '#5b6670'; g.beginPath(); g.moveTo(x0, y1); for(let i = 0; i <= n; i++){ const h = at(H, 0, i / n); g.lineTo(X(i / n), Y(Math.max(0, h || 0))); } g.lineTo(x1, y1); g.fill();
  g.font = '11px "Noto Sans TC",sans-serif'; g.fillStyle = '#a9c6dc'; g.textAlign = 'right'; g.textBaseline = 'middle'; for(let z = 0; z <= 8000; z += 2000) g.fillText(z ? z / 1000 : '0', x0 - 5, Y(z)); g.textAlign = 'left'; g.fillText('公里', 2, y0 + 1); g.textBaseline = 'top'; g.textAlign = 'center'; const st = km > 300 ? 100 : km > 120 ? 50 : 20; for(let k = 0; k <= km; k += st) g.fillText(k, X(k / km), y1 + 5); g.textAlign = 'right'; g.fillText('起', x0 - 6, y1 + 5); g.textAlign = 'left'; g.fillText('終', x1 + 4, y1 + 5);
  for(let i = 0; i < 100; i++){ g.fillStyle = `rgb(${shade(i * 5).map(Math.round)})`; g.fillRect(x1 + 16, y1 - (y1 - y0) * (i + 1) / 100, 9, (y1 - y0) / 100 + .6); } g.fillStyle = '#a9c6dc'; g.textAlign = 'left'; g.textBaseline = 'middle'; for(const v of [0, 100, 200, 300, 400, 500]) g.fillText(v, x1 + 28, y1 - (y1 - y0) * v / 500 + (v ? v === 500 ? 5 : 0 : -4));
}

// ── 開關、更新、面板 ───────────────────────────
async function load(){ try{ const m = await (await get('meta.json', Math.floor(Date.now() / 12e4))).json(); const ch = !S.meta || m.at !== S.meta.at; S.meta = m; return ch; }catch(e){ console.warn('短時監測', e.message); return false; } }
async function toggle(v){
  S.on = v == null ? !S.on : v; const b = document.getElementById('bShort'); if(b) b.classList.toggle('on', S.on); ui(); document.getElementById('st-bar').style.display = S.on ? '' : 'none'; const tp = map.getPane('townPane'); if(tp) tp.style.opacity = S.on ? 0 : ''; document.body.classList.toggle('st-on', S.on);
  clearInterval(S.poll); if(!S.on){ stop(); closeSec(); if(S.ov){ map.removeLayer(S.ov.l); S.ov = null; } marks(); return; }
  document.getElementById('st-n').textContent = '讀取中…'; await load(); if(!S.meta){ document.getElementById('st-n').style.display = 'block'; document.getElementById('st-n').textContent = '還沒有短時資料。第一次更新後約 30 分鐘開始有外延，之後每 10 分鐘更新。'; return; }
  layer(S.k); panel(); S.poll = setInterval(async ()=>{ if(document.hidden || S.play || !await load()) return; const e = S.i === S.i0; frames(); if(!e) S.i = Math.min(S.i, S.F.length - 1); key(); draw(); panel(); }, 12e4);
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
  const v = r.verify || {}, w = Object.keys(v); h += `<div style="font-size:10px;color:#5a7a95;margin-top:6px;line-height:1.5">前面是鄉鎮市區平均，後面是可能最大。${r.cwa ? '第 1 小時用氣象署的雷達降雨預報，' : ''}第 2、3 小時是回波外延，愈後面愈不準。${w.length ? `<br>近三個月命中率（每小時 5 毫米以上，1 是全對）：${w.map(k=>`${k} 小時 ${v[k][0].toFixed(2)}（維持現在的雨 ${v[k][1].toFixed(2)}）`).join('、')}` : ''}</div>`;
  el.innerHTML = h;
}
window.Short = {toggle, panel, S, layer, draw, load};
})();
