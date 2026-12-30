/* 氣象署官方時段：08–20、20–08 時與兩個 24 小時，直接用官方圖那一張的雨量，不切成 0–24 時；以及和氣象署對照的面板。
   為什麼需要：定量降水預報以 08–20、20–08 時發布，官網的節日圖以整天（0–24 時）計，FORMOSA 也是整天。
   時段不同，雨跨過午夜時熱區就對不上，所以比對時兩邊要用同一個時段。
   官方雨區：cwa_qpf_src/grid.json（由官方圖逐像素讀出的 0.02 度格點，cwa_field.py 產生）。 */
(function(){
'use strict';
const $ = id=>document.getElementById(id), p2 = n=>('0' + n).slice(-2), WD = '日一二三四五六';
//  官方圖的色階（下界 → 顏色），和官網同一套；左右兩張圖用同一把尺
const BAND = [[300, 253, 201, 255], [200, 251, 0, 255], [150, 201, 0, 204], [130, 150, 0, 153], [110, 153, 0, 0], [90, 204, 0, 0], [70, 255, 0, 0], [50, 255, 149, 0], [40, 255, 200, 0], [30, 255, 251, 3], [20, 57, 255, 3], [15, 5, 153, 2], [10, 3, 99, 255], [5, 5, 155, 255], [2, 3, 200, 255], [1, 156, 252, 255], [.5, 194, 194, 194]];
const HI = {300:300, 200:300, 150:200, 130:150, 110:130, 90:110, 70:90, 50:70, 40:50, 30:40, 20:30, 15:20, 10:15, 5:10, 2:5, 1:2, .5:1, 0:0};
const mm = v=>{ for(const b of BAND) if(v > b[0] + 1e-6) return b; return null; };                        // 值是色帶上界：20 毫米屬於 15–20 那一色
const PB = [[90, 8, 48, 107], [70, 8, 81, 156], [50, 33, 113, 181], [30, 66, 146, 198], [20, 107, 174, 214], [10, 158, 202, 225], [0, 222, 235, 247]];
const pc = v=>{ for(const b of PB) if(v > b[0]) return b; return null; };
let W = [], IS = '', G = null, gp = null;                                                                  // 官方窗、發布時間、格點
const ep = ()=>SEG_EPOCH().getTime(), hr = s=>Math.round((_tpeMs(s) - ep()) / 36e5);
function setData(d){ const a = ((d && d.cwa_qpf_windows) || []).filter(w=>!w.gap_fill && w.start && w.end).sort((x, y)=>x.start < y.start ? -1 : 1).slice(0, 4), i = (d && d.cwa_qpf_issued) || ''; if(i !== IS){ G = gp = null; } W = a; IS = i; menu(); }
//  時段：0–3＝四張官方圖，4、5＝相鄰兩張合起來的 24 小時
function per(k){ const n = W.length; if(k < 4) return k < n ? {i:[k], a:hr(W[k].start), b:hr(W[k].end)} : null; const j = (k - 4) * 2; return j + 1 < n ? {i:[j, j + 1], a:hr(W[j].start), b:hr(W[j + 1].end)} : null; }
const dt = h=>new Date(ep() + h * 36e5);
function name(k, wd){ const p = per(k); if(!p) return ''; const a = dt(p.a), b = dt(p.b); return `${a.getMonth() + 1}/${a.getDate()}${wd ? `（${WD[a.getDay()]}）` : ''} ${p2(a.getHours())}時–${b.getDate() !== a.getDate() ? `${b.getMonth() + 1}/${b.getDate()} ` : ''}${p2(b.getHours())}時`; }
const cur = ()=>{ const m = /^cw(\d)$/.exec(winKey); return m ? +m[1] : null; };
const official = m=>m === 'cwa' || m === 'cwaf';
//  某鄉鎮在這個時段的雨量。氣象署＝那一張（兩張）官方圖的值；其他模式＝依小時重疊比例加總，才是同一段時間的比較
function rain(t, k, field, m){
  const p = per(k); if(!p) return null;
  if(official(m) && t.cwa_win && t.cwa_win.length){ let s = 0; for(const i of p.i){ if(t.cwa_win[i] == null) return null; s += t.cwa_win[i]; } return Math.round(s * 10) / 10; }
  const q = getQpfArr(t, field); let s = 0; for(let h = p.a; h < p.b; h++){ const v = q[Math.floor(h / 6)]; if(v == null) return null; s += v / 6; } return Math.round(s * 10) / 10;
}

// ── 官方雨區 ──
const un = async (s, C)=>new C(await new Response(new Blob([Uint8Array.from(atob(s), c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
function grid(){
  if(!gp) gp = fetch(`cwa_qpf_src/grid.json?v=${encodeURIComponent(IS)}`).then(r=>{ if(!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then(async j=>{
    if(!IS || j.issued.slice(0, 13) !== IS.slice(0, 13)) throw new Error('官方雨區和目前採用的不是同一報');
    const g = {x0:j.x0, y0:j.y0, d:j.d, nx:j.nx, ny:j.ny, h:new Map(), issued:j.issued}, b = await un(j.land, Uint8Array); g.land = i=>b[i >> 3] >> (7 - (i & 7)) & 1;
    for(const w of j.win) g.h.set(`${hr(w.s + ':00')}_${hr(w.e + ':00')}`, shore(await un(w.v, Uint16Array), g)); return G = g; });
  return gp;
}
//  海上的格子用旁邊陸地的值補（往外 4 格），平滑時海岸邊才不會被沖淡
function shore(v, g){ const {nx, ny} = g, N = nx * ny; let L = Uint8Array.from({length:N}, (_, i)=>g.land(i)); for(let i = 0; i < N; i++) if(!L[i]) v[i] = 0;
  for(let k = 0; k < 4; k++){ const M = L.slice(); for(let y = 1; y < ny - 1; y++) for(let x = 1; x < nx - 1; x++){ const i = y * nx + x; if(L[i]) continue; let s = 0, n = 0; for(const d of [-1, 1, -nx, nx, -nx - 1, -nx + 1, nx - 1, nx + 1]) if(L[i + d]){ s += v[i + d]; n++; } if(n){ v[i] = Math.round(s / n); M[i] = 1; } } L = M; } return v; }
//  任意起訖（小時）的官方雨量場：12 小時圖決定總量，6 小時圖決定前後半天各占多少；沒有完整涵蓋就回 null
function field(a, b){
  if(!G) return null; const n = G.nx * G.ny, o = new Float32Array(n); let got = 0;
  for(const [k, v] of G.h){ const [s, e] = k.split('_').map(Number); if(e - s !== 12) continue; const n1 = Math.max(0, Math.min(b, s + 6) - Math.max(a, s)), n2 = Math.max(0, Math.min(b, e) - Math.max(a, s + 6)); if(!n1 && !n2) continue; got += n1 + n2;
    const x = G.h.get(`${s}_${s + 6}`), y = G.h.get(`${s + 6}_${e}`); for(let i = 0; i < n; i++){ if(!v[i]) continue; const t = x && y ? x[i] + y[i] : 0, f = t ? x[i] / t : .5; o[i] += v[i] / 2 * (f * n1 + (1 - f) * n2) / 6; } }
  return got === b - a ? o : null;
}
//  地圖「渲染」時：氣象署的時段直接畫官方雨區，不用鄉鎮中心點內插（內插會把山區的熱區抹平）
//  先判斷每一格屬於哪一個級距，再平滑級距的邊界：雨量是色帶上界，15–20 毫米那一色的值是 20，直接內插會被畫進 20–40
let asked = '';
function raster(NX, NY, box, bands){
  if(mode !== 'rain' || !official(forecastModel) || _hourIdx != null || winKey === 'radar' || !W.length) return null;
  const k = cur(), now = (Date.now() - ep()) / 36e5, p = k != null ? per(k) : {a:segFrom * 6, b:segTo * 6 + 6}; if(!p || (k == null && p.a < Math.floor(now))) return null;
  if(!G){ if(asked !== IS){ asked = IS; grid().then(()=>renderLayer(), e=>console.warn('官方雨區', e.message)); } return null; }
  const f = field(p.a, p.b); if(!f) return null; for(let i = 0; i < f.length; i++){ let b = 0; while(b < bands.length - 1 && f[i] - .01 >= bands[b].max) b++; f[i] = b + .5; } const [[la0, lo0], [la1, lo1]] = box, m0 = _mercY(la0), m1 = _mercY(la1), g = new Float32Array(NX * NY);
  for(let y = 0; y < NY; y++){ const la = (Math.atan(Math.exp(m1 - y / NY * (m1 - m0))) * 2 - Math.PI / 2) * 180 / Math.PI, Y = (la - G.y0) / G.d - .5, j = Math.floor(Y), v = Y - j; for(let x = 0; x < NX; x++){ const X = (lo0 + x / NX * (lo1 - lo0) - G.x0) / G.d - .5, i = Math.floor(X), u = X - i; if(i < 0 || j < 0 || i + 1 >= G.nx || j + 1 >= G.ny) continue; const q = j * G.nx + i; g[y * NX + x] = (f[q] * (1 - u) + f[q + 1] * u) * (1 - v) + (f[q + G.nx] * (1 - u) + f[q + G.nx + 1] * u) * v; } }
  return {g, bands:bands.map((b, i)=>({max:i + 1, rgb:b.rgb}))};
}

// ── 選單 ──
let box = null;
function menu(){
  if(!box) return; const c = cur(); box.innerHTML = ''; const add = (k, t)=>{ const b = document.createElement('button'); b.className = 'b' + (c === k ? ' on' : ''); b.id = 'bcw_' + k; b.textContent = t; b.onclick = ()=>{ setWin('cw' + k); const m = box.closest('.dd-menu'); if(m) m.style.display = 'none'; }; box.appendChild(b); };
  if(!W.length){ box.textContent = '目前沒有氣象署定量降水預報'; return; }
  [0, 1, 2, 3, 4, 5].forEach(k=>{ if(per(k)) add(k, name(k)); });
}
function pick(k){ const p = per(k); if(!p) return false; segFrom = Math.round(p.a / 6); segTo = Math.round(p.b / 6) - 1; menu(); return true; }

// ── 對照面板 ──
const S = {k:null, day:null, m:'blend'}; let el = null;
const css = `#cwc{position:fixed;z-index:4200;left:50%;top:70px;transform:translateX(-50%);width:min(860px,calc(100vw - 24px));max-height:calc(100dvh - 90px);overflow:auto;padding:14px 18px 16px;box-sizing:border-box;color:var(--ink,#e3eef8);font-size:14px;line-height:1.55;background:var(--panel,#071421);--panel:rgba(7,20,33,.985)}
#cwc h2{font-size:17px;margin:0 34px 8px 0;font-weight:700}#cwc .x{position:absolute;right:12px;top:10px;width:30px;height:30px;border:0!important;background:none;font-size:18px;color:var(--ink2,#a9c6dc);cursor:pointer}
#cwc .r{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0}#cwc .r>span{color:var(--ink3,#7f9db6);font-size:13px;min-width:4.6em}
#cwc .g{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:10px}#cwc .g h3{font-size:14px;margin:0 0 4px;font-weight:700;display:flex;gap:8px;align-items:center;min-height:30px;flex-wrap:wrap}#cwc .g h3 small{font-weight:400;font-size:12px;color:var(--ink3,#7f9db6)}
#cwc canvas{width:100%;max-width:340px;display:block;margin:0 auto;border-radius:6px;background:#0c2233}
#cwc ol{list-style:none;margin:8px 0 0;padding:0;font-size:13px}#cwc li{display:grid;grid-template-columns:8.6em 1fr 4.4em;gap:8px;align-items:center;padding:1px 0;color:var(--ink2,#a9c6dc)}#cwc li.s{color:#fff;font-weight:700}#cwc li i{height:9px;border-radius:0 4px 4px 0;display:block;min-width:2px}#cwc li em{font-style:normal;text-align:right;font-variant-numeric:tabular-nums}
#cwc .k{display:flex;margin:10px 0 0;font-size:11px;color:var(--ink3,#7f9db6)}#cwc .k div{flex:1;text-align:left}#cwc .k i{display:block;height:9px}#cwc .say{margin:10px 0 0;font-size:14px}
@media(max-width:700px){#cwc{top:48px;padding:12px;max-height:calc(100dvh - 110px)}#cwc .g{gap:10px}#cwc li{grid-template-columns:1fr 3.6em}#cwc li i{display:none}#cwc .g h3 small{display:block;width:100%}}`;
const MW = 276, MH = 348 * 1.08 | 0;                                                                       // 1.08＝緯度 23.6 度時經緯度的長寬比
const XY = (lo, la)=>[(lo - 119.3) / 2.76 * MW, (25.34 - la) / 3.48 * MH];
function trace(g, f){ const P = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates; for(const q of P) for(const r of q){ r.forEach((c, i)=>{ const [x, y] = XY(c[0], c[1]); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); } }
function base(cv){ const r = Math.min(2, window.devicePixelRatio || 1) * 1.25; cv.width = MW * r; cv.height = MH * r; const g = cv.getContext('2d'); g.scale(r, r); return g; }
const lines = g=>{ g.beginPath(); COUNTY_GEO.features.forEach(f=>trace(g, f)); g.strokeStyle = 'rgba(20,32,44,.85)'; g.lineWidth = .8; g.stroke(); };
const rgb = c=>c ? `rgb(${c[1]},${c[2]},${c[3]})` : '#fff';
function towns(cv, val, col){ const g = base(cv); TOWN_GEO.features.forEach(f=>{ const v = val.get(f.properties.COUNTYNAME + f.properties.TOWNNAME); g.beginPath(); trace(g, f); g.fillStyle = v == null ? '#8a98a5' : rgb(col(v)); g.fill(); g.strokeStyle = g.fillStyle; g.lineWidth = .4; g.stroke(); }); lines(g); }
const GG = {x0:119.30, y0:21.86, d:.02, nx:138, ny:174};                                                     // 官方格點的範圍（cwa_field.py），右邊的圖用同一個格點，兩張圖才是同一種畫法
function raw(cv, f){ const G = GG, g = base(cv), c = document.createElement('canvas'); c.width = G.nx; c.height = G.ny; const q = c.getContext('2d'), im = q.createImageData(G.nx, G.ny); for(let j = 0; j < G.ny; j++) for(let i = 0; i < G.nx; i++){ const s = j * G.nx + i, d = ((G.ny - 1 - j) * G.nx + i) * 4, b = mm(f[s]); im.data[d] = b ? b[1] : 255; im.data[d + 1] = b ? b[2] : 255; im.data[d + 2] = b ? b[3] : 255; im.data[d + 3] = 255; } q.putImageData(im, 0, 0);
  g.save(); g.beginPath(); TOWN_GEO.features.forEach(t=>trace(g, t)); g.clip(); g.imageSmoothingEnabled = false; g.drawImage(c, 0, 0, MW, MH); g.restore(); lines(g); }
const top = (V, n)=>[...V].filter(x=>x[1] > 0).sort((a, b)=>b[1] - a[1]).slice(0, n);
function list(A, B, col, u){ const s = new Set(B.map(x=>x[0])), m = A.length ? A[0][1] : 1; return `<ol>${A.map(([k, v])=>`<li class="${s.has(k) ? 's' : ''}"><span>${k.replace(/^(...)/, '$1 ')}</span><i style="width:${v / m * 100}%;background:${rgb(col(v))}"></i><em>${u === '%' ? Math.round(v) : v < 10 ? v.toFixed(1) : Math.round(v)}${u}</em></li>`).join('') || '<li>沒有明顯降雨</li>'}</ol>`; }
//  整天：機率常常一大片都是 90%，排鄉鎮沒有意義，改看各縣市的平均
const byCty = V=>{ const c = new Map(); V.forEach((v, k)=>{ if(v == null) return; const n = k.slice(0, 3), x = c.get(n) || [0, 0]; x[0] += v; x[1]++; c.set(n, x); }); return new Map([...c].map(([k, [s, n]])=>[k, Math.round(s / n * 10) / 10])); };
const cty = A=>{ const c = new Map(); if(A.length && A[0][0].length < 5) return A.slice(0, 3).map(x=>x[0]).join('、'); A.forEach(([k])=>c.set(k.slice(0, 3), (c.get(k.slice(0, 3)) || 0) + 1)); return [...c].sort((a, b)=>b[1] - a[1]).slice(0, 3).map(x=>x[0]).join('、'); };
function days(){ const o = []; for(let d = 0; d < 7; d++){ const n = TOWNSHIPS.filter(t=>(t.pop_6h || []).slice(d * 4, d * 4 + 4).filter(v=>v != null).length >= (d ? 4 : 1)).length; if(n > TOWNSHIPS.length * .7) o.push(d); } return o; }
async function draw(){
  const el0 = el, key = `${S.k}|${S.day}|${S.m}`, D = S.day != null, p = D ? {a:S.day * 24, b:S.day * 24 + 24} : per(S.k), A = new Map(), B = new Map(), F = MODEL_FIELD[S.m] || 'qpf_blend';
  TOWNSHIPS.forEach(t=>{ const k = t.county + t.township; if(D){ const v = (t.pop_6h || []).slice(S.day * 4, S.day * 4 + 4).filter(x=>x != null); A.set(k, v.length ? Math.max(...v) : null); const q = getQpfArr(t, F).slice(S.day * 4, S.day * 4 + 4); B.set(k, q.length < 4 || q.some(v=>v == null) ? null : Math.round(q.reduce((x, y)=>x + y, 0) * 10) / 10); } else { A.set(k, rain(t, S.k, 'qpf_cwa', 'cwa')); B.set(k, rain(t, S.k, F, S.m)); } });
  const bt = (id, on, t)=>`<button class="b${on ? ' on' : ''}" data-p="${id}">${t}</button>`, d0 = d=>{ const x = dt(d * 24); return `${x.getMonth() + 1}/${x.getDate()}（${WD[x.getDay()]}）`; }, iss = IS ? `${+IS.slice(5, 7)}/${+IS.slice(8, 10)} ${IS.slice(11, 13)}:30 發布` : '';
  const TA = D ? top(byCty(A), 8) : top(A, 10), TB = D ? top(byCty(B), 8) : top(B, 10), same = TB.filter(x=>TA.some(y=>y[0] === x[0])).length, MO = ['blend', 'best', 'gfs', 'jma', 'ukmo', 'gem', 'icon', 'mf', 'aifs', 'aigfs', 'wrf'].filter(m=>MODEL_FIELD[m] && TOWNSHIPS.some(t=>(t[MODEL_FIELD[m]] || []).some(v=>v != null)));
  el.innerHTML = `<button class="x" aria-label="關閉">×</button><h2>和氣象署對照</h2><div class="r"><span>定量降雨</span>${[0, 1, 2, 3, 4, 5].filter(per).map(k=>bt('k' + k, !D && S.k === k, name(k))).join('')}</div><div class="r"><span>整天</span>${days().map(d=>bt('d' + d, D && S.day === d, d0(d))).join('')}</div>
<p class="say">${TA.length && TB.length ? `氣象署${D ? '降雨機率高的地方' : '的熱區'}在${cty(TA)}，${S.m === 'blend' ? 'FORMOSA' : MODEL_LABEL[S.m] || S.m}的熱區在${cty(TB)}。前 ${TA.length} 名有 ${same} 個相同（白色粗體）。` : '這個時段兩邊都沒有明顯降雨。'}${D ? '官網首頁的節日天氣圖也以整天計。' : ''}</p>
<div class="g"><div><h3>${D ? '氣象署降雨機率' : '氣象署定量降水預報'}<small>${D ? '鄉鎮天氣預報，當天最高；下方為縣市平均' : `${iss}，毫米`}</small></h3><canvas></canvas>${D ? legend(PB, '%') : legend(BAND, '')}${list(TA, TB, D ? pc : mm, D ? '%' : '')}</div>
<div><h3><select class="b">${MO.map(m=>`<option value="${m}"${m === S.m ? ' selected' : ''}>${m === 'blend' ? 'FORMOSA' : MODEL_LABEL[m] || m}</option>`).join('')}</select><small>同一段時間的雨量，毫米</small></h3><canvas></canvas>${legend(BAND, '')}${list(TB, TA, mm, '')}</div></div>`;
  el.querySelector('.x').onclick = close; el.querySelectorAll('[data-p]').forEach(b=>b.onclick = ()=>{ const v = +b.dataset.p.slice(1); if(b.dataset.p[0] === 'k'){ S.k = v; S.day = null; } else S.day = v; draw(); }); el.querySelector('select').onchange = e=>{ S.m = e.target.value; draw(); };
  const [c1, c2] = el.querySelectorAll('canvas'); towns(c1, A, D ? pc : mm);
  //  右邊也畫在測站的位置：整個鄉鎮塗同一色時，大鄉鎮看起來都是熱區，和官方圖沒得比
  const wd = t=>{ const q = getQpfArr(t, F), m = []; for(let h = p.a; h < p.b; h++){ const d = Math.floor(h / 24), v = (q[Math.floor(h / 6)] || 0) / 6; if(m.length && m[m.length - 1][0] === d) m[m.length - 1][1] += v; else m.push([d, v]); } return m; };
  const lat = window.StnRain && StnRain.lattice(GG, B, wd); if(lat) raw(c2, lat); else towns(c2, B, mm);
  if(!D) try{ await grid(); const f = field(p.a, p.b); if(f && el === el0 && key === `${S.k}|${S.day}|${S.m}`) raw(c1, f); }catch(e){ console.warn('官方雨區', e.message); }
}
function legend(T, u){ const L = [...T].reverse().filter(b=>u || b[0] <= 130); return `<div class="k">${L.map(b=>`<div><i style="background:${rgb(b)}"></i>${b[0]}${u}</div>`).join('')}</div>`; }
const key = e=>{ if(e.key === 'Escape') close(); };
function close(){ if(el){ el.remove(); el = null; removeEventListener('keydown', key); } }
function open(){
  if(el) return close(); if(!$('cwc-css')){ const s = document.createElement('style'); s.id = 'cwc-css'; s.textContent = css; document.head.appendChild(s); }
  const c = cur(), d = winKey === 'today' ? 0 : /^day(\d+)$/.test(winKey) ? +winKey.slice(3) - 1 : null; S.k = c != null ? c : per(5) ? 5 : 0; S.day = c == null && d != null && days().includes(d) ? d : W.length ? null : days()[0]; S.m = official(forecastModel) || !MODEL_FIELD[forecastModel] ? 'blend' : forecastModel;
  el = document.createElement('div'); el.id = 'cwc'; el.className = 'pn'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '和氣象署對照'); document.body.appendChild(el); addEventListener('keydown', key); draw();
}
window.CwaWin = {setData, per, name, cur, rain, field, raster, pick, menu, open, grid, wins:()=>W, bind:b=>{ box = b; menu(); }, hi:HI};
})();
