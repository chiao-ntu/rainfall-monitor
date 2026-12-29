/* 主地圖的 3D 檢視（按 3D 才載入）
   作法：原本的 2D 圖層仍是唯一來源，這裡只把「現在開著的每一層」轉成 3D，所以 2D 能疊的，3D 都能疊；圖示、提示框、點選沿用原本的行為。
     · 向量（鄉鎮著色、界線、道路、潛勢範圍、颱風路徑…）→ 鋪在地形上的面與線；顏色改變時只更新顏色，不重傳形狀。
     · 圖磚與圖片（雲圖、淹水潛勢、雷達、雲頂溫度、水氣…）→ 鋪在地形上的影像。
     · 圖示與提示框 → 仍是原本的 DOM，只是位置改用 3D 投影計算。
   建物：平地用自寫的著色器（外牆畫出水位），坡地改用跟著地形起伏的立體建物。影響範圍的判斷與顏色都來自 impact.js。
   為什麼用 3D：把淹水深度和建物放在同一個畫面，比平面圖更容易看懂會淹到哪裡（Zhu et al. 2025, Progress in Disaster Science；Macchione et al. 2019, Environ. Model. Softw. 111, 510）。
   地形：Mapzen Terrain Tiles，海面以下一律當成 0，不然雷達和雲圖會貼到海底去。 */
