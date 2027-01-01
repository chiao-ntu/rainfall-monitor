/* 主地圖的 3D 檢視（按 3D 才載入）
   作法：原本的 2D 圖層仍是唯一來源，這裡只把「現在開著的每一層」轉成 3D，所以 2D 能疊的，3D 都能疊；圖示、提示框、點選沿用原本的行為。
     · 向量（鄉鎮著色、界線、道路、潛勢範圍、颱風路徑…）→ 鋪在地形上的面與線；顏色改變時只更新顏色，不重傳形狀。
     · 圖磚與圖片（雲圖、淹水潛勢、雷達、雲頂溫度、水氣…）→ 鋪在地形上的影像。
     · 圖示與提示框 → 仍是原本的 DOM，只是位置改用 3D 投影計算。
   建物：平地用自寫的著色器（外牆畫出水位），坡地改用跟著地形起伏的立體建物。影響範圍的判斷與顏色都來自 impact.js。
   為什麼用 3D：把淹水深度和建物放在同一個畫面，比平面圖更容易看懂會淹到哪裡（Zhu et al. 2025, Progress in Disaster Science；Macchione et al. 2019, Environ. Model. Softw. 111, 510）。
   地形：內政部 20 公尺數值地形模型（dtm.bin），臺灣以外用 Terrain Tiles；海面以下一律當成 0，不然雷達和雲圖會貼到海底去。
   高度：地形、建物、淹水深度都是一比一（公尺對公尺），不誇大；按「高度放大 2 倍」時三樣一起放大。
   淹水：平地的水面由顯示卡直接算；坡地與縮小時，把「下到第幾級雨量才淹」當成高度圖交給地圖上色，拉雨量只換顏色，不重畫圖磚。
   效能：畫面卡住的主因不是建物，是移動一次之後，藏在底下的 2D 地圖把全部界線重算一遍，而且每個頂點都用 3D 地形投影去算（實測主執行緒停 3.8–4.6 秒）。所以
     · 3D 開著時，2D 的向量、圖磚一律不重算（quiet），回到 2D 才整張重來。
     · 畫面座標與地理位置的換算自己算（flat），不向顯示卡回讀；需要地形高度時直接查 DEM。
     · 水面格網、遠處建物的牆依距離減量；畫面速度不夠時自動降解析度，停下來再補清楚（pace）。 */
