/* 影響建物：淹水、土石流與大規模崩塌影響範圍內的每一棟建物，2D、3D 共用（按「影響建物」才載入）
   情境（雨量、延時、哪一種災害）跟著地圖上的雨量情境列（rain.js），不再另外有一條；依預報、案例時每個鄉鎮市區用自己的雨量
   資料由 bld_pack.py 產生：bld/{縣市}.bin 輪廓與高度、bld/list/{縣市}.bin 每一棟的清單、bld/town.json 各鄉鎮市區統計、bld/slope.json 警戒值。
   · 淹水：6、12、24 小時的任意雨量（rain-core.js）。每一棟存「下到多少毫米時周圍會淹到各深度」，官方模擬以外的雨量由地形推估。
   · 沒有不淹水的樓層：周圍淹 1 公尺以上，而且估計最高樓層的樓地板低於水面。能不能留在家裡往樓上躲，前提是家裡有不會淹到的房間（日本內閣府《避難情報指引》2021，屋內安全確保的條件）。
     高度是衛星推估，矮房子偏低，所以是「要先去確認的名單」；沒有高度的另外列。
   · 坡地影響範圍內不分樓層：土石流會直接破壞建物，不適合往樓上躲（Fuchs et al. 2007, NHESS 7, 495 的建物易損性）。 */
