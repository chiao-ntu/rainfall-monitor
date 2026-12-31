/* 收容、疏散、物資：雨量情境（rain.js）下，選定的範圍要準備多少、夠不夠、缺在哪裡
   · 三件事對應防災協作中心的工作：把人接進來（避難收容）、把人帶出來（避難疏散）、讓人撐得住（物資管理）
   · 數字沿用整備量能（capacity.py）：收容比例 NCDR 2019、撤離門檻與道路淹水 Pregnolato et al. 2017、飲水每人每天 7.5 公升（Sphere 2018）
   · 每一項拿「需求」和「量能」比，不加總（UNDRR 2017；單項不足不能靠別項補，同 NEWS2 的判讀方式）
   範圍跟著地圖：選了鄉鎮市區看那一個、選了縣市看那個縣市，沒選就看全臺哪些地方先撐不住 */
(function(){
'use strict';
const $ = i=>document.getElementById(i), N = v=>v >= 1e5 ? `${Math.round(v / 1e4)} 萬` : v >= 1e4 ? `${(v / 1e4).toFixed(1)} 萬` : (v >= 1000 ? Math.round(v / 100) * 100 : v >= 100 ? Math.round(v / 10) * 10 : Math.round(v)).toLocaleString(), X = v=>v.toLocaleString(), MEAL = 3, WATER = 7.5, esc = Places.esc;
const IT = {in:['收容', 'M12 3 2.5 11h2.700v9.500h5.300v-6h3v6h5.300V11h2.700z', '#ffb347'], out:['疏散', 'M13.5 3.200a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM10 8l4.500.5 2 3.500 3 1-.6 1.800-3.900-1.200-1-1.500-1.300 3.700 2.900 2.600.6 5h-2l-.6-4-3.800-3-1.600 3.500-4.700 2-.8-1.800 4-1.700 2-5.900-1.600.7-1.200 2.700-1.800-.7 1.500-3.700z', '#7cc8ff'], sup:['物資', 'M12 2.5 21.5 7v10.300L12 21.8 2.5 17.300V7zm0 2.200L6.3 7.300 12 10l5.700-2.700zM4.5 9.200v6.900l6.5 3.100v-7zm15 0L13 12.200v7l6.5-3.100z', '#c9e265']};
const icon = (k, d = 18)=>`<svg viewBox="0 0 24 24" width="${d}" height="${d}" fill="${IT[k][2]}" aria-hidden="true"><path d="${IT[k][1]}"/></svg>`;
const where = ()=>selected ? selected.county + selected.township : typeof _pickedCounty === 'string' ? _pickedCounty : '';
//  這個鄉鎮市區在目前情境下，要看 capacity.json 的第幾種（-1 不需要撤離、0 只有坡地災害、1 起是各級雨量）
function idx(k){ const C = _cp.data; if(!C) return -1; const t = TMAP[k]; if(!Rain.custom()) return Ahead.cap(k, t, C.rain); if(Rain.area(k) > .05){ const mm = Rain.eq24(k), i = C.rain.findIndex(v=>v >= mm); return i < 0 ? C.rain.length : i + 1; } const c = Rain.cur(); return t && t.alert_val && c.mm >= t.alert_val ? 0 : -1; }
//  → {k:[鄉鎮…], need:[低, 高], cap, short:[收不下的], care:[要後送的], stuck:[沒有安全路的], iso:人數, cut:沒有替代道路的人數, un:沒有物資資料的}
function sum(pre){
  const C = _cp.data, O = {k:[], need:[0, 0], cap:0, short:[], ask:[], care:[], stuck:[], iso:0, cut:0, low:[], un:[]}; if(!C) return O;
  for(const [k, e] of Object.entries(C.t)){ if(pre && !k.startsWith(pre)) continue; const i = idx(k); if(i < 0) continue; O.k.push(k); const n = e.need && e.need[i]; if(n && n[1]){ O.need[0] += n[0]; O.need[1] += n[1]; O.cap += e.cap[i]; } const s = e.s[i]; if(s[0] === '2') O.short.push(k); if(s[0] === '1' || s[0] === '9' && n && n[1]) O.ask.push(k);
    for(const x of e.ex || []) if(x[2][i]){ const v = [k, x, i]; O.care.push(v); if(x[3][i] === 0) O.stuck.push(v); } if(e.iso){ O.iso += e.iso[1]; O.cut += e.iso[2]; if(s[2] === '2') O.low.push(k); if(s[2] === '9') O.un.push(k); } }
  return O;
}
const wan = h=>h.replace(/萬(<\/b>)? (?=[人公份])/g, '萬$1');      // 「44 萬人份」中間不留空
const dot = v=>`<i class="dr-d s${v}"></i>`;
//  情境列下面的三個按鈕：一眼看出哪一件先撐不住
//  全臺每個地方都下一樣大的雨不會發生，全臺只看哪裡最缺，不加總
const most = S=>S.k.map(k=>{ const n = _cp.data.t[k].need, i = idx(k); return [k, n && n[i] ? n[i][1] : 0]; }).sort((a, b)=>b[1] - a[1]).filter(x=>x[1]);
function chips(el){
  if(!el) return; if(!_cp.data){ _cpLoad().then(v=>v && Rain.bar()); el.innerHTML = ''; return; } const w = where(), one = w.length > 3, S = sum(w), none = !S.k.length; if(!Rain.custom() && Ahead.S.d && !Ahead.S.d.q){ el.innerHTML = ''; return; }      // 逐段雨量還沒更新：不說「不需要」
  const a = none ? [0, '不需要撤離'] : one ? [S.short.length ? 2 : S.ask.length ? 1 : 0, S.need[1] ? `要收 ${N(S.need[1])} 人，收得下 ${X(S.cap)}` : '不需要收容'] : [S.short.length ? 2 : 0, S.short.length ? `${S.short.length} 個鄉鎮市區收不下` : '都收得下'];
  const b = none ? [0, '不需要'] : [S.stuck.length ? 2 : S.care.length ? 1 : 0, S.care.length ? `${X(S.care.length)} 處要先後送${S.stuck.length ? `，${X(S.stuck.length)} 處沒路可走` : ''}` : S.iso ? `${N(S.iso)} 人在易成孤島地區` : '沒有要後送的機構'];
  const top = !w && most(S)[0], c = none ? [0, '不需要'] : [S.low.length ? 2 : S.un.length ? 9 : 0, top ? `${top[0]}最多，每天 ${N(top[1] * MEAL)} 人份` : S.need[1] ? `每天 ${N(S.need[1] * MEAL)} 人份、水 ${N(S.need[1] * WATER)} 公升` : S.un.length ? '存量沒有資料' : '不需要'];
  el.innerHTML = wan(`<div class="dr-w">${w || '全臺'}</div>` + [['in', a], ['out', b], ['sup', c]].map(([k, [v, t]])=>`<button data-r="p:${k}" aria-label="${IT[k][0]}：${t}">${icon(k)}<span><b>${IT[k][0]}${dot(v)}</b><small>${t}</small></span></button>`).join(''));
}
const scn = ()=>Rain.custom() ? `${Rain.name(Rain.cur().h, Rain.cur().mm)}` : `${Ahead.label()}${_haz.flood === 'fc' ? '預報雨量' : '強降雨時'}`;
const kv = (a, b)=>b ? `<div class="kv"><span class="lb">${a}</span><span class="vl">${b}</span></div>` : '';
let tab = 'in', key = '';
async function open(k){
  tab = k; await Promise.all([_cpLoad(), Places.load().catch(()=>0), Rain.areas()]); const w = where(), one = w.length > 3, S = sum(w), T = one && TMAP[w];
  const h = `<div class="pc-t">${icon(k, 32)}<div><b>${w || '全臺'}</b><small>${scn()}</small></div></div><div class="pc-tabs" role="tablist">${Object.keys(IT).map(q=>`<button role="tab" data-q="${q}" aria-selected="${q === k}">${IT[q][0]}</button>`).join('')}</div><div class="dr-b"></div>`;
  const ll = T && T.lat != null ? [T.lat, T.lng] : null, el = Places.card(h, null, null, 'drill'); if(!el){ const e2 = Places.card(h, null, null, 'drill'); if(!e2) return; return fill(e2, w, one, S, ll); } fill(el, w, one, S, ll);
}
const towns = (L, f)=>L.length ? L.slice(0, 40).map(k=>`<button class="dr-l" data-t="${k}"><span class="nw">${where() ? k.slice(3) : k}</span><small>${f(k)}</small></button>`).join('') + (L.length > 40 ? `<div class="pc-n">另有 ${L.length - 40} 個</div>` : '') : '';
//  收容所：現在這個情境能用的、不能用的
function homes(w){ const A = Places.list('shelter').filter(s=>s.tw === w).map(s=>{ const r = s.r.find(r=>r.k === 'shelter'), x = r && r.x || []; return {s, cap:x[1] || 0, k:'shelter', v:Rain.site(s.fl, w), bad:s.z ? '在坡地災害影響範圍' : '', use:!!(x[0] & 5 && x[2] & 1 && !x[3])}; }), ok = A.filter(a=>a.use && !a.v && !a.bad).sort((p, q)=>q.cap - p.cap), no = A.filter(a=>a.use && (a.v || a.bad)).sort((p, q)=>q.cap - p.cap); return {ok, no, un:A.length - ok.length - no.length}; }
const line = (a, i, t)=>`<button class="pc-l" data-s="${i}">${Places.glyph(a.k, 26, {n:a.s.n}, a.s.r.find(r=>r.k === a.k))}<span>${esc(a.s.n)}<small class="dim">${t}</small></span></button>`;
function fill(el, w, one, S, ll){
  const b = el.querySelector('.dr-b'); el.querySelectorAll('[data-q]').forEach(x=>x.onclick = ()=>open(x.dataset.q)); const C = _cp.data, i = one ? idx(w) : -1, e = one && C.t[w]; let h = '', L = [];
  if(!S.k.length){ b.innerHTML = `<div class="pc-w good">${scn()}，${w || '各地'}還不需要撤離。</div><div class="pc-n">把雨量拉高，看哪一件事先撐不住。</div>`; return; }
  if(tab === 'in'){
    if(one){ const H = homes(w), n = e.need && e.need[i]; h = `<div class="pc-d">${kv('要收容', n && n[1] ? `<b>${N(n[0])}–${N(n[1])}</b> 人` : '不需要')}${kv('收得下', `<b>${X(e.cap[i])}</b> 人（${H.ok.length} 處能用）`)}${n && n[1] > e.cap[i] ? kv('還差', `<b class="dr-r">${N(n[1] - e.cap[i])}</b> 人，要先和鄰近鄉鎮市區談好`) : ''}${H.un && e.s[i][0] !== '0' ? kv('要確認', `${H.un} 處沒寫適用災害或位置待確認`) : ''}</div>`; const no = H.no.length; L = [...H.ok, ...H.no]; h += (H.ok.length ? `<div class="pc-h">能用的收容所</div>${H.ok.slice(0, 12).map((a, j)=>line(a, j, a.cap ? `可收容 ${a.cap.toLocaleString()} 人` : '沒寫可收容人數')).join('')}` : '') + (no ? `<div class="pc-h">這個情境不要用<small>${no} 處</small></div>${H.no.slice(0, 8).map((a, j)=>line(a, H.ok.length + j, a.bad || `周圍淹 ${_depthTxt(a.v)}`)).join('')}` : ''); }
    else h = `<div class="pc-d">${kv('要收容', w && S.need[1] ? `約 ${N(S.need[0])}–${N(S.need[1])} 人` : '')}${kv('收得下', S.short.length ? `${S.short.length} 個鄉鎮市區收不下` : '各鄉鎮市區都收得下')}</div>` + (S.short.length ? `<div class="pc-h">收不下的</div>` : '') + towns(S.short.sort((p, q)=>{ const g = k=>{ const c = C.t[k], j = idx(k); return c.need[j][1] - c.cap[j]; }; return g(q) - g(p); }), k=>{ const c = C.t[k], j = idx(k); return `要收 ${N(c.need[j][1])} 人，只收得下 ${X(c.cap[j])}`; });
  }else if(tab === 'out'){
    const ex = ([k, x, j])=>`<button class="dr-l" data-x="${esc(x[0])}" data-k="${k}"><span>${esc(x[0].replace(k, ''))}</span><small${x[3][j] === 0 ? ' class="dr-r"' : ''}>${one ? '' : `${where() ? k.slice(3) : k}　`}${x[3][j] === 0 ? '沒有安全的路到醫院，雨變大前先走' : x[3][j] < 0 ? '離道路太遠，要先問路況' : `到醫院 ${x[3][j]} 公里`}</small></button>`;
    h = `<div class="pc-d">${kv('先後送', S.care.length ? `<b>${S.care.length}</b> 處機構與有病患的地區${S.stuck.length ? `，<b class="dr-r">${S.stuck.length}</b> 處沒有安全的路` : ''}` : '沒有機構受影響')}${kv('易成孤島', S.iso ? `${N(S.iso)} 人${S.cut ? `，<b class="dr-r">${N(S.cut)}</b> 人沒有替代道路` : ''}` : '')}</div><label class="dd-it dr-c"><input type="checkbox" ${Scene.hazard ? 'checked' : ''}> 地圖標出會淹水的路</label>`
      + (S.care.length ? `<div class="pc-h">要先後送的</div>${[...S.stuck, ...S.care.filter(x=>!S.stuck.includes(x))].slice(0, 30).map(ex).join('')}` : '') + (!one && S.cut ? `<div class="pc-h">沒有替代道路的</div>${towns(S.k.filter(k=>C.t[k].iso && C.t[k].iso[2]).sort((p, q)=>C.t[q].iso[2] - C.t[p].iso[2]), k=>`${N(C.t[k].iso[2])} 人`)}` : '');
  }else{
    const n = w ? S.need[1] : 0; h = n ? `<div class="pc-d">${kv('收容人數', `${N(n)} 人`)}${kv('食物', `每天 <b>${N(n * MEAL)}</b> 人份，3 天 ${N(n * MEAL * 3)}`)}${kv('水', `每天 <b>${N(n * WATER)}</b> 公升，3 天 ${N(n * WATER * 3)}`)}${kv('睡袋、睡墊', `${N(n)} 份`)}</div>` : '';
    if(one){ const q = e.stock; if(q) h += `<div class="pc-h">易成孤島地區</div><div class="pc-d">${kv('應備', `${q[0].toLocaleString()} 人份（${q[1]} 天）`)}${kv('現有', q.length < 3 ? '沒有數量資料' : `${q[2] < 1 ? '撐不到 1 天' : `可以撐 ${Math.floor(q[2])} 天`}，${q[3]}先用完（${q[4]}）`)}</div>`; const P = Places.list('stock').filter(s=>s.tw === w).map(s=>({s, k:'stock', v:Rain.site(s.fl, w), bad:s.z ? '在坡地災害影響範圍' : ''})).sort((p, r)=>(p.v || p.bad ? 1 : 0) - (r.v || r.bad ? 1 : 0)); L = P; if(P.length) h += `<div class="pc-h">物資存放點</div>${P.slice(0, 12).map((a, j)=>line(a, j, a.bad || (a.v ? `周圍淹 ${_depthTxt(a.v)}，要先移出來` : '不會淹水'))).join('')}`; }
    else h += (w ? '' : `<div class="pc-h">需要最多的</div>${towns(most(S).slice(0, 20).map(x=>x[0]), k=>{ const v = C.t[k].need[idx(k)][1]; return `每天 ${N(v * MEAL)} 人份、水 ${N(v * WATER)} 公升`; })}`) + (S.low.length ? `<div class="pc-h">存量不到標準的</div>${towns(S.low, k=>`撐 ${Math.floor(C.t[k].stock[2])} 天，標準 ${C.t[k].stock[1]} 天`)}` : '') + (S.un.length ? `<div class="pc-h">沒有數量資料的<small>${S.un.length} 個鄉鎮市區</small></div>` : '');
  }
  b.innerHTML = wan(h) + (one ? `<div class="pc-a in"><button data-f="1">在地圖上看 ${esc(w.slice(3))}</button></div>` : ''); b.querySelectorAll('[data-t]').forEach(x=>x.onclick = ()=>{ const k = x.dataset.t; focusTownship(k.slice(0, 3), k.slice(3)); setTimeout(()=>open(tab), 350); }); b.querySelectorAll('[data-s]').forEach(x=>x.onclick = ()=>{ const s = L[+x.dataset.s].s; if(map.getZoom() < 15) map.setView([s.c[1], s.c[0]], 16); Places.open(s); });
  b.querySelectorAll('[data-x]').forEach(x=>x.onclick = ()=>{ const s = ['nurse', 'care', 'disab', 'iso'].flatMap(k=>Places.list(k)).find(s=>s.n === x.dataset.x && (!s.tw || s.tw === x.dataset.k)); if(s){ map.setView([s.c[1], s.c[0]], 16); Places.open(s, false, 'way'); }else focusTownship(x.dataset.k.slice(0, 3), x.dataset.k.slice(3)); });
  const ck = b.querySelector('.dr-c input'); if(ck) ck.onchange = ()=>Scene.user('wetroad', ck.checked); const f = b.querySelector('[data-f]'); if(f && ll) f.onclick = ()=>map.setView(ll, 13); key = 'on';
}
//  情境或選取的範圍改變時，開著的面板跟著更新
Rain.on(()=>{ Rain.bar(); if(Places.key === 'drill') open(tab); if(_cp.on) renderCapacity(); if(typeof drawCapacity === 'function') drawCapacity(); });
const css = document.createElement('style'); css.textContent = `.rs-p{display:grid;grid-template-columns:auto repeat(3,minmax(0,1fr));gap:6px;align-items:stretch;margin-top:9px;border-top:1px solid #16364f;padding-top:9px}.dr-w{align-self:center;font-weight:700;font-size:13px;color:#fff;max-width:6.5em;line-height:1.3;padding-right:4px}.rs-p button{display:flex;gap:9px;align-items:center;text-align:left;border:1px solid #1e4d70;background:linear-gradient(180deg,#0f2c44,#0b2033);border-radius:10px;padding:7px 10px;color:#e3eef8;cursor:pointer;font-family:inherit;min-width:0}.rs-p button:hover{border-color:#4aa3df;background:#14395a}.rs-p button svg{flex:none}.rs-p span{min-width:0}.rs-p b{display:flex;align-items:center;gap:6px;font-size:13.500px;line-height:1.300}.rs-p small{display:block;font-size:12px;line-height:1.350;color:#b7cede}
.dr-d{width:9px;height:9px;border-radius:50%;background:#33b36b;flex:none}.dr-d.s1{background:#ffcf4a}.dr-d.s2{background:#ff5a45;box-shadow:0 0 0 3px rgba(255,90,69,.25)}.dr-d.s9{background:none;border:2px dashed #9fb6c8;box-sizing:border-box}.dr-r{color:#b4260f}
.dr-l{display:flex;justify-content:space-between;gap:12px;align-items:baseline;width:100%;border:0;border-top:1px solid #edf1f5;background:none;padding:9px 4px;font:600 14px/1.400 inherit;font-family:inherit;color:#17232f;cursor:pointer;text-align:left}.dr-l:hover{background:#eef4fa}.dr-l small{font-weight:400;color:#5b6b7a;text-align:right}.dr-l small.dr-r{color:#b4260f}.dr-l span{min-width:0}.dr-l .nw{flex:none}.dr-c{display:flex;align-items:center;gap:7px;padding:8px 0;color:#17232f}
@media (max-width:1000px){.rs-p{grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;margin-top:7px;padding-top:7px}.dr-w{grid-column:1/-1;max-width:none;padding:0;margin-bottom:-2px}.rs-p button{padding:9px 8px;gap:7px;align-items:flex-start}.rs-p small{font-size:12px;line-height:1.300}.dr-l{padding:12px 4px;font-size:15px}}
@media (max-width:430px){.rs-p button svg{display:none}}@media (max-width:640px) and (max-height:700px){.rs-p small{display:none}.dr-w{display:none}}`; document.head.appendChild(css);
window.Drill = {chips, open, idx, sum, homes, where, IT};
})();
