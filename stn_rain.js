/* 雨區畫在測站的位置上（資料：data.json 的 stn，由 stn_field.py 產生）
   鄉鎮的雨量是「鄉鎮內最大的那一站」。以前把這個值放在鄉鎮中心點再平滑，秀林鄉這種大鄉鎮只要一站雨大，整片都變成熱區。
   現在：已經下的雨用每一站的實測；預報依「這個鄉鎮的雨通常落在哪幾站」分配，最大的一站＝表上的數字，極端值不會被抹平。
   平滑用 Barnes 逐次修正（Barnes 1964；Koch 等 1983），三遍之後再把沒還原的極端值補回那一站附近，圖上的最大值就是表上的數字。
   已經下的雨，兩站之間有多寬由雷達決定、量由測站決定（radar_day.py；Sinclair & Pegram 2005；Goudenhoofdt & Delobbe 2009）；成績比只用測站好的時候才採用。
   數值都由後端算好，這裡只負責把它畫出來。 */
(function(){
'use strict';
const K = [59, 17.7, 5.31], CUT = 9.2;                                   // 每一遍的平滑尺度（平方公里；第一遍約 7.7 公里）；權重小於萬分之一就不算
const km = (lo, la)=>[(lo - 121) * 101.9, (la - 23.7) * 110.8];
let D = null;                                                            // {n, lo, la, ti, tn, o:[每天], r:[每天]}

const un = async (s, C)=>new C(await new Response(new Blob([Uint8Array.from(atob(s), c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
//  資料換了就重讀；沒有 stn 的舊快照回到原本的畫法
let seq = 0;
async function setData(d){
  const q = d && d.stn, me = ++seq; D = null; if(!q || !Array.isArray(q.s) || !q.s.length) return false;
  try{
    const n = q.s.length, o = await un(q.o, Uint16Array), r = await un(q.r, Uint8Array); if(me !== seq) return false;
    const T = (d.townships || []).map(t=>(t.county || '') + (t.township || '')), at = new Map(TOWNSHIPS.map((t, i)=>[t.county + t.township, i])), S = {n, lo:[], la:[], ti:[], o:[], r:[]}, has = new Set();
    q.s.forEach(s=>{ const i = at.get(T[s[2]]); S.lo.push(s[0]); S.la.push(s[1]); S.ti.push(i == null ? -1 : i); has.add(i); });
    //  沒有測站的鄉鎮：放一個中心點，值就是鄉鎮值
    TOWNSHIPS.forEach((t, i)=>{ if(!has.has(i) && t.lat != null && t.lng > 119.2 && t.lng < 122.1 && t.lat > 21.8 && t.lat < 25.45){ S.lo.push(t.lng); S.la.push(t.lat); S.ti.push(i); } });
    S.m = S.lo.length; S.on = o.length / n; S.rn = r.length / n; S.O = o; S.R = r; S.date = q.date; D = S; return true;
  }catch(e){ console.warn('測站雨區', e.message); return false; }
}
const obs = (day, s)=>{ if(s >= D.n || day < 0 || day >= D.on) return NaN; const v = D.O[day * D.n + s]; return v === 65535 ? NaN : v / 2; };
const rat = (day, s)=>s >= D.n ? 1 : D.R[Math.max(0, Math.min(D.rn - 1, day)) * D.n + s] / 200;

/*  分配。V(t)＝這個時段鄉鎮的雨量；V0(t)＝其中已經下的（實測）；od＝實測用到哪幾天 [[往前第幾天, 權重]…]；w(t)＝預報落在哪幾天 [[第幾天, 雨量]…]  */
function alloc(V, V0, od, w){
  const N = TOWNSHIPS.length, out = new Float32Array(D.m).fill(NaN), by = D.by || (D.by = (()=>{ const a = Array.from({length:N}, ()=>[]); D.ti.forEach((i, s)=>{ if(i >= 0) a[i].push(s); }); return a; })());
  for(let i = 0; i < N; i++){
    const S = by[i]; if(!S.length) continue; const t = TOWNSHIPS[i], v = V(t); if(v == null || !isFinite(v)) continue;
    const v0 = Math.min(v, Math.max(0, V0 ? V0(t) || 0 : 0)), v1 = v - v0, W = v1 > 0 ? w(t).filter(x=>x[1] > 0) : [], ob = S.map(s=>{ let a = 0; for(const [d, k] of od || []) a += obs(d, s) * k; return a; });
    let om = -1, oi = -1; ob.forEach((x, j)=>{ if(x > om){ om = x; oi = j; } });
    let rm = 0; const r = S.map(s=>{ let a = 0, b = 0; for(const [d, k] of W){ a += rat(d, s) * k; b += k; } a = b ? a / b : rat(0, s); if(a > rm) rm = a; return a; });
    S.forEach((s, j)=>{
      const q = rm > 0 ? r[j] / rm : 1;
      if(v0 > 0 && om > 0) out[s] = isFinite(ob[j]) ? (j === oi ? v : ob[j] / om * v0 + q * v1) : v1 > 0 ? q * v : NaN;       // 最大的測站＝表上的數字
      else if(v0 > 0) out[s] = q * v;                                                                                         // 鄉鎮內沒有實測（值取自鄰近站）
      else out[s] = v1 > 0 ? q * v1 : isFinite(ob[j]) || !(od && od.length) || s >= D.n ? 0 : NaN;                             // 確定沒下雨；沒回報的站留空，由旁邊的站補
    });
  }
  return out;
}
//  目前畫面的時段
function values(){
  if(!D || mode !== 'rain') return null;
  const V = t=>{ const a = getAccum(t); return a && a.totalRain != null ? a.totalRain : null; }, F = MODEL_FIELD[forecastModel] || 'qpf_best', nowH = (Date.now() - SEG_EPOCH().getTime()) / 36e5;
  const days = (a, b)=>t=>{ const q = getQpfArr(t, F), m = new Map(); for(let s = Math.max(0, a); s <= b; s++){ const d = s >> 2; m.set(d, (m.get(d) || 0) + (q[s] || 0)); } return [...m]; };
  if(winKey === 'radar') return alloc(V, null, null, ()=>[[0, 1]]);
  if(_hourIdx != null){ const d = Math.floor((Math.floor(nowH) + _hourIdx) / 24); return _hourIdx < 0 ? alloc(V, V, [[-Math.min(0, d), 1]], ()=>[]) : alloc(V, null, null, ()=>[[Math.max(0, d), 1]]); }
  if(winKey.startsWith('cw')) return alloc(V, null, null, days(segFrom, segTo));
  if(key_is_today_window(segFrom, segTo)) return alloc(V, t=>(t.daily_rain || [])[0], [[0, 1]], days(_nowSeg(), 3));
  const od = []; for(let s = segFrom; s <= Math.min(segTo, winKey === 'custom' ? _nowSeg() : -1); s++){ const d = -Math.floor(s / 4), x = od.find(y=>y[0] === d); if(x) x[1] += .25; else od.push([d, .25]); }
  if(winKey === 'custom'){ const c = new Map(), sp = t=>{ let x = c.get(t); if(!x) c.set(t, x = getAccum(t)); return x; }; return alloc(t=>{ const a = sp(t); return a ? a.totalRain : null; }, t=>{ const a = sp(t); return a && a.span ? a.span.obs : 0; }, od, days(Math.max(0, _nowSeg()), segTo)); }
  return segTo < 0 ? alloc(V, V, od, ()=>[]) : alloc(V, null, null, days(segFrom, segTo));
}

// ── 畫成格點：位置固定，權重只算一次，之後每一張圖只要幾毫秒 ──
function op(P, C){                                                       // P、C：[[x,y]…]（公里）
  const idx = P.map((_, i)=>i).sort((a, b)=>P[a][1] - P[b][1]), ys = idx.map(i=>P[i][1]), R = Math.sqrt(K[0] * CUT);
  const lo = y=>{ let a = 0, b = ys.length; while(a < b){ const m = (a + b) >> 1; ys[m] < y ? a = m + 1 : b = m; } return a; };
  const make = Q=>K.map(()=>({s:new Uint32Array(Q.length + 1), i:[], w:[]}));
  const fill = Q=>{ const L = make(Q), at = new Int32Array(P.length).fill(-1), ad = new Float64Array(P.length).fill(1e18);      // at＝每一站落在哪一格
    Q.forEach((q, c)=>{ for(let k = lo(q[1] - R); k < idx.length && ys[k] <= q[1] + R; k++){ const p = idx[k], dx = q[0] - P[p][0], dy = q[1] - P[p][1], d = dx * dx + dy * dy; if(d < ad[p]){ ad[p] = d; at[p] = c; } for(let j = 0; j < 3; j++) if(d <= CUT * K[j]){ L[j].i.push(p); L[j].w.push(Math.exp(-d / K[j])); } } for(let j = 0; j < 3; j++) L[j].s[c + 1] = L[j].i.length; });
    L.forEach(l=>{ l.i = Uint16Array.from(l.i); l.w = Float32Array.from(l.w); }); return {L, at:at.map((c, p)=>ad[p] < 9 ? c : -1), n:Q.length}; };
  return {c:fill(C), p:fill(P), xy:C};
}
function pass(L, n, v, ok, out){ for(let c = 0; c < n; c++){ let a = 0, b = 0; for(let k = L.s[c], e = L.s[c + 1]; k < e; k++){ const i = L.i[k]; if(ok[i]){ a += L.w[k] * v[i]; b += L.w[k]; } } if(b > 1e-9) out[c] += a / b; } }
function apply(O, v, peak){
  const n = v.length, ok = Uint8Array.from(v, x=>isFinite(x) ? 1 : 0), G = new Float32Array(O.c.n), P = new Float32Array(n), r = Float32Array.from(v);
  for(let j = 0; j < 3; j++){ pass(O.c.L[j], O.c.n, r, ok, G); if(j < 2 || peak){ pass(O.p.L[j], n, r, ok, P); for(let i = 0; i < n; i++) r[i] = v[i] - P[i]; } }
  //  雨大的站緊鄰雨小的站（常在鄉鎮交界的山上）時，平滑會把大的壓低：把還沒還原的部分補回那一站附近約 2 公里，站所在的那一格就是該站的值
  if(peak){ const L = O.c.L[2]; for(let c = 0; c < G.length; c++){ let m = 0; for(let k = L.s[c], e = L.s[c + 1]; k < e; k++){ const i = L.i[k]; if(ok[i] && r[i] > 0) m = Math.max(m, r[i] * L.w[k] * L.w[k]); } G[c] += m; } O.c.at.forEach((c, i)=>{ if(c >= 0 && ok[i] && v[i] > G[c]) G[c] = v[i]; }); }
  //  修正會有一點過衝：不讓任何一格高過附近（約 13 公里內，沒有就 23 公里）測站的最大值，圖上不會出現沒人量到的雨量
  const A = O.c.L[1], B = O.c.L[0]; for(let c = 0; c < G.length; c++){ if(!(G[c] > 0)){ G[c] = 0; continue; } let m = -1; for(const L of [A, B]){ for(let k = L.s[c], e = L.s[c + 1]; k < e; k++) if(ok[L.i[k]] && v[L.i[k]] > m) m = v[L.i[k]]; if(m >= 0) break; } if(m >= 0 && G[c] > m) G[c] = m; } return G;
}
// ── 雷達的形狀：只用在已經下的雨 ──
const LIVE = ()=>{ const m = /^([\w-]+)\.github\.io$/.exec(location.hostname), q = location.pathname.split('/')[1]; return window.FORMOSA_LIVE || (m && q ? `https://raw.githubusercontent.com/${m[1]}/${q}/live/now/` : /^(|localhost|127\..*)$/.test(location.hostname) ? 'https://raw.githubusercontent.com/chiao-ntu/rainfall-monitor/live/now/' : 'live/now/'); };
let QD = null, qAt = 0; const RG = new Map();
function radarLoad(){ if(Date.now() - qAt < 6e5) return; qAt = Date.now(); const u = LIVE(), v = Math.floor(Date.now() / 6e5); RG.clear();
  fetch(`${u}meta.json?v=${v}`).then(r=>r.ok ? r.json() : null).then(async m=>{ const q = m && m.qday; if(!q || !q.d) return; const N = {...q, g:{}};
    await Promise.all(Object.keys(q.d).filter(k=>good(q, k)).map(async k=>{ const b = await fetch(`${u}qd${k}.bin?v=${q.d[k].n || 0}`); if(!b.ok) return; const a = await new Response((await b.blob()).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer(), x = new Uint16Array(a.slice(24)); if(x.length === q.nx * q.ny) N.g[k] = Float32Array.from(x, z=>z / 10); }));
    QD = N; if(Object.keys(N.g).length && D && mode === 'rain' && typeof renderLayer === 'function') renderLayer(); }).catch(e=>console.warn('雷達雨區', e.message)); }
const good = (q, k)=>{ const c = q.d[k] && q.d[k].cv; return c ? c[1] < c[0] : !!q.use; };      // 那一天考過就看那一天，還沒考（今天）看最近幾天合計
const dayKey = n=>{ const d = new Date(Date.parse(D.date + 'T00:00:00Z') - n * 864e5); return d.toISOString().slice(0, 10).replace(/-/g, ''); };
//  目前時段裡已經下的部分：{v:每一站, days:[往前第幾天…]}；不是整天的時段不套
function rained(all){
  if(_hourIdx != null || winKey === 'radar' || winKey === 'custom' || winKey.startsWith('cw')) return null;
  if(key_is_today_window(segFrom, segTo)){ const V0 = t=>{ const a = getAccum(t), o = (t.daily_rain || [])[0]; return a && a.totalRain != null && o != null ? Math.min(a.totalRain, o) : null; }; return {v:alloc(V0, V0, [[0, 1]], ()=>[]), days:[0], part:true}; }
  if(segTo >= 0 || segFrom % 4 || (segTo + 1) % 4) return null; const days = []; for(let s = segFrom; s <= segTo; s += 4) days.push(-Math.floor(s / 4)); return {v:all, days};
}
const radarAt = (g, x, y)=>{ const a = (x / 101.9 + 121 - QD.x0) / QD.s, b = (y / 110.8 + 23.7 - QD.y0) / QD.s; if(a < 0 || b < 0 || a > QD.nx - 1.001 || b > QD.ny - 1.001) return 0; const i = a | 0, j = b | 0, f = a - i, h = b - j, o = j * QD.nx + i; return (g[o] * (1 - f) + g[o + 1] * f) * (1 - h) + (g[o + QD.nx] * (1 - f) + g[o + QD.nx + 1] * f) * h; };
//  B＝只用測站畫出來的；回傳換上雷達形狀之後的。O.xy＝每一格的位置
function shaped(O, all, B){
  if(!D.date) return B; radarLoad(); if(!QD) return B; const w = rained(all); if(!w) return B; const G = w.days.map(d=>QD.g[dayKey(d)]); if(G.some(x=>!x)) return B;
  const g = G.length === 1 ? G[0] : G[0].map((_, i)=>G.reduce((a, x)=>a + x[i], 0)), v = w.v, n = v.length, ok = Uint8Array.from(v, x=>isFinite(x) ? 1 : 0), nc = O.c.n, rs = Float32Array.from(D.pt, p=>radarAt(g, p[0], p[1])), rc = O.xy.map(p=>radarAt(g, p[0], p[1]));
  const m = (S, k, x)=>{ const o = new Float32Array(k); pass(S.L[0], k, x, ok, o); return o; }, lim = x=>Math.max(.2, Math.min(5, x)), fc = m(O.c, nc, v), a = m(O.c, nc, rs), fp = m(O.p, n, v), b = m(O.p, n, rs), e = Float32Array.from(v, (x, i)=>x - rs[i] * lim((fp[i] + .5) / (b[i] + .5)));
  const M = new Float32Array(nc), P = new Float32Array(n), r = Float32Array.from(e); for(let j = 0; j < 3; j++){ pass(O.c.L[j], nc, r, ok, M); if(j < 2){ pass(O.p.L[j], n, r, ok, P); for(let i = 0; i < n; i++) r[i] = e[i] - P[i]; } }
  const base = w.part ? apply(O, v, true) : null, out = new Float32Array(nc), A = O.c.L[0];
  for(let c = 0; c < nc; c++){ let x = Math.max(0, rc[c] * lim((fc[c] + .5) / (a[c] + .5)) + M[c]); if(base) x = Math.max(0, B[c] + x - base[c]); if(!(x > 0)) continue; let q = -1; for(let k = A.s[c], z = A.s[c + 1]; k < z; k++){ const i = A.i[k]; if(isFinite(all[i]) && all[i] > q) q = all[i]; } out[c] = q >= 0 ? Math.min(x, q) : x; }      // 雷達只決定形狀，量不會高過附近任何一站
  O.c.at.forEach((c, i)=>{ if(c >= 0 && isFinite(all[i]) && all[i] > out[c]) out[c] = all[i]; }); return out;
}
const ops = new Map();
function cached(key, P, C){ let o = ops.get(key); if(!o){ if(ops.size > 5) ops.clear(); ops.set(key, o = op(P, C())); } return o; }
const mercCells = (NX, NY, [[la0, lo0], [la1, lo1]])=>()=>{ const m0 = _mercY(la0), m1 = _mercY(la1), C = []; for(let y = 0; y < NY; y++){ const la = (Math.atan(Math.exp(m1 - y / NY * (m1 - m0))) * 2 - Math.PI / 2) * 180 / Math.PI; for(let x = 0; x < NX; x++) C.push(km(lo0 + x / NX * (lo1 - lo0), la)); } return C; };
const sig = ()=>`${D.m}|${D.lo[0]}|${D.la[D.m - 1]}|${D.lo[D.m >> 1]}`;
//  回傳 null＝不適用（不是雨量、或舊快照沒有測站資料）、false＝這個時段沒有資料
//  地圖「渲染」：雨量用測站；其他圖層（ETR2%、風、氣溫…）本來就是鄉鎮的值，用鄉鎮中心點，但同樣做三遍修正
function raster(NX, NY, box){ const v = values(); if(v && v.reduce((a, x)=>a + (isFinite(x) ? 1 : 0), 0) < 10) return false; if(!v) return null; const O = cached(`s|${NX}|${sig()}`, D.pt || (D.pt = D.lo.map((x, i)=>km(x, D.la[i]))), mercCells(NX, NY, box)), B = apply(O, v, true); try{ return shaped(O, v, B); }catch(e){ console.warn('雷達雨區', e.message); return B; } }
function points(NX, NY, box, P){ return apply(cached(`t|${NX}|${P.length}|${P[0][0]}|${P[P.length - 1][1]}`, P.map(p=>km(p[0], p[1])), mercCells(NX, NY, box)), Float32Array.from(P, p=>p[2])); }
//  對照面板：經緯度等距格點（由南往北），B＝鄉鎮→雨量，w＝預報落在哪幾天
function lattice(g, B, w){ if(!D) return null; const v = alloc(t=>B.get(t.county + t.township), null, null, w); return apply(cached(`g|${g.nx}|${sig()}`, D.pt || (D.pt = D.lo.map((x, i)=>km(x, D.la[i]))), ()=>{ const C = []; for(let j = 0; j < g.ny; j++) for(let i = 0; i < g.nx; i++) C.push(km(g.x0 + (i + .5) * g.d, g.y0 + (j + .5) * g.d)); return C; }), v, true); }
window.StnRain = {setData, values, raster, points, lattice, ready:()=>!!D, data:()=>D, _op:op, _apply:apply, radar:()=>QD, _radar:q=>{ QD = q; qAt = Date.now(); }};
})();
