/* 步行、騎車、開車要多久，以及避開災害影響範圍的路線（places.js 的卡片與 FORMOSA 說共用）
   計算在 route-worker.js（背景執行緒），位置不傳出去。路網還沒載到、或附近沒有路時，用直線距離乘 1.4 估計：
   直線距離換成實際路程平均約 1.42 倍（Boscoe, Henry & Zdeb 2012, The Professional Geographer 64, 188） */
(function(){
'use strict';
const km = (a, b)=>Math.hypot((a[0] - b[0]) * 111.32 * Math.cos((a[1] + b[1]) * Math.PI / 360), (a[1] - b[1]) * 110.57);
let W = null, no = 0; const wait = new Map();
const call = (job, arg)=>new Promise((ok, bad)=>{ try{ if(!W){ W = new Worker('route-worker.js?v=20270102g'); W.onmessage = e=>{ const p = wait.get(e.data.id); if(!p) return; wait.delete(e.data.id); e.data.e ? p[1](new Error(e.data.e)) : p[0](e.data.r); }; W.onerror = e=>{ for(const p of wait.values()) p[1](new Error('路線計算無法啟動')); wait.clear(); W = null; }; } const id = ++no; wait.set(id, [ok, bad]); W.postMessage({id, job, arg}); }catch(e){ bad(e); } });

// ── 時間 ────────────────────────────────
const MODE = {walk:'步行', moto:'騎車', car:'開車'}, KEYS = ['walk', 'moto', 'car'], EST = {walk:4.3, moto:24, car:24};
const dur = s=>{ const m = Math.max(1, Math.round(s / 60)); if(m < 60) return `${m} 分`; const r = m < 180 ? Math.round(m / 5) * 5 : Math.round(m / 10) * 10, h = Math.floor(r / 60); return `${h} 小時${r % 60 ? ` ${r % 60} 分` : ''}`; };
const est = d=>({walk:d * 1.4 / EST.walk * 3600, moto:d * 1.4 / EST.moto * 3600 + 60, car:d * 1.4 / EST.car * 3600 + 120, est:1});
const IC = {walk:'<circle cx="13.500" cy="4" r="2" fill="currentColor" stroke="none"/><path d="M8 11.500l3.500-3.500 3 1 2 3.500h2.500M11.500 8l-1 6 3.500 2.500 1 5M10.500 14l-1.500 4-2.500 3"/>', moto:'<circle cx="5.500" cy="17.500" r="3"/><circle cx="18.500" cy="17.500" r="3"/><path d="M8.500 17.500h7c0-4 1.500-6 2-6.500l-1.500-5h-3M4 12.500h6.500l2 5"/>', car:'<path d="M4 16.500v-4l2-6h12l2 6v4zM4 12.500h16M6 16.500v2.500M18 16.500v2.500"/><circle cx="7.800" cy="14.600" r=".6"/><circle cx="16.200" cy="14.600" r=".6"/>'};
const icon = (k, d)=>`<svg class="rt-i" viewBox="0 0 24 24" width="${d || 15}" height="${d || 15}" aria-hidden="true">${IC[k]}</svg>`;
//  「步行 8 分　騎車 3 分　開車 4 分」；走路超過兩小時就不列步行
const line = t=>t ? `<span class="rt-t">${KEYS.filter(k=>t[k] != null && !(k === 'walk' && t[k] > 7200)).map(k=>`<span title="${MODE[k]}">${icon(k)}<i>${MODE[k]}</i> ${dur(t[k])}</span>`).join('')}</span>` : '';
const say = (t, two)=>t ? KEYS.filter(k=>t[k] != null && !(k === 'walk' && t[k] > (two ? 3600 : 7200))).map(k=>`${MODE[k]} ${dur(t[k])}`).join('、') : '';

// ── 現在量到積水的地方（水利署與縣市政府的感測器，每 10 分鐘） ──────────
const LIVE = (()=>{ const m = /^([\w-]+)\.github\.io$/.exec(location.hostname), r = location.pathname.split('/')[1]; return window.FORMOSA_LIVE || (m && r ? `https://raw.githubusercontent.com/${m[1]}/${r}/live/now/` : /^(|localhost|127\..*)$/.test(location.hostname) ? 'https://raw.githubusercontent.com/chiao-ntu/rainfall-monitor/live/now/' : 'live/now/'); })(); let wetAt = 0, WET = [];
async function wet(){ if(Date.now() - wetAt < 3e5) return WET; wetAt = Date.now(); try{ const r = await fetch(`${LIVE}flood.json?v=${Math.floor(Date.now() / 12e4)}`); if(r.ok){ const D = await r.json(); WET = Date.now() / 6e4 - D.at < 90 ? D.cur.filter(c=>c[1] >= 30 && c[4] && !c[7]).map(c=>[D.sites[c[0]][0], D.sites[c[0]][1]]) : []; } }catch(e){ console.warn('感測器', e.message); } return WET; }
//  a 附近 k 公里內才需要交給背景計算
const close = (L, a, b, k)=>L.filter(p=>km(p, a) + km(p, b) < km(a, b) + k * 2);

// ── 計算 ────────────────────────────────
//  淹水以哪一種雨量計：地圖上的雨量情境（rain.js）→ {24:級數, 12:…, 6:…}
const lim = (a, b)=>window.Rain ? Rain.way(a, b || a) : {24:FR.lvl(24, 500)};
//  附近清單上的時間：有開淹水情境才算繞開會淹的路；沒開時照平常的路走，不然幾百公尺會算成半小時
//  巷弄的路網還沒建好時（full＝0，只有主要道路），路線會繞一大圈：清單上的時間不超過直線推估的時間
let FULL = null; const full = ()=>FULL || (FULL = call('info').then(h=>!!h.full).catch(()=>{ FULL = null; return true; }));
const wetOn = ()=>!!(window.Rain && typeof _haz !== 'undefined' && _haz.flood && Rain.src());
async function times(c, to){ const E = to.map(p=>est(km(c, p))); if(!to.length) return E; try{ const far = Math.max(...to.map(p=>km(c, p))), w = close(await wet(), c, c, far + 1), R = await call('many', {c, to, modes:KEYS, sc:wetOn() ? lim(c) : null, wet:w}); if(!R) return E; if(!await full()) R.forEach((r, i)=>{ for(const k of KEYS) if(r[k] != null) r[k] = Math.min(r[k], E[i][k]); }); return E.map((e, i)=>({walk:km(c, to[i]) < .15 ? Math.min(R[i].walk ?? e.walk, e.walk * 1.3) : R[i].walk ?? e.walk, moto:R[i].moto ?? e.moto, car:R[i].car ?? e.car, est:R[i].car == null})); }catch(e){ console.warn('路線', e.message); return E; } }
async function path(a, b, mode){ return call('path', {a, b, mode, sc:lim(a, b), wet:close(await wet(), a, b, 3)}); }

// ── 畫在地圖上（2D、3D 共用 Leaflet 圖形）────────────────────
let G = null, tok = 0;
function clear(){ tok++; if(G){ map.removeLayer(G); G = null; } }
const HZ = {1:['坡地災害影響範圍', '#e8432e'], 2:['會淹水', '#e07b00'], 4:['現在淹水', '#c0129a']};
function draw(R, pick, fit){
  clear(); if(!R) return; if(!map.getPane('rtPane')){ const p = map.createPane('rtPane'); p.style.zIndex = 606; p.style.pointerEvents = 'none'; } const rd = draw.r || (draw.r = L.svg({pane:'rtPane', padding:.4})), ll = P=>P.map(p=>[p[1], p[0]]), pl = (P, o)=>L.polyline(ll(P), {renderer:rd, pane:'rtPane', interactive:false, lineCap:'round', lineJoin:'round', ...o}).addTo(G); G = L.layerGroup().addTo(map);
  const o = pick === 'safe' ? R.fast : R.safe, m = R[pick]; if(o && !R.same){ pl(o.line, {color:'#fff', weight:7, opacity:.7}); pl(o.line, {color:'#7b8b9a', weight:4, opacity:.95}); }
  pl(m.line, {color:'#fff', weight:10, opacity:.95}); const q = pl(m.line, {color:'#1769e0', weight:6}); for(const b of m.bad) pl(b.p, {color:b.h & 4 ? HZ[4][1] : b.h & 1 ? HZ[1][1] : HZ[2][1], weight:6});
  const end = (p, c, t)=>L.marker([p[1], p[0]], {pane:'rtMark', interactive:false, keyboard:false, icon:L.divIcon({className:'rt-e', iconSize:[24, 24], html:`<b style="background:${c}"><i>${t}</i></b>`})}).addTo(G); if(!map.getPane('rtMark')) map.createPane('rtMark').style.zIndex = 622; end(m.line[0], '#0f8a4b', '起'); end(m.line[m.line.length - 1], '#c0262d', '到');
  if(!matchMedia('(prefers-reduced-motion:reduce)').matches && q._path && !(window.View3D && View3D.V.on)){ const n = q._path.getTotalLength(); q._path.animate([{strokeDasharray:`${n} ${n}`, strokeDashoffset:n}, {strokeDasharray:`${n} ${n}`, strokeDashoffset:0}], {duration:650, easing:'cubic-bezier(.3,.7,.3,1)'}); }
  if(fit){ const b = L.latLngBounds(ll(m.line)); if(o) b.extend(L.latLngBounds(ll(o.line))); fit(b); }
}
const bad = r=>{ const O = [], m = v=>v < 1000 ? `${Math.max(10, Math.round(v / 10) * 10)} 公尺` : `${(v / 1000).toFixed(1)} 公里`; if(r.wet) O.push(`現在淹水的路 ${m(r.wet)}`); if(r.slope) O.push(`坡地災害影響範圍 ${m(r.slope)}`); if(r.flood) O.push(`淹水影響的路 ${m(r.flood)}`); return O; };
//  主要經過哪幾條路：依先後順序，取夠長的
const via = r=>{ const O = []; for(const [n, l] of r.names){ const q = O.find(x=>x[0] === n); q ? q[1] += l : O.push([n, l]); } const big = [...O].sort((a, b)=>b[1] - a[1]).slice(0, 4).filter(x=>x[1] >= Math.max(60, r.len * .06)); return O.filter(x=>big.includes(x)).map(x=>x[0].replace(/^(台\S+線|國道\S+號) (.+)$/, '$1（$2）')).join(' → '); };
const st = document.createElement('style'); st.textContent = `.rt-i{fill:none;stroke:currentColor;stroke-width:1.900;stroke-linecap:round;stroke-linejoin:round;flex:none;vertical-align:-3px}.rt-t{display:inline-flex;flex-wrap:wrap;gap:1px 11px;font-variant-numeric:tabular-nums}.rt-t>span{white-space:nowrap}.rt-t i{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.rt-t .rt-i{margin-right:2px;opacity:.8}
.rt-e b{display:block;width:24px;height:24px;border-radius:50% 50% 50% 4px;transform:rotate(-45deg);border:2px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.5);box-sizing:border-box;font:700 12px/20px "Noto Sans TC",sans-serif;color:#fff;text-align:center}.rt-e i{display:block;font-style:normal;transform:rotate(45deg)}.rt-e{margin-top:-24px!important}`; document.head.appendChild(st);
window.Route = {call, times, path, draw, clear, dur, est, line, say, icon, bad, via, km, MODE, KEYS, wet, lim, where:c=>call('where', {c}).catch(()=>null), get G(){ return G; }};
})();