(function(){
'use strict';
const {MM, codes, lvl} = FR, CLS = ['0.3–0.5 公尺', '0.5–1 公尺', '1–2 公尺', '2–3 公尺', '3 公尺以上'], LOW = '0–0.3 公尺或不淹水', PAL = ['#b9dbf8', '#7cb9ee', '#3d8bd6', '#1a57ab', '#0a2a66'];
//  深度級距：0–0.3、0.3–0.5、0.5–1、1–2、2–3、3 公尺以上。水利署的圖從 0.3 公尺開始畫，所以 0–0.3 公尺和不淹水分不開，兩者合成一列、不上色
const HOT = '#e8432e', SOAK = '#ffb02e', ZONE = '#f6c667', DRY = '#9aa8b5', FLOOR = 3.3, ZT = 14, EXT = 8192, N14 = 2 ** ZT, EM = 900, LEN = 15000, CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;
//  E：3D 判斷坡地有沒有達到警戒值用的雨量（自訂＝這場雨；預報、案例＝畫面中央那個鄉鎮市區的有效累積雨量）
const S = {on:false, haz:'flood', sub:'', h:24, R:500, get E(){ if(Rain.custom()) return Rain.cur().mm; const w = near(), no = w && Effect.zones(w)[0], v = no && Effect.pct(no); return v == null ? 0 : v * S.Z[no][1]; }, get play(){ return !!Rain.running; }, spin:false, ex:1, tw:null, D:null, Z:null, vil:null};      // sub：坡地只看 df 土石流或 la 大規模崩塌，空的兩種都看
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
const hour = ()=>S.on || !window.Rain ? S.h : Rain.custom() ? Rain.sim()[0] : 24;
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
const trapped = (d, h2, n)=>d >= 1 && h2 > 0 && ((n || floors(h2)) - 1) * (n ? h2 / 2 / n : FLOOR) < d;      // 沒有不淹水的樓層；沒有高度的不算在這裡。n＝官方登錄的樓層數，有的話就用它和實際高度算每層多高
//  統計用的雨量級距（bld_pack.py 的 STEP）：取不超過目前雨量的那一級。t[1] 依 24、12、6 小時接在一起
const ST = ()=>S.D.step[S.h], SI = ()=>{ const T = ST(); let i = -1; while(i < T.length - 1 && T[i + 1] <= S.R + .5) i++; return i; }, R50 = ()=>{ const i = SI(); return i < 0 ? 0 : ST()[i]; }, OFS = ()=>{ let o = 0; for(const h of FR.HS){ if(h === S.h) return o; o += S.D.step[h].length; } return 0; }, RI = ()=>{ const i = SI(); return i < 0 ? -1 : i + OFS(); };
const of = z=>!S.sub || (S.sub === 'df') === z.includes('DF'), alarm = z=>of(z) && Effect.hit(z);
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
//  依預報、案例：這個鄉鎮市區自己的雨量，換成淹水面積相當的 24 小時雨量
const RIk = k=>{ if(!Rain.per()) return RI(); const r = Rain.eq24(k), T = S.D.step[24]; let i = -1; while(i < T.length - 1 && T[i + 1] <= r + .5) i++; return i; };
//  級距之間內插（大雨量每 100–200 毫米才一級）
const mix = (A, k)=>{ const i = k ? RIk(k) : RI(), p = Rain.per() && k, T = p ? S.D.step[24] : ST(), o = p ? 0 : OFS(), r = p ? Rain.eq24(k) : S.R; if(i < 0) return null; const j = i - o, f = j < T.length - 1 ? Math.max(0, Math.min(1, (r - T[j]) / (T[j + 1] - T[j]))) : 0, a = A[i], b = f ? A[i + 1] : a; return Array.isArray(a) ? a.map((v, q)=>Math.round(v + (b[q] - v) * f)) : Math.round(a + (b - a) * f); };
const cnt = k=>{ const t = S.D.t[k], c = t && mix(t[1], k); return c ? c.reduce((a, b)=>a + b, 0) : 0; };
let sums = null; const slopeSum = ()=>{ const o = {}; for(const [no, q] of Object.entries(S.Z)) if(alarm(no)){ const k = q[2].slice(0, q[4] || 6); o[k] = (o[k] || 0) + q[5]; } return o; };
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
  if(!S.on || map.getZoom() < 14 || !(window.BldTip && BldTip.cur) && typeof _hoverTip !== 'undefined' && _hoverTip) return; const P0 = window.Places; if(P0) P0.at = Date.now() + 60; const had = P0 && P0.key; if(window.BldTip && BldTip.cur) e = {latlng:L.latLng(BldTip.cur.p[1], BldTip.cur.p[0])}; const X = lng2x(e.latlng.lng) * N14, Y = lat2y(e.latlng.lat) * N14, x = Math.floor(X), y = Math.floor(Y), px = (X - x) * EXT, py = (Y - y) * EXT;
  let off = 0; for(const D of await flat(x, y).catch(()=>[])){ const o0 = off; off += D.n; for(let i = 0; i < D.n; i++){ const B = D.box; if(px < B[i * 4] || py < B[i * 4 + 1] || px > B[i * 4 + 2] || py > B[i * 4 + 3]) continue; let q = false; for(let a = D.at[i], b = D.at[i + 1] - 1; a < D.at[i + 1]; b = a++){ const xa = D.xy[2 * a], ya = D.xy[2 * a + 1], xb = D.xy[2 * b], yb = D.xy[2 * b + 1]; if((ya > py) !== (yb > py) && px < (xb - xa) * (py - ya) / (yb - ya) + xa) q = !q; } if(!q) continue;
    const h = D.h[i], no = D.fl[i] & 1, z = D.zone[i] >= 0 ? D.zones[D.zone[i]] : null, Q = z && S.Z[z], W = FR.DEP.slice(0, 5).map((d, k)=>[d, FR.mmOf(S.h, D.th[i * 5 + k])]).filter(([, m], k, A)=>m < Infinity && (k === 4 || A[k + 1][1] > m)).map(([d, m])=>`${m.toLocaleString()} 毫米：淹到 ${d} 公尺${trapped(d, no ? 0 : h) ? '，沒有不淹水的樓層' : ''}`);
    Places.spot([e.latlng.lng, e.latlng.lat], '', {key:`b${x}/${y}/${o0 + i + 1}`, t:no ? '這一棟沒有高度資料' : `約 ${floors(h)} 層樓，高 ${h < 20 ? (h / 2).toFixed(1) : Math.round(h / 2)} 公尺`, warn:(W.length ? `<div class="pc-w wet">${S.h} 小時雨量與周圍水深<br>${W.join('<br>')}</div>` : '') + (Q ? `<div class="pc-w slope">在影響範圍內：${esc(z)}，警戒值 ${Q[1] || '—'} 毫米</div>` : '')}); return; }
  } if(had && P0.key === had) P0.close();      // 點在沒有建物的地方：收起卡片
}
//  土石流、大規模崩塌的影響範圍與溪流（達到警戒值就變紅）
const zsty = z=>{ const on = alarm(z.k), no = !of(z.k); if(no) return {color:'#9aa8b5', fillColor:'#9aa8b5', fillOpacity:.08, weight:.8, on:-1}; return {color:on ? z.t === 'la' ? '#7a0f6b' : '#8f1409' : '#c9820a', fillColor:on ? z.t === 'la' ? '#b5179e' : '#d62f1f' : '#f2b134', fillOpacity:on ? .5 : .22, weight:1.3, on}; };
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
let _pn = 0, _ph = ''; const SEG = ()=>`<div class="im-seg" role="group" aria-label="災害">${Effect.KS.map(k=>`<button data-hz="${k}" aria-pressed="${k === (S.haz === 'flood' ? 'fl' : S.sub || 'df')}">${Effect.HZ[k][0]}</button>`).join('')}</div>`;
async function panel(){
  const el = $('body-impact'); if(!el || !S.on || !S.D) return; const n = ++_pn, w = where(), t = S.D.t[w], F = S.haz === 'flood', i = F && w.length > 3 ? RIk(w) : RI(); let h = '';
  const hit = await facMarks().catch(()=>[]), O = !F && w ? await list(S.D.c[w.slice(0, 3)]).then(D=>rows(D, w), ()=>[]) : null; if(n !== _pn) return;      // 坡地：同一棟可能在兩處範圍內，用每一棟的清單算才不會重複
  if(t && selected){
    if(F){ const c = mix(t[1], w) || [0, 0, 0, 0, 0], s = c.reduce((a, b)=>a + b, 0), mx = Math.max(1, ...t[1].slice(OFS(), OFS() + ST().length).flat());
      h = `<div class="im-big">${i < 0 ? '—' : `${nf(s)}<small>棟周圍淹 0.3 公尺以上</small>`}</div><p class="im-sub">${i < 0 ? `${ST()[0]} 毫米以下沒有統計` : `${w}共 ${nf(t[0])} 棟的 ${s && s / t[0] < .01 ? '不到 1' : Math.round(s / t[0] * 100)}%`}</p>` + (i < 0 ? '' : `<div class="im-br im-lo"><i></i><span>${LOW}</span><b>${nf(t[0] - s)}</b></div>`) + c.map((v, k)=>bar(PAL[k], CLS[k], v, mx, i < 0 ? '—' : nf(v))).join('');
      if(i >= 0 && S.h === 24) h += `<div class="im-sec">${row(HOT, '沒有不淹水的樓層（估計）', mix(t[5], w), 'trap')}${row('#8b97a3', '淹 1 公尺以上、樓層不明', mix(t[6], w), 'unk')}</div>`;
    }else{ const Z = Object.entries(S.Z).filter(([no, q])=>q[2].startsWith(w) && of(no)), on = Z.filter(([k])=>alarm(k)), mx = Math.max(1, ...Z.map(([, q])=>q[0]));
      h = Z.length ? `<div class="im-big">${nf(O.filter(o=>o.t).length)}<small>棟在達到警戒值的影響範圍內</small></div><p class="im-sub">${on.length} 處達到，共 ${Z.length} 處；影響範圍內總共 ${nf(O.length)} 棟</p>` + Z.sort((a, b)=>alarm(b[0]) - alarm(a[0]) || b[1][0] - a[1][0]).slice(0, 8).map(([k, q])=>`<button class="im-z" data-z="${esc(k)}"><i style="background:${alarm(k) ? k.includes('DF') ? '#d62f1f' : '#b5179e' : '#f2b134'}"></i><span>${esc(k)}<small>　${esc(q[2].slice(q[4]))}　警戒值 ${q[1] || '—'}</small></span><b>${nf(q[0])}<small> 棟</small></b></button>`).join('') + (Z.length > 8 ? `<p class="im-sub">另有 ${Z.length - 8} 處，地圖上都有</p>` : '') : `<p class="im-sub">${w}沒有${S.sub === 'la' ? '大規模崩塌潛勢區' : S.sub === 'df' ? '土石流潛勢溪流' : '土石流潛勢溪流或大規模崩塌潛勢區'}。</p>`; }
    const by = {}; hit.forEach(x=>{ (by[x.k] = by[x.k] || []).push(x); }); const g = Object.keys(FK).filter(k=>by[k]).map(k=>`<button class="im-fac" data-f="${k}"><svg width="15" height="15" viewBox="0 0 24 24" fill="${FK[k][1] === '#a3124f' ? '#ea6aa0' : FK[k][1]}"><path d="${FK[k][2]}"/></svg><span>${FK[k][0]} ${by[k].length} 處${by[k].length < 3 ? `：${by[k].map(x=>esc(x.n)).join('、')}` : ''}</span><em>帶我去看</em></button>`).join('');
    h += g ? `<div class="im-sec">${g}</div>` : F && i < 0 ? '' : '<div class="im-sec im-sub" style="margin:0">收容所、醫院與照護機構都不受影響</div>';
    h += '<div class="im-sec" id="im-list"></div>';
  }else{ const c = w, K = Object.keys(S.D.t).filter(k=>k.startsWith(c)); sums = F ? null : slopeSum(); const V = K.map(k=>[k, F ? cnt(k) : sums[k] || 0, F && S.h === 24 ? mix(S.D.t[k][5], k) || 0 : 0, F && S.h === 24 ? mix(S.D.t[k][6], k) || 0 : 0]).filter(v=>v[1]).sort((a, b)=>b[1] - a[1]), sum = j=>V.reduce((a, v)=>a + v[j], 0), mx = V.length ? V[0][1] : 1;
    h = `<div class="im-big">${F && !V.length ? '—' : `${nf(sum(1))}<small>${F ? '棟周圍淹 0.3 公尺以上' : '棟在達到警戒值的影響範圍內'}</small>`}</div><p class="im-sub">${F && !V.length ? `${Rain.lab()}，${c || '各地'}還不到會淹水的程度` : `${c || '全臺'} ${V.length} 個鄉鎮市區`}</p>` + (F && V.length && S.h === 24 ? `<div class="im-sec" style="margin-top:0">${row(HOT, '沒有不淹水的樓層（估計）', sum(2), 'trap')}${row('#8b97a3', '淹 1 公尺以上、樓層不明', sum(3), 'unk')}</div>` : '')
      + (V.length ? '<div class="im-sec">' + V.slice(0, S.more ? 400 : 12).map(v=>`<button class="im-t" data-t="${v[0]}"><span>${c ? v[0].slice(3) : v[0]}</span><u style="width:${v[1] / mx * 100}%;background:${F ? '#3d8bd6' : HOT}"></u><b>${nf(v[1])}</b></button>`).join('') + (V.length > 12 ? `<button class="im-more">${S.more ? '收起' : `看全部 ${V.length} 個`}</button>` : '') + '</div>' : '');
    if(c) h += '<div class="im-sec" id="im-list"></div>'; }
  h += `<p class="im-note">${F ? `${S.R > FR.OFF[S.h] ? `${FR.OFF[S.h]} 毫米以內是水利署的模擬，以上依地形推估。` : '水面是水利署模擬的最大淹水深度，兩個模擬雨量之間用內插。'}建物高度是衛星推估，低矮建物容易低估，樓層要到現場確認。` : '雨量達到水保署警戒值就變紅。影響範圍內的建物不分樓層都會受影響。'}</p>`;
  h = SEG() + h; if(h !== _ph || !el.firstChild){ _ph = h; el.innerHTML = h; el.querySelectorAll('[data-hz]').forEach(b=>b.onclick = ()=>haz(b.dataset.hz)); el.querySelectorAll('[data-t]').forEach(b=>b.onclick = ()=>go(b.dataset.t)); el.querySelectorAll('.im-more').forEach(b=>b.onclick = ()=>{ S.more = !S.more; panel(); });
    el.querySelectorAll('[data-k]').forEach(b=>b.onclick = ()=>{ S.pick = b.dataset.k; if(w && w.length > 3) table(true); }); el.querySelectorAll('[data-z]').forEach(b=>b.onclick = ()=>{ const m = zones && zones.p.find(p=>p.z.k === b.dataset.z); if(m) map.fitBounds(m.getBounds().pad(.4), {maxZoom:16}); });
    el.querySelectorAll('[data-f]').forEach(b=>b.onclick = ()=>{ const L0 = hit.filter(x=>x.k === b.dataset.f), x = L0[S._f = ((S._f || 0) + 1) % L0.length]; stop(); map.setView([x.c[1], x.c[0]], 17); }); }
  if($('im-list')) table().catch(e=>{ const q = $('im-list'); if(q) q.textContent = ''; console.warn('影響建物清單', e.message); });
}
//  村里彙整與每一棟的清單
function rows(D, w){ const R = S.R, q = new Uint8Array(5), th = D.th[S.h], F = S.haz === 'flood', ok = D.vill.map(v=>v[0].startsWith(w)), za = D.zones.map(alarm), O = []; for(let i = 0; i < D.n; i++){ if(!ok[D.v[i]]) continue; for(let k = 0; k < 5; k++) q[k] = th[k][i]; const d = F ? FR.depth(q, S.h, R) : 0; if(F ? d < .3 : !(D.a[i] || D.b[i])) continue; if(!F && S.sub && !(S.sub === 'df' ? D.a[i] : D.b[i])) continue; O.push({i, d, t:F ? trapped(d, D.h[i]) : !!(D.a[i] && za[D.a[i] - 1] || D.b[i] && za[D.b[i] - 1])}); } return O; }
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
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + [H.map(q).join(','), ...L0].join('\r\n')], {type:'text/csv'})); a.download = `影響建物_${w}_${F ? `${S.h}小時${R50()}毫米` : `坡地_${Rain.lab()}`}.csv`; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href), 5000);
}

