/* 據點：公共設施、收容所、車站等所有點位共用這一支（2D、3D、手機都是同一套）
   · 同一個地方只有一個點：學校、收容所、物資存放點是同一處時合成一筆（ask/places.json，places.py 產生），點開一張卡片看全部身分
   · 圖示依內政部《防災地圖作業手冊》附錄的分類、顏色與形狀自行繪製：收容所方形（地震綠、水災藍、複合深紅，室內是房子、室外是跑步的人），
     消防紅、警察藍、醫療藍色星形、指揮中心與救援器材黃色圓形；適用災害用「水、震、土、海」小圓標
   · 大小不隨縮放縮到看不見：圖示至少 26 像素、手機 34 像素（WCAG 2.2 目標尺寸 24 像素以上）；擠在一起的合成一個並標數字，
     放大就分開（Ellis & Dix 2007, IEEE TVCG 13, 1216 的減少重疊作法）
   · 點一下就固定：桌機在右側、手機從下方拉起，電話可以直接撥、網址是連結、文字可以選取複製；按 × 或再點一次才關
   · 任何位置都一樣：據點、我的位置、地圖上隨便一點（右鍵、長按、或按「選地點」），卡片都有「附近」與「路線」；時間由 route.js 算
   · 放大到街道時對到建物：先用 OpenStreetMap 有名稱的院區、建物外框對名字（street_data.py 的 mark.bin），對不到才用位置判斷；
     門牌定位常落在門口的馬路上，所以在 45 公尺內挑最像的那一棟（近的、量體大的優先）；學校、醫院是整個院區的建物
   · 我的位置：只在這台裝置上比對，不傳出去、不留存 */