(function(){
'use strict';
const I = window.Impact, IS = I.S, {N14, EXT, ZT, RAIN, REP, weight, lng2x, lat2y, x2lng, y2lat} = I, P = L.Map.prototype;
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches, SMALL = matchMedia('(max-width:760px)').matches, $ = i=>document.getElementById(i);
const V = {on:false, busy:false, spin:false, ex:1, photo:false, flat:false, bad:new Set()};
let gl = null, div = null, poll = 0;

// ── 地形、換色與自訂圖磚的通道 ─────────────────────
const canvas = (w, h)=>{ const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }, bytes = c=>new Promise((ok, no)=>c.toBlob(b=>b ? b.arrayBuffer().then(ok, no) : no(new Error('圖磚轉檔失敗')), 'image/png'));
async function pixels(url, sig, f){ const r = await fetch(url, {signal:sig}); if(!r.ok) throw new Error(`HTTP ${r.status}`); const im = await createImageBitmap(await r.blob(), {premultiplyAlpha:'none', colorSpaceConversion:'none'}), c = canvas(im.width, im.height), g = c.getContext('2d', {willReadFrequently:true}); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height); f(d.data); g.putImageData(d, 0, 0); return {data:await bytes(c)}; }
const DEMU = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
function protocols(){
  maplibregl.addProtocol('dem', (q, a)=>pixels(DEMU + q.url.slice(6), a.signal, d=>{ for(let i = 0; i < d.length; i += 4) if(d[i] < 128){ d[i] = 128; d[i + 1] = d[i + 2] = 0; } }));
  maplibregl.addProtocol('brown', (q, a)=>pixels('https://' + q.url.slice(8), a.signal, d=>{ for(let i = 0; i < d.length; i += 4){ const v = d[i + 3] * Math.max(0, Math.min(1, (1.4 * d[i] - .7 * d[i + 1] - .7 * d[i + 2]) / 255)); d[i] = 138; d[i + 1] = 89; d[i + 2] = 43; d[i + 3] = v; } }));      // 與 2D 的 hazBrown 濾鏡相同
  maplibregl.addProtocol('leaf', q=>new Promise((ok, no)=>{ const [id, z, x, y] = q.url.slice(7).split('/').map(Number), l = map._layers[id]; if(!l) return no(new Error('圖層已關閉')); const fin = (e, el)=>e ? no(e) : bytes(el).then(d=>ok({data:d}), no), el = l.createTile({x, y, z}, fin); if(l.createTile.length < 2) fin(null, el); }));
}
//  這附近是平地還是坡地：第 10 層地形圖磚（約 140 公尺一格）取 1.5 公里內的高低差
const dem = new Map(); async function hilly(c){
  const n = 2 ** 10, X = lng2x(c.lng) * n, Y = lat2y(c.lat) * n, k = `10/${Math.floor(X)}/${Math.floor(Y)}`; let d = dem.get(k);
  if(!d){ d = (async()=>{ const r = await fetch(`${DEMU}${k}.png`); if(!r.ok) throw new Error(`HTTP ${r.status}`); const im = await createImageBitmap(await r.blob(), {premultiplyAlpha:'none', colorSpaceConversion:'none'}), c = canvas(256, 256), g = c.getContext('2d', {willReadFrequently:true}); g.drawImage(im, 0, 0); return g.getImageData(0, 0, 256, 256).data; })(); dem.set(k, d); d.catch(()=>dem.delete(k)); }
  try{ d = await d; }catch(e){ return false; } const x = (X % 1) * 256, y = (Y % 1) * 256; let a = 1e9, b = -1e9; for(let j = -10; j <= 10; j += 2) for(let i = -10; i <= 10; i += 2){ if(i * i + j * j > 104) continue; const u = Math.min(255, Math.max(0, Math.round(x + i))), v = Math.min(255, Math.max(0, Math.round(y + j))), q = (v * 256 + u) * 4, h = Math.max(0, d[q] * 256 + d[q + 1] + d[q + 2] / 256 - 32768); if(h < a) a = h; if(h > b) b = h; } return b - a > 70; }

// ── 建立 ─────────────────────────────────
const wmts = l=>[`https://wmts.nlsc.gov.tw/wmts/${l}/default/GoogleMapsCompatible/{z}/{y}/{x}`], NLSC = '內政部國土測繪中心';
function make(){
  div = document.createElement('div'); div.id = 'gl3d'; map.getContainer().prepend(div); protocols(); const D = {type:'raster-dem', tiles:['dem://{z}/{x}/{y}.png'], encoding:'terrarium', tileSize:256, maxzoom:14, attribution:'地形：Mapzen Terrain Tiles'}, c = map.getCenter();
  gl = new maplibregl.Map({container:div, center:[c.lng, c.lat], zoom:map.getZoom() - 1, pitch:0, bearing:0, minZoom:3, maxZoom:18.6, maxPitch:78, attributionControl:false, fadeDuration:0, pixelRatio:Math.min(devicePixelRatio || 1, 2), canvasContextAttributes:{antialias:true, preserveDrawingBuffer:false},
    style:{version:8, sources:{emap:{type:'raster', tiles:wmts('EMAP'), tileSize:256, maxzoom:19, attribution:NLSC}, photo:{type:'raster', tiles:wmts('PHOTO2'), tileSize:256, maxzoom:19, attribution:NLSC}, dem:D, shade:{...D}},
      sky:{'sky-color':'#0a2138', 'horizon-color':'#4d8fb5', 'fog-color':'#13293d', 'sky-horizon-blend':.7, 'horizon-fog-blend':.6, 'fog-ground-blend':.75},
      layers:[{id:'bg', type:'background', paint:{'background-color':['interpolate', ['linear'], ['zoom'], 11, '#0b1d2c', 13, '#e4e9ec']}},
        {id:'emap', type:'raster', source:'emap', minzoom:10, paint:{'raster-saturation':-.7, 'raster-opacity':['interpolate', ['linear'], ['zoom'], 10, 0, 12.5, .62], 'raster-contrast':-.1}},
        {id:'photo', type:'raster', source:'photo', layout:{visibility:'none'}, paint:{'raster-saturation':-.2, 'raster-brightness-max':.92}},
        {id:'hill', type:'hillshade', source:'shade', paint:{'hillshade-exaggeration':['interpolate', ['linear'], ['zoom'], 7, .55, 13, .35], 'hillshade-shadow-color':'rgba(10,24,38,.85)', 'hillshade-highlight-color':'rgba(255,255,255,.35)', 'hillshade-accent-color':'rgba(10,24,38,.5)'}}, {id:'top', type:'background', layout:{visibility:'none'}}]}});
  gl.addControl(new maplibregl.AttributionControl({compact:true, customAttribution:['淹水潛勢：水利署', '建物：3D-GloBFP（CC BY 4.0）、© OpenStreetMap（ODbL）']}), 'bottom-right');
  gl.on('error', e=>{ const m = e && e.error && e.error.message || '', s = e && e.sourceId; if(s && s[0] === 'R' && /Failed to fetch|NetworkError|Load failed/.test(m)) V.bad.add(s); if(!/Failed to fetch|AJAXError|HTTP|NetworkError|Load failed|圖層已關閉|aborted/i.test(m)) console.warn('3D', m); });      // 圖磚暫時取不到不影響其他圖層
  gl.on('move', ()=>{ place(); near(); }); gl.on('movestart', ()=>document.body.classList.add('v3-move')); gl.on('moveend', ()=>{ document.body.classList.remove('v3-move'); if(!V.on) return; if(gl.getTerrain()){ gl._elevationFreeze = false; gl.triggerRepaint(); } back(); near(); ground(); });
  events(); return new Promise(ok=>gl.once('style.load', ()=>{ const a = div.querySelector('.maplibregl-ctrl-attrib'); if(a) a.classList.remove('maplibregl-compact-show'), a.removeAttribute('open'); ok(); }));
}
const ready = ()=>gl && gl.style && gl.style._loaded;

// ── 視角同步：2D 的中心與縮放跟著 3D 走，原本「依畫面範圍載入」的圖層才會載對地方 ───────
let mute = false; const Z = ()=>gl.getZoom() + 1;
function back(){ const c = gl.getCenter(), z = Math.max(map.getMinZoom() || 0, Math.round(Z())); mute = true; try{ P.setView.call(map, [c.lat, c.lng], z, {reset:true, animate:false}); }finally{ mute = false; } place(); }
const fly = (c, z, o)=>{ c = L.latLng(c); const far = c.distanceTo(map.getCenter()) > 4e4 || Math.abs(z - Z()) > 3, A = {center:[c.lng, c.lat], zoom:Math.min(18.5, z - 1), padding:pad()}; if(z >= 13 && gl.getPitch() < 40) A.pitch = 58; if(o && o.animate === false || CALM) gl.jumpTo(A); else far ? gl.flyTo({...A, duration:2400}) : gl.easeTo({...A, duration:700}); return map; };
const pad = ()=>({top:0, bottom:0, left:0, right:0});
const PATCH = {
  latLngToContainerPoint:c=>{ c = L.latLng(c); const p = gl.project([c.lng, c.lat]); return L.point(p.x, p.y); },
  latLngToLayerPoint:c=>map.containerPointToLayerPoint(map.latLngToContainerPoint(c)),
  containerPointToLatLng:p=>{ p = L.point(p); const c = gl.unproject([p.x, p.y]); return L.latLng(c.lat, c.lng); },
  layerPointToLatLng:p=>map.containerPointToLatLng(map.layerPointToContainerPoint(p)),
  setView:(c, z, o)=>fly(c, z == null ? Z() : z, o), flyTo:(c, z, o)=>fly(c, z == null ? Z() : z, o),
  panBy:p=>{ p = L.point(p); gl.panBy([p.x, p.y]); return map; }, getCenter:()=>{ const c = gl.getCenter(); return L.latLng(c.lat, c.lng); }};
const HAND = ['dragging', 'scrollWheelZoom', 'doubleClickZoom', 'touchZoom', 'boxZoom', 'tapHold'];
function patch(v){ for(const k in PATCH) if(v) map[k] = PATCH[k]; else delete map[k]; HAND.forEach(h=>{ if(map[h]) v ? map[h].disable() : map[h].enable(); }); }

// ── 圖示與提示框：每一格都用 3D 投影重新擺 ────────────────
function place(){
  if(!V.on || !gl) return; const t = gl.transform, b = gl.getBearing() * Math.PI / 180, p = gl.getPitch() * Math.PI / 180, c = gl.getCenter(), wd = 512 * 2 ** gl.getZoom(), cx = lng2x(c.lng) * wd, cy = lat2y(c.lat) * wd, D = t.cameraToCenterDistance, w = t.width, h = t.height;
  for(const id in map._layers){ const l = map._layers[id];
    if(l instanceof L.Marker){ if(!l._icon) continue; const q = l._latlng, dx = lng2x(q.lng) * wd - cx, dy = lat2y(q.lat) * wd - cy, f = (dx * Math.sin(b) - dy * Math.cos(b)) * Math.sin(p) + D; let on = f > D * .25 && f < D * 5; if(on){ l.update(); const s = PATCH.latLngToContainerPoint(q); on = s.x > -60 && s.y > -60 && s.x < w + 60 && s.y < h + 60; } if(l._v3 !== on){ l._v3 = on; l._icon.classList.toggle('v3-off', !on); if(l._tooltip && l._tooltip._container) l._tooltip._container.classList.toggle('v3-off', !on); } }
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
    else if(l instanceof L.GridLayer || l instanceof L.ImageOverlay){ if(n === 'terrainPane' || n === 'terrainTopPane' || n === 'seaPane') continue; img.push([l, n, +id]); } }
  for(const n in G){ if(n === 'seaPane') continue; const Lr = G[n]; for(const l of Lr) if(!R.has(l._renderer)) R.set(l._renderer, drawn(l._renderer)); const ord = l=>R.get(l._renderer).get(l) || 0; Lr.sort((a, b)=>ord(a) - ord(b)); vector('V' + n, Lr, po(n)); const z = pz(n), hi = z >= 600; want.push(...[['f', .3], ['l', .4], ['d', .5]].map(([k, u])=>[z + u, `V${n}:${k}`]), [hi ? 1e4 + z : z + .6, `V${n}:c`]); }
  for(const n in src) if(src[n].v && !G[n.slice(1)]) drop(n);
  const keep = new Set(); for(const [l, n, id] of img){ const op = (l.options.opacity == null ? 1 : +l.options.opacity) * po(n), k = 'R' + id; if(!op) continue; keep.add(k); raster(k, l, op); want.push([pz(n) + .1 + (l.options.zIndex || 0) / 1e5, k]); }
  for(const n in src) if(!src[n].v && !keep.has(n)) drop(n);
  want.push([397, 'hill']);      // 地形陰影疊在鄉鎮著色之上，和 2D 的 terrainTopPane 同一個位置
  want.sort((a, b)=>a[0] - b[0]); const w = want.map(v=>v[1]).filter(k=>gl.getLayer(k)); if(w.join() !== have.join()){ have = w; for(const k of w) gl.moveLayer(k, (want.find(v=>v[1] === k) || [0])[0] >= 1e4 ? undefined : 'top'); }
}
function drop(n){ const s = src[n]; s.L.forEach(k=>gl.getLayer(k) && gl.removeLayer(k)); if(gl.getSource(n)) gl.removeSource(n); delete src[n]; have = []; }
function vector(n, Lr, op){
  let s = src[n]; const ids = Lr.map(l=>`${l._leaflet_id}${(shape(l), geo.get(l).v || (geo.get(l).v = Math.random().toString(36).slice(2, 6)))}${l.options.dashArray || ''}`).join(), st = new Map(Lr.map(l=>[l._leaflet_id, look(l, op)]));
  if(!s || s.ids !== ids){
    const F = Lr.map(l=>{ const a = dash(l.options), y = st.get(l._leaflet_id); return {type:'Feature', id:l._leaflet_id, properties:{...y, ...(a ? {da:a} : {}), p:l instanceof L.CircleMarker && !(l instanceof L.Circle) ? 1 : 0, i:l.options.interactive === false ? 0 : 1, a:l.options.fill ? 1 : 0}, geometry:shape(l)}; }), d = {type:'FeatureCollection', features:F};
    if(!s){ gl.addSource(n, {type:'geojson', data:d, tolerance:.4, buffer:32}); const A = (k, type, filter, paint, layout)=>{ gl.addLayer({id:`${n}:${k}`, type, source:n, filter, paint, ...(layout ? {layout} : {})}, 'top'); return `${n}:${k}`; }, near = n === 'VtownPane' ? k=>['interpolate', ['linear'], ['zoom'], 11.5, fs(k), 13, ['*', .1, fs(k)]] : fs;      // 放大到街道時，鄉鎮著色淡出，看得到底圖與建物
      s = src[n] = {v:1, L:[A('f', 'fill', ['all', ['==', ['get', 'p'], 0], ['==', ['get', 'a'], 1]], {'fill-color':col('fc'), 'fill-opacity':near('fo'), 'fill-antialias':false}), A('l', 'line', ['all', ['==', ['get', 'p'], 0], ['!', ['has', 'da']]], {'line-color':col('lc'), 'line-width':fs('lw'), 'line-opacity':fs('lo')}, {'line-join':'round', 'line-cap':'round'}),
        A('d', 'line', ['all', ['==', ['get', 'p'], 0], ['has', 'da']], {'line-color':col('lc'), 'line-width':fs('lw'), 'line-opacity':fs('lo'), 'line-dasharray':['array', 'number', ['get', 'da']]}, {'line-join':'round'}), A('c', 'circle', ['==', ['get', 'p'], 1], {'circle-color':col('fc'), 'circle-opacity':fs('fo'), 'circle-radius':fs('r'), 'circle-stroke-color':col('lc'), 'circle-stroke-width':fs('lw'), 'circle-stroke-opacity':fs('lo'), 'circle-pitch-alignment':'viewport'})]}; have = []; }
    else{ gl.removeFeatureState({source:n}); gl.getSource(n).setData(d); }
    s.ids = ids; s.st = st; return;
  }
  for(const [id, y] of st){ const o = s.st.get(id); let c = null; for(const k in y) if(y[k] !== o[k]) (c = c || {})[k] = y[k]; if(c) gl.setFeatureState({source:n, id}, c); } s.st = st;
}
const fade = (l, op)=>l.options.pane === 'townPane' ? ['interpolate', ['linear'], ['zoom'], 11.5, op, 13, op * .1] : op;
function raster(k, l, op){
  let s = src[k], sig, def, B = l._bounds;
  if(l instanceof L.ImageOverlay){ const e = l._image, cv = e instanceof HTMLCanvasElement, u = cv ? '' : typeof l._url === 'string' ? new URL(l._url, location.href).href : e && e.src; if(!cv && !u) return; sig = `${cv ? 'c' : u}|${B.toBBoxString()}`; const n = B.getNorth(), so = B.getSouth(), e1 = B.getEast(), w = B.getWest(), q = [[w, n], [e1, n], [e1, so], [w, so]]; def = cv ? {type:'canvas', canvas:e, coordinates:q, animate:false} : {type:'image', url:u, coordinates:q};
    if(s && s.sig === sig && cv && s.ver !== e._v){ s.ver = e._v; const o = gl.getSource(k); o.play(); gl.once('render', ()=>gl.getSource(k) && o.pause()); gl.triggerRepaint(); } if(cv) def._v = e._v; }
  else if(l instanceof L.TileLayer){ const o = l.options, sub = Array.isArray(o.subdomains) ? o.subdomains[0] : (o.subdomains || 'a')[0]; let u = L.Util.template(l._url, {...o, s:sub, r:'', z:'{z}', x:'{x}', y:'{y}'}); if((o.className || '').includes('haz-brown')) u = 'brown://' + u.replace(/^https:\/\//, ''); sig = u; def = {type:'raster', tiles:[u], tileSize:256, minzoom:o.minNativeZoom || 0, maxzoom:o.maxNativeZoom || 18}; }
  else{ sig = 'leaf' + l._leaflet_id; def = {type:'raster', tiles:[`leaf://${l._leaflet_id}/{z}/{x}/{y}`], tileSize:256, minzoom:l.options.minNativeZoom || 0, maxzoom:l.options.maxNativeZoom || 18}; }
  if(s && s.sig !== sig){ drop(k); s = null; }
  if(!s){ const ver = def._v; delete def._v; gl.addSource(k, def); gl.addLayer({id:k, type:'raster', source:k, paint:{'raster-opacity':fade(l, op), 'raster-fade-duration':0}}, 'top'); src[k] = {sig, L:[k], op, ver}; have = []; }
  else if(s.op !== op){ s.op = op; gl.setPaintProperty(k, 'raster-opacity', fade(l, op)); }
}

// ── 點選與滑鼠：找出 3D 畫面上的是哪一個 2D 圖形，再交給它原本的反應 ───────────
function events(){
  const cv = gl.getCanvas(); cv._leaflet_disable_events = true; let over = null, raf = 0, last = null;
  const hit = e=>{ const r = div.getBoundingClientRect(), Ls = Object.keys(src).filter(n=>src[n].v).flatMap(n=>src[n].L.filter(k=>gl.getLayer(k))); if(!Ls.length) return null; for(const f of gl.queryRenderedFeatures([e.clientX - r.left, e.clientY - r.top], {layers:Ls})){ if(!f.properties.i) continue; const l = map._layers[f.id]; if(l && ['click', 'mouseover', 'mousemove'].some(t=>l.listens(t, true))) return l; } return null; };      // 界線這類沒有反應的圖形不擋住下面的鄉鎮
  const out = e=>{ if(over){ const l = over; over = null; map._fireDOMEvent(e, 'mouseout', [l]); } };
  cv.addEventListener('mousemove', e=>{ last = e; if(raf || !V.on) return; raf = requestAnimationFrame(()=>{ raf = 0; if(!V.on || !last || last.buttons || gl.isMoving()) return; const l = hit(last); if(l !== over){ out(last); if(l){ over = l; map._fireDOMEvent(last, 'mouseover', [l]); } } cv.style.cursor = l && l.listens('click', true) ? 'pointer' : ''; map._fireDOMEvent(last, 'mousemove', over ? [over] : false); }); });
  cv.addEventListener('mouseout', e=>{ out(e); map._fireDOMEvent(e, 'mouseout', false); });
  gl.on('movestart', ()=>last && out(last)); gl.on('click', e=>{ const l = hit(e.originalEvent); map._fireDOMEvent(e.originalEvent, 'click', l ? [l] : false); });
}

// ── 建物 ─────────────────────────────────
const tiles = new Map(); let order = [], busy = 0, _nt = 0;                        // 'x/y' → {c:[{D, M}], w:淹水深度貼圖}
const list = ()=>{ const c = gl.getCenter(), z = gl.getZoom(); if(z < 13.2) return []; const cx = lng2x(c.lng) * N14, cy = lat2y(c.lat) * N14, b = gl.getBearing() * Math.PI / 180, f = z < 15 ? .3 : .55, fx = cx + Math.sin(b) * f, fy = cy - Math.cos(b) * f;      // 往看的方向多載一點
  const r = z >= 16 ? 1.7 : z >= 15 ? 2.3 : 3.2, cap = (V.flat ? z >= 16 ? 9 : z >= 15 ? 16 : 30 : 9) * (SMALL ? .6 : 1), A = []; for(let x = Math.floor(fx - r); x <= fx + r; x++) for(let y = Math.floor(fy - r); y <= fy + r; y++){ const d = Math.hypot(x + .5 - fx, y + .5 - fy); if(d < r + .4) A.push([d, x, y]); } return A.sort((a, b)=>a[0] - b[0]).slice(0, cap); };
async function depthTex(x, y){                               // 四種雨量的淹水級別 → 一張四個通道的貼圖（深度×50）；較小雨量會淹的，較大雨量也算會淹
  const Q = await Promise.all(RAIN.map(m=>_floodPack(`24h${m}d`))), k = `${ZT}/${x}/${y}`; if(!Q.some(p=>p.t[k])) return null; const A = new Uint8Array(256 * 256 * 4), c = canvas(256, 256), g = c.getContext('2d', {willReadFrequently:true}), U = REP.map(v=>Math.round(v * 50));
  for(let i = 0; i < 4; i++){ const im = await _floodImg(Q[i], k); if(im){ g.clearRect(0, 0, 256, 256); g.drawImage(im, 0, 0); const a = g.getImageData(0, 0, 256, 256).data; for(let q = 0; q < a.length; q += 4) if(a[q + 3]){ const r = a[q]; A[q + i] = U[r > 154 ? 1 : r > 92 ? 2 : r > 43 ? 3 : r > 18 ? 4 : 5]; } } if(i) for(let q = i; q < A.length; q += 4) if(A[q - 1] > A[q]) A[q] = A[q - 1]; }
  return A;
}
async function load(k, x, y){ const T = {x, y, c:[], w:null, use:performance.now()}; tiles.set(k, T); busy++; try{ const w = depthTex(x, y).then(a=>{ T.w = a; }).catch(e=>console.warn('淹水圖', e.message)); T.c = await I.tile(x, y, true); await w; T.ok = true; }catch(e){ console.warn('建物', k, e.message); tiles.delete(k); } busy--; gl.triggerRepaint(); if(!busy) hills(); }
function near(){ clearTimeout(_nt); _nt = setTimeout(()=>{ if(!V.on || !IS.D) return; const A = list(), want = new Set(A.map(([, x, y])=>`${x}/${y}`)), ch = [...want].join() !== order.join(); order = [...want]; for(const [, x, y] of A){ const k = `${x}/${y}`, t = tiles.get(k); if(t) t.use = performance.now(); else load(k, x, y); }
  const old = [...tiles].filter(([k, t])=>!want.has(k) && t.ok).sort((a, b)=>a[1].use - b[1].use); for(const [k, t] of old.slice(0, Math.max(0, old.length - 14))){ city.free(t); tiles.delete(k); } if(ch && !busy) hills(); gl.triggerRepaint(); }, 90); }
const PALG = `vec3 pal(float d){ vec3 c = vec3(.725,.859,.973); c = mix(c, vec3(.486,.725,.933), smoothstep(.40,.60,d)); c = mix(c, vec3(.239,.545,.839), smoothstep(.85,1.15,d)); c = mix(c, vec3(.102,.341,.671), smoothstep(1.8,2.2,d)); return mix(c, vec3(.039,.165,.400), smoothstep(2.8,3.2,d)); }`;
const VB = `#version 300 es
in vec2 aP; in vec2 aZ; in vec4 aD; in vec2 aN; in vec2 aF; uniform mat4 uM; uniform float uK; uniform vec4 uW; out float vZ; out float vT; out float vD; out vec3 vN; flat out float vH;
void main(){ vZ = aZ.x*.1; vT = aZ.y*.1; vD = dot(aD, uW)*.02; vN = vec3(aN/127., aF.x/127.); float top = (max(1., floor(vT/3.3 + .5)) - 1.)*3.3; vH = (mod(aF.y, 2.) < .5 && vD >= 1. && top < vD) ? 1. : 0.; gl_Position = uM*vec4(aP/8192., vZ*uK, 1.); }`;      // vH：沒有不淹水的樓層（與 impact.js 的 trapped 相同）
const FB = `#version 300 es
precision highp float; in float vZ; in float vT; in float vD; in vec3 vN; flat in float vH; uniform float uPx; uniform float uS; out vec4 o; ${PALG}
void main(){ float roof = step(.5, vN.z), wet = smoothstep(.22,.32,vD); vec3 base = mix(vec3(.87,.89,.905), vec3(.965,.972,.98), roof);
  float L = roof > .5 ? 1. : .74 + .20*dot(normalize(vN.xy + 1e-5), normalize(vec2(-.62,-.78))) + .10*clamp(vZ/max(vT,3.),0.,1.);
  vec3 c = base*L;
  if(roof < .5){ float fl = abs(fract(vZ/3.2 + .5) - .5)*3.2; c *= 1. - .10*(1. - smoothstep(0., .10 + uPx, fl))*clamp(1.6 - uPx*2., 0., 1.); }
  vec3 p = pal(vD); c = mix(c, p*mix(.86, 1., roof), wet*(roof > .5 ? .92 : .34));
  if(vH > .5) c = mix(c, vec3(.91,.263,.18)*L, roof > .5 ? .95 : .72);
  if(roof < .5 && vD > .05){ float u = 1. - smoothstep(vD - .04, vD + .04, vZ); c = mix(c, p*.78, u*.80); float l = 1. - smoothstep(0., .07 + uPx*.8, abs(vZ - vD)); c = mix(c, vec3(.93,.98,1.), l*.85*step(.2, vD)); }
  o = vec4(c, 1.); }`;
const VW = `#version 300 es
in vec2 aP; uniform mat4 uM; uniform float uK; uniform vec4 uW; uniform sampler2D uT; out float vD; out vec2 vP;
void main(){ vec4 t = textureLod(uT, aP, 0.)*5.1; vD = dot(t, uW); vP = aP; gl_Position = uM*vec4(aP, vD*uK, 1.); }`;
const FW = `#version 300 es
precision highp float; in float vD; in vec2 vP; uniform float uS; uniform float uPx; out vec4 o; ${PALG}
void main(){ if(vD < .12) discard; vec3 c = pal(vD); vec2 q = vP*2234.; float w = sin(q.x*.21 + uS*1.3)*sin(q.y*.17 - uS*1.1) + .6*sin((q.x + q.y)*.37 + uS*2.1)*sin((q.x - q.y)*.31 - uS*1.7);
  c += .03*w*clamp(1.4 - uPx*1.1, 0., 1.); c = mix(c, vec3(1.), .35*(1. - smoothstep(.12, .24, vD))); float a = mix(.62, .84, clamp(vD/2.5, 0., 1.))*smoothstep(.10, .26, vD); o = vec4(c*a, a); }`;
const mul = (m, x, y, s)=>{ const r = new Float32Array(16); for(let i = 0; i < 4; i++){ r[i] = m[i] * s; r[4 + i] = m[4 + i] * s; r[8 + i] = m[8 + i]; r[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i]; } return r; };      // 以圖磚左上角為原點，避免單精度抖動
const wet = ()=>IS.on && IS.haz === 'flood' ? weight(IS.R) : [0, 0, 0, 0];
const city = {id:'city', type:'custom', renderingMode:'3d',
  onAdd(m, g){
    this.gl = g; const sh = (t, s)=>{ const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); if(!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(x)); return x; };
    const pg = (v, f, A)=>{ const p = g.createProgram(); g.attachShader(p, sh(g.VERTEX_SHADER, v)); g.attachShader(p, sh(g.FRAGMENT_SHADER, f)); A.forEach((a, i)=>g.bindAttribLocation(p, i, a)); g.linkProgram(p); if(!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p)); const u = {}; for(let i = 0; i < g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i++){ const n = g.getActiveUniform(p, i).name; u[n] = g.getUniformLocation(p, n); } return {p, u}; };
    this.B = pg(VB, FB, ['aP', 'aZ', 'aD', 'aN', 'aF']); this.W = pg(VW, FW, ['aP']);
    const n = SMALL ? 128 : 256, a = new Float32Array((n + 1) * (n + 1) * 2), ix = new Uint32Array(n * n * 6); let q = 0; for(let y = 0; y <= n; y++) for(let x = 0; x <= n; x++){ a[q++] = x / n; a[q++] = y / n; }      // 水面：一張格網，高度由貼圖決定
    q = 0; for(let y = 0; y < n; y++) for(let x = 0; x < n; x++){ const c = y * (n + 1) + x; ix[q++] = c; ix[q++] = c + 1; ix[q++] = c + n + 2; ix[q++] = c; ix[q++] = c + n + 2; ix[q++] = c + n + 1; }
    this.gv = g.createVertexArray(); g.bindVertexArray(this.gv); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, a, g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ELEMENT_ARRAY_BUFFER, ix, g.STATIC_DRAW); this.gn = ix.length; g.bindVertexArray(null);
  },
  up(T){ const g = this.gl;
    for(const r of T.c) if(!r.vao && r.M){ r.vao = g.createVertexArray(); g.bindVertexArray(r.vao); r.vb = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, r.vb); g.bufferData(g.ARRAY_BUFFER, r.M.vtx, g.STATIC_DRAW); [[2, g.SHORT, 0], [2, g.UNSIGNED_SHORT, 4], [4, g.UNSIGNED_BYTE, 8], [2, g.BYTE, 12], [2, g.UNSIGNED_BYTE, 14]].forEach(([n, t, o], i)=>{ g.enableVertexAttribArray(i); g.vertexAttribPointer(i, n, t, false, 16, o); }); r.ib = g.createBuffer(); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, r.ib); g.bufferData(g.ELEMENT_ARRAY_BUFFER, r.M.idx, g.STATIC_DRAW); r.n = r.M.idx.length; r.M = null; g.bindVertexArray(null); }
    if(T.w && !T.tex){ T.tex = g.createTexture(); g.bindTexture(g.TEXTURE_2D, T.tex); g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, 256, 256, 0, g.RGBA, g.UNSIGNED_BYTE, T.w); for(const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v); T.w = null; } },
  free(T){ const g = this.gl; if(!g) return; for(const r of T.c) if(r.vao){ g.deleteVertexArray(r.vao); g.deleteBuffer(r.vb); g.deleteBuffer(r.ib); } if(T.tex) g.deleteTexture(T.tex); },
  render(g, a){ if(!V.flat || gl.getZoom() < 13) return; const m = a.defaultProjectionData.mainMatrix, w = wet(), c = gl.getCenter(), k = maplibregl.MercatorCoordinate.fromLngLat(c, 1).z * V.ex, px = 156543 * Math.cos(c.lat * Math.PI / 180) / 2 ** (gl.getZoom() + 1), T0 = order.map(k=>tiles.get(k)).filter(t=>t && t.ok); for(const T of T0) this.up(T);
    g.enable(g.DEPTH_TEST); g.depthFunc(g.LEQUAL); g.depthMask(true); g.disable(g.BLEND); g.disable(g.CULL_FACE); g.useProgram(this.B.p); g.uniform1f(this.B.u.uK, k); g.uniform4fv(this.B.u.uW, w); g.uniform1f(this.B.u.uPx, px);
    for(const T of T0){ g.uniformMatrix4fv(this.B.u.uM, false, mul(m, T.x / N14, T.y / N14, 1 / N14)); for(const r of T.c) if(r.vao){ g.bindVertexArray(r.vao); g.drawElements(g.TRIANGLES, r.n, g.UNSIGNED_INT, 0); } }
    if(w.some(v=>v)){ g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.depthMask(false); g.useProgram(this.W.p); g.activeTexture(g.TEXTURE0); g.uniform1i(this.W.u.uT, 0); g.uniform1f(this.W.u.uK, k); g.uniform4fv(this.W.u.uW, w); g.uniform1f(this.W.u.uS, performance.now() / 1000 % 1000); g.uniform1f(this.W.u.uPx, px); g.bindVertexArray(this.gv);
      for(const T of T0) if(T.tex){ g.bindTexture(g.TEXTURE_2D, T.tex); g.uniformMatrix4fv(this.W.u.uM, false, mul(m, T.x / N14, T.y / N14, 1 / N14)); g.drawElements(g.TRIANGLES, this.gn, g.UNSIGNED_INT, 0); } g.depthMask(true); }
    g.bindVertexArray(null); }};