// ── 樣式 ─────────────────────────────────
function ui(){
  if($('im-css')) return; const st = document.createElement('style'); st.id = 'im-css'; st.textContent = `.imp-street{filter:saturate(.35) brightness(1.02)}.im-seg{display:flex;gap:4px;margin-bottom:9px}#body-impact .im-seg button{flex:1;text-align:center;border:1px solid #24506f;border-radius:7px;padding:6px 4px;font-size:12.500px;color:#a9c6dc}#body-impact .im-seg button[aria-pressed=true]{background:#1f77b8;border-color:#6bc8ff;color:#fff}
.im-big{font-size:28px;font-weight:700;line-height:1.25;font-variant-numeric:tabular-nums;color:#fff}.im-big small{font-size:13px;font-weight:400;color:#a9c6dc;margin-left:5px}.im-sub{color:#a9c6dc;font-size:12px;margin:0 0 8px;line-height:1.5}.im-note{color:#7f9db6;font-size:11.500px;line-height:1.55;margin:9px 0 0;border-top:1px solid #1d425f;padding-top:7px}
.im-br{display:grid;grid-template-columns:11px 5.8em 1fr 3.6em;gap:7px;align-items:center;font-size:12.500px;margin:3px 0;font-variant-numeric:tabular-nums}.im-br i,.im-row i,.im-b i,.im-z i{width:11px;height:11px;border-radius:3px;flex:none;display:block}.im-fac svg{flex:none}.im-lo i{border:1px solid #8b97a3;box-sizing:border-box}.im-lo span{grid-column:2/4}.im-br u,.im-t u{display:block;height:8px;border-radius:2px;text-decoration:none}.im-br b{text-align:right;font-weight:500}
.im-sec{border-top:1px solid #1d425f;margin-top:9px;padding-top:8px}#body-impact button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;text-align:left}#body-impact button:focus-visible{outline:2px solid #6bc8e8}
#body-impact .im-row,#body-impact .im-b,#body-impact .im-z,#body-impact .im-fac{display:flex;gap:8px;align-items:center;width:100%;padding:4px 0;font-size:12.500px}.im-row b,.im-z b{margin-left:auto;font-size:15px;font-variant-numeric:tabular-nums;white-space:nowrap}.im-row small,.im-z small,.im-b small{font-weight:400;font-size:11.500px;color:#a9c6dc}.im-row:disabled{opacity:.5;cursor:default!important}.im-fac em,.im-b em{margin-left:auto;font-style:normal;color:#7f9db6;font-size:11.500px;white-space:nowrap}.im-fac span,.im-b span,.im-z span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#body-impact .im-t{display:grid;grid-template-columns:7.2em 1fr 3.6em;gap:7px;align-items:center;width:100%;padding:3px 0;font-size:12.500px}.im-t b{text-align:right;font-weight:500;font-variant-numeric:tabular-nums}#body-impact .im-row:not(:disabled):hover,#body-impact .im-t:hover,#body-impact .im-b:hover,#body-impact .im-z:hover,#body-impact .im-fac:hover,.im-tb tr[data-v]:hover{background:rgba(107,200,232,.1)}
.im-h{display:flex;align-items:center;justify-content:space-between;font-size:13px;margin-bottom:4px}#body-impact .im-csv{border:1px solid #2b7fd9;color:#8cc4ff;border-radius:6px;padding:3px 9px;font-size:12px}#body-impact .im-more{color:#8cc4ff;font-size:12px;padding:5px 0}.im-tb{width:100%;border-collapse:collapse;font-size:12.500px;font-variant-numeric:tabular-nums}.im-tb th{font-weight:400;color:#7f9db6;font-size:11px;text-align:right;padding:2px 0 3px;line-height:1.3}.im-tb td{text-align:right;padding:4px 0;border-top:1px solid #12324a}.im-tb th:first-child,.im-tb td:first-child{text-align:left}.im-tb tr[data-v]{cursor:pointer}.im-tb tr.on{background:rgba(107,200,232,.16)}#im-one{margin-top:8px}
.imp-mk span{position:relative;display:grid;place-items:center;width:26px;height:26px;border-radius:50%;border:2px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.45);box-sizing:border-box}.imp-mk svg{width:15px;height:15px;fill:#fff}.imp-mk span::after,.imp-ring span{content:"";position:absolute;inset:-6px;border-radius:50%;border:2px solid var(--c,#ffe11a);animation:imp 1.8s ease-out infinite}.imp-ring span{inset:0;border-width:4px;box-shadow:0 0 0 2px #0b2540}@keyframes imp{from{transform:scale(.75);opacity:1}to{transform:scale(1.35);opacity:0}}@media (prefers-reduced-motion:reduce){.imp-mk span::after,.imp-ring span{animation:none}}`; document.head.appendChild(st);
}