(function(){
'use strict';
const I = window.Impact, IS = I.S, {N14, EXT, ZT, lng2x, lat2y, x2lng, y2lat} = I, P = L.Map.prototype;
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches, SMALL = matchMedia('(max-width:760px)').matches, $ = i=>document.getElementById(i);
const V = {on:false, busy:false, spin:false, ex:1, photo:false, flat:false, bad:new Set()};
let gl = null, div = null, poll = 0;

// ── 依這台電腦實際的速度調整：連續移動或播放時量每一格的時間，慢就降解析度、減少遠處的建物；停下來再補成清楚的 ───
const BASE = Math.min(devicePixelRatio || 1, SMALL ? 1.5 : 1.75), LV = [1, .8, .62, .5], Q = {lv:0, s:[], n:0, up:0, mv:false, idle:0};
const sharp = q=>{ const v = q ? BASE : Math.max(.5, BASE * LV[Q.lv]); if(!gl || Math.abs(gl.getPixelRatio() - v) < .02) return; gl._overridePixelRatio = v; gl._resizeInternal(false); gl.triggerRepaint(); };      // 不走 setPixelRatio：它會觸發移動事件，還會中斷正在拖曳的手勢
const busyNow = ()=>gl.isMoving() || IS.play || !!(window.Rain && Rain.running);
function pace(n){
  const d = n - Q.n, m0 = Q.mv; Q.n = n; Q.mv = busyNow(); if(!Q.mv || !gl.isMoving()){ Q.s.length = 0; return; }      // 播放時不動解析度：換一次要重新配置整張畫布，就是看到的停頓
  clearTimeout(Q.idle); if(!m0 || d > 4000) return; Q.s.push(d); const need = d > 120 ? 4 : 12; if(Q.s.length < need) return;
  const m = Q.s.slice().sort((a, b)=>a - b)[Q.s.length >> 1]; Q.s = []; if(m > 40 && Q.lv < LV.length - 1){ Q.lv = Math.min(LV.length - 1, Q.lv + (m > 100 ? 2 : 1)); Q.up = n + 3e4; sharp(false); near(); } else if(m < 19 && Q.lv && n > Q.up){ Q.lv--; Q.up = n + 6e4; sharp(false); near(); }
}
const rest = ()=>{ clearTimeout(Q.idle); if(Q.lv) Q.idle = setTimeout(()=>V.on && !busyNow() && sharp(true), 260); };

// ── 地形、換色與自訂圖磚的通道 ─────────────────────
const canvas = (w, h)=>{ const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
async function pixels(url, sig, f){ let q = url; if(typeof url === 'string'){ const r = await fetch(url, {signal:sig}); if(!r.ok) throw new Error(`HTTP ${r.status}`); q = await r.blob(); } const im = await createImageBitmap(q, {premultiplyAlpha:'none', colorSpaceConversion:'none'}), c = canvas(im.width, im.height), g = c.getContext('2d', {willReadFrequently:true}); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height); f(d.data); return {data:d}; }
const demc = new Map();
function protocols(){
  maplibregl.addProtocol('dem', q=>{ const k = q.url.slice(6); let p = demc.get(k); if(!p){ p = DTM.get(...k.replace('.png', '').split('/')).then(b=>pixels(b, undefined, d=>{ for(let i = 0; i < d.length; i += 4) if(d[i] < 128){ d[i] = 128; d[i + 1] = d[i + 2] = 0; } })); demc.set(k, p); p.catch(()=>demc.delete(k)); if(demc.size > 220) demc.delete(demc.keys().next().value); } return p.then(async r=>({data:await createImageBitmap(r.data)})); });      // 地形和陰影用同一塊，只下載、解碼一次；每次給一份新的，因為用過的會被地圖收走
  //  淹水門檻（rain-core.js 的代碼）當成高度（Terrarium 編碼，1 公尺＝1 級），不會淹的給 60。代碼最多 26
  maplibregl.addProtocol('fl3', async q=>{ const [h, k, z, x, y] = q.url.slice(6).split('/').map(Number), A = await FR.tile(h, z, x, y), n = FR.N1, D = new Uint8ClampedArray(n * 4); for(let i = 0; i < n; i++){ const v = A ? A[k * n + i] : 255; D[i * 4] = 128; D[i * 4 + 1] = v > 59 ? 60 : v; D[i * 4 + 3] = 255; } return {data:await createImageBitmap(new ImageData(D, 256, 256), {premultiplyAlpha:'none', colorSpaceConversion:'none'})}; });
  maplibregl.addProtocol('brown', (q, a)=>pixels('https://' + q.url.slice(8), a.signal, d=>{ for(let i = 0; i < d.length; i += 4){ const v = d[i + 3] * Math.max(0, Math.min(1, (1.4 * d[i] - .7 * d[i + 1] - .7 * d[i + 2]) / 255)); d[i] = 138; d[i + 1] = 89; d[i + 2] = 43; d[i + 3] = v; } }).then(async r=>({data:await createImageBitmap(r.data)})));      // 與 2D 的 hazBrown 濾鏡相同
  maplibregl.addProtocol('leaf', q=>new Promise((ok, no)=>{ const [id, z, x, y] = q.url.slice(7).split('/').map(Number), l = map._layers[id]; if(!l) return no(new Error('圖層已關閉')); const fin = (e, el)=>e ? no(e) : createImageBitmap(el).then(d=>ok({data:d}), no), el = l.createTile({x, y, z}, fin); if(l.createTile.length < 2) fin(null, el); }));
}
//  這附近是平地還是坡地：第 10 層地形圖磚（約 140 公尺一格）取 1.5 公里內的高低差
const dem = new Map(); async function hilly(c){
  const n = 2 ** 10, X = lng2x(c.lng) * n, Y = lat2y(c.lat) * n, k = `10/${Math.floor(X)}/${Math.floor(Y)}`; let d = dem.get(k);
  if(!d){ d = (async()=>{ const im = await createImageBitmap(await DTM.get(...k.split('/')), {premultiplyAlpha:'none', colorSpaceConversion:'none'}), c = canvas(256, 256), g = c.getContext('2d', {willReadFrequently:true}); g.drawImage(im, 0, 0); return g.getImageData(0, 0, 256, 256).data; })(); dem.set(k, d); d.catch(()=>dem.delete(k)); }
  try{ d = await d; }catch(e){ return false; } const x = (X % 1) * 256, y = (Y % 1) * 256; let a = 1e9, b = -1e9; for(let j = -10; j <= 10; j += 2) for(let i = -10; i <= 10; i += 2){ if(i * i + j * j > 104) continue; const u = Math.min(255, Math.max(0, Math.round(x + i))), v = Math.min(255, Math.max(0, Math.round(y + j))), q = (v * 256 + u) * 4, h = Math.max(0, d[q] * 256 + d[q + 1] + d[q + 2] / 256 - 32768); if(h < a) a = h; if(h > b) b = h; } return b - a > 70; }

// ── 建立 ─────────────────────────────────
const wmts = l=>[`https://wmts.nlsc.gov.tw/wmts/${l}/default/GoogleMapsCompatible/{z}/{y}/{x}`], NLSC = '內政部國土測繪中心';
function make(){
  div = document.createElement('div'); div.id = 'gl3d'; map.getContainer().prepend(div); protocols(); const D = {type:'raster-dem', tiles:['dem://{z}/{x}/{y}.png'], encoding:'terrarium', tileSize:256, maxzoom:DTM.max, attribution:'地形：' + DTM.src}, c = map.getCenter();
  gl = new maplibregl.Map({container:div, center:[c.lng, c.lat], zoom:map.getZoom() - 1, pitch:0, bearing:0, minZoom:3, maxZoom:18.6, maxPitch:78, attributionControl:false, fadeDuration:0, maxTileCacheZoomLevels:2, pixelRatio:BASE, canvasContextAttributes:{antialias:(devicePixelRatio || 1) < 1.5, powerPreference:'high-performance', preserveDrawingBuffer:false},
    style:{version:8, sources:{emap:{type:'raster', tiles:wmts('EMAP'), tileSize:256, maxzoom:19, attribution:NLSC}, photo:{type:'raster', tiles:wmts('PHOTO2'), tileSize:256, maxzoom:19, attribution:NLSC}, dem:D, shade:{...D}},
      sky:{'sky-color':'#0a2138', 'horizon-color':'#4d8fb5', 'fog-color':'#13293d', 'sky-horizon-blend':.7, 'horizon-fog-blend':.6, 'fog-ground-blend':.75},
      layers:[{id:'bg', type:'background', paint:{'background-color':['interpolate', ['linear'], ['zoom'], 11, '#0b1d2c', 13, '#e4e9ec']}},
        {id:'emap', type:'raster', source:'emap', minzoom:10, paint:{'raster-saturation':-.7, 'raster-opacity':['interpolate', ['linear'], ['zoom'], 10, 0, 12.5, .62], 'raster-contrast':-.1}},
        {id:'photo', type:'raster', source:'photo', layout:{visibility:'none'}, paint:{'raster-saturation':-.2, 'raster-brightness-max':.92}},
        {id:'hill', type:'hillshade', source:'shade', paint:{'hillshade-exaggeration':['interpolate', ['linear'], ['zoom'], 7, .55, 13, .35], 'hillshade-shadow-color':'rgba(10,24,38,.85)', 'hillshade-highlight-color':'rgba(255,255,255,.35)', 'hillshade-accent-color':'rgba(10,24,38,.5)'}}, {id:'top', type:'background', layout:{visibility:'none'}}]}});
  credit();
  gl.on('error', e=>{ const m = e && e.error && e.error.message || '', s = e && e.sourceId; if(s && s[0] === 'R' && /Failed to fetch|NetworkError|Load failed/.test(m)) V.bad.add(s); if(!/Failed to fetch|AJAXError|HTTP|NetworkError|Load failed|圖層已關閉|aborted/i.test(m)) console.warn('3D', m); });      // 圖磚暫時取不到不影響其他圖層
  gl.on('move', ()=>{ place(); near(); if(window.Gov3D) Gov3D.near(); }); gl.on('movestart', ()=>{ if(V.on && Q.lv) sharp(false); }); gl.on('moveend', ()=>{ if(!V.on) return; if(gl.getTerrain()){ gl._elevationFreeze = false; gl.triggerRepaint(); } back(); near(); ground(); rest(); round(); });
  let tz = -1; gl.on('sourcedata', e=>{ if(e.sourceId === 'dem' && e.tile) demNew(); }); gl.on('zoom', ()=>{ const z = gl.transform.tileZoom; if(z !== tz){ tz = z; demNew(); } });
  gl.on('render', ()=>{ if(!V.on) return; pace(performance.now()); if(gl.isMoving() && window.Flow) Flow.follow(); });
  events(); return new Promise(ok=>gl.once('style.load', ()=>{ const a = div.querySelector('.maplibregl-ctrl-attrib'); if(a) a.classList.remove('maplibregl-compact-show'), a.removeAttribute('open'); ok(); }));
}
//  圖資來源：官方建物模型畫出來時，標示換成國土測繪中心
let _cr = null, _ck = null; function credit(){ const on = !!(window.Gov3D && Gov3D.shown); if(!gl || _ck === on) return; _ck = on; if(_cr) gl.removeControl(_cr); gl.addControl(_cr = new maplibregl.AttributionControl({compact:true, customAttribution:['淹水潛勢：水利署', (on ? '建物模型：內政部國土測繪中心；其他' : '') + '建物：3D-GloBFP（CC BY 4.0）、© OpenStreetMap（ODbL）']}), 'bottom-right'); const a = div.querySelector('.maplibregl-ctrl-attrib'); if(a) a.classList.remove('maplibregl-compact-show'), a.removeAttribute('open'); }
const ready = ()=>gl && gl.style && gl.style._loaded;

// ── 自己算的投影：與 MapLibre 的結果相同（test_3d_speed.js 逐點比對），但不碰顯示卡 ───────────
//  地面座標先依方位角轉正，再依俯角傾斜、除以距離。z＝高度（公尺，已含高度放大）
function flat(){
  const t = gl.transform, b = t.bearing * Math.PI / 180, p = t.pitch * Math.PI / 180, W = t.worldSize, c = t.center, cx = lng2x(c.lng) * W, cy = lat2y(c.lat) * W, sb = Math.sin(b), cb = Math.cos(b), sp = Math.sin(p), cp = Math.cos(p), D = t.cameraToCenterDistance, X = t.centerPoint.x, Y = t.centerPoint.y, m = t.pixelsPerMeter, e = t.elevation || 0;
  return {W, D, sp, e,
    to:(x, y, z)=>{ const dx = x * W - cx, dy = y * W - cy, u = dx * cb + dy * sb, v = dy * cb - dx * sb, h = ((z || 0) - e) * m, d = D - v * sp - h * cp; return d < D * .02 ? null : [X + u * D / d, Y + (v * cp - h * sp) * D / d, d]; },
    from:(x, y, z)=>{ const h = ((z || 0) - e) * m, q = y - Y, k = D * cp + q * sp; if(k < D * .06) return null; const v = (q * (D - h * cp) + D * h * sp) / k, u = (x - X) * (D - v * sp - h * cp) / D; return [(cx + u * cb - v * sb) / W, (cy + u * sb + v * cb) / W]; }};
}
//  地形高度（公尺，已含高度放大）。同一塊圖磚的換算記下來，查一次不到 1 微秒。這個位置的地形還沒載好時回 null、平地模式回 0：
//  之前還沒載好時當成 0，山區的線和圖示會畫到海平面的高度，斜看時就跑到海上；所以擺東西一律用 demAt，沒有就先不畫或沿用上一次的高度
const DC = new Map(); let DV = 0, _dc = '';
function demAt(lng, lat){ const t = gl && gl.terrain; if(!t) return 0; const z = gl.transform.tileZoom, n = 2 ** z, X = lng2x(lng) * n, Y = lat2y(lat) * n, x = Math.floor(X), y = Math.floor(Y), k = x * 1e7 + y; if(_dc !== DV + '/' + z){ _dc = DV + '/' + z; DC.clear(); } let q = DC.get(k); if(q === undefined){ const d = t.getTerrainData(t._getOverscaledTileIDFromLngLatZoom(new maplibregl.LngLat(lng, lat), z).tileID), e = d.tile && d.tile.dem, m = d.u_terrain_matrix; q = e ? {e, a:m[0] * 8192 * e.dim, b:m[12] * e.dim, c:m[5] * 8192 * e.dim, d:m[13] * e.dim} : null; DC.set(k, q); } if(!q) return null;
  const u = (X - x) * q.a + q.b, v = (Y - y) * q.c + q.d, i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, e = q.e; return (e.get(i, j) * (1 - f) * (1 - g) + e.get(i + 1, j) * f * (1 - g) + e.get(i, j + 1) * (1 - f) * g + e.get(i + 1, j + 1) * f * g) * t.exaggeration; }
//  流線這類一格要查上萬次的：每 32 個像素記一個高度，中間內插；還沒載好的那一格先用畫面中心的高度，不記
const RH = new Map(); let _rh = ''; function rough(x, y){ if(!gl || !gl.terrain) return 0; const z = Math.round(gl.getZoom()) + 4, k = DV + '/' + z; if(k !== _rh){ _rh = k; RH.clear(); } const n = 2 ** z, X = x * n, Y = y * n, i = Math.floor(X), j = Math.floor(Y), u = X - i, v = Y - j, q = (a, b)=>{ const k = a * 2e7 + b; let h = RH.get(k); if(h === undefined){ h = demAt(x2lng(a / n), y2lat(b / n)); if(h == null) return gl.transform.elevation || 0; RH.set(k, h); } return h; }; return (q(i, j) * (1 - u) + q(i + 1, j) * u) * (1 - v) + (q(i, j + 1) * (1 - u) + q(i + 1, j + 1) * u) * v; }
//  一定要有個數字的地方用：還沒載好就先用畫面中心的高度
const high = (lng, lat)=>{ const h = demAt(lng, lat); return h == null ? gl.transform.elevation || 0 : h; };
//  地形換了（圖磚載好、縮放層級變了、放大倍率或平地模式改變）：擺在地形上的東西要重算高度
const DH = [()=>place()]; let _dt = 0; const demNew = ()=>{ DV++; if(!_dt) _dt = setTimeout(()=>{ _dt = 0; if(V.on) DH.forEach(f=>f()); }, 90); };
//  畫面上的一點打在地形的哪裡：從海平面開始，用查到的高度反覆逼近
function ground3(x, y){ const f = flat(); let q = f.from(x, y, 0) || f.from(x, gl.transform.centerPoint.y, 0), z = 0; if(gl.terrain) for(let i = 0; i < 6; i++){ const h = high(x2lng(q[0]), y2lat(q[1])); if(Math.abs(h - z) < 1) break; z = z + (h - z) * .8; const n = f.from(x, y, z); if(!n) break; q = n; } return q; }

// ── 3D 開著時，藏在底下的 2D 一律不重算 ─────────────────
//  依名稱呼叫的方法才攔得到，所以攔的是每個圖形、每張畫布、每個圖磚圖層自己的方法；回到 2D 時 setView(reset) 會全部重來
function quiet(){
  const cut = (C, N, f)=>N.forEach(n=>{ const P = C.prototype, o = Object.prototype.hasOwnProperty.call(P, n) && P[n]; if(o) P[n] = function(...a){ return V.on ? f && f.call(this) : o.apply(this, a); }; });
  [L.Path, L.Polyline, L.Polygon, L.CircleMarker, L.Circle, L.Rectangle].forEach(C=>cut(C, ['_project', '_update', '_reset'])); cut(L.Canvas, ['_redraw', '_draw', '_updatePaths']); cut(L.Renderer, ['_updatePaths', '_reset']);
  cut(L.GridLayer, ['_setView', '_update'], function(){ clearTimeout(this._v3l); this._v3l = setTimeout(()=>this._map && this.fire('load'), 60); });      // 等圖磚載完才收掉「載入中」的地方照常運作
}

// ── 視角同步：2D 的中心與縮放跟著 3D 走，原本「依畫面範圍載入」的圖層才會載對地方 ───────
let mute = false; const Z = ()=>gl.getZoom() + 1;
function back(){ const c = gl.getCenter(), z = Math.max(map.getMinZoom() || 0, Math.round(Z())); mute = true; try{ P.setView.call(map, [c.lat, c.lng], z, {reset:true, animate:false}); }finally{ mute = false; } place(); }
const fly = (c, z, o)=>{ c = L.latLng(c); const far = c.distanceTo(map.getCenter()) > 4e4 || Math.abs(z - Z()) > 3, A = {center:[c.lng, c.lat], zoom:Math.min(18.5, z - 1), padding:pad()}; if(z >= 13 && gl.getPitch() < 40) A.pitch = 58; if(o && o.animate === false || CALM) gl.jumpTo(A); else far ? gl.flyTo({...A, duration:2400}) : gl.easeTo({...A, duration:700}); return map; };
const pad = ()=>({top:0, bottom:0, left:0, right:0});
const PATCH = {
  latLngToContainerPoint:c=>{ c = L.latLng(c); const p = flat().to(lng2x(c.lng), lat2y(c.lat), high(c.lng, c.lat)); return p ? L.point(p[0], p[1]) : L.point(-9999, -9999); },
  latLngToLayerPoint:c=>map.containerPointToLayerPoint(map.latLngToContainerPoint(c)),
  containerPointToLatLng:p=>{ p = L.point(p); const c = ground3(p.x, p.y); return L.latLng(y2lat(c[1]), x2lng(c[0])); },
  layerPointToLatLng:p=>map.containerPointToLatLng(map.layerPointToContainerPoint(p)),
  setView:(c, z, o)=>fly(c, z == null ? Z() : z, o), flyTo:(c, z, o)=>fly(c, z == null ? Z() : z, o),
  panBy:p=>{ p = L.point(p); gl.panBy([p.x, p.y]); return map; }, getCenter:()=>{ const c = gl.getCenter(); return L.latLng(c.lat, c.lng); }};
const HAND = ['dragging', 'scrollWheelZoom', 'doubleClickZoom', 'touchZoom', 'boxZoom', 'tapHold'];
function patch(v){ for(const k in PATCH) if(v) map[k] = PATCH[k]; else delete map[k]; HAND.forEach(h=>{ if(map[h]) v ? map[h].disable() : map[h].enable(); }); }

// ── 圖示與提示框：每一格都用 3D 投影重新擺 ────────────────
function place(){
  if(!V.on || !gl) return; const f = flat(), {width:w, height:h} = gl.transform, mv = gl.isMoving(), now = performance.now(), pp = map._getMapPanePos();
  for(const id in map._layers){ const l = map._layers[id];
    if(l instanceof L.Marker){ if(!l._icon) continue; const q = l._latlng; let c = l._v3p; if(!c || c.q !== q) c = l._v3p = {q, x:lng2x(q.lng), y:lat2y(q.lat), z:0, t:-1e9, v:-1}; if(c.v !== DV || now - c.t > (mv ? 4000 : 1200)){ c.v = DV; c.t = now + Math.random() * 400; const d = demAt(q.lng, q.lat); if(d != null){ c.z = d + (l._v3h || 0) * V.ex; c.ok = true; } else if(!c.ok) c.z = f.e; }      // 高度不必每一格都查；_v3h＝所在建物的高度（places.js），圖示立在屋頂上
      const p = f.to(c.x, c.y, c.z), on = !!p && p[2] < f.D * 5 && p[2] > f.D * .25 && p[0] > -60 && p[1] > -60 && p[0] < w + 60 && p[1] < h + 60; if(on){ const X = Math.round(p[0] - pp.x), Y = Math.round(p[1] - pp.y); if(c.X !== X || c.Y !== Y || !l._icon._leaflet_pos || l._icon._leaflet_pos.x !== X){ c.X = X; c.Y = Y; l._setPos(L.point(X, Y)); } }
      if(l._v3 !== on){ l._v3 = on; l._icon.classList.toggle('v3-off', !on); if(l._tooltip && l._tooltip._container) l._tooltip._container.classList.toggle('v3-off', !on); } }
    else if(l instanceof L.DivOverlay && l._container) l._updatePosition(); }
}

// ── 圖層轉換 ─────────────────────────────────
const geo = new WeakMap(), src = {}; let have = [];
const paneZ = {}, pz = n=>{ const p = map.getPane(n); return p ? +(p.style.zIndex || (paneZ[n] = paneZ[n] || getComputedStyle(p).zIndex)) || 400 : 400; }, po = n=>{ const p = map.getPane(n); return !p || p.style.display === 'none' || p.style.visibility === 'hidden' ? 0 : p.style.opacity === '' ? 1 : +p.style.opacity; };
function shape(l){
  const k = l._latlngs || l._latlng, r = l._mRadius || 0, o = geo.get(l); if(o && o.k === k && o.r === r) return o.g; let g;
  if(l instanceof L.Circle){ const c = l._latlng, A = []; for(let i = 0; i <= 64; i++){ const a = i / 32 * Math.PI; A.push([c.lng + r * Math.cos(a) / (111320 * Math.cos(c.lat * Math.PI / 180)), c.lat + r * Math.sin(a) / 110900]); } g = {type:'Polygon', coordinates:[A]}; } else g = l.toGeoJSON(6).geometry;
  geo.set(l, {k, r, g}); return g;
}
const look = (l, op)=>{ const o = l.options, f = !!o.fill && o.fillColor !== 'transparent', s = o.stroke !== false && o.weight > 0 && o.color !== 'transparent'; return {fc:f ? o.fillColor || o.color || '#3388ff' : '#000', fo:f ? (o.fillOpacity == null ? .2 : +o.fillOpacity) * op : 0, lc:s ? o.color || '#3388ff' : '#000', lw:s ? +o.weight || 1 : 0, lo:s ? (o.opacity == null ? 1 : +o.opacity) * op : 0, r:l._radius && !(l instanceof L.Circle) ? l._radius : 0}; };
const dash = o=>{ if(!o.dashArray) return null; const a = (Array.isArray(o.dashArray) ? o.dashArray : String(o.dashArray).split(/[\s,]+/)).map(Number).filter(v=>v >= 0), w = o.weight || 3; return a.length ? (a.length % 2 ? [...a, ...a] : a).map(v=>v / w) : null; };
const fs = k=>['coalesce', ['feature-state', k], ['get', k]], col = k=>['to-color', fs(k), '#000'];
function drawn(r){ const m = new Map(); let n = 0; if(r._drawFirst){ for(let o = r._drawFirst; o; o = o.next) m.set(o.layer, n++); } else if(r._rootGroup){ const ix = new Map([...r._rootGroup.childNodes].map((e, i)=>[e, i])); for(const k in r._layers) m.set(r._layers[k], ix.get(r._layers[k]._path)); } return m; }
function sync(){
  if(!V.on || !ready()) return; const G = {}, want = [], R = new Map(); let img = [];
  for(const id in map._layers){ const l = map._layers[id], o = l.options || {}; if(o.no3d) continue; const n = o.pane || 'overlayPane';
    if(l instanceof L.Path){ if(!l._renderer) continue; const q = l._renderer.options.pane || n, op = po(q); if(!op) continue; (G[q] = G[q] || []).push(l); }
    else if(l instanceof L.GridLayer || l instanceof L.ImageOverlay){ if(n === 'terrainPane' || n === 'terrainTopPane' || n === 'seaPane') continue; if(l._image && l._image.classList.contains('interp-crisp') && map.getContainer().classList.contains('haz-risk')) continue;      // 看淹水、風險時 2D 把雨量著色藏起來，3D 一樣要藏，不然會蓋住淹水範圍
      img.push([l, n, +id]); } }
  for(const n in G){ if(n === 'seaPane') continue; const Lr = G[n]; for(const l of Lr) if(!R.has(l._renderer)) R.set(l._renderer, drawn(l._renderer)); const ord = l=>R.get(l._renderer).get(l) || 0; Lr.sort((a, b)=>ord(a) - ord(b)); vector('V' + n, Lr, po(n)); const z = pz(n), hi = z >= 600; want.push(...[['f', .3], ['l', .4], ['d', .5]].map(([k, u])=>[z + u, `V${n}:${k}`]), [hi ? 1e4 + z : z + .6, `V${n}:c`]); }
  for(const n in src) if(src[n].v && !G[n.slice(1)]) drop(n);
  const keep = new Set(); for(const [l, n, id] of img){ const op = (l.options.opacity == null ? 1 : +l.options.opacity) * po(n) * (window.Rain && l === Rain.lay && wave() ? .001 : 1), k = 'R' + id; if(!op) continue; if(window.Rain && l === Rain.lay && !Rain.per()){ if(wave()) continue; flood3((l.options.opacity == null ? 1 : +l.options.opacity) * po(n)).forEach((f, i)=>{ keep.add(f); want.push([pz(n) + .1 + i / 100, f]); }); continue; } keep.add(k); raster(k, l, op); want.push([pz(n) + .1 + (l.options.zIndex || 0) / 1e5, k]); }
  for(const n in src) if(!src[n].v && !keep.has(n)) drop(n);
  if(V.more) want.push(...V.more);      // scene.js 畫的道路與路名
  want.push([document.body.classList.contains('st-vap') ? 398.6 : 397, 'hill']);      // 地形陰影疊在鄉鎮著色之上，和 2D 的 terrainTopPane 同一個位置；看水氣時移到水氣上面，山才看得出來
  want.sort((a, b)=>a[0] - b[0]); const w = want.map(v=>v[1]).filter(k=>gl.getLayer(k)); if(w.join() !== have.join()){ have = w; for(const k of w) gl.moveLayer(k, (want.find(v=>v[1] === k) || [0])[0] >= 1e4 ? undefined : 'top'); }
}
//  自訂雨量的淹水圖：五種深度各一層，顏色只取決於「這一級淹不淹」
function flood3(op){
  const [h, mm] = Rain.vis(), pt = Math.round(Rain.part(h, mm) * 6) / 6 % 1, l = FR.lvl(h, mm) + pt, c = l + .5, w = pt ? .25 : .06, N = [0, 1, 2, 3, 4].map(k=>`F${h}_${k}`), P = FLOOD_PAL.map(p=>p[1]), C = k=>['interpolate', ['linear'], ['elevation'], c - w, l >= .5 ? P[k] : 'rgba(0,0,0,0)', c + w, 'rgba(0,0,0,0)'];      // 級數之間也有過渡，邊界慢慢推出去
  N.forEach((n, k)=>{ if(!src[n]){ gl.addSource(n, {type:'raster-dem', tiles:[`fl3://${h}/${k}/{z}/{x}/{y}`], encoding:'terrarium', tileSize:256, minzoom:7, maxzoom:13}); gl.addLayer({id:n, type:'color-relief', source:n, paint:{'color-relief-color':C(k), 'color-relief-opacity':['interpolate', ['linear'], ['zoom'], 12, op * .92, 14, op * .7]}}, 'top'); src[n] = {L:[n], l}; have = []; } else if(src[n].l !== l){ src[n].l = l; gl.setPaintProperty(n, 'color-relief-color', C(k)); } }); return N;
}
//  雨量改變（拉動中也會叫）：水面由顯示卡算；鋪在地形上的只換顏色
let _rt = 0, _rl = 0; function rain(){ if(!V.on || !ready()) return; gl.triggerRepaint(); if(wave()) return; if(Rain.per() || !Object.keys(src).some(n=>n[0] === 'F')){ clearTimeout(_rt); _rt = setTimeout(sync, 140); return; } const h = Rain.vis()[0]; if(!src[`F${h}_0`]) return sync(); const t = performance.now(); clearTimeout(_rt); if(t - _rl < 90){ _rt = setTimeout(rain, 95); return; } _rl = t; flood3(1); }
//  圖片類的來源移除時，函式庫不會釋放它的貼圖（雨量圖每換一次時段就是 11 MB），自己釋放
function drop(n){ const s = src[n], q = gl.getSource(n), t = q && q.texture; s.L.forEach(k=>gl.getLayer(k) && gl.removeLayer(k)); if(q) gl.removeSource(n); if(t && t.destroy) t.destroy(); delete src[n]; have = []; }
function vector(n, Lr, op){
  let s = src[n]; const ids = Lr.map(l=>`${l._leaflet_id}${(shape(l), geo.get(l).v || (geo.get(l).v = Math.random().toString(36).slice(2, 6)))}${l.options.dashArray || ''}`).join(), st = new Map(Lr.map(l=>[l._leaflet_id, look(l, op)]));
  if(!s || s.ids !== ids){
    const F = Lr.map(l=>{ const a = dash(l.options), y = st.get(l._leaflet_id); return {type:'Feature', id:l._leaflet_id, properties:{...y, ...(a ? {da:a} : {}), p:l instanceof L.CircleMarker && !(l instanceof L.Circle) ? 1 : 0, i:l.options.interactive === false ? 0 : 1, a:l.options.fill ? 1 : 0}, geometry:shape(l)}; }), d = {type:'FeatureCollection', features:F};
    if(!s){ gl.addSource(n, {type:'geojson', data:d, tolerance:.4, buffer:32}); const A = (k, type, filter, paint, layout)=>{ gl.addLayer({id:`${n}:${k}`, type, source:n, filter, paint, ...(layout ? {layout} : {})}, 'top'); return `${n}:${k}`; }, near = n === 'VtownPane' || n === 'VlandPane' ? k=>['interpolate', ['linear'], ['zoom'], 11.5, fs(k), 13, ['*', n === 'VlandPane' ? 0 : .1, fs(k)]] : fs;      // 放大到街道時，鄉鎮著色淡出，看得到底圖與建物
      s = src[n] = {v:1, L:[A('f', 'fill', ['all', ['==', ['get', 'p'], 0], ['==', ['get', 'a'], 1]], {'fill-color':col('fc'), 'fill-opacity':near('fo'), 'fill-antialias':false}), A('l', 'line', ['all', ['==', ['get', 'p'], 0], ['!', ['has', 'da']]], {'line-color':col('lc'), 'line-width':fs('lw'), 'line-opacity':fs('lo')}, {'line-join':'round', 'line-cap':'round'}),
        A('d', 'line', ['all', ['==', ['get', 'p'], 0], ['has', 'da']], {'line-color':col('lc'), 'line-width':fs('lw'), 'line-opacity':fs('lo'), 'line-dasharray':['array', 'number', ['get', 'da']]}, {'line-join':'round'}), A('c', 'circle', ['==', ['get', 'p'], 1], {'circle-color':col('fc'), 'circle-opacity':fs('fo'), 'circle-radius':fs('r'), 'circle-stroke-color':col('lc'), 'circle-stroke-width':fs('lw'), 'circle-stroke-opacity':fs('lo'), 'circle-pitch-alignment':'viewport'})]}; have = []; }
    else{ gl.removeFeatureState({source:n}); gl.getSource(n).setData(d); }
    s.ids = ids; s.st = st; return;
  }
  for(const [id, y] of st){ const o = s.st.get(id); let c = null; for(const k in y) if(y[k] !== o[k]) (c = c || {})[k] = y[k]; if(c) gl.setFeatureState({source:n, id}, c); } s.st = st;
}
const fade = (l, op)=>l.options.pane === 'hazPane' ? ['interpolate', ['linear'], ['zoom'], 12, op, 14, op * .75] : l.options.pane === 'townPane' ? ['interpolate', ['linear'], ['zoom'], 11.5, op, 13, op * .1] : op;
function raster(k, l, op){
  let s = src[k], sig, def, B = l._bounds;
  if(l instanceof L.ImageOverlay){ const e = l._image, cv = e instanceof HTMLCanvasElement, u = cv ? '' : typeof l._url === 'string' ? new URL(l._url, location.href).href : e && e.src; if(!cv && !u) return; sig = `${cv ? 'c' : u}|${B.toBBoxString()}`; const n = B.getNorth(), so = B.getSouth(), e1 = B.getEast(), w = B.getWest(), q = [[w, n], [e1, n], [e1, so], [w, so]]; def = cv ? {type:'canvas', canvas:e, coordinates:q, animate:false} : {type:'image', url:u, coordinates:q};
    if(s && s.sig === sig && cv && s.ver !== e._v){ s.ver = e._v; const o = gl.getSource(k); o.play(); gl.once('render', ()=>gl.getSource(k) && o.pause()); gl.triggerRepaint(); } if(cv) def._v = e._v; }
  else if(l instanceof L.TileLayer){ const o = l.options, sub = Array.isArray(o.subdomains) ? o.subdomains[0] : (o.subdomains || 'a')[0]; let u = L.Util.template(l._url, {...o, s:sub, r:'', z:'{z}', x:'{x}', y:'{y}'}); if((o.className || '').includes('haz-brown')) u = 'brown://' + u.replace(/^https:\/\//, ''); sig = u; def = {type:'raster', tiles:[u], tileSize:256, minzoom:o.minNativeZoom || 0, maxzoom:o.maxNativeZoom || 18}; }
  else{ sig = `leaf${l._leaflet_id}v${l._ver || 0}`; def = {type:'raster', tiles:[`leaf://${l._leaflet_id}/{z}/{x}/{y}`], tileSize:256, minzoom:l.options.minNativeZoom || 0, maxzoom:l.options.maxNativeZoom || 18}; }
  if(s && s.sig !== sig){ drop(k); s = null; }
  if(!s){ const ver = def._v; delete def._v; gl.addSource(k, def); gl.addLayer({id:k, type:'raster', source:k, paint:{'raster-opacity':fade(l, op), 'raster-fade-duration':0}}, 'top'); src[k] = {sig, L:[k], op, ver}; have = []; }
  else if(s.op !== op){ s.op = op; gl.setPaintProperty(k, 'raster-opacity', fade(l, op)); }
}

// ── 點選與滑鼠：找出 3D 畫面上的是哪一個 2D 圖形，再交給它原本的反應 ───────────
function events(){
  const cv = gl.getCanvas(); cv._leaflet_disable_events = true; let over = null, raf = 0, last = null;
  const hit = e=>{ const r = div.getBoundingClientRect(), Ls = Object.keys(src).filter(n=>src[n].v).flatMap(n=>src[n].L.filter(k=>gl.getLayer(k))); if(!Ls.length) return null; for(const f of gl.queryRenderedFeatures([e.clientX - r.left, e.clientY - r.top], {layers:Ls})){ if(!f.properties.i) continue; const l = map._layers[f.id]; if(l && ['click', 'mouseover', 'mousemove'].some(t=>l.listens(t, true))) return l; } return null; };      // 界線這類沒有反應的圖形不擋住下面的鄉鎮
  const out = e=>{ if(over){ const l = over; over = null; map._fireDOMEvent(e, 'mouseout', [l]); } };
  cv.addEventListener('mousemove', e=>{ last = e; if(raf || !V.on) return; raf = setTimeout(()=>{ raf = 0; if(!V.on || !last || last.buttons || gl.isMoving()) return; const l = hit(last); if(l !== over){ out(last); if(l){ over = l; map._fireDOMEvent(last, 'mouseover', [l]); } } cv.style.cursor = l && l.listens('click', true) ? 'pointer' : ''; map._fireDOMEvent(last, 'mousemove', over ? [over] : false); }, 33); });
  cv.addEventListener('mouseout', e=>{ out(e); map._fireDOMEvent(e, 'mouseout', false); });
  gl.on('movestart', ()=>last && out(last)); gl.on('click', e=>{ const o = e.originalEvent, q = gl.getLayer('nb') && gl.queryRenderedFeatures(e.point, {layers:['nb']})[0]; if(q && NB[q.properties.i] && window.Places){ Places.at = Date.now(); Places.open(NB[q.properties.i].s, true); return; } const l = hit(e.originalEvent); map._fireDOMEvent(e.originalEvent, 'click', l ? [l] : false); });
}

// ── 建物 ─────────────────────────────────
const tiles = new Map(); let order = [], busy = 0, _nt = 0;                        // 'x/y' → {c:[{D, M}], w:淹水深度貼圖}
const list = ()=>{ const c = gl.getCenter(), z = gl.getZoom(); if(z < 13.2) return []; const cx = lng2x(c.lng) * N14, cy = lat2y(c.lat) * N14, b = gl.getBearing() * Math.PI / 180, f = z < 15 ? .3 : .55, fx = cx + Math.sin(b) * f, fy = cy - Math.cos(b) * f;      // 往看的方向多載一點
  const r = z >= 16 ? 1.7 : z >= 15 ? 2.3 : 3.2, cap = (V.flat ? z >= 16 ? 9 : z >= 15 ? 16 : 30 : 9) * (SMALL ? .6 : 1) * [1, .8, .6, .5][Q.lv], A = []; for(let x = Math.floor(fx - r); x <= fx + r; x++) for(let y = Math.floor(fy - r); y <= fy + r; y++){ const d = Math.hypot(x + .5 - fx, y + .5 - fy); if(d < r + .4) A.push([d, x, y]); } return A.sort((a, b)=>a[0] - b[0]).slice(0, cap); };
//  這塊圖磚的水深貼圖：八種雨量（rain-core.js 的 NODE）各一個通道，放兩張；雨量在中間時由顯示卡內插。淹水圖磚（第 13 層）一塊對四塊建物圖磚
async function depthTex(x, y){
  const h = I.hour(), T = await FR.tile(h, 13, x >> 1, y >> 1); if(!T) return null; const n = 128, N = FR.NODE[h], A = [new Uint8Array(n * n * 4), new Uint8Array(n * n * 4)], ox = (x & 1) * n, oy = (y & 1) * n; let any = false;
  for(let j = 0; j < n; j++) for(let i = 0; i < n; i++){ const p = (oy + j) * 256 + ox + i; if(T[p] === FR.NO) continue; any = true; for(let k = 0; k < 8; k++) A[k >> 2][(j * n + i) * 4 + (k & 3)] = Math.min(255, Math.round(FR.depth(T, h, N[k], p, FR.N1) * 50)); } return any ? A : null;
}
async function load(k, x, y){ const T = {x, y, c:[], w:null, use:performance.now()}; tiles.set(k, T); busy++; try{ const w = depthTex(x, y).then(a=>{ T.w = a; }).catch(e=>console.warn('淹水圖', e.message)); T.c = await I.tile(x, y, true); await w; T.ok = true; }catch(e){ console.warn('建物', k, e.message); tiles.delete(k); } busy--; gl.triggerRepaint(); if(!busy) hills(); }
function near(){ clearTimeout(_nt); _nt = setTimeout(()=>{ if(!V.on || !IS.D) return; const A = list(), want = new Set(A.map(([, x, y])=>`${x}/${y}`)), ch = [...want].join() !== order.join(); order = [...want]; for(const [, x, y] of A){ const k = `${x}/${y}`, t = tiles.get(k); if(t) t.use = performance.now(); else load(k, x, y); }
  if(window.Gov3D) Gov3D.near(); const old = [...tiles].filter(([k, t])=>!want.has(k) && t.ok).sort((a, b)=>a[1].use - b[1].use); for(const [k, t] of old.slice(0, Math.max(0, old.length - 14))){ city.free(t); tiles.delete(k); } if(ch && !busy) hills(); gl.triggerRepaint(); }, 90); }
const PALG = `vec3 pal(float d){ vec3 c = vec3(.725,.859,.973); c = mix(c, vec3(.486,.725,.933), smoothstep(.40,.60,d)); c = mix(c, vec3(.239,.545,.839), smoothstep(.85,1.15,d)); c = mix(c, vec3(.102,.341,.671), smoothstep(1.8,2.2,d)); return mix(c, vec3(.039,.165,.400), smoothstep(2.8,3.2,d)); }`;
const VB = `#version 300 es
in vec2 aP; in vec2 aZ; in vec4 aD; in vec4 aE; in vec2 aN; in vec2 aF; uniform mat4 uM; uniform float uK; uniform vec4 uW; uniform vec4 uX; out float vZ; out float vT; out float vD; out vec3 vN; out vec2 vQ; flat out float vH;
void main(){ vZ = aZ.x*.1; vT = aZ.y*.1; vD = (dot(aD, uW) + dot(aE, uX))*.02; vN = vec3(aN/127., aF.x/127.); float top = (max(1., floor(vT/3.3 + .5)) - 1.)*3.3; vQ = aP/8192.; vH = (mod(aF.y, 2.) < .5 && vD >= 1. && top < vD) ? 1. : 0.; gl_Position = uM*vec4(aP/8192., vZ*uK, 1.); }`;      // vH：沒有不淹水的樓層（與 impact.js 的 trapped 相同）
const FB = `#version 300 es
precision highp float; in float vZ; in float vT; in float vD; in vec3 vN; in vec2 vQ; flat in float vH; uniform float uPx; uniform float uS; uniform sampler2D uC; out vec4 o; ${PALG}
void main(){ if(texture(uC, vQ).r > .5) discard; float roof = step(.5, vN.z), wet = smoothstep(.22,.32,vD); vec3 base = mix(vec3(.87,.89,.905), vec3(.965,.972,.98), roof);
  float L = roof > .5 ? 1. : .74 + .20*dot(normalize(vN.xy + 1e-5), normalize(vec2(-.62,-.78))) + .10*clamp(vZ/max(vT,3.),0.,1.);
  vec3 c = base*L;
  if(roof < .5){ float fl = abs(fract(vZ/3.2 + .5) - .5)*3.2; c *= 1. - .10*(1. - smoothstep(0., .10 + uPx, fl))*clamp(1.6 - uPx*2., 0., 1.); }
  vec3 p = pal(vD); c = mix(c, p*mix(.86, 1., roof), wet*(roof > .5 ? .92 : .34));
  if(vH > .5) c = mix(c, vec3(.91,.263,.18)*L, roof > .5 ? .95 : .72);
  if(roof < .5 && vD > .05){ float u = 1. - smoothstep(vD - .04, vD + .04, vZ); c = mix(c, p*.78, u*.80); float l = 1. - smoothstep(0., .07 + uPx*.8, abs(vZ - vD)); c = mix(c, vec3(.93,.98,1.), l*.85*step(.2, vD)); }
  o = vec4(c, 1.); }`;
//  水體：水面高度取四個相鄰格裡最深的，邊緣才會像切開的水塊、有側面，而不是斜坡；近看時由下往上疊好幾層半透明的水，看得到厚度（uL＝這一層在水深的幾成）
//  波紋：四道不同方向的正弦波疊加求法線（Tessendorf 2001 的簡化作法），反光用 Fresnel（Schlick 1994, Computer Graphics Forum 13, 233）
const VW = `#version 300 es
in vec2 aP; uniform mat4 uM; uniform float uK; uniform vec4 uW; uniform vec4 uX; uniform float uL; uniform float uS; uniform float uNr; uniform sampler2D uT; uniform sampler2D uU; out vec2 vP; out float vT;
float d(ivec2 p){ p = clamp(p, ivec2(0), ivec2(127)); return (dot(texelFetch(uT, p, 0), uW) + dot(texelFetch(uU, p, 0), uX))*5.1; }
void main(){ vP = aP; ivec2 p = ivec2(aP*128. - .5 + .001); float a = max(max(d(p), d(p + ivec2(1,0))), max(d(p + ivec2(0,1)), d(p + ivec2(1,1)))), b = (dot(textureLod(uT, aP, 0.), uW) + dot(textureLod(uU, aP, 0.), uX))*5.1; vT = mix(b, a, uNr); vec2 q = aP*2234.; float w = (sin(q.x*.42 + uS*1.9) + sin(q.y*.53 - uS*1.6) + sin((q.x + q.y)*.31 + uS*2.3))*.018*uNr*step(.3, vT); gl_Position = uM*vec4(aP, max(0., vT*uL + w*uL)*uK, 1.); }`;      // 格網只負責起伏；水深、顏色、邊界在下面逐點取樣，所以格網可以很疏
const FW = `#version 300 es
precision highp float; in vec2 vP; in float vT; uniform sampler2D uT; uniform sampler2D uU; uniform vec4 uW; uniform vec4 uX; uniform float uS; uniform float uPx; uniform float uL; uniform float uNr; uniform vec3 uV; out vec4 o; ${PALG}
vec2 wv(vec2 q, float k, vec2 d, float s){ return d*k*cos(dot(q, d)*k + uS*s); }
void main(){ float vD = (dot(textureLod(uT, vP, 0.), uW) + dot(textureLod(uU, vP, 0.), uX))*5.1, cut = mix(.12, max(.12, vT*.42), uNr); if(vD < cut) discard; vec2 q = vP*2234.; float deep = mix(vD, vT, uNr); vec3 c = pal(deep);
  if(uL < .99){ float e = 1. - smoothstep(0., .12, vD - cut); o = vec4(mix(c*.62, vec3(.72,.88,1.), e*.5), 1.)*mix(.13, .34, e); return; }
  float far = clamp(uPx*.28, 0., 1.), a1 = clamp(1.5 - uPx*.9, 0., 1.);
  vec2 g = (wv(q, .050, vec2(.83,.55), 1.1) + wv(q, .071, vec2(-.42,.91), 1.5) + wv(q, .113, vec2(.98,-.17), 2.0))*1.25 + a1*(wv(q, .42, vec2(.6,.8), 2.2)*.10 + wv(q, .61, vec2(-.9,.42), 2.9)*.07 + wv(q, 1.07, vec2(.2,-.98), 3.7)*.035);
  vec3 n = normalize(vec3(-g*mix(1., .38, far), 1.)), v = normalize(uV); float f = .03 + .97*pow(1. - max(dot(n, v), 0.), 5.), s = pow(max(dot(reflect(-normalize(vec3(-.45,.55,.62)), n), v), 0.), 60.);
  c *= .93 + .55*(g.x*.6 - g.y*.8); c = mix(c, vec3(.62,.82,.99), clamp(f, 0., .42)); c += s*vec3(1.,.97,.88)*.55;
  float e = vD - cut, foam = (1. - smoothstep(.0, mix(.16, .30, uNr), e))*(.62 + .38*sin(e*34. - uS*2.6 + q.x*.06)); c = mix(c, vec3(.95,.99,1.), foam*.72);
  float al = mix(.66, .88, clamp(deep/2.5, 0., 1.))*mix(smoothstep(.10, .26, vD), 1., uNr); al = max(al, foam*.8); o = vec4(c*al, al); }`;
const mul = (m, x, y, s)=>{ const r = new Float32Array(16); for(let i = 0; i < 4; i++){ r[i] = m[i] * s; r[4 + i] = m[4 + i] * s; r[8 + i] = m[8 + i]; r[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i]; } return r; };      // 以圖磚左上角為原點，避免單精度抖動
//  → 八種雨量的權重。影響建物開著時看它的雨量；沒開時跟著地圖上的雨量情境（依預報時用畫面中心那個鄉鎮市區的雨量）
const wave = ()=>V.flat && gl.getZoom() >= 13.6 && !!window.Rain && !!_haz.flood;
//  smooth＝畫水面時用：雨量改變後水位漸漸升降，不是直接跳過去
let _wm = null; const ease = (h, mm, go)=>{ if(!go) return FR.weight(h, mm); if(!_wm || _wm[0] !== h || CALM) _wm = [h, mm]; else if(_wm[1] !== mm){ const d = mm - _wm[1]; _wm[1] = Math.abs(d) < 3 ? mm : _wm[1] + d * .2; gl.triggerRepaint(); } return FR.weight(h, _wm[1]); };
const wet = go=>{ if(IS.on && IS.haz !== 'flood') return new Float32Array(8); if(IS.on && !(window.Rain && Rain.custom() && _haz.flood)) return ease(IS.h, IS.R, go); if(!window.Rain || !_haz.flood) return new Float32Array(8); if(Rain.custom()) return go ? FR.weight(...Rain.vis()) : FR.weight(Rain.flood().h, Rain.flood().mm); const c = gl.getCenter(), t = _townAtLatLng(c.lat, c.lng); return ease(24, t ? Rain.eq24(t.county + t.township) : 0, go); };
const city = {id:'city', type:'custom', renderingMode:'3d',
  onAdd(m, g){
    this.gl = g; const sh = (t, s)=>{ const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); if(!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(x)); return x; };
    const pg = (v, f, A)=>{ const p = g.createProgram(); g.attachShader(p, sh(g.VERTEX_SHADER, v)); g.attachShader(p, sh(g.FRAGMENT_SHADER, f)); A.forEach((a, i)=>g.bindAttribLocation(p, i, a)); g.linkProgram(p); if(!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p)); const u = {}; for(let i = 0; i < g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i++){ const n = g.getActiveUniform(p, i).name; u[n] = g.getUniformLocation(p, n); } return {p, u}; };
    this.B = pg(VB, FB, ['aP', 'aZ', 'aD', 'aE', 'aN', 'aF']); this.W = pg(VW, FW, ['aP']);
    this.gv = (SMALL ? [64, 32] : [128, 48]).map(n=>{ const a = new Float32Array((n + 1) * (n + 1) * 2), ix = new Uint16Array(n * n * 6); let q = 0; for(let y = 0; y <= n; y++) for(let x = 0; x <= n; x++){ a[q++] = x / n; a[q++] = y / n; }      // 水面：近的用密格網、遠的用疏格網，高度由貼圖決定
      q = 0; for(let y = 0; y < n; y++) for(let x = 0; x < n; x++){ const c = y * (n + 1) + x; ix[q++] = c; ix[q++] = c + 1; ix[q++] = c + n + 2; ix[q++] = c; ix[q++] = c + n + 2; ix[q++] = c + n + 1; }
      const v = g.createVertexArray(); g.bindVertexArray(v); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, a, g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ELEMENT_ARRAY_BUFFER, ix, g.STATIC_DRAW); return [v, ix.length]; }); g.bindVertexArray(null);
  },
  up(T){ const g = this.gl;
    for(const r of T.c) if(!r.vao && r.M){ r.vao = g.createVertexArray(); g.bindVertexArray(r.vao); r.vb = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, r.vb); g.bufferData(g.ARRAY_BUFFER, r.M.vtx, g.STATIC_DRAW); [[2, g.SHORT, 0], [2, g.UNSIGNED_SHORT, 4], [4, g.UNSIGNED_BYTE, 8], [4, g.UNSIGNED_BYTE, 12], [2, g.BYTE, 16], [2, g.UNSIGNED_BYTE, 18]].forEach(([n, t, o], i)=>{ g.enableVertexAttribArray(i); g.vertexAttribPointer(i, n, t, false, 20, o); }); r.ib = g.createBuffer(); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, r.ib); g.bufferData(g.ELEMENT_ARRAY_BUFFER, r.M.idx, g.STATIC_DRAW); r.n = r.M.idx.length; r.cut = r.M.cut; r.M = null; g.bindVertexArray(null); }
    if(T.w && !T.tex){ T.tex = T.w.map(w=>{ const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, 128, 128, 0, g.RGBA, g.UNSIGNED_BYTE, w); for(const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v); return t; }); T.w = null; } },
  free(T){ const g = this.gl; if(!g) return; for(const r of T.c) if(r.vao){ g.deleteVertexArray(r.vao); g.deleteBuffer(r.vb); g.deleteBuffer(r.ib); } if(T.tex) T.tex.forEach(t=>g.deleteTexture(t)); if(T.ct) g.deleteTexture(T.ct); },
  render(g, a){ if(gl.getZoom() < 13) return; const m = a.defaultProjectionData.mainMatrix; if(!V.flat){ if(window.Gov3D) Gov3D.draw(g, m, maplibregl.MercatorCoordinate.fromLngLat(gl.getCenter(), 1).z * V.ex, false, mul); return; } const w = wet(true), c = gl.getCenter(), k = maplibregl.MercatorCoordinate.fromLngLat(c, 1).z * V.ex, px = 156543 * Math.cos(c.lat * Math.PI / 180) / 2 ** (gl.getZoom() + 1), T0 = this.see(px); for(const [T] of T0) this.up(T); let tri = 0;
    g.enable(g.DEPTH_TEST); g.depthFunc(g.LEQUAL); g.depthMask(true); g.disable(g.BLEND); g.disable(g.CULL_FACE); g.useProgram(this.B.p); g.uniform1f(this.B.u.uK, k); g.uniform4fv(this.B.u.uW, w.subarray(0, 4)); g.uniform4fv(this.B.u.uX, w.subarray(4)); g.uniform1f(this.B.u.uPx, px); g.uniform1i(this.B.u.uC, 2);
    for(const [T, q] of T0){ this.mask(T); g.uniformMatrix4fv(this.B.u.uM, false, mul(m, T.x / N14, T.y / N14, 1 / N14)); for(const r of T.c) if(r.vao){ const h = q * [.8, 1.2, 1.8, 2.5][Q.lv] / V.ex; let f = 0; for(const [t, i] of r.cut) if(t <= h) f = i; g.bindVertexArray(r.vao); g.drawElements(g.TRIANGLES, r.n - f, g.UNSIGNED_INT, f * 4); tri += (r.n - f) / 3; } }      // 牆在畫面上不到一個像素高的就不畫，屋頂照畫
    if(window.Gov3D) tri += Gov3D.draw(g, m, k, true, mul);
    if(w.some(v=>v)){ const nr = Q.lv > 1 || SMALL ? 0 : Math.max(0, Math.min(1, 1.9 - px * 1.6)), p = gl.getPitch() * Math.PI / 180, br = gl.getBearing() * Math.PI / 180, nl = Q.lv ? 2 : px < .5 ? 5 : 3, LY = nr > .05 ? Array.from({length:nl}, (_, i)=>(i + 1) / (nl + 1)) : []; g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.depthMask(false); g.useProgram(this.W.p); g.uniform1i(this.W.u.uT, 0); g.uniform1i(this.W.u.uU, 1); g.uniform1f(this.W.u.uK, k); g.uniform4fv(this.W.u.uW, w.subarray(0, 4)); g.uniform4fv(this.W.u.uX, w.subarray(4)); g.uniform1f(this.W.u.uS, performance.now() / 1000 % 1000); g.uniform1f(this.W.u.uPx, px); g.uniform3f(this.W.u.uV, -Math.sin(br) * Math.sin(p), Math.cos(br) * Math.sin(p), Math.cos(p));
      for(const [T, q] of T0) if(T.tex){ const hi = q < 1.7 && !Q.lv, [v, n] = this.gv[hi ? 0 : 1], nb = hi ? nr : 0; g.uniform1f(this.W.u.uNr, nb); g.bindVertexArray(v); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, T.tex[1]); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, T.tex[0]); g.uniformMatrix4fv(this.W.u.uM, false, mul(m, T.x / N14, T.y / N14, 1 / N14)); if(nb > .05 && q < 1){ const [v1, n1] = this.gv[1]; g.bindVertexArray(v1); for(const l of LY){ g.uniform1f(this.W.u.uL, l); g.drawElements(g.TRIANGLES, n1, g.UNSIGNED_SHORT, 0); tri += n1 / 3; } g.bindVertexArray(v); } g.uniform1f(this.W.u.uL, 1); g.drawElements(g.TRIANGLES, n, g.UNSIGNED_SHORT, 0); tri += n / 3; } g.depthMask(true); }
    g.bindVertexArray(null); Q.tri = tri; Q.vis = T0.length; },
  //  官方模型蓋到的格子
  mask(T){ const g = this.gl, q = window.Gov3D && Gov3D.S.on && Gov3D.cover.get(`${T.x}/${T.y}`); if(!this.nil){ this.nil = g.createTexture(); g.bindTexture(g.TEXTURE_2D, this.nil); g.texImage2D(g.TEXTURE_2D, 0, g.R8, 1, 1, 0, g.RED, g.UNSIGNED_BYTE, new Uint8Array(1)); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST); } if(q && T.cv !== q.v){ T.cv = q.v; const a = new Uint8Array(16384); for(let i = 0; i < 16384; i++) a[i] = q.n[i] > 0 ? 255 : 0; if(!T.ct) T.ct = g.createTexture(); g.bindTexture(g.TEXTURE_2D, T.ct); g.pixelStorei(g.UNPACK_ALIGNMENT, 1); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false); g.texImage2D(g.TEXTURE_2D, 0, g.R8, 128, 128, 0, g.RED, g.UNSIGNED_BYTE, a); for(const [k, v] of [[g.TEXTURE_MIN_FILTER, g.NEAREST], [g.TEXTURE_MAG_FILTER, g.NEAREST], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v); } g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, q && T.ct || this.nil); g.activeTexture(g.TEXTURE0); },
  //  看得到的圖磚，和它最近的一角每個像素是幾公尺
  see(px){ const f = flat(), {width:w, height:h} = gl.transform, R = []; for(const k of order){ const T = tiles.get(k); if(!T || !T.ok) continue; const A = [[0, 0], [1, 0], [0, 1], [1, 1], [.5, .5]].map(([i, j])=>f.to((T.x + i) / N14, (T.y + j) / N14, 0)), B = A.filter(Boolean); if(!B.length) continue; if(B.length === 5 && (B.every(p=>p[0] < 0) || B.every(p=>p[0] > w) || B.every(p=>p[1] < 0) || B.every(p=>p[1] > h + 400))) continue; R.push([T, B.length < 5 ? px * .5 : px * Math.min(...B.map(p=>p[2])) / f.D]); } return R; }};
