/* 捷運出入口：放大到街道時每個出口都標出編號；點選車站時，那一站的出口放大、和車站連起來，清單上點哪一個出口，地圖就移到哪裡
   位置：臺北捷運為交通部 TDX（merge_tdx_rail.py 併入 transport.json 的 exo[].p）；
         其他捷運的出入口由 street_data.py 從 OpenStreetMap 整理成 net/exit.json（[[經度, 緯度, 編號]…]），依距離與編號帶入車站。 */
(function(){
'use strict';
const J = f=>_loadJsonOnce(f, '捷運出入口'), km = Places.km, esc = Places.esc || (s=>String(s).replace(/[&<>"]/g, c=>({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]))), is3 = ()=>!!(window.View3D && View3D.V.on);
const no = i=>i === '0' || i === '—' ? '出' : String(i); let O = null, op = null, G = null, SG = null, sel = null, hot = null, ck = '';
const osm = ()=>op || (op = J('net/exit.json').then(d=>{ O = d.e || []; }).catch(()=>{ O = []; }));
//  車站 f → [{i 編號, p 位置, l 說明, w 無障礙}]；沒有官方座標的站用 OSM 同編號、最近的那一個
function of(f){
  if(f._ex && f._exo === !!O) return f._ex; const R = [], T = O && O.length ? O.filter(e=>Math.abs(e[1] - f.c[1]) < .0045 && Math.abs(e[0] - f.c[0]) < .005) : [], used = new Set();
  for(const e of f.exo || (f.ex || []).map(x=>({i:x[0], l:x[1]}))){ let p = e.p; if(!p){ const q = T.filter(t=>t[2] && String(t[2]).replace(/^0+(?=\d)/, '') === String(e.i)).sort((a, b)=>km(a, f.c) - km(b, f.c))[0]; if(q){ p = [q[0], q[1]]; used.add(q); } } if(p) R.push({i:String(e.i), p, l:e.l || '', w:e.w === 1 || e.e > 0}); }
  if(!R.length) for(const t of T) if(!used.has(t)) R.push({i:String(t[2] || '0'), p:[t[0], t[1]], l:'', w:false});
  f._exo = !!O; return f._ex = R;
}
const col = f=>{ const c = (_tr.data.line_color || {})[(f.ln || [])[0]]; return /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#c4122f'; };
const mk = (f, e, d, on)=>L.marker([e.p[1], e.p[0]], {pane:'plPane', keyboard:false, zIndexOffset:on ? 600 : -200, icon:L.divIcon({className:`ex-m${on ? ' on' : ''}${hot === e ? ' hot' : ''}`, html:`<b style="--c:${col(f)}">${esc(no(e.i))}</b>`, iconSize:[d, d], iconAnchor:[d / 2, d / 2]})})
  .bindTooltip(`<b>${esc(f.n)} ${e.i === '0' || e.i === '—' ? '出入口' : `${esc(e.i)} 號出口`}</b>${e.l ? `<br>${esc(e.l)}` : ''}${e.w ? '<br>有無障礙設施' : ''}`, {direction:'top', offset:[0, -d / 2], className:'pl-tip', opacity:.96}).on('click', ev=>{ L.DomEvent.stop(ev); Places.at = Date.now(); if(sel === f){ to(e); return; } const s = Places.data && Places.data.s.find(s=>s.r.some(r=>r.k === 'st_mrt' && (_tr.data.st_mrt[r.i] === f))); if(s){ hot = e; Places.open(s); } });
const show = ()=>map.getZoom() >= 15 && !document.body.classList.contains('imp-on') && (_tr.on.st_mrt || is3());
async function render(){
  const on = show(); if(!on){ if(G){ map.removeLayer(G); G = null; ck = ''; } return; }
  if(!_tr.data) try{ _tr.data = await J('transport.json'); }catch(e){ return; } if(!O) osm().then(render); if(!show()) return;
  const b = map.getBounds().pad(.15), A = _tr.data.st_mrt.filter(f=>f.c[0] > b.getWest() - .006 && f.c[0] < b.getEast() + .006 && f.c[1] > b.getSouth() - .006 && f.c[1] < b.getNorth() + .006 && f !== sel), k = A.map(f=>f.n + f.c[0]).join() + !!O + (sel ? sel.n : ''); if(k === ck) return; ck = k; if(G) map.removeLayer(G); const d = COARSE_ ? 24 : 19;
  G = L.layerGroup(A.flatMap(f=>of(f).map(e=>mk(f, e, d, false)))).addTo(map); if(is3() && window.Models) Models.exits([...A, ...(sel ? [sel] : [])].flatMap(f=>of(f).map(e=>({c:e.p, s:f.c, col:col(f)}))));
}
const COARSE_ = matchMedia('(pointer:coarse)').matches;
//  選了車站：出口放大，用路線色的虛線連到車站
function select(f, box){
  sel = f; paint(); ck = ''; render(); if(!f) return; if(!O && !(f.exo || []).some(e=>e.p)) osm().then(()=>{ if(sel === f){ paint(); wire(box, f); } }); wire(box, f); if(!hot) spread(f);
}
//  出口擠在一起時，放大到分得開
function spread(f){ const E = of(f); if(E.length < 2 || map.getZoom() >= 17) return; const P = E.map(e=>map.latLngToContainerPoint([e.p[1], e.p[0]])); let m = 1e9; for(let i = 0; i < P.length; i++) for(let j = 0; j < i; j++) m = Math.min(m, P[i].distanceTo(P[j])); if(m < 26) Places.fit(L.latLngBounds([...E.map(e=>[e.p[1], e.p[0]]), [f.c[1], f.c[0]]]).pad(.2)); }
function paint(){
  if(SG){ map.removeLayer(SG); SG = null; } if(!sel) return; const E = of(sel); if(!E.length) return; const d = COARSE_ ? 34 : 28, c = sel.c;
  SG = L.layerGroup([...E.map(e=>L.polyline([[c[1], c[0]], [e.p[1], e.p[0]]], {pane:'plBld', color:col(sel), weight:3, opacity:.85, dashArray:'2 7', lineCap:'round', interactive:false})), ...E.map(e=>mk(sel, e, hot === e ? d + 8 : d, true))]).addTo(map);
}
function wire(box, f){ if(!box || !box.isConnected) return; const E = of(f); box.querySelectorAll('.xl,.xc b').forEach(x=>{ const b = x.matches('.xc b') ? x : x.querySelector('b'), t = b && !b.classList.contains('lift') && b.textContent.trim(), e = t && E.find(q=>no(q.i) === t); if(!e || x._ex) return; x._ex = 1; x.classList.add('xgo'); x.setAttribute('role', 'button'); x.tabIndex = 0; x.onclick = ()=>to(e); x.onkeydown = v=>{ if(v.key === 'Enter') to(e); }; }); }
function to(e){ hot = e; paint(); const z = Math.max(17, map.getZoom()); is3() ? View3D.gl.easeTo({center:e.p, zoom:Math.max(17, View3D.gl.getZoom()), duration:700}) : map.setView([e.p[1], e.p[0]], z, {animate:true}); }
function clear(){ if(!sel && !hot) return; sel = null; hot = null; paint(); ck = ''; render(); }
//  從某處走到車站，要對到最近的出口（不是車站中心）
async function gate(f, c){ if(!f) return null; if(!(f.exo || []).some(e=>e.p) && !O) await osm(); const E = of(f); let b = null; for(const e of E){ const d = km(e.p, c); if(!b || d < b.d) b = {d, e}; } return b && {c:b.e.p, n:`${f.n}${b.e.i === '0' || b.e.i === '—' ? '出入口' : ` ${b.e.i} 號出口`}`}; }
let t = 0; map.on('moveend zoomend', ()=>{ clearTimeout(t); t = setTimeout(render, 60); });
const st = document.createElement('style'); st.textContent = `.ex-m b{display:grid;place-items:center;width:100%;height:100%;box-sizing:border-box;border-radius:5px;background:#f2c200;color:#17130a;font:800 11px/1 system-ui,"Noto Sans TC",sans-serif;border:1.500px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.55)}.ex-m.on b{font-size:15px;border:2.500px solid #fff;border-radius:7px;box-shadow:0 0 0 3px var(--c),0 2px 8px rgba(0,0,0,.6)}.ex-m.hot b{font-size:18px;box-shadow:0 0 0 4px var(--c),0 0 0 9px rgba(255,213,74,.55),0 3px 12px rgba(0,0,0,.6)}.xgo{cursor:pointer;border-radius:7px}.xgo:hover,.xgo:focus-visible{background:#eef4fa}`; document.head.appendChild(st);
window.Exits = {select, clear, render, of, gate, to, get sel(){ return sel; }, get shown(){ return {all:G ? G.getLayers().length : 0, sel:SG ? SG.getLayers().filter(l=>l instanceof L.Marker).length : 0}; }};
})();
