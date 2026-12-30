/* 淹水感測器（在「災害潛勢」勾選「即時水深與退水」才載入）：哪裡正在淹、多深、還在漲或正在退、退掉花了多久
   資料：水利署與各縣市政府的路面淹水感測器（民生公共物聯網），flood_sensor.py 每 10 分鐘整理成 live 分支的 now/flood.json。
   只畫實際量到的；水位不動又沒下雨的標「讀數待確認」，不算淹水。 */
(function(){
'use strict';
const LIVE = (()=>{ const m = /^([\w-]+)\.github\.io$/.exec(location.hostname), r = location.pathname.split('/')[1]; return window.FORMOSA_LIVE || (m && r ? `https://raw.githubusercontent.com/${m[1]}/${r}/live/now/` : /^(|localhost|127\..*)$/.test(location.hostname) ? 'https://raw.githubusercontent.com/chiao-ntu/rainfall-monitor/live/now/' : 'live/now/'); })();      // 最後一種：搬到 Cloudflare 之後（cloud/worker.js）
const S = {on:false, D:null, L:null, dots:null, tm:0, all:false}, p2 = n=>('0' + n).slice(-2), $ = i=>document.getElementById(i);
const TW = m=>new Date(m * 6e4 + 288e5), hm = m=>{ const d = TW(m); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; }, md = m=>{ const d = TW(m); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${hm(m)}`; };
const m2 = c=>(c / 100).toFixed(2), dur = n=>n < 60 ? `${n} 分鐘` : `${Math.floor(n / 60)} 小時${n % 60 ? ` ${n % 60} 分` : ''}`;
//  和淹水潛勢同一組藍色；0.3 公尺以下用淺灰藍
const PAL = [[300, '#0a2a66'], [200, '#1a57ab'], [100, '#3d8bd6'], [50, '#7cbaee'], [30, '#b9dbf8'], [0, '#dfe9f1']], col = c=>PAL.find(p=>c >= p[0])[1], ink = c=>c >= 100 ? '#fff' : '#0b2236';
const ST = {1:['▲', '還在漲'], '-1':['▼', '正在退'], 0:['', '沒有明顯變化']};
const css = `#fl-card{position:absolute;left:calc(var(--L,8px) + 54px);top:70px;z-index:1205;width:320px;max-height:min(62vh,560px);overflow:auto;padding:11px 14px;color:#e3eef8;font-size:13px;line-height:1.5;scrollbar-width:thin}
#fl-card h3{font-size:15px;margin:0 26px 6px 0}#fl-card .x{position:absolute;right:8px;top:7px;width:26px;height:26px;border:0!important;background:none;padding:0!important;font-size:17px;color:#a9c6dc;cursor:pointer}
#fl-card .n{display:flex;gap:16px;margin:2px 0 8px}#fl-card .n div{font-size:12px;color:#a9c6dc}#fl-card .n b{display:block;font-size:24px;line-height:1.15;color:#fff;font-variant-numeric:tabular-nums}
#fl-card .it{display:grid;grid-template-columns:52px 1fr;gap:9px;padding:6px 0;border-top:1px solid #1d425f;width:100%;text-align:left;background:none;border-left:0;border-right:0;border-bottom:0;color:inherit;font:inherit;cursor:pointer}#fl-card .it:hover{background:rgba(107,200,232,.08)}
#fl-card .it small{color:#a9c6dc;font-size:12px;display:block}#fl-card .hd{color:#6bc8e8;font-weight:700;margin:10px 0 2px}#fl-card .f{color:#7f9db6;font-size:11.500px;margin-top:8px}
.fl-p{display:inline-flex;align-items:center;justify-content:center;gap:2px;height:22px;min-width:44px;padding:0 6px;border-radius:11px;border:1.500px solid #fff;font:700 12px/1 "Noto Sans TC",sans-serif;font-variant-numeric:tabular-nums;box-shadow:0 1px 5px rgba(0,0,0,.55);box-sizing:border-box;white-space:nowrap}.fl-p.q{border-style:dashed;opacity:.8}.fl-p.d{background:#fff;color:#28557a;border-color:#6fa3c8}
@media (max-width:1000px){#fl-card{left:8px;right:8px;top:6px;width:auto;max-height:38dvh}}`;
const pill = (c, k, q)=>`<span class="fl-p${q ? ' q' : ''}" style="background:${col(c)};color:${ink(c)}">${m2(c)}${k ? `<span style="font-size:9px">${ST[k][0]}</span>` : ''}</span>`;
const done = '<span class="fl-p d">已退</span>';
const say = c=>c[7] ? '讀數待確認：水位很久沒變，當地也沒下雨' : !c[4] ? `${hm(c[2])} 剛回報，等下一筆確認` : `${hm(c[4])} 開始${c[5] > c[1] ? `，最深 ${m2(c[5])} 公尺（${hm(c[6])}）` : ''}，${ST[c[3]][1]}`;
const past = e=>`${md(e[1])} 開始，最深 ${m2(e[3])} 公尺。${e[4] ? `從最深到 0.3 公尺以下 ${dur(Math.max(1, e[4] - e[2]))}，` : ''}${dur(Math.max(1, e[5] - e[2]))}退完${e[6] ? '（當時沒下雨，可能是潮水）' : ''}`;
async function load(){ try{ const r = await fetch(`${LIVE}flood.json?v=${Math.floor(Date.now() / 12e4)}`); if(!r.ok) throw new Error(`HTTP ${r.status}`); S.D = await r.json(); return true; }catch(e){ console.warn('淹水感測器', e.message); return false; } }
const mine = i=>{ const c = selected ? selected.county : typeof _pickedCounty === 'string' ? _pickedCounty : ''; return !c || S.D.sites[i][3].startsWith(c); };
function draw(){
  if(S.L){ map.removeLayer(S.L); S.L = null; } if(S.dots){ map.removeLayer(S.dots); S.dots = null; } if(!S.on || !S.D) return;
  if(!map.getPane('flPane')){ map.createPane('flPane'); map.getPane('flPane').style.zIndex = 618; }
  const D = S.D, big = map.getZoom() >= 10.5, wet = new Set(D.cur.map(c=>c[0])), B = map.getBounds().pad(.15), M = [], at = (i, html, tip, z)=>{ const s = D.sites[i]; M.push(L.marker([s[1], s[0]], {pane:'flPane', zIndexOffset:z, icon:L.divIcon({className:'', iconSize:[48, 22], iconAnchor:[24, 11], html})}).bindTooltip(`<b>${s[3]}　${s[2]}</b><br>${tip}<br><span style="color:#667">${s[4]}</span>`, {direction:'top', offset:[0, -10]})); };
  D.cur.filter(c=>!c[7] || big).forEach(c=>at(c[0], pill(c[1], c[3], c[7]), `水深 ${m2(c[1])} 公尺（${hm(c[2])}）<br>${say(c)}`, c[7] ? 0 : 100 + c[1]));
  const seen = new Set(); D.ev.filter(e=>D.at - e[5] < 1440 && !wet.has(e[0])).forEach(e=>{ if(seen.has(e[0])) return; seen.add(e[0]); at(e[0], done, past(e), 50); });
  S.L = L.layerGroup(M).addTo(map); if(!big) return;                                  // 沒有水的感測器：放大才顯示小點，看得出哪裡有裝、哪裡沒回報
  const R = big ? S.rs || (S.rs = L.svg({pane:'flPane'})) : S.rd || (S.rd = L.canvas({pane:'flPane'}));      /* 放大後用 SVG 才點得到；拉遠時點很多，用 canvas */ S.dots = L.layerGroup(D.sites.map((s, i)=>B.contains([s[1], s[0]]) && !wet.has(i) && !seen.has(i) ? L.circleMarker([s[1], s[0]], {renderer:R, pane:'flPane', radius:big ? 7 : 4, weight:big ? 1.5 : 1, color:'#fff', opacity:.9, fillColor:D.on[i] ? '#2f7fb5' : '#97a5b0', fillOpacity:1}).bindTooltip(`<b>${s[3]}　${s[2]}</b><br>${D.on[i] ? '沒有積水' : '超過 3 小時沒有回報'}<br><span style="color:#667">${s[4]}</span>`) : null).filter(Boolean)).addTo(map);
}
function card(){
  let e = $('fl-card'); if(!S.on || S.quiet && !(S.D && S.D.cur.some(c=>c[1] >= 10 && c[4] && !c[7]))){ if(e) e.remove(); return; }      // quiet：災害情境自動打開的，有量到積水才跳出這張卡
  if(!$('fl-css')){ const s = document.createElement('style'); s.id = 'fl-css'; s.textContent = css; document.head.appendChild(s); }
  if(!e){ e = document.createElement('div'); e.id = 'fl-card'; e.className = 'pn'; ($('main') || $('map')).appendChild(e); L.DomEvent.disableClickPropagation(e); L.DomEvent.disableScrollPropagation(e); }
  const D = S.D, close = '<button class="x" aria-label="關閉">×</button>'; if(!D){ e.innerHTML = `${close}<h3>淹水感測器</h3>還沒有資料。上線後第一次更新約需 10 分鐘。`; e.querySelector('.x').onclick = ()=>toggle(false); return; }
  const c = selected ? selected.county : typeof _pickedCounty === 'string' ? _pickedCounty : '', C = D.cur.filter(x=>mine(x[0])), W = C.filter(x=>x[1] >= 10 && x[4] && !x[7]), O = C.filter(x=>!W.includes(x)), V = D.ev.filter(x=>mine(x[0])), n = S.all ? 60 : 8, old = Date.now() / 6e4 - D.at > 45, N = D.sites.reduce((a, s, i)=>a + (mine(i) ? 1 : 0), 0), K = D.on.reduce((a, v, i)=>a + (v && mine(i) ? 1 : 0), 0);
  const it = (i, a, b, t)=>`<button class="it" data-i="${i}"><span>${a}</span><span>${D.sites[i][3]}　${D.sites[i][2]}<small>${b}</small></span></button>`;
  e.innerHTML = `${close}<h3>淹水感測器${c ? `　${c}` : ''}</h3><div class="n"><div><b>${W.length}</b>正在積水</div><div><b>${W.filter(x=>x[1] >= 30).length}</b>0.3 公尺以上</div><div><b>${W.filter(x=>x[3] < 0).length}</b>正在退</div></div>`
    + (W.length ? W.slice(0, n).map(x=>it(x[0], pill(x[1], x[3]), say(x))).join('') : `<div style="color:#a9c6dc">沒有感測器量到 0.1 公尺以上的積水。</div>`)
    + (O.length && S.all ? `<div class="hd">其他有讀數的</div>${O.slice(0, 30).map(x=>it(x[0], pill(x[1], x[3], x[7]), say(x))).join('')}` : '')
    + (V.length ? `<div class="hd">最近 3 天退掉的</div>${V.slice(0, S.all ? 40 : 5).map(x=>it(x[0], done, past(x))).join('')}` : '')
    + (W.length > n || O.length || V.length > 5 ? `<button class="it" data-all="1" style="display:block;color:#6bc8e8;text-align:center">${S.all ? '只看主要的' : '全部列出'}</button>` : '')
    + `<div class="f">${old ? `資料停在 ${md(D.at)}。` : `${hm(D.at)} 更新。`}${N.toLocaleString()} 支感測器，${K.toLocaleString()} 支有回報。只量得到有裝感測器的路口；水利署、縣市政府，民生公共物聯網。</div>`;
  e.querySelector('.x').onclick = ()=>toggle(false); e.querySelectorAll('[data-i]').forEach(b=>b.onclick = ()=>{ const s = D.sites[b.dataset.i]; map.setView([s[1], s[0]], 15); }); const q = e.querySelector('[data-all]'); if(q) q.onclick = ()=>{ S.all = !S.all; card(); };
}
async function toggle(v){
  S.on = v == null ? !S.on : v; clearInterval(S.tm); if(typeof _hazBtn === 'function') _hazBtn(); const b = $('fl-ck'); if(b) b.checked = S.on;
  if(!S.on){ draw(); card(); return; } if(!S.D || Date.now() / 6e4 - S.D.at > 12) await load(); draw(); card(); S.tm = setInterval(async()=>{ if(!document.hidden && await load()){ draw(); card(); } }, 3e5);
}
map.on('zoomend moveend', ()=>{ clearTimeout(S.mv); S.mv = setTimeout(()=>{ const z = map.getZoom() >= 10.5; if(S.on && (z || z !== S.z)){ S.z = z; draw(); } }, 160); });
window.FloodLive = {toggle, S, card, draw};
})();