//  坡地：跟著地形起伏的立體建物
const dep = ()=>{ const w = [...wet()]; return ['+', ...w.map((v, i)=>['*', ['get', 'd' + i], v])]; };
const colour = ()=>IS.on && IS.haz === 'slope' ? ['case', ['all', ['>', ['get', 'a'], 0], ['<=', ['get', 'a'], IS.E]], I.HOT, ['>=', ['get', 'a'], 0], I.ZONE, '#e9edf1'] : ['let', 'd', dep(), ['case', ['all', ['>=', ['var', 'd'], 1], ['<', ['get', 't'], ['var', 'd']]], I.HOT, ['step', ['var', 'd'], '#e9edf1', .3, I.PAL[0], .5, I.PAL[1], 1, I.PAL[2], 2, I.PAL[3], 3, I.PAL[4]]]];
let _hc = ''; function hills(){
  if(!V.on || !gl.getSource('sb')) return; const go = !V.flat && gl.getZoom() >= 13, key = go ? order.filter(k=>(tiles.get(k) || {}).ok).join() : ''; if(key === _hc) return; _hc = key; const F = [];
  if(go) for(const k of order){ const T = tiles.get(k); if(!T || !T.ok || F.length > 28000) continue; for(const {D} of T.c) for(let i = 0; i < D.n; i++){ const r = [], z = D.zone[i] >= 0 ? IS.Z[D.zones[D.zone[i]]] : null, no = D.fl[i] & 1; for(let j = D.at[i]; j < D.at[i + 1]; j++) r.push([x2lng((T.x + D.xy[2 * j] / EXT) / N14), y2lat((T.y + D.xy[2 * j + 1] / EXT) / N14)]); if(window.Gov3D && Gov3D.covered(r[0][0], r[0][1])) continue; r.push(r[0]); F.push({type:'Feature', properties:{h:D.h[i] / 2, b:D.base[i] / 2, a:D.zone[i] >= 0 ? z ? z[1] : 0 : -1, t:no ? 999 : (I.floors(D.h[i]) - 1) * 3.3, ...Object.fromEntries(FR.NODE[D.h_ || 24].map((mm, k)=>['d' + k, +FR.depth(D.th, D.h_ || 24, mm, i * 5).toFixed(2)]))}, geometry:{type:'Polygon', coordinates:[r]}}); } }
  gl.getSource('sb').setData({type:'FeatureCollection', features:F});
}
//  改變高度放大倍率：已經有地形時只改倍率。再呼叫一次 setTerrain 的話，函式庫會另外建一組畫布（約 200 MB 顯示卡記憶體），舊的不釋放，
//  縮放幾次就累積到 1 GB 以上，愈用愈卡，關圖層也不會恢復（實測：來回縮放 3 次，159 MB → 1,452 MB）
function relief(ex){
  const t = gl.terrain, T = gl.transform; if(!ex || !t){ gl.setTerrain(ex ? {source:'dem', exaggeration:ex} : null); demNew(); if(gl.terrain) gl.terrain.meshSize = 64; return; }
  demNew(); t.exaggeration = ex; t.options = {...t.options, exaggeration:ex}; t.tileManager.freeRtt(); T.setMinElevationForCurrentTile(t.getMinTileElevationForLngLatZoom(T.center, T.tileZoom)); T.setElevation(t.getElevationForLngLatZoom(T.center, T.tileZoom)); gl.triggerRepaint();
}
//  平地：建物貼著平面，關掉地形；坡地與縮小時：開地形
let _gn = 0, _tx = null, _wv = false; async function ground(){
  const n = ++_gn, z = gl.getZoom(); let flat = false; if(z >= 13 && !(IS.on && IS.haz === 'slope')) flat = !await hilly(gl.getCenter()); if(n !== _gn || !V.on) return; const ex = flat ? 0 : V.ex;
  if(V.flat !== flat){ V.flat = flat; _hc = null; near(); hills(); } if(ex !== _tx){ _tx = ex; relief(ex); } const wv = wave(); if(wv !== _wv){ _wv = wv; sync(); } if(gl.getLayer('sb')) gl.setLayoutProperty('sb', 'visibility', flat ? 'none' : 'visible');
}
const DASH = Array.from({length:14}, (_, i)=>{ const p = i / 14 * 7; return p < 3 ? [p, 4, 3 - p, 0] : [0, p - 3, 3, 7 - p]; });      // 讓虛線沿溪流往下游走
function flowOn(){ if(!IS.flow || gl.getSource('flow')) return; gl.addSource('flow', {type:'geojson', data:IS.flow}); gl.addLayer({id:'flow', type:'line', source:'flow', filter:['==', ['get', 'k'], ''], paint:{'line-color':'#8a1f0f', 'line-width':['interpolate', ['linear'], ['zoom'], 11, 2.5, 16, 8], 'line-dasharray':[0, 4, 3]}}, 'city'); }
//  有名字的建物（學校、收容所、醫院…，places.js 對到的）：外面包一層它的顏色
let NB = []; function named(H){ if(H) NB = H; if(H && window.Models) Models.set(H); if(!gl || !ready() || !gl.getSource) return; const d = {type:'FeatureCollection', features:V.on ? NB.map((b, i)=>{ const n = b.r.length, cx = b.r.reduce((a, p)=>a + p[0], 0) / n, cy = b.r.reduce((a, p)=>a + p[1], 0) / n, g = p=>{ const dx = (p[0] - cx) * 101e3, dy = (p[1] - cy) * 111e3, l = Math.hypot(dx, dy) || 1, f = (l + .5) / l; return [cx + (p[0] - cx) * f, cy + (p[1] - cy) * f]; }, r = b.r.map(g); return {type:'Feature', id:i, properties:{i, c:b.col, h:Math.max(3, b.h) + .6}, geometry:{type:'Polygon', coordinates:[[...r, r[0]]]}}; }) : []}, s = gl.getSource('nb'); if(s) s.setData(d); else if(d.features.length){ gl.addSource('nb', {type:'geojson', data:d}); gl.addLayer({id:'nb', type:'fill-extrusion', source:'nb', minzoom:13, paint:{'fill-extrusion-color':['get', 'c'], 'fill-extrusion-height':['*', ['get', 'h'], V.ex], 'fill-extrusion-opacity':window.Models ? 0 : .94}}); } }
function level(){ if(!V.on || !ready() || !gl.getLayer('sb')) return; gl.setPaintProperty('sb', 'fill-extrusion-color', colour()); if(gl.getLayer('flow')) gl.setFilter('flow', IS.on && IS.haz === 'slope' ? ['all', ['>', ['get', 'a'], 0], ['<=', ['get', 'a'], IS.E]] : ['==', ['get', 'k'], '']); gl.triggerRepaint(); }
let _lv = 0, _df = 0; function frame(n){ if(!V.on) return; if(gl.getLayer('flow') && !CALM && IS.on && IS.haz === 'slope' && n - _df > 90){ _df = n; gl.setPaintProperty('flow', 'line-dasharray', DASH[Math.floor(n / 90) % DASH.length]); } if(IS.play && !document.hidden) gl.triggerRepaint(); else pump(n); requestAnimationFrame(frame); }
//  一格要多久：畫面忙不過來時降到一秒 4 格，再慢就停，不跟操作搶
//  動態效果隔多久畫一格：看這台電腦實際的畫面速度，跟不上就拉長
let _pw = 0, _pf = 0, _pe = 16; const beat = ()=>_pe < 22 ? 40 : _pe < 40 ? 66 : _pe < 75 ? 120 : _pe < 160 ? 260 : 2500; function pump(n){ const d = n - _pf; _pf = n; if(CALM || document.hidden || !wave() || gl.isMoving()) return; _pe += (Math.min(d, 1500) - _pe) * .1; if(window.Fx && Fx.nap) return; const gap = beat(); if(n - _pw >= gap && wet().some(v=>v)){ _pw = n; gl.triggerRepaint(); } }
//  換延時（6、12、24 小時）：每一棟與水面的八種雨量都不同，已經載入的重做
let H3 = 24; function hour(){ const h = I.hour(); if(h === H3) return; H3 = h; for(const [k, t] of [...tiles]) if(t.ok){ city.free(t); tiles.delete(k); } order = []; _hc = null; near(); }
if(window.Rain) Rain.on(()=>{ if(!V.on) return; hour(); level(); sync(); });
I.on(w=>{ if(!V.on) return; hour(); if(w === 'dur') return level(); if(w === 'haz' || w === 'on' || w === 'off'){ flowOn(); _hc = null; near(); hills(); ground(); level(); sync(); } else{ const t = performance.now(); if(t - _lv > 140 || !IS.play){ _lv = t; level(); } } });

