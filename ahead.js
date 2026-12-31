/* 預測時段：災害潛勢、整備量能、影響建物、附近資訊共用同一段時間，預設未來 72 小時，可以改成別的長度或自己拉起訖
   資料是 archive/outlook.json（outlook.py，主排程每小時算好）：每 6 小時一格的 ETR2% 範圍、過去 24 小時雨量、淹水情境，這裡只取選定時段的最高值。
   固定長度（24、48、72 小時、7 天）的 ETR2% 沿用 data.json 的 etr_rng，和其他地方是同一個數字 */
(function(){
'use strict';
const PRE = {'24h':[4, '未來 24 小時'], '48h':[8, '未來 48 小時'], '72h':[12, '未來 72 小時'], '7d':[28, '未來 7 天'], '10d':[40, '未來 10 天']}, KEY = 'formosa-ahead';
const S = {m:'72h', a:4, b:11, d:null, gen:null}, hooks = []; let _p = null;
try{ const v = JSON.parse(localStorage.getItem(KEY) || 'null'); if(v && (PRE[v.m] || v.m === 'c')) S.m = v.m; }catch(e){}      // 只記長度；自訂的起訖隔天就過期，不記
if(S.m === 'c') S.m = '72h';
const today = ()=>{ const d = new Date(Date.now() + 288e5); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
//  現在是第幾段（從資料的第 0 天 0 時起，每 6 小時一段）
const nowSeg = ()=>S.d ? Math.max(S.d.k0, Math.floor((Date.now() + 288e5 - Date.parse(S.d.d0 + 'T00:00:00Z')) / 216e5)) : 0;
//  選定的段：[從第幾段, 到第幾段]（含頭含尾）
const win = ()=>{ const k = nowSeg(), n = S.d ? S.d.n - 1 : k + 39; if(S.m === 'c') return [Math.min(n, k + S.a), Math.min(n, k + S.b)]; return [k, Math.min(n, k + PRE[S.m][0])]; };
const at = s=>{ const d = new Date((S.d ? Date.parse(S.d.d0 + 'T00:00:00Z') : today()) + s * 216e5); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')} 時`; };
const label = ()=>{ if(S.m !== 'c') return PRE[S.m][1]; const [a, b] = win(); return `${at(a)}到 ${at(b + 1)}`; };
const load = ()=>_p || (_p = _loadJsonOnce('archive/outlook.json', '逐段預報').then(d=>{ S.d = d; S.gen = window._dataGenAt; tell(); return d; }).catch(e=>{ console.warn('逐段預報', e.message); _p = null; return null; }));
const pick = (v, a, b, k0)=>{ let m = null; for(let s = Math.max(a, k0); s <= b; s++){ const x = v[s - k0]; if(x != null && (m == null || x > m)) m = x; } return m; };
//  → [低, 中, 高]（ETR2%）；沒有警戒值的鄉鎮回 null
function etr(t){ if(!t) return null; const r = t.etr_rng && t.etr_rng[S.m]; if(r) return r; const e = S.d && S.d.e[t.county + t.township]; if(!e) return S.m !== 'c' && t.etr_rng ? t.etr_rng['7d'] || t.etr_rng['72h'] || null : null; const [a, b] = win(), R = e.map(v=>pick(v, a, b, S.d.k0)); return R[1] == null ? null : R; }
//  時段內任何一刻往回 24 小時的最大雨量（強降雨時）
function rain(k){ const v = S.d && S.d.r[k], [a, b] = win(); return v ? pick(v, a, b, S.d.k0) : null; }
const curve = k=>{ const v = S.d && S.d.r[k], [a, b] = win(); return v ? {t0:Date.parse(S.d.d0 + 'T00:00:00+08:00') + (a + 1) * 216e5, v:v.slice(a - S.d.k0, b + 1 - S.d.k0)} : null; };
const rank = k=>{ const f = S.d && S.d.f[k]; if(!f) return [-1, -1]; let [a, b] = win(), m = -1, h = -1; if(S.m !== 'c') b--; for(let i = 1; i < f.length; i++) if(f[i][0] >= a && f[i][0] <= b){ m = Math.max(m, f[i][1]); h = Math.max(h, f[i][2]); } return [m, h]; };
//  → [預報中間值的淹水情境, 強降雨的]，-1＝還沒到最小的情境
const flood = k=>{ const r = rank(k); return r.map(i=>i < 0 ? -1 : S.d.f[k][0][i]); };
//  時段內 6、12、24 小時累積雨量的最大值 → {24:[預報中間值, 強降雨], 12:…, 6:…}（毫米）；固定長度的時段，最後一格是時段結束後那一段，不算
function mm(k){ const q = S.d && S.d.q && S.d.q[k]; if(!q) return null; const o = S.d.q0, [a, b0] = win(), b = S.m === 'c' ? b0 : b0 - 1, O = {}; for(const [h, n] of [[24, 4], [12, 2], [6, 1]]) O[h] = q.map(v=>{ let m = 0; for(let e = a; e <= b; e++){ let t = 0; for(let i = Math.max(o, e - n + 1); i <= e; i++) t += v[i - o] || 0; if(t > m) m = t; } return m; }); return O; }
//  整備量能要看哪一種情境：-1 不需要撤離、0 只有坡地災害、1 起是 capacity.json 的各級雨量（淹水面積相當的 24 小時雨量，取不低於它的那一級）
function cap(k, t, R){ if(!S.d) return -1; const e = etr(t), m = window.Rain ? Rain.eq24(k, true) : 0, L = R || [200, 350, 500, 650]; if(m >= 100 && Rain.area(k, 0, true) > .05){ const i = L.findIndex(v=>v >= m); return i < 0 ? L.length : i + 1; } return e && e[2] >= 100 ? 0 : -1; }
//  時段內最早什麼時候達到警戒值（強降雨時）、最早什麼時候開始可能淹水 → 每 6 小時一段的起始時間
function first(t){
  if(!t || !S.d) return {}; const k = t.county + t.township, [a, b] = win(), e = S.d.e[k], O = {}; if(e) for(let s = Math.max(a, S.d.k0); s <= b; s++) if((e[2] || [])[s - S.d.k0] >= 100){ O.etr = at(s); break; }
  const f = S.d.f[k]; if(f){ const x = f.slice(1).filter(q=>q[2] >= 0 && q[0] >= a && q[0] <= b).sort((p, q)=>p[0] - q[0])[0]; if(x) O.flood = at(x[0]); } return O;
}
const top = pre=>{ let m = null; if(S.d) for(const k in S.d.r) if(!pre || k.startsWith(pre)){ const v = rain(k); if(v != null && (m == null || v > m)) m = v; } return m; };
const key = ()=>`${S.m}${S.m === 'c' ? win().join('-') : ''}|${S.d ? S.d.at : ''}`;

// ── 控制：下拉選長度；選「自訂」時出現起、迄兩條滑桿（同「自訂範圍」的操作） ─────────
function html(){
  const k = nowSeg(), n = (S.d ? S.d.n : k + 40) - k - 1;
  return `<div class="ah" role="group" aria-label="預測時段"><label>預測時段 <select onchange="Ahead.set(this.value)">${Object.entries(PRE).map(([m, v])=>`<option value="${m}"${m === S.m ? ' selected' : ''}>${v[1]}</option>`).join('')}<option value="c"${S.m === 'c' ? ' selected' : ''}>自訂</option></select></label>`
    + (S.m === 'c' ? ['a', 'b'].map(q=>`<div class="ah-r"><span>${q === 'a' ? '起' : '迄'}</span><button type="button" aria-label="往前 6 小時" onclick="Ahead.step('${q}',-1)">−</button><input type="range" min="0" max="${n}" value="${S[q]}" data-q="${q}" aria-label="${q === 'a' ? '開始時間' : '結束時間'}" oninput="Ahead.drag('${q}',+this.value,this)"><button type="button" aria-label="往後 6 小時" onclick="Ahead.step('${q}',1)">＋</button><b data-v="${q}">${at(q === 'a' ? k + S.a : k + S.b + 1)}</b></div>`).join('') : '') + '</div>';
}
const paint = ()=>document.querySelectorAll('.ah').forEach(e=>{ if(!e.contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') e.outerHTML = html(); });
let _t = 0; const tell = ()=>{ clearTimeout(_t); _t = setTimeout(()=>hooks.forEach(f=>{ try{ f(); }catch(e){ console.warn('預測時段', e.message); } }), 120); };
function set(m){ S.m = PRE[m] ? m : 'c'; try{ localStorage.setItem(KEY, JSON.stringify({m:S.m})); }catch(e){} paint(); load(); tell(); }
function drag(q, v, el){ S[q] = v; if(S.a > S.b){ if(q === 'a') S.b = S.a; else S.a = S.b; } const k = nowSeg(); document.querySelectorAll('.ah').forEach(e=>['a', 'b'].forEach(p=>{ const i = e.querySelector(`[data-q=${p}]`), b = e.querySelector(`[data-v=${p}]`); if(i && i !== el) i.value = S[p]; if(b) b.textContent = at(p === 'a' ? k + S.a : k + S.b + 1); })); tell(); }
const step = (q, d)=>{ const n = (S.d ? S.d.n : 40) - nowSeg() - 1; drag(q, Math.max(0, Math.min(n, S[q] + d))); };
const st = document.createElement('style'); st.textContent = `.ah{font-size:12px;margin:2px 0 6px}.ah label{display:inline-flex;align-items:center;gap:6px}.ah select{font-size:12px;padding:4px 6px;background:#061220;color:#e3eef8;border:1px solid #2a5a7a;border-radius:6px}.ah-r{display:flex;align-items:center;gap:7px;margin-top:6px}.ah-r input{flex:1;min-width:70px;height:6px;accent-color:#3a9adf}.ah-r button{width:26px;height:26px;padding:0;border:1px solid #2a5a7a;background:#0d2035;color:#cfe4f5;border-radius:6px;cursor:pointer;flex:none}.ah-r b{font-weight:600;min-width:6.4em;text-align:right;font-variant-numeric:tabular-nums}
@media (max-width:1000px){.ah{font-size:15px}.ah-r button{width:42px;height:42px;font-size:18px}.ah-r input{height:10px}}`; document.head.appendChild(st);
window.Ahead = {S, PRE, load, win, label, etr, first, rain, curve, flood, mm, cap, top, key, html, paint, set, drag, step, at, on:f=>hooks.push(f)};
})();
