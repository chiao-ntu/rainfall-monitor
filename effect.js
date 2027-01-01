/* 影響統整：同一場雨，淹水、土石流、大規模崩塌各算各的——影響到哪些村里、多少人、哪些機構、哪些收容所能去
   · 三種災害影響的是不同的人與地方，撤離的時機與能去的地方也不同，所以分開算；合計時扣掉同時在兩種影響範圍內的人，不直接相加
     （Kappes et al. 2012, Natural Hazards 64, 1925；Gill & Malamud 2014, Reviews of Geophysics 52, 680）
   · 人數來自 hazard.json（hazard.py）：淹水用每棟建物周圍的水深 × 村里平均一棟住幾人（Maantay & Maroko 2009, Applied Geography 29, 111），坡地用水保署保全住戶
   · 坡地災害只算雨量達到警戒值的那幾處；自訂雨量只看這場雨本身，預報與案例用有效累積雨量
   · 水災只算影響人數，不推估收容：多半就地垂直避難就好（經濟部水災危險潛勢地區疏散撤離標準作業程序 113.05.27，安全避難處所包含同棟較高樓層；Haynes et al. 2009, Environmental Hazards 8, 291），
     但另外列出一樓淹 1 公尺以上、又住在平房的人；適用水災的收容所照樣標出來。土石流、大規模崩塌才有馬上要收容的人，比例三到五成（國家災害防救科技中心 2019，衛福部 37 場事件）
   · 雨量情境一變就重算，情境列、卡片、面板、整備量能圖都讀這裡，數字只有一份 */