//  坡地：跟著地形起伏的立體建物
const dep = ()=>{ const w = wet(); return ['+', ...w.map((v, i)=>['*', ['get', 'd' + i], v])]; };
const colour = ()=>IS.on && IS.haz === 'slope' ? ['case', ['all', ['>', ['get', 'a'], 0], ['<=', ['get', 'a'], IS.E]], I.HOT, ['>=', ['get', 'a'], 0], I.ZONE, '#e9edf1'] : ['let', 'd', dep(), ['case', ['all', ['>=', ['var', 'd'], 1], ['<', ['get', 't'], ['var', 'd']]], I.HOT, ['step', ['var', 'd'], '#e9edf1', .3, I.PAL[0], .5, I.PAL[1], 1, I.PAL[2], 2, I.PAL[3], 3, I.PAL[4]]]];
let _hc = ''; function hills(){
  if(!V.on || !gl.getSource('sb')) return; const go = !V.flat && gl.getZoom() >= 13, key = go ? order.filter(k=>(tiles.get(k) || {}).ok).join() : ''; if(key === _hc) return; _hc = key; const F = [];
  if(go) for(const k of order){ const T = tiles.get(k); if(!T || !T.ok || F.length > 28000) continue; for(const {D} of T.c) for(let i = 0; i < D.n; i++){ const r = [], q = I.dig(D.lv[i]), z = D.zone[i] >= 0 ? IS.Z[D.zones[D.zone[i]]] : null, no = D.fl[i] & 1; for(let j = D.at[i]; j < D.at[i + 1]; j++) r.push([x2lng((T.x + D.xy[2 * j] / EXT) / N14), y2lat((T.y + D.xy[2 * j + 1] / EXT) / N14)]); r.push(r[0]); F.push({type:'Feature', properties:{h:D.h[i] / 2, b:D.base[i] / 2, a:D.zone[i] >= 0 ? z ? z[1] : 0 : -1, t:no ? 999 : (I.floors(D.h[i]) - 1) * 3.3, d0:REP[q[0]], d1:REP[q[1]], d2:REP[q[2]], d3:REP[q[3]]}, geometry:{type:'Polygon', coordinates:[r]}}); } }
  gl.getSource('sb').setData({type:'FeatureCollection', features:F});
}
//  平地：建物貼著平面，關掉地形；坡地與縮小時：開地形
let _gn = 0, _tx = null; async function ground(){
  const n = ++_gn, z = gl.getZoom(); let flat = false; if(z >= 13 && !(IS.on && IS.haz === 'slope')) flat = !await hilly(gl.getCenter()); if(n !== _gn || !V.on) return; const ex = flat ? 0 : (z < 8.5 ? 2.4 : z < 11 ? 1.7 : 1.15) * (V.ex > 1 ? 1.5 : 1);
  if(V.flat !== flat){ V.flat = flat; _hc = null; near(); hills(); } if(ex !== _tx){ _tx = ex; gl.setTerrain(ex ? {source:'dem', exaggeration:ex} : null); } if(gl.getLayer('sb')) gl.setLayoutProperty('sb', 'visibility', flat ? 'none' : 'visible');
}
const DASH = Array.from({length:14}, (_, i)=>{ const p = i / 14 * 7; return p < 3 ? [p, 4, 3 - p, 0] : [0, p - 3, 3, 7 - p]; });      // 讓虛線沿溪流往下游走
function flowOn(){ if(!IS.flow || gl.getSource('flow')) return; gl.addSource('flow', {type:'geojson', data:IS.flow}); gl.addLayer({id:'flow', type:'line', source:'flow', filter:['==', ['get', 'k'], ''], paint:{'line-color':'#8a1f0f', 'line-width':['interpolate', ['linear'], ['zoom'], 11, 2.5, 16, 8], 'line-dasharray':[0, 4, 3]}}, 'city'); }
function level(){ if(!V.on || !ready() || !gl.getLayer('sb')) return; gl.setPaintProperty('sb', 'fill-extrusion-color', colour()); if(gl.getLayer('flow')) gl.setFilter('flow', IS.on && IS.haz === 'slope' ? ['all', ['>', ['get', 'a'], 0], ['<=', ['get', 'a'], IS.E]] : ['==', ['get', 'k'], '']); gl.triggerRepaint(); }
let _lv = 0, _df = 0, _ln = 0; function frame(n){ if(!V.on) return; const dt = Math.min(60, n - _ln); _ln = n; if(V.spin) gl.setBearing(gl.getBearing() + dt * .0035); if(gl.getLayer('flow') && !CALM && IS.on && IS.haz === 'slope' && n - _df > 90){ _df = n; gl.setPaintProperty('flow', 'line-dasharray', DASH[Math.floor(n / 90) % DASH.length]); } if(IS.play) gl.triggerRepaint(); requestAnimationFrame(frame); }
I.on(w=>{ if(!V.on) return; if(w === 'haz' || w === 'on' || w === 'off'){ flowOn(); _hc = null; near(); hills(); ground(); level(); sync(); } else{ const t = performance.now(); if(t - _lv > 140 || !IS.play){ _lv = t; level(); } } });

