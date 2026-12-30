/* 據點：公共設施、收容所、車站等所有點位共用這一支（2D、3D、手機都是同一套）
   · 同一個地方只有一個點：學校、收容所、物資存放點是同一處時合成一筆（ask/places.json，places.py 產生），點開一張卡片看全部身分
   · 圖示依內政部《防災地圖作業手冊》附錄的分類、顏色與形狀自行繪製：收容所方形（地震綠、水災藍、複合深紅，室內是房子、室外是跑步的人），
     消防紅、警察藍、醫療藍色星形、指揮中心與救援器材黃色圓形；適用災害用「水、震、土、海」小圓標
   · 大小不隨縮放縮到看不見：圖示至少 26 像素、手機 34 像素（WCAG 2.2 目標尺寸 24 像素以上）；擠在一起的合成一個並標數字，
     放大就分開（Ellis & Dix 2007, IEEE TVCG 13, 1216 的減少重疊作法）
   · 點一下就固定：電話可以直接撥、網址與導航是連結、文字可以選取複製；按 × 或再點一次才關
   · 放大到街道時對到建物：點位落在哪一棟，那一棟就標出來，點建物也打得開；學校是整個校園的建物
   · 我的位置：只在這台裝置上比對，不傳出去、不留存 */
(function(){
'use strict';
const COARSE = matchMedia('(pointer:coarse)').matches, PHONE = ()=>matchMedia('(max-width:1000px)').matches, $ = i=>document.getElementById(i);
const esc = s=>String(s == null ? '' : s).replace(/[&<>"]/g, c=>({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
const J = (f, n)=>_loadJsonOnce(f, n || '圖資'), lng2x = l=>(l + 180) / 360, lat2y = l=>(1 - Math.asinh(Math.tan(l * Math.PI / 180)) / Math.PI) / 2;
const km = (a, b)=>Math.hypot((a[0] - b[0]) * 111.32 * Math.cos((a[1] + b[1]) * Math.PI / 360), (a[1] - b[1]) * 110.6);

// ── 圖示 ─────────────────────────────────
//  W＝白色填滿、B＝用底色挖空、S＝白色線條。畫在 24×24
const W = d=>`<path d="${d}" fill="#fff"/>`, B = d=>`<path d="${d}" fill="var(--c)"/>`, S = (d, w)=>`<path d="${d}" fill="none" stroke="#fff" stroke-width="${w || 2}" stroke-linecap="round" stroke-linejoin="round"/>`, D = (d, w)=>`<path d="${d}" fill="none" stroke="var(--c)" stroke-width="${w || 1.6}" stroke-linecap="round" stroke-linejoin="round"/>`, T = (t, s, c)=>`<text x="12" y="${12 + s * .36}" text-anchor="middle" font-size="${s}" font-weight="800" fill="${c || '#fff'}" font-family="'Noto Sans TC','Microsoft JhengHei',sans-serif">${t}</text>`;
const HOUSE = W('M12 2.300 2 10h2.700v11.300h14.600V10H22z') + '<circle cx="12.800" cy="9.300" r="1.500" fill="var(--c)"/>' + D('M9.300 14l1.900-2.500 2.700.8 1.500 1.700M12.400 12.500l-.8 3 1.900 1.400.2 2.800M11.400 15.700l-1 2-1.600.4'), RUN = '<circle cx="14.600" cy="4.300" r="2.100" fill="#fff"/>' + S('M7 10l3.800-2.800 3.700 1.100 2 2.400h2.700M13 8.500l-1.400 4.600 3.100 2.300.3 4M11.300 13.600l-1.900 3.300-3.300.6', 2.100) + S('M3.500 21.500h17', 1.500);
const FLAME = W('M12.800 2c.7 3.500-3.900 5.300-5.300 9.200C5.700 16.300 8.400 22 12.700 22c4.200 0 6.900-4.200 5.500-9-.5 1.700-1.400 2.500-2.400 2.800.9-4.900-.7-10.500-3-13.800z') + B('M12.600 20.300c-1.700 0-2.800-1.700-2.100-3.700.4-1.200 1.400-2 1.700-3.300 1.300 1.300 2.300 3 2.200 4.700 0 1.400-.7 2.300-1.800 2.300z');
const BED = '<circle cx="6.900" cy="10.800" r="2" fill="#fff"/>' + S('M3 6v13M3 15.500h18V19M21 15.500v-2.300a2.800 2.800 0 0 0-2.800-2.800h-6.700v5', 2.100), CANE = '<circle cx="10.300" cy="4" r="2.200" fill="#fff"/>' + S('M10.200 8l-1 6-1.700 7M9.300 14l3 2.700.4 4.300M10.400 9l3.300 3.200h2.500M16.500 12.300v8.700', 2.200);
const WHEEL = '<circle cx="10" cy="3.800" r="2" fill="#fff"/>' + S('M10 7v6.300h5.700l2.400 5.400 2-.7M10.500 9.800h4', 2.100) + S('M7.900 11.300a5.400 5.400 0 1 0 7 7', 2);
const TRAIN = W('M7.500 2.500h9A2.500 2.500 0 0 1 19 5v9.500a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a2.500 2.500 0 0 1 2.500-2.500z') + B('M7.200 6.200h9.600v4.300H7.200z') + '<circle cx="8.700" cy="14" r="1.200" fill="var(--c)"/><circle cx="15.300" cy="14" r="1.200" fill="var(--c)"/>' + S('M8.500 18.500 6.500 21.500M15.500 18.500l2 3', 1.800);
const BOLT = W('M13.500 1.800 4.500 13.500h5.700L9 22.200 19.500 9.700h-6.300z'), TAP = W('M3.500 8.800h9.300a5.300 5.300 0 0 1 5.300 5.300v1.700h-4.300v-1.500a1.200 1.200 0 0 0-1.200-1.200H3.500zM7.300 5.500H9v3.300H7.300zM4.700 3.300h6.900v2.200H4.700z') + W('M16 17.500c1.500 1.900 1.900 2.500 1.900 3.300a1.900 1.900 0 0 1-3.800 0c0-.8.4-1.400 1.900-3.300z');
const DROP = W('M12 2.500c3.900 4.900 6.500 8.300 6.500 12a6.500 6.500 0 0 1-13 0c0-3.700 2.600-7.100 6.500-12z');
//  名稱、底色、圖、外框（q 方形、o 圓形）、字色淺底時用深色邊
const K = {
  shelter:['避難收容所', '#0b78bd', HOUSE, 'q'], eoc:['災害應變中心', '#f4d000', T('EOC', 8.500, '#1a1a1a'), 'o', 1], hosp:['醫院', '#1a35c9', '<g fill="#fff"><rect x="9.900" y="2.500" width="4.200" height="19" rx=".7"/><rect x="9.900" y="2.500" width="4.200" height="19" rx=".7" transform="rotate(60 12 12)"/><rect x="9.900" y="2.500" width="4.200" height="19" rx=".7" transform="rotate(120 12 12)"/></g>', 'q'],
  fire:['消防單位', '#d1303a', FLAME, 'q'], police:['警察機關', '#1f45c4', W('M12 2l8.500 3v6.300c0 5.200-3.600 8.900-8.500 10.700-4.900-1.800-8.500-5.500-8.500-10.700V5z') + B('M12 6.600l1.600 3.300 3.600.5-2.600 2.500.6 3.600-3.200-1.700-3.200 1.700.6-3.600-2.600-2.500 3.600-.5z'), 'q'], heli:['直升機起降場', '#0e7c86', T('H', 17), 'o'], siren:['海嘯警報臺', '#c2410c', W('M3.500 9.500v5h3.300l8 4.800V4.700l-8 4.800z') + S('M17.500 8.300a5.200 5.200 0 0 1 0 7.400', 2), 'q'],
  care:['老人福利機構', '#7a2e8e', CANE, 'q'], nurse:['護理之家', '#b3246e', BED, 'q'], disab:['身心障礙福利機構', '#163c78', WHEEL, 'q'], iso:['易成孤島地區', '#b45309', T('孤', 14), 'o'], tribe:['原住民族部落', '#8a4b1f', W('M12 3.300 2.500 12h3v8.700h13V12h3z') + B('M12 12.300l3 3-3 3-3-3z'), 'q'],
  stock:['物資存放點', '#37506b', W('M12 2.300 2.500 9v12.500h19V9z') + D('M7 12.500h10v6.300H7zM7 15.500h10M12 12.500v3', 1.500), 'q'], res:['救災資源', '#f4d000', '<path d="M5.500 5.500l13 13M18.500 5.500l-13 13" stroke="#1a1a1a" stroke-width="3" stroke-linecap="round"/><circle cx="5.500" cy="5.500" r="2.400" fill="#1a1a1a"/><circle cx="18.500" cy="5.500" r="2.400" fill="#1a1a1a"/>', 'o', 1],
  super:['超市、量販店', '#c2570c', S('M2.800 4h2.700l2.400 10.500h9.700l2-7H6.400', 2.100) + '<circle cx="9.500" cy="18.800" r="1.800" fill="#fff"/><circle cx="16.500" cy="18.800" r="1.800" fill="#fff"/>', 'q'], cvs:['便利商店', '#15803d', W('M4.800 8.300h14.400l-1.200 13H6z') + S('M8.800 10.500V6.300a3.200 3.200 0 0 1 6.400 0v4.200', 1.900), 'q'],
  hw:['五金行', '#525b66', W('M20.500 6.700a5.300 5.300 0 0 1-7.100 5.100l-6.500 7.300a2.200 2.200 0 0 1-3.200-3.100l7-6.700a5.300 5.300 0 0 1 6.700-6.200l-3.200 3.200.8 3 3 .7z'), 'q'], market:['市場', '#be3455', W('M3 9.500 5 3.500h14l2 6c0 1.500-1.300 2.400-2.500 2.400s-2.200-.9-2.200-2c0 1.100-1 2-2.200 2S12 11 12 9.900c0 1.100-1 2-2.100 2s-2.200-.9-2.200-2c0 1.100-1 2-2.200 2S3 11 3 9.500zM5 13.700h14v7H5z'), 'q'],
  power:['發電廠與變電所', '#a16207', BOLT, 'q'], psvc:['台電服務據點', '#a16207', BOLT, 'o'], water:['淨水場', '#0369a1', TAP, 'q'], wsvc:['自來水服務據點', '#0369a1', TAP, 'o'], gsvc:['天然氣公司、瓦斯行', '#c2410c', FLAME, 'o'], tsvc:['電信門市', '#4f46c8', '<circle cx="12" cy="8" r="2.200" fill="#fff"/>' + S('M12 10.500v10.500M8.500 21h7M8 4.300a5.200 5.200 0 0 0 0 7.400M16 4.300a5.200 5.200 0 0 1 0 7.400', 1.900), 'o'],
  fuel:['加油站', '#3f4b59', W('M4.500 21.300V4.500A1.700 1.700 0 0 1 6.200 2.800h6.600a1.700 1.700 0 0 1 1.700 1.700v16.800z') + B('M6.700 5.200h5.600v4.300H6.700z') + S('M16.500 7.200l2.700 2.800v7.500a1.600 1.600 0 0 1-3.200 0v-4h-1.500', 1.800), 'q'], school:['學校', '#ffffff', null, 'q', 2], camp:['露營場', '#2f7d32', W('M12 3.500 1.800 20.500h20.400z') + B('M12 11.500 7.200 20.500h9.600z'), 'q'],
  gw:['地下水觀測井', '#0e7490', DROP, 'o'], lsw:['地層下陷監測井', '#7e22ce', DROP, 'o'], lsst:['地層下陷監測站', '#a21caf', DROP, 'o'], bm:['深層水準樁', '#475569', DROP, 'o'],
  st_tra:['臺鐵車站', '#0a1f7a', TRAIN, 'o'], st_hsr:['高鐵車站', '#c35617', TRAIN, 'o'], st_mrt:['捷運車站', '#c4122f', T('M', 15), 'o'], airport:['機場', '#222a33', W('M12 1.800c1 0 1.700 1.100 1.700 2.700V9l8 4.700v2.200l-8-2.400v4.700l2.400 1.800v1.700L12 20.700l-4.100 1V20l2.400-1.800v-4.700l-8 2.400v-2.200l8-4.700V4.500c0-1.600.7-2.700 1.700-2.700z'), 'o'], port:['港口', '#075985', '<circle cx="12" cy="4.500" r="2.200" fill="none" stroke="#fff" stroke-width="1.900"/>' + S('M12 7v14M7.500 10.500h9M3.800 13.500c.3 4.300 3.700 7 8.200 7s7.900-2.700 8.200-7', 2), 'o'],
};
const HZ = [[1, '水', '#0b78bd'], [4, '土', '#8a5a1f'], [2, '震', '#c62828'], [8, '海', '#123b8f']];
const lvl = n=>/國中小|中小學/.test(n) ? '小中' : /幼/.test(n) ? '幼' : /國小|小學|實小/.test(n) ? '小' : /國中/.test(n) ? '中' : /大學|學院|專科|專校/.test(n) ? '大' : /高|家商|商工|工商|工農|農工|中學|實中|海事/.test(n) ? '高' : '校';
//  收容所依適用災害分色：只適用水災或土石流＝藍、只適用地震＝綠、兩種都行＝深紅、沒寫＝灰
const shc = x=>{ const h = x ? x[0] : 0; return h & 5 ? h & 2 ? '#7d2b2b' : '#0b78bd' : h ? '#12874a' : '#66727e'; };
function glyph(k, d, s, r){
  const q = K[k] || K.shelter, c = k === 'shelter' ? shc(r && r.x) : k === 'iso' && s && s.c ? s.c : k === 'st_mrt' && s && s.c ? s.c : q[1], g = k === 'shelter' && r && r.x && r.x[2] === 2 ? RUN : k === 'school' ? T(lvl(s ? s.n : ''), lvl(s ? s.n : '').length > 1 ? 9.500 : 14.500, '#14327d') : q[2], e = q[4];
  return `<svg class="pl-g" style="--c:${c}" width="${d}" height="${d}" viewBox="-3 -3 30 30" aria-hidden="true">${q[3] === 'o' ? `<circle cx="12" cy="12" r="14.200" fill="${c}" stroke="${e ? '#1a1a1a' : '#fff'}" stroke-width="1.600"/><g transform="translate(2.200 2.200) scale(.817)">` : `<rect x="-2.200" y="-2.200" width="28.400" height="28.400" rx="4.500" fill="${c}" stroke="${e === 2 ? '#14327d' : '#fff'}" stroke-width="1.600"/><g>`}${g}</g></svg>`;
}

// ── 資料 ─────────────────────────────────
const SHOP = ['super', 'cvs', 'hw', 'market', 'gsvc', 'tsvc', 'fuel', 'iso'], TRK = ['st_tra', 'st_hsr', 'st_mrt', 'airport', 'port'];
let P = null, PP = null, KI = {}; const by = {}, shop = {}; let bad = false;
function load(){ return PP || (PP = J('ask/places.json', '據點').then(d=>{ P = {tw:d.tw, k:d.k, s:d.s.map((s, i)=>({i, n:s[0], c:[s[1] / 1e5, s[2] / 1e5], tw:s[3] < 0 ? '' : d.tw[s[3]], fl:s[4], z:s[5] || null, r:s[6].map(r=>({k:d.k[r[0]], i:r[1], x:r[2] || 0, n:r[3] || ''}))}))}; for(const s of P.s) for(const k of new Set(s.r.map(r=>r.k))) (by[k] = by[k] || []).push(s); return P; }).catch(e=>{ PP = null; throw e; })); }
const list = k=>SHOP.includes(k) ? shop[k] || (_fac.data && _fac.data[k] ? shop[k] = _fac.data[k].map((f, i)=>({i:`${k}${i}`, n:f.n, c:f.c, tw:f.tw || '', fl:f.fl || '', z:f.z || null, c2:0, r:[{k, i, x:0, n:''}], ...(k === 'iso' ? {c:f.c, col:ISO_COL(f.out)} : {})})) : []) : by[k] || [];
const isOn = k=>k === 'shelter' ? _shelterOn : TRK.includes(k) ? !!_tr.on[k] : !!_fac.on[k];
const kinds = ()=>Object.keys(K).filter(isOn);
//  原始那一筆：先照位置取，名稱對不上（檔案剛更新）就用名稱找
async function raw(s, r){
  const get = async()=>{ if(r.k === 'shelter'){ if(!_shelterData) _shelterData = await J('shelters.geojson', '避難收容所'); return _shelterData.features.map ? _shelterData.features : []; } if(r.k === 'school'){ if(!_fac.school) _fac.school = await J('schools.json', '學校圖資'); return _fac.school.feats; } if(TRK.includes(r.k)){ if(!_tr.data) _tr.data = await J('transport.json', '交通圖資'); return _tr.data[r.k]; } if(!_fac.data) _fac.data = await J('facilities.json', '公共設施圖資'); if(SUP_KEYS.includes(r.k)) await _supLoad(); return _fac.data[r.k] || []; };
  const L = await get(), n = r.n || s.n, nm = f=>f && (f.properties ? f.properties.name : f.nm || f.n2 || f.n), hit = f=>f && (nm(f) === n || f.n === n); let f = L[r.i]; if(!hit(f)) f = L.find(hit) || null; return f && f.properties ? f.properties : f;
}

// ── 畫在地圖上 ─────────────────────────────
map.createPane('plPane').style.zIndex = 621;      // 據點、定位、選取框共用
const M = new Map(); let G = null, box = null, _q = 0, open_ = null, names = false;
const main = (s, on)=>s.r.find(r=>on.has(r.k)) || s.r[0];
function html(s, on, d){
  const m = main(s, on), seen = new Set([m.k]), o = s.r.filter(r=>!seen.has(r.k) && seen.add(r.k)), hz = m.k === 'shelter' && m.x ? HZ.filter(h=>m.x[0] & h[0]) : [];
  return glyph(m.k, d, {n:m.n || s.n, c:s.col}, m) + (o.length ? `<span class="pl-o">${o.slice(0, 3).map(r=>glyph(r.k, 15, {n:r.n || s.n}, r)).join('')}${o.length > 3 ? '<i>…</i>' : ''}</span>` : '') + (hz.length && d >= 30 ? `<span class="pl-h">${hz.map(h=>`<i style="background:${h[2]}">${h[1]}</i>`).join('')}</span>` : '') + (s.z ? '<b class="pl-z" title="在坡地災害影響範圍內">!</b>' : '') + (names ? `<em>${esc(short(s.n))}</em>` : '');
}
const short = n=>{ n = n.replace(/^.{2}[縣市]政府|^(市|縣|國)立|^.{2}[縣市](私立)?/, '').replace(/[（(].*$/, ''); return n.length > 12 ? n.slice(0, 11) + '…' : n; };
function render(){
  const on = new Set(kinds()); if(!on.size){ clear(); return; }
  const need = [...on].some(k=>!SHOP.includes(k)); if(need && !P){ load().then(()=>{ render(); _renderOverlayLegend(); }).catch(e=>{ console.warn('據點', e.message); if(!bad){ bad = true; _setOverlayMsg('據點資料準備中，稍後再開一次'); setTimeout(()=>_setOverlayMsg(''), 6000); } }); }
  if(!G) G = L.layerGroup().addTo(map); const z = Math.round(map.getZoom()), vb = map.getBounds().pad(.12), big = PHONE() || COARSE, d = (big ? 34 : 28) - (z < 9 ? 4 : 0), WW = 256 * 2 ** z, cell = z >= 19 ? 0 : z >= 16 ? d * .8 : z >= 13 ? d * 1.25 : d * (PHONE() ? 2.1 : 1.7); box = vb;
  const seen = new Set(), C = new Map(); let n = 0;
  for(const k of on) for(const s of list(k)){ if(seen.has(s.i)) continue; seen.add(s.i); if(s.c[1] < vb.getSouth() || s.c[1] > vb.getNorth() || s.c[0] < vb.getWest() || s.c[0] > vb.getEast()) continue; const x = lng2x(s.c[0]) * WW, y = lat2y(s.c[1]) * WW, q = cell ? `${Math.floor(x / cell)}/${Math.floor(y / cell)}` : s.i, a = C.get(q); a ? a.push(s) : C.set(q, [s]); n++; }
  //  相鄰兩格的圖示靠太近時併成一個，畫面上不會有兩個疊在一起
  const A = [...C.values()].map(a=>({a, x:a.reduce((t, s)=>t + lng2x(s.c[0]), 0) / a.length * WW, y:a.reduce((t, s)=>t + lat2y(s.c[1]), 0) / a.length * WW})).sort((p, q)=>q.a.length - p.a.length || p.x - q.x), Q = [], gd = new Map(), gs = d * .92, gk = (x, y)=>`${Math.floor(x / gs)}/${Math.floor(y / gs)}`;
  for(const o of A){ let hit = null; if(cell) for(let i = -1; i < 2 && !hit; i++) for(let j = -1; j < 2 && !hit; j++) hit = (gd.get(gk(o.x + i * gs, o.y + j * gs)) || []).find(p=>Math.hypot(p.x - o.x, p.y - o.y) < gs) || null; if(hit) hit.a.push(...o.a); else{ Q.push(o); const k = gk(o.x, o.y); (gd.get(k) || gd.set(k, []).get(k)).push(o); } }
  const nm = z >= 16 && Q.length <= 60; if(nm !== names){ names = nm; M.forEach(m=>G.removeLayer(m)); M.clear(); }
  const keep = new Set(), sg = [...on].join(); for(const {a, x, y} of Q){
    const one = a.length === 1, key = one ? `s${a[0].i}|${sg}|${d}` : `c${a.length}|${Math.round(x)}|${Math.round(y)}|${z}|${sg}`; keep.add(key); if(M.has(key)) continue;
    const ll = one ? [a[0].c[1], a[0].c[0]] : [Math.atan(Math.sinh(Math.PI * (1 - 2 * y / WW))) * 180 / Math.PI, x / WW * 360 - 180]; let h, w = d;
    if(one) h = html(a[0], on, d); else{ const c = {}; for(const s of a){ const k = main(s, on); c[k.k] = c[k.k] || [0, s, k]; c[k.k][0]++; } const t = Object.entries(c).sort((p, q)=>q[1][0] - p[1][0])[0]; h = glyph(t[0], d, {n:t[1][1].n}, on.size === 1 && t[0] === 'shelter' ? {x:[5, 0, 1]} : t[1][2]) + `<b class="pl-n">${a.length > 999 ? Math.round(a.length / 100) / 10 + 'k' : a.length}</b>`; }
    const m = L.marker(ll, {pane:'plPane', keyboard:true, title:'', alt:one ? a[0].n : `${a.length} 處`, icon:L.divIcon({className:'pl' + (one ? '' : ' pl-c') + (one && a[0].z ? ' pl-rz' : ''), html:h, iconSize:[w, w], iconAnchor:[w / 2, w / 2]}), riseOnHover:true}); m.s = a;
    if(!COARSE) m.bindTooltip(()=>tip(a), {direction:'top', offset:[0, -d / 2], className:'pl-tip', opacity:.96}); m.on('click', e=>{ L.DomEvent.stop(e); Places.at = Date.now(); a.length === 1 ? open(a[0], true) : spread(a); }); M.set(key, m); G.addLayer(m); }
  for(const [k, m] of M) if(!keep.has(k)){ G.removeLayer(m); M.delete(k); } houses();
}
function clear(){ if(G){ M.forEach(m=>G.removeLayer(m)); M.clear(); map.removeLayer(G); G = null; } houses(); }
const roles = s=>[...new Set(s.r.map(r=>K[r.k][0]))].join('、');
const tip = a=>a.length === 1 ? `<b>${esc(a[0].n)}</b><br>${roles(a[0])}<br><span style="color:#64748b">點一下看完整資料</span>` : `<b>這裡有 ${a.length} 處</b><br>${a.length > 6 ? kindN(a) : a.map(s=>esc(short(s.n))).join('<br>')}<br><span style="color:#64748b">點一下放大</span>`;
const kindN = a=>{ const on = kinds(), c = on.map(k=>[K[k][0], a.filter(s=>s.r.some(r=>r.k === k)).length]).filter(x=>x[1]).sort((p, q)=>q[1] - p[1]); return c.map(x=>`${x[0]} ${x[1].toLocaleString()}`).join('<br>'); };
//  一群：放大到分得開；同一個位置分不開的，列清單讓人選
function spread(a){
  const b = L.latLngBounds(a.map(s=>[s.c[1], s.c[0]])), z = map.getZoom(), c = b.getCenter(), wide = Math.max(...a.map(s=>km(s.c, [c.lng, c.lat]))); if(z < 18 && wide > .012){ map.flyTo ? map.fitBounds(b.pad(.25), {maxZoom:Math.min(19, z + (a.length > 30 ? 2 : 4))}) : 0; return; }
  card(`<div class="pc-t"><b>這裡有 ${a.length} 處</b></div>` + a.map((s, i)=>`<button class="pc-l" data-i="${i}">${glyph(s.r[0].k, 22, {n:s.n}, s.r[0])}<span>${esc(s.n)}<small>${roles(s)}</small></span></button>`).join(''), [c.lat, c.lng], el=>el.querySelectorAll('[data-i]').forEach(b=>b.onclick = ()=>open(a[+b.dataset.i])));
}

// ── 卡片：桌機是地圖上的視窗，手機是從下方拉起的面板；都要按 × 或再點一次才關 ───────
const px = k=>parseFloat(getComputedStyle(document.body).getPropertyValue(k)) || 0;
let pop = null, sheet = null, ring = null, cardKey = '';
function closeCard(){ cardKey = ''; if(pop){ const p = pop; pop = null; map.closePopup(p); } if(sheet) sheet.classList.remove('on'); if(ring){ map.removeLayer(ring); ring = null; } map.getContainer().classList.remove('has-pin'); }
function card(h, ll, ready, key){
  if(key && key === cardKey){ closeCard(); return null; } closeCard(); cardKey = key || h; const el = document.createElement('div'); el.className = 'pc'; el.innerHTML = h; links(el, ll);
  const dk = !PHONE() && document.body.classList.contains('is3d');      // 3D 的畫面不能為了視窗平移，卡片固定放在右側
  if(PHONE() || dk){
    if(!sheet){ sheet = document.createElement('div'); sheet.id = 'pl-sheet'; sheet.setAttribute('role', 'dialog'); sheet.innerHTML = '<button class="pc-x" aria-label="關閉">×</button><div class="pc-b"></div>'; document.body.appendChild(sheet); sheet.querySelector('.pc-x').onclick = closeCard; }
    const b = sheet.querySelector('.pc-b'); b.replaceChildren(el); b.scrollTop = 0; sheet.classList.toggle('dock', dk); sheet.classList.add('on'); mark(ll); if(ll && dk) setTimeout(()=>{ const q = Flow.view().to(lng2x(ll.lng ?? ll[1]), lat2y(ll.lat ?? ll[0])), r = sheet.getBoundingClientRect(); if(q && q[0] > r.left - 40 && window.View3D && View3D.gl) View3D.gl.panBy([q[0] - r.left + 160, 0], {duration:500}); }, 60); if(ll && !dk) setTimeout(()=>{ if(!sheet.classList.contains('on')) return; const p = map.latLngToContainerPoint(ll), H = map.getSize().y - sheet.offsetHeight + 50; if(p.y > H - 40) map.panBy([0, p.y - H * .55], {animate:true}); }, 60);
  }else{ const s = map.getSize(); pop = L.popup({className:'pin-tip', minWidth:200, maxWidth:Math.min(380, s.x - 60), maxHeight:Math.max(180, Math.round(s.y * .62)), autoPanPaddingTopLeft:[px('--L') + 60, 70], autoPanPaddingBottomRight:[px('--R') + 14, px('--D') + 16], closeOnClick:false, autoClose:true}).setLatLng(ll).setContent(el); pop.on('remove', ()=>{ if(pop){ pop = null; cardKey = ''; } map.getContainer().classList.remove('has-pin'); }); pop.openOn(map); }
  map.getContainer().classList.add('has-pin'); if(ready) ready(el); return el;
}
function mark(ll){ if(ring) map.removeLayer(ring); ring = ll ? L.marker(ll, {pane:'plPane', interactive:false, keyboard:false, icon:L.divIcon({className:'pl-ring', iconSize:[46, 46]})}).addTo(map) : null; }
//  電話、網址、地址變成可以直接用的連結。名冊的電話常被試算表吃掉開頭的 0，補回來
const tel = t=>{ let n = t.replace(/(#|轉|分機|\*).*$/, '').replace(/\D/g, ''); if(n[0] !== '0' && n.length >= 8 && n.length <= 9) n = '0' + n; return n; };
const telTxt = t=>/^\d{8,9}$/.test(t) && t[0] !== '0' ? '0' + t : t;
function links(el, ll){
  const URLR = /(https?:\/\/[^\s<>）)」，、]+|www\.[^\s<>）)」，、]+)/, TEL = /(\(?0\d{1,3}\)?[-\s]?\d{3,4}[-\s]?\d{3,4}|\b[2-9]\d{7,8}\b)((?:\s*(?:#|轉|分機|\*)\s*\d+)?)/, w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), N = []; while(w.nextNode()) N.push(w.currentNode);
  for(const t of N){ if(t.parentElement.closest('a,button')) continue; const q = t.previousSibling || (/^(SPAN|B|I|EM|TD)$/.test(t.parentElement.tagName) ? t.parentElement.previousSibling : null), lab = q && q.textContent || '', isT = /電話|手機/.test(lab) || /^電話/.test(t.data), R = isT ? TEL : URLR; let s = t.data, m, f = null;
    while((m = R.exec(s))){ f = f || document.createDocumentFragment(); f.append(s.slice(0, m.index)); const a = document.createElement('a'); if(isT){ a.href = 'tel:' + tel(m[0]); a.textContent = telTxt(m[1]) + (m[2] || ''); }else{ a.href = /^http/.test(m[0]) ? m[0] : 'http://' + m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = m[0].replace(/^https?:\/\//, '').replace(/\/$/, ''); } f.append(a); s = s.slice(m.index + m[0].length); } if(f){ f.append(s); t.replaceWith(f); } }
}
async function copy(b, el){ const t = [...el.querySelectorAll('.pc-t,.pc-w,.pc-s')].map(e=>e.innerText.trim()).join('\n'); let ok = true; try{ await navigator.clipboard.writeText(t); }catch(e){ const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); ok = document.execCommand('copy'); a.remove(); } b.textContent = ok ? '已複製' : '請長按選取'; setTimeout(()=>{ b.textContent = '複製'; }, 1500); }
const nav = c=>`https://www.google.com/maps/dir/?api=1&destination=${c[1].toFixed(6)},${c[0].toFixed(6)}`;
const row = (a, b)=>b ? `<div><span class="lb">${a}</span>　${b}</div>` : '';
const DEEP = l=>_depthTxt(+l), flood = fl=>{ if(!fl || fl === '0000') return ''; const i = [...fl].findIndex(c=>c !== '0'); return `24 小時下 ${[200, 350, 500, 650][i]} 毫米，周圍會淹 ${DEEP(fl[i])}${fl[3] !== fl[i] ? `；650 毫米時 ${DEEP(fl[3])}` : ''}`; };
function shelterRows(p){
  const h = Array.isArray(p.haz) ? p.haz : [], yn = v=>v === '是' ? '可以' : v === '否' ? '不行' : '沒寫';
  return row('適用災害', h.length ? h.join('、') : '名冊沒寫') + row('可收容', p.cap != null ? `<b>${p.cap.toLocaleString()}</b> 人` : '') + row('服務村里', p.cvil) + row('地址', p.addr) + row('室內／室外', `${yn(p.ind)}／${yn(p.out)}`) + row('適合避難弱者', yn(p.weak)) + (p.mv ? row('位置', `名冊的座標偏了 ${p.mv} 公里，已改用學校的位置`) : '') + (p.chk ? '<div class="pc-w">縣市政府的名單裡找不到這處，使用前先確認</div>' : '') + `<div class="src">資料：${p.src ? `${esc(p.cty)}政府名單` : '內政部消防署'}</div>`;
}
//  各類別沿用原本的內容（_facTip、_trPointTip），標題和共同的淹水、坡災資訊放在卡片最上面，不重複
const strip = (h, tw)=>h.replace(/<div><span[^>]*>位置<\/span>\s*([^<]*)<\/div>/g, (m, v)=>v.trim() === tw ? '' : m).replace(/^<div style="font-weight:700;margin-bottom:2px">.*?<\/div>/, '').replace(/<div style="color:#(c2410c|1a57ab);font-weight:600">.*?<\/div>/g, '');
async function open(s, tog){
  const key = 's' + s.i; if(tog && cardKey === key){ closeCard(); return; } const ks = [...new Set(s.r.map(r=>r.k))], fl = flood(s.fl), dz = s.r.find(r=>r.k === 'shelter' && r.x && r.x[3]);
  const h = `<div class="pc-t">${glyph(s.r[0].k, 30, {n:s.n, c:s.col}, s.r[0])}<div><b>${esc(s.n)}</b><small>${esc(s.tw)}　${ks.map(k=>K[k][0]).join('、')}</small></div></div>`
    + (s.z ? `<div class="pc-w slope">${_zoneTxt(s.z)}${ks.includes('shelter') ? '，坡地災害時不要用這裡' : ''}</div>` : '') + (fl ? `<div class="pc-w wet">${fl}</div>` : '') + (dz ? `<div class="pc-w">座標和登記的村里差 ${dz.x[3]} 公里，前往前先確認位置</div>` : '')
    + s.r.map((r, i)=>`<div class="pc-s" data-r="${i}">${s.r.length > 1 ? `<div class="pc-h">${glyph(r.k, 18, {n:r.n || s.n}, r)}${K[r.k][0]}${r.n ? `<small>${esc(r.n)}</small>` : ''}</div>` : ''}<div class="pc-d">讀取中…</div></div>`).join('')
    + `<div class="pc-a"><a href="${nav(s.c)}" target="_blank" rel="noopener noreferrer">導航</a><button data-a="copy">複製</button>${map.getZoom() < 17 ? '<button data-a="zoom">放大看</button>' : document.body.classList.contains('is3d') || typeof can3d === 'function' && !can3d() ? '' : '<button data-a="zoom">看 3D</button>'}${s.tw ? '<button data-a="town">看這個鄉鎮市區</button>' : ''}</div>`;
  const el = card(h, [s.c[1], s.c[0]], null, key); if(!el) return; open_ = s; if(ring){ ring._v3h = s.h || 0; if(![...M.values()].some(m=>m.s.length === 1 && m.s[0] === s)) ring.setIcon(L.divIcon({className:'pl-ring pl-ri', iconSize:[46, 46], html:glyph(s.r[0].k, 28, {n:s.n, c:s.col}, s.r[0])})); }      /* 那一類沒有打開時，也看得出是什麼 */
  el.querySelector('[data-a=copy]').onclick = e=>copy(e.target, el); const zb = el.querySelector('[data-a=zoom]'); if(zb) zb.onclick = ()=>{ if(map.getZoom() >= 17){ closeCard(); toggle3d(true); }else map.setView([s.c[1], s.c[0]], 18); }; const t = el.querySelector('[data-a=town]'); if(t) t.onclick = ()=>{ if(PHONE()) closeCard(); const q = TOWNSHIPS.find(x=>x.county + x.township === s.tw); if(q){ selected = q; try{ renderLayer(); updateInfo(q); }catch(e){} } };
  await Promise.all(s.r.map(async(r, i)=>{ const d = el.querySelector(`[data-r="${i}"] .pc-d`); try{ if(r.k === 'iso' || r.k === 'tribe') await Promise.all([_rrLoad(), _loadDebrisGeo(), _loadLsGeo()]).catch(()=>0); const f = await raw(s, r); d.innerHTML = !f ? '名冊已更新，找不到這一筆' : r.k === 'shelter' ? shelterRows(f) : TRK.includes(r.k) ? strip(_trPointTip(r.k, f, (_tr.data && _tr.data.line_color) || {}), s.tw) : strip(_facTip(r.k, f), s.tw); links(d, [s.c[1], s.c[0]]); }catch(e){ d.textContent = '這一段讀不到，稍後再點一次'; console.warn('據點', e.message); } })); if(pop && pop.isOpen()) pop.update();
}

// ── 對到建物 ───────────────────────────────
const D14 = new Map(), tileOf = c=>[Math.floor(lng2x(c[0]) * 16384), Math.floor(lat2y(c[1]) * 16384)]; let HB = [], hl = null, _hn = 0;
const tile = (x, y)=>{ const k = x + '/' + y; if(!D14.has(k)){ D14.set(k, Impact.tile(x, y, false).then(A=>A.map(r=>r.D)).catch(()=>[])); if(D14.size > 40) D14.delete(D14.keys().next().value); } return D14.get(k); };
const inR = (x, y, r)=>{ let c = false; for(let i = 0, j = r.length - 1; i < r.length; j = i++) if((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
const edge = (x, y, r)=>{ let b = 1e9; for(let i = 0, j = r.length - 1; i < r.length; j = i++){ const dx = r[i][0] - r[j][0], dy = r[i][1] - r[j][1], t = Math.max(0, Math.min(1, ((x - r[j][0]) * dx + (y - r[j][1]) * dy) / (dx * dx + dy * dy || 1))); b = Math.min(b, Math.hypot(x - r[j][0] - t * dx, y - r[j][1] - t * dy)); } return b; };
//  這一塊圖磚裡所有建物的外框（經緯度）
function polys(D, x, y){ if(D._p) return D._p; const f = (X, Y)=>[(x + X / 8192) / 16384 * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + Y / 8192) / 16384))) * 180 / Math.PI], O = []; for(let i = 0; i < D.n; i++){ const r = []; for(let j = D.at[i]; j < D.at[i + 1]; j++) r.push(f(D.xy[2 * j], D.xy[2 * j + 1])); let a = 999, b = 99, c = -999, d = -99; for(const p of r){ a = Math.min(a, p[0]); c = Math.max(c, p[0]); b = Math.min(b, p[1]); d = Math.max(d, p[1]); } O.push({r, b:[a, b, c, d], h:D.h[i] / 2, lv:D.lv[i], base:D.base[i] / 2}); } return D._p = O; }
async function houses(){
  const n = ++_hn, off = !G || map.getZoom() < 15.5 || document.body.classList.contains('imp-on'); if(off){ if(HB.length || hl){ HB = []; paintH(); } return; }
  try{ await _lib('impact.js'); await Impact.base(); }catch(e){ return; } const S0 = [...M.values()].flatMap(m=>m.s).filter(s=>!s.r.every(r=>['iso', 'tribe', 'camp', 'gw', 'heli', 'port'].includes(r.k))).slice(0, 220), O = [], used = new Set(); if(n !== _hn) return;
  if(S0.some(s=>s.r.some(r=>r.k === 'school')) && !_fac.school) try{ _fac.school = await J('schools.json', '學校圖資'); }catch(e){}
  const on = new Set(kinds()); for(const s of S0){ const [x, y] = tileOf(s.c), sc = s.r.find(r=>r.k === 'school'), F = sc && _fac.school && _fac.school.feats[sc.i], m = main(s, on), col = m.k === 'school' ? '#2f5fd0' : m.k === 'shelter' ? shc(m.x) : s.col || K[m.k][1]; let any = 0;
    const T = [[x, y]]; if(F) for(const p of F.p) for(const q of [p[0][0], p[0][p[0].length >> 1]]){ const t = tileOf(q); if(!T.some(u=>u[0] === t[0] && u[1] === t[1])) T.push(t); }
    let best = null; for(const [tx, ty] of T) for(const D of await tile(tx, ty)) for(const [i, b] of polys(D, tx, ty).entries()){ const id = `${tx}/${ty}/${i}/${D.n}`;
      if(F){ const c = [(b.b[0] + b.b[2]) / 2, (b.b[1] + b.b[3]) / 2]; if(F.p.some(p=>inR(c[0], c[1], p[0])) && !used.has(id)){ used.add(id); O.push({s, col, ...b}); any = Math.max(any, b.h); } }
      if(s.c[0] < b.b[0] - 2e-4 || s.c[0] > b.b[2] + 2e-4 || s.c[1] < b.b[1] - 2e-4 || s.c[1] > b.b[3] + 2e-4) continue; const d = inR(s.c[0], s.c[1], b.r) ? 0 : edge(s.c[0], s.c[1], b.r) * 105e3; if(d <= 15 && (!best || d < best.d)) best = {d, id, b}; }
    if(best && !F && !used.has(best.id)){ used.add(best.id); O.push({s, col, ...best.b}); } s.h = Math.max(any, best ? best.b.h : 0); if(n !== _hn) return; }      // 門牌定位常落在門口的馬路上：15 公尺內最近的那一棟算是它
  HB = O; paintH(); if(window.View3D && View3D.V.on) M.forEach(m=>{ m._v3h = m.s.length === 1 ? m.s[0].h || 0 : 0; if(m._v3p) m._v3p.t = -1e9; });
}
function paintH(){
  if(hl){ map.removeLayer(hl); hl = null; } if(window.View3D && View3D.named) View3D.named(HB); if(!HB.length) return; if(!map.getPane('plBld')){ map.createPane('plBld'); map.getPane('plBld').style.zIndex = 611; } const rd = L.svg({pane:'plBld', padding:.2}); hl = L.layerGroup();
  for(const b of HB) L.polygon(b.r.map(p=>[p[1], p[0]]), {renderer:rd, pane:'plBld', color:b.col, weight:2.2, fillColor:b.col, fillOpacity:.42, no3d:true}).on('click', e=>{ L.DomEvent.stop(e); Places.at = Date.now(); open(b.s, true); }).addTo(hl); hl.addTo(map);
}
//  3D 點到建物：有名字的開據點卡片，沒有名字的寫高度與會不會淹
async function house(ll){
  const c = [ll.lng, ll.lat], [x, y] = tileOf(c); try{ await _lib('impact.js'); await Impact.base(); }catch(e){ return false; }
  for(const D of await tile(x, y)) for(const b of polys(D, x, y)){ if(c[0] < b.b[0] || c[0] > b.b[2] || c[1] < b.b[1] || c[1] > b.b[3] || !inR(c[0], c[1], b.r)) continue; const k = HB.find(q=>q.r === b.r); if(k){ open(k.s, true); return true; } const g = Impact.dig(b.lv).join('');
    card(`<div class="pc-t"><div><b>${b.h ? `估計 ${Impact.floors(b.h * 2)} 層，高約 ${b.h < 10 ? b.h.toFixed(1) : Math.round(b.h)} 公尺` : '沒有高度資料'}</b><small>這一棟沒有登記的公共設施</small></div></div>${flood(g) ? `<div class="pc-w wet">${flood(g)}</div>` : '<div class="pc-s">四種模擬雨量下，周圍水深都不到 0.3 公尺</div>'}<div class="pc-a"><a href="${nav(c)}" target="_blank" rel="noopener noreferrer">導航</a></div>`, [ll.lat, ll.lng], null, 'b' + b.b.join()); return true; } return false;
}

// ── 我的位置與附近 ───────────────────────────
//  原圖只取需要的那一塊（HTTP Range）；伺服器不支援時整份載入
const idx = {}; async function depth4(c){
  const V = ['24h200', '24h350', '24h500', '24h650'], S = 256 * 2 ** 14, X = Math.floor(lng2x(c[0]) * S), Y = Math.floor(lat2y(c[1]) * S), k = `14/${X >> 8}/${Y >> 8}`; let o = '', top = 0;
  for(const v of V){ const u = `flood/${v}d.bin`, H = idx[v] || (idx[v] = (async()=>{ let r = await fetch(u, {headers:{Range:'bytes=0-131071'}}); if(!r.ok) throw new Error('HTTP ' + r.status); let b = await r.arrayBuffer(); const full = r.status === 200, n = new DataView(b).getUint32(0, true); if(!full && n + 4 > b.byteLength) b = await (await fetch(u, {headers:{Range:`bytes=0-${n + 3}`}})).arrayBuffer(); return {t:JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))).t, o:n + 4, b:full ? b : null}; })().catch(e=>{ delete idx[v]; throw e; })), h = await H, q = h.t[k]; let m = 0;
    if(q){ const a = h.o + q[0], bin = h.b ? new Uint8Array(h.b, a, q[1]) : new Uint8Array(await (await fetch(u, {headers:{Range:`bytes=${a}-${a + q[1] - 1}`}})).arrayBuffer()), im = await createImageBitmap(new Blob([bin], {type:'image/webp'})), cv = document.createElement('canvas'); cv.width = cv.height = 256; const g = cv.getContext('2d', {willReadFrequently:true}); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, 256, 256).data; for(let j = -3; j < 4; j++) for(let i = -3; i < 4; i++){ const x = (X & 255) + i, y = (Y & 255) + j; if(x < 0 || y < 0 || x > 255 || y > 255 || i * i + j * j > 9) continue; const p = (y * 256 + x) * 4; if(d[p + 3]) m = Math.max(m, d[p] > 154 ? 1 : d[p] > 92 ? 2 : d[p] > 43 ? 3 : d[p] > 18 ? 4 : 5); } }
    top = Math.max(top, m); o += top; } return o;
}
const VL = {}; async function village(c, t){ const I = (await J('villages/index.json', '村里')).counties[t.county]; if(!I) return ''; const V = await J('villages/' + I.file, '村里'), f = V.feats.find(f=>f.t === t.township && f.p.some(p=>inR(c[0], c[1], p[0]))); return f ? f.v : ''; }
const DIR8 = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'], dir = (a, b)=>DIR8[(Math.round(Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) / Math.PI * 4) + 8) % 8], dist = d=>d < 1 ? `${Math.round(d * 100) * 10 || 10} 公尺` : `${d.toFixed(1)} 公里`;
//  最近的 n 處。收容所只算適用水災或土石流、位置確定的；會淹或在影響範圍內的另外標明
function near(c, k, n, ok){ return (by[k] || []).map(s=>[km(c, s.c), s]).filter(x=>x[0] < 40 && (!ok || ok(x[1]))).sort((a, b)=>a[0] - b[0]).slice(0, n).map(([d, s])=>({d, s, dir:dir(c, s.c)})); }
const rainShelter = s=>s.r.some(r=>r.k === 'shelter' && r.x && r.x[0] & 5 && r.x[2] & 1 && !r.x[3]), dry = s=>!s.z && (!s.fl || s.fl[2] === '0');
async function around(c){      // c＝[經度, 緯度] → 這個位置的在地資訊（卡片與 FORMOSA 說共用）
  await load(); const t = _townAtLatLng(c[1], c[0]); if(!t) return null; const [v, fl, geo] = await Promise.all([village(c, t).catch(()=>''), depth4(c).catch(()=>null), J('impact_geo.json', '影響範圍').catch(()=>null)]), z = []; if(geo) for(const q of ['df', 'la']) for(const [k, R] of Object.entries(geo[q])) if(R.some(r=>inR(c[0], c[1], r))) z.push(k);
  const A = near(c, 'shelter', 8, rainShelter); return {c, t, v, fl, z, safe:A.filter(x=>dry(x.s)).slice(0, 3), any:A.slice(0, 1), hosp:near(c, 'hosp', 1)[0], fire:near(c, 'fire', 1)[0], police:near(c, 'police', 1)[0]};
}
const line = (k, x)=>x ? `<button class="pc-l" data-s="${x.s.i}">${glyph(k, 24, {n:x.s.n}, x.s.r.find(r=>r.k === k))}<span>${esc(x.s.n)}<small>${x.dir}方 ${dist(x.d)}${k === 'shelter' ? `，可收容 ${((x.s.r.find(r=>r.k === k).x || [])[1] || 0).toLocaleString()} 人` : ''}</small></span></button>` : '';
async function nearCard(c, title, acc){
  const el0 = card(`<div class="pc-t"><b>${title}</b></div><div class="pc-s">查附近的資料…</div>`, [c[1], c[0]]), a = (await Promise.all([around(c).catch(e=>(console.warn('附近', e.message), null)), window.Ahead && Ahead.load()]))[0]; if(!el0 || !el0.isConnected) return; if(!a){ el0.lastChild.textContent = '這個位置不在臺灣的鄉鎮市區範圍內，或資料暫時讀不到。'; return; }
  const nm = a.t.county + a.t.township, e = window.Ahead && Ahead.etr(a.t), r = window.Ahead && Ahead.rain(nm), h = `<div class="pc-t"><div><b>${title}</b><small>${nm}${a.v}${acc ? `　誤差約 ${acc < 1000 ? Math.round(acc) + ' 公尺' : (acc / 1000).toFixed(1) + ' 公里'}` : ''}</small></div></div>`
    + (a.z.length ? `<div class="pc-w slope">${_zoneTxt(a.z)}</div>` : '') + (a.fl && a.fl !== '0000' ? `<div class="pc-w wet">${flood(a.fl)}</div>` : '') + (!a.z.length && a.fl === '0000' ? '<div class="pc-s">不在土石流、大規模崩塌影響範圍內；24 小時下 650 毫米的模擬，周圍也不到 0.3 公尺</div>' : a.fl == null ? '<div class="pc-s">淹水圖資暫時讀不到</div>' : '')
    + (window.Ahead ? `<div class="pc-s">${row(Ahead.label(), `24 小時雨量最多約 ${r == null ? '—' : r < 10 ? '不到 10' : Math.round(r / 5) * 5} 毫米`)}${e ? row('ETR2%', `${Math.round(e[0])}–${Math.round(e[2])}%`) : ''}</div>` : '')
    + `<div class="pc-h">最近、不淹水也不在坡災影響範圍的收容所</div>${a.safe.map(x=>line('shelter', x)).join('') || '<div class="pc-s">40 公里內沒有</div>'}<div class="pc-h">最近的救護與治安單位</div>${line('hosp', a.hosp)}${line('fire', a.fire)}${line('police', a.police)}<div class="src">距離是直線距離。收容所要等公所開設才能進去，出發前先問公所。</div><div class="pc-a"><a href="${nav(c)}" target="_blank" rel="noopener noreferrer">導航</a><button data-a="copy">複製</button><button data-a="ask">問 FORMOSA</button></div>`;
  const el = card(h, [c[1], c[0]]); if(!el) return; el.querySelectorAll('[data-s]').forEach(b=>b.onclick = ()=>{ const s = P.s[+b.dataset.s]; map.setView([s.c[1], s.c[0]], 17); open(s); }); el.querySelector('[data-a=copy]').onclick = e=>copy(e.target, el); el.querySelector('[data-a=ask]').onclick = ()=>{ closeCard(); if(!$('ask').classList.contains('on')) askToggle(); askSend('我這裡安全嗎'); };
}
let me = null, here = null;
const pos = ()=>new Promise((ok, no)=>navigator.geolocation ? navigator.geolocation.getCurrentPosition(p=>ok(here = {c:[p.coords.longitude, p.coords.latitude], acc:p.coords.accuracy, at:Date.now()}), e=>no(e.code === 1 ? '沒有開放定位權限。到瀏覽器的網站設定允許「位置」就能用。' : e.code === 3 ? '定位逾時，移到窗邊或戶外再試一次。' : '這台裝置現在定位不到。'), {enableHighAccuracy:true, timeout:15000, maximumAge:60000}) : no('這個瀏覽器不支援定位。'));
async function locate(){
  const b = $('pl-loc'); if(b) b.classList.add('busy'); try{ const p = await pos(); if(me) map.removeLayer(me); const ll = [p.c[1], p.c[0]]; me = L.layerGroup([L.circle(ll, {radius:Math.min(p.acc, 5000), color:'#1d7ff0', weight:1.200, fillColor:'#1d7ff0', fillOpacity:.13, interactive:false}), L.marker(ll, {pane:'plPane', keyboard:false, icon:L.divIcon({className:'pl-me', iconSize:[22, 22]})}).on('click', e=>{ L.DomEvent.stop(e); Places.at = Date.now(); nearCard(p.c, '我的位置', p.acc); })]).addTo(map); map.setView(ll, p.acc > 2000 ? 12 : 16); if(b) b.classList.add('on'); await nearCard(p.c, '我的位置', p.acc); }
  catch(m){ const t = typeof m === 'string' ? m : '定位失敗，稍後再試一次。'; if(typeof m !== 'string') console.warn('定位', m); card(`<div class="pc-t"><b>我的位置</b></div><div class="pc-s">${t}</div>`, map.getCenter()); }finally{ if(b) b.classList.remove('busy'); }
}
//  地標查詢：名稱完全相同 → 開頭相同 → 包含；同名的都列出來讓人選
const plain = s=>String(s).replace(/台/g, '臺').replace(/[\s　（）()\-－]/g, '').replace(/國民小學/g, '國小').replace(/國民中學/g, '國中').replace(/高級中學/g, '高中').replace(/火車站|車站$/g, '站');
function find(q){ if(!P) return []; const w = plain(q); if(w.length < 2) return []; const O = []; for(const s of P.s) for(const n of [s.n, ...s.r.map(r=>r.n).filter(Boolean)]){ const p = plain(n).replace(/^.{2}[縣市]政府|^[縣市國私]立|^.{2}[縣市](私立|立)?/, ''), v = plain(n), k = v === w || p === w ? 3 : v.startsWith(w) || p.startsWith(w) ? 2 : v.includes(w) ? 1 : 0; if(k){ O.push([k, n.length, s]); break; } } return O.sort((a, b)=>b[0] - a[0] || a[1] - b[1]).map(x=>({s:x[2], exact:x[0] === 3})); }

// ── 圖例 ─────────────────────────────────
function legend(ks){ return ks.filter(isOn).map(k=>k === 'shelter' ? `<div class="pl-lg">${glyph('shelter', 17, null, {x:[5, 0, 1]})}收容所：水災、土石流</div><div class="pl-lg">${glyph('shelter', 17, null, {x:[7, 0, 1]})}水災與地震都適用</div><div class="pl-lg">${glyph('shelter', 17, null, {x:[2, 0, 1]})}只適用地震</div>` : `<div class="pl-lg">${glyph(k, 17, {n:k === 'school' ? '國小' : ''})}${K[k][0]}</div>`).join(''); }

// ── 樣式 ─────────────────────────────────
const st = document.createElement('style'); st.textContent = `
.pl{overflow:visible!important;cursor:pointer}.pl .pl-g{display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.55))}.pl:focus-visible{outline:2px solid #ffd54a;outline-offset:2px;border-radius:6px}.pl::before{content:"";position:absolute;inset:-6px}
.pl-o{position:absolute;left:50%;top:calc(100% - 5px);transform:translateX(-50%);display:flex;gap:1px;white-space:nowrap}.pl-o i{font-style:normal;color:#fff;font-size:11px;line-height:12px;text-shadow:0 0 3px #000}.pl-h{position:absolute;left:50%;bottom:calc(100% - 5px);transform:translateX(-50%);display:flex;gap:1px}.pl-h i{font:700 9px/13px "Noto Sans TC",sans-serif;width:13px;height:13px;border-radius:50%;color:#fff;text-align:center;border:1px solid #fff}
.pl-n{position:absolute;right:-9px;top:-8px;min-width:18px;padding:0 4px;height:18px;border-radius:9px;background:#0b1d2c;color:#fff;border:1.500px solid #fff;font:700 11px/15px system-ui,sans-serif;text-align:center;box-sizing:border-box}.pl-z{position:absolute;left:-6px;top:-6px;width:15px;height:15px;border-radius:50%;background:#e8432e;color:#fff;border:1.500px solid #fff;font:800 11px/12px system-ui,sans-serif;text-align:center;box-sizing:border-box}
.pl em{position:absolute;left:50%;top:calc(100% + 9px);transform:translateX(-50%);font:600 12px/1.2 "Noto Sans TC",sans-serif;color:#0b1d2c;white-space:nowrap;text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 2px #fff,0 0 2px #fff}.pl em:only-of-type{pointer-events:none}
.is3d .pl::after{content:"";position:absolute;left:50%;top:100%;width:2px;height:16px;margin-left:-1px;background:#fff;box-shadow:0 0 2px #000}.is3d .plPane-dummy{display:none}
.leaflet-tooltip.pl-tip{font-size:13px}.pl-ring{border-radius:50%;border:3px solid #ffd54a;box-shadow:0 0 0 2px rgba(11,29,44,.8),inset 0 0 0 1px rgba(11,29,44,.6);box-sizing:border-box}
.pl-me{border-radius:50%;background:#1d7ff0;border:3px solid #fff;box-shadow:0 0 0 2px rgba(29,127,240,.55),0 1px 6px rgba(0,0,0,.5);box-sizing:border-box}
.pl-lg{display:flex;align-items:center;gap:6px;margin:2px 0}
.pin-tip .leaflet-popup-content-wrapper{border-radius:10px!important}.pin-tip .leaflet-popup-content{margin:11px 14px 11px 13px!important;font-size:13px!important}.pin-tip a.leaflet-popup-close-button{width:30px!important;height:30px!important;font-size:21px!important;line-height:28px!important}
.pc{color:#1c2733;font-size:13px;line-height:1.6;-webkit-user-select:text;user-select:text;overflow-wrap:anywhere}.pc a{color:#0b5cad!important;text-decoration:underline;text-underline-offset:2px}.pc-t{display:flex;gap:9px;align-items:center;padding-right:24px;margin-bottom:6px}.pc-t b{font-size:15px;line-height:1.35;display:block}.pc-t small,.pc-h small,.pc-l small{display:block;font-weight:400;font-size:12px;color:#5b6b7a;line-height:1.45}.pc-t .pl-g{flex:none}
.pc-w{border-left:3px solid #c98a00;background:#fff6dc;padding:4px 8px;margin:5px 0;border-radius:0 5px 5px 0}.pc-w.slope{border-color:#c2410c;background:#ffefe6}.pc-w.wet{border-color:#1a57ab;background:#eaf3ff}.pc-s{padding:5px 0;border-top:1px solid #dde5ec}.pc-t+.pc-s{border-top:0}.pc-h{display:flex;align-items:center;gap:6px;font-weight:700;margin:6px 0 2px;flex-wrap:wrap}.pc-h small{display:inline}.pc .lb,.pc-d span[style*="8a9aaa"]{color:#5b6b7a!important}.pc .src{color:#6b7a88;font-size:12px;margin-top:3px}
.pc-a{display:flex;flex-wrap:wrap;gap:7px;border-top:1px solid #dde5ec;padding-top:9px;margin-top:5px}.pc-a a,.pc-a button{font:600 13px/1 "Noto Sans TC",sans-serif;padding:8px 12px;border-radius:7px;border:1px solid #b9c8d6;background:#f3f7fb;color:#0b3a66!important;text-decoration:none!important;cursor:pointer}.pc-a a:first-child{background:#0b5cad;border-color:#0b5cad;color:#fff!important}
.pc-l{display:flex;gap:9px;align-items:center;width:100%;text-align:left;border:0;background:none;padding:6px 2px;font:600 13px/1.4 "Noto Sans TC",sans-serif;color:#1c2733;cursor:pointer;border-radius:6px}.pc-l:hover{background:#eef4fa}.pc-l .pl-g{flex:none}
#pl-sheet{position:fixed;left:0;right:0;bottom:calc(var(--N,0px) + env(safe-area-inset-bottom));max-height:56dvh;background:#fff;border-radius:16px 16px 0 0;box-shadow:0 -6px 28px rgba(0,0,0,.45);z-index:2400;transform:translateY(calc(100% + 80px));visibility:hidden;transition:transform .22s ease,visibility .22s;display:flex;flex-direction:column}#pl-sheet.on{transform:none;visibility:visible}
#pl-sheet.dock{left:auto;right:calc(var(--R) + 58px);top:112px;bottom:auto;width:360px;max-height:calc(100dvh - var(--D) - 150px);border-radius:10px;transform:none;opacity:0;transition:opacity .15s}#pl-sheet.dock.on{opacity:1}#pl-sheet.dock .pc{font-size:13px}#pl-sheet.dock .pc-t b{font-size:15px}#pl-sheet.dock .pc small{font-size:12px}#pl-sheet.dock .pc-a a,#pl-sheet.dock .pc-a button{font-size:13px;padding:8px 12px}
#pl-sheet .pc-b{overflow-y:auto;padding:16px 16px 18px;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}#pl-sheet .pc{font-size:15px}#pl-sheet .pc-t b{font-size:17px}#pl-sheet .pc small,#pl-sheet .src{font-size:13px}#pl-sheet .pc-a a,#pl-sheet .pc-a button{font-size:15px;padding:12px 15px}#pl-sheet .pc-l{font-size:15px;padding:9px 2px}#pl-sheet .pc-x{position:absolute;right:6px;top:6px;width:44px;height:44px;border:0;background:none;font-size:26px;line-height:1;color:#45535f;z-index:1}#pl-sheet .pc-d a{display:inline-block;padding:3px 0}
.pl-ri{display:grid!important;place-items:center}
#pl-loc svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.900;stroke-linecap:round;vertical-align:-4px}#pl-loc,#pl-loc:hover,#pl-loc:focus{background:rgba(7,20,33,.92)!important;color:#e3eef8}#pl-loc.on{color:#6bc8ff!important}#pl-loc.busy svg{animation:plsp 1s linear infinite}@keyframes plsp{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){#pl-sheet{transition:none}#pl-loc.busy svg{animation:none}}
.leaflet-popup-content-wrapper{max-width:calc(100vw - 24px)}#overlay-legend{max-width:310px;white-space:normal!important}@media (max-width:1000px){#overlay-legend{max-height:30dvh;overflow-y:auto;pointer-events:auto!important}}`; document.head.appendChild(st);

// ── 接到地圖 ───────────────────────────────
const sync = ()=>{ clearTimeout(_q); _q = setTimeout(render, 30); };
map.on('moveend zoomend', ()=>{ if(!kinds().length) return; const z = Math.round(map.getZoom()); if(box && box.contains(map.getBounds()) && z === map._plz) return houses(); map._plz = z; sync(); });
const Loc = L.Control.extend({options:{position:'topleft'}, onAdd(){ const c = L.DomUtil.create('div', 'leaflet-bar leaflet-control'), a = L.DomUtil.create('a', '', c); a.id = 'pl-loc'; a.href = '#'; a.title = '我的位置'; a.setAttribute('role', 'button'); a.setAttribute('aria-label', '我的位置'); a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.500"/><circle cx="12" cy="12" r="1.600" fill="currentColor" stroke="none"/><path d="M12 2.500v3M12 18.500v3M2.500 12h3M18.500 12h3"/></svg>'; L.DomEvent.on(a, 'click', e=>{ L.DomEvent.stop(e); locate(); }); L.DomEvent.disableClickPropagation(c); return c; }}); map.addControl(new Loc());
document.addEventListener('keydown', e=>{ if(e.key === 'Escape' && cardKey) closeCard(); });
window.Places = {K, glyph, sync, render, open, close:closeCard, card, links, load, list, legend, around, near, find, locate, pos, house, houses, nearCard, flood, dist, km, dry, rainShelter, tel, at:0, get here(){ return here; }, get key(){ return cardKey; }, get data(){ return P; }, get HB(){ return HB; }, _M:M};
})();
