/* 影響建物：淹水、土石流與大規模崩塌影響範圍內的每一棟建物，2D、3D 共用（按「影響建物」才載入）
   資料由 bld_pack.py 產生：bld/{縣市}.bin 輪廓與高度、bld/list/{縣市}.bin 每一棟的清單、bld/town.json 各鄉鎮市區統計、bld/slope.json 警戒值。
   · 淹水：6、12、24 小時的任意雨量（rain-core.js）。每一棟存「下到多少毫米時周圍會淹到各深度」，官方模擬以外的雨量由地形推估。
   · 沒有不淹水的樓層：周圍淹 1 公尺以上，而且估計最高樓層的樓地板低於水面。能不能留在家裡往樓上躲，前提是家裡有不會淹到的房間（日本內閣府《避難情報指引》2021，屋內安全確保的條件）。
     高度是衛星推估，矮房子偏低，所以是「要先去確認的名單」；沒有高度的另外列。
   · 坡地影響範圍內不分樓層：土石流會直接破壞建物，不適合往樓上躲（Fuchs et al. 2007, NHESS 7, 495 的建物易損性）。 */
(function(){
'use strict';
const {MM, codes, lvl} = FR, CLS = ['0.3–0.5 公尺', '0.5–1 公尺', '1–2 公尺', '2–3 公尺', '3 公尺以上'], LOW = '0–0.3 公尺或不淹水', PAL = ['#b9dbf8', '#7cb9ee', '#3d8bd6', '#1a57ab', '#0a2a66'];
//  深度級距：0–0.3、0.3–0.5、0.5–1、1–2、2–3、3 公尺以上。水利署的圖從 0.3 公尺開始畫，所以 0–0.3 公尺和不淹水分不開，兩者合成一列、不上色
const HOT = '#e8432e', ZONE = '#f6c667', DRY = '#9aa8b5', FLOOR = 3.3, ZT = 14, EXT = 8192, N14 = 2 ** ZT, EM = 900, LEN = 15000, CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const S = {on:false, haz:'flood', h:24, R:500, E:400, by:'rain', k:0, play:false, spin:false, ex:1, tw:null, D:null, Z:null, fc:null, fcmax:null, efc:null, vil:null};
const $ = i=>document.getElementById(i), nf = v=>Math.round(v).toLocaleString(), esc = s=>String(s).replace(/[&<>"]/g, c=>({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
const J = u=>fetch(u).then(r=>{ if(!r.ok) throw new Error(`${u} HTTP ${r.status}`); return r.json(); });
const lng2x = l=>(l + 180) / 360, lat2y = l=>(1 - Math.asinh(Math.tan(l * Math.PI / 180)) / Math.PI) / 2, x2lng = x=>x * 360 - 180, y2lat = y=>Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
const hooks = []; const tell = why=>hooks.forEach(f=>{ try{ f(why); }catch(e){ console.warn('影響建物', e.message); } });

// ── 資料 ─────────────────────────────────
let _base = null, cbox = {};
const base = ()=>_base || (_base = Promise.all([J('bld/town.json'), J('town_polys.json'), J('bld/slope.json')]).then(([d, p, z])=>{
  S.D = d; S.P = p; S.Z = z.z; for(const [k, b] of Object.entries(p)){ const c = d.c[k.slice(0, 3)], q = cbox[c]; if(c) cbox[c] = q ? [Math.min(q[0], b[0]), Math.min(q[1], b[1]), Math.max(q[2], b[2]), Math.max(q[3], b[3])] : b.slice(0, 4); }
}).catch(e=>{ _base = null; throw e; }));
const unpack = async u=>{ const b = await fetch(u).then(r=>{ if(!r.ok) throw new Error(`${u} HTTP ${r.status}`); return r.arrayBuffer(); }), n = new DataView(b).getUint32(0, true); return {h:JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))), b, o:4 + n}; };
const packs = {}, pack = u=>packs[u] || (packs[u] = unpack(u).catch(e=>{ delete packs[u]; throw e; }));
//  現在用哪一種延時：影響建物開著時用它自己的，否則跟著地圖上的雨量情境
const hour = ()=>S.on || !window.Rain ? S.h : Rain.custom() ? Rain.cur().h : 24;
let W = null, wid = 0; const wait = new Map();
function work(buf, n, mesh, x, y){ if(!W){ W = new Worker('bld3d-worker.js?t=' + FORMOSA_BUILD); W.onmessage = e=>{ const f = wait.get(e.data.id); wait.delete(e.data.id); if(f) e.data.err ? f[1](new Error(e.data.err)) : f[0](e.data); }; } return new Promise((a, b)=>{ wait.set(++wid, [a, b]); W.postMessage({id:wid, buf, n, mesh, h:hour(), x, y, skip:mesh !== false && window.Models ? Models.LM.filter(l=>l.r).map(l=>[(lng2x(l.c[0]) * N14 - x) * EXT, (lat2y(l.c[1]) * N14 - y) * EXT, l.r / (40075016.7 * Math.cos(l.c[1] * Math.PI / 180) / N14) * EXT]).filter(q=>q[0] > -900 && q[0] < EXT + 900 && q[1] > -900 && q[1] < EXT + 900) : null}, [buf]); }); }
const ctys = (x, y)=>Object.keys(cbox).filter(k=>{ const b = cbox[k]; return b[0] < x2lng((x + 1) / N14) && b[2] > x2lng(x / N14) && b[1] < y2lat(y / N14) && b[3] > y2lat((y + 1) / N14); });
//  一塊第 14 層圖磚裡的建物：[{D, M}]；D.zones 是影響範圍編號
async function tile(x, y, mesh){ const k = `${ZT}/${x}/${y}`.slice(3), L = await Promise.all(ctys(x, y).map(async c=>{ const P = await pack(`bld/${c}.bin`), t = P.h.t[k]; if(!t) return null; const r = await work(P.b.slice(P.o + t[0], P.o + t[0] + t[1]), t[2], mesh, x, y); r.D.zones = P.h.zones; return r; })); return L.filter(Boolean); }
//  每一棟的清單（一個縣市一份）
const lists = {}, list = c=>lists[c] || (lists[c] = (async()=>{ const P = await unpack(`bld/list/${c}.bin`), n = P.h.n; P.h.vill.forEach(v=>{ v[1] = v[1].replace(/[\[\]]/g, ''); }); const u = new Uint8Array(await new Response(new Blob([new Uint8Array(P.b, P.o)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const at = (T, o)=>new T(u.buffer.slice(o * n, o * n + n * T.BYTES_PER_ELEMENT)), v = at(Uint16Array, 0), x = at(Int32Array, 2), y = at(Int32Array, 6); for(let i = 1; i < n; i++){ x[i] += x[i - 1]; y[i] += y[i - 1]; }
  return {n, vill:P.h.vill, zones:P.h.zones, v, x, y, h:at(Uint16Array, 10), q:at(Uint16Array, 12), a:at(Uint16Array, 14), b:at(Uint16Array, 16), th:Object.fromEntries(FR.HS.map((h, i)=>[h, Array.from({length:5}, (_, k)=>new Uint8Array(u.buffer, (18 + i * 5 + k) * n, n))]))}; })().catch(e=>{ delete lists[c]; throw e; }));

// ── 判斷 ─────────────────────────────────
const mx = ()=>MM[S.h][MM[S.h].length - 1], LO = ()=>FR.WRA[S.h][0], depthOf = (th, i, R = S.R)=>FR.depth(th, S.h, R, i * 5), wdepth = w=>w ? FR.depth(codes(w, S.h), S.h, S.R) : 0;
const cls = d=>d >= 3 ? 5 : d >= 2 ? 4 : d >= 1 ? 3 : d >= .5 ? 2 : d >= .3 ? 1 : 0;
const floors = h2=>Math.max(1, Math.round(h2 / 2 / FLOOR));                // h2＝高度×2
const trapped = (d, h2)=>d >= 1 && h2 > 0 && (floors(h2) - 1) * FLOOR < d;      // 沒有不淹水的樓層；沒有高度的不算在這裡
//  統計用的雨量級距（bld_pack.py 的 STEP）：取不超過目前雨量的那一級。t[1] 依 24、12、6 小時接在一起
const ST = ()=>S.D.step[S.h], SI = ()=>{ const T = ST(); let i = -1; while(i < T.length - 1 && T[i + 1] <= S.R + .5) i++; return i; }, R50 = ()=>{ const i = SI(); return i < 0 ? 0 : ST()[i]; }, OFS = ()=>{ let o = 0; for(const h of FR.HS){ if(h === S.h) return o; o += S.D.step[h].length; } return 0; }, RI = ()=>{ const i = SI(); return i < 0 ? -1 : i + OFS(); };
const alarm = z=>{ const q = S.Z && S.Z[z]; return !!q && q[1] > 0 && q[1] <= S.E; };
const where = ()=>selected ? selected.county + selected.township : typeof _pickedCounty === 'string' ? _pickedCounty : '';

// ── 2D：建物輪廓（放大到第 13 層以上） ───────────────────
const cache = new Map(), flat = (x, y)=>{ const k = x + '/' + y; let p = cache.get(k); if(!p){ p = tile(x, y, false).then(L=>L.map(({D})=>{ const B = new Int16Array(D.n * 4); for(let i = 0; i < D.n; i++){ let a = 32767, b = 32767, c = -32768, d = -32768; for(let j = D.at[i]; j < D.at[i + 1]; j++){ const X = D.xy[2 * j], Y = D.xy[2 * j + 1]; if(X < a) a = X; if(X > c) c = X; if(Y < b) b = Y; if(Y > d) d = Y; } B.set([a, b, c, d], i * 4); } D.box = B; return D; })); cache.set(k, p); p.catch(()=>cache.delete(k)); if(cache.size > 90) cache.delete(cache.keys().next().value); } return p; };
function kind(D, Z){ return S.haz === 'flood' ? i=>{ const d = depthOf(D.th, i); return trapped(d, D.fl[i] & 1 ? 0 : D.h[i]) ? 6 : cls(d); } : i=>{ const z = D.zone[i]; return z < 0 ? 0 : Z[z] ? 6 : 7; }; }
const INK = [DRY, ...PAL, HOT, ZONE];
async function paintTile(cv, c){
  const z = c.z, L = [], px = cv.width; if(z >= ZT){ const f = 2 ** (z - ZT); L.push([Math.floor(c.x / f), Math.floor(c.y / f), (c.x % f) * EXT / f, (c.y % f) * EXT / f, px / (EXT / f)]); } else{ const f = 2 ** (ZT - z); for(let i = 0; i < f; i++) for(let j = 0; j < f; j++) L.push([c.x * f + i, c.y * f + j, -i * EXT, -j * EXT, px / (EXT * f)]); }
  cv._q = await Promise.all(L.map(async v=>[v, await flat(v[0], v[1])])); ink(cv);
}
function ink(cv){
  if(!cv._q) return; const g = cv.getContext('2d'), P = INK.map(()=>new Path2D()), px = cv.width; g.clearRect(0, 0, px, px);
  for(const [[, , ox, oy, s], Ds] of cv._q) for(const D of Ds){ const Z = S.haz === 'slope' ? D.zones.map(alarm) : null, K = kind(D, Z), x1 = ox + px / s, y1 = oy + px / s, B = D.box; for(let i = 0; i < D.n; i++){ if(B[i * 4] > x1 || B[i * 4 + 1] > y1 || B[i * 4 + 2] < ox || B[i * 4 + 3] < oy) continue; const p = P[K(i)]; let j = D.at[i]; p.moveTo((D.xy[2 * j] - ox) * s, (D.xy[2 * j + 1] - oy) * s); for(j++; j < D.at[i + 1]; j++) p.lineTo((D.xy[2 * j] - ox) * s, (D.xy[2 * j + 1] - oy) * s); p.closePath(); } }
  P.forEach((p, i)=>{ g.fillStyle = INK[i]; g.globalAlpha = i ? 1 : .5; g.fill(p); if(i){ g.globalAlpha = i === 6 ? .9 : .35; g.lineWidth = i === 6 ? 1.6 : .8; g.strokeStyle = i === 6 ? '#7a1408' : '#0b2540'; g.stroke(p); } });
}
const Flat = L.GridLayer.extend({createTile(c, done){ const cv = document.createElement('canvas'), r = Math.min(2, devicePixelRatio || 1); cv.width = cv.height = 256 * r; paintTile(cv, c).then(()=>done(null, cv), e=>{ console.warn('建物', e.message); done(e, cv); }); return cv; }});
let grid = null, street = null, dots = null, zones = null, marks = null, _rp = 0;
const reink = ()=>{ if(grid && map.hasLayer(grid)) Object.values(grid._tiles).forEach(t=>ink(t.el)); };

// ── 2D：縮小時一個鄉鎮市區一個圓，面積＝受影響棟數 ─────────────
const cnt = k=>{ const t = S.D.t[k]; if(!t) return 0; if(S.haz === 'slope') return Object.values(S.Z).reduce((a, q)=>a + (q[2].startsWith(k) && q[1] > 0 && q[1] <= S.E ? q[5] : 0), 0); const i = RI(); return i < 0 ? 0 : t[1][i].reduce((a, b)=>a + b, 0); };
let sums = null; const slopeSum = ()=>{ const o = {}; for(const q of Object.values(S.Z)) if(q[1] > 0 && q[1] <= S.E){ const k = q[2].slice(0, q[4] || 6); o[k] = (o[k] || 0) + q[5]; } return o; };
function circles(){
  if(!dots) return; const far = S.on && map.getZoom() < 13; document.body.classList.toggle('imp-near', S.on && !far); if(!far){ if(map.hasLayer(dots)) map.removeLayer(dots); return; } if(!map.hasLayer(dots)) dots.addTo(map);
  sums = S.haz === 'slope' ? slopeSum() : null; const f = (S.haz === 'slope' ? .75 : .3) * 2 ** ((map.getZoom() - 7) * .35);
  for(const [k, m] of Object.entries(dots.by)){ const n = sums ? sums[k] || 0 : cnt(k), r = n ? Math.max(2, Math.sqrt(n) * f) : 0; if(m._n !== n || m._f !== f){ m._n = n; m._f = f; m.setRadius(r); } if(m._h !== S.haz){ m._h = S.haz; m.setStyle({fillColor:S.haz === 'slope' ? HOT : '#2f7fd0'}); } }
}
function build(){
  if(grid) return; for(const [n, z] of [['bldPane', 399], ['impPane', 612]]) if(!map.getPane(n)){ map.createPane(n); map.getPane(n).style.zIndex = z; } map.getPane('bldPane').style.pointerEvents = 'none';
  if(!map.getPane('bldBase')){ map.createPane('bldBase'); map.getPane('bldBase').style.zIndex = 396; map.getPane('bldBase').style.pointerEvents = 'none'; }
  street = L.tileLayer('https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}', {pane:'bldBase', minZoom:13, maxNativeZoom:19, maxZoom:22, no3d:true, className:'imp-street', attribution:'內政部國土測繪中心'});
  grid = new Flat({pane:'bldPane', minZoom:13, updateWhenZooming:false, keepBuffer:1, no3d:true}); dots = L.layerGroup(); dots.by = {}; const rend = L.svg({pane:'impPane', padding:.3});
  for(const [k, b] of Object.entries(S.P)){ if(!S.D.t[k]) continue; const c = S.D.t[k][2] || S.D.t[k][4] || [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], m = dots.by[k] = L.circleMarker([c[1], c[0]], {renderer:rend, radius:0, weight:1.2, color:'#fff', fillColor:'#2f7fd0', fillOpacity:.72}); m.bindTooltip(()=>`<b>${k}</b><br>${S.haz === 'slope' ? `達到警戒值的影響範圍內 ${nf(m._n)} 棟` : `${nf(m._n)} 棟周圍淹 0.3 公尺以上`}<br><span style="color:#64748b">點一下看是哪些</span>`, {sticky:true}); m.on('click', e=>{ L.DomEvent.stop(e); go(k); }); dots.addLayer(m); }
  marks = L.layerGroup(); map.on('zoomend', ()=>S.on && circles()); map.on('click', pick);
}
//  點一棟建物：高度、下到多少毫米會淹到各深度、在哪一處影響範圍內
async function pick(e){
  if(!S.on || map.getZoom() < 14) return; const X = lng2x(e.latlng.lng) * N14, Y = lat2y(e.latlng.lat) * N14, x = Math.floor(X), y = Math.floor(Y), px = (X - x) * EXT, py = (Y - y) * EXT;
  for(const D of await flat(x, y).catch(()=>[])) for(let i = 0; i < D.n; i++){ const B = D.box; if(px < B[i * 4] || py < B[i * 4 + 1] || px > B[i * 4 + 2] || py > B[i * 4 + 3]) continue; let q = false; for(let a = D.at[i], b = D.at[i + 1] - 1; a < D.at[i + 1]; b = a++){ const xa = D.xy[2 * a], ya = D.xy[2 * a + 1], xb = D.xy[2 * b], yb = D.xy[2 * b + 1]; if((ya > py) !== (yb > py) && px < (xb - xa) * (py - ya) / (yb - ya) + xa) q = !q; } if(!q) continue;
    const h = D.h[i], no = D.fl[i] & 1, z = D.zone[i] >= 0 ? D.zones[D.zone[i]] : null, Q = z && S.Z[z], W = FR.DEP.slice(0, 5).map((d, k)=>[d, FR.mmOf(S.h, D.th[i * 5 + k])]).filter(([, m], k, A)=>m < Infinity && (k === 4 || A[k + 1][1] > m)).map(([d, m])=>`${m.toLocaleString()} 毫米：淹到 ${d} 公尺${trapped(d, no ? 0 : h) ? '，沒有不淹水的樓層' : ''}`);
    Places.spot([e.latlng.lng, e.latlng.lat], '', {t:no ? '這一棟沒有高度資料' : `約 ${floors(h)} 層樓，高 ${h < 20 ? (h / 2).toFixed(1) : Math.round(h / 2)} 公尺`, warn:(W.length ? `<div class="pc-w wet">${S.h} 小時雨量與周圍水深<br>${W.join('<br>')}</div>` : '') + (Q ? `<div class="pc-w slope">在影響範圍內：${esc(z)}，警戒值 ${Q[1] || '—'} 毫米</div>` : '')}); return; }
}
//  土石流、大規模崩塌的影響範圍與溪流（達到警戒值就變紅）
const zsty = z=>{ const q = S.Z[z.k] || [0, 0], on = q[1] > 0 && q[1] <= S.E; return {color:on ? z.t === 'la' ? '#7a0f6b' : '#8f1409' : '#c9820a', fillColor:on ? z.t === 'la' ? '#b5179e' : '#d62f1f' : '#f2b134', fillOpacity:on ? .5 : .22, weight:1.3, on}; };
async function zoneLayer(){
  if(zones) return zones; const [I, G] = await Promise.all([J('impact_geo.json'), J('debris_geo.json')]); if(zones) return zones; zones = L.layerGroup(); zones.p = []; if(!map.getPane('impZone')){ map.createPane('impZone'); map.getPane('impZone').style.zIndex = 398; }
  const ll = r=>r.map(p=>[p[1], p[0]]), rend = L.canvas({pane:'impZone', padding:.3});
  S.flow = {type:'FeatureCollection', features:Object.entries(G.streams).filter(([, v])=>v.l).map(([k, v])=>({type:'Feature', properties:{k, a:(S.Z[k] || [0, 0])[1]}, geometry:{type:'MultiLineString', coordinates:v.l.map(l=>down(l, I.df[k]))}}))};
  for(const f of S.flow.features) zones.addLayer(L.polyline(f.geometry.coordinates.map(ll), {renderer:rend, color:'#4b93c9', weight:2, interactive:false}));
  for(const t of ['df', 'la']) for(const [k, R] of Object.entries(I[t])){ const P = R.filter(r=>r.length > 3).map(r=>[ll(r)]); if(!P.length) continue; const z = {k, t}, m = L.polygon(P, {renderer:rend, ...zsty(z)}); m.z = z; z.on = zsty(z).on; const q = S.Z[k] || [0, 0, '', 0]; m.bindTooltip(()=>`<b>${t === 'df' ? '土石流潛勢溪流' : '大規模崩塌潛勢區'}　${esc(k)}</b><br>${esc(q[2])}<br>警戒值 ${q[1] ? q[1] + ' 毫米' : '尚未訂定'}<br>影響範圍內 ${nf(q[0])} 棟${q[3] ? `、保全 ${nf(q[3])} 戶` : ''}`, {sticky:true}); zones.p.push(m); zones.addLayer(m); }
  return zones;
}
//  溪流線一律改成由上游往下游（終點靠近影響範圍）
const down = (l, R)=>{ if(!R) return l; const P = R.flat(), x = P.reduce((a, p)=>a + p[0], 0) / P.length, y = P.reduce((a, p)=>a + p[1], 0) / P.length, d = p=>Math.hypot(p[0] - x, p[1] - y); return d(l[0]) < d(l[l.length - 1]) ? l.slice().reverse() : l; };
function zonePaint(){ if(zones && map.hasLayer(zones)) zones.p.forEach(m=>{ const s = zsty(m.z); if(s.on !== m.z.on){ m.z.on = s.on; m.setStyle(s); } }); }

// ── 受影響的收容所、醫院、照護機構 ─────────────────────
const FK = {shelter:['避難收容所', '#f08c00', 'M12 3 2.5 11h2.7v9.5h5.3v-6h3v6h5.3V11h2.7z'], hosp:['醫院', '#d62f3a', 'M9.2 3h5.6v6.2H21v5.6h-6.2V21H9.2v-6.2H3V9.2h6.2z'], care:['老人福利機構', '#a3124f', ''], nurse:['護理之家', '#a3124f', ''], disab:['身心障礙福利機構', '#a3124f', '']};
FK.care[2] = FK.nurse[2] = FK.disab[2] = 'M9.5 1.8a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4zM8.4 7h2.4v4.2h5.4l2.6 6 2-.8.8 1.9-3.9 1.6-3-6.700H8.4zM7 10.600a6 6 0 1 0 7.9 8l-1.6-1.200A4 4 0 1 1 7 12.900z';
let FC = null; const facs = ()=>FC || (FC = Promise.all([J('shelters.geojson'), J('facilities.json')]).then(([s, f])=>{ const o = {}, add = (t, x)=>{ (o[t] = o[t] || []).push(x); };
  for(const q of s.features){ const p = q.properties; add(p.cty + p.twn, {k:'shelter', n:p.name, c:q.geometry.coordinates, w:p.w, z:p.z, cap:p.cap}); }
  for(const k of ['hosp', 'care', 'nurse', 'disab']) for(const x of f[k] || []) if(x.c) add(x.tw, {k, n:x.n, c:x.c, w:x.w, z:x.z}); return o; }).catch(e=>{ FC = null; throw e; }));
const facHit = x=>S.haz === 'flood' ? wdepth(x.w) >= .3 : !!(x.z && x.z.some(alarm));
async function facMarks(){
  const t = selected && where(), all = t ? (await facs())[t] || [] : []; if((selected && where()) !== t) return []; const hit = S.on ? all.filter(facHit) : [], key = hit.map(x=>x.k + x.n).join() + S.haz;
  if(marks && marks._k !== key){ marks._k = key; marks.clearLayers(); for(const x of hit){ const K = FK[x.k], d = wdepth(x.w); marks.addLayer(L.marker([x.c[1], x.c[0]], {pane:'impPane', keyboard:false, icon:L.divIcon({className:'imp-mk', iconSize:[26, 26], html:`<span style="--c:${K[1]};background:${K[1]}"><svg viewBox="0 0 24 24"><path d="${K[2]}"/></svg></span>`})}).bindTooltip(`<b>${esc(x.n)}</b><br>${K[0]}${x.cap ? `，可收容 ${nf(x.cap)} 人` : ''}<br>${S.haz === 'slope' ? `在影響範圍內：${esc(x.z.join('、'))}` : `周圍淹 ${CLS[cls(d) - 1] || ''}`}`)); } }
  return hit;
}

// ── 面板 ─────────────────────────────────
const bar = (c, t, v, mx, n)=>`<div class="im-br"><i style="background:${c}"></i><span>${t}</span><u style="width:${Math.max(v ? 1.5 : 0, v / mx * 100)}%;background:${c}"></u><b>${n}</b></div>`;
const row = (c, t, v, k)=>`<button class="im-row" data-k="${k}"${v ? '' : ' disabled'}><i style="background:${c}"></i><span>${t}</span><b>${nf(v)}<small> 棟</small></b></button>`;
let _pn = 0, _ph = '';
async function panel(){
  const el = $('body-impact'); if(!el || !S.on || !S.D) return; const n = ++_pn, w = where(), t = S.D.t[w], F = S.haz === 'flood', i = RI(); let h = '';
  const hit = await facMarks().catch(()=>[]), O = !F && w ? await list(S.D.c[w.slice(0, 3)]).then(D=>rows(D, w), ()=>[]) : null; if(n !== _pn) return;      // 坡地：同一棟可能在兩處範圍內，用每一棟的清單算才不會重複
  if(t && selected){
    if(F){ const c = i < 0 ? [0, 0, 0, 0, 0] : t[1][i], s = c.reduce((a, b)=>a + b, 0), mx = Math.max(1, ...t[1].slice(OFS(), OFS() + ST().length).flat());
      h = `<div class="im-big">${i < 0 ? '—' : `${nf(s)}<small>棟周圍淹 0.3 公尺以上</small>`}</div><p class="im-sub">${i < 0 ? `${ST()[0]} 毫米以下沒有統計` : `${w}共 ${nf(t[0])} 棟的 ${s && s / t[0] < .01 ? '不到 1' : Math.round(s / t[0] * 100)}%`}</p>` + (i < 0 ? '' : `<div class="im-br im-lo"><i></i><span>${LOW}</span><b>${nf(t[0] - s)}</b></div>`) + c.map((v, k)=>bar(PAL[k], CLS[k], v, mx, i < 0 ? '—' : nf(v))).join('');
      if(i >= 0 && S.h === 24) h += `<div class="im-sec">${row(HOT, '沒有不淹水的樓層（估計）', t[5][i], 'trap')}${row('#8b97a3', '淹 1 公尺以上、樓層不明', t[6][i], 'unk')}</div>`;
    }else{ const Z = Object.entries(S.Z).filter(([, q])=>q[2].startsWith(w)), on = Z.filter(([k])=>alarm(k)), mx = Math.max(1, ...Z.map(([, q])=>q[0]));
      h = Z.length ? `<div class="im-big">${nf(O.filter(o=>o.t).length)}<small>棟在達到警戒值的影響範圍內</small></div><p class="im-sub">${on.length} 處達到，共 ${Z.length} 處；影響範圍內總共 ${nf(O.length)} 棟</p>` + Z.sort((a, b)=>alarm(b[0]) - alarm(a[0]) || b[1][0] - a[1][0]).slice(0, 8).map(([k, q])=>`<button class="im-z" data-z="${esc(k)}"><i style="background:${alarm(k) ? k.includes('DF') ? '#d62f1f' : '#b5179e' : '#f2b134'}"></i><span>${esc(k)}<small>　${esc(q[2].slice(q[4]))}　警戒值 ${q[1] || '—'}</small></span><b>${nf(q[0])}<small> 棟</small></b></button>`).join('') + (Z.length > 8 ? `<p class="im-sub">另有 ${Z.length - 8} 處，地圖上都有</p>` : '') : `<p class="im-sub">${w}沒有土石流潛勢溪流或大規模崩塌潛勢區。</p>`; }
    const by = {}; hit.forEach(x=>{ (by[x.k] = by[x.k] || []).push(x); }); const g = Object.keys(FK).filter(k=>by[k]).map(k=>`<button class="im-fac" data-f="${k}"><svg width="15" height="15" viewBox="0 0 24 24" fill="${FK[k][1] === '#a3124f' ? '#ea6aa0' : FK[k][1]}"><path d="${FK[k][2]}"/></svg><span>${FK[k][0]} ${by[k].length} 處${by[k].length < 3 ? `：${by[k].map(x=>esc(x.n)).join('、')}` : ''}</span><em>帶我去看</em></button>`).join('');
    h += g ? `<div class="im-sec">${g}</div>` : F && i < 0 ? '' : '<div class="im-sec im-sub" style="margin:0">收容所、醫院與照護機構都不受影響</div>';
    h += '<div class="im-sec" id="im-list"></div>';
  }else{ const c = w, K = Object.keys(S.D.t).filter(k=>k.startsWith(c)); sums = F ? null : slopeSum(); const V = K.map(k=>[k, F ? cnt(k) : sums[k] || 0, F && i >= 0 && S.h === 24 ? S.D.t[k][5][i] : 0, F && i >= 0 && S.h === 24 ? S.D.t[k][6][i] : 0]).filter(v=>v[1]).sort((a, b)=>b[1] - a[1]), sum = j=>V.reduce((a, v)=>a + v[j], 0), mx = V.length ? V[0][1] : 1;
    h = `<div class="im-big">${F && i < 0 ? '—' : `${nf(sum(1))}<small>${F ? '棟周圍淹 0.3 公尺以上' : '棟在達到警戒值的影響範圍內'}</small>`}</div><p class="im-sub">${F && i < 0 ? `${S.fcmax != null && Math.abs(S.R - S.fcmax) < 1 ? `${Ahead.label()}的雨量還不到會淹水的程度。拉動下面的雨量，可以看下大雨時的樣子` : `${ST()[0]} 毫米以下沒有統計`}` : `${c || '全臺'} ${V.length} 個鄉鎮市區`}</p>` + (F && i >= 0 && S.h === 24 ? `<div class="im-sec" style="margin-top:0">${row(HOT, '沒有不淹水的樓層（估計）', sum(2), 'trap')}${row('#8b97a3', '淹 1 公尺以上、樓層不明', sum(3), 'unk')}</div>` : '')
      + (V.length ? '<div class="im-sec">' + V.slice(0, S.more ? 400 : 12).map(v=>`<button class="im-t" data-t="${v[0]}"><span>${c ? v[0].slice(3) : v[0]}</span><u style="width:${v[1] / mx * 100}%;background:${F ? '#3d8bd6' : HOT}"></u><b>${nf(v[1])}</b></button>`).join('') + (V.length > 12 ? `<button class="im-more">${S.more ? '收起' : `看全部 ${V.length} 個`}</button>` : '') + '</div>' : '');
    if(c) h += '<div class="im-sec" id="im-list"></div>'; }
  h += `<p class="im-note">${F ? `${S.R > FR.OFF[S.h] ? `${FR.OFF[S.h]} 毫米以內是水利署的模擬，以上依地形推估。` : '水面是水利署模擬的最大淹水深度，兩個模擬雨量之間用內插。'}建物高度是衛星推估，矮房子容易低估，樓層要到現場確認。` : '有效累積雨量達到水保署警戒值就變紅。影響範圍內的建物不分樓層，都要離開。'}</p>`;
  if(h !== _ph || !el.firstChild){ _ph = h; el.innerHTML = h; el.querySelectorAll('[data-t]').forEach(b=>b.onclick = ()=>go(b.dataset.t)); el.querySelectorAll('.im-more').forEach(b=>b.onclick = ()=>{ S.more = !S.more; panel(); });
    el.querySelectorAll('[data-k]').forEach(b=>b.onclick = ()=>{ S.pick = b.dataset.k; if(w && w.length > 3) table(true); }); el.querySelectorAll('[data-z]').forEach(b=>b.onclick = ()=>{ const m = zones && zones.p.find(p=>p.z.k === b.dataset.z); if(m) map.fitBounds(m.getBounds().pad(.4), {maxZoom:16}); });
    el.querySelectorAll('[data-f]').forEach(b=>b.onclick = ()=>{ const L0 = hit.filter(x=>x.k === b.dataset.f), x = L0[S._f = ((S._f || 0) + 1) % L0.length]; stop(); map.setView([x.c[1], x.c[0]], 17); }); }
  if($('im-list')) table().catch(e=>{ const q = $('im-list'); if(q) q.textContent = ''; console.warn('影響建物清單', e.message); });
}
//  村里彙整與每一棟的清單
function rows(D, w){ const R = R50(), q = new Uint8Array(5), th = D.th[S.h], F = S.haz === 'flood', ok = D.vill.map(v=>v[0].startsWith(w)), za = D.zones.map(alarm), O = []; for(let i = 0; i < D.n; i++){ if(!ok[D.v[i]]) continue; for(let k = 0; k < 5; k++) q[k] = th[k][i]; const d = F ? FR.depth(q, S.h, R) : 0; if(F ? d < .3 : !(D.a[i] || D.b[i])) continue; O.push({i, d, t:F ? trapped(d, D.h[i]) : !!(D.a[i] && za[D.a[i] - 1] || D.b[i] && za[D.b[i] - 1])}); } return O; }
async function table(jump){
  const w = where(), el = $('im-list'); if(!el || !w) return; const c = S.D.c[w.slice(0, 3)], F = S.haz === 'flood'; if(!lists[c]) el.innerHTML = '<span class="im-sub">讀取清單…</span>'; const D = await list(c); if(w !== where() || !$('im-list')) return;
  const O = rows(D, w), V = {}; for(const o of O){ const v = V[D.v[o.i]] = V[D.v[o.i]] || [0, 0, 0]; v[0]++; if(o.d >= 1) v[1]++; if(o.t) v[2]++; }
  const K = Object.entries(V).sort((a, b)=>b[1][2] - a[1][2] || b[1][1] - a[1][1] || b[1][0] - a[1][0]), nm = k=>w.length > 3 ? D.vill[k][1] || '（界線外）' : D.vill[k].join('').slice(3), q = $('im-list');
  if(!O.length){ q.innerHTML = ''; return; } if(S.vil && !V[S.vil]) S.vil = null;
  q.innerHTML = `<div class="im-h"><b>村里彙整</b><button class="im-csv">下載 ${nf(O.length)} 棟清單</button></div><table class="im-tb"><tr><th>村里</th><th>${F ? '淹 0.3 公尺以上' : '影響範圍內'}</th>${F ? '<th>1 公尺以上</th><th>沒有不淹水樓層</th>' : '<th>達到警戒值</th>'}</tr>${K.slice(0, S.allv ? 999 : 8).map(([k, v])=>`<tr data-v="${k}"${k === S.vil ? ' class="on"' : ''}><td>${esc(nm(k))}</td><td>${nf(v[0])}</td>${F ? `<td>${v[1] ? nf(v[1]) : '—'}</td>` : ''}<td${v[2] ? ` style="color:#ff9b87;font-weight:700"` : ''}>${v[2] ? nf(v[2]) : '—'}</td></tr>`).join('')}</table>${K.length > 8 ? `<button class="im-more">${S.allv ? '收起' : `看全部 ${K.length} 個村里`}</button>` : ''}<div id="im-one"></div>`;
  q.querySelector('.im-csv').onclick = ()=>csv(D, O, w); const m = q.querySelector('.im-more'); if(m) m.onclick = ()=>{ S.allv = !S.allv; table(); }; q.querySelectorAll('[data-v]').forEach(r=>r.onclick = ()=>{ S.vil = S.vil === r.dataset.v ? null : r.dataset.v; S.pick = null; table(); });
  if(S.vil || S.pick) one(D, O); if(jump && $('im-one')) $('im-one').scrollIntoView({block:'nearest', behavior:CALM ? 'auto' : 'smooth'});
}
function one(D, O){
  const F = S.haz === 'flood', P = O.filter(o=>(!S.vil || D.v[o.i] === +S.vil) && (S.pick === 'trap' ? o.t : S.pick === 'unk' ? o.d >= 1 && !D.h[o.i] : true)).sort((a, b)=>b.t - a.t || b.d - a.d), e = $('im-one'); if(!e) return;
  e.innerHTML = `<div class="im-h"><b>${S.vil ? esc(D.vill[S.vil][1]) : S.pick === 'trap' ? '沒有不淹水的樓層' : '樓層不明'}　${nf(P.length)} 棟</b><button class="im-x" aria-label="收起">×</button></div>` + P.slice(0, 50).map(o=>{ const h = D.h[o.i]; return `<button class="im-b" data-i="${o.i}"><i style="background:${o.t ? HOT : F ? PAL[cls(o.d) - 1] : ZONE}"></i><span>${F ? `淹 ${CLS[cls(o.d) - 1]}` : esc(D.zones[(D.a[o.i] || D.b[o.i]) - 1])}<small>　${h ? `估計 ${floors(h)} 層` : '樓層不明'}${S.vil ? '' : `　${esc(D.vill[D.v[o.i]][1])}`}</small></span><em>看位置</em></button>`; }).join('') + (P.length > 50 ? `<p class="im-sub">只列前 50 棟，其餘在下載的清單裡</p>` : '');
  e.querySelector('.im-x').onclick = ()=>{ S.vil = S.pick = null; table(); }; e.querySelectorAll('[data-i]').forEach(b=>b.onclick = ()=>spot([D.x[b.dataset.i] / 1e5, D.y[b.dataset.i] / 1e5]));
}
let ring = null, _rg = 0; function spot(c){ stop(); if(ring) map.removeLayer(ring); ring = L.marker([c[1], c[0]], {pane:'impPane', interactive:false, icon:L.divIcon({className:'imp-ring', iconSize:[44, 44], html:'<span></span>'})}).addTo(map); map.setView([c[1], c[0]], 18); clearTimeout(_rg); _rg = setTimeout(()=>{ if(ring) map.removeLayer(ring); ring = null; }, 9000); }
function csv(D, O, w){
  const F = S.haz === 'flood', q = s=>`"${String(s == null ? '' : s).replace(/"/g, '""')}"`, H = ['縣市', '鄉鎮市區', '村里', '經度', '緯度', '估計高度（公尺）', '估計樓層', ...(F ? [`${S.h} 小時 ${R50()} 毫米周圍水深`, '沒有不淹水的樓層（估計）'] : ['達到警戒值']), ...FR.DEP.slice(0, 5).map(d=>`${S.h} 小時下到多少毫米會淹 ${d} 公尺`), '土石流潛勢溪流', '大規模崩塌潛勢區', '地圖'];
  const L0 = O.slice().sort((a, b)=>D.v[a.i] - D.v[b.i] || b.t - a.t || b.d - a.d).map(({i, d, t})=>{ const [tw, v] = D.vill[D.v[i]], x = (D.x[i] / 1e5).toFixed(5), y = (D.y[i] / 1e5).toFixed(5), h = D.h[i], g = D.th[S.h].map(t=>FR.mmOf(S.h, t[i])); return [tw.slice(0, 3), tw.slice(3), v, x, y, h ? (h / 2).toFixed(1) : '', h ? floors(h) : '不明', ...(F ? [CLS[cls(d) - 1], t ? '是' : d >= 1 && !h ? '要確認' : ''] : [t ? '是' : '']), ...g.map(m=>m === Infinity ? '' : m), D.a[i] ? D.zones[D.a[i] - 1] : '', D.b[i] ? D.zones[D.b[i] - 1] : '', `https://www.google.com/maps?q=${y},${x}`].map(q).join(','); });
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + [H.map(q).join(','), ...L0].join('\r\n')], {type:'text/csv'})); a.download = `影響建物_${w}_${F ? `${S.h}小時${R50()}毫米` : `有效累積雨量${Math.round(S.E)}毫米`}.csv`; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href), 5000);
}