(function(){
'use strict';
const HZ = {
  fl:['淹水', '#5bb4ff', 'M3 15.500c1.500 0 1.500-1 3-1s1.500 1 3 1 1.500-1 3-1 1.500 1 3 1 1.500-1 3-1 1.500 1 3 1v2.200c-1.500 0-1.500-1-3-1s-1.500 1-3 1-1.500-1-3-1-1.500 1-3 1-1.500-1-3-1-1.500 1-3 1zM3 20c1.500 0 1.500-1 3-1s1.500 1 3 1 1.500-1 3-1 1.500 1 3 1 1.500-1 3-1 1.500 1 3 1v2c-1.500 0-1.500-1-3-1s-1.500 1-3 1-1.500-1-3-1-1.500 1-3 1-1.500-1-3-1-1.500 1-3 1zM12 2.500 4 9.500h2V13h12V9.500h2z'],
  df:['土石流', '#ff9a4d', 'M2 5.500 7.500 3l2.500 4 3-1.500 2 4.500 7 9.500V22H2zM7 13.500a1.500 1.500 0 1 0 0 .01zM12 17a1.800 1.800 0 1 0 0 .01zM17 19.500a1.300 1.300 0 1 0 0 .01zM6 18a1.300 1.300 0 1 0 0 .01z'],
  la:['大規模崩塌', '#b996ff', 'M2 22 9 3.500l3.500 5-2 3.500 3 2.500-1.500 3L15 22zM15.500 11l2 3-1.500 2.500 2 2.500-.5 3H22z']};
const KS = ['fl', 'df', 'la'], DEB = [.3, .5];
const icon = (k, d = 18)=>`<svg viewBox="0 0 24 24" width="${d}" height="${d}" fill="${HZ[k][1]}" fill-rule="evenodd" aria-hidden="true"><path d="${HZ[k][2]}"/></svg>`;
let E = null, Z = null, BY = null, _p = null, gen = 0; const memo = new Map();
//  情境的簽章：變了就重算
const sig = ()=>`${Rain.src()}|${_haz.flood}|${Rain.S.h}|${Rain.S.mm}|${Rain.S.win ? Rain.S.win.h + '_' + Rain.S.win.mm : ''}|${Rain.S.ev}|${Rain.fc() ? Ahead.key() : ''}|${Places.at}`; let _sg = '';
const load = ()=>_p || (_p = Promise.all([_loadJsonOnce('hazard.json', '災害影響人口').then(d=>E = d), _loadJsonOnce('bld/slope.json', '警戒值').then(d=>{ Z = d.z; BY = {}; for(const [no, q] of Object.entries(Z)){ const t = q[2].slice(0, q[4]); (BY[t] = BY[t] || []).push(no); } }), Rain.areas(), Places.load().catch(()=>0)]).then(()=>{ memo.clear(); return true; }).catch(e=>{ _p = null; console.warn('災害影響', e.message); return false; }));

// ── 坡地：占警戒值的比例 ─────────────────────────
//  → 1＝剛好達到；沒有警戒值或沒有雨量資料回 null
function pct(no){
  const q = Z && Z[no]; if(!q || !q[1]) return null; if(Rain.cas()){ const v = Cases.etr(Rain.S.ev, q[2].slice(0, q[4])); return v == null ? null : v / q[1]; }
  if(Rain.fc()){ const e = Ahead.etr(TMAP[q[2].slice(0, q[4])]); return e ? (_haz.flood === 'fc' ? e[1] : e[2] ?? e[1]) / 100 : null; } return Rain.cur().mm / q[1];
}
const hit = no=>{ const v = pct(no); return v != null && v >= 1; };

// ── 人數 ─────────────────────────────────
//  hazard.json 的級距之間內插
function near(e, h, mm, k = 'f'){ const v = e && e[k]; if(!v) return 0; let o = 0; for(const q of FR.HS){ if(q === h) break; o += E.step[q].length; } const M = E.step[h], n = M.length; if(mm < M[0]) return mm > 90 ? v[o] * (mm - 90) / (M[0] - 90) : 0; let i = 0; while(i < n - 1 && M[i + 1] <= mm) i++; return i === n - 1 ? v[o + i] : v[o + i] + (v[o + i + 1] - v[o + i]) * (mm - M[i]) / (M[i + 1] - M[i]); }
const share = (v, T)=>{ let m = 0; if(v) for(const x of T){ let o = 0; for(const q of FR.HS){ if(q === x.h) break; o += E.step[q].length; } const M = E.step[x.h]; let i = -1; while(i < M.length - 1 && M[i + 1] <= x.mm) i++; if(i >= 0) m = Math.max(m, v[o + i]); } return m; };
let SH = null; const shel = ()=>{ if(SH) return SH; const L = Places.list('shelter'); if(!L.length) return {}; SH = {}; for(const s of L){ const r = s.r.find(r=>r.k === 'shelter'), x = r && r.x || []; (SH[s.tw] = SH[s.tw] || []).push({s, z:x[0] || 0, cap:x[1] || 0, io:x[2] || 0, dz:x[3]}); } return SH; };
let FC = null; const care = ()=>{ if(FC) return FC; FC = {}; for(const k of ['nurse', 'care', 'disab']) for(const s of Places.list(k)) (FC[s.tw] = FC[s.tw] || []).push({s, k, n:(s.r.find(r=>r.k === k) || {}).n || s.n, fl:(s.r.find(r=>r.k === k) || {}).w ?? s.fl}); if(!Object.keys(FC).length) FC = null; return FC || {}; };
/* → {fl:{n 淹 0.3 公尺以上的人, d 淹 1 公尺以上, h 其中住平房的}, df:{n, hh, L:[[村里, 戶, 人]]}, la:{n, hh, L:[[編號, 聚落, 戶, 人, 村里]]}, all 三種合計（扣掉重複）, need:[低, 高] 坡地災害要收容的人,
      sh:{fl|df|la|all:{cap, ok:[…], no:[…]}, un 要確認的處數}, lv 坡地災害收容夠不夠（0 夠、1 有條件、2 不夠、9 要確認）, care:[{s, k, hz:[災害…]}]} */
//  X＝{h, mm}：改用指定的雨量算（對話裡問「下 500 毫米會怎樣」），不影響地圖上的情境
const asT = X=>{ const [h, mm] = FR.sim(X.h, X.mm); return [{h, l:FR.lvl(h, mm), mm}]; }, siteT = (w, T)=>w ? T.reduce((m, t)=>Math.max(m, FR.cls(FR.codes(w, t.h), t.l)), 0) : 0;
function town(k, X){
  if(!E) return null; const g = sig(); if(g !== _sg){ _sg = g; memo.clear(); } const c = !X && memo.get(k); if(c) return c; const e = E.t[k] || {}, T = X ? asT(X) : Rain.town(k), site = (w, t)=>X ? siteT(w, T) : Rain.site(w, t), hits = no=>X ? !!Z[no][1] && X.mm >= Z[no][1] : hit(no), O = {k, p:e.p || 0, fl:{n:0, d:0, h:0}, df:{n:0, hh:0, L:[], all:0}, la:{n:0, hh:0, L:[], all:0}};
  for(const x of T){ O.fl.d = Math.max(O.fl.d, near(e, x.h, x.mm)); O.fl.h = Math.max(O.fl.h, near(e, x.h, x.mm, 'h')); O.fl.n = Math.max(O.fl.n, near(e, x.h, x.mm, 'g'), O.fl.d); }
  const on = new Set((BY[k] || []).filter(hits)), vil = new Set([...on].filter(no=>no.includes('DF')).map(no=>Z[no][2].slice(Z[no][4]))); O.on = on; O.zones = (BY[k] || []).length;
  for(const [v, [hh, n]] of Object.entries(e.df || {})){ O.df.all += n; if(vil.has(v)){ O.df.L.push([v, hh, n]); O.df.n += n; O.df.hh += hh; } } for(const [no, [nm, hh, n, v]] of Object.entries(e.la || {})){ O.la.all += n; if(on.has(no)){ O.la.L.push([no, nm, hh, n, v]); O.la.n += n; O.la.hh += hh; } }
  const x = e.x || [0, 0, 0], a = share(x[0], T), b = share(x[1], T), la2 = O.la.n - Math.min(O.df.n, O.la.n * x[2]), sl = O.df.n + la2; O.all = O.fl.n + Math.max(0, O.df.n * (1 - a) + la2 * (1 - b));      // 影響人數合計扣掉同時淹水的；要收容的不扣：坡地災害範圍內的人，就算家裡也淹水，一樣要收容
  O.need = [DEB[0] * sl, DEB[1] * sl].map(Math.round); O.sl = sl;
  //  收容所：淹水看適用水災的、坡地看適用土石流的；會淹水或在坡地影響範圍內的都不能去
  const q = {fl:{cap:0, ok:[], no:[]}, df:{cap:0, ok:[], no:[]}, la:{cap:0, ok:[], no:[]}, all:{cap:0, ok:[], no:[]}}; let un = 0, unc = 0; for(const h of shel()[k] || []){ const io = h.io & 1 && !h.dz, wet = site(h.s.fl, k), bad = h.s.z ? '在坡地災害影響範圍' : wet ? `周圍淹 ${_depthTxt(wet)}` : '', it = {s:h.s, cap:h.cap, bad, z:h.z};
    if(!io || !(h.z & 5)){ if((h.io !== 2 && (h.dz || !h.z && !h.s.z))){ un++; unc += h.cap; } continue; } for(const [d, m] of [['fl', 1], ['df', 4], ['la', 4], ['all', 5]]) if(h.z & m){ bad ? q[d].no.push(it) : (q[d].ok.push(it), q[d].cap += h.cap); } }
  for(const d in q){ q[d].ok.sort((p, r)=>r.cap - p.cap); q[d].no.sort((p, r)=>r.cap - p.cap); } O.sh = q; O.un = un; const [lo, hi] = O.need, cap = q.df.cap; let lv = hi < 1 ? 0 : !(shel()[k] || []).length ? 9 : cap >= hi ? 0 : cap < lo ? 2 : 1; if((lv === 1 || lv === 2) && cap + unc >= (lv === 2 ? lo : hi)) lv = 9; O.lv = lv;
  O.care = (care()[k] || []).map(f=>{ const hz = []; if(site(f.fl, k)) hz.push('fl'); for(const no of f.s.z || []) if(on.has(no)) hz.push(no.includes('DF') ? 'df' : 'la'); return {...f, hz:[...new Set(hz)]}; }).filter(f=>f.hz.length);
  if(!X) memo.set(k, O); return O;
}
//  一個範圍（縣市或全臺）的鄉鎮市區
const towns = w=>E ? Object.keys(E.t).filter(k=>!w || k.startsWith(w)).map(k=>town(k)) : [];
//  一層樓平均住幾人（村里人口 ÷ 全村里樓層數合計，同 hazard.py）；一棟＝這個數字 × 樓層數，沒有高度資料的當作 2 層
const per = (k, v)=>{ const q = E.t[k] && E.t[k].v[v]; return q && q[3] ? Math.min(80, q[0] / q[3]) : 1.2; }, flr = h=>h ? Impact.floors(h) : 2;
//  這個鄉鎮市區淹水影響的村里：[[村里, 影響人數, 棟數, 65 歲以上％, 淹 1 公尺以上的人, 其中住平房的人, 淹 1 公尺以上的棟數]…]；每一棟的清單一個縣市一份，用到才載入
async function vill(k, X){
  await _lib('impact.js'); await Impact.base(); const D = await Impact.list(Impact.S.D.c[k.slice(0, 3)]), T = X ? asT(X) : Rain.town(k), e = E.t[k], O = {}; if(!e || !T.length) return []; const ok = D.vill.map(v=>v[0] === k);
  for(let i = 0; i < D.n; i++){ if(!ok[D.v[i]]) continue; let d = 0; for(const x of T){ const th = D.th[x.h]; if(th[2][i] <= x.l) d = 2; else if(!d && th[0][i] <= x.l) d = 1; } if(!d) continue; const v = D.vill[D.v[i]][1], q = O[v] = O[v] || [0, 0, 0, 0, 0], f = flr(D.h[i]); if(d === 2){ q[0] += f; q[4]++; if(D.h[i] && f < 2) q[2] += f; } q[1] += f; q[3]++; }
  return Object.entries(O).map(([v, [a, b, c, nb, nd]])=>{ const q = e.v[v], w = q && q[3] ? per(k, v) : 0; return [v, b * w, nb, q ? q[1] : 0, a * w, c * w, nd]; }).filter(x=>x[1] >= 1).sort((a, b)=>b[1] - a[1]);
}
//  村里的位置
let VC = {}; async function center(k, v){ const c = k.slice(0, 3); if(!VC[c]) VC[c] = _loadJsonOnce('villages/index.json', '村里').then(d=>_loadJsonOnce('villages/' + d.counties[c].file, '村里')).then(d=>d.feats).catch(()=>{ VC[c] = null; return []; }); const f = (await VC[c]).find(f=>f.t === k.slice(3) && f.v.replace(/[\[\]]/g, '') === v); return f ? f.c : null; }
const clear = ()=>{ gen++; memo.clear(); };
Rain.on(clear);
window.Effect = {HZ, KS, asT, per, flr, icon, load, town, towns, vill, center, pct, hit, near, clear, zones:k=>BY && BY[k] || [], get E(){ return E; }, get Z(){ return Z; }, get gen(){ return gen; }};
})();
