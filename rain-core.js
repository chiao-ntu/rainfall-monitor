/* 任意雨量的淹水深度：讀 flood/r{小時}.bin（flood_rain.py）。頁面與背景執行緒（route-worker.js、bld3d-worker.js）共用
   每一格存「下到第幾級雨量，水深就到 0.3、0.5、1、2、3 公尺」，所以任何雨量都能直接查，不必一種雨量載一張圖。
   官方最大情境以內（24 小時 650、12 小時 400、6 小時 350 毫米）是水利署模擬與模擬之間的內插，以上是依地形往上推估 */
(function(G){
'use strict';
const rg = (a, b, s)=>{ const O = []; for(let v = a; v <= b; v += s) O.push(v); return O; };
const HS = [24, 12, 6], DEP = [.3, .5, 1, 2, 3, 5], P0 = {24:90, 12:85, 6:80}, NO = 255, TS = 256, N1 = TS * TS, ZT = 13, OFF = {24:650, 12:400, 6:350}, WRA = {24:[200, 350, 500, 650], 12:[200, 300, 400], 6:[150, 250, 350]};
const MM = {24:[...rg(100, 650, 50), ...rg(700, 2000, 100)], 12:[...rg(100, 600, 50), ...rg(700, 1500, 100)], 6:[...rg(100, 600, 50), ...rg(700, 1000, 100)]};
//  1、3 小時：水利署的淹水模擬最短是 6 小時。各鄉鎮市區的淹水警戒值（水利署訂，國家災害防救科技中心查詢頁 89 區）1、3、6 小時之間的比例相當一致，
//  6 小時是 1 小時的 2.8 倍（89 區的八成在 2.6–3.1）、3 小時的 1.44 倍（1.4–1.5），所以把 1、3 小時雨量換成會造成同樣淹水的 6 小時雨量來查。
//  為什麼用倍數、不用固定差值：拿官方 6、12、24 小時的模擬比對，淹水面積相同時雨量的倍數在各種雨量下幾乎不變（0.5 公尺：1.08–1.17、1.27–1.45），差值會一直變大。
//  理論依據是極端降雨的單尺度特性（Menabde et al. 1999, Water Resources Research 35, 335）
const EQ = {3:1.44, 1:2.8}, DUR = [24, 12, 6, 3, 1]; MM[3] = [...rg(80, 300, 20), ...rg(350, 700, 50)]; MM[1] = [...rg(40, 160, 10), ...rg(180, 300, 20)]; OFF[3] = 240; OFF[1] = 125; P0[3] = P0[6] / 1.44; P0[1] = P0[6] / 2.8; WRA[3] = []; WRA[1] = [];
//  換算後取最接近的一級（50 毫米一級），地圖、人數、棟數用同一個數字
const sim = (h, mm)=>EQ[h] ? [6, snap(6, mm * EQ[h])] : [+h, mm], HB = h=>EQ[h] ? 6 : h;
//  3D 用的八種雨量：中間由顯示卡內插
const NODE = {24:[200, 350, 500, 650, 900, 1200, 1600, 2000], 12:[200, 300, 400, 550, 700, 900, 1200, 1500], 6:[150, 250, 350, 450, 550, 700, 850, 1000]};
const CH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', IX = Object.fromEntries([...CH].map((c, i)=>[c, i]));

// ── 雨量與代碼 ──────────────────────────────
const lvl = (h, mm)=>{ if(EQ[h]) [h, mm] = sim(h, mm); const M = MM[h]; let n = 0; while(n < M.length && M[n] <= mm) n++; return n; };                 // 不超過這個雨量的最大一級（0＝還不到第一級）
const snap = (h, mm)=>MM[h].reduce((a, v)=>Math.abs(v - mm) < Math.abs(a - mm) ? v : a);
const mmOf = (h, c)=>c === NO || !c ? Infinity : EQ[h] ? Math.round(MM[6][c - 1] / EQ[h] / 5) * 5 : MM[h][c - 1];
//  設施的門檻字串（15 字：24、12、6 小時各五碼）→ 五個代碼
const codes = (w, h)=>{ const o = HS.indexOf(HB(h)) * 5, R = []; for(let i = 0; i < 5; i++){ const c = w && w[o + i]; R.push(!c || c === '-' ? NO : IX[c]); } return R; };
const cls = (c, l)=>{ let n = 0; while(n < 5 && c[n] <= l) n++; return n; };                                            // 代碼與級數 → 深度級別 0–5
const four = w=>{ if(!w || w.length < 5) return w || ''; const c = codes(w, 24), v = WRA[24].map(m=>cls(c, lvl(24, m))).join(''); return v === '0000' ? '' : v; };
const start = (w, h)=>mmOf(h, codes(w, h)[0]);                                                                            // 下到多少毫米開始淹 0.3 公尺
//  連續水深（公尺）：在各深度的門檻雨量之間內插；c 可以是陣列，也可以給位移從大陣列取
function depth(c, h, mm, o = 0, s = 1){
  if(EQ[h]) [h, mm] = sim(h, mm);
  if(c[o] === NO || mmOf(h, c[o]) > mm) return 0; let a = P0[h], d = 0; for(let k = 0; k < 5; k++){ const r = mmOf(h, c[o + k * s]); if(mm < r){ if(r === Infinity) return d + (DEP[k] - d) * .5 * Math.min(1, (mm - a) / Math.max(200, a));      // 到上限都到不了下一級：加深不超過半級
      return d + (DEP[k] - d) * (mm - a) / Math.max(1, r - a); } a = r; d = DEP[k]; } return Math.min(5.1, 3 + Math.min(2, (mm - a) / Math.max(150, a) * 2)); }
//  雨量 → 八個節點的權重
function weight(h, mm){ [h, mm] = sim(h, mm); const N = NODE[h], w = new Float32Array(8); if(mm <= P0[h]) return w; if(mm <= N[0]){ w[0] = (mm - P0[h]) / (N[0] - P0[h]); return w; } if(mm >= N[7]){ w[7] = 1; return w; } let i = 0; while(N[i + 1] <= mm) i++; const t = (mm - N[i]) / (N[i + 1] - N[i]); w[i] = 1 - t; w[i + 1] = t; return w; }

// ── 圖磚 ──────────────────────────────────
const H = {}, TC = new Map(), MAX = (G.innerWidth || 2000) < 1000 ? 45 : 90; let bust = '';
async function range(u, a, b){ const r = await fetch(u, {headers:{Range:`bytes=${a}-${b}`}}); if(!r.ok) throw new Error(`${u} HTTP ${r.status}`); const d = await r.arrayBuffer(); return r.status === 200 ? d.slice(a, b + 1) : d; }
const head = h=>H[h = HB(h)] || (H[h] = (async()=>{ const u = `flood/r${h}.bin${bust}`; let b = await range(u, 0, 98303); const n = new DataView(b).getUint32(0, true); if(n + 4 > b.byteLength) b = await range(u, 0, n + 3); const d = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))); if(d.mm.join() !== MM[h].join()) throw new Error('淹水圖資和程式的雨量級距不同'); return {t:d.t, o:n + 4, u}; })().catch(e=>{ delete H[h]; throw e; }));
async function pixels(b){ const im = await createImageBitmap(new Blob([b], {type:'image/webp'}), {premultiplyAlpha:'none', colorSpaceConversion:'none'}), c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(TS, TS * 2) : Object.assign(document.createElement('canvas'), {width:TS, height:TS * 2}), g = c.getContext('2d', {willReadFrequently:true}); g.drawImage(im, 0, 0); if(im.close) im.close(); return g.getImageData(0, 0, TS, TS * 2).data; }
//  存的是和前一級的差：還原成代碼。→ Uint8Array(6×65536)：五個深度＋「四成面積淹到」
function decode(D){ const A = new Uint8Array(N1 * 6); for(let i = 0; i < N1; i++){ const p = i * 4, q = p + N1 * 4, d = [D[p + 1], D[p + 2], D[q], D[q + 1]]; let c = D[p]; A[i] = c; for(let k = 0; k < 4; k++){ c = d[k] && c !== NO ? c + d[k] - 1 : NO; A[i + (k + 1) * N1] = c; } A[i + 5 * N1] = D[q + 2] && D[p] !== NO ? D[p] + D[q + 2] - 1 : NO; } return A; }
//  → 代碼，或 null（這一塊到上限都不會淹）
function tile(h, z, x, y){
  h = HB(h);
  const k = `${h}/${z}/${x}/${y}`; let p = TC.get(k); if(p){ TC.delete(k); TC.set(k, p); return p; }
  p = (async()=>{ const I = await head(h), t = I.t[`${z}/${x}/${y}`]; if(!t) return null; return decode(await pixels(await range(I.u, I.o + t[0], I.o + t[0] + t[1] - 1))); })().then(v=>{ p.v = v; return v; }, async e=>{ TC.delete(k); if(!bust){ bust = `?t=${Date.now()}`; for(const q in H) delete H[q]; return tile(h, z, x, y); } throw e; });      // 排程剛換新檔時目錄和內容可能對不上，重抓一次
  TC.set(k, p); while(TC.size > MAX) TC.delete(TC.keys().next().value); return p;
}
const lng2x = l=>(l + 180) / 360, lat2y = l=>(1 - Math.asinh(Math.tan(l * Math.PI / 180)) / Math.PI) / 2, W13 = TS * 2 ** ZT;
//  一個位置周圍 r 格（一格約 17 公尺）內最早淹到的 → 三種延時各五個代碼
async function site(c, r = 1, hs = HS){
  const X = Math.floor(lng2x(c[0]) * W13), Y = Math.floor(lat2y(c[1]) * W13), O = {}; await Promise.all(hs.map(async h=>{ const R = O[h] = [NO, NO, NO, NO, NO], T = {}; for(let j = -r; j <= r; j++) for(let i = -r; i <= r; i++){ const x = X + i, y = Y + j, k = `${x >> 8}/${y >> 8}`; if(T[k] === undefined) T[k] = await tile(h, ZT, x >> 8, y >> 8); const A = T[k]; if(A) for(let d = 0, p = (y & 255) * TS + (x & 255); d < 5; d++) R[d] = Math.min(R[d], A[p + d * N1]); } })); return O;
}
const text = O=>{ const s = HS.map(h=>(O[h] || [NO, NO, NO, NO, NO]).map(c=>c === NO ? '-' : CH[c]).join('')).join(''); return /[^-]/.test(s) ? s : ''; };
G.FR = {HS, DUR, EQ, HB, sim, MM, DEP, P0, NO, TS, N1, ZT, OFF, WRA, NODE, lvl, snap, mmOf, codes, cls, four, start, depth, weight, head, tile, decode, site, text, lng2x, lat2y, TC};
if(typeof module !== 'undefined') module.exports = G.FR;
})(typeof self !== 'undefined' ? self : globalThis);
