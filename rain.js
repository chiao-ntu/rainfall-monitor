/* 雨量情境：整張地圖共用同一個情境——淹水、坡地災害、收容所、道路、影響建物、整備量能、點開的卡片都跟著它變
   四種來源：自訂雨量（1、3、6、12、24 小時）、依預報、各地的經典案例（cases.js）、兵推（exercise.js 另外加上自己畫的淹水範圍）
   · 淹水深度來自 rain-core.js：官方情境之間內插、以上依地形推估；1、3 小時由水利署警戒值的比例換成 6 小時
   · 依預報與案例時，每個鄉鎮市區用自己的雨量（各延時分開算，取淹得最深的）
   · 情境列可以收成一行、可以拖到別的位置（記在這台裝置上；連按兩下把手回到原位）。控制項放在要控制的東西旁邊、操作立即看到結果：Shneiderman 1983, Computer 16(8), 57；
     平常只留摘要、需要時才展開：Shneiderman 1996, IEEE Symposium on Visual Languages 336
   _haz.flood：''＝沒有開、'fc'／'fch'＝依預報（一般／強降雨）、'24h800'＝自訂、'k37'＝第 37 場案例 */
(function(){
'use strict';
const {HS, DUR, MM, NO, TS, N1, ZT, OFF, WRA, EQ, lvl, snap, codes, cls, tile} = FR, $ = i=>document.getElementById(i), is3 = ()=>!!(window.View3D && View3D.V.on), PHONE = ()=>innerWidth <= 1000;
const S = {h:24, mm:500, hi:true, sm:'f', ev:-1, win:null, base:{h:24, mm:500}}, U = {min:false, x:null, y:null}, hooks = []; try{ const v = JSON.parse(localStorage.getItem('formosa-rain') || 'null'); if(v && MM[v.h]){ S.h = v.h; S.mm = snap(v.h, v.mm); } Object.assign(U, JSON.parse(localStorage.getItem('formosa-rs') || '{}')); }catch(e){}
//  沒有開淹水、只看坡地災害影響範圍或影響建物時，同一個情境列照樣控制（S.sm：c 自訂、f 依預報、k 案例）
let run = 0;      // 播放中
const imp = ()=>!!(window.Impact && Impact.S.on), slope = ()=>!!(_haz.on.df || _haz.on.la) || imp(), src = ()=>_haz.flood ? _haz.flood[0] === 'f' ? 'f' : _haz.flood[0] === 'k' ? 'k' : 'c' : slope() ? S.sm : '';
const custom = ()=>src() === 'c', fc = ()=>src() === 'f', cas = ()=>src() === 'k', per = ()=>fc() || cas();
const key = (h = S.h, mm = S.mm)=>`${h}h${mm}`, parse = v=>{ const m = /^(\d+)h(\d+)$/.exec(v || ''); return m && MM[m[1]] ? {h:+m[1], mm:+m[2]} : null; };
//  現在用的情境；沒有開的時候以 24 小時 500 毫米計（路線、附近收容所要有一個基準）
const cur = ()=>{ if(!custom()) return S.base; const q = !run && parse(_haz.flood); return q || {h:S.h, mm:S.mm}; };
//  淹水用的那一段雨：兵推可以自訂雨的時間分布，集中的一小時可能比整場的總量淹得更廣（S.win，由 exercise.js 比較過再放進來）；坡地災害看的仍是總量
const flood = ()=>S.win && custom() && !run ? S.win : cur();
//  這個雨量的圖是怎麼來的
const kind = (h, mm)=>mm > OFF[h] ? '依地形推估' : EQ[h] ? '由 6 小時模擬換算' : WRA[h].includes(mm) ? '水利署模擬' : mm < WRA[h][0] ? '由水利署模擬往下推' : '水利署模擬內插';
const name = (h, mm)=>`${h} 小時 ${Math.round(mm).toLocaleString()} 毫米`;
//  情境的名字，接在「…會淹 0.5–1 公尺」前面也讀得通
const lab = ()=>cas() ? window.Cases && Cases.name(S.ev) || '案例' : fc() ? `${Ahead.label()}${_haz.flood === 'fc' ? '預報雨量' : '強降雨時'}` : name(cur().h, cur().mm) + (S.win && custom() && S.win.h !== cur().h ? `，最大 ${name(S.win.h, S.win.mm)}` : '');

// ── 每個鄉鎮市區現在是多少雨 ───────────────────────
//  → [{h, l 級數, mm}…]；依預報、案例時各種延時都看。1、3 小時已經換成 6 小時
function town(k, hi = _haz.flood !== 'fc', ahead){ if(!ahead && cas()) return window.Cases ? Cases.town(S.ev, k) : []; if(!ahead && !fc()){ const c = flood(), [h, mm] = FR.sim(c.h, c.mm); return [{h, l:lvl(h, mm), mm}]; } const q = Ahead.mm(k); return q ? HS.map(h=>{ const mm = q[h][hi ? 1 : 0]; return {h, l:lvl(h, mm), mm}; }).filter(x=>x.l) : []; }
//  設施、收容所的門檻字串 → 目前情境下的級別 0–5
const site = (w, k)=>w ? town(k).reduce((m, t)=>Math.max(m, cls(codes(w, t.h), t.l)), 0) : 0;
//  淹水面積（平方公里）：d＝0：0.3 公尺以上、1：0.5、2：1 公尺以上
let TR = null, trP = null; const areas = ()=>trP || (trP = _loadJsonOnce('flood/town_r.json', '各鄉鎮市區淹水面積').then(d=>TR = d).catch(e=>{ trP = null; console.warn('淹水面積', e.message); return null; }));
const area = (k, d = 0, ahead)=>{ const t = TR && TR.t[k]; return t ? town(k, ahead || undefined, ahead).reduce((m, x)=>Math.max(m, x.l ? t[x.h][d][x.l - 1] || 0 : 0), 0) : 0; };
//  換成淹水面積相當的 24 小時雨量：整備量能只算了 24 小時的幾種雨量
function eq24(k, ahead){ const t = TR && TR.t[k], T = town(k, ahead || undefined, ahead); if(!T.length) return 0; const a24 = T.find(x=>x.h === 24), o = T.filter(x=>x.h !== 24); let mm = a24 ? a24.mm : 0; if(t) for(const x of o){ const a = t[x.h][0][x.l - 1] || 0; if(!a) continue; const i = t[24][0].findIndex(v=>v >= a - .005); mm = Math.max(mm, i < 0 ? 2000 : MM[24][i]); } else if(!a24) mm = o.reduce((m, x)=>Math.max(m, x.mm), 0); return mm; }

// ── 圖層 ──────────────────────────────────
const COL = ()=>FLOOD_PAL.map(x=>[1, 3, 5].map(i=>parseInt(x[1].slice(i, i + 2), 16)));
//  這張圖磚裡每個像素屬於哪個鄉鎮市區（依預報時才需要）。顏色當編號用，邊緣混色的像素沿用左邊那一格
let TB = null; const towns = ()=>TB || (TB = TOWN_GEO.features.map((f, i)=>{ const G = f.geometry, P = G.type === 'Polygon' ? [G.coordinates] : G.coordinates; let a = 999, b = 99, c = -999, d = -99; for(const p of P) for(const q of p[0]){ if(q[0] < a) a = q[0]; if(q[0] > c) c = q[0]; if(q[1] < b) b = q[1]; if(q[1] > d) d = q[1]; } return {i:i + 1, k:f.properties.COUNTYNAME + f.properties.TOWNNAME, P, b:[a, b, c, d]}; }));
const lng = (x, n)=>x / n * 360 - 180, lat = (y, n)=>Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
function idmap(c, n){
  const Z = 2 ** c.z, W = lng(c.x, Z), E = lng(c.x + 1, Z), N = lat(c.y, Z), B = lat(c.y + 1, Z), L = towns().filter(t=>t.b[0] < E && t.b[2] > W && t.b[1] < N && t.b[3] > B); if(!L.length) return null; if(L.length === 1 && n <= 256 && L[0].b[0] < W && L[0].b[2] > E){ /* 仍要畫，海上不能算進去 */ }
  const cv = document.createElement('canvas'); cv.width = cv.height = n; const g = cv.getContext('2d', {willReadFrequently:true}), X = v=>((v + 180) / 360 * Z - c.x) * n, Y = v=>((1 - Math.asinh(Math.tan(v * Math.PI / 180)) / Math.PI) / 2 * Z - c.y) * n; g.lineWidth = 1.6;
  for(const t of L){ g.fillStyle = g.strokeStyle = `rgb(${(t.i & 7) * 32 + 16},${(t.i >> 3 & 7) * 32 + 16},${(t.i >> 6 & 7) * 32 + 16})`; g.beginPath(); for(const p of t.P) for(const r of p) r.forEach((q, i)=>i ? g.lineTo(X(q[0]), Y(q[1])) : g.moveTo(X(q[0]), Y(q[1]))); g.fill('evenodd'); g.stroke(); }
  const D = g.getImageData(0, 0, n, n).data, A = new Uint16Array(n * n); let last = 0; for(let i = 0; i < A.length; i++){ const p = i * 4; if(D[p + 3] < 8){ A[i] = last = 0; continue; } const r = D[p] - 16, q = D[p + 1] - 16, b = D[p + 2] - 16; if(D[p + 3] > 250 && !(r & 31) && !(q & 31) && !(b & 31)) last = (r >> 5) + (q >> 5 << 3) + (b >> 5 << 6); A[i] = last; } return A;
}
//  依預報、歷史案例時每個鄉鎮市區雨量不同：直接算好這一塊圖磚每一格現在的水深（一級 0.02 公尺），3D 的水面用（water3d.js）。dv 變了才要重算
const dv = ()=>`${S.sm}|${S.ev}|${_haz.flood}|${Ahead.key()}|${window.Cases && Cases.C ? 1 : 0}`;
async function depths(z, x, y){
  const id = idmap({x, y, z}, TS); if(!id) return null; const use = new Set(id), lv = new Map(); for(const t of towns()) if(use.has(t.i)){ const q = town(t.k); if(q.length) lv.set(t.i, q); } if(!lv.size) return null;
  const hs = HS.filter(h=>[...lv.values()].some(q=>q.some(r=>r.h === h))), A = Object.fromEntries(await Promise.all(hs.map(async h=>[h, await tile(h, z, x, y)]))), D = new Uint8Array(N1); let any = false;
  for(let p = 0; p < N1; p++){ const q = lv.get(id[p]); if(!q) continue; let d = 0; for(const r of q){ const a = A[r.h]; if(a && a[p] !== NO) d = Math.max(d, FR.depth(a, r.h, r.mm, p, N1)); } if(d > 0){ D[p] = Math.min(255, Math.round(d * 50)); any = true; } } return any ? D : null;
}
//  畫面上的水：追著設定的雨量漲上來、退下去。級數之間用比例內插，邊界是慢慢推出去的，不會一級一級跳
//  以前播放時看起來一頓一頓，有兩個原因：到水利署模擬的雨量（200、350、500、650 毫米）刻意停 0.7 秒，以及每 50 或 100 毫米才換一次圖
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches; let VS = null, vraf = 0, vt = 0, vp = 0;
const goal = ()=>{ const c = flood(); return EQ[c.h] ? [6, c.mm * EQ[c.h]] : [+c.h, c.mm]; }, part = (h, mm)=>{ const M = MM[h], l = lvl(h, mm), a = l ? M[l - 1] : M[0] - 50; return l >= M.length ? 0 : Math.max(0, Math.min(1, (mm - a) / (M[l] - a))); };
const vis = ()=>{ const c = flood(), q = FR.sim(c.h, c.mm); return VS && !per() && VS.h === q[0] && (run || vraf) ? [VS.h, VS.mm] : q; };
function glide(from){
  if(per() || !_haz.flood) return void (VS = null); const [h, to] = goal(); if(CALM) return void (VS = null); if(from != null) VS = {h, mm:from}; else if(!VS || VS.h !== h) VS = {h, mm:to}; if(vraf) return; vt = performance.now();
  const f = n=>{ vraf = 0; if(per() || !_haz.flood || !lay || !map.hasLayer(lay)){ VS = null; return; } const [h1, t1] = goal(), dt = Math.min(120, n - vt); vt = n; if(!VS || VS.h !== h1) VS = {h:h1, mm:t1};      // 圖層重建時 VS 會先清掉
    const d = t1 - VS.mm, end = !run && Math.abs(d) < 4; VS.mm = end ? t1 : run ? t1 : VS.mm + d * (1 - Math.exp(-dt / 210)); if(n - vp > (is3() ? 34 : 66) || end){ vp = n; lay.repaint(); } if(run || !end) vraf = requestAnimationFrame(f); else lay.repaint(); }; vraf = requestAnimationFrame(f);
}
const mini = L.Browser.retina ? 2 : 1;
async function draw(cv, c, gen){
  const f = per(), v0 = f ? null : vis(), T = f ? null : {h:v0[0], mm:v0[1]}, pt = f ? 0 : Math.round(part(T.h, T.mm) * 12) / 12 % 1, hs = f ? HS : [T.h], over = Math.max(0, c.z - ZT), F = 2 ** over, z = c.z - over, x = c.x >> over, y = c.y >> over, n = cv.width;
  if(f && !cv._id) cv._id = idmap(c, n) || 'none'; if(f && cv._id === 'none') return; const k0 = f ? '' : `${T.h}/${lvl(T.h, T.mm)}/${pt}`; if(k0 && cv._k === k0) return; let lv = null;      // 這一格和上次畫的完全一樣就不重畫      // 依預報：每個鄉鎮市區自己的級數
  if(f){ const need = new Set(cv._id); lv = new Map(); for(const t of towns()) if(need.has(t.i)) lv.set(t.i, Object.fromEntries(town(t.k).map(q=>[q.h, q.l]))); }
  const use = hs.filter(h=>!f || [...lv.values()].some(v=>v[h])), A = await Promise.all(use.map(h=>tile(h, z, x, y))); if(cv._gen !== gen) return;
  //  放大超過圖資最細一層時：每一級的邊界用相鄰格內插，邊緣平滑；跨到隔壁圖磚的那一排也讀進來
  let NB = null; if(over){ const px = (c.x - x * F) / F * TS, py = (c.y - y * F) / F * TS, w = TS / F, dx = px + w >= TS ? 1 : px <= 0 ? -1 : 0, dy = py + w >= TS ? 1 : py <= 0 ? -1 : 0; NB = await Promise.all(use.map(async h=>{ const [a, b, d] = await Promise.all([dx ? tile(h, z, x + dx, y) : null, dy ? tile(h, z, x, y + dy) : null, dx && dy ? tile(h, z, x + dx, y + dy) : null]); return {dx, dy, a, b, d}; })); if(cv._gen !== gen) return; }
  const g = cv.getContext('2d'), I = g.createImageData(n, n), O = I.data, P = COL(), inn = (c, l)=>c <= l ? 1 : pt && c === l + 1 ? pt : 0; let any = false; cv._k = k0;
  use.forEach((h, u)=>{
    const a = A[u]; if(!a && !(NB && (NB[u].a || NB[u].b || NB[u].d))) return; const l0 = f ? 0 : lvl(h, T.mm), get = over ? (d, i, j)=>{ const q = NB[u]; let s = a; if(i < 0 || i >= TS){ if(j < 0 || j >= TS){ s = q.d; j = (j + TS) % TS; } else s = q.a; i = (i + TS) % TS; } else if(j < 0 || j >= TS){ s = q.b; j = (j + TS) % TS; } return s ? s[j * TS + i + d * N1] : NO; } : null, ox = (c.x - x * F) * TS / F, oy = (c.y - y * F) * TS / F, st = TS / F / n;
    for(let j = 0, o = 0; j < n; j++){ for(let i = 0; i < n; i++, o++){
      const l = f ? (lv.get(cv._id[o]) || {})[h] : l0; if(!l && !pt) continue; let k = 0, al = 235, k2 = 0;
      if(!over){ const p = n === TS ? j * TS + i : (j >> 1) * TS + (i >> 1); while(k < 5 && a[p + k * N1] <= l) k++; if(k && z < ZT && a[p + 5 * N1] > l) al = 150; if(pt){ k2 = k; while(k2 < 5 && a[p + k2 * N1] <= l + 1) k2++; if(k2 > k){ if(!k) al = 235 * pt * (z < ZT && a[p + 5 * N1] > l + 1 ? .64 : 1); } else k2 = 0; } }
      else{ const X = ox + (i + .5) * st - .5, Y = oy + (j + .5) * st - .5, xi = Math.floor(X), yi = Math.floor(Y), fx = X - xi, fy = Y - yi; while(k < 5){ const v = inn(get(k, xi, yi), l) * (1 - fx) * (1 - fy) + inn(get(k, xi + 1, yi), l) * fx * (1 - fy) + inn(get(k, xi, yi + 1), l) * (1 - fx) * fy + inn(get(k, xi + 1, yi + 1), l) * fx * fy; if(v < .5) break; k++; } }
      if(!k && !k2) continue; const p = o * 4; if(k2){ const A0 = P[(k || k2) - 1], B0 = P[k2 - 1], q = k ? pt : 1; for(let u = 0; u < 3; u++) O[p + u] = A0[u] + (B0[u] - A0[u]) * q; O[p + 3] = al; any = true; continue; } if(O[p + 3] && O[p + 2] <= P[k - 1][2]) continue; O[p] = P[k - 1][0]; O[p + 1] = P[k - 1][1]; O[p + 2] = P[k - 1][2]; O[p + 3] = al; any = true; } } });      // 色階愈深藍色值愈小：三種延時取最深的
  g.clearRect(0, 0, n, n); if(any) g.putImageData(I, 0, 0); cv._wet = any;
}
const Layer = L.GridLayer.extend({
  createTile(c, done){ const cv = document.createElement('canvas'); cv.width = cv.height = c.z > ZT ? TS * mini : TS; cv._c = {x:c.x, y:c.y, z:c.z}; cv._gen = 1; draw(cv, cv._c, 1).then(()=>done(null, cv), e=>{ console.warn('淹水潛勢', e.message); if(!Layer.bad){ Layer.bad = 1; _setOverlayMsg('淹水潛勢圖資載入失敗，請再點一次'); setTimeout(()=>{ Layer.bad = 0; _setOverlayMsg(''); }, 6000); } done(e, cv); }); return cv; },
  //  雨量改變：同一批圖磚重畫，不重新下載
  repaint(){ this._ver = (this._ver || 0) + 1; if(is3() && View3D.rain){ this._old = 1; View3D.rain(); return; }      // 3D 開著時底下的 2D 看不到，不重畫；回到 2D 再補
    this._old = 0; for(const t of Object.values(this._tiles)){ const cv = t.el; cv._gen++; if(per() !== !!cv._id) cv._id = null; draw(cv, cv._c, cv._gen).catch(()=>{}); } }
});
let lay = null; const layer = ()=>{ VS = null; setTimeout(()=>{ if(!per() && custom()) glide(Math.max(0, MM[goal()[0]][0] - 50)); }, 30); return lay = new Layer({pane:'hazPane', zIndex:200, minNativeZoom:7, maxNativeZoom:20, maxZoom:22, updateWhenZooming:false, className:'fl-tile', attribution:'經濟部水利署、內政部數值地形'}); };      // 打開時水從地面漲上來
//  滑鼠位置的深度級別 → {k, h, mm} 或 null（資料還在路上時回 null，下一次移動就有）
function at(la, lo){ const t = per() ? _townAtLatLng(la, lo) : null, T = per() ? t ? town(t.county + t.township) : [] : town(''), X = Math.floor(FR.lng2x(lo) * TS * 2 ** ZT), Y = Math.floor(FR.lat2y(la) * TS * 2 ** ZT); let b = null; for(const q of T){ const p = tile(q.h, ZT, X >> 8, Y >> 8), A = p.v; if(!A) continue; const o = (Y & 255) * TS + (X & 255); let k = 0; while(k < 5 && A[o + k * N1] <= q.l) k++; if(k && (!b || k > b.k)) b = {k, h:q.h, mm:q.mm}; } return b; }

// ── 改變情境 ────────────────────────────────
let tm = 0, raf = 0, sf = 0; const soft = []; const tell = ()=>{ clearTimeout(tm); tm = setTimeout(()=>{ hooks.forEach(f=>{ try{ f(); }catch(e){ console.warn('雨量情境', e.message); } }); }, 180); };
const save = ()=>{ try{ localStorage.setItem('formosa-rain', JSON.stringify({h:S.h, mm:snap(S.h, S.mm)})); }catch(e){} }, keep = ()=>{ try{ localStorage.setItem('formosa-rs', JSON.stringify(U)); }catch(e){} };
//  拉動時只重畫淹水圖；停下來才更新其他圖層
Ahead.on(()=>{ if(fc()){ if(lay && map.hasLayer(lay)) lay.repaint(); tell(); } bar(); });
function live(){ if(raf) return; raf = requestAnimationFrame(n=>{ raf = 0; if(lay && map.hasLayer(lay)){ if(per() || CALM || !_haz.flood) lay.repaint(); else glide(); } if(run && n - sf > 450){ sf = n; soft.forEach(f=>{ try{ f(); }catch(e){ console.warn('雨量情境', e.message); } }); } if(imp()) Impact.sync(true); bar(); if(typeof renderLegend === 'function' && _haz.flood) _renderOverlayLegend(); }); tell(); }
//  圖層登記的名稱跟著換，不重建圖層
function rekey(k){ _haz.flood = k; const L0 = _haz.layers, o = Object.keys(L0).find(q=>q[0] === 'f'); if(o && o !== 'f' + k){ L0['f' + k] = L0[o]; delete L0[o]; } }
function set(h, mm, quiet){ stop(); h = MM[h] ? +h : S.h; mm = snap(h, mm == null ? S.mm : mm); const was = custom(); S.h = h; S.mm = mm; save(); if(was && !_haz.flood) live(); else if(was && lay){ rekey(key()); live(); }else if(!quiet){ if(!_haz.flood && slope()){ S.sm = 'c'; live(); }else return Scene.user('flood', key()); } }
const step = d=>{ const M = MM[S.h], i = M.indexOf(snap(S.h, S.mm)); set(S.h, M[Math.max(0, Math.min(M.length - 1, i + d))]); };
//  換延時：保留「相對嚴重程度」差不多的位置，不是同一個毫米數（6 小時 500 毫米比 24 小時 500 毫米嚴重得多）
function dur(h){ const r = S.mm / OFF[S.h]; set(h, Math.min(MM[h][MM[h].length - 1], r * OFF[h])); }
//  播放：累積雨量逐步增加，看哪裡先淹。中途不停；土石流、大規模崩塌的範圍每半秒跟著更新（on 的第二個參數）
let last = 0;
function play(){ if(run) return stop(); if(!custom()) return; const M = MM[S.h], a = M[0], b = M[M.length - 1]; if(S.mm >= b) S.mm = a; last = 0; const f = n=>{ if(!run) return; const dt = last ? Math.min(60, n - last) : 16; last = n; S.mm = Math.min(b, S.mm + dt * (b - a) / 20000); if(_haz.flood) rekey(key()); live(); if(S.mm >= b){ stop(); return; } run = requestAnimationFrame(f); }; run = requestAnimationFrame(f); bar(); }
function stop(){ if(!run) return; cancelAnimationFrame(run); run = 0; S.mm = snap(S.h, S.mm); if(_haz.flood && custom()) rekey(key()); live(); }
//  兩點之間的路要用哪一種雨量：依預報、案例時取兩端鄉鎮市區較大的
function way(a, b){ const O = {}; for(const c of [a, b]){ const t = per() && _townAtLatLng(c[1], c[0]); for(const q of per() ? t ? town(t.county + t.township) : [] : town('')) O[q.h] = Math.max(O[q.h] || 0, q.l); } return O; }
async function mode(m){
  stop(); if(m === 'x'){ await _lib('exercise.js'); return Exer.open(); } m = m === 'fc' ? 'f' : m; if(m === 'k'){ await Cases.load(); if(S.ev < 0) S.ev = Cases.best(where()); } const v = m === 'f' ? S.hi ? 'fch' : 'fc' : m === 'k' ? 'k' + S.ev : key(S.h, snap(S.h, S.mm));
  if(!_haz.flood && slope()){ S.sm = m; live(); return; } return Scene.user('flood', v);
}
//  兵推：雨集中在某一段時，淹水改用那一段；null＝回到總量
function peak(v){ const a = JSON.stringify(S.win); S.win = v; if(a !== JSON.stringify(v) && custom()) live(); }
//  選一場案例
const event = i=>{ S.ev = +i; return mode('k'); };

// ── 情境列 ─────────────────────────────────
const where = ()=>selected ? selected.county + selected.township : typeof _pickedCounty === 'string' ? _pickedCounty : '';
//  各種延時的全臺紀錄（單站，中央氣象署「臺灣氣象觀測要素排序集」115 年 4 月）。選了鄉鎮市區時改標那裡自己的紀錄（cases.js）
const PAST = {24:[[1748.5, '賀伯颱風', '1996 年 阿里山'], [1623.5, '莫拉克颱風', '2009 年 阿里山']], 12:[[1157.5, '賀伯颱風', '1996 年 阿里山'], [958.5, '康芮颱風', '2024 年 天祥']], 6:[[645, '梅姬颱風', '2010 年 蘇澳'], [618.5, '凡那比颱風', '2010 年 瑪家']], 3:[[444, '梅姬颱風', '2010 年 蘇澳'], [417, '尼莎颱風', '2017 年 佳冬']], 1:[[189.8, '西南氣流', '1974 年 澎湖'], [183, '尼莎颱風', '2017 年 佳冬']]};
const marks = h=>{ const w = where(), L = w.length > 3 && window.Cases ? Cases.marks(w, h) : null; return L && L.length ? L : PAST[h]; };
const spotOf = (h, v)=>{ const M = MM[h]; let i = 0; while(i < M.length - 2 && M[i + 1] <= v) i++; return Math.min(100, Math.max(0, (i + (v - M[i]) / (M[i + 1] - M[i])) / (M.length - 1) * 100)); };
let el = null; const close = ()=>{ stop(); if(window.Exer && Exer.S.on) Exer.close(); if(imp()) Impact.toggle(false); if(_haz.flood) Scene.user('flood', ''); for(const k of ['df', 'la']) if(_haz.on[k]) Scene.user('p:' + k, false); };
function track(h){
  const M = MM[h], n = M.length - 1, p = spotOf(h, OFF[h]), w = where(), A = h <= 6 && w.length > 3 && window.Warn ? Warn.of(w, h) : null, big = M[n] > 1000 ? 500 : M[n] > 500 ? 200 : 100;
  const T = EQ[h] ? M.filter(v=>v % (h === 1 ? 50 : 100) === 0 || v === M[0]) : M.filter(v=>WRA[h].includes(v) || v % big === 0 && v > OFF[h]);
  for(let i = 1; i < T.length; i++) if(spotOf(h, T[i]) - spotOf(h, T[i - 1]) < 6) T.splice(T[i] === OFF[h] ? i - 1 : i, 1), i--;      // 靠太近的刻度只留一個
  return `<div class="rs-t"><i style="width:${p}%"></i><u style="left:${p}%"></u>${A ? `<em style="left:${spotOf(h, A[0])}%" title="水利署一級淹水警戒值 ${A[0]} 毫米：易淹水村里開始積淹水"></em>` : ''}${T.map(v=>`<b${v % 1000 && v !== OFF[h] && v !== T[0] && v !== M[n] ? ' class="mi"' : v !== OFF[h] && v !== T[0] && v !== M[n] ? ' class="md"' : ''} style="left:${spotOf(h, v)}%">${v}</b>`).join('')}${marks(h).map(q=>`<s style="left:${spotOf(h, q[0])}%" title="${q[1]} ${q[0].toLocaleString()} 毫米（${q[2]}）"></s>`).join('')}</div>`;
}
const IC = {grip:'<svg viewBox="0 0 12 20" width="12" height="20" aria-hidden="true"><g fill="currentColor"><circle cx="3" cy="4" r="1.600"/><circle cx="9" cy="4" r="1.600"/><circle cx="3" cy="10" r="1.600"/><circle cx="9" cy="10" r="1.600"/><circle cx="3" cy="16" r="1.600"/><circle cx="9" cy="16" r="1.600"/></g></svg>', up:'<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M4 13l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></svg>', dn:'<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M4 7l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></svg>'};
const TABS = [['c', '自訂'], ['f', '預報'], ['k', '案例']];      // 兵推在左側有自己的按鈕
function make(){
  el = document.createElement('div'); el.id = 'rs'; el.setAttribute('role', 'group'); el.setAttribute('aria-label', '雨量情境'); ($('main') || document.body).appendChild(el); L.DomEvent.disableClickPropagation(el); L.DomEvent.disableScrollPropagation(el);
  el.addEventListener('click', e=>{ const b = e.target.closest('[data-r]'); if(!b) return; const [k, v, w] = b.dataset.r.split(':');
    ({m:()=>mode(v), h:()=>dur(+v), s:()=>step(+v), hi:()=>{ S.hi = v === '1'; mode('f'); }, x:close, min:()=>{ U.min = !U.min; keep(); bar(); }, play, hz:()=>window.Drill && Drill.open('hz', v), ev:()=>event(v), list:()=>Cases.toggle(el.querySelector('.rs-l')), set:()=>set(+v, +w)}[k] || (()=>0))(); });
  el.addEventListener('input', e=>{ if(e.target.type === 'range' && e.target.closest('.rs-r')) set(S.h, MM[S.h][+e.target.value]); }); el.addEventListener('change', e=>{ if(e.target.type === 'number') set(S.h, Math.max(MM[S.h][0], +e.target.value || S.mm)); }); grip();
}
//  拖曳：桌機移動位置；手機往下拉收起、往上拉展開
function grip(){
  let p = null; el.addEventListener('pointerdown', e=>{ if(!e.target.closest('.rs-i') && !(PHONE() && (e.target === el || e.target.classList.contains('rs-h') || e.target.classList.contains('rs-sp')))) return; const r = el.getBoundingClientRect(); p = {x:e.clientX, y:e.clientY, l:r.left, t:r.top, m:false}; el.setPointerCapture(e.pointerId); e.preventDefault(); });
  el.addEventListener('pointermove', e=>{ if(!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; if(!p.m && Math.hypot(dx, dy) < 5) return; p.m = true; if(PHONE()){ el.style.transform = `translateY(${Math.max(-20, dy)}px)`; return; } const q = el.parentElement.getBoundingClientRect(); U.x = p.l + dx - q.left; U.y = p.t + dy - q.top; place(); });
  const up = e=>{ if(!p) return; if(p.m && PHONE()){ el.style.transform = ''; const dy = e.clientY - p.y; if(Math.abs(dy) > 24){ U.min = dy > 0; keep(); bar(); } }else if(p.m) keep(); p = null; }; el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  el.addEventListener('dblclick', e=>{ if(e.target.closest('.rs-i')){ U.x = U.y = null; keep(); place(); } }); addEventListener('resize', ()=>el && !el.hidden && place());
}
//  不超出左右面板之間；展開後變寬也一樣
function place(){ const on = U.x != null && !PHONE(); el.classList.toggle('mv', on); if(!on){ el.style.left = el.style.top = ''; return; } const q = el.parentElement.getBoundingClientRect(), R = parseFloat(getComputedStyle(document.body).getPropertyValue('--R')) || 0; U.x = Math.max(4, Math.min(q.width - R - el.offsetWidth - 14, U.x)); U.y = Math.max(4, Math.min(q.height - 46, U.y)); el.style.left = U.x + 'px'; el.style.top = U.y + 'px'; }
function bar(){
  const on = !!_haz.flood || slope(); document.body.classList.toggle('rs-on', on); if(!on){ stop(); if(el) el.hidden = true; clearTimeout(bar.r); bar.r = setTimeout(()=>{ if(!src()) S.sm = 'f'; }, 800); return; } if(_haz.flood) S.sm = src();      // 淹水換成坡地災害時沿用同一個情境；全部關掉才回到預設的依預報
  if(!el) make(); el.hidden = false; if(window.Cases && !Cases.C && !bar.p) bar.p = setTimeout(()=>Cases.load().then(()=>bar()), 1200);      // 各地紀錄與警戒值：畫面先出來再載
  const q = parse(_haz.flood); if(q && !run){ S.h = q.h; S.mm = q.mm; }else if(cas() && _haz.flood) S.ev = +_haz.flood.slice(1);
  const s = src(), c = s === 'c', M = MM[S.h], w = where(), id = [s, S.h, S.hi, U.min, w, c && window.Cases && Cases.C ? 1 : 0, s === 'k' ? S.ev : ''].join(); el.classList.toggle('min', U.min); el.classList.toggle('run', !!run);
  if(el._id !== id){ el._id = id; el.classList.remove('ls'); const ev = s === 'k' && window.Cases ? Cases.html(S.ev, w) : '', tabs = `<div class="rs-g" role="tablist">${TABS.map(([k, t])=>`<button role="tab" data-r="m:${k}" aria-selected="${k === s}">${t}</button>`).join('')}</div>`, end = `<button class="rs-b" data-r="min" aria-label="${U.min ? '展開' : '收成一行'}" title="${U.min ? '展開' : '收成一行'}">${U.min ? IC.dn : IC.up}</button><button class="rs-b" data-r="x" aria-label="關閉" title="關閉">×</button>`;
    el.innerHTML = `<div class="rs-h"><span class="rs-i" title="拖曳移動，連按兩下回到原位">${IC.grip}</span>${U.min ? '<button class="rs-n" data-r="min"></button>' : tabs + (c ? `<div class="rs-g rs-dur" role="group" aria-label="延時">${[...DUR].reverse().map(h=>`<button data-r="h:${h}" aria-pressed="${h === S.h}">${h}</button>`).join('')}<span>小時</span></div>` : s === 'f' && (_haz.flood || imp()) ? `<div class="rs-g"><button data-r="hi:0" aria-pressed="${!S.hi}">一般</button><button data-r="hi:1" aria-pressed="${S.hi}">強降雨</button></div>` : '')}<span class="rs-sp"></span>${U.min ? '<div class="rs-p"></div>' : ''}${end}</div>`
      + (U.min ? '' : (c ? `<div class="rs-m"><button data-r="play" class="rs-pl" aria-label="播放：累積雨量逐步增加"></button><button data-r="s:-1" class="rs-st" aria-label="少一點">−</button><div class="rs-r">${track(S.h)}<input type="range" min="0" max="${M.length - 1}" step="1" aria-label="${S.h} 小時累積雨量"></div><button data-r="s:1" class="rs-st" aria-label="多一點">＋</button><label class="rs-v"><input type="number" inputmode="numeric" min="${M[0]}" max="${M[M.length - 1]}" step="10" aria-label="雨量（毫米）"><span>毫米</span></label></div><div class="rs-k"></div>` : s === 'f' ? `<div class="rs-f">${Ahead.html()}</div>` : ev)
      + (_haz.flood ? `<div class="rs-d" aria-label="淹水深度（公尺）"><span>水深</span>${FLOOD_PAL.map(x=>`<i style="background:${x[1]}"></i>${x[0].replace(' 以上', '+')}`).join('')}<span>公尺</span></div>` : '') + '<div class="rs-l" hidden></div><div class="rs-p"></div>'); place(); }
  const n0 = el.querySelector('.rs-n'); if(n0) n0.textContent = lab();
  if(c && !U.min){ const r = el.querySelector('.rs-r input'), n = el.querySelector('input[type=number]'), i = spotOf(S.h, S.mm) / 100 * (M.length - 1); if(Math.abs(+r.value - i) > .01) r.value = Math.round(i); r.setAttribute('aria-valuetext', `${Math.round(S.mm)} 毫米`); if(document.activeElement !== n) n.value = Math.round(S.mm);
    const k = el.querySelector('.rs-k'), e = _haz.flood && S.mm > OFF[S.h], past = marks(S.h).find(q=>Math.abs(q[0] - S.mm) <= Math.max(5, S.mm * .05)), A = S.h <= 6 && w.length > 3 && window.Warn ? Warn.of(w, S.h) : null; k.className = 'rs-k' + (e ? ' est' : '');
    const T = [past ? `<b>${past[1]}</b> ${past[0].toLocaleString()} 毫米（${past[2]}）` : _haz.flood || imp() ? `<i></i>${kind(S.h, Math.round(S.mm))}` : '只算這場雨', A ? S.mm >= A[0] ? `<b>${w.slice(3)}達到水利署一級淹水警戒值</b>（${A[0]} 毫米）` : `${w.slice(3)}一級淹水警戒 ${A[0]} 毫米` : '']; k.innerHTML = T.filter(Boolean).map(x=>`<span>${x}</span>`).join(''); { const q = el.querySelector('.rs-pl'); q.textContent = run ? '❚❚' : '▶'; q.classList.toggle('on', !!run); } }
  if(window.Drill) Drill.chips(el.querySelector('.rs-p'), U.min);
}
const css = document.createElement('style'); css.textContent = `#rs{position:absolute;box-sizing:border-box;z-index:1100;left:calc(var(--L,340px) + 66px);right:calc(var(--R,350px) + 56px);top:70px;margin:0 auto;max-width:640px;background:rgba(7,20,33,.93);border:1px solid #1e4d70;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.4),inset 0 1px 0 rgba(120,200,255,.08);color:#e3eef8;padding:7px 9px 8px;font-family:"Noto Sans TC",system-ui,sans-serif;font-size:13px}#rs[hidden],#rs [hidden]{display:none}#rs.mv{right:auto;margin:0;width:min(640px,calc(100% - 16px))}#rs.min{max-width:560px;padding:4px 7px;border-radius:24px}#rs.min.mv{width:auto}
.rs-h{display:flex;gap:7px;align-items:center}.rs-i{flex:none;display:grid;place-items:center;width:22px;height:34px;color:#5f8aa8;cursor:grab;touch-action:none;border-radius:6px}.rs-i:hover{color:#cfe6f7;background:#12304a}.rs-i:active{cursor:grabbing}.rs-sp{flex:1}
.rs-g{display:flex;align-items:center;background:#0a1b2b;border:1px solid #1e4d70;border-radius:9px;padding:2px}.rs-g button{border:0;background:none;color:#a9c3d8;font:600 13px/1 inherit;font-family:inherit;padding:7px 11px;border-radius:7px;cursor:pointer;white-space:nowrap}.rs-g button:hover{color:#fff}.rs-g button[aria-pressed=true],.rs-g button[aria-selected=true]{background:#1f77b8;color:#fff}.rs-dur button{padding:7px 9px;min-width:28px}.rs-dur span{color:#8fb0c8;font-size:12px;padding:0 7px 0 3px}
.rs-b{flex:none;display:grid;place-items:center;width:30px;height:32px;border:0;background:none;color:#a9c3d8;font-size:21px;line-height:1;cursor:pointer;border-radius:8px;padding:0}.rs-b:hover{background:#12304a;color:#fff}.rs-b+.rs-b{margin-left:-5px}
.rs-n{border:0;background:none;color:#fff;font:700 15px/1.2 inherit;font-family:inherit;padding:7px 4px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.rs-m{display:flex;align-items:center;gap:9px;margin:6px 2px 0}.rs-m>button{flex:none;width:34px;height:34px;border-radius:50%;border:1px solid #1e4d70;background:#0d2438;color:#d8e8f5;font-size:13px;line-height:1;cursor:pointer;padding:0}.rs-m>button:hover{background:#17456b}.rs-m .rs-st{display:none;border-radius:9px;font-size:19px}.rs-r{position:relative;flex:1;min-width:0;height:40px}
.rs-t{position:absolute;left:11px;right:11px;top:9px;height:8px;border-radius:4px;background:repeating-linear-gradient(115deg,#1c5a88 0 5px,#0f3a5a 5px 10px)}.rs-t i{position:absolute;left:0;top:0;bottom:0;border-radius:4px 0 0 4px;background:#2b86c4}.rs-t u{position:absolute;top:-4px;bottom:-4px;width:2px;margin-left:-1px;background:#dff1ff}.rs-t em{position:absolute;top:-5px;bottom:-5px;width:4px;margin-left:-2px;border-radius:2px;background:#ff6b57}.rs-t s{position:absolute;top:-7px;margin-left:-4px;border:4px solid transparent;border-top:6px solid #ffd54a;text-decoration:none}.rs-t b{position:absolute;top:15px;transform:translateX(-50%);font:600 11px/1.300 inherit;font-family:inherit;color:#8fb0c8;font-variant-numeric:tabular-nums}
#rs .rs-r input[type=range]{position:absolute;inset:0 0 auto;width:100%;height:26px;margin:0;background:none;-webkit-appearance:none;appearance:none;cursor:pointer}#rs .rs-r input[type=range]::-webkit-slider-runnable-track{height:26px;background:none}#rs .rs-r input[type=range]::-moz-range-track{height:26px;background:none}#rs .rs-r input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:22px;height:22px;margin-top:2px;border-radius:50%;background:#fff;border:5px solid #35a7f0;box-shadow:0 0 0 4px rgba(53,167,240,.25),0 2px 8px rgba(0,0,0,.5);box-sizing:border-box}#rs .rs-r input[type=range]::-moz-range-thumb{width:22px;height:22px;border-radius:50%;background:#fff;border:5px solid #35a7f0;box-shadow:0 0 0 4px rgba(53,167,240,.25);box-sizing:border-box}#rs .rs-r input[type=range]:focus-visible{outline:none}#rs .rs-r input[type=range]:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 5px rgba(255,213,74,.7)}
.rs-v{flex:none;display:flex;align-items:baseline;gap:5px}.rs-v input{width:3.900em;text-align:right;font:700 22px/1 inherit;font-family:inherit;font-variant-numeric:tabular-nums;color:#fff;background:none;border:0;border-bottom:2px solid #2b86c4;padding:0 0 3px;-moz-appearance:textfield}.rs-v input::-webkit-inner-spin-button{display:none}.rs-v input:focus{outline:none;border-color:#ffd54a}.rs-v span{color:#a9c3d8}
.rs-k{display:flex;flex-wrap:wrap;gap:1px 14px;padding:0 4px 0 46px;color:#a9c3d8;font-size:12.500px;line-height:1.45}.rs-k span{display:inline-flex;align-items:center;gap:6px}.rs-k i{width:16px;height:8px;border-radius:3px;background:#2b86c4;flex:none}.rs-k.est i{background:repeating-linear-gradient(115deg,#4b93c4 0 3px,#0f3a5a 3px 6px)}.rs-k b{color:#ffd98a;font-weight:600}.rs-f{padding:7px 4px 0}.rs-f .ah{margin:0}.rs-d{display:none}
.rs-p:empty{display:none}.rs-l{margin-top:7px;border-top:1px solid #16364f;max-height:min(46vh,380px);overflow:auto;overscroll-behavior:contain}.fl-tile{image-rendering:auto}
@media (max-width:1000px){#rs,#rs.mv{left:8px!important;right:8px;top:auto!important;bottom:26px;max-width:none;width:auto;padding:6px 9px 9px;border-radius:16px;transition:transform .15s}#rs.min{max-width:none;padding:5px 8px;border-radius:16px}.rs-h{gap:5px;flex-wrap:wrap}.rs-i{width:26px;height:42px}.rs-g button{padding:11px 11px;font-size:14px}.rs-dur button{padding:11px 9px}.rs-b{width:38px;height:42px}.rs-k{font-size:13px;padding-left:4px}body.rs-on #colorbar,body.rs-on #overlay-legend,body.rs-on #scalebar-wrap,body.rs-on #u2-pick,body.rs-on #wf-legend{display:none!important}#rs{background:#071421}
.rs-d{display:flex;flex-wrap:wrap;align-items:center;gap:2px 4px;margin-top:6px;font-size:12px;color:#cfe0ee;font-variant-numeric:tabular-nums}.rs-d i{width:16px;height:10px;border-radius:2px;margin-left:5px}.rs-d span{color:#8fb0c8}.rs-l{max-height:38vh}#rs.ls .rs-d,#rs.ls .rs-p,#rs.ls .cs-x{display:none}}
@media (max-width:640px){#rs:not(.min) .rs-sp{order:1}#rs:not(.min) .rs-b{order:2}#rs:not(.min) .rs-dur,#rs:not(.min) .rs-h .rs-g+.rs-g{order:3;flex:1 0 100%}.rs-dur button{flex:1}.rs-m .rs-pl{display:none}.rs-m .rs-st{display:block;width:42px;height:42px}.rs-m{gap:8px}.rs-v input{font-size:22px;width:3em}.rs-t b.mi,.rs-t b.md{display:none}.rs-i{display:none}}
@media (max-width:1000px){#rs,.rs-h{touch-action:none}.rs-l,.rs-p,.rs-f{touch-action:pan-y}}
@media (max-width:640px){#rs::before{content:'';display:block;width:38px;height:4px;border-radius:2px;background:#2f5a78;margin:0 auto 5px}#rs.min::before{display:none}}
@media (max-width:380px){.rs-g button{padding:11px 8px}.rs-v span{display:none}.rs-d{font-size:11px;gap:2px 3px}.rs-d i{width:13px;margin-left:3px}}`; document.head.appendChild(css);
window.Rain = {close, get dv(){ return dv(); }, depths, S, U, way, set, step, dur, mode, event, cur, custom, fc, cas, per, src, lab, kind, name, town, site, area, areas, eq24, layer, at, bar, parse, key, where, play, stop, MM, OFF, on:(f, s)=>{ hooks.push(f); if(s) soft.push(f); }, tell, flood, peak, vis, part, sim:()=>{ const c = flood(); return FR.sim(c.h, c.mm); }, get TR(){ return TR; }, get running(){ return !!run; }, get lay(){ return lay; }, get el(){ return el; }};
})();
