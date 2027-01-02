/* 圖層連動
   · 2D 放大到街道：自動鋪上國土測繪中心的電子地圖，雨量色塊淡掉，看得到路和建物；拉遠自動收起
   · 3D：拉近到縣市以下，自動畫道路、路名、立體橋梁、鐵路與捷運，街道視野再標出主要地標；回到 2D 自動收起，選單裡的選擇不受影響
   · 災害情境：選淹水、土石流…就把相關的圖層一次開好，換別種時自動關掉前一種；勾「疊在一起看」才會同時顯示
     （先給整體、再依任務給需要的細節：Shneiderman 1996, IEEE Symposium on Visual Languages 336） */
(function(){
'use strict';
const is3 = ()=>!!(window.View3D && View3D.V.on), body = document.body;

// ── 2D 街道底圖 ───────────────────────────────
let st = null, ok = 0; const FADE = z=>z >= 16 ? .16 : z >= 15 ? .26 : z >= 14 ? .42 : 1;
function street(){
  const z = map.getZoom(), want = z >= 14 && !is3() && !body.classList.contains('imp-on') && !(typeof _haz !== 'undefined' && _haz.risk); if(want && !st){ if(!map.getPane('stPane')){ const p = map.createPane('stPane'); p.style.zIndex = 393; p.style.pointerEvents = 'none'; } st = L.tileLayer('https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}', {pane:'stPane', minZoom:13, maxNativeZoom:19, maxZoom:22, no3d:true, className:'st-tile', attribution:'內政部國土測繪中心'}); st.on('tileload', ()=>{ if(!ok){ ok = 1; dim(); } }); }
  if(st) want ? map.hasLayer(st) || st.addTo(map) : map.removeLayer(st); dim();
}
//  底圖真的載到了才淡掉色塊：連不上國土測繪中心時，畫面維持原樣
function dim(){ const on = ok && st && map.hasLayer(st), a = on ? FADE(map.getZoom()) : 1; for(const [n, v] of [['townPane', a], ['terrainTopPane', on ? 0 : null], ['terrainPane', on ? 0 : null], ['landPane', on ? 0 : null]]){ const p = map.getPane(n); if(!p) continue; const x = v == null ? '' : String(v); if((p.dataset.dim || '') !== x){ p.dataset.dim = x; p.style.transition = 'opacity .25s'; p.style.opacity = x === '1' ? '' : x; } } if(typeof _haz !== 'undefined') for(const [k, l] of Object.entries(_haz.layers)) if(k[0] === 'f' && l.setOpacity) l.setOpacity(on ? .72 : 1); }
map.on('zoomend', street); new MutationObserver(street).observe(body, {attributes:true, attributeFilter:['class']});

// ── 3D 道路、路名、橋梁 ────────────────────────────
//  等級 → 在第 10 級與第 18 級的寬度（像素，18 級約等於實際路寬）、顏色
const W10 = [2.2, 1.9, 1.3, .9, .6, .4, .3, .3, .2, .2, .2, .1, .1], W18 = [46, 42, 40, 33, 27, 20, 17, 15, 11, 9, 10, 5, 5], FILL = c=>c === 0 ? '#ffcf73' : c === 1 ? '#ffdf9e' : c === 2 ? '#fff0c4' : '#ffffff', HIGH = c=>c <= 1 ? 9 : 4.2, WIDE = [11, 10, 10, 8.5, 7.5, 6, 5.5, 5, 4];
let gen = 0, sig = ''; const gz = ()=>View3D.gl.getZoom();
const plan = z=>z >= 14.6 ? ['road', 12, 1.9] : z >= 13.4 ? ['road', 8, 3.4] : z >= 12.4 ? ['road', 5, 6] : z >= 11 ? ['main', 4, 17] : ['main', 2, 45], FAR = 9.6;      // 全臺視野只看雨量，不畫路
const txt = (n, c)=>{ const m = /^(台\S+線|國道\S+號) (.+)$/.exec(n); return m ? c === 0 ? m[1] : m[2] : n; };
function deck(P, w){      // 路線 → 橋面多邊形
  const kx = 111320 * Math.cos(P[0][1] * Math.PI / 180), ky = 110574, A = [], B = []; for(let i = 0; i < P.length; i++){ const p = P[Math.max(0, i - 1)], q = P[Math.min(P.length - 1, i + 1)], dx = (q[0] - p[0]) * kx, dy = (q[1] - p[1]) * ky, l = Math.hypot(dx, dy) || 1, nx = -dy / l * w / 2 / kx, ny = dx / l * w / 2 / ky; A.push([P[i][0] + nx, P[i][1] + ny]); B.push([P[i][0] - nx, P[i][1] - ny]); } const R = [...A, ...B.reverse()]; R.push(R[0]); return R;
}
async function roads(){
  if(!is3() || gz() < FAR) return; const gl = View3D.gl, z = gz(), [f, max, r] = plan(z), c = gl.getCenter(), b = gl.getBearing() * Math.PI / 180, k = gl.getPitch() / 60 * r * .45, x = c.lng + Math.sin(b) * k / 101.5, y = c.lat + Math.cos(b) * k / 110.6, n = ++gen, box = [x - r / 101.5, y - r / 110.6, x + r / 101.5, y + r / 110.6]; let R;      // 往看的方向多載一點
  try{ R = await Route.call('roads', {b:box, max, f, sig}); }catch(e){ console.warn('道路', e.message); return; } if(n !== gen || !is3() || !R || R.same) return; sig = R.sig; const near = f === 'road';
  const F = R.r.map(q=>({type:'Feature', properties:{c:q[0], a:W10[q[0]], b:W18[q[0]] * (q[1] & 8 ? .6 : 1), l:FILL(q[0]), t:txt(q[2], q[0]), n:near ? 1 : 0, u:q[1] & 2 ? 1 : 0}, geometry:{type:'LineString', coordinates:q[3]}})), D = near ? R.r.filter(q=>q[1] & 4 && q[0] <= 8 && q[3].length > 1).map(q=>{ const h = HIGH(q[0]); return {type:'Feature', properties:{h, g:h - 1.4, l:q[0] <= 1 ? '#e8cf98' : '#d5dde5'}, geometry:{type:'Polygon', coordinates:[deck(q[3], (WIDE[q[0]] || 5) * (q[1] & 8 ? .7 : 1))]}}; }) : [];
  const fc = features=>({type:'FeatureCollection', features}); if(gl.getSource('rd')){ gl.getSource('rd').setData(fc(F)); gl.getSource('rb').setData(fc(D)); return; }
  gl.addSource('rd', {type:'geojson', data:fc(F), tolerance:.3, attribution:'道路：© OpenStreetMap（ODbL）'}); gl.addSource('rb', {type:'geojson', data:fc(D)});
  const w = k=>['interpolate', ['exponential', 1.75], ['zoom'], 9, ['*', k ? .8 : .5, ['get', 'a']], 11.5, ['+', k ? .7 : 0, ['*', 1.1, ['get', 'a']]], 13, ['+', k ? 1.6 : 0, ['*', 2.2, ['get', 'a']]], 18, ['+', k ? 3 : 0, ['get', 'b']]], lay = {'line-cap':'round', 'line-join':'round', 'line-sort-key':['-', 12, ['get', 'c']]};
  gl.addLayer({id:'rd-c', type:'line', source:'rd', minzoom:FAR, layout:lay, paint:{'line-color':['case', ['==', ['get', 'n'], 1], '#9fb0bf', '#4c6277'], 'line-width':w(1), 'line-opacity':['case', ['==', ['get', 'u'], 1], .35, .95]}}, 'top');
  gl.addLayer({id:'rd-f', type:'line', source:'rd', minzoom:FAR, filter:['==', ['get', 'n'], 1], layout:lay, paint:{'line-color':['get', 'l'], 'line-width':w(0), 'line-opacity':['case', ['==', ['get', 'u'], 1], .45, 1]}}, 'top');
  gl.addLayer({id:'rd-t', type:'symbol', source:'rd', minzoom:12.6, filter:['all', ['==', ['get', 'n'], 1], ['!=', ['get', 't'], ''], ['<=', ['get', 'c'], 9]], layout:{'symbol-placement':'line', 'symbol-spacing':420, 'text-field':['get', 't'], 'text-size':['interpolate', ['linear'], ['zoom'], 13, 11, 17, 15], 'text-font':['Noto Sans TC'], 'text-letter-spacing':.06, 'text-max-angle':38, 'text-padding':8, 'symbol-sort-key':['get', 'c']}, paint:{'text-color':'#24384a', 'text-halo-color':'#fff', 'text-halo-width':1.8}}, 'top');
  gl.addLayer({id:'rb', type:'fill-extrusion', source:'rb', minzoom:13, paint:{'fill-extrusion-color':['get', 'l'], 'fill-extrusion-height':['get', 'h'], 'fill-extrusion-base':['get', 'g'], 'fill-extrusion-opacity':.96}});
  if(!_tr.data) try{ _tr.data = await _loadJsonOnce('transport.json', '交通圖資'); }catch(e){}
  const TL = _tr.data ? ['rail', 'lrt', 'mrt', 'hsr'].flatMap(k=>(_tr.data[k] || []).map(f=>({type:'Feature', properties:{c:_trLineColor(f), k}, geometry:{type:'MultiLineString', coordinates:f.l}}))) : []; if(gl.getSource('rl')) return; gl.addSource('rl', {type:'geojson', data:fc(TL), tolerance:.3});
  const lw = v=>['interpolate', ['linear'], ['zoom'], 10, 1 + v, 14, 2.6 + v, 18, 7 + v]; gl.addLayer({id:'rl-c', type:'line', source:'rl', minzoom:10.6, layout:{'line-cap':'round', 'line-join':'round'}, paint:{'line-color':'#fff', 'line-width':lw(2.2), 'line-opacity':.85}}, 'top'); gl.addLayer({id:'rl-f', type:'line', source:'rl', minzoom:10.6, layout:{'line-cap':'round', 'line-join':'round'}, paint:{'line-color':['get', 'c'], 'line-width':lw(0)}}, 'top');
  View3D.V.more = [[398.2, 'rd-c'], [398.3, 'rd-f'], [398.7, 'rl-c'], [398.8, 'rl-f'], [399.4, 'rd-t']]; View3D.sync(); hill();
}
//  有名稱的大樓、百貨、廟宇、文化與運動場館（學校、醫院、警消、車站由 places.js 標在屋頂上，這裡不重複）
let mk = ''; const OTHER = new Set(['bld', 'gov', 'god', 'shop', 'cult', 'hotel', 'sport', 'care']);
async function names(){
  if(!is3()) return; const gl = View3D.gl; if(gz() < 14.7) return; const c = gl.getCenter(), b = [c.lng - .012, c.lat - .011, c.lng + .012, c.lat + .011], k = b.map(v=>v.toFixed(3)).join(); if(k === mk) return; let R = null; try{ R = await Route.call('marks', {b}); }catch(e){} mk = k; if(!R || !is3()) return; if(window.Models) Models.set(null, R);
  const d = {type:'FeatureCollection', features:R.filter(m=>OTHER.has(m.k) && m.n.length < 16).map(m=>({type:'Feature', properties:{n:m.n, o:m.k === 'bld' ? 2 : m.k === 'god' ? 3 : 1}, geometry:{type:'Point', coordinates:m.c}}))}; if(gl.getSource('rm')) return gl.getSource('rm').setData(d);
  gl.addSource('rm', {type:'geojson', data:d}); gl.addLayer({id:'rm', type:'symbol', source:'rm', minzoom:14.7, layout:{'text-field':['get', 'n'], 'text-size':12.5, 'text-font':['Noto Sans TC'], 'text-max-width':7, 'text-padding':10, 'symbol-sort-key':['get', 'o']}, paint:{'text-color':'#6b4a12', 'text-halo-color':'#fff', 'text-halo-width':1.8}});
}
//  山區的地形有起伏，橋面高度會跟著地面跑，不畫立體橋
const hill = ()=>{ const gl = View3D.gl; if(gl && gl.getLayer('rb')){ const v = View3D.V.flat ? 'visible' : 'none'; if(gl.getLayoutProperty('rb', 'visibility') !== v) gl.setLayoutProperty('rb', 'visibility', v); } };

// ── 圖層開關 ───────────────────────────────
const LY = {
  //  預設看預測時段的強降雨；預報還沒到會淹的雨量時整張圖是空的，改用自訂雨量（預設 24 小時 500 毫米）
  flood:[()=>!!_haz.flood, async v=>{ if(v === true && Rain.S.sm !== 'f') v = Rain.S.sm === 'k' ? 'k' + Rain.S.ev : Rain.key(); if(v === true){ await Promise.all([Ahead.load(), Rain.areas()]); v = TOWNSHIPS.some(t=>Rain.area(t.county + t.township, 0, true) > .3) ? 'fch' : Rain.key(); } return _hazPick('flood', v || ''); }], sens:[()=>!!(window.FloodLive && FloodLive.S.on), v=>toggleFlood(v, true)], wetroad:[()=>HR === 'flood', v=>hazRoad(v ? 'flood' : HR === 'flood' ? '' : HR)],
  ...Object.fromEntries(Object.keys(HAZ_POLY).map(k=>['p:' + k, [()=>!!_haz.on[k], v=>_hazSet(k, v)]])), ...Object.fromEntries(Object.keys(HAZ_SWCB).map(k=>['s:' + k, [()=>!!HAZ_SWCB[k][1](), v=>HAZ_SWCB[k][1]() !== v && _hazSwcb(k)]])),
  ...Object.fromEntries(['shelter', 'iso', 'fuel', 'air'].map(k=>['f:' + k, [()=>_facIsOn(k), v=>_facSet(k, v)]])), ...Object.fromEntries(['mon', 'seg', 'haz'].map(k=>['r:' + k, [()=>!!_rr.on[k], v=>_rrSet(k, v)]]))};
const SC = {flood:['淹水', ['flood', 'sens', 'wetroad', 'f:shelter']], debris:['土石流', ['s:debris', 'p:df', 'p:ws', 'r:haz', 'f:shelter']], slide:['大規模崩塌', ['s:slide', 'p:la', 'p:lp', 'r:haz', 'f:shelter']], second:['二次災害', ['s:second', 'p:df', 'p:la', 'f:shelter']], road:['道路中斷', ['r:mon', 'r:seg', 'r:haz', 'f:iso']], air:['空襲', ['f:air']]};
const MAIN = {flood:'flood', 's:debris':'debris', 'p:df':'debris', 'p:ws':'debris', 's:slide':'slide', 'p:la':'slide', 'p:lp':'slide', 's:second':'second'};
const cur = new Set(), own = new Set(), by = new Map(); let stack = false, busy = Promise.resolve();
const set = async(id, v)=>{ try{ if(!!LY[id][0]() !== !!v || typeof v === 'string') await LY[id][1](v); }catch(e){ console.warn('圖層', id, e.message); } };
const menu = ()=>{ _ddFresh(); if(typeof _hazBtn === 'function') _hazBtn(); };
const queue = f=>busy = busy.then(f).catch(e=>console.warn('圖層連動', e.message)).then(menu);
//  打開一種災害；沒有要疊的時候，前一種自動打開的就關掉（使用者自己開的不動）
async function go(h, keep){
  if(!stack) for(const k of [...cur]) if(k !== h) await stop(k, h, keep); cur.add(h); for(const id of SC[h][1]) if(!LY[id][0]()){ own.add(id); await set(id, true); }
}
async function stop(h, next, keep){ cur.delete(h); by.delete(h); const need = new Set([...cur, ...(next ? [next] : [])].flatMap(k=>SC[k][1])); for(const id of SC[h][1]) if(own.has(id) && !need.has(id) && id !== keep){ own.delete(id); await set(id, false); } }
const pick = h=>queue(()=>cur.has(h) ? stop(h) : go(h));
//  選單裡單獨勾選一項：換到別種災害時，一樣把相關的開好、把前一種關掉。
//  一整組是因為勾這一項才開的（by），再按一次就整組收起來；之前只關這一項，跟著打開的影響範圍、收容所、道路都留在地圖上
const user = (id, v)=>queue(async()=>{ const h = MAIN[id]; await set(id, v); if(id === 'flood' && HR) hazRoad(HR); if(v){ own.add(id); if(h && !cur.has(h)){ await go(h, id); by.set(h, id); } }else{ own.delete(id); if(h && cur.has(h) && (id === 'flood' || by.get(h) === id)) await stop(h); else for(const k of [...cur]) if(!SC[k][1].some(x=>LY[x][0]())) cur.delete(k); } });
const html = ()=>`<div class="sc-b" role="group" aria-label="災害情境">${Object.entries(SC).map(([k, v])=>`<button aria-pressed="${cur.has(k)}" onclick="Scene.pick('${k}')">${v[0]}</button>`).join('')}</div><label class="dd-it sc-s"><input type="checkbox" ${stack ? 'checked' : ''} onchange="Scene.stack=this.checked">疊在一起看</label>`;

// ── 會受影響的道路（淹水 0.3 公尺以上），2D、3D 共用 ───────────────
let HR = '', hl = null, hg = 0;
async function hazRoad(k){ HR = k; const n = ++hg; if(!k){ if(hl){ map.removeLayer(hl); hl = null; } return; } const z = map.getZoom(); if(z < 11){ if(hl){ map.removeLayer(hl); hl = null; } return; }
  const b = map.getBounds().pad(.15), f = z >= 13 ? 'road' : 'main', T = new Map(), lim = {}; for(const t of Rain.per() ? _townsIn(b) : ['']){ const q = Rain.town(t); T.set(t, q); for(const x of q) lim[x.h] = Math.max(lim[x.h] || 0, x.l); } let R; try{ R = await Route.call('hazroads', {b:[b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], max:z >= 14 ? 9 : z >= 12.5 ? 4 : 2, f, lim}); }catch(e){ return; } if(R && Rain.per()) R = R.filter(([P, c])=>{ const m = P[P.length >> 1], t = _townAtLatLng(m[1], m[0]), q = t && T.get(t.county + t.township); return q && q.some(x=>c[FR.HS.indexOf(x.h)] <= x.l); }); if(R) R = R.map(q=>q[0]); if(n !== hg || !HR) return; if(hl) map.removeLayer(hl); if(!R || !R.length) return hl = null;
  if(!map.getPane('hrPane')){ const p = map.createPane('hrPane'); p.style.zIndex = 604; p.style.pointerEvents = 'none'; } const rd = hazRoad.r || (hazRoad.r = L.canvas({pane:'hrPane', padding:.2})), ll = R.map(P=>P.map(p=>[p[1], p[0]])), w = z >= 15 ? 6 : z >= 13 ? 4 : 2.5; hl = L.layerGroup([L.polyline(ll, {renderer:rd, pane:'hrPane', interactive:false, color:'#fff', weight:w + 2.5, opacity:.8}), L.polyline(ll, {renderer:rd, pane:'hrPane', interactive:false, color:'#e07b00', weight:w, opacity:.95})]).addTo(map); _renderOverlayLegend(); }
const _townsIn = b=>TOWN_GEO.features.filter(f=>{ if(!f._b){ let a = 999, c = 99, d = -999, e = -99; for(const p of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) for(const q of p[0]){ a = Math.min(a, q[0]); d = Math.max(d, q[0]); c = Math.min(c, q[1]); e = Math.max(e, q[1]); } f._b = [a, c, d, e]; } return f._b[0] < b.getEast() && f._b[2] > b.getWest() && f._b[1] < b.getNorth() && f._b[3] > b.getSouth(); }).map(f=>f.properties.COUNTYNAME + f.properties.TOWNNAME);
if(window.Rain) Rain.on(()=>{ if(HR) hazRoad(HR); });
map.on('layeradd', e=>{ if(e.layer && e.layer.options && e.layer.options.pane === 'hazPane' && e.layer.setOpacity) dim(); });
map.on('moveend', ()=>{ if(HR){ clearTimeout(hazRoad.t); hazRoad.t = setTimeout(()=>hazRoad(HR), 220); } });

// ── 進出 3D ─────────────────────────────────
let tm = 0, bound = null; const later = ()=>{ clearTimeout(tm); tm = setTimeout(()=>{ if(is3()){ hill(); roads(); names(); } }, 160); };
async function view(on){
  street(); if(on){ sig = mk = ''; if(View3D.gl !== bound){ bound = View3D.gl; bound.on('moveend', later); } roads(); names(); if(window.Places) Places.sync(); }
  else{ gen++; if(window.Places) Places.sync(); }
}
const css = document.createElement('style'); css.textContent = `.st-tile{filter:saturate(.78) contrast(.97)}.sc-b{display:flex;flex-wrap:wrap;gap:6px;margin:2px 0 4px}.sc-b button{font:600 13px/1 inherit;font-family:inherit;padding:8px 12px;border-radius:16px;border:1px solid #2f638a;background:rgba(20,60,90,.5);color:#d8e8f5;cursor:pointer}.sc-b button:hover{background:#1d4c70}.sc-b button[aria-pressed=true]{background:#1f8fd6;border-color:#6bc8ff;color:#fff}.sc-s{margin-bottom:4px}@media (max-width:1000px){.sc-b button{padding:12px 15px;font-size:14px}}`; document.head.appendChild(css);
street();
window.Scene = {pick, user, html, view, street, roads, cur, own, LY, SC, get stack(){ return stack; }, set stack(v){ stack = !!v; if(!v && cur.size > 1){ const k = [...cur].pop(); queue(()=>go(k)); } }, get roadSig(){ return sig; }, get hazard(){ return HR; }, idle:()=>busy};
})();
