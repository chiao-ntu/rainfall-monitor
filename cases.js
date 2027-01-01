/* 各地的經典降雨案例：情境列的「案例」。資料是 cases.json（cases.py：氣象署 2000 年起逐站日雨量、官方排序集、逐時補抓）
   · 每個地方挑自己的前幾名，不分颱風或其他天氣系統；重播時每個鄉鎮市區用自己當時下過的雨
   · 延時分開看：整場（日雨量）、1、3、6、12、24 小時。同一個地方，1 小時最兇的那場和一整天最兇的那場常常不是同一場
   同一支檔案也放淹水警戒值（Warn；flood/warn.json，水利署訂、國家災害防救科技中心發布） */
(function(){
'use strict';
const J = (f, n)=>_loadJsonOnce(f, n), N = v=>Math.round(v).toLocaleString(), esc = s=>String(s == null ? '' : s).replace(/[&<>"]/g, c=>({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
const COL = {ty:'#ff8a5c', co:'#c9a2ff', mei:'#5fd0c5', sw:'#5bb4ff', ne:'#9fd46a', fr:'#e6c65a'};
let C = null, IX = {}, _p = null, W = null; const S = {h:'d', k:''};
const load = ()=>_p || (_p = Promise.all([J('cases.json', '經典降雨案例').then(d=>{ C = d; d.towns.forEach((t, i)=>IX[t] = i); }), Warn.load()]).then(()=>C).catch(e=>{ _p = null; console.warn('經典降雨案例', e.message); return null; }));
const yr = i=>C.ev[i][0].slice(0, 4), name = i=>{ const e = C && C.ev[i]; return e ? `${e[2]}${/^\d{4} 年/.test(e[2]) ? '' : `（${yr(i)} 年）`}` : ''; };
const day = i=>{ const [a, b] = C.ev[i], f = s=>`${+s.slice(5, 7)}/${+s.slice(8, 10)}`; return `${a.slice(0, 4)}/${f(a)}${a === b ? '' : `–${f(b)}`}`; };
//  某場某地的最大日雨量、有效累積雨量（毫米）；沒有測站資料回 null
const mm = (i, k)=>{ const v = C && C.d[i] && C.d[i][IX[k]]; return v == null || v < 0 ? null : v; }, etr = (i, k)=>{ const v = C && C.e[i] && C.e[i][IX[k]]; return v == null || v < 0 ? null : v; };
//  那幾天的逐時紀錄 → {1:[毫米, 站名, 時間], …}
const hours = (i, k)=>{ const q = C && C.h[k], O = {}; if(q) for(const h in q){ const x = q[h].find(x=>{ const d = x[2].slice(0, 10); return d >= C.ev[i][0] && d <= C.ev[i][1]; }); if(x) O[h] = x; } return O; };
function town(i, k){ if(!C) return []; const O = [], v = mm(i, k), put = (h, m)=>{ const [a, b] = FR.sim(+h, m), l = FR.lvl(a, b); if(l) O.push({h:a, l, mm:b}); }; if(v) put(24, v); for(const [h, x] of Object.entries(hours(i, k))) put(h, x[0]); return O; }
//  這個範圍的前幾名：當地有重大災情的排最前面；鄉鎮市區看自己；縣市、全臺看日雨量 200 毫米（豪雨）以上的鄉鎮市區有幾個
function rank(w, kd){
  const L = C.ev.map((e, i)=>i).filter(i=>!kd || C.ev[i][3] === kd); if(w.length > 3){ const H = C.hit[w] || []; return L.map(i=>[i, mm(i, w) || 0, H.includes(i)]).filter(x=>x[1] >= 50 || x[2]).sort((a, b)=>b[2] - a[2] || b[1] - a[1]); }
  const T = C.towns.map((t, j)=>j).filter(j=>C.towns[j].startsWith(w)); return L.map(i=>{ let n = 0, m = 0; for(const j of T){ const v = C.d[i][j]; if(v >= 200) n++; if(v > m) m = v; } return [i, m, n]; }).filter(x=>x[1] >= 100).sort((a, b)=>b[2] - a[2] || b[1] - a[1]);
}
const best = w=>{ const r = C ? rank(w || '') : []; return r.length ? r[0][0] : 0; };
//  情境列色帶上的記號
const marks = (w, h)=>{ if(!C) return null; if(h === 24){ const r = rank(w).sort((a, b)=>b[1] - a[1]).slice(0, 3); return r.map(([i, v])=>[v, name(i).replace(/（.*/, ''), `${yr(i)} 年，日雨量`]); } const q = C.h[w] && C.h[w][h]; return q ? q.slice(0, 3).map(x=>[x[0], x[3] || '', `${x[2].slice(0, 4)} 年 ${x[1]}`]) : []; };
const tag = k=>`<i class="cs-t" style="--c:${COL[k]}">${C.kind[k]}</i>`;
const RD = ['落石坍方', '土石流', '路基或橋梁', '淹水'];
function html(i, w){
  if(!C) return ''; const e = C.ev[i], R = rank(w), at = R.findIndex(x=>x[0] === i), pos = w.length > 3 ? R.filter(x=>x[1] > (mm(i, w) || 0)).length : 0, al = w.length > 3 && C.al && C.al[i] && C.al[i][w], one = w.length > 3, v = one ? mm(i, w) : null, H = one ? hours(i, w) : {}, rd = one && C.rd[i] && C.rd[i][w], nt = C.note[i], go = d=>{ const x = R[at < 0 ? 0 : (at + d + R.length) % R.length]; return x ? x[0] : i; };
  const T = [one ? v == null ? `${w.slice(3)}當時沒有測站資料` : `${w.slice(3)}一天下了 <b>${N(v)}</b> 毫米${at >= 0 && pos < 9 ? `，這裡的第 ${pos + 1} 名` : ''}` : `一天最多 <b>${N(e[4])}</b> 毫米（${e[5]}）`, H[1] ? `1 小時 <b>${H[1][0]}</b> 毫米` : '', al ? `當時土石流紅色警戒 ${al[1]} 條${al[0] ? `、黃色 ${al[0]} 條` : ''}` : '', rd ? `當時省道中斷：${rd.map((n, j)=>n ? `${RD[j]} ${n} 處` : '').filter(Boolean).join('、')}` : ''].filter(Boolean);
  return `<div class="cs"><button class="cs-a" data-r="ev:${go(-1)}" aria-label="上一場">‹</button><button class="cs-n" data-r="list" aria-haspopup="true"><b>${esc(name(i))}</b>${tag(e[3])}<small>${day(i)}</small><em>▾</em></button><button class="cs-a" data-r="ev:${go(1)}" aria-label="下一場">›</button></div><div class="cs-x">${T.map(x=>`<span>${x}</span>`).join('')}${nt ? `<a href="${encodeURI(nt[1])}" target="_blank" rel="noopener noreferrer">${esc(nt[0])}</a>` : ''}</div>`;
}
//  案例清單：上面切延時、切天氣系統
function toggle(el){ if(!el) return; el.hidden = !el.hidden; el.parentElement.classList.toggle('ls', !el.hidden); if(!el.hidden) draw(el); }
function draw(el){
  const w = Rain.where(), one = w.length > 3, q = one && C.h[w] || {}, HS = ['1', '3', '6', '12', '24'].filter(h=>q[h]); if(S.h !== 'd' && !HS.includes(S.h)) S.h = 'd'; const d = S.h === 'd', R = d ? rank(w, S.k).slice(0, 30) : [], X = d ? [] : q[S.h], mx = d ? Math.max(1, ...R.map(x=>x[one ? 1 : 2] || 0)) : Math.max(1, ...X.map(x=>x[0]));
  const ks = Object.keys(C.kind).filter(k=>rank(w, k).length);
  el.innerHTML = `<div class="cs-h"><b>${w || '全臺'}</b>${HS.length ? `<div class="rs-g">${[['d', '整場'], ...HS.map(h=>[h, `${h} 小時`])].map(([k, t])=>`<button data-h="${k}" aria-pressed="${k === S.h}">${t}</button>`).join('')}</div>` : ''}</div>` + (d ? `<div class="cs-k"><button data-k="" aria-pressed="${!S.k}">全部</button>${ks.map(k=>`<button data-k="${k}" aria-pressed="${S.k === k}" style="--c:${COL[k]}">${C.kind[k]}</button>`).join('')}</div>` : '')
    + (d ? R.map(([i, v, n], j)=>`<button class="cs-r${i === Rain.S.ev && Rain.cas() ? ' on' : ''}" data-i="${i}"><i>${j + 1}</i><span><b>${esc(name(i))}</b><small>${one && n ? '<strong>當地重大災情</strong>　' : ''}${day(i)}　<span>${C.kind[C.ev[i][3]]}</span></small></span><u><s style="width:${(one ? v : n) / mx * 100}%;background:${COL[C.ev[i][3]]}"></s></u><em>${one ? `${N(v)} 毫米` : `${n} 處豪雨`}</em></button>`).join('') || '<div class="cs-0">沒有這一類的案例</div>'
      : X.map((x, j)=>`<button class="cs-r" data-m="${x[0]}"><i>${j + 1}</i><span><b>${esc(x[3] || '局部大雨')}</b><small>${x[2].replace(/-/g, '/')}　${esc(x[1])}站</small></span><u><s style="width:${x[0] / mx * 100}%;background:#5bb4ff"></s></u><em>${x[0]} 毫米</em></button>`).join(''));
  el.querySelectorAll('[data-h]').forEach(b=>b.onclick = ()=>{ S.h = b.dataset.h; draw(el); }); el.querySelectorAll('[data-k]').forEach(b=>b.onclick = ()=>{ S.k = b.dataset.k; draw(el); });
  el.querySelectorAll('[data-i]').forEach(b=>b.onclick = ()=>Rain.event(b.dataset.i)); el.querySelectorAll('[data-m]').forEach(b=>b.onclick = ()=>{ Rain.S.h = +S.h; Rain.set(+S.h, +b.dataset.m); });
}
const css = document.createElement('style'); css.textContent = `.cs{display:flex;align-items:stretch;gap:5px;margin:7px 2px 0}.cs button{border:1px solid #1e4d70;background:#0d2438;color:#e3eef8;border-radius:9px;cursor:pointer;font-family:inherit}.cs button:hover{background:#17456b}.cs-a{flex:none;width:34px;font-size:20px;line-height:1;padding:0}.cs-n{flex:1;min-width:0;display:flex;align-items:center;gap:9px;padding:8px 12px;text-align:left}.cs-n b{font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cs-n small{color:#a9c3d8;font-size:12.500px;white-space:nowrap}.cs-n em{margin-left:auto;font-style:normal;color:#8fb0c8}
.cs-t{font-style:normal;font-size:12px;line-height:1;padding:4px 7px;border-radius:10px;color:var(--c);border:1px solid var(--c);white-space:nowrap}.cs-x{display:flex;flex-wrap:wrap;gap:2px 16px;padding:6px 6px 0;font-size:13px;color:#c5d8e7;line-height:1.5}.cs-x b{color:#ffd98a}.cs-x a{color:#8cc4ff;text-decoration:none;flex:1 1 100%}.cs-x a:hover{text-decoration:underline}
.cs-h{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:8px 2px 4px;position:sticky;top:0;background:#071421;z-index:1}.cs-k{display:flex;flex-wrap:wrap;gap:5px;padding:2px 2px 6px}.cs-k button{font:600 12.500px/1 inherit;font-family:inherit;padding:6px 10px;border-radius:13px;border:1px solid var(--c,#6f93ad);color:var(--c,#cfe0ee);background:none;cursor:pointer}.cs-k button[aria-pressed=true]{background:var(--c,#cfe0ee);color:#071421}
.cs-r{display:grid;grid-template-columns:22px minmax(0,1fr) 90px 6em;gap:8px;align-items:center;width:100%;border:0;border-top:1px solid #12324a;background:none;color:#e3eef8;text-align:left;padding:7px 4px;cursor:pointer;font-family:inherit}.cs-r:hover,.cs-r.on{background:#10304a}.cs-r i{font-style:normal;color:#8fb0c8;text-align:right;font-variant-numeric:tabular-nums}.cs-r b{display:block;font-size:14px;line-height:1.35}.cs-r small span{white-space:nowrap}.cs-r small{color:#9db8cc;font-size:12px}.cs-r strong{color:#ff9b87;font-weight:600}.cs-r u{height:8px;border-radius:4px;background:#0d2438;text-decoration:none;overflow:hidden}.cs-r s{display:block;height:100%;border-radius:4px}.cs-r em{font-style:normal;text-align:right;font-variant-numeric:tabular-nums;font-size:13px}.cs-0{padding:12px 4px;color:#9db8cc}
@media (max-width:640px){.cs-r{grid-template-columns:20px minmax(0,1fr) 5.6em;padding:10px 2px}.cs-r u{display:none}.cs-n{flex-wrap:wrap;gap:3px 8px;padding:9px 10px}.cs-a{width:42px}.cs-k button{padding:10px 12px}}`; document.head.appendChild(css);
window.Cases = {load, name, mm, etr, hours, town, rank, best, marks, html, toggle, day, COL, S, get C(){ return C; }};

// ── 淹水警戒值 ──────────────────────────────
//  一級：轄內易淹水的村里有七成機率已經開始積淹水；二級：三小時內可能開始（水利署；定義見國家災害防救科技中心《災害潛勢圖資說明手冊》114 年）
let wp = null; window.Warn = {load:()=>wp || (wp = J('flood/warn.json', '淹水警戒值').then(d=>W = d.t).catch(e=>{ wp = null; console.warn('淹水警戒值', e.message); return null; })),
  //  → [一級, 二級]（毫米）或 null
  of:(k, h)=>{ const v = W && W[k], i = {1:2, 3:4, 6:6}[h]; return v && i && v[i] ? [v[i], v[i + 1]] : null; }, get W(){ return W; }};
})();