// ── 控制鈕 ─────────────────────────────────
const IC = {spin:'<path d="M20 12a8 8 0 1 1-2.500-5.800"/><path d="M20 3v4.500h-4.500"/>', x2:'<path d="M5 20V10h5v10M14 20V4h5v16M3 20h18"/>', base:'<path d="M4 6h16v12H4z"/><path d="m4 15 4-4 4 4 3-3 5 5"/>', north:'<path d="m12 3 4.500 16-4.500-3-4.500 3z"/>'};
function ctl(){
  if($('v3-ctl')) return; const e = document.createElement('div'); e.id = 'v3-ctl'; e.className = 'pn'; e.innerHTML = [['north', '回到正北俯視'], ['spin', '環繞'], ['x2', '高度加大'], ['base', '空拍底圖']].map(([k, t])=>`<button data-c="${k}" title="${t}" aria-label="${t}"${k === 'north' ? '' : ' aria-pressed="false"'}><svg viewBox="0 0 24 24" aria-hidden="true">${IC[k]}</svg></button>`).join(''); map.getContainer().appendChild(e); L.DomEvent.disableClickPropagation(e);
  e.onclick = q=>{ const b = q.target.closest('[data-c]'), k = b && b.dataset.c; if(!k) return; if(k === 'north') return gl.easeTo({bearing:0, pitch:gl.getPitch() < 20 ? 58 : 0, duration:CALM ? 0 : 700}); let v; if(k === 'spin') v = V.spin = !V.spin; if(k === 'x2'){ v = V.ex === 1; V.ex = v ? 2 : 1; gl.setPaintProperty('sb', 'fill-extrusion-height', ['*', ['get', 'h'], V.ex]); _tx = null; ground(); gl.triggerRepaint(); } if(k === 'base'){ v = V.photo = !V.photo; gl.setLayoutProperty('photo', 'visibility', v ? 'visible' : 'none'); gl.setLayoutProperty('emap', 'visibility', v ? 'none' : 'visible'); } b.setAttribute('aria-pressed', v); };
}