// ── 情境：跟著雨量情境列 ──────────────────────────
//  依預報、案例時沒有單一雨量：用選取的鄉鎮市區（沒選就看地圖中央那一個）換算成淹水面積相當的 24 小時雨量
const near = ()=>{ const w = where(); if(w.length > 3) return w; const c = map.getCenter(), t = _townAtLatLng(c.lat, c.lng); return t ? t.county + t.township : ''; }, now = ()=>{ if(Rain.custom()) return Rain.sim(); const w = near(); return [24, w ? Rain.eq24(w) : 0]; };
let _rt = 0, _pt = 0, _tm = 0;
function refresh(fast){ const t = performance.now(); tell('level'); if(!fast || t - _rt > 160){ _rt = t; reink(); circles(); zonePaint(); } clearTimeout(_tm); if(!fast) return panel(); _tm = setTimeout(()=>{ reink(); circles(); zonePaint(); panel(); }, 90); if(t - _pt > 420){ _pt = t; panel(); } }
//  延時換了，每一棟的門檻要重算
function sync(fast){ if(!S.on || !S.D) return; const [h, R] = now(); S.R = R; if(h !== S.h){ S.h = h; cache.clear(); if(grid && map.hasLayer(grid)) grid.redraw(); tell('dur'); } refresh(fast); }
//  fl 淹水、df 土石流、la 大規模崩塌；flood、slope 是舊的寫法
async function haz(m){
  const s = m === 'fl' || m === 'flood' ? ['flood', ''] : ['slope', m === 'slope' ? '' : m]; if(s[0] === S.haz && s[1] === S.sub && _hz) return; _hz = true; [S.haz, S.sub] = s; S.vil = S.pick = null; if(s[0] === 'slope') try{ await zoneLayer(); }catch(e){ console.warn('影響範圍', e.message); }
  if(zones){ if(S.haz === 'slope' && S.on){ zones.p.forEach(q=>{ q.z.on = null; }); zones.addTo(map); zonePaint(); }else map.removeLayer(zones); } tell('haz'); if(marks) marks._k = ''; refresh(); if(selected && S.on) go(where(), true);
}
let _hz = false;
const play = ()=>Rain.play(), stop = ()=>Rain.stop();