// ── 控制鈕 ─────────────────────────────────
const IC = {spin:'<path d="M20 12a8 8 0 1 1-2.500-5.800"/><path d="M20 3v4.500h-4.500"/>', x2:'<path d="M5 20V10h5v10M14 20V4h5v16M3 20h18"/>', base:'<path d="M4 6h16v12H4z"/><path d="m4 15 4-4 4 4 3-3 5 5"/>', north:'<path d="m12 3 4.500 16-4.500-3-4.500 3z"/>', eye:'<path d="M3 18c2 0 2-1.400 4.500-1.400S10 18 12 18s2-1.400 4.500-1.400S19 18 21 18"/><path d="M6 13V6h5v7M14 13V3.500h4V13"/>', gov:'<path d="M3 10 12 4l9 6M5 10v9M19 10v9M3 20h18M9.500 19v-6h5v6"/>'};
function ctl(){
  if($('v3-ctl')) return; const e = document.createElement('div'); e.id = 'v3-ctl'; e.className = 'pn'; e.innerHTML = [['north', '回到正北俯視'], ['spin', '環繞'], ['eye', '貼近看水淹到哪裡'], ['x2', '高度放大 2 倍'], ['gov', '國土測繪中心建物模型'], ['base', '空拍底圖']].map(([k, t])=>`<button data-c="${k}" title="${t}" aria-label="${t}"${k === 'north' || k === 'eye' ? '' : ` aria-pressed="${k === 'gov' && window.Gov3D ? Gov3D.S.on : false}"`}><svg viewBox="0 0 24 24" aria-hidden="true">${IC[k]}</svg></button>`).join(''); map.getContainer().appendChild(e); L.DomEvent.disableClickPropagation(e);
  e.onclick = q=>{ const b = q.target.closest('[data-c]'), k = b && b.dataset.c; if(!k) return; if(k === 'north') return gl.easeTo({bearing:0, pitch:gl.getPitch() < 20 ? 58 : 0, duration:CALM ? 0 : 700}); if(k === 'eye') return dive(); let v; if(k === 'gov'){ v = Gov3D.toggle(); _hc = null; hills(); gl.triggerRepaint(); } if(k === 'spin'){ v = V.spin = !V.spin; v ? round() : gl.stop(); } if(k === 'x2'){ v = V.ex === 1; V.ex = v ? 2 : 1; if(gl.getLayer('nb')) gl.setPaintProperty('nb', 'fill-extrusion-height', ['*', ['get', 'h'], V.ex]); gl.setPaintProperty('sb', 'fill-extrusion-height', ['*', ['get', 'h'], V.ex]); _tx = null; ground(); gl.triggerRepaint(); } if(k === 'base'){ v = V.photo = !V.photo; gl.setLayoutProperty('photo', 'visibility', v ? 'visible' : 'none'); gl.setLayoutProperty('emap', 'visibility', v ? 'none' : 'visible'); } b.setAttribute('aria-pressed', v); };
}