// ── 情境列 ─────────────────────────────────
function ui(){
  if($('im-bar')) return; const st = document.createElement('style');
  st.textContent = `.imp-street{filter:saturate(.35) brightness(1.02)}#im-bar{position:relative;display:grid;grid-template-columns:auto 1fr auto;gap:4px 14px;align-items:center;padding:9px 14px 8px;font-size:13px}#im-play{width:42px;height:42px;border-radius:50%;background:#1b6fa8!important;color:#fff!important;font-size:16px;line-height:1;padding:0!important}
#im-v{font-size:15px;font-weight:700;text-align:right;min-width:9.2em;font-variant-numeric:tabular-nums;line-height:1.3}#im-v small{display:block;font-weight:400;font-size:12px;color:var(--ink2,#a9c6dc)}#im-trk{position:relative;padding-bottom:18px}#im-r{width:100%!important;margin:0;display:block}
#im-tick{position:absolute;left:7px;right:7px;top:19px;font-size:11.500px;color:var(--ink2,#a9c6dc);font-variant-numeric:tabular-nums}#im-tick span{position:absolute;transform:translateX(-50%);white-space:nowrap}#im-tick span::before{content:"";position:absolute;left:50%;top:-4px;height:4px;border-left:1px solid #7f9db6}#im-tick .fc{color:#ffd08a}
#im-opt{grid-column:1/-1;display:flex;gap:6px 12px;flex-wrap:wrap;align-items:center;color:var(--ink2,#a9c6dc);font-size:12px}
.im-big{font-size:28px;font-weight:700;line-height:1.25;font-variant-numeric:tabular-nums;color:#fff}.im-big small{font-size:13px;font-weight:400;color:#a9c6dc;margin-left:5px}.im-sub{color:#a9c6dc;font-size:12px;margin:0 0 8px;line-height:1.5}.im-note{color:#7f9db6;font-size:11.500px;line-height:1.55;margin:9px 0 0;border-top:1px solid #1d425f;padding-top:7px}
.im-br{display:grid;grid-template-columns:11px 5.8em 1fr 3.6em;gap:7px;align-items:center;font-size:12.500px;margin:3px 0;font-variant-numeric:tabular-nums}.im-br i,.im-row i,.im-b i,.im-z i{width:11px;height:11px;border-radius:3px;flex:none;display:block}.im-fac svg{flex:none}.im-lo i{border:1px solid #8b97a3;box-sizing:border-box}.im-lo span{grid-column:2/4}.im-br u,.im-t u{display:block;height:8px;border-radius:2px;text-decoration:none}.im-br b{text-align:right;font-weight:500}
.im-sec{border-top:1px solid #1d425f;margin-top:9px;padding-top:8px}#body-impact button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;text-align:left}#body-impact button:focus-visible{outline:2px solid #6bc8e8}
#body-impact .im-row,#body-impact .im-b,#body-impact .im-z,#body-impact .im-fac{display:flex;gap:8px;align-items:center;width:100%;padding:4px 0;font-size:12.500px}.im-row b,.im-z b{margin-left:auto;font-size:15px;font-variant-numeric:tabular-nums;white-space:nowrap}.im-row small,.im-z small,.im-b small{font-weight:400;font-size:11.500px;color:#a9c6dc}.im-row:disabled{opacity:.5;cursor:default!important}.im-fac em,.im-b em{margin-left:auto;font-style:normal;color:#7f9db6;font-size:11.500px;white-space:nowrap}.im-fac span,.im-b span,.im-z span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#body-impact .im-t{display:grid;grid-template-columns:7.2em 1fr 3.6em;gap:7px;align-items:center;width:100%;padding:3px 0;font-size:12.500px}.im-t b{text-align:right;font-weight:500;font-variant-numeric:tabular-nums}#body-impact .im-row:not(:disabled):hover,#body-impact .im-t:hover,#body-impact .im-b:hover,#body-impact .im-z:hover,#body-impact .im-fac:hover,.im-tb tr[data-v]:hover{background:rgba(107,200,232,.1)}
.im-h{display:flex;align-items:center;justify-content:space-between;font-size:13px;margin-bottom:4px}#body-impact .im-csv{border:1px solid #2b7fd9;color:#8cc4ff;border-radius:6px;padding:3px 9px;font-size:12px}#body-impact .im-more{color:#8cc4ff;font-size:12px;padding:5px 0}.im-tb{width:100%;border-collapse:collapse;font-size:12.500px;font-variant-numeric:tabular-nums}.im-tb th{font-weight:400;color:#7f9db6;font-size:11px;text-align:right;padding:2px 0 3px;line-height:1.3}.im-tb td{text-align:right;padding:4px 0;border-top:1px solid #12324a}.im-tb th:first-child,.im-tb td:first-child{text-align:left}.im-tb tr[data-v]{cursor:pointer}.im-tb tr.on{background:rgba(107,200,232,.16)}#im-one{margin-top:8px}
.imp-mk span{position:relative;display:grid;place-items:center;width:26px;height:26px;border-radius:50%;border:2px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.45);box-sizing:border-box}.imp-mk svg{width:15px;height:15px;fill:#fff}.imp-mk span::after,.imp-ring span{content:"";position:absolute;inset:-6px;border-radius:50%;border:2px solid var(--c,#ffe11a);animation:imp 1.8s ease-out infinite}.imp-ring span{inset:0;border-width:4px;box-shadow:0 0 0 2px #0b2540}@keyframes imp{from{transform:scale(.75);opacity:1}to{transform:scale(1.35);opacity:0}}@media (prefers-reduced-motion:reduce){.imp-mk span::after,.imp-ring span{animation:none}}
@media (max-width:760px){#im-bar{padding:8px 11px 7px;gap:3px 10px}#im-v{min-width:7em;font-size:14px}#im-fcm{display:none}}`; document.head.appendChild(st);
  const b = document.createElement('div'); b.id = 'im-bar'; b.className = 'pn'; b.innerHTML = `<button id="im-play" aria-label="播放">▶</button><div id="im-trk"><input id="im-r" type="range" min="0" max="650" step="1"><div id="im-tick"></div></div><div id="im-v"></div>
<div id="im-opt"><span class="seg" role="group" aria-label="災害"><button data-m="flood">淹水</button><button data-m="slope">土石流與大規模崩塌</button></span><span class="seg" id="im-h" role="group" aria-label="延時">${[6, 12, 24].map(h=>`<button data-h="${h}">${h} 小時</button>`).join('')}</span><span class="seg" id="im-by" role="group" aria-label="播放方式"><button data-b="rain">依雨量</button><button data-b="fc">依預報</button></span><span id="im-ah"></span><span id="im-fcm"></span><button id="im-x" style="margin-left:auto">關閉</button></div>`;
  (typeof dockEl === 'function' ? dockEl() : $('map')).appendChild(b); L.DomEvent.disableClickPropagation(b); L.DomEvent.disableScrollPropagation(b); b.addEventListener('mousemove', e=>e.stopPropagation());
  b.querySelectorAll('[data-m]').forEach(e=>e.onclick = ()=>haz(e.dataset.m)); b.querySelectorAll('[data-b]').forEach(e=>e.onclick = ()=>{ if(e.dataset.b === 'fc' && !S.fc) return; stop(); by(e.dataset.b); }); b.querySelectorAll('[data-h]').forEach(e=>e.onclick = ()=>dur(+e.dataset.h)); $('im-x').onclick = ()=>toggle(false); $('im-play').onclick = ()=>S.play ? stop() : play();
  $('im-r').oninput = e=>{ stop(); set(+e.target.value); refresh(true); };
}
const fcT = (k, s)=>{ const d = new Date(S.fc.t0 + k * 216e5 + 288e5); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${s ? '' : ('0' + d.getUTCHours()).slice(-2) + ' 時'}`; };
function set(v){ if(S.haz === 'slope') S.E = v; else if(S.by === 'fc'){ S.k = v; const i = Math.floor(v), f = v - i, a = S.fc.v[i], b = S.fc.v[i + 1]; S.R = a * (1 - f) + (b == null ? a : b) * f; } else S.R = v; }
function ticks(){ const F = S.haz === 'flood', r = $('im-r'); if(!r) return; if($('im-ah') && !$('im-ah').firstChild) $('im-ah').innerHTML = Ahead.html(); let T = []; const px = r.offsetWidth || 400, gp = 44 / px * EM, gap = 34 / px * EM > 100 ? 200 : 100;      // 刻度依實際寬度取捨，不重疊
  if(F && S.by === 'fc' && S.fc){ r.max = S.fc.v.length - 1; r.step = .01; r.value = S.k; T = S.fc.v.map((_, i)=>i % 4 ? null : [i, fcT(i, 1)]).filter(Boolean); }
  else if(F){ const M = mx(), g1 = M / px * 46; r.max = M; r.step = 1; r.value = S.R; T = [[0, '0'], ...FR.WRA[S.h], ...MM[S.h].filter(v=>v > FR.OFF[S.h] && v % 500 === 0), M].map(v=>Array.isArray(v) ? v : [v, v]).filter(([v], i, A)=>A.findIndex(q=>q[0] === v) === i).reduce((A, q)=>(!A.length || q[0] - A[A.length - 1][0] >= g1 ? A.push(q) : 0, A), []); if(S.h === 24 && S.fcmax >= 100) T = [...T.filter(([v])=>Math.abs(v - S.fcmax) > g1 * 1.4), [Math.min(M, S.fcmax), '預報上限', 1]]; }
  else{ r.max = EM; r.step = 1; r.value = S.E; const f = S.efc ? [[Math.min(EM, S.efc[0]), '目前', 1], ...(S.efc[1] - S.efc[0] > gp * 1.1 ? [[Math.min(EM, S.efc[1]), '預報上限', 1]] : [])] : []; T = [...f, ...[0, 100, 200, 300, 400, 500, 600, 700, 800, 900].filter(v=>v % gap === 0 && f.every(([u])=>Math.abs(u - v) > gp)).map(v=>[v, v])]; }
  $('im-tick').innerHTML = T.map(([v, t, f])=>`<span${f ? ' class="fc"' : ''} style="left:${v / r.max * 100}%">${t}</span>`).join(''); r.setAttribute('aria-label', F ? `${S.h} 小時累積雨量` : '有效累積雨量'); $('im-by').style.display = F && selected && S.h === 24 ? '' : 'none'; $('im-h').style.display = F ? '' : 'none'; document.querySelectorAll('#im-bar [data-h]').forEach(e=>e.setAttribute('aria-pressed', +e.dataset.h === S.h)); const pf = document.querySelector('#im-by [data-b=fc]'); pf.disabled = !S.fc; pf.style.opacity = S.fc ? 1 : .45;
  document.querySelectorAll('#im-bar [data-m]').forEach(e=>e.setAttribute('aria-pressed', e.dataset.m === S.haz)); document.querySelectorAll('#im-bar [data-b]').forEach(e=>e.setAttribute('aria-pressed', e.dataset.b === S.by));
  $('im-fcm').textContent = F && S.fcmax != null ? `${Ahead.label()}${selected ? '' : '，最多的地方'}${S.fcmax < 10 ? '不到 10' : `約 ${Math.round(S.fcmax / 10) * 10}`} 毫米` : ''; }
function value(){ const e = $('im-v'); if(e) e.innerHTML = S.haz === 'flood' ? S.by === 'fc' && S.fc ? `${fcT(S.k)}<small>過去 24 小時 ${Math.round(S.R)} 毫米</small>` : `${Math.round(S.R)} 毫米<small>${S.h} 小時累積雨量${S.R > FR.OFF[S.h] ? '，依地形推估' : ''}</small>` : `${Math.round(S.E)} 毫米<small>有效累積雨量</small>`; }
let _rt = 0, _pt = 0, _tm = 0; function refresh(now){ const t = performance.now(); value(); tell('level'); if(now || t - _rt > 160){ _rt = t; reink(); circles(); zonePaint(); } clearTimeout(_tm); if(!S.play && now !== 1) _tm = setTimeout(()=>{ reink(); circles(); zonePaint(); panel(); }, 90); else if(t - _pt > 420){ _pt = t; panel(); } }
//  預報：選定的預測時段內（ahead.js），過去 24 小時雨量的最高值與逐段變化；沒選鄉鎮市區時取全臺（或所選縣市）最高的
async function local(){ await Ahead.load(); const w = selected ? where() : '', t = selected; S.fcmax = w ? Ahead.rain(w) : Ahead.top(where()); S.fc = w && S.fcmax >= 100 ? Ahead.curve(w) : null; const a = t && t.alert_val, e = t && Ahead.etr(t); S.efc = a && t.etr2 != null ? [Math.round(t.etr2), Math.round(Math.max(t.etr2, e ? e[2] * a / 100 : 0))] : null; if(!S.fc && S.by === 'fc') S.by = 'rain'; ticks(); value(); }
//  換延時：每一棟的門檻要重算
function dur(h, R){ if(!MM[h]) return; stop(); const r = R == null ? Math.min(MM[h][MM[h].length - 1], FR.snap(h, S.R / FR.OFF[S.h] * FR.OFF[h])) : R, ch = h !== S.h; S.h = h; S.R = r; S.by = 'rain'; if(ch){ cache.clear(); if(grid && map.hasLayer(grid)) grid.redraw(); tell('dur'); } if($('im-bar')){ ticks(); refresh(true); } }
function by(v){ S.by = v; if(v === 'fc'){ S.k = 0; set(0); } ticks(); refresh(true); }
async function haz(m){
  if(m === S.haz && _hz) return; _hz = true; stop(); S.haz = m; S.vil = S.pick = null; if(m === 'slope'){ try{ await zoneLayer(); }catch(e){ console.warn('影響範圍', e.message); } const w = where(), T = Object.values(S.Z).filter(q=>q[2].startsWith(w) && q[1] > 0).map(q=>q[1]); S.E = selected && T.length ? Math.min(EM, Math.max(...T)) : 400; }
  if(zones){ if(m === 'slope' && S.on) zones.addTo(map); else map.removeLayer(zones); } ticks(); tell('haz'); if(marks) marks._k = ''; refresh(true); if(selected && m === S.haz && S.on) go(where(), true);
}
let _hz = false, _last = 0, hold = 0;
function step(n){ if(!S.play) return; const dt = Math.min(60, n - _last || 16); _last = n;
  if(n > hold){ if(S.haz === 'flood' && S.by === 'fc'){ set(Math.min(S.fc.v.length - 1, S.k + dt / 900)); $('im-r').value = S.k; if(S.k >= S.fc.v.length - 1) stop(); } else if(S.haz === 'flood'){ const a = S.R, M = mx(); S.R = Math.min(M, a + dt * (M - LO()) / LEN); const m = FR.WRA[S.h].find(v=>a < v && S.R >= v); if(m){ S.R = m; hold = n + 650; } $('im-r').value = S.R; if(S.R >= M) stop(); } else{ S.E = Math.min(EM, S.E + dt * 800 / LEN); $('im-r').value = S.E; if(S.E >= EM) stop(); } refresh(S.play ? 0 : true); }
  if(S.play) requestAnimationFrame(step); }
function play(){ if(S.haz === 'flood'){ if(S.by === 'fc'){ if(S.k >= S.fc.v.length - 1.02) S.k = 0; } else if(S.R >= mx() - 5 || S.R < 100) S.R = 100; } else if(S.E >= EM - 5) S.E = 100; S.play = true; _last = 0; $('im-play').textContent = '❚❚'; $('im-play').setAttribute('aria-label', '暫停'); requestAnimationFrame(step); }
function stop(){ if(!S.play) return; S.play = false; $('im-play').textContent = '▶'; $('im-play').setAttribute('aria-label', '播放'); refresh(true); }

// ── 開關 ─────────────────────────────────
//  帶到這個鄉鎮市區受影響最集中的地方
function go(w, keep){ const t = S.D && S.D.t[w], T = TOWNSHIPS.find(x=>x.county + x.township === w); if(!t || !T) return; if(!keep || selected !== T){ window._townClickAt = Date.now(); selected = T; try{ renderLayer(); updateInfo(T); const h = $('iCont-hint'); if(h) h.style.display = 'none'; ['all-summary', 'all-daily', 'all-hyeto'].forEach(n=>{ const e = $('sec-' + n); if(e) e.style.display = 'none'; }); }catch(e){} } const p = S.haz === 'slope' ? t[4] : t[2] || t[4]; if(p) map.setView([p[1], p[0]], S.haz === 'slope' ? 15 : 16); }
async function toggle(v, o){
  S.on = v == null ? !S.on : v; const b = $('bImpact'); if(b) b.classList.toggle('on', S.on); document.body.classList.toggle('imp-on', S.on); const sec = $('sec-impact'); if(sec) sec.style.display = S.on ? '' : 'none';
  if(!S.on){ stop(); document.body.classList.remove('imp-near'); [grid, street, dots, zones, marks].forEach(l=>l && map.removeLayer(l)); if($('im-bar')) $('im-bar').style.display = 'none'; tell('off'); return; }
  ui(); $('im-bar').style.display = ''; value(); try{ await base(); }catch(e){ $('im-v').innerHTML = '讀取失敗<small>請稍後再試</small>'; console.warn('影響建物', e.message); return; } if(!S.on) return;
  build(); if(o && o.haz) S.haz = o.haz; const rc = window.Rain && Rain.custom() && !(o && o.R) ? Rain.cur() : null; if(rc) dur(rc.h, rc.mm); if(o && o.h) dur(o.h, o.R || S.R); if(o && o.R) S.R = o.R; street.addTo(map); grid.addTo(map); marks.addTo(map); if(S.haz === 'slope'){ _hz = false; await haz('slope'); } _hz = true; await local(); if(!(o && o.R) && !rc && S.h === 24 && S.haz === 'flood' && S.by === 'rain'){ S.R = Math.min(mx(), S.fcmax || 0); ticks(); value(); }      /* 打開時先看預測的雨量，再自己拉到想看的情境 */ else if(!(o && o.R) && S.haz === 'slope' && S.efc){ S.E = Math.min(EM, S.efc[1]); ticks(); value(); } circles(); tell('on'); if($('body-impact')) $('body-impact').style.display = 'block'; secOpen.impact = true; panel();
}
let _sel = null; async function sel(){ if(!S.on || !S.D) return; const w = where(); if(w !== _sel){ _sel = w; S.vil = S.pick = null; S.more = S.allv = false; await local(); } panel(); }
//  預測時段改了：預報上限重算；目前停在預測雨量的，跟著換
async function ahead(){ if(!S.on) return; const o = S.fcmax, was = S.h === 24 && o != null && Math.abs(S.R - Math.min(mx(), o)) < 1; await local(); if(was && S.haz === 'flood' && S.by === 'rain'){ S.R = Math.min(mx(), S.fcmax || 0); } ticks(); refresh(true); }
window.Impact = {ahead, S, toggle, haz, panel:sel, go, play, stop, refresh, dur, hour, depthOf, wdepth, trapped, cls, alarm, tile, ctys, lng2x, lat2y, x2lng, y2lat, CLS, PAL, HOT, ZONE, ZT, EXT, N14, on:f=>hooks.push(f), base, list, rows, floors, spot};
})();