// ── 開關 ─────────────────────────────────
//  帶到這個鄉鎮市區受影響最集中的地方
function go(w, keep){ const t = S.D && S.D.t[w], T = TOWNSHIPS.find(x=>x.county + x.township === w); if(!t || !T) return; if(!keep || selected !== T){ window._townClickAt = Date.now(); selected = T; try{ renderLayer(); updateInfo(T); const h = $('iCont-hint'); if(h) h.style.display = 'none'; ['all-summary', 'all-daily', 'all-hyeto'].forEach(n=>{ const e = $('sec-' + n); if(e) e.style.display = 'none'; }); }catch(e){} } const p = S.haz === 'slope' ? t[4] : t[2] || t[4]; if(p) map.setView([p[1], p[0]], S.haz === 'slope' ? 15 : 16); }
async function toggle(v, o){
  S.on = v == null ? !S.on : v; const b = $('bImpact'); if(b) b.classList.toggle('on', S.on); document.body.classList.toggle('imp-on', S.on); const sec = $('sec-impact'); if(sec) sec.style.display = S.on ? '' : 'none';
  if(!S.on){ stop(); document.body.classList.remove('imp-near'); [grid, street, dots, zones, marks].forEach(l=>l && map.removeLayer(l)); Rain.bar(); tell('off'); return; }
  ui(); try{ await Promise.all([base(), Effect.load(), Ahead.load()]); }catch(e){ console.warn('影響建物', e.message); return; } if(!S.on) return; build();
  if(o && o.haz) [S.haz, S.sub] = o.haz === 'slope' ? ['slope', ''] : o.haz === 'flood' || o.haz === 'fl' ? ['flood', ''] : ['slope', o.haz]; if(o && (o.h || o.R)) await Rain.set(o.h || Rain.S.h, o.R); else if(!Rain.src() || Rain.src() === 'f' && !_haz.flood){ const w = where(); if(w.length > 3 ? Rain.eq24(w, true) < 100 : !TOWNSHIPS.some(t=>Rain.area(t.county + t.township, 0, true) > .3)) Rain.S.sm = 'c'; }      /* 先看預測；預報還不到會淹水的雨量，就改看自訂雨量 */
  [S.h, S.R] = now(); street.addTo(map); grid.addTo(map); marks.addTo(map); if(S.haz === 'slope'){ _hz = false; await haz(S.sub || 'slope'); } _hz = true; Rain.bar(); circles(); tell('on'); if($('body-impact')) $('body-impact').style.display = 'block'; secOpen.impact = true; panel();
}
let _sel = null; function sel(){ if(!S.on || !S.D) return; const w = where(); if(w !== _sel){ _sel = w; S.vil = S.pick = null; S.more = S.allv = false; } sync(); }
Rain.on(()=>sync());
const inRing = (p, r)=>{ let q = false; for(let i = 0, j = r.length - 1; i < r.length; j = i++) if((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) q = !q; return q; };
window.Impact = {S, inRing, toggle, haz, panel:sel, sync, go, play, stop, refresh, hour, depthOf, wdepth, trapped, cls, alarm, tile, ctys, lng2x, lat2y, x2lng, y2lat, CLS, PAL, HOT, SOAK, ZONE, ZT, EXT, N14, on:f=>hooks.push(f), base, list, rows, floors, spot};
})();
