/* 防空避難設施（ask/air/，由 air_shelter.py 整理警政署與各縣市警察局公開的名冊）
   · 一個縣市一個檔，地圖放大到看得見那個縣市才讀；全國約 8 萬處不會一次載進來，記憶體最多留 5 個縣市
   · 縮小看全臺時，以鄉鎮市區為單位畫一個數字；第 12 級以後畫每一處
   · 走到要花多久才是重點（以色列與烏克蘭的經驗都以步行可及範圍評估：Nechausov et al. 2024；Sehida & Chekhov 2023 用 500 公尺），時間由 route.js 依路網計算
   · 每一處都標淹水門檻：地下空間淹水時不能待（避難場所要避開其他災害的範圍：Chen et al. 2018, IJERPH 15, 1261）
   · 沒有公開名冊、或名冊還沒取得的縣市照實寫，不用別的資料猜 */
(function(){
'use strict';
const S = {X:null, C:new Map(), busy:new Set()}, LAST = 21, KEEP = 5, NO = {金門縣:1}, W = 12;
const key = t=>t.county + t.township, on = ()=>!!(_fac.on && _fac.on.air);
let P0 = null; const index = ()=>P0 || (P0 = _loadJsonOnce('ask/air/index.json', '防空避難設施').then(d=>S.X = d).catch(e=>{ P0 = null; throw e; }));
const own = c=>!!(S.X && S.X.c[c] && S.X.c[c][3]), got = ()=>S.X ? Object.values(S.X.c).filter(v=>v[3]).length : 0;      // 縣市警察局的名冊取得了沒（只有鐵路、航空警察局那幾處的不算）
const road = (a, tw)=>{ const s = a.replace(tw.slice(0, 3), '').replace(tw.slice(3), '').replace(/^.{1,4}[村里]/, '').replace(/^\d+鄰/, ''); return s || a; };
async function load(c){
  const o = S.C.get(c); if(o){ S.C.delete(c); S.C.set(c, o); return o; } await index(); const e = S.X.c[c]; if(!e) return [];
  const d = await _loadJsonOnce('ask/air/' + e[0], '防空避難設施'), L = d.s.map((r, i)=>{ const tw = d.tw[r[3]]; return {i:`air${e[0]}${i}`, n:r[0] || road(r[6], tw) || '防空避難設施', c:[r[1] / 1e5, r[2] / 1e5], tw, fl:r[7] || '', z:r[8] || null, r:[{k:'air', i, x:0, n:''}], a:{f:r[4], q:r[5], ad:r[6], d:r[9]}}; });
  S.C.set(c, L); while(S.C.size > KEEP) S.C.delete(S.C.keys().next().value); return L;
}
//  畫面裡（或某一點附近）有哪些縣市
const inView = ()=>{ const b = map.getBounds().pad(.15), R = new Set(); for(const t of TOWNSHIPS) if(b.contains([t.lat, t.lng])) R.add(t.county); const c = map.getCenter(), t = _townAtLatLng(c.lat, c.lng); if(t) R.add(t.county); return [...R]; };
const need = ()=>S.X ? inView().filter(c=>S.X.c[c] && (!own(c) || map.getZoom() >= W)).slice(0, KEEP) : [];
//  給 places.js 畫的清單：{m} 是一整個鄉鎮市區的處數
function list(){
  if(!S.X){ index().then(()=>{ Places.sync(); _renderOverlayLegend(); }).catch(e=>{ console.warn('防空避難設施', e.message); _setOverlayMsg('防空避難設施資料讀不到，稍後再開一次'); setTimeout(()=>_setOverlayMsg(''), 6000); }); return []; }
  const N = need(), miss = N.filter(c=>!S.C.has(c) && !S.busy.has(c)); if(miss.length){ miss.forEach(c=>S.busy.add(c)); Promise.all(miss.map(c=>load(c).catch(e=>console.warn('防空避難設施', c, e.message)).then(()=>S.busy.delete(c)))).then(()=>{ if(on()) Places.sync(); }); }
  const O = N.flatMap(c=>S.C.get(c) || []); if(map.getZoom() < W) O.push(...towns()); return O;
}
let TL = null; function towns(){ if(TL) return TL; return TL = TOWNSHIPS.filter(t=>S.X.t[key(t)] && S.X.t[key(t)][0]).map(t=>({i:'airt' + key(t), n:key(t), c:[t.lng, t.lat], tw:key(t), fl:'', z:null, m:S.X.t[key(t)][0], r:[{k:'air', i:-1, x:0, n:''}]})); }
//  最近的幾處：直線先挑近的，再用路網算走路時間排
async function near(c, n = 3, wet){
  await index(); const R = new Set(TOWNSHIPS.filter(t=>Places.km(c, [t.lng, t.lat]) < 12).map(t=>t.county)), t = _townAtLatLng(c[1], c[0]); if(t) R.add(t.county);
  const L = (await Promise.all([...R].map(x=>load(x).catch(()=>[])))).flat().map(s=>({d:Places.km(c, s.c), s, k:'air'})).filter(x=>x.d < 20 && (wet || !(_haz.flood && Rain.src() && Rain.site(x.s.fl, x.s.tw)))).sort((a, b)=>a.d - b.d).slice(0, Math.max(n * 3, 8)); if(!L.length) return [];
  const T = window.Route ? await Route.times(c, L.map(x=>x.s.c)).catch(()=>null) : null; L.forEach((x, i)=>{ x.t = T && T[i] || (window.Route ? Route.est(x.d) : {walk:x.d * 1172}); }); return L.sort((a, b)=>a.t.walk - b.t.walk).slice(0, n);
}
const ym = s=>s ? `${+s.slice(0, 4)} 年 ${+s.slice(5, 7)} 月` : '', size = s=>[s.a.f ? `地下 ${s.a.f} 層` : '', s.a.q ? `可容納 ${s.a.q.toLocaleString()} 人` : ''].filter(Boolean).join('　');
function rows(s){ const a = s.a, q = S.X.src[a.d] || {}; return _kv('可容納', a.q ? `<b>${a.q.toLocaleString()}</b> 人` : '') + _kv('地下樓層', a.f ? `${a.f} 層` : '名冊沒有寫') + _kv('地址', Places.esc(a.ad)) + (s.fl ? _kv('淹水時', '地下室不適合待，樓上比較安全') : '') + `<div class="src">資料：${Places.esc(q.org || '內政部警政署')}${q.at ? `，${ym(q.at)}取得` : ''}</div>`; }
function legend(){ if(!on() || !S.X) return ''; const n = got(), c = inView().filter(c=>!own(c)), z = map.getZoom(); return `<div style="color:#8fb0c8;font-size:11px;margin:2px 0 0">${n < LAST ? `各縣市名冊已取得 ${n}／${LAST}` : z < W ? '數字是處數，放大看每一處' : ''}${z >= 10 && c.length === 1 ? `<br>${c[0]}${NO[c[0]] ? '沒有公開名冊' : '的名冊還沒取得'}` : ''}</div>`; }
//  一個鄉鎮市區：{n 處數, q 可容納, p 人口, cov 走得到的建物比例, wet 24 小時 500 毫米以內周圍會淹的處數}；名冊還沒取得回 null
async function town(k){ await index(); const v = S.X.t[k]; return v ? {n:v[0], q:v[1], p:v[2], cov:v[3], wet:v[4]} : null; }
//  為什麼查不到
const why = c=>!c ? '' : NO[c] ? `${c}沒有公開名冊，可以到內政部警政署網站的「防空疏散避難專區」查。` : own(c) ? '' : `${c}的名冊還沒取得，可以先到內政部警政署網站的「防空疏散避難專區」查。`;
async function county(c){ await index(); if(!own(c)) return why(c); const e = S.X.c[c], T = Object.entries(S.X.t).filter(([k, v])=>k.startsWith(c) && v[3] != null).sort((a, b)=>a[1][3] - b[1][3]); return `${c}有 ${e[1].toLocaleString()} 處防空避難設施，可以容納 ${e[2].toLocaleString()} 人。${T.length > 1 ? `\n房屋 500 公尺內有防空避難設施的比例，最低的是${T.slice(0, 3).map(([k, v])=>`${k.slice(3)} ${v[3]}%`).join('、')}。` : ''}`; }
window.Air = {S, W, index, why, county, load, list, near, rows, size, legend, town, own, got, on, NO, LAST};
})();