(function(){
'use strict';
const is3 = ()=>!!(window.View3D && View3D.V.on), COARSE = matchMedia('(pointer:coarse)').matches, PHONE = ()=>matchMedia('(max-width:1000px)').matches, $ = i=>document.getElementById(i);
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
const STAIR = '<g fill="none" stroke="#ffd21f" stroke-width="2.300" stroke-linecap="round" stroke-linejoin="round"><path d="M2.500 12.500h5v3.600h4.800v3.600h9.200"/><path d="M2.500 7.500 12 2.500l9.500 5"/></g><circle cx="14.200" cy="9.200" r="2" fill="#ffd21f"/><path d="M14.200 12v5" stroke="#ffd21f" stroke-width="2.600" stroke-linecap="round"/>';      // 往下走的樓梯
const DROP = W('M12 2.500c3.900 4.900 6.500 8.300 6.500 12a6.500 6.500 0 0 1-13 0c0-3.700 2.600-7.100 6.500-12z');
//  名稱、底色、圖、外框（q 方形、o 圓形）、字色淺底時用深色邊
const K = {
  shelter:['避難收容所', '#0b78bd', HOUSE, 'q'], air:['防空避難設施', '#101c2b', STAIR, 'q', 3], eoc:['災害應變中心', '#f4d000', T('EOC', 8.500, '#1a1a1a'), 'o', 1], hosp:['醫院', '#1a35c9', '<g fill="#fff"><rect x="9.900" y="2.500" width="4.200" height="19" rx=".7"/><rect x="9.900" y="2.500" width="4.200" height="19" rx=".7" transform="rotate(60 12 12)"/><rect x="9.900" y="2.500" width="4.200" height="19" rx=".7" transform="rotate(120 12 12)"/></g>', 'q'],
  fire:['消防單位', '#d1303a', FLAME, 'q'], police:['警察機關', '#1f45c4', W('M12 2l8.500 3v6.300c0 5.200-3.600 8.900-8.500 10.700-4.900-1.800-8.500-5.500-8.500-10.700V5z') + B('M12 6.600l1.600 3.300 3.600.5-2.600 2.500.6 3.600-3.200-1.700-3.200 1.700.6-3.600-2.600-2.500 3.600-.5z'), 'q'], heli:['直升機起降場', '#0e7c86', T('H', 17), 'o'], siren:['海嘯警報臺', '#c2410c', W('M3.500 9.500v5h3.300l8 4.800V4.700l-8 4.800z') + S('M17.500 8.300a5.200 5.200 0 0 1 0 7.400', 2), 'q'],
  care:['老人福利機構', '#7a2e8e', CANE, 'q'], nurse:['護理之家', '#b3246e', BED, 'q'], disab:['身心障礙福利機構', '#163c78', WHEEL, 'q'], iso:['易成孤島地區', '#b45309', T('孤', 14), 'o'], tribe:['原住民族部落', '#8a4b1f', W('M12 3.300 2.500 12h3v8.700h13V12h3z') + B('M12 12.300l3 3-3 3-3-3z'), 'q'],
  stock:['物資存放點', '#37506b', W('M12 2.300 2.500 9v12.500h19V9z') + D('M7 12.500h10v6.300H7zM7 15.500h10M12 12.500v3', 1.500), 'q'], res:['救災資源', '#f4d000', '<path d="M5.500 5.500l13 13M18.500 5.500l-13 13" stroke="#1a1a1a" stroke-width="3" stroke-linecap="round"/><circle cx="5.500" cy="5.500" r="2.400" fill="#1a1a1a"/><circle cx="18.500" cy="5.500" r="2.400" fill="#1a1a1a"/>', 'o', 1],
  super:['超市、量販店', '#c2570c', S('M2.800 4h2.700l2.400 10.500h9.700l2-7H6.400', 2.100) + '<circle cx="9.500" cy="18.800" r="1.800" fill="#fff"/><circle cx="16.500" cy="18.800" r="1.800" fill="#fff"/>', 'q'], cvs:['便利商店', '#15803d', W('M4.800 8.300h14.400l-1.200 13H6z') + S('M8.800 10.500V6.300a3.200 3.200 0 0 1 6.400 0v4.200', 1.900), 'q'],
  hw:['五金行', '#525b66', W('M20.500 6.700a5.300 5.300 0 0 1-7.100 5.100l-6.500 7.300a2.200 2.200 0 0 1-3.200-3.100l7-6.700a5.300 5.300 0 0 1 6.700-6.200l-3.200 3.200.8 3 3 .7z'), 'q'], market:['市場', '#be3455', W('M3 9.500 5 3.500h14l2 6c0 1.500-1.300 2.400-2.500 2.400s-2.200-.9-2.200-2c0 1.100-1 2-2.200 2S12 11 12 9.900c0 1.100-1 2-2.100 2s-2.200-.9-2.200-2c0 1.100-1 2-2.200 2S3 11 3 9.500zM5 13.700h14v7H5z'), 'q'],
  power:['發電廠與變電所', '#a16207', BOLT, 'q'], psvc:['台電服務據點', '#a16207', BOLT, 'o'], water:['淨水場', '#0369a1', TAP, 'q'], wsvc:['自來水服務據點', '#0369a1', TAP, 'o'], gsvc:['天然氣公司、瓦斯行', '#c2410c', FLAME, 'o'], tsvc:['電信門市', '#4f46c8', '<circle cx="12" cy="8" r="2.200" fill="#fff"/>' + S('M12 10.500v10.500M8.500 21h7M8 4.300a5.200 5.200 0 0 0 0 7.400M16 4.300a5.200 5.200 0 0 1 0 7.400', 1.900), 'o'],
  fuel:['加油站', '#3f4b59', W('M4.500 21.300V4.500A1.700 1.700 0 0 1 6.200 2.800h6.600a1.700 1.700 0 0 1 1.700 1.700v16.800z') + B('M6.700 5.200h5.600v4.300H6.700z') + S('M16.500 7.200l2.700 2.800v7.500a1.600 1.600 0 0 1-3.200 0v-4h-1.500', 1.800), 'q'], school:['學校', '#ffffff', null, 'q', 2], camp:['露營場', '#2f7d32', W('M12 3.500 1.800 20.500h20.400z') + B('M12 11.500 7.200 20.500h9.600z'), 'q'],
  gw:['地下水觀測井', '#0e7490', DROP, 'o'], lsw:['地層下陷監測井', '#7e22ce', DROP, 'o'], lsst:['地層下陷監測站', '#a21caf', DROP, 'o'], bm:['深層水準樁', '#475569', DROP, 'o'],
  st_tra:['臺鐵車站', '#0a1f7a', TRAIN, 'o'], st_hsr:['高鐵車站', '#c35617', TRAIN, 'o'], st_mrt:['捷運、輕軌車站', '#c4122f', T('M', 15), 'o'], airport:['機場', '#222a33', W('M12 1.800c1 0 1.700 1.100 1.700 2.700V9l8 4.700v2.200l-8-2.400v4.700l2.400 1.800v1.700L12 20.700l-4.100 1V20l2.400-1.800v-4.700l-8 2.400v-2.200l8-4.700V4.500c0-1.600.7-2.700 1.700-2.700z'), 'o'], port:['港口', '#075985', '<circle cx="12" cy="4.500" r="2.200" fill="none" stroke="#fff" stroke-width="1.900"/>' + S('M12 7v14M7.500 10.500h9M3.800 13.500c.3 4.300 3.700 7 8.200 7s7.900-2.700 8.200-7', 2), 'o'],
};
const HZ = [[1, '水', '#0b78bd'], [4, '土', '#8a5a1f'], [2, '震', '#c62828'], [8, '海', '#123b8f']];
const lvl = n=>/國中小|中小學/.test(n) ? '小中' : /幼/.test(n) ? '幼' : /國小|小學|實小/.test(n) ? '小' : /國中/.test(n) ? '中' : /大學|學院|專科|專校/.test(n) ? '大' : /高|家商|商工|工商|工農|農工|中學|實中|海事/.test(n) ? '高' : '校';
//  收容所依適用災害分色：只適用水災或土石流＝藍、只適用地震＝綠、兩種都行＝深紅、沒寫＝灰
const shc = x=>{ const h = x ? x[0] : 0; return h & 5 ? h & 2 ? '#7d2b2b' : '#0b78bd' : h ? '#12874a' : '#66727e'; };
function glyph(k, d, s, r){
  const q = K[k] || K.shelter, c = k === 'shelter' ? shc(r && r.x) : k === 'iso' && s && s.c ? s.c : k === 'st_mrt' && s && s.c ? s.c : q[1], g = k === 'shelter' && r && r.x && r.x[2] === 2 ? RUN : k === 'school' ? T(lvl(s ? s.n : ''), lvl(s ? s.n : '').length > 1 ? 9.500 : 14.500, '#14327d') : q[2], e = q[4];
  return `<svg class="pl-g" style="--c:${c}" width="${d}" height="${d}" viewBox="-3 -3 30 30" aria-hidden="true">${q[3] === 'o' ? `<circle cx="12" cy="12" r="14.200" fill="${c}" stroke="${e ? '#1a1a1a' : '#fff'}" stroke-width="1.600"/><g transform="translate(2.200 2.200) scale(.817)">` : `<rect x="-2.200" y="-2.200" width="28.400" height="28.400" rx="4.500" fill="${c}" stroke="${e === 2 ? '#14327d' : e === 3 ? '#ffd21f' : '#fff'}" stroke-width="1.600"/><g>`}${g}</g></svg>`;
}

// ── 資料 ─────────────────────────────────
const SHOP = ['super', 'cvs', 'hw', 'market', 'gsvc', 'tsvc', 'fuel', 'iso', 'air'], TRK = ['st_tra', 'st_hsr', 'st_mrt', 'airport', 'port'];
let P = null, PP = null, KI = {}; const by = {}, shop = {}; let bad = false;
function load(){ return PP || (PP = J('ask/places.json', '據點').then(d=>{ P = {tw:d.tw, k:d.k, s:d.s.map((s, i)=>({i, n:s[0], c:[s[1] / 1e5, s[2] / 1e5], tw:s[3] < 0 ? '' : d.tw[s[3]], fl:s[4], z:s[5] || null, r:s[6].map(r=>({k:d.k[r[0]], i:r[1], x:r[2] || 0, n:r[3] || '', ...(r[4] != null ? {w:r[4]} : {})}))}))}; for(const s of P.s) for(const k of new Set(s.r.map(r=>r.k))) (by[k] = by[k] || []).push(s); return P; }).catch(e=>{ PP = null; throw e; })); }
const list = k=>k === 'air' ? window.Air ? Air.list() : [] : SHOP.includes(k) ? shop[k] || (_fac.data && _fac.data[k] ? shop[k] = _fac.data[k].map((f, i)=>({i:`${k}${i}`, n:f.n, c:f.c, tw:f.tw || '', fl:f.w || '', z:f.z || null, c2:0, r:[{k, i, x:0, n:''}], ...(k === 'iso' ? {c:f.c, col:ISO_COL(f.out)} : {})})) : []) : by[k] || [];
const isOn = k=>k === 'shelter' ? _shelterOn && !(map.getZoom() < 11.5 && window.Scene && Scene.own.has('f:shelter')) : TRK.includes(k) ? !!_tr.on[k] : !!_fac.on[k];
//  3D 放大到街道時，主要地標一律標出來，不必先去選單打開
const AUTO = new Set(['hosp', 'school', 'fire', 'police', 'eoc', 'st_tra', 'st_hsr', 'st_mrt', 'airport', 'shelter', 'stock']), auto = k=>AUTO.has(k) && !!(window.View3D && View3D.V.on) && map.getZoom() >= 15 && !document.body.classList.contains('imp-on');
const kinds = ()=>Object.keys(K).filter(k=>isOn(k) || auto(k));
//  原始那一筆：先照位置取，名稱對不上（檔案剛更新）就用名稱找
async function raw(s, r){
  if(r.k === 'air') return s;
  const get = async()=>{ if(r.k === 'shelter'){ if(!_shelterData) _shelterData = await J('shelters.geojson', '避難收容所'); return _shelterData.features.map ? _shelterData.features : []; } if(r.k === 'school'){ if(!_fac.school) _fac.school = await J('schools.json', '學校圖資'); return _fac.school.feats; } if(TRK.includes(r.k)){ if(!_tr.data) _tr.data = await J('transport.json', '交通圖資'); return _tr.data[r.k]; } if(!_fac.data) _fac.data = await J('facilities.json', '公共設施圖資'); if(SUP_KEYS.includes(r.k)) await _supLoad(); return _fac.data[r.k] || []; };
  const L = await get(), n = r.n || s.n, nm = f=>f && (f.properties ? f.properties.name : f.nm || f.n2 || f.n), hit = f=>f && (nm(f) === n || f.n === n); let f = L[r.i]; if(!hit(f)) f = L.find(hit) || null; return f && f.properties ? f.properties : f;
}

// ── 畫在地圖上 ─────────────────────────────
map.createPane('plBld'); map.getPane('plBld').style.zIndex = 611; map.createPane('plPane').style.zIndex = 621;      // 據點、定位、選取框共用
const M = new Map(); let G = null, box = null, _q = 0, open_ = null, names = false;
const main = (s, on)=>s.r.find(r=>on.has(r.k)) || s.r[0];
function html(s, on, d){
  const m = main(s, on), seen = new Set([m.k]), o = s.r.filter(r=>!seen.has(r.k) && seen.add(r.k)), hz = m.k === 'shelter' && m.x ? HZ.filter(h=>m.x[0] & h[0]) : [];
  return glyph(m.k, d, {n:m.n || s.n, c:s.col}, m) + (o.length ? `<span class="pl-o">${o.slice(0, 3).map(r=>glyph(r.k, 15, {n:r.n || s.n}, r)).join('')}${o.length > 3 ? '<i>…</i>' : ''}</span>` : '') + (hz.length && d >= 30 ? `<span class="pl-h">${hz.map(h=>`<i style="background:${h[2]}">${h[1]}</i>`).join('')}</span>` : '') + (s.z ? '<b class="pl-z" title="在坡地災害影響範圍內">!</b>' : '') + (names ? `<em>${esc(short(s.n))}</em>` : '');
}
const CT = '(?:臺北|新北|桃園|臺中|臺南|高雄|基隆|新竹|嘉義|苗栗|彰化|南投|雲林|屏東|宜蘭|花蓮|臺東|澎湖|金門|連江)[縣市]', CTR = new RegExp(`^${CT}政府|^(市|縣|國)立|^(?!${CT}立大學)${CT}(私立|立)?`), short = n=>{ n = n.replace(CTR, '').replace(/^私立/, '').replace(/[（(].*$/, ''); return n.length > 12 ? n.slice(0, 11) + '…' : n; };
function render(){
  const on = new Set(kinds()); if(!on.size){ clear(); return; }
  const need = [...on].some(k=>!SHOP.includes(k)); if(need && !P){ load().then(()=>{ render(); _renderOverlayLegend(); }).catch(e=>{ console.warn('據點', e.message); if(!bad){ bad = true; _setOverlayMsg('據點資料準備中，稍後再開一次'); setTimeout(()=>_setOverlayMsg(''), 6000); } }); }
  if(!G) G = L.layerGroup().addTo(map); const z = Math.round(map.getZoom()), vb = map.getBounds().pad(.12), big = PHONE() || COARSE, d = (big ? 34 : 28) - (z < 9 ? 4 : 0), WW = 256 * 2 ** z, many = on.has('air') ? 2 : 1, cell = z >= 19 ? 0 : z >= 16 ? d * .8 : z >= 13 ? d * 1.25 * many : d * (PHONE() ? 2.1 : 1.7); box = vb;
  const seen = new Set(), C = new Map(); let n = 0;
  for(const k of on) for(const s of list(k)){ if(seen.has(s.i)) continue; seen.add(s.i); if(s.c[1] < vb.getSouth() || s.c[1] > vb.getNorth() || s.c[0] < vb.getWest() || s.c[0] > vb.getEast()) continue; const x = lng2x(s.c[0]) * WW, y = lat2y(s.c[1]) * WW, q = cell ? `${Math.floor(x / cell)}/${Math.floor(y / cell)}` : s.i, a = C.get(q); a ? a.push(s) : C.set(q, [s]); n++; }
  //  相鄰兩格的圖示靠太近時併成一個，畫面上不會有兩個疊在一起
  const A = [...C.values()].map(a=>({a, x:a.reduce((t, s)=>t + lng2x(s.c[0]), 0) / a.length * WW, y:a.reduce((t, s)=>t + lat2y(s.c[1]), 0) / a.length * WW})).sort((p, q)=>q.a.length - p.a.length || p.x - q.x), Q = [], gd = new Map(), gs = d * .92, gk = (x, y)=>`${Math.floor(x / gs)}/${Math.floor(y / gs)}`;
  const cnt = a=>a.reduce((t, s)=>t + (s.m || 1), 0);
  for(const o of A){ let hit = null; if(cell) for(let i = -1; i < 2 && !hit; i++) for(let j = -1; j < 2 && !hit; j++) hit = (gd.get(gk(o.x + i * gs, o.y + j * gs)) || []).find(p=>Math.hypot(p.x - o.x, p.y - o.y) < gs) || null; if(hit) hit.a.push(...o.a); else{ Q.push(o); const k = gk(o.x, o.y); (gd.get(k) || gd.set(k, []).get(k)).push(o); } }
  const nm = is3() ? z >= 15 : z >= 16 && Q.length <= 90; if(nm !== names){ names = nm; M.forEach(m=>G.removeLayer(m)); M.clear(); }
  const keep = new Set(), sg = [...on].join(); for(const {a, x, y} of Q){
    const one = a.length === 1 && !a[0].m, N = cnt(a), key = one ? `s${a[0].i}|${sg}|${d}` : `c${N}|${Math.round(x)}|${Math.round(y)}|${z}|${sg}`; keep.add(key); if(M.has(key)) continue;
    const at = one && (z >= 16 && a[0].hc || a[0].c), ll = one ? [at[1], at[0]] : [Math.atan(Math.sinh(Math.PI * (1 - 2 * y / WW))) * 180 / Math.PI, x / WW * 360 - 180]; let h, w = d;
    if(one) h = html(a[0], on, d); else{ const c = {}; for(const s of a){ const k = main(s, on); c[k.k] = c[k.k] || [0, s, k]; c[k.k][0]++; } const t = Object.entries(c).sort((p, q)=>q[1][0] - p[1][0])[0]; h = glyph(t[0], d, {n:t[1][1].n}, on.size === 1 && t[0] === 'shelter' ? {x:[5, 0, 1]} : t[1][2]) + `<b class="pl-n">${N > 999 ? Math.round(N / 100) / 10 + 'k' : N}</b>`; }
    const m = L.marker(ll, {pane:'plPane', keyboard:true, title:'', alt:one ? a[0].n : `${N} 處`, icon:L.divIcon({className:'pl' + (one ? '' : ' pl-c') + (one && a[0].z ? ' pl-rz' : ''), html:h, iconSize:[w, w], iconAnchor:[w / 2, w / 2]}), riseOnHover:true}); m.s = a;
    if(!COARSE) m.bindTooltip(()=>tip(a), {direction:'top', offset:[0, -d / 2], className:'pl-tip', opacity:.96}); m.on('click', e=>{ L.DomEvent.stop(e); Places.at = Date.now(); a.length === 1 && !a[0].m ? open(a[0], true) : spread(a); }); M.set(key, m); G.addLayer(m); }
  for(const [k, m] of M) if(!keep.has(k)){ G.removeLayer(m); M.delete(k); } houses(); tidy();
}
//  名稱互相重疊時，留重要的（應變中心、醫院、消防、警察、車站、學校），其餘先藏起來；拉近就會出現
const RANK = ['eoc', 'hosp', 'fire', 'st_hsr', 'st_tra', 'police', 'st_mrt', 'airport', 'school', 'shelter']; let _td = 0;
function tidy(){ clearTimeout(_td); if(!names) return; _td = setTimeout(()=>{ const A = [...M.values()].filter(m=>m._icon && !m._icon.classList.contains('v3-off')).map(m=>({m, e:m._icon.querySelector('em'), r:(i=>i < 0 ? 99 : i)(RANK.indexOf(m.s[0].r[0].k))})).filter(x=>x.e), B = []; A.forEach(x=>{ x.b = x.e.getBoundingClientRect(); }); A.sort((p, q)=>p.r - q.r); for(const x of A){ const b = x.b, hit = B.some(o=>b.left < o.right + 2 && b.right > o.left - 2 && b.top < o.bottom + 1 && b.bottom > o.top - 1); x.m._icon.classList.toggle('noem', hit); if(!hit) B.push(b); } }, 140); }
function clear(){ if(G){ M.forEach(m=>G.removeLayer(m)); M.clear(); map.removeLayer(G); G = null; } houses(); }
const roles = s=>[...new Set(s.r.map(r=>K[r.k][0]))].join('、');
const cntA = a=>a.reduce((t, s)=>t + (s.m || 1), 0), tip = a=>a.some(s=>s.m) ? `<b>${a.length === 1 ? esc(a[0].n) + '　' : '這裡有 '}${cntA(a).toLocaleString()} 處</b><br>${kindN(a)}<br><span style="color:#64748b">點一下放大</span>` : a.length === 1 ? `<b>${esc(a[0].n)}</b><br>${roles(a[0])}<br><span style="color:#64748b">點一下看完整資料</span>` : `<b>這裡有 ${a.length} 處</b><br>${a.length > 6 ? kindN(a) : a.map(s=>esc(short(s.n))).join('<br>')}<br><span style="color:#64748b">點一下放大</span>`;
const kindN = a=>{ const on = kinds(), c = on.map(k=>[K[k][0], cntA(a.filter(s=>s.r.some(r=>r.k === k)))]).filter(x=>x[1]).sort((p, q)=>q[1] - p[1]); return c.map(x=>`${x[0]} ${x[1].toLocaleString()}`).join('<br>'); };
//  一群：放大到分得開；同一個位置分不開的，列清單讓人選
function spread(a){
  if(a.some(s=>s.m)){ const b = L.latLngBounds(a.map(s=>[s.c[1], s.c[0]])), z = map.getZoom(); return a.length < 2 ? map.setView(b.getCenter(), Math.max(13, z + 2)) : map.fitBounds(b.pad(.3), {maxZoom:Math.min(13, z + 3)}); }
  const b = L.latLngBounds(a.map(s=>[s.c[1], s.c[0]])), z = map.getZoom(), c = b.getCenter(), wide = Math.max(...a.map(s=>km(s.c, [c.lng, c.lat]))); if(z < 18 && wide > .012){ map.flyTo ? map.fitBounds(b.pad(.25), {maxZoom:Math.min(19, z + (a.length > 30 ? 2 : 4))}) : 0; return; }
  card(`<div class="pc-t"><b>這裡有 ${a.length} 處</b></div>` + a.map((s, i)=>`<button class="pc-l" data-i="${i}">${glyph(s.r[0].k, 22, {n:s.n}, s.r[0])}<span>${esc(s.n)}<small>${roles(s)}</small></span></button>`).join(''), [c.lat, c.lng], el=>el.querySelectorAll('[data-i]').forEach(b=>b.onclick = ()=>open(a[+b.dataset.i])));
}

// ── 卡片：桌機固定在右側，手機從下方拉起；都要按 × 或再點一次才關 ───────
const px = k=>parseFloat(getComputedStyle(document.body).getPropertyValue(k)) || 0;
const body = document.body; let re_ = null, sheet = null, ring = null, cardKey = '', nearG = null, offs = [];
function closeCard(){ if(window.Gauge) Gauge.stop(); cardKey = ''; _pid = null; re_ = null; pick(null); if(window.Exits) Exits.clear(); if(sheet) sheet.classList.remove('on'); body.classList.remove('pc-on'); mark(null); dots(null); if(window.Route) Route.clear(); map.getContainer().classList.remove('has-pin'); }
//  桌機的卡片蓋在右側清單上，地圖中間整片留給地圖；清單收起、或「FORMOSA 說」開著時，移到旁邊
function place_(){ if(sheet) sheet.classList.toggle('away', px('--R') < 200 || !!($('ask') && $('ask').classList.contains('on'))); }
//  畫面上沒被面板和卡片蓋住的範圍
const room = ()=>PHONE() ? {l:14, t:PHONE() && document.body.classList.contains('ui2') ? 128 : 70, r:14, b:(sheet && sheet.classList.contains('on') ? sheet.offsetHeight : 0) + 20} : {l:px('--L') + 60, t:80, r:Math.max(px('--R') + 20, sheet && sheet.classList.contains('on') ? innerWidth - sheet.getBoundingClientRect().left + 16 : 0), b:px('--D') + 24};
function fit(b){ const m = room(); if(is3()){ View3D.gl.fitBounds([[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]], {padding:{left:m.l + 20, top:m.t + 30, right:m.r + 20, bottom:m.b + 20}, pitch:Math.min(50, View3D.gl.getPitch()), duration:900, maxZoom:17}); return; } map.fitBounds(b, {paddingTopLeft:[m.l + 12, m.t + 12], paddingBottomRight:[m.r + 12, m.b + 12], maxZoom:18}); }
//  這一點被卡片或面板蓋住時，移到看得到的地方
function reveal(ll, again){ const q = map.latLngToContainerPoint(ll), z = map.getSize(), m = room(), X = Math.min(Math.max(q.x, m.l + 30), z.x - m.r - 30), Y = Math.min(Math.max(q.y, m.t + 30), z.y - m.b - 30); if(Math.hypot(q.x - X, q.y - Y) > 4) is3() ? (View3D.gl.panBy([q.x - X, q.y - Y], {duration:450}), again || setTimeout(()=>sheet.classList.contains('on') && reveal(ll, 1), 560)) : map.panBy([q.x - X, q.y - Y], {animate:true}); }
function card(h, ll, ready, key){
  if(key && key === cardKey){ closeCard(); return null; } closeCard(); cardKey = key || h; const el = document.createElement('div'); el.className = 'pc'; el.innerHTML = h; links(el, ll);
  if(!sheet){ sheet = document.createElement('div'); sheet.id = 'pl-sheet'; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-label', '位置資訊'); sheet.innerHTML = '<button class="pc-x" aria-label="關閉">×</button><div class="pc-b"></div>'; document.body.appendChild(sheet); sheet.querySelector('.pc-x').onclick = closeCard; }
  const b = sheet.querySelector('.pc-b'); b.replaceChildren(el); b.scrollTop = 0; sheet.classList.toggle('dock', !PHONE()); place_(); sheet.classList.add('on'); body.classList.add('pc-on'); if(ll){ ll = L.latLng(ll); mark(ll); setTimeout(()=>{ if(sheet.classList.contains('on') && el.isConnected) reveal(ll); }, 80); }
  map.getContainer().classList.add('has-pin'); const pb = $('pl-pick'); if(pb) pb.classList.toggle('on', /^[pb]/.test(cardKey) && !!key); if(ready) ready(el); return el;
}
//  點圖層上的線、範圍、深度時的卡片：內容照原樣，下面多一個入口看這裡的附近與路線。
//  再點一次就收起來：同一個圖形、同一段內容，或點在卡片所指位置的 18 像素內都算同一個（內容裡的深度、時間會變，只比內容會認不出來）
let _pid = null; const samePin = ll=>!!ring && !!cardKey && map.latLngToContainerPoint(ring.getLatLng()).distanceTo(map.latLngToContainerPoint(ll)) < 18;
function pin(h, ll, id){ const q = L.latLng(ll), had = cardKey; if(had && (id != null && id === _pid || samePin(q))){ closeCard(); return null; } const el = card(`${h}<div class="pc-a in"><button data-near>這裡的附近與路線</button></div>`, q, null, h); if(el) el.querySelector('[data-near]').onclick = ()=>spot([q.lng, q.lat]); if(el) _pid = id == null ? null : id; return el; }
function mark(ll){ if(ring) map.removeLayer(ring); ring = ll ? L.marker(ll, {pane:'plPane', interactive:false, keyboard:false, icon:L.divIcon({className:'pl-ring', iconSize:[46, 46]})}).addTo(map) : null; }
//  電話、網址、地址變成可以直接用的連結。名冊的電話常被試算表吃掉開頭的 0，補回來
const tel = t=>{ let n = t.replace(/(#|轉|分機|\*).*$/, '').replace(/\D/g, ''); if(n[0] !== '0' && n.length >= 8 && n.length <= 9) n = '0' + n; return n; };
const telTxt = t=>/^\d{8,9}$/.test(t) && t[0] !== '0' ? '0' + t : t;
function links(el, ll){
  const URLR = /(https?:\/\/[^\s<>）)」，、]+|www\.[^\s<>）)」，、]+)/, TEL = /(\(?0\d{1,3}\)?[-\s]?\d{3,4}[-\s]?\d{3,5}|\b[2-9]\d{7,8}\b)((?:\s*(?:#|轉|分機|\*)\s*\d+)?)/, w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), N = []; while(w.nextNode()) N.push(w.currentNode);
  for(const t of N){ if(t.parentElement.closest('a,button')) continue; const q = t.previousSibling || (/^(SPAN|B|I|EM|TD)$/.test(t.parentElement.tagName) ? t.parentElement.previousSibling : null), lab = q && q.textContent || '', isT = /電話|手機/.test(lab) || /^電話/.test(t.data), R = isT ? TEL : URLR; let s = t.data, m, f = null;
    while((m = R.exec(s))){ f = f || document.createDocumentFragment(); f.append(s.slice(0, m.index)); const a = document.createElement('a'); if(isT){ a.href = 'tel:' + tel(m[0]); a.textContent = telTxt(m[1]) + (m[2] || ''); }else{ a.href = /^http/.test(m[0]) ? m[0] : 'http://' + m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = m[0].replace(/^https?:\/\//, '').replace(/\/$/, ''); } f.append(a); s = s.slice(m.index + m[0].length); } if(f){ f.append(s); t.replaceWith(f); } }
}
//  複製成一行一筆的純文字
function plainText(el){
  const O = [], T = e=>(e ? e.innerText : '').replace(/\s*\n\s*/g, '　').trim(), go = e=>{ for(const c of e.children){ if(c.hidden || c.matches('.pc-a,.pc-tabs,button:not(.pc-l),svg,.rt-ui')) continue; if(c.matches('.kv')) O.push(`${T(c.children[0])}：${T(c.children[1])}`); else if(c.matches('.pc-h')) O.push('', `【${T(c)}】`); else if(c.matches('.pc-t,.pc-w,.xl,.xc,.pc-l,.src,.pc-eta,.pc-n')) O.push(T(c)); else if(c.children.length && !c.matches('span,b,small')) go(c); else if(T(c)) O.push(T(c)); } }; go(el); return O.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
async function copy(b, el){ const t = plainText(el); let ok = true; try{ await navigator.clipboard.writeText(t); }catch(e){ const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); ok = document.execCommand('copy'); a.remove(); } const o = b.textContent; b.textContent = ok ? '已複製' : '請長按選取'; setTimeout(()=>{ b.textContent = o; }, 1500); }
const LL = c=>`${c[1].toFixed(6)},${c[0].toFixed(6)}`;
const row = (a, b)=>_kv(a, b);
//  w＝淹水門檻（flood_rain.text）：幾毫米開始淹，以及現在看的情境會淹多深
const flood = (w, tw)=>{ if(!w) return ''; const c = Rain.cur(), h = Rain.per() ? 24 : c.h, a = FR.start(w, h); if(a === Infinity) return ''; const v = Rain.site(w, tw); if(v && !Rain.per() && a === c.mm) return `${h} 小時下 ${a.toLocaleString()} 毫米，周圍會淹 ${_depthTxt(v)}`; return `${h} 小時下 ${a.toLocaleString()} 毫米，周圍開始淹 0.3 公尺以上${v ? `；${Rain.per() ? Rain.lab() : `${Math.round(c.mm).toLocaleString()} 毫米時`}淹 ${_depthTxt(v)}` : ''}`; };
function shelterRows(p){
  const h = Array.isArray(p.haz) ? p.haz : [], io = [p.ind === '是' && '室內', p.out === '是' && '室外'].filter(Boolean).join('、');
  return row('適用災害', h.join('、')) + row('可收容', p.cap != null ? `<b>${p.cap.toLocaleString()}</b> 人` : '') + row('空間', io) + row('避難弱者', p.weak === '是' ? '適合' : p.weak === '否' ? '不適合' : '') + row('服務村里', p.cvil) + row('地址', p.addr) + row('名冊', p.chk ? '縣市政府名單裡沒有這處' : '') + `<div class="src">資料：${p.src ? `${esc(p.cty)}政府名單` : '內政部消防署'}</div>`;
}
//  各類別沿用原本的內容（_facTip、_trPointTip），標題和共同的淹水、坡災資訊放在卡片最上面，不重複
const strip = (h, tw)=>h.replace(/<div class="kv"><span class="lb">位置<\/span><span class="vl">([^<]*)<\/span><\/div>/g, (m, v)=>v.trim() === tw ? '' : m).replace(/^<div class="tt">.*?<\/div>/, '').replace(/<div class="zz">.*?<\/div>/g, '');
const SV_KEY = '';      // 填入 Google Maps Embed API 金鑰（限定本網站網址使用）後，街景直接顯示在頁面裡；沒填就開 Google 地圖的街景
const SV = c=>`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${LL(c)}`, GE = c=>`https://earth.google.com/web/@${LL(c)},0a,350d,35y,0h,60t,0r`;      // Google 地球：都會區有實景拍攝的建物外觀
function street(c, name){ let e = $('pl-sv'); if(e) e.remove(); e = document.createElement('div'); e.id = 'pl-sv'; e.innerHTML = `<div class="hd"><b>${esc(name)}</b><button aria-label="關閉">×</button></div><iframe title="街景" loading="lazy" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" src="https://www.google.com/maps/embed/v1/streetview?key=${SV_KEY}&location=${LL(c)}&fov=90"></iframe>`; document.body.appendChild(e); e.querySelector('button').onclick = ()=>e.remove(); }
const TAB = {info:'資料', near:'附近', way:'路線'};
/* o＝{key, c:[經度, 緯度], t 名稱, sub 次標題, ic 圖示, warn 災害提示, info(容器) 填資料的函式, s 據點, me 我的位置, acc 誤差} */
function show(o, tab, tog){
  if(tog && cardKey === o.key){ closeCard(); return null; } const T = [o.info && 'info', 'near', 'way'].filter(Boolean); tab = tab || T[0];
  const el = card(`<div class="pc-t">${o.ic || ''}<div><b>${esc(o.t)}</b><small>${o.sub || ''}</small></div></div><div class="pc-eta" hidden></div>${o.warn || ''}<div class="pc-gg" hidden></div>`
    + `<div class="pc-tabs" role="tablist">${T.map(k=>`<button role="tab" data-t="${k}">${TAB[k]}</button>`).join('')}</div>${T.map(k=>`<div class="pc-p" data-p="${k}" role="tabpanel" hidden></div>`).join('')}`
    + `<div class="pc-a">${SV_KEY ? '<button data-a="sv">街景</button>' : `<a href="${SV(o.c)}" target="_blank" rel="noopener noreferrer">街景</a>`}<a href="${GE(o.c)}" target="_blank" rel="noopener noreferrer">實景</a><button data-a="3d">${is3() ? '放大看' : '看 3D'}</button><button data-a="ask">FORMOSA 說</button><button data-a="copy">複製</button></div>`, [o.c[1], o.c[0]], null, o.key); if(!el) return null;
  const P = k=>el.querySelector(`[data-p="${k}"]`), done = {}, go = k=>{ T.forEach(x=>{ P(x).hidden = x !== k; const b = el.querySelector(`[data-t="${x}"]`); b.setAttribute('aria-selected', x === k); }); if(k !== 'way' && window.Route) Route.clear(); if(k !== 'near') dots(null); else if(o.near) dots(o.near); if(k === 'way'){ wayTab(P(k), o, el); return; } if(done[k]) return; done[k] = 1; k === 'info' ? o.info(P(k)) : nearTab(P(k), o, el, go); };
  o.go = go; re_ = k=>{ done.near = 0; o.safe = null; if(k !== 'info') go(k); }; el.querySelectorAll('[data-t]').forEach(b=>b.onclick = ()=>go(b.dataset.t)); const on = (k, f)=>{ const b = el.querySelector(`[data-a="${k}"]`); if(b) b.onclick = f; };
  on('sv', ()=>street(o.c, o.t)); on('copy', e=>copy(e.target, el)); on('3d', ()=>{ if(is3()) return View3D.gl.flyTo({center:o.c, zoom:Math.max(17, View3D.gl.getZoom()), pitch:62, duration:900}); map.setView([o.c[1], o.c[0]], Math.max(17, map.getZoom()), {animate:false}); toggle3d(true); });
  on('ask', ()=>{ if(PHONE()) closeCard(); if(!$('ask').classList.contains('on')) askToggle(); o.me ? askSend('我這裡安全嗎') : askSend(`${/^選取|^地圖上/.test(o.t) ? '這裡' : o.t}安全嗎`, {i:o.s ? o.s.i : null, c:o.c, n:o.t}); });
  if(!o.me && here && window.Route && km(here.c, o.c) > .06) Route.times(here.c, [o.c]).then(t=>{ const e = el.querySelector('.pc-eta'); if(e && t[0] && t[0].car < 5 * 3600){ e.innerHTML = `從我的位置　${Route.line(t[0])}`; e.hidden = false; } });
  gauge(el, o.c); go(tab); return el;
}
//  水位尺：看淹水情境時，卡片上面畫出這裡的地面高度與水深（gauge.js）
function gauge(el, c){ const b = el.querySelector('.pc-gg'), t = _townAtLatLng(c[1], c[0]); if(!b || !t || !_haz.flood || !Rain.src()) return; _lib('gauge.js').then(()=>el.isConnected && Gauge.mount(b, c, t.county + t.township)).catch(e=>console.warn('水位尺', e.message)); }
function open(s, tog, tab){
  const ks = [...new Set(s.r.map(r=>r.k))], fl = flood(s.fl, s.tw), dz = s.r.find(r=>r.k === 'shelter' && r.x && r.x[3]), el = show({key:'s' + s.i, c:s.c, s, t:s.n, sub:`${esc(s.tw)}　${ks.map(k=>K[k][0]).join('、')}`, ic:glyph(s.r[0].k, 34, {n:s.n, c:s.col}, s.r[0]),
    warn:(s.z ? `<div class="pc-w slope">${_zoneTxt(s.z)}${ks.includes('shelter') ? '，不適用坡地災害' : ''}</div>` : '') + (fl ? `<div class="pc-w wet">${fl}</div>` : '') + (dz ? '<div class="pc-w">位置待確認</div>' : ''),
    info:box=>{ box.innerHTML = s.r.map((r, i)=>`<div class="pc-s" data-r="${i}">${s.r.length > 1 ? `<div class="pc-h">${glyph(r.k, 18, {n:r.n || s.n}, r)}${K[r.k][0]}${r.n && r.n !== s.n ? `<small>${esc(r.n)}</small>` : ''}</div>` : ''}<div class="pc-d"></div></div>`).join('');
      s.r.forEach(async(r, i)=>{ const d = box.querySelector(`[data-r="${i}"] .pc-d`); try{ if(r.k === 'iso' || r.k === 'tribe') await Promise.all([_rrLoad(), _loadDebrisGeo(), _loadLsGeo()]).catch(()=>0); const f = await raw(s, r); if(r.k === 'st_mrt' && f && window.Exits && d.isConnected) setTimeout(()=>Exits.select(f, d), 0); d.innerHTML = !f ? '名冊已更新，找不到這一筆' : r.k === 'shelter' ? shelterRows(f) : r.k === 'air' ? Air.rows(f) : TRK.includes(r.k) ? strip(_trPointTip(r.k, f, (_tr.data && _tr.data.line_color) || {}), s.tw) : strip(_facTip(r.k, f), s.tw); links(d, [s.c[1], s.c[0]]); }catch(e){ d.textContent = '這一段讀不到，稍後再點一次'; console.warn('據點', e.message); } }); }}, tab, tog); if(!el) return;
  open_ = s; if(ring){ ring._v3h = s.h || 0; if(![...M.values()].some(m=>m.s.length === 1 && m.s[0] === s)) ring.setIcon(L.divIcon({className:'pl-ring pl-ri', iconSize:[46, 46], html:glyph(s.r[0].k, 28, {n:s.n, c:s.col}, s.r[0])})); }      /* 那一類沒有打開時，也看得出是什麼 */
}
//  地圖上任意一點
async function spot(c, name, more, way){
  const key = more && more.key || `p${c[0].toFixed(5)},${c[1].toFixed(5)}`, t = _townAtLatLng(c[1], c[0]); if(!t){ card('<div class="pc-t"><b>這裡沒有資料</b></div><div class="pc-n">這個位置不在臺灣的鄉鎮市區範圍內。</div>', [c[1], c[0]], null, key); return; }
  const o = {key, c, t:name || (more && more.t) || '選取的位置', sub:t.county + t.township, warn:more && more.warn}, el = show(way ? Object.assign(o, {way:{a:way.a, b:way.b, mode:km(way.a.c, way.b.c) < 3 ? 'walk' : 'car'}}) : o, way ? 'way' : 'near', !way); if(!el || name || more && more.t) return; const w = window.Route && await Route.where(c); if(w && el.isConnected && w.d < 200) el.querySelector('.pc-t b').textContent = o.t = `${w.n.replace(/^(台\S+線) (.+)$/, '$2（$1）')}${w.d < 25 ? '' : '附近'}`; if(o.way && o.way.a && o.way.a.c === c) o.way.a.n = o.t;
}

// ── 對到建物 ───────────────────────────────
const D14 = new Map(), tileOf = c=>[Math.floor(lng2x(c[0]) * 16384), Math.floor(lat2y(c[1]) * 16384)]; let HB = [], hl = null, _hn = 0;
const tile = (x, y)=>{ const k = x + '/' + y; if(!D14.has(k)){ D14.set(k, Impact.tile(x, y, false).then(A=>A.map(r=>r.D)).catch(()=>[])); if(D14.size > 40) D14.delete(D14.keys().next().value); } return D14.get(k); };
const inR = (x, y, r)=>{ let c = false; for(let i = 0, j = r.length - 1; i < r.length; j = i++) if((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
const edge = (x, y, r)=>{ let b = 1e9; for(let i = 0, j = r.length - 1; i < r.length; j = i++){ const dx = r[i][0] - r[j][0], dy = r[i][1] - r[j][1], t = Math.max(0, Math.min(1, ((x - r[j][0]) * dx + (y - r[j][1]) * dy) / (dx * dx + dy * dy || 1))); b = Math.min(b, Math.hypot(x - r[j][0] - t * dx, y - r[j][1] - t * dy)); } return b; };
//  這一塊圖磚裡所有建物的外框（經緯度）
function polys(D, x, y){ if(D._p) return D._p; const f = (X, Y)=>[(x + X / 8192) / 16384 * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + Y / 8192) / 16384))) * 180 / Math.PI], O = []; for(let i = 0; i < D.n; i++){ const r = []; for(let j = D.at[i]; j < D.at[i + 1]; j++) r.push(f(D.xy[2 * j], D.xy[2 * j + 1])); let a = 999, b = 99, c = -999, d = -99; for(const p of r){ a = Math.min(a, p[0]); c = Math.max(c, p[0]); b = Math.min(b, p[1]); d = Math.max(d, p[1]); } let A = 0; for(let k = 0, q = r.length - 1; k < r.length; q = k++) A += r[q][0] * r[k][1] - r[k][0] * r[q][1]; O.push({r, b:[a, b, c, d], c:[(a + c) / 2, (b + d) / 2], a:Math.abs(A) / 2 * 1.02e10, h:D.h[i] / 2, lv:D.lv[i], base:D.base[i] / 2}); } return D._p = O; }
//  有名稱的外框（還沒有這份圖資時回空的，改用位置判斷）
let mkey = '', mval = []; async function marksIn(b){ const k = b.map(v=>v.toFixed(3)).join(); if(k === mkey) return mval; let R = null; try{ R = window.Route && await Route.call('marks', {b}); }catch(e){} mkey = k; mval = (R || []).filter(m=>m.k !== 'bld' || m.p.length > 3).map(m=>{ const X = m.p.length ? m.p.map(p=>p[0]) : [m.c[0]], Y = m.p.length ? m.p.map(p=>p[1]) : [m.c[1]]; return {...m, w:plain(m.n), b:[Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]}; }); return mval; }
const MKK = {hosp:'hosp', school:'sch', fire:'fire', police:'pol', eoc:'gov', st_tra:'sta', st_hsr:'sta', st_mrt:'sta', airport:'air', care:'care', nurse:'care', disab:'care', super:'shop', market:'shop'};
function match(s, MK){
  if(!MK.length) return null; const N = [...new Set([s.n, ...s.r.map(r=>r.n).filter(Boolean)].flatMap(n=>{ const w = plain(n).replace(/^.{2}[縣市]政府/, ''); return [w, w.replace(/^.{2}[縣市]/, '')]; }))].filter(w=>w.length > 1), ks = new Set(s.r.map(r=>MKK[r.k]).filter(Boolean)); let best = null;
  for(const m of MK){ const d = km(s.c, m.c) * 1000, inn = m.p.length > 3 && inR(s.c[0], s.c[1], m.p); if(d > 600 && !inn) continue; let v = N.includes(m.w) ? 3 : m.w.length > 2 && N.some(w=>w.length > 2 && (w.includes(m.w) || m.w.includes(w))) && (ks.has(m.k) || m.k === 'bld' || inn) ? 2 : ks.has(m.k) && (inn || d < 40) ? 1 : 0; if(!v || v < 3 && d > 300 && !inn) continue; v += (inn ? .6 : 0) + (m.p.length > 3 ? .3 : 0) - Math.min(.5, d / 1200); if(!best || v > best.v) best = {v, m}; } return best && best.m;
}
const isS = s=>+s.r.some(r=>r.k === 'school');      // 校地範圍很大，會蓋到旁邊的醫院、公所：其他設施先認領自己的那一棟，剩下的才算學校
async function houses(){
  const n = ++_hn, off = !G || map.getZoom() < 15.5 || document.body.classList.contains('imp-on'); if(off){ if(HB.length || hl){ HB = []; paintH(); } return; }
  try{ await _lib('impact.js'); await Impact.base(); }catch(e){ return; } const S0 = [...M.values()].flatMap(m=>m.s).filter(s=>!s.r.every(r=>['iso', 'tribe', 'camp', 'gw', 'heli', 'port'].includes(r.k))).slice(0, 220).sort((p, q)=>isS(p) - isS(q)), O = [], used = new Set(); if(n !== _hn) return;
  if(S0.some(s=>s.r.some(r=>r.k === 'school')) && !_fac.school) try{ _fac.school = await J('schools.json', '學校圖資'); }catch(e){}
  const vb = map.getBounds().pad(.1), MK = await marksIn([vb.getWest(), vb.getSouth(), vb.getEast(), vb.getNorth()]); if(n !== _hn) return; const on = new Set(kinds()); for(const s of S0){ const [x, y] = tileOf(s.c), sc = s.r.find(r=>r.k === 'school'), F = sc && _fac.school && _fac.school.feats[sc.i], m = main(s, on), col = m.k === 'school' ? '#2f5fd0' : m.k === 'air' ? '#e0b400' : m.k === 'shelter' ? shc(m.x) : m.k === 'eoc' ? '#e0b400' : s.col || K[m.k][1];
    const T = [[x, y]]; if(F) for(const p of F.p) for(const q of [p[0][0], p[0][p[0].length >> 1]]){ const t = tileOf(q); if(!T.some(u=>u[0] === t[0] && u[1] === t[1])) T.push(t); }
    const mk = F ? null : match(s, MK); if(s.r.every(r=>r.k === 'st_mrt') && !(mk && mk.p.length > 3)) continue;      // 捷運多半在地下，旁邊的大樓不是車站：圖資上有站體外框的才標，其他只標出入口
    if(mk && mk.p.length > 3) for(const q of [[mk.b[0], mk.b[1]], [mk.b[2], mk.b[3]], mk.c]){ const t = tileOf(q); if(!T.some(u=>u[0] === t[0] && u[1] === t[1])) T.push(t); }
    const big = !s.r.every(r=>['cvs', 'super', 'hw', 'market', 'gsvc', 'tsvc', 'psvc', 'fuel', 'air'].includes(r.k)); let best = null, main_ = null; const take = (b, id)=>{ if(used.has(id)) return; used.add(id); O.push({s, col, ...b}); if(!main_ || b.a > main_.a) main_ = b; };
    for(const [tx, ty] of T) for(const D of await tile(tx, ty)) for(const [i, b] of polys(D, tx, ty).entries()){ const id = `${tx}/${ty}/${i}/${D.n}`, c = b.c;
      if(F){ if(F.p.some(p=>inR(c[0], c[1], p[0]))) take(b, id); continue; }
      if(mk && mk.p.length > 3){ if(inR(c[0], c[1], mk.p) || inR(mk.c[0], mk.c[1], b.r)) take(b, id); continue; }
      const q = mk ? mk.c : s.c; if(q[0] < b.b[0] - 5e-4 || q[0] > b.b[2] + 5e-4 || q[1] < b.b[1] - 5e-4 || q[1] > b.b[3] + 5e-4) continue; const d = inR(q[0], q[1], b.r) ? 0 : edge(q[0], q[1], b.r) * 105e3, lim = big ? 45 : 18; if(d > lim) continue; const v = d - (big ? Math.min(24, Math.sqrt(b.a) * .7) : 0) - (d === 0 ? 14 : 0) + (big && b.h < 5 ? 8 : 0); if(!best || v < best.v) best = {v, id, b}; }
    if(!main_ && mk && mk.p.length > 3){ const b = {r:mk.p, b:mk.b, c:mk.c, a:400, h:9, lv:0, base:0}; take(b, 'm' + mk.n + mk.c); }      // 這一棟不在建物資料裡：用外框本身
    if(!main_ && best) take(best.b, best.id); if(main_){ s.h = main_.h; s.hc = main_.c; } if(n !== _hn) return; }
  HB = O; paintH(); M.forEach(m=>{ const s = m.s.length === 1 && m.s[0]; if(s && s.hc && (m._latlng.lat !== s.hc[1] || m._latlng.lng !== s.hc[0])) m.setLatLng([s.hc[1], s.hc[0]]); }); if(window.View3D && View3D.V.on) M.forEach(m=>{ m._v3h = m.s.length === 1 ? m.s[0].h || 0 : 0; if(m._v3p) m._v3p.t = -1e9; }); tidy();
}
function paintH(){
  if(hl){ map.removeLayer(hl); hl = null; } if(window.View3D && View3D.named) View3D.named(HB); if(!HB.length) return; const rd = L.svg({pane:'plBld', padding:.2}); hl = L.layerGroup();
  for(const b of HB) L.polygon(b.r.map(p=>[p[1], p[0]]), {renderer:rd, pane:'plBld', color:b.col, weight:2.2, fillColor:b.col, fillOpacity:.42, no3d:true}).on('click', e=>{ L.DomEvent.stop(e); Places.at = Date.now(); open(b.s, true); }).addTo(hl); hl.addTo(map);
}
//  3D 點到建物：有名字的開據點卡片，沒有名字的寫高度與會不會淹
async function house(ll){
  if(window.BldTip && BldTip.cur) ll = {lng:BldTip.cur.p[0], lat:BldTip.cur.p[1]};      // 指著屋頂時，那個位置對應的地面在建物後面，要用看到的那一棟
  const c = [ll.lng, ll.lat], [x, y] = tileOf(c); try{ await _lib('impact.js'); await Impact.base(); }catch(e){ return false; }
  let n = 0; for(const D of await tile(x, y)) for(const b of polys(D, x, y)){ n++; if(c[0] < b.b[0] || c[0] > b.b[2] || c[1] < b.b[1] || c[1] > b.b[3] || !inR(c[0], c[1], b.r)) continue; const k = HB.find(q=>q.r === b.r); if(k){ open(k.s, true); return true; }
    spot(c, '', {key:`b${x}/${y}/${n}`, t:b.h ? `約 ${Impact.floors(b.h * 2)} 層樓，高 ${b.h < 10 ? b.h.toFixed(1) : Math.round(b.h)} 公尺` : '這一棟建物', warn:''}); return true; } return false;
}

// ── 我的位置與附近 ───────────────────────────
//  一個位置的淹水門檻（周圍約 25 公尺內最早淹到的）
const depth4 = async c=>FR.text(await FR.site(c));
const VL = {}; async function village(c, t){ const I = (await J('villages/index.json', '村里')).counties[t.county]; if(!I) return ''; const V = await J('villages/' + I.file, '村里'), f = V.feats.find(f=>f.t === t.township && f.p.some(p=>inR(c[0], c[1], p[0]))); return f ? f.v : ''; }
const DIR8 = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'], dir = (a, b)=>DIR8[(Math.round(Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) / Math.PI * 4) + 8) % 8], dist = d=>d < 1 ? `${Math.round(d * 100) * 10 || 10} 公尺` : `${d.toFixed(1)} 公里`;
//  直線最近的 n 處；收容所只算適用水災或土石流、位置確定的
function near(c, k, n, ok){ return list(k).map(s=>[km(c, s.c), s]).filter(x=>x[0] < 40 && x[0] > .004 && (!ok || ok(x[1]))).sort((a, b)=>a[0] - b[0]).slice(0, n).map(([d, s])=>({d, s, k, dir:dir(c, s.c), t:window.Route ? Route.est(d) : null})); }
const rainShelter = s=>s.r.some(r=>r.k === 'shelter' && r.x && r.x[0] & 5 && r.x[2] & 1 && !r.x[3]), dry = s=>!s.z && !Rain.site(s.fl, s.tw);
async function around(c){      // c＝[經度, 緯度] → 這個位置的在地資訊（卡片與 FORMOSA 說共用）
  await load(); const t = _townAtLatLng(c[1], c[0]); if(!t) return null; const [v, fl, geo] = await Promise.all([village(c, t).catch(()=>''), depth4(c).catch(()=>null), J('impact_geo.json', '影響範圍').catch(()=>null)]), z = []; if(geo) for(const q of ['df', 'la']) for(const [k, R] of Object.entries(geo[q])) if(R.some(r=>inR(c[0], c[1], r))) z.push(k);
  const A = near(c, 'shelter', 40, rainShelter); return {c, t, v, fl, z, safe:A.filter(x=>dry(x.s)).slice(0, 3), any:A.slice(0, 1), hosp:near(c, 'hosp', 1)[0], fire:near(c, 'fire', 1)[0], police:near(c, 'police', 1)[0]};
}
//  物資：公家的物資存放點、量販超市、便利商店、加油站。超市只取連鎖、農會與名稱寫明是超市的，單一小店的庫存靠不住
const MART = /全聯|家樂福|美廉社|大潤發|大全聯|愛買|好市多|costco|頂好|楓康|喜美|心樸|裕毛屋|聯合利|jasons|city.?super|超市|超級市場|生鮮|農會|量販|賣場|福利中心/i;
async function goods(c){ try{ if(!_fac.data) _fac.data = await J('facilities.json', '公共設施圖資'); await _supLoad(); }catch(e){ return []; } const ok = s=>!s.z, mart = s=>ok(s) && MART.test(s.n); return [...near(c, 'stock', 1).filter(x=>x.d < 15), ...near(c, 'super', 2, mart), ...near(c, 'cvs', 2, ok), ...near(c, 'fuel', 1, ok)]; }
const cap = x=>{ const r = x.s.r.find(r=>r.k === 'shelter'), n = r && r.x && r.x[1]; return n ? `可收容 ${n.toLocaleString()} 人` : ''; };
const item = (x, i)=>`<div class="pc-i"><button class="pc-l" data-i="${i}">${glyph(x.k, 28, {n:x.s.n}, x.s.r.find(r=>r.k === x.k))}<span>${esc(x.s.n)}<small>${Route.line(x.t)}</small><small class="dim">${dist(x.d)}${x.k === 'shelter' && cap(x) ? `　${cap(x)}` : x.k === 'air' ? `　${Air.size(x.s)}` : ''}</small></span></button><button class="pc-go" data-go="${i}" aria-label="到${esc(x.s.n)}的路線" title="路線"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 20V11a4 4 0 0 1 4-4h8M14 3l4 4-4 4"/></svg></button></div>`;
//  清單上的地方同時標在地圖上
function dots(A){ if(nearG){ map.removeLayer(nearG); nearG = null; } if(!A || !A.length) return; nearG = L.layerGroup(A.map(x=>L.marker([x.s.c[1], x.s.c[0]], {pane:'plPane', keyboard:false, icon:L.divIcon({className:'pl pl-nr', html:glyph(x.k, 26, {n:x.s.n}, x.s.r.find(r=>r.k === x.k)), iconSize:[26, 26]})}).on('click', e=>{ L.DomEvent.stop(e); Places.at = Date.now(); open(x.s, true); }))).addTo(map); }
async function nearTab(box, o, el, go){
  box.innerHTML = '<div class="pc-n">查附近的資料…</div>'; const c = o.c, gp = goods(c), ap = window.Air && Air.on() ? Air.near(c, 3).catch(e=>(console.warn('防空避難設施', e.message), [])) : null, [a] = await Promise.all([around(c).catch(e=>(console.warn('附近', e.message), null)), window.Ahead && Ahead.load()]); if(!box.isConnected) return; if(!a){ box.innerHTML = '<div class="pc-n">附近的資料暫時讀不到，稍後再點一次。</div>'; return; }
  const nm = a.t.county + a.t.township, e = window.Ahead && Ahead.etr(a.t), r = window.Ahead && Ahead.rain(nm), w1 = window.Ahead ? Ahead.first(a.t) : {}; if(!o.s) el.querySelector('.pc-t small').textContent = nm + a.v + (o.acc ? `　誤差約 ${o.acc < 1000 ? Math.round(o.acc) + ' 公尺' : (o.acc / 1000).toFixed(1) + ' 公里'}` : '');
  let g = null, v = null, A = []; const list_ = ()=>A = [...(v || []), ...a.safe, ...(g || []), a.hosp, a.fire, a.police].filter(Boolean), sec = (t, L)=>L.length ? `<div class="pc-h">${t}</div>${L.map(x=>item(x, A.indexOf(x))).join('')}` : '';
  const paint = ()=>{ box.innerHTML = (o.s ? '' : (a.z.length ? `<div class="pc-w slope">${_zoneTxt(a.z)}</div>` : '') + (a.fl ? `<div class="pc-w wet">${flood(a.fl, nm)}</div>` : '') + (!a.z.length && a.fl === '' ? '<div class="pc-w good">不在坡地災害影響範圍；依淹水潛勢圖推估，24 小時 2,000 毫米以內沒有淹水</div>' : ''))
      + (ap ? v && v.length ? sec('防空避難設施', v) : `<div class="pc-h">防空避難設施</div><div class="pc-n">${v ? Air.own(a.t.county) ? '20 公里內沒有登記' : `${a.t.county}${Air.NO[a.t.county] ? '沒有公開名冊' : '的名冊還沒取得'}` : '讀取中…'}</div>` : '')
      + (window.Ahead ? `<div class="pc-d">${row(Ahead.label(), `24 小時雨量${r == null ? '還沒有資料' : r < 10 ? '不到 10 毫米' : `最多約 ${Math.round(r / 5) * 5} 毫米`}${e ? `，ETR2% 最高 ${Math.round(e[0])}–${Math.round(e[2])}%` : ''}`)}${row('最快達警戒值', w1.etr)}${row('最快淹水', a.fl ? w1.flood : '')}</div>` : '')
      + (a.safe.length ? sec('收容所', [...a.safe].sort((p, q)=>p.t.walk - q.t.walk)) : '<div class="pc-h">收容所</div><div class="pc-n">40 公里內沒有適合的</div>') + (g ? sec('物資', g) : '<div class="pc-h">物資</div><div class="pc-n">讀取中…</div>') + sec('救護與治安', [a.hosp, a.fire, a.police].filter(Boolean));
    box.querySelectorAll('[data-i]').forEach(b=>b.onclick = ()=>{ const s = A[+b.dataset.i].s; if(map.getZoom() < 16) map.setView([s.c[1], s.c[0]], 17); open(s); }); box.querySelectorAll('[data-go]').forEach(b=>b.onclick = ()=>{ const s = A[+b.dataset.go].s; o.way = {a:{c:o.c, n:o.t}, b:{c:s.c, n:s.n}, mode:(o.way && o.way.mode) || 'walk'}; go('way'); }); };
  //  收容所與救護單位先出來；物資的圖資比較大，讀到再補上，不讓人空等
  const go2 = async()=>{ o.near = list_(); if(!box.hidden) dots(A); paint(); const B = A, T = await Route.times(c, B.map(x=>x.s.c)); if(!box.isConnected) return; B.forEach((x, i)=>{ x.t = T[i]; }); paint(); };
  o.safe = a.safe; const p1 = go2(); if(ap) v = await ap; g = await gp; if(!box.isConnected) return; await go2(); await p1;
}

// ── 路線 ─────────────────────────────────
//  桌機定位常靠網路推估；從哪裡出發、到哪裡，都可以改
async function wayTab(box, o, el){
  const W = o.way = o.way || {a:o.s && !o.me ? here && {c:here.c, n:'我的位置'} : {c:o.c, n:o.t}, b:o.s && !o.me ? {c:o.c, n:o.t} : null, mode:'walk'}, my = W.n = (W.n || 0) + 1, live = ()=>box.isConnected && !box.hidden && W.n === my;
  if(!W.b){ box.innerHTML = '<div class="pc-n">找最近的收容所…</div>'; if(!o.safe){ const a = await around(o.c).catch(()=>null); o.safe = a ? a.safe : []; } if(!live()) return; const x = [...o.safe].sort((p, q)=>p.t.walk - q.t.walk)[0]; if(x) W.b = {c:x.s.c, n:x.s.n}; }
  const btn = (k, p)=>`<button class="rt-p" data-w="${k}"><i class="p${k}"></i><span>${p ? esc(p.n) : k === 'a' ? '選出發地' : '選目的地'}</span></button>`, ui = `<div class="rt-ui"><div class="rt-ft"><div>${btn('a', W.a)}${btn('b', W.b)}</div><button class="rt-sw" data-w="s" aria-label="對調">⇅</button></div><div class="rt-c" hidden></div>`;
  box.innerHTML = ui + (W.a && W.b ? `<div class="rt-m">${Route.KEYS.map(k=>`<button data-m="${k}" aria-pressed="${k === W.mode}">${Route.icon(k, 20)}<span>${Route.MODE[k]}</span><b>…</b></button>`).join('')}</div></div><div class="rt-r"><div class="pc-n">計算中…</div></div>` : '</div>');
  const again = ()=>wayTab(box, o, el), ch = box.querySelector('.rt-c'); box.querySelector('[data-w="s"]').onclick = ()=>{ [W.a, W.b] = [W.b, W.a]; again(); };
  for(const k of ['a', 'b']) box.querySelector(`[data-w="${k}"]`).onclick = ()=>{ const O = [['我的位置', async()=>{ const p = here || await pos(); W[k] = {c:p.c, n:'我的位置'}; }], ['在地圖上點', ()=>new Promise((ok, no)=>pick(c=>{ W[k] = {c, n:'地圖上的位置'}; ok(); }, no, k === 'a' ? '點一下出發的位置' : '點一下要去的位置'))], ...(k === 'b' ? [['最近的收容所', ()=>{ W.b = null; }]] : [])];
    if(!ch.hidden && ch.dataset.k === k){ ch.hidden = true; return; } ch.dataset.k = k; ch.hidden = false; ch.innerHTML = O.map(([n], i)=>`<button data-c="${i}">${n}</button>`).join(''); ch.querySelectorAll('button').forEach((b, i)=>b.onclick = async()=>{ try{ await O[i][1](); again(); }catch(e){ if(typeof e === 'string') ch.innerHTML = `<span>${e}</span>`; } }); };
  if(!W.a || !W.b){ if(!W.a) box.querySelector('[data-w="a"]').onclick(); return; }
  //  車站的起點、終點對到最近的出口，不是車站中心
  if(o.s && window.Exits && !W.gate){ const r = o.s.r.find(r=>r.k === 'st_mrt'), f = r && await raw(o.s, r).catch(()=>null), k = W.a.c === o.c ? 'a' : W.b.c === o.c ? 'b' : ''; W.gate = 1; const g = f && k && await Exits.gate(f, W[k === 'a' ? 'b' : 'a'].c); if(!live()) return; if(g){ W[k] = g; box.querySelector(`[data-w="${k}"] span`).textContent = g.n; } }
  const R = {}, out = box.querySelector('.rt-r'); box.querySelectorAll('[data-m]').forEach(b=>b.onclick = ()=>{ W.mode = b.dataset.m; W.fit = 1; box.querySelectorAll('[data-m]').forEach(q=>q.setAttribute('aria-pressed', q === b)); res(); });
  const res = ()=>{ if(!live()) return; const q = R[W.mode]; if(q === undefined) return; if(!q){ Route.clear(); out.innerHTML = `<div class="pc-n">${W.mode === 'walk' ? '走路到不了' : `${Route.MODE[W.mode]}到不了`}，或這附近還沒有路網資料。</div><div class="pc-a in"><a href="${gdir(W)}" target="_blank" rel="noopener noreferrer">用 Google 地圖查</a></div>`; return; }
    const D = m=>m < 1000 ? `${Math.round(m / 10) * 10} 公尺` : `${(m / 1000).toFixed(1)} 公里`, P = W.pick === 'fast' && !q.same ? 'fast' : 'safe', opt = (k, t)=>{ const m = q[k], b = Route.bad(m); return `<button class="rt-o" data-o="${k}" aria-pressed="${k === P}"><span><b>${t}</b><small class="${b.length ? 'bad' : 'ok'}">${b.length ? `${k === 'safe' ? '繞不開：' : '經過'}${b.join('、')}` : '沒有經過災害範圍'}</small></span><span class="n"><b>${Route.dur(m.t)}</b><small>${D(m.len)}</small></span></button>`; };
    q.safe = q.safe || q.fast; out.innerHTML = (q.same ? opt('safe', Route.bad(q.safe).length ? '最快' : '最快，也避開災害') : opt('safe', '避開災害') + opt('fast', '最快')) + (Route.via(q[P]) ? `<div class="pc-d">${row('經過', Route.via(q[P]))}</div>` : '') + `<div class="rt-f">${Rain.per() ? `淹水以${Rain.lab()}計` : `淹水以 ${Rain.cur().h} 小時下 <select aria-label="淹水情境">${FR.MM[Rain.cur().h].map(v=>`<option${v === Rain.cur().mm ? ' selected' : ''}>${v}</option>`).join('')}</select> 毫米計`}</div><div class="pc-a in"><a href="${gdir(W, q, P)}" target="_blank" rel="noopener noreferrer">Google 導航</a></div>`;
    out.querySelectorAll('[data-o]').forEach(b=>b.onclick = ()=>{ W.pick = b.dataset.o; res(); }); const sl = out.querySelector('select'); if(sl) sl.onchange = e=>{ const h = Rain.cur().h, v = +e.target.value; Rain.custom() ? Rain.set(h, v) : (Rain.S.base = {h, mm:v}, again()); }; Route.draw(q, P, W.fitted === W.mode + W.a.c + W.b.c ? null : fit); W.fitted = W.mode + W.a.c + W.b.c; };
  const d = km(W.a.c, W.b.c); await Promise.all([W.mode, ...Route.KEYS.filter(k=>k !== W.mode)].map(async k=>{ try{ R[k] = k === 'walk' && d > 25 ? null : await Route.path(W.a.c, W.b.c, k); }catch(e){ console.warn('路線', e.message); R[k] = null; } if(!live()) return; const b = box.querySelector(`[data-m="${k}"] b`), q = R[k]; b.textContent = q ? Route.dur((q.safe || q.fast).t) : '—'; if(k === W.mode) res(); }));
}
//  交給 Google 導航時，帶上中途點，讓它走避開災害的那一條
function gdir(W, q, P){ const v = []; if(q && P === 'safe' && !q.same){ const l = q.safe.line, F = q.fast.line, far = p=>Math.min(...F.filter((_, i)=>i % 3 === 0).map(f=>km(p, f))); for(const [a, b] of [[.1, .36], [.36, .64], [.64, .9]]){ let m = .03, w = null; for(let i = Math.floor(l.length * a); i < l.length * b; i++){ const d = far(l[i]); if(d > m){ m = d; w = l[i]; } } if(w) v.push(LL(w)); } } return `https://www.google.com/maps/dir/?api=1&origin=${LL(W.a.c)}&destination=${LL(W.b.c)}&travelmode=${W.mode === 'walk' ? 'walking' : 'driving'}${v.length ? `&waypoints=${encodeURIComponent(v.join('|'))}` : ''}`; }

// ── 在地圖上選一個位置 ──────────────────────────
let picking = null;
function pick(ok, no, msg){
  if(picking){ const p = picking; picking = null; document.body.classList.remove('picking'); const e = $('pl-msg'); if(e) e.remove(); if(p.no) p.no(null); } const pb = $('pl-pick'); if(pb) pb.classList.remove('on'); if(!ok) return;
  picking = {ok, no}; document.body.classList.add('picking'); const e = document.createElement('div'); e.id = 'pl-msg'; e.setAttribute('role', 'status'); e.innerHTML = `${msg}<button aria-label="取消">取消</button>`; ($('main') || $('map')).appendChild(e); L.DomEvent.disableClickPropagation(e); e.querySelector('button').onclick = ()=>pick(null); if(PHONE() && sheet) sheet.classList.add('low');
}
const cOf = e=>{ const r = map.getContainer().getBoundingClientRect(), q = map.containerPointToLatLng([e.clientX - r.left, e.clientY - r.top]); return [q.lng, q.lat]; }, onMap = e=>!e.target.closest('.leaflet-control,#dock,.pn,#pl-msg,#fl-card,button,a,select,input');
{
  const c = map.getContainer(); let dn = null, held = 0, tm = 0;
  c.addEventListener('click', e=>{ if(Date.now() - held < 700){ e.stopPropagation(); e.preventDefault(); return; } if(!picking || !onMap(e)) return; e.stopPropagation(); e.preventDefault(); const p = picking; picking = null; document.body.classList.remove('picking'); const m = $('pl-msg'); if(m) m.remove(); if(sheet) sheet.classList.remove('low'); const b = $('pl-pick'); if(b) b.classList.remove('on'); Places.at = Date.now(); p.ok(cOf(e)); }, true);
  c.addEventListener('pointerdown', e=>{ if(e.button === 2) dn = [e.clientX, e.clientY]; }, true);
  c.addEventListener('contextmenu', e=>{ if(!onMap(e)) return; e.preventDefault(); if(COARSE || Date.now() - held < 900) return; if(dn && Math.hypot(e.clientX - dn[0], e.clientY - dn[1]) > 6) return; Places.at = Date.now(); spot(cOf(e)); }, true);      // 3D 時按住右鍵拖曳是旋轉，不算
  c.addEventListener('touchstart', e=>{ clearTimeout(tm); if(e.touches.length !== 1 || !onMap(e)) return; const t = e.touches[0], q = {target:e.target, clientX:t.clientX, clientY:t.clientY}; dn = [t.clientX, t.clientY]; tm = setTimeout(()=>{ held = Date.now(); if(navigator.vibrate) navigator.vibrate(12); if(picking){ const p = picking; picking = null; pick(null); p.ok(cOf(q)); }else spot(cOf(q)); }, 560); }, {passive:true, capture:true});
  c.addEventListener('touchmove', e=>{ const t = e.touches[0]; if(!t || !dn || Math.hypot(t.clientX - dn[0], t.clientY - dn[1]) > 9) clearTimeout(tm); }, {passive:true, capture:true}); ['touchend', 'touchcancel'].forEach(k=>c.addEventListener(k, ()=>clearTimeout(tm), {passive:true, capture:true}));
}

// ── 我的位置 ────────────────────────────────
//  按一次打開、再按一次關掉：關掉時停止定位、收掉藍點和卡片、忘掉這次的位置
//  第一次回報常是網路推估的概略位置：誤差 50 公尺以內馬上用，否則等 3.5 秒取最準的一次；之後 12 秒內如果更準，藍點和卡片自己更新
let me = null, here = null, halt = null, ask_ = 0; const KEEP = 'formosa-home', home = ()=>{ try{ const v = JSON.parse(localStorage.getItem(KEEP)); return Array.isArray(v) && v.length === 2 ? v : null; }catch(e){ return null; } };
const locBtn = k=>{ const b = $('pl-loc'); if(!b) return; b.classList.toggle('busy', k === 'busy'); b.classList.toggle('on', k === 'on'); const t = k === 'on' ? '關閉我的位置' : k === 'busy' ? '定位中，按一下取消' : '我的位置'; b.title = t; b.setAttribute('aria-label', t); b.setAttribute('aria-pressed', k === 'on'); };
function locOff(){ ask_++; if(halt) halt(); if(me){ map.removeLayer(me); me = null; } here = null; if(cardKey === 'me' || cardKey && window.Route && Route.G) closeCard(); locBtn(''); }      // 從我的位置出發的路線也一起收掉
const pos = on=>new Promise((ok, no)=>{
  if(!navigator.geolocation) return no('這個瀏覽器不支援定位。'); let best = null, id = 0, given = 0; const stop = halt = ()=>{ clearTimeout(t1); clearTimeout(t2); navigator.geolocation.clearWatch(id); }, give = ()=>{ if(given) return; if(best){ given = 1; ok(here = best); } }, t1 = setTimeout(give, 3500), t2 = setTimeout(()=>{ stop(); if(!given && !best){ given = 1; no('定位逾時，移到窗邊或戶外再試一次。'); } }, 12000);
  id = navigator.geolocation.watchPosition(p=>{ const a = p.coords.accuracy; if(best && a > best.acc * .7) return; best = {c:[p.coords.longitude, p.coords.latitude], acc:a, at:Date.now()}; const late = given && !(here && here.fix); if(late) here = best; if(on && (late || !given)) on(best, late); if(a <= 50) give(); if(a <= 15) stop(); }, e=>{ if(best || given) return; given = 1; stop(); no(e.code === 1 ? '沒有開放定位權限。到瀏覽器的網站設定允許「位置」就能用。' : e.code === 3 ? '定位逾時，移到窗邊或戶外再試一次。' : '這台裝置現在定位不到。'); }, {enableHighAccuracy:true, timeout:11000, maximumAge:0});
});
function putMe(p){
  const ll = [p.c[1], p.c[0]]; if(me) map.removeLayer(me); const ci = p.fix ? null : L.circle(ll, {radius:Math.min(p.acc, 8000), color:'#1d7ff0', weight:1.200, fillColor:'#1d7ff0', fillOpacity:.12, interactive:false}), m = L.marker(ll, {pane:'plPane', keyboard:false, draggable:!is3(), autoPan:true, icon:L.divIcon({className:'pl-me', iconSize:[24, 24]})}).on('click', e=>{ L.DomEvent.stop(e); Places.at = Date.now(); cardKey === 'me' ? closeCard() : meCard(here); })
    .on('dragstart', ()=>{ if(ci && me) me.removeLayer(ci); }).on('dragend', ()=>{ const q = m.getLatLng(); fixMe([q.lng, q.lat]); }); me = L.layerGroup(ci ? [ci, m] : [m]).addTo(map);
}
function fixMe(c){ here = {c, acc:0, at:Date.now(), fix:1}; putMe(here); locBtn('on'); meCard(here); }
function meCard(p){
  closeCard(); const t = _townAtLatLng(p.c[1], p.c[0]), rough = p.acc > 150, sv = home(), same = sv && km(sv, p.c) < .02; if(!t) return card('<div class="pc-t"><b>我的位置</b></div><div class="pc-n">這個位置不在臺灣的鄉鎮市區範圍內。</div><div class="pc-a in"><button data-a="fix">在地圖上點我的位置</button></div>', [p.c[1], p.c[0]], el=>el.querySelector('[data-a=fix]').onclick = askMe);
  const el = show({key:'me', me:1, c:p.c, acc:p.acc, t:'我的位置', sub:t.county + t.township, warn:rough || p.fix ? `<div class="pc-fix">${rough ? '<span>這台裝置沒有 GPS，位置是用網路推估的。</span><button data-f="fix">點地圖修正</button>' : ''}${p.fix ? `<button data-f="keep">${same ? '不要記住這個位置' : '記住這個位置'}</button>` : ''}</div>` : ''}, 'near'); if(!el) return;
  const f = el.querySelector('[data-f=fix]'), k = el.querySelector('[data-f=keep]'); if(f) f.onclick = askMe; if(k) k.onclick = ()=>{ try{ same ? localStorage.removeItem(KEEP) : localStorage.setItem(KEEP, JSON.stringify(p.c.map(v=>+v.toFixed(5)))); }catch(e){} k.textContent = same ? '已清除' : '已記住，只存在這台裝置'; k.disabled = true; };
}
const askMe = ()=>pick(c=>fixMe(c), null, '點一下你現在的位置');
async function locate(){
  if(picking) pick(null); if(halt) halt(); const n = ++ask_; locBtn('busy'); let first = 1;
  try{ const p = await pos((q, late)=>{ if(n !== ask_) return; putMe(q); if(late){ if(cardKey === 'me') meCard(q); return; } if(first){ first = 0; map.setView([q.c[1], q.c[0]], q.acc > 2000 ? 12 : q.acc > 300 ? 14 : 16); } }), sv = home(); if(n !== ask_) return; if(p.acc > 150 && sv && km(sv, p.c) * 1000 < Math.max(p.acc * 1.5, 3000)){ here = {c:sv, acc:0, at:Date.now(), fix:1}; }      // 只有網路推估，而之前記過的位置就在這附近：用記住的
    putMe(here); map.setView([here.c[1], here.c[0]], here.acc > 2000 ? 12 : here.acc > 300 ? 14 : 16); locBtn('on'); meCard(here); }
  catch(m){ if(n !== ask_) return; locBtn(''); const t = typeof m === 'string' ? m : '定位失敗，稍後再試一次。'; if(typeof m !== 'string') console.warn('定位', m); card(`<div class="pc-t"><b>我的位置</b></div><div class="pc-n">${t}</div><div class="pc-a in"><button data-a="fix">在地圖上點我的位置</button></div>`, null, el=>el.querySelector('[data-a=fix]').onclick = askMe); }
}
//  地標查詢：名稱完全相同 → 開頭相同 → 包含；同名的都列出來讓人選
const plain = s=>String(s).replace(/台/g, '臺').replace(/[\s　（）()\-－]/g, '').replace(/國民小學/g, '國小').replace(/國民中學/g, '國中').replace(/高級中學/g, '高中').replace(/火車站|車站$/g, '站');
function find(q){ if(!P) return []; const w = plain(q); if(w.length < 2) return []; const O = []; for(const s of P.s) for(const n of [s.n, ...s.r.map(r=>r.n).filter(Boolean)]){ const p = plain(n).replace(/^.{2}[縣市]政府|^[縣市國私]立|^.{2}[縣市](私立|立)?/, ''), v = plain(n), k = v === w || p === w ? 3 : v.startsWith(w) || p.startsWith(w) ? 2 : v.includes(w) ? 1 : 0; if(k){ O.push([k, n.length, s]); break; } } return O.sort((a, b)=>b[0] - a[0] || a[1] - b[1]).map(x=>({s:x[2], exact:x[0] === 3})); }

// ── 圖例 ─────────────────────────────────
function legend(ks){ return ks.filter(isOn).map(k=>k === 'shelter' ? `<div class="pl-lg">${glyph('shelter', 17, null, {x:[5, 0, 1]})}收容所：水災、土石流</div><div class="pl-lg">${glyph('shelter', 17, null, {x:[7, 0, 1]})}水災與地震都適用</div><div class="pl-lg">${glyph('shelter', 17, null, {x:[2, 0, 1]})}只適用地震</div>` : `<div class="pl-lg">${glyph(k, 17, {n:k === 'school' ? '國小' : ''})}${K[k][0]}</div>${k === 'air' && window.Air ? Air.legend() : ''}`).join(''); }

// ── 樣式 ─────────────────────────────────
const st = document.createElement('style'); st.textContent = `
.pl{overflow:visible!important;cursor:pointer}.pl .pl-g{display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.55))}.pl:focus-visible{outline:2px solid #ffd54a;outline-offset:2px;border-radius:6px}.pl::before{content:"";position:absolute;inset:-6px}
.pl-o{position:absolute;left:50%;top:calc(100% - 5px);transform:translateX(-50%);display:flex;gap:1px;white-space:nowrap}.pl-o i{font-style:normal;color:#fff;font-size:11px;line-height:12px;text-shadow:0 0 3px #000}.pl-h{position:absolute;left:50%;bottom:calc(100% - 5px);transform:translateX(-50%);display:flex;gap:1px}.pl-h i{font:700 9px/13px "Noto Sans TC",sans-serif;width:13px;height:13px;border-radius:50%;color:#fff;text-align:center;border:1px solid #fff}
.pl-n{position:absolute;right:-9px;top:-8px;min-width:18px;padding:0 4px;height:18px;border-radius:9px;background:#0b1d2c;color:#fff;border:1.500px solid #fff;font:700 11px/15px system-ui,sans-serif;text-align:center;box-sizing:border-box}.pl-z{position:absolute;left:-6px;top:-6px;width:15px;height:15px;border-radius:50%;background:#e8432e;color:#fff;border:1.500px solid #fff;font:800 11px/12px system-ui,sans-serif;text-align:center;box-sizing:border-box}
.pl em{position:absolute;left:50%;top:calc(100% + 9px);transform:translateX(-50%);font:600 12px/1.2 "Noto Sans TC",sans-serif;color:#0b1d2c;white-space:nowrap;text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 2px #fff,0 0 2px #fff}.pl em:only-of-type{pointer-events:none}
.pl.noem em{visibility:hidden}.is3d .pl em{background:#fff;border-radius:9px;padding:3px 8px;text-shadow:none;box-shadow:0 1px 5px rgba(0,0,0,.4);top:auto;bottom:calc(100% + 5px)}.is3d .pl .pl-h{display:none}.is3d .pl::after{content:"";position:absolute;left:50%;top:100%;width:2px;height:16px;margin-left:-1px;background:#fff;box-shadow:0 0 2px #000}.is3d .plPane-dummy{display:none}
.leaflet-tooltip.pl-tip{font-size:13px}.pl-ring{border-radius:50%;border:3px solid #ffd54a;box-shadow:0 0 0 2px rgba(11,29,44,.8),inset 0 0 0 1px rgba(11,29,44,.6);box-sizing:border-box}
.pl-me{border-radius:50%;background:#1d7ff0;border:3px solid #fff;box-shadow:0 0 0 2px rgba(29,127,240,.55),0 1px 6px rgba(0,0,0,.5);box-sizing:border-box}
.pl-lg{display:flex;align-items:center;gap:6px;margin:2px 0}
.pc{color:#17232f;font-size:14px;line-height:1.55;-webkit-user-select:text;user-select:text;overflow-wrap:anywhere;font-family:"Noto Sans TC",system-ui,sans-serif}.pc a{color:#0b5cad;text-decoration:underline;text-underline-offset:2px}.pc small{font-size:12.500px}
.pc-t{display:flex;gap:11px;align-items:center;padding-right:34px;margin-bottom:8px}.pc-t b{font-size:17px;line-height:1.3;display:block}.pc-t small{display:block;color:#5b6b7a;line-height:1.45}.pc-t .pl-g{flex:none}
.pc-eta{background:#eef4fb;border-radius:8px;padding:6px 10px;margin:0 0 8px;color:#0b3a66;font-weight:600;font-size:13px}.pc-eta[hidden]{display:none}
.pc-w{border-left:3px solid #c98a00;background:#fff6dc;padding:5px 9px;margin:0 0 7px;border-radius:0 7px 7px 0;font-size:13px}.pc-w.slope{border-color:#c2410c;background:#ffefe6}.pc-w.wet{border-color:#1a57ab;background:#eaf3ff}.pc-w.good{border-color:#12874a;background:#e8f7ee}
.pc-fix{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;font-size:13px;margin:0 0 8px;color:#45535f}.pc-fix button{font:600 13px/1 inherit;font-family:inherit;padding:7px 11px;border-radius:7px;border:1px solid #0b5cad;background:#fff;color:#0b5cad;cursor:pointer}
.pc-tabs{display:flex;gap:2px;border-bottom:1px solid #dbe3ea;margin:2px 0 8px;position:sticky;top:-14px;background:#fff;z-index:2}.pc-tabs button{flex:1;border:0;background:none;font:600 14px/1 inherit;font-family:inherit;color:#5b6b7a;padding:11px 4px 10px;cursor:pointer;border-bottom:3px solid transparent;margin-bottom:-1px}.pc-tabs button[aria-selected=true]{color:#0b5cad;border-color:#0b5cad}.pc-tabs button:hover{color:#0b3a66}
.pc-p[hidden]{display:none}.pc-n{padding:8px 0;color:#45535f}.pc-s+.pc-s{border-top:1px solid #e4eaf0;margin-top:9px;padding-top:7px}
.pc-d{display:grid;grid-template-columns:fit-content(7.500em) minmax(0,1fr);gap:4px 12px}.pc-d>*{grid-column:1/-1}.kv{display:grid;grid-template-columns:6.500em minmax(0,1fr);gap:0 12px}.pc-d>.kv{display:contents}.kv .lb{color:#5b6b7a;white-space:normal}.kv .vl small{display:block;color:#5b6b7a}.kv .ln{display:inline-block;margin-right:12px;white-space:nowrap}
.pc-h{display:flex;align-items:center;gap:7px;font-weight:700;font-size:13.500px;color:#0b3a66;margin:10px 0 3px;flex-wrap:wrap}.pc-h small{font-weight:400;color:#5b6b7a}.pc-p>.pc-h:first-child,.pc-s>.pc-h:first-child{margin-top:2px}.pc .src{color:#6b7a88;font-size:12px;margin-top:4px}
.xl{display:grid;grid-template-columns:34px minmax(0,1fr);gap:10px;align-items:start;padding:5px 0;border-top:1px solid #edf1f5}.pc-h+.xl{border-top:0}.xl b,.xc b{display:block;box-sizing:border-box;min-width:34px;height:22px;padding:0 4px;border-radius:5px;background:#f2c200;color:#1a1a1a;font:800 13px/22px system-ui,"Noto Sans TC",sans-serif;text-align:center}.xl b.lift{background:#dbe7f2;color:#0b3a66}.xl em{display:inline-block;font-style:normal;font-size:11.500px;line-height:17px;padding:0 6px;margin:0 0 0 5px;border-radius:9px;background:#e6ecf2;color:#33424f;white-space:nowrap}.xl em.ok{background:#d9f2e3;color:#0d6236}.xc{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:5px 0}.xc span{color:#6b7a88;font-size:12.500px}
.pc-a{display:flex;gap:7px;border-top:1px solid #dbe3ea;padding-top:10px;margin-top:10px}.pc-a.in{border-top:0;padding-top:2px;margin-top:6px}.pc-a a,.pc-a button{flex:1;text-align:center;font:600 13px/1.200 inherit;font-family:inherit;padding:9px 4px;border-radius:8px;border:1px solid #c4d1dd;background:#f5f8fb;color:#0b3a66;text-decoration:none;cursor:pointer;white-space:nowrap}.pc-a a:hover,.pc-a button:hover{background:#e6eff8}.pc-a.in a,.pc-a.in button{background:#0b5cad;border-color:#0b5cad;color:#fff}.pc-a.in a:hover{background:#094c90}
.pc-i{display:flex;align-items:stretch;border-top:1px solid #edf1f5}.pc-h+.pc-i{border-top:0}.pc-l{display:flex;gap:11px;align-items:center;flex:1;min-width:0;text-align:left;border:0;background:none;padding:7px 4px;font:600 14px/1.400 inherit;font-family:inherit;color:#17232f;cursor:pointer;border-radius:8px}.pc-l:hover,.pc-go:hover{background:#eef4fa}.pc-l .pl-g{flex:none}.pc-l span{min-width:0}.pc-l small{display:block;font-weight:600;color:#24506f;line-height:1.500}.pc-l small.dim{font-weight:400;color:#74838f;font-size:12px}
.pc-go{flex:none;width:44px;border:0;background:none;border-radius:8px;cursor:pointer;color:#0b5cad;display:grid;place-items:center}.pc-go svg{width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:2.200;stroke-linecap:round;stroke-linejoin:round}
.rt-ft{display:flex;align-items:center;gap:6px;background:#f3f6f9;border-radius:10px;padding:4px 4px 4px 10px}.rt-ft>div{flex:1;min-width:0}.rt-p{display:flex;align-items:center;gap:10px;width:100%;border:0;background:none;font:600 14px/1.300 inherit;font-family:inherit;color:#17232f;padding:8px 0;cursor:pointer;text-align:left}.rt-p+.rt-p{border-top:1px solid #dfe6ed}.rt-p span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rt-p i{flex:none;width:11px;height:11px;border-radius:50%;background:#0f8a4b;box-sizing:border-box}.rt-p i.pb{background:#c0262d}.rt-sw{width:40px;height:40px;border:0;background:none;font-size:19px;color:#45535f;cursor:pointer;border-radius:8px}.rt-sw:hover{background:#e3eaf1}
.rt-c{display:flex;flex-wrap:wrap;gap:6px;padding:8px 0 0}.rt-c[hidden]{display:none}.rt-c button{font:600 13px/1 inherit;font-family:inherit;padding:8px 12px;border-radius:16px;border:1px solid #b9c8d6;background:#fff;color:#0b3a66;cursor:pointer}
.rt-m{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:9px 0 8px}.rt-m button{display:grid;grid-template-columns:auto 1fr;gap:0 7px;align-items:center;justify-items:start;border:1px solid #d3dde6;background:#fff;border-radius:10px;padding:7px 9px;cursor:pointer;color:#33424f;font-family:inherit}.rt-m .rt-i{grid-row:1/3}.rt-m span{font-size:12px;line-height:1.300}.rt-m b{font-size:15px;line-height:1.250;font-variant-numeric:tabular-nums;white-space:nowrap}.rt-m button[aria-pressed=true]{border-color:#0b5cad;background:#eaf3fd;color:#0b3a66;box-shadow:inset 0 0 0 1px #0b5cad}
.rt-o{display:flex;justify-content:space-between;gap:10px;width:100%;text-align:left;border:0;border-left:4px solid #c9d4de;background:none;padding:7px 10px;margin:3px 0;cursor:pointer;font-family:inherit;color:#17232f;border-radius:0 8px 8px 0}.rt-o[aria-pressed=true]{border-color:#1769e0;background:#f0f6fd}.rt-o b{font-size:15px;display:block;line-height:1.350}.rt-o small{display:block;color:#5b6b7a;line-height:1.450}.rt-o small.ok{color:#0d6236}.rt-o small.bad{color:#b4380f}.rt-o .n{text-align:right;white-space:nowrap}.rt-o .n b{font-size:18px;font-variant-numeric:tabular-nums}
.rt-f{font-size:12.500px;color:#5b6b7a;margin:7px 0 0}.rt-f select{font:600 12.500px/1 inherit;border:1px solid #c4d1dd;border-radius:6px;padding:3px 4px;background:#fff;color:#17232f}
#pl-sheet{position:fixed;left:0;right:0;bottom:calc(var(--N,0px) + env(safe-area-inset-bottom));max-height:56dvh;background:#fff;border-radius:16px 16px 0 0;box-shadow:0 -6px 28px rgba(0,0,0,.45);z-index:2400;transform:translateY(calc(100% + 80px));visibility:hidden;transition:transform .24s cubic-bezier(.2,.8,.3,1),visibility .24s;display:flex;flex-direction:column}#pl-sheet.on{transform:none;visibility:visible}#pl-sheet.on.low{transform:translateY(calc(100% - 46px))}
#pl-sheet.dock{left:auto;right:6px;top:66px;bottom:auto;width:354px;max-height:calc(100dvh - 80px);border-radius:14px;transform:translateX(18px);opacity:0;transition:opacity .16s,transform .2s cubic-bezier(.2,.8,.3,1),visibility .2s;box-shadow:0 10px 34px rgba(0,0,0,.42)}#pl-sheet.dock.on{opacity:1;transform:none}
#pl-sheet .pc-b{overflow-y:auto;padding:14px 16px 14px;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;scrollbar-width:thin}#pl-sheet .pc-x{position:absolute;right:6px;top:6px;width:44px;height:44px;border:0;background:none;font-size:26px;line-height:1;color:#45535f;z-index:3;cursor:pointer}
@media (max-width:1000px){.pc{font-size:15px}.pc small{font-size:13.500px}.pc-w,.pc-fix,.pc-eta{font-size:14px}.pc-t b{font-size:18px}.pc-tabs button{padding:14px 4px 12px;font-size:15px}.pc-a a,.pc-a button{padding:13px 4px;font-size:14px}.pc-l{padding:9px 4px;font-size:15px}.pc-l small.dim{font-size:13px}.rt-c button,.pc-fix button{padding:12px 14px;font-size:14px}.rt-p{padding:12px 0;font-size:15px}.pc .kv a{display:inline-block;padding:3px 0}.rt-f select{padding:8px 6px;font-size:14px}}
#pl-sheet.dock.away{right:calc(var(--R) + 58px)}
.pl-ri{display:grid!important;place-items:center}.pl.pl-nr{filter:drop-shadow(0 0 0 #fff) drop-shadow(0 0 5px rgba(255,213,74,.9))}
.picking #map,.picking #map *{cursor:crosshair!important}#pl-msg{position:absolute;left:50%;top:78px;transform:translateX(-50%);z-index:1300;background:#0b1d2c;color:#fff;border:1px solid #3a78a5;border-radius:22px;padding:7px 8px 7px 18px;font:600 14px/1.300 "Noto Sans TC",sans-serif;display:flex;gap:12px;align-items:center;box-shadow:0 4px 18px rgba(0,0,0,.45);white-space:nowrap}#pl-msg button{font:600 13px/1 inherit;font-family:inherit;border:0;border-radius:15px;background:#2a5578;color:#fff;padding:8px 13px;cursor:pointer}@media (max-width:1000px){#pl-msg{top:158px}}
#pl-sv{position:fixed;inset:70px 24px 24px;z-index:2600;background:#0b1d2c;border-radius:14px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 12px 44px rgba(0,0,0,.6)}#pl-sv .hd{display:flex;justify-content:space-between;align-items:center;color:#fff;padding:6px 6px 6px 16px}#pl-sv button{width:40px;height:40px;border:0;background:none;color:#fff;font-size:24px;cursor:pointer}#pl-sv iframe{flex:1;border:0}@media (max-width:1000px){#pl-sv{inset:0;border-radius:0}}
#pl-loc svg,#pl-pick svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.900;stroke-linecap:round;vertical-align:-4px}#pl-loc,#pl-pick,#pl-loc:hover,#pl-loc:focus,#pl-pick:hover,#pl-pick:focus{background:rgba(7,20,33,.92)!important;color:#e3eef8}#pl-loc.on,#pl-pick.on{color:#6bc8ff!important}#pl-loc.busy svg{animation:plsp 1s linear infinite}@keyframes plsp{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){#pl-sheet{transition:none}#pl-loc.busy svg{animation:none}}
.leaflet-popup-content-wrapper{max-width:calc(100vw - 24px)}#overlay-legend{max-width:310px;white-space:normal!important}@media (max-width:1000px){#overlay-legend{max-height:30dvh;overflow-y:auto;pointer-events:auto!important}}`; document.head.appendChild(st);

// ── 接到地圖 ───────────────────────────────
const sync = ()=>{ clearTimeout(_q); _q = setTimeout(()=>{ render(); if(window.Exits) Exits.render(); }, 30); };
map.on('moveend zoomend', ()=>{ if(!kinds().length){ if(G) clear(); return; } const z = Math.round(map.getZoom()); if(box && box.contains(map.getBounds()) && z === map._plz){ tidy(); return houses(); } map._plz = z; sync(); });
const Loc = L.Control.extend({options:{position:'topleft'}, onAdd(){ const c = L.DomUtil.create('div', 'leaflet-bar leaflet-control'), a = L.DomUtil.create('a', '', c); a.id = 'pl-loc'; a.href = '#'; a.title = '我的位置'; a.setAttribute('role', 'button'); a.setAttribute('aria-label', '我的位置'); a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.500"/><circle cx="12" cy="12" r="1.600" fill="currentColor" stroke="none"/><path d="M12 2.500v3M12 18.500v3M2.500 12h3M18.500 12h3"/></svg>'; L.DomEvent.on(a, 'click', e=>{ L.DomEvent.stop(e); me || a.classList.contains('busy') ? locOff() : locate(); }); const p = L.DomUtil.create('a', '', c); p.id = 'pl-pick'; p.href = '#'; p.title = '選地點：看附近資訊與路線（也可以在地圖上按右鍵，手機長按）'; p.setAttribute('role', 'button'); p.setAttribute('aria-label', '選地點'); p.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.500c4.500-5 7-8.400 7-11.700a7 7 0 0 0-14 0c0 3.300 2.500 6.700 7 11.700z"/><circle cx="12" cy="9.700" r="2.500"/></svg>'; L.DomEvent.on(p, 'click', e=>{ L.DomEvent.stop(e); if(picking) return pick(null); if(p.classList.contains('on')) return closeCard(); pick(c=>spot(c), null, '點一下要查的位置'); p.classList.add('on'); }); L.DomEvent.disableClickPropagation(c); return c; }}); map.addControl(new Loc());
//  雨量情境改變：打開著的卡片重算（適合的收容所、避開淹水的路線都會變）
if(window.Rain) Rain.on(()=>{ const t = sheet && sheet.classList.contains('on') && sheet.querySelector('.pc-tabs [aria-selected=true]'); if(re_ && t) re_(t.dataset.t); });
document.addEventListener('keydown', e=>{ if(e.key === 'Escape'){ if(picking) pick(null); else if(cardKey) closeCard(); } });
//  名冊上的公開電話（FORMOSA 說問電話時用）
async function phone(i){ await load(); const s = P.s.find(s=>s.i === i); if(!s) return ''; for(const r of s.r){ const f = await raw(s, r).catch(()=>null), t = f && (f.tel || f.phone); if(t) return telTxt(String(t).split(/[,、;；]/)[0].trim()); } return ''; }
window.Places = {phone, esc, fit, depth4, K, glyph, sync, render, open, close:closeCard, card, links, load, list, legend, around, near, find, locate, locOff, pos, house, houses, spot, show, place:place_, pin, pick, goods, flood, dist, km, dry, rainShelter, tel, plainText, at:0, get here(){ return here; }, get key(){ return cardKey; }, get data(){ return P; }, get HB(){ return HB; }, _M:M};
})();