//  貼近地面：飛到畫面附近淹得最深、房子最多的地方，鏡頭放低，看得到水在建物的哪個高度
async function dive(){ const c = gl.getCenter(), B = window.BldTip ? await BldTip.deep([c.lng, c.lat]) : null, t = B || [c.lng, c.lat]; gl.flyTo({center:t, zoom:17.9, pitch:74, bearing:gl.getBearing() || -24, duration:CALM ? 0 : 2200, essential:true}); }
// ── 進出 3D ─────────────────────────────────
async function toggle(v){
  v = v == null ? !V.on : v; if(v === V.on || V.busy) return V.on; V.busy = true;
  try{
    if(v){
      await Promise.all([I.base(), DTM.ready]); if(!gl){ quiet(); await make(); gl.addLayer(city, 'top'); if(window.Models) gl.addLayer(Models.layer, 'top'); gl.addSource('sb', {type:'geojson', data:{type:'FeatureCollection', features:[]}}); gl.addLayer({id:'sb', type:'fill-extrusion', source:'sb', minzoom:12.5, paint:{'fill-extrusion-color':'#e9edf1', 'fill-extrusion-height':['*', ['get', 'h'], V.ex], 'fill-extrusion-base':['*', ['get', 'b'], V.ex], 'fill-extrusion-opacity':1}}); gl.moveLayer('top', 'city');
        gl.addSource('land', {type:'geojson', data:{type:'FeatureCollection', features:Object.values(IS.P).map(b=>({type:'Feature', properties:{}, geometry:{type:'MultiPolygon', coordinates:b[4].filter(r=>r.length > 3).map(r=>[[...r, r[0]]])}}))}}); gl.addLayer({id:'land', type:'fill', source:'land', maxzoom:13, paint:{'fill-color':'#41596b', 'fill-antialias':false, 'fill-opacity':['interpolate', ['linear'], ['zoom'], 11, 1, 13, 0]}}, 'emap'); }
      const c = P.getCenter.call(map), z = map.getZoom(); V.on = true; document.body.classList.add('is3d'); div.style.display = ''; gl.resize(); gl.jumpTo({center:[c.lng, c.lat], zoom:z - 1, pitch:0, bearing:0}); patch(true); if(window.Flow) Flow.redo(); ctl(); $('v3-ctl').style.display = ''; sync(); flowOn(); place(); poll = setInterval(()=>{ if(!document.hidden && !gl._dead) sync(); }, 260); level(); await ground(); near(); if(window.Places) Places.houses(); if(window.Gov3D){ if(!Gov3D._b){ Gov3D._b = 1; let h = 0, v = 0, at = 0; DH.push(Gov3D.seatSoon); Gov3D.on(()=>{ if(h) return; h = setTimeout(()=>{ h = 0; if(!V.on) return; credit(); const n = performance.now(); if(v !== Gov3D.S.ver && (!Gov3D.loading || n - at > 3000)){ v = Gov3D.S.ver; at = n; if(!V.flat){ _hc = null; hills(); } } const b = document.querySelector('[data-c=gov]'); if(b){ const [k, t] = Gov3D.state(); b.setAttribute('aria-pressed', Gov3D.S.on); b.dataset.s = k; b.title = `國土測繪中心建物模型：${t}`; b.setAttribute('aria-label', b.title); } }, 350); }); } Gov3D.near(); } requestAnimationFrame(frame);
      const b = z < 13 ? {pitch:52, bearing:-14, zoom:z - 1 + (z < 9 ? .3 : 0), offset:[0, z < 9 && !SMALL ? 24 - (parseFloat(getComputedStyle(document.body).getPropertyValue('--D')) || 0) / 2 : 0]} : {pitch:60, bearing:-24}; CALM ? gl.jumpTo(b) : gl.easeTo({...b, duration:1500});
    }else{
      V.spin = false; gl.stop(); const e = document.querySelector('[data-c=spin]'); if(e) e.setAttribute('aria-pressed', false); if(!CALM) await new Promise(ok=>{ gl.once('moveend', ok); gl.easeTo({pitch:0, bearing:0, duration:600}); setTimeout(ok, 900); });
      const c = gl.getCenter(), z = Math.round(Z()); V.on = false; clearInterval(poll); patch(false); document.body.classList.remove('is3d'); div.style.display = 'none'; $('v3-ctl').style.display = 'none'; document.querySelectorAll('.v3-off').forEach(q=>q.classList.remove('v3-off')); for(const k in map._layers) delete map._layers[k]._v3; for(const k in map._layers) delete map._layers[k]._v3p; P.setView.call(map, [c.lat, c.lng], z, {reset:true, animate:false}); for(const k in map._layers){ const l = map._layers[k]; if(l instanceof L.Renderer) l._reset(); } if(window.Flow) Flow.redo(); try{ _forceFullRedraw(); }catch(q){} if(window.Rain && Rain.lay && Rain.lay._old) Rain.lay.repaint();
    }
  }finally{ V.busy = false; }
  if(window.Scene) Scene.view(V.on);
  return V.on;
}
map.on('resize', ()=>V.on && gl.resize()); map.on('layeradd layerremove', ()=>{ if(V.on && !mute){ clearTimeout(V.q); V.q = setTimeout(()=>{ sync(); place(); }, 40); } }); map.on('popupopen tooltipopen', ()=>V.on && place());
//  環繞：交給地圖自己轉。每一格都改方位會讓每一格都算成一次移動結束，2D 那邊就跟著重來一遍
const round = ()=>{ if(!V.spin) return; clearTimeout(V.rt); V.rt = setTimeout(()=>{ if(V.on && V.spin && !gl.isMoving()) gl.easeTo({bearing:gl.getBearing() + 90, duration:25700, easing:t=>t, essential:true}); }, 80); };
//  2D 的風場粒子在 3D 要跟著視角轉：東西、南北分量 → 畫面方向
const turn = (u, v)=>{ const b = gl.getBearing() * Math.PI / 180, c = Math.cos(gl.getPitch() * Math.PI / 180); return [u * Math.cos(b) + v * Math.sin(b), (v * Math.cos(b) - u * Math.sin(b)) * c]; }, pxPerKm = ()=>1000 / (156543 * Math.cos(gl.getCenter().lat * Math.PI / 180) / 2 ** (gl.getZoom() + 1));
//  現在水面用的雨量（models.js 用來把泡在水裡的部分染色）
const water = ()=>IS.on ? IS.haz === 'flood' ? [IS.h, IS.R] : null : window.Rain && Rain.custom() ? Rain.sim() : null;
window.View3D = {V, beat, high, demAt, rough, onDem:f=>DH.push(f), get demVer(){ return DV; }, water, named, flat, pace, Q, dbg:()=>({order, busy, t:[...tiles].map(([k, t])=>[k, !!t.ok, t.c.length, !!t.tex])}), turn, pxPerKm, toggle, sync, rain, wave, get gl(){ return gl; }, src};
})();