// ── 進出 3D ─────────────────────────────────
async function toggle(v){
  v = v == null ? !V.on : v; if(v === V.on || V.busy) return V.on; V.busy = true;
  try{
    if(v){
      await I.base(); if(!gl){ await make(); gl.addLayer(city, 'top'); gl.addSource('sb', {type:'geojson', data:{type:'FeatureCollection', features:[]}}); gl.addLayer({id:'sb', type:'fill-extrusion', source:'sb', minzoom:12.5, paint:{'fill-extrusion-color':'#e9edf1', 'fill-extrusion-height':['*', ['get', 'h'], V.ex], 'fill-extrusion-base':['*', ['get', 'b'], V.ex], 'fill-extrusion-opacity':.97}}); gl.moveLayer('top', 'city');
        gl.addSource('land', {type:'geojson', data:{type:'FeatureCollection', features:Object.values(IS.P).map(b=>({type:'Feature', properties:{}, geometry:{type:'MultiPolygon', coordinates:b[4].filter(r=>r.length > 3).map(r=>[[...r, r[0]]])}}))}}); gl.addLayer({id:'land', type:'fill', source:'land', maxzoom:13, paint:{'fill-color':'#41596b', 'fill-antialias':false, 'fill-opacity':['interpolate', ['linear'], ['zoom'], 11, 1, 13, 0]}}, 'emap'); }
      const c = P.getCenter.call(map), z = map.getZoom(); V.on = true; document.body.classList.add('is3d'); div.style.display = ''; gl.resize(); gl.jumpTo({center:[c.lng, c.lat], zoom:z - 1, pitch:0, bearing:0}); patch(true); ctl(); $('v3-ctl').style.display = ''; sync(); flowOn(); place(); poll = setInterval(()=>{ if(!document.hidden && !gl._dead) sync(); }, 260); level(); await ground(); near(); _ln = performance.now(); requestAnimationFrame(frame);
      const b = z < 13 ? {pitch:52, bearing:-14, zoom:z - 1 + (z < 9 ? .3 : 0), offset:[0, z < 9 && !SMALL ? 24 - (parseFloat(getComputedStyle(document.body).getPropertyValue('--D')) || 0) / 2 : 0]} : {pitch:60, bearing:-24}; CALM ? gl.jumpTo(b) : gl.easeTo({...b, duration:1500});
    }else{
      V.spin = false; const e = document.querySelector('[data-c=spin]'); if(e) e.setAttribute('aria-pressed', false); if(!CALM) await new Promise(ok=>{ gl.once('moveend', ok); gl.easeTo({pitch:0, bearing:0, duration:600}); setTimeout(ok, 900); });
      const c = gl.getCenter(), z = Math.round(Z()); V.on = false; clearInterval(poll); patch(false); document.body.classList.remove('is3d'); div.style.display = 'none'; $('v3-ctl').style.display = 'none'; document.querySelectorAll('.v3-off').forEach(q=>q.classList.remove('v3-off')); for(const k in map._layers) delete map._layers[k]._v3; P.setView.call(map, [c.lat, c.lng], z, {reset:true, animate:false}); try{ _forceFullRedraw(); }catch(q){}
    }
  }finally{ V.busy = false; }
  return V.on;
}
map.on('resize', ()=>V.on && gl.resize()); map.on('layeradd layerremove', ()=>{ if(V.on && !mute){ clearTimeout(V.q); V.q = setTimeout(()=>{ sync(); place(); }, 40); } }); map.on('popupopen tooltipopen', ()=>V.on && place());
//  3D 畫面存成圖
//  2D 的風場粒子在 3D 要跟著視角轉：東西、南北分量 → 畫面方向
const turn = (u, v)=>{ const b = gl.getBearing() * Math.PI / 180, c = Math.cos(gl.getPitch() * Math.PI / 180); return [u * Math.cos(b) + v * Math.sin(b), (v * Math.cos(b) - u * Math.sin(b)) * c]; }, pxPerKm = ()=>1000 / (156543 * Math.cos(gl.getCenter().lat * Math.PI / 180) / 2 ** (gl.getZoom() + 1));
const shot = ()=>new Promise(ok=>{ gl.once('render', ()=>gl.getCanvas().toBlob(ok, 'image/png')); gl.triggerRepaint(); });
window.View3D = {V, dbg:()=>({order, busy, t:[...tiles].map(([k, t])=>[k, !!t.ok, t.c.length, !!t.tex])}), turn, pxPerKm, toggle, sync, shot, get gl(){ return gl; }, src};
})();
