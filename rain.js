/* 雨量情境：自己設定 6、12、24 小時下多少雨，或照預報，整張地圖的淹水、坡地災害、收容所、道路、整備量能一起跟著變
   · 淹水深度來自 rain-core.js（官方情境之間內插、以上依地形推估）；圖例與色帶分得出哪一段是水利署模擬、哪一段是推估
   · 「依預報」時，每個鄉鎮市區用自己的預報雨量（6、12、24 小時分開算，取淹得最深的），不再套用最接近的固定情境
   · 情境列放在地圖上方：拉雨量的同時看得到地圖怎麼變（直接操作、即時回饋：Shneiderman 1983, Computer 16(8), 57）
   _haz.flood：''＝沒有開、'fc'／'fch'＝依預報（一般／強降雨）、'24h800' 這種格式＝自訂 */
(function(){
'use strict';
const {HS, MM, NO, TS, N1, ZT, OFF, WRA, lvl, snap, codes, cls, tile} = FR, $ = i=>document.getElementById(i), is3 = ()=>!!(window.View3D && View3D.V.on), PHONE = ()=>innerWidth <= 1000;
const S = {h:24, mm:500, hi:true, sm:'f', base:{h:24, mm:500}}, hooks = []; try{ const v = JSON.parse(localStorage.getItem('formosa-rain') || 'null'); if(v && MM[v.h]){ S.h = v.h; S.mm = snap(v.h, v.mm); } }catch(e){}
//  沒有開淹水、只看坡地災害影響範圍時，同一個情境列控制坡地的雨量（S.sm：c 自訂、f 依預報）
const slope = ()=>!!(_haz.on.df || _haz.on.la), custom = ()=>_haz.flood ? _haz.flood[0] !== 'f' : slope() && S.sm === 'c', fc = ()=>_haz.flood ? _haz.flood[0] === 'f' : slope() && S.sm !== 'c';
const key = (h = S.h, mm = S.mm)=>`${h}h${mm}`, parse = v=>{ const m = /^(\d+)h(\d+)$/.exec(v || ''); return m && MM[m[1]] ? {h:+m[1], mm:snap(+m[1], +m[2])} : null; };
//  現在用的情境；沒有開的時候以 24 小時 500 毫米計（路線、附近收容所要有一個基準）
const cur = ()=>parse(_haz.flood) || (custom() ? {h:S.h, mm:S.mm} : S.base);
//  這個雨量的圖是怎麼來的
const kind = (h, mm)=>mm > OFF[h] ? '依地形推估' : WRA[h].includes(mm) ? '水利署模擬' : mm < WRA[h][0] ? '由水利署模擬往下推' : '水利署模擬內插';
const name = (h, mm)=>`${h} 小時 ${mm.toLocaleString()} 毫米`;

// ── 每個鄉鎮市區現在是多少雨 ───────────────────────
//  → [{h, l 級數, mm}…]；依預報時三種延時都看
function town(k, hi = _haz.flood !== 'fc', ahead){ if(!ahead && !fc()) { const c = cur(); return [{h:c.h, l:lvl(c.h, c.mm), mm:c.mm}]; } const q = Ahead.mm(k); return q ? HS.map(h=>{ const mm = q[h][hi ? 1 : 0]; return {h, l:lvl(h, mm), mm}; }).filter(x=>x.l) : []; }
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
const mini = L.Browser.retina ? 2 : 1;
async function draw(cv, c, gen){
  const f = fc(), T = f ? null : cur(), hs = f ? HS : [T.h], over = Math.max(0, c.z - ZT), F = 2 ** over, z = c.z - over, x = c.x >> over, y = c.y >> over, n = cv.width;
  if(f && !cv._id) cv._id = idmap(c, n) || 'none'; if(f && cv._id === 'none') return; let lv = null;      // 依預報：每個鄉鎮市區自己的級數
  if(f){ const need = new Set(cv._id); lv = new Map(); for(const t of towns()) if(need.has(t.i)) lv.set(t.i, Object.fromEntries(town(t.k).map(q=>[q.h, q.l]))); }
  const use = hs.filter(h=>!f || [...lv.values()].some(v=>v[h])), A = await Promise.all(use.map(h=>tile(h, z, x, y))); if(cv._gen !== gen) return;
  //  放大超過圖資最細一層時：每一級的邊界用相鄰格內插，邊緣平滑；跨到隔壁圖磚的那一排也讀進來
  let NB = null; if(over){ const px = (c.x - x * F) / F * TS, py = (c.y - y * F) / F * TS, w = TS / F, dx = px + w >= TS ? 1 : px <= 0 ? -1 : 0, dy = py + w >= TS ? 1 : py <= 0 ? -1 : 0; NB = await Promise.all(use.map(async h=>{ const [a, b, d] = await Promise.all([dx ? tile(h, z, x + dx, y) : null, dy ? tile(h, z, x, y + dy) : null, dx && dy ? tile(h, z, x + dx, y + dy) : null]); return {dx, dy, a, b, d}; })); if(cv._gen !== gen) return; }
  const g = cv.getContext('2d'), I = g.createImageData(n, n), O = I.data, P = COL(); let any = false;
  use.forEach((h, u)=>{
    const a = A[u]; if(!a && !(NB && (NB[u].a || NB[u].b || NB[u].d))) return; const l0 = f ? 0 : lvl(h, T.mm), get = over ? (d, i, j)=>{ const q = NB[u]; let s = a; if(i < 0 || i >= TS){ if(j < 0 || j >= TS){ s = q.d; j = (j + TS) % TS; } else s = q.a; i = (i + TS) % TS; } else if(j < 0 || j >= TS){ s = q.b; j = (j + TS) % TS; } return s ? s[j * TS + i + d * N1] : NO; } : null, ox = (c.x - x * F) * TS / F, oy = (c.y - y * F) * TS / F, st = TS / F / n;
    for(let j = 0, o = 0; j < n; j++){ for(let i = 0; i < n; i++, o++){
      const l = f ? (lv.get(cv._id[o]) || {})[h] : l0; if(!l) continue; let k = 0, al = 235;
      if(!over){ const p = n === TS ? j * TS + i : (j >> 1) * TS + (i >> 1); while(k < 5 && a[p + k * N1] <= l) k++; if(k && z < ZT && a[p + 5 * N1] > l) al = 150; }
      else{ const X = ox + (i + .5) * st - .5, Y = oy + (j + .5) * st - .5, xi = Math.floor(X), yi = Math.floor(Y), fx = X - xi, fy = Y - yi; while(k < 5){ const v = (get(k, xi, yi) <= l ? (1 - fx) * (1 - fy) : 0) + (get(k, xi + 1, yi) <= l ? fx * (1 - fy) : 0) + (get(k, xi, yi + 1) <= l ? (1 - fx) * fy : 0) + (get(k, xi + 1, yi + 1) <= l ? fx * fy : 0); if(v < .5) break; k++; } }
      if(!k) continue; const p = o * 4; if(O[p + 3] && O[p + 2] <= P[k - 1][2]) continue; O[p] = P[k - 1][0]; O[p + 1] = P[k - 1][1]; O[p + 2] = P[k - 1][2]; O[p + 3] = al; any = true; } } });      // 色階愈深藍色值愈小：三種延時取最深的
  g.clearRect(0, 0, n, n); if(any) g.putImageData(I, 0, 0);
}
const Layer = L.GridLayer.extend({
  createTile(c, done){ const cv = document.createElement('canvas'); cv.width = cv.height = c.z > ZT ? TS * mini : TS; cv._c = {x:c.x, y:c.y, z:c.z}; cv._gen = 1; draw(cv, cv._c, 1).then(()=>done(null, cv), e=>{ console.warn('淹水潛勢', e.message); if(!Layer.bad){ Layer.bad = 1; _setOverlayMsg('淹水潛勢圖資載入失敗，請再點一次'); setTimeout(()=>{ Layer.bad = 0; _setOverlayMsg(''); }, 6000); } done(e, cv); }); return cv; },
  //  雨量改變：同一批圖磚重畫，不重新下載
  repaint(){ this._ver = (this._ver || 0) + 1; for(const t of Object.values(this._tiles)){ const cv = t.el; cv._gen++; if(fc() !== !!cv._id) cv._id = null; draw(cv, cv._c, cv._gen).catch(()=>{}); } if(is3() && View3D.sync){ View3D.gl.triggerRepaint(); clearTimeout(this._s3); this._s3 = setTimeout(()=>View3D.sync(), 140); } }
});
let lay = null; const layer = ()=>lay = new Layer({pane:'hazPane', zIndex:200, minNativeZoom:7, maxNativeZoom:20, maxZoom:22, updateWhenZooming:false, className:'fl-tile', attribution:'經濟部水利署、內政部數值地形'});
//  滑鼠位置的深度級別 → {k, h, mm} 或 null（資料還在路上時回 null，下一次移動就有）
function at(la, lo){ const t = fc() ? _townAtLatLng(la, lo) : null, T = fc() ? t ? town(t.county + t.township) : [] : town(''), X = Math.floor(FR.lng2x(lo) * TS * 2 ** ZT), Y = Math.floor(FR.lat2y(la) * TS * 2 ** ZT); let b = null; for(const q of T){ const p = tile(q.h, ZT, X >> 8, Y >> 8), A = p.v; if(!A) continue; const o = (Y & 255) * TS + (X & 255); let k = 0; while(k < 5 && A[o + k * N1] <= q.l) k++; if(k && (!b || k > b.k)) b = {k, h:q.h, mm:q.mm}; } return b; }

// ── 改變情境 ────────────────────────────────
let tm = 0, raf = 0; const tell = ()=>{ clearTimeout(tm); tm = setTimeout(()=>{ hooks.forEach(f=>{ try{ f(); }catch(e){ console.warn('雨量情境', e.message); } }); }, 180); };
//  拉動時只重畫淹水圖；停下來才更新其他圖層
Ahead.on(()=>{ if(fc() && lay && map.hasLayer(lay)) lay.repaint(); bar(); });
function live(){ if(raf) return; raf = requestAnimationFrame(()=>{ raf = 0; if(lay && map.hasLayer(lay)) lay.repaint(); bar(); if(typeof renderLegend === 'function' && _haz.flood) _renderOverlayLegend(); }); tell(); }
function set(h, mm, quiet){ h = MM[h] ? +h : S.h; mm = snap(h, mm == null ? S.mm : mm); const was = custom(); S.h = h; S.mm = mm; try{ localStorage.setItem('formosa-rain', JSON.stringify({h, mm})); }catch(e){} if(was && !_haz.flood) live(); else if(was && lay){ _haz.flood = key(); const L0 = _haz.layers, o = Object.keys(L0).find(k=>k[0] === 'f'); if(o && o !== 'f' + _haz.flood){ L0['f' + _haz.flood] = L0[o]; delete L0[o]; } live(); }else if(!quiet) Scene.user('flood', key()); }
const step = d=>{ const M = MM[S.h]; set(S.h, M[Math.max(0, Math.min(M.length - 1, M.indexOf(S.mm) + d))]); };
//  換延時：保留「相對嚴重程度」差不多的位置，不是同一個毫米數（6 小時 500 毫米比 24 小時 500 毫米嚴重得多）
function dur(h){ const r = S.mm / OFF[S.h]; set(h, Math.min(MM[h][MM[h].length - 1], r * OFF[h])); }
//  兩點之間的路要用哪一種雨量：依預報時取兩端鄉鎮市區較大的
function way(a, b){ const O = {}; for(const c of [a, b]){ const t = fc() && _townAtLatLng(c[1], c[0]); for(const q of fc() ? t ? town(t.county + t.township) : [] : town('')) O[q.h] = Math.max(O[q.h] || 0, q.l); } return O; }
function mode(m){ if(!_haz.flood && slope()){ S.sm = m === 'fc' ? 'f' : 'c'; live(); return Promise.resolve(); } return Scene.user('flood', m === 'fc' ? S.hi ? 'fch' : 'fc' : key()); }

// ── 情境列 ─────────────────────────────────
//  實際下過的雨（單站，中央氣象署「臺灣氣象觀測要素排序集」；6 小時為國家災害防救科技中心整理）：標在色帶上，拉到附近時寫出來
const PAST = {24:[[1748.5, '賀伯颱風', '1996 年 阿里山'], [1623.5, '莫拉克颱風', '2009 年 阿里山']], 12:[[1157.5, '賀伯颱風', '1996 年 阿里山'], [958.5, '康芮颱風', '2024 年 天祥']], 6:[[645, '梅姬颱風', '2010 年 蘇澳']]};
const spotOf = (h, v)=>{ const M = MM[h]; let i = 0; while(i < M.length - 2 && M[i + 1] <= v) i++; return (i + (v - M[i]) / (M[i + 1] - M[i])) / (M.length - 1) * 100; };
let el = null; const close = ()=>{ if(_haz.flood) return Scene.user('flood', ''); for(const k of ['df', 'la']) if(_haz.on[k]) Scene.user('p:' + k, false); };
function track(h){ const M = MM[h], n = M.length - 1, p = M.indexOf(OFF[h]) / n * 100; return `<div class="rs-t"><i style="width:${p}%"></i><u style="left:${p}%"></u>${M.map((v, i)=>[v, i]).filter(([v])=>WRA[h].includes(v) || v % 500 === 0 && v > OFF[h]).map(([v, i])=>`<b${v % 1000 && v !== OFF[h] && v !== WRA[h][0] && v !== M[n] ? ' class="mi"' : ''} style="left:${i / n * 100}%">${v}</b>`).join('')}${PAST[h].map(q=>`<s style="left:${spotOf(h, q[0])}%" title="${q[1]} ${q[0].toLocaleString()} 毫米（${q[2]}）"></s>`).join('')}</div>`; }
function bar(){
  const on = !!_haz.flood || slope(); document.body.classList.toggle('rs-on', on); if(!on){ if(el) el.hidden = true; return; }
  if(!el){ el = document.createElement('div'); el.id = 'rs'; el.setAttribute('role', 'group'); el.setAttribute('aria-label', '雨量情境'); ($('main') || document.body).appendChild(el); L.DomEvent.disableClickPropagation(el); L.DomEvent.disableScrollPropagation(el); el.addEventListener('click', e=>{ const b = e.target.closest('[data-r]'); if(!b) return; const [k, v] = b.dataset.r.split(':'); k === 'm' ? mode(v) : k === 'h' ? dur(+v) : k === 's' ? step(+v) : k === 'hi' ? (S.hi = v === '1', mode('fc')) : k === 'x' ? close() : k === 'p' && window.Drill ? Drill.open(v) : 0; });
    el.addEventListener('input', e=>{ if(e.target.type === 'range') set(S.h, MM[S.h][+e.target.value]); }); el.addEventListener('change', e=>{ if(e.target.type === 'number') set(S.h, Math.max(100, +e.target.value || S.mm)); }); }
  el.hidden = false; const c = custom(), M = MM[S.h], id = `${c ? 'c' : _haz.flood || 's'}${S.h}${slope()}`, past = c && PAST[S.h].find(q=>Math.abs(q[0] - S.mm) <= 50);
  if(el._id !== id){ el._id = id; el.innerHTML = `<div class="rs-h"><div class="rs-g" role="tablist"><button data-r="m:c" aria-pressed="${c}">自訂雨量</button><button data-r="m:fc" aria-pressed="${!c}">依預報</button></div>${c ? `<div class="rs-g">${[...HS].reverse().map(h=>`<button data-r="h:${h}" aria-pressed="${h === S.h}">${h}<em> 小時</em></button>`).join('')}</div>` : _haz.flood ? `<div class="rs-g"><button data-r="hi:0" aria-pressed="${_haz.flood === 'fc'}">一般</button><button data-r="hi:1" aria-pressed="${_haz.flood === 'fch'}">強降雨</button></div>` : ''}${c ? '' : `<div class="rs-f">${Ahead.html()}</div>`}${c ? '<div class="rs-k"></div>' : ''}<button class="rs-x" data-r="x" aria-label="關閉">×</button></div>`
      + (c ? `<div class="rs-m"><button data-r="s:-1" aria-label="少一點">−</button><div class="rs-r">${track(S.h)}<input type="range" min="0" max="${M.length - 1}" step="1" aria-label="${S.h} 小時累積雨量"></div><button data-r="s:1" aria-label="多一點">＋</button><label class="rs-v"><input type="number" inputmode="numeric" min="100" max="${M[M.length - 1]}" step="50" aria-label="雨量（毫米）"><span>毫米</span></label></div>` : '') + (_haz.flood ? `<div class="rs-d" aria-label="淹水深度（公尺）"><span>水深</span>${FLOOD_PAL.map(x=>`<i style="background:${x[1]}"></i>${x[0].replace(' 以上', '+')}`).join('')}<span>公尺</span></div>` : '') + '<div class="rs-p"></div>'; }
  if(c){ const r = el.querySelector('input[type=range]'), n = el.querySelector('input[type=number]'), i = M.indexOf(S.mm); if(+r.value !== i) r.value = i; r.style.setProperty('--p', `${i / (M.length - 1) * 100}%`); r.setAttribute('aria-valuetext', `${S.mm} 毫米`); if(document.activeElement !== n) n.value = S.mm; const k = el.querySelector('.rs-k'), e = _haz.flood && S.mm > OFF[S.h]; k.className = 'rs-k' + (e ? ' est' : ''); k.innerHTML = past ? `<span>${past[1]} ${past[0].toLocaleString()} 毫米（${past[2]}）</span>` : _haz.flood ? `<i></i>${kind(S.h, S.mm)}` : '只算這場雨'; }
  if(window.Drill) Drill.chips(el.querySelector('.rs-p'));
}
const css = document.createElement('style'); css.textContent = `#rs{position:absolute;box-sizing:border-box;z-index:1100;left:calc(var(--L,340px) + 66px);right:calc(var(--R,350px) + 56px);top:70px;margin:0 auto;max-width:680px;background:rgba(7,20,33,.93);border:1px solid #1e4d70;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.4),inset 0 1px 0 rgba(120,200,255,.08);color:#e3eef8;padding:10px 12px;font-family:"Noto Sans TC",system-ui,sans-serif;font-size:13px}#rs[hidden]{display:none}
.rs-h{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.rs-g{display:flex;background:#0a1b2b;border:1px solid #1e4d70;border-radius:9px;padding:2px}.rs-g button{border:0;background:none;color:#a9c3d8;font:600 13px/1 inherit;font-family:inherit;padding:8px 12px;border-radius:7px;cursor:pointer;white-space:nowrap}.rs-g button:hover{color:#fff}.rs-g button[aria-pressed=true]{background:#1f77b8;color:#fff}.rs-x{margin-left:auto;width:34px;height:34px;border:0;background:none;color:#a9c3d8;font-size:22px;line-height:1;cursor:pointer;border-radius:8px}.rs-x:hover{background:#12304a;color:#fff}
.rs-m{display:flex;align-items:center;gap:10px;margin-top:10px}.rs-m>button{flex:none;width:34px;height:34px;border-radius:9px;border:1px solid #1e4d70;background:#0d2438;color:#d8e8f5;font-size:19px;line-height:1;cursor:pointer}.rs-m>button:hover{background:#17456b}.rs-r{position:relative;flex:1;min-width:0;height:42px}
.rs-t{position:absolute;left:11px;right:11px;top:9px;height:8px;border-radius:4px;background:repeating-linear-gradient(115deg,#1c5a88 0 5px,#0f3a5a 5px 10px)}.rs-t i{position:absolute;left:0;top:0;bottom:0;border-radius:4px 0 0 4px;background:#2b86c4}.rs-t u{position:absolute;top:-4px;bottom:-4px;width:2px;margin-left:-1px;background:#dff1ff}.rs-t s{position:absolute;top:-7px;margin-left:-4px;border:4px solid transparent;border-top:6px solid #ffd54a;text-decoration:none}.rs-t b{position:absolute;top:15px;transform:translateX(-50%);font:600 11px/1.300 inherit;font-family:inherit;color:#8fb0c8;font-variant-numeric:tabular-nums}
#rs .rs-r input[type=range]{position:absolute;inset:0 0 auto;width:100%;height:26px;margin:0;background:none;-webkit-appearance:none;appearance:none;cursor:pointer}#rs .rs-r input[type=range]::-webkit-slider-runnable-track{height:26px;background:none}#rs .rs-r input[type=range]::-moz-range-track{height:26px;background:none}#rs .rs-r input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:22px;height:22px;margin-top:2px;border-radius:50%;background:#fff;border:5px solid #35a7f0;box-shadow:0 0 0 4px rgba(53,167,240,.25),0 2px 8px rgba(0,0,0,.5);box-sizing:border-box}#rs .rs-r input[type=range]::-moz-range-thumb{width:22px;height:22px;border-radius:50%;background:#fff;border:5px solid #35a7f0;box-shadow:0 0 0 4px rgba(53,167,240,.25);box-sizing:border-box}#rs .rs-r input[type=range]:focus-visible{outline:none}#rs .rs-r input[type=range]:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 5px rgba(255,213,74,.7)}
.rs-v{flex:none;display:flex;align-items:baseline;gap:5px}.rs-v input{width:4.300em;text-align:right;font:700 24px/1 inherit;font-family:inherit;font-variant-numeric:tabular-nums;color:#fff;background:none;border:0;border-bottom:2px solid #2b86c4;padding:0 0 3px;-moz-appearance:textfield}.rs-v input::-webkit-inner-spin-button{display:none}.rs-v input:focus{outline:none;border-color:#ffd54a}.rs-v span{color:#a9c3d8}
.rs-k{display:flex;align-items:center;justify-content:flex-end;gap:7px;flex:1;min-width:0;color:#a9c3d8;font-size:12.500px;line-height:1.35}.rs-k i{width:16px;height:8px;border-radius:3px;background:#2b86c4;flex:none}.rs-k.est i{background:repeating-linear-gradient(115deg,#4b93c4 0 3px,#0f3a5a 3px 6px)}.rs-k span{color:#ffd98a}.rs-f{flex:1 1 200px}.rs-f .ah{margin:0}.rs-g em{font-style:normal}.rs-d{display:none}
.rs-p:empty{display:none}.fl-tile{image-rendering:auto}
@media (max-width:1000px){#rs{left:8px;right:8px;top:auto;bottom:26px;max-width:none;padding:8px 10px 10px;border-radius:16px}.rs-h{gap:6px}.rs-g button{padding:11px 12px;font-size:14px}.rs-x{width:40px;height:42px}.rs-k{font-size:13px}body.rs-on #colorbar,body.rs-on #overlay-legend,body.rs-on #scalebar-wrap,body.rs-on #u2-pick{display:none!important}.rs-f{flex-basis:100%;order:8}
.rs-d{display:flex;flex-wrap:wrap;align-items:center;gap:2px 4px;margin-top:7px;font-size:12px;color:#cfe0ee;font-variant-numeric:tabular-nums}.rs-d i{width:16px;height:10px;border-radius:2px;margin-left:5px}.rs-d span{color:#8fb0c8}}
@media (max-width:640px){.rs-g em{display:none}.rs-g button{padding:11px 10px}.rs-g:nth-child(2) button{min-width:40px}.rs-g:nth-child(2) button:last-child:has(em)::after{content:' 小時'}.rs-k{order:9;flex:1 1 100%;justify-content:flex-start;margin-left:0}.rs-m{display:grid;grid-template-columns:42px 1fr 42px;gap:4px 8px;margin-top:2px}.rs-m>button{width:42px;height:42px;grid-row:2}.rs-r{grid-row:2;grid-column:2}.rs-m>button:last-of-type{grid-column:3}.rs-v{grid-row:1;grid-column:1/-1;justify-content:flex-end;margin-top:-26px}.rs-v input{font-size:26px;width:3.400em}.rs-t b.mi{display:none}}
@media (max-width:380px){.rs-g button{padding:11px 7px}.rs-g:nth-child(2) button{min-width:34px}.rs-h{gap:4px}.rs-x{width:32px}.rs-d{font-size:11px;gap:2px 3px}.rs-d i{width:13px;margin-left:3px}}`; document.head.appendChild(css);
window.Rain = {S, way, set, step, dur, mode, cur, custom, fc, kind, name, town, site, area, areas, eq24, layer, at, bar, parse, key, MM, OFF, on:f=>hooks.push(f), tell, get TR(){ return TR; }, get lay(){ return lay; }};
})();
