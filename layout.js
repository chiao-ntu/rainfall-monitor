/* 新版面：把既有的按鈕搬到新的位置，不複製、不改動原本的功能。
   右上角的「新版面／舊版面」按鈕切換，網址不變，選擇記在該瀏覽器；沒有選過的，手機用新版面、電腦用舊版面。
   本檔載入失敗時，舊版面照常可用。 */
(function(){
  const KEY = 'formosa-ui', U = new URL(location.href), q = U.searchParams.get('ui');
  let pref = q || '';
  try{ if(q) localStorage.setItem(KEY, q); pref = localStorage.getItem(KEY) || pref; }catch(e){}
  if(q){ try{ U.searchParams.delete('ui'); localStorage.getItem(KEY) && history.replaceState(null, '', U); }catch(e){} }      // 先前用 ?ui= 的網址照樣可用，進來後還原成同一個網址
  const phone = window.matchMedia('(max-width:1000px)').matches;                                             // 放得下幾欄
  const isNew = pref ? pref === 'new' : window.matchMedia('(max-width:760px),(max-width:1000px) and (pointer:coarse)').matches;
  //  切換：記住選擇後重新整理。地圖位置與目前的時段、模式一併帶過去
  function swap(){
    const v = isNew ? 'old' : 'new';
    try{ const c = map.getCenter(); sessionStorage.setItem('formosa-view', JSON.stringify([c.lat, c.lng, map.getZoom(), winKey, forecastModel])); }catch(e){}
    try{ localStorage.setItem(KEY, v); if(localStorage.getItem(KEY) !== v) throw 0; location.reload(); }
    catch(e){ U.searchParams.set('ui', v); location.href = U; }                                                 // 瀏覽器不給存時才用網址
  }
  const bSwap = document.createElement('button');
  bSwap.className = 'b'; bSwap.id = 'bLayout'; bSwap.textContent = isNew ? '舊版面' : '新版面'; bSwap.onclick = swap;
  bSwap.style.cssText = 'font-size:12px;padding:4px 12px;border-color:#2a4a66;color:#a8c8e0';
  const ask = document.getElementById('bAsk');
  if(ask){ ask.before(bSwap); bSwap.style.marginLeft = 'auto'; ask.style.marginLeft = '0'; }
  (function restore(n){
    let v = null; try{ v = JSON.parse(sessionStorage.getItem('formosa-view')); }catch(e){}
    if(!v) return;
    if(typeof map === 'undefined' || typeof TOWNSHIPS === 'undefined' || !TOWNSHIPS.length || !document.getElementById('day-btns').children.length){ if(n < 40) setTimeout(()=>restore(n + 1), 250); return; }
    try{ sessionStorage.removeItem('formosa-view'); }catch(e){}
    setTimeout(()=>{ try{ if(v[3] && v[3] !== winKey && !/^custom|^fut1h/.test(v[3])) setWin(v[3]); if(v[4] && v[4] !== forecastModel) setModel(v[4]); map.setView([v[0], v[1]], v[2], {animate:false}); }catch(e){ console.warn('切換版面後還原檢視失敗：', e.message); } }, 700);
  })(0);
  if(!isNew) return;

  const $ = id=>document.getElementById(id);
  const el = (tag, cls, html)=>{ const e = document.createElement(tag); if(cls) e.className = cls; if(html != null) e.innerHTML = html; return e; };
  const short = s=>s.replace(/^昨天\((.*)\)$/, '$1').replace(/^今天\((.*)\)$/, '今天').replace(/[（(].[）)]/g, '');

  const css = el('style'); css.textContent = `
body.ui2 #ctrl{gap:0;padding:0;max-height:none}
body.ui2 #ctrl.collapsed{max-height:0}
.u2-row{display:flex;align-items:center;gap:6px;padding:5px 14px;border-bottom:1px solid #102a40}
.u2-row:last-child{border-bottom:0}
.u2-row .bg{gap:3px;flex-wrap:nowrap}

.u2-a{flex-wrap:wrap}
.u2-sep{width:1px;height:18px;background:#1e4060;margin:0 4px;flex:none}
.u2-gap{flex:1}
body.ui2 #ctrl .b,body.ui2 #ctrl select,body.ui2 #hdr .b{font-size:12px!important;padding:3px 9px!important}
.u2-time{display:flex;align-items:stretch;padding:0;gap:0}
.u2-time section{display:flex;align-items:center;gap:6px;padding:5px 10px;min-width:0}
.u2-time section>b{font-size:12px;white-space:nowrap}
.u2-obs{background:#08222a;flex:0 1 auto}.u2-obs>b{color:#5fd6c3}
.u2-hr{background:#0b1b2c;flex:none;border-left:2px solid #2f7d86;border-right:2px solid #a8803a}.u2-hr>b{color:#cfe4f5}
.u2-fc{background:#1f1a0c;flex:1 1 0}.u2-fc>b{color:#f0c060}
.u2-cus{background:#140f22;flex:none;border-left:2px solid #5a3a8a}.u2-cus>b{color:#b08ae8}
.u2-scroll{overflow-x:auto;scrollbar-width:thin;scrollbar-color:#2a5070 transparent}
.u2-obs #past-btns{flex-direction:row-reverse}
body.ui2 #past-btns .b,body.ui2 #day-btns .b{padding:3px 6px!important}
body.ui2 #h1-range{width:150px!important}
body.ui2 #model-row-wrap{display:flex!important;flex-wrap:nowrap;gap:6px}
body.ui2 #model-row-wrap.u2-off .u2-mdl,body.ui2 #model-row-wrap.u2-off #sys-note{opacity:.35;pointer-events:none}
.u2-mdl{display:flex;gap:6px;align-items:center}
.u2-mdl .b b{font-weight:700;color:#fff}
.u2-mdl .b.on{background:#14507a;border-color:#3a8acc;color:#bfe4fb}
.u2-only{display:none;font-size:12px;color:#8aa8c0}
.u2-off .u2-only{display:inline}
body.ui2 #sys-note>span,body.ui2 #sys-note .b{font-size:11px!important}
#sys-note{white-space:nowrap;overflow-x:auto;scrollbar-width:thin}
.u2-panel{max-width:min(420px,94vw)!important}
.u2-panel .u2-wrap{display:flex;flex-wrap:wrap;gap:5px}
.u2-panel .b,.u2-panel .ext-btn,.u2-panel select{font-size:12px!important;padding:4px 9px!important}
body.ui2 #cust-ctrl,body.ui2 #custom-scale-editor{border-top:1px solid #102a40}
body.ui2 #hdr .dd-btn{border-color:#2a4a66;color:#a8c8e0}
#u2-nav,#u2-pick{display:none}
@media (min-width:1001px) and (max-width:1750px){.u2-obs{max-width:23%}body.ui2 #h1-range{width:120px!important}}
@media (max-width:1000px){
  body.ui2{height:100dvh}
  body.ui2 #hdr{flex-wrap:nowrap;padding:6px 12px;gap:10px}
  body.ui2 #hdr .sub,body.ui2 #ctrl-toggle,body.ui2 #ctl-full,body.ui2 #lsb-toggle,body.ui2 #sb-full,body.ui2 #sb-toggle,body.ui2 #hdr #bAsk{display:none!important}
  body.ui2 #hdr h1{font-size:16px}
  body.ui2 #hdr .tag.time{font-size:12px;margin-left:auto}
  body.ui2 #main{margin-bottom:calc(56px + env(safe-area-inset-bottom))}
  body.ui2 #ctrl,body.ui2 #lsb,body.ui2 #sb{display:none!important}
  body.ui2.u2s-lsb #lsb,body.ui2.u2s-sb #sb{display:flex!important;position:fixed!important;left:0;right:0;top:41px;bottom:calc(56px + env(safe-area-inset-bottom));width:100%!important;max-width:none!important;z-index:2500;border:0}
  body.ui2.u2s-ctrl #ctrl{display:flex!important;position:fixed;left:0;right:0;bottom:calc(56px + env(safe-area-inset-bottom));max-height:72dvh;overflow-y:auto;opacity:1;z-index:2500;border-top:1px solid #2a6a8a;border-radius:12px 12px 0 0;box-shadow:0 -8px 28px rgba(0,0,0,.6)}
  .u2-row{flex-wrap:wrap;padding:12px}
  .u2-row .bg{flex-wrap:wrap;gap:7px}
  .u2-gap,.u2-sep{display:none}
  body.ui2 #ctrl .b,body.ui2 #ctrl select,.u2-panel .b,.u2-panel .ext-btn{font-size:14px!important;padding:9px 12px!important;border-radius:6px}
  body.ui2 #ctrl .ctrl-row{gap:7px}
  .u2-time{flex-direction:column;flex-wrap:nowrap;padding:0}
  .u2-time section{padding:9px 12px;border:0;flex:none;width:100%}
  .u2-hr{border-top:2px solid #2f7d86!important;border-bottom:2px solid #a8803a!important}
  body.ui2 #past-btns .b,body.ui2 #day-btns .b{padding:9px 9px!important}
  .u2-time .u2-scroll .bg{flex-wrap:nowrap}
  body.ui2 #future1h-btns{flex:1 1 0!important;min-width:0!important;flex-wrap:wrap!important}
  body.ui2 #h1-day{flex:1 1 46%;min-width:0}
  body.ui2 #h1-label{flex:1 1 46%;order:1;min-width:0!important}
  body.ui2 #future1h-btns .b{order:2;flex:none}
  body.ui2 #h1-range{flex:1 1 0!important;width:auto!important;min-width:0;height:8px;order:3}
  body.ui2 #h1-range+.b{order:4!important}
  body.ui2 #h1-range::-webkit-slider-thumb{width:24px;height:24px}
  body.ui2 #h1-label{font-size:13px!important}
  body.ui2 #model-row-wrap{flex-wrap:wrap}
  .u2-mdl{flex-wrap:wrap}
  #sys-note{width:100%;padding-bottom:4px}
  .u2-panel .dd-it,.dd-menu .dd-it{padding:9px 4px;font-size:15px}
  .dd-menu .dd-it input{width:18px;height:18px}
  .dd-menu .dd-h{font-size:14px;margin-top:10px}
  body.ui2 .dd-menu{left:8px!important;right:8px!important;top:auto!important;bottom:calc(64px + env(safe-area-inset-bottom));max-width:none!important;max-height:64dvh!important;border-radius:10px;padding:10px 14px;z-index:5200}
  body.ui2 #time-nav{top:8px!important;width:calc(100% - 16px);flex-wrap:wrap;justify-content:center;gap:6px!important;border-radius:12px!important;padding:6px 8px!important}
  body.ui2 #time-nav select{font-size:16px!important;padding:5px 2px!important;flex:1 1 0;min-width:0;order:5}
  body.ui2 #time-nav .b{font-size:16px!important;padding:7px 18px!important}
  body.ui2 #time-nav-label{flex:1;font-size:15px!important;min-width:0!important}
  body.ui2 #time-nav::before{content:'';order:4;flex-basis:100%;height:0}
  body.ui2 #time-nav-fold{display:none}
  body.ui2 .leaflet-top{top:100px}
  body.ui2 .leaflet-control-zoom{display:none}
  body.ui2 #compass-wrap{top:108px!important}
  body.ui2 #compass{display:none!important}
  body.ui2 #map-panel-toggle{width:36px!important;height:36px!important}
  body.ui2 #map-panel-body,body.ui2 #bl-legends{bottom:24px!important}
  body.ui2 #map-panel-body{right:8px!important}
  body.ui2 #bl-legends{left:8px!important;max-width:58vw}
  body.ui2 #wf-legend{display:none!important}
  body.ui2 #ask{top:auto;left:0;right:0;bottom:calc(56px + env(safe-area-inset-bottom));width:100%;height:calc(100dvh - 97px - env(safe-area-inset-bottom));border-radius:0;border-width:1px 0 0}
  body.ui2 #ask-in,body.ui2 #townSearch{font-size:16px!important}
  body.ui2 #lsb span,body.ui2 #sb .sec-h{font-size:14px!important}
  body.ui2 #lsb button{font-size:12px!important;padding:5px 10px!important}
  body.ui2 #lsb>div>div:first-child{padding:11px 12px!important}
  #u2-nav{display:flex;position:fixed;left:0;right:0;bottom:0;height:calc(56px + env(safe-area-inset-bottom));padding-bottom:env(safe-area-inset-bottom);background:#091520;border-top:1px solid #1a3348;z-index:6100}
  #u2-nav button{flex:1;background:none;border:0;color:#8aa8c0;font-size:12px;font-family:inherit;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px}
  #u2-nav svg{width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
  #u2-nav button.on{color:#7ee8a8}
  body.u2-picked #bl-legends{bottom:62px!important}
  #u2-pick.on{display:flex;position:fixed;left:8px;bottom:calc(66px + env(safe-area-inset-bottom));z-index:1200;align-items:center;gap:10px;background:#0d2a44;border:1px solid #3a8acc;color:#e6f4ff;border-radius:20px;padding:9px 18px;font-size:15px;font-family:inherit;box-shadow:0 4px 16px rgba(0,0,0,.5);white-space:nowrap}
  body[class*="u2s-"] #u2-pick{display:none}
}`;
  document.head.appendChild(css);
  document.body.classList.add('ui2');

  const ctrl = $('ctrl'), hdr = $('hdr');
  //  下拉：沿用既有的選單機制（點外面自動收起、一次只開一個）
  function drop(id, label, nodes, wrap){
    const btn = el('button', 'b dd-btn', `${label} ▾`), m = el('div', 'dd-menu u2-panel');
    m.id = id;
    const box = wrap === false ? m : m.appendChild(el('div', 'u2-wrap'));
    nodes.forEach(n=>n && box.appendChild(n));
    document.body.appendChild(m);
    _ddRegister(id);
    btn.onclick = ()=>_ddToggle(id, btn);
    btn._menu = m;
    return btn;
  }
  const hide = m=>{ m.style.display = 'none'; };
  const old = [...ctrl.children];                       // 原本各列；搬空後隱藏
  const btnBy = fn=>[...ctrl.querySelectorAll('button,a')].find(b=>(b.getAttribute('onclick') || b.getAttribute('href') || '').includes(fn));

  // ── 外部資料：同樣分觀測、預測 ──
  const LINK = [
    ['觀測', ['警特報', '紅外線雲圖', '雷達回波圖', 'QPEplus', '日累積雨量', '雨量觀測累積', 'WISSDOM']],
    ['預測', ['定量降雨', '郵票圖', '高空天氣圖', 'MPAS六週雨圖', 'Tropical Tidbits', 'WNC', 'Windy', 'Google Earth']],
    ['颱風', ['颱風資訊', '颱風路徑', 'JMA', 'JTWC', 'CIMSS', 'EasterlyWave']],
    ['防災', ['整合監控', 'FEMA', '3D災害潛勢地圖', 'SMART']]];
  const links = [...ctrl.querySelectorAll('.ext-btn')], byName = Object.fromEntries(links.map(a=>[a.textContent.trim(), a])), P = [];
  LINK.forEach(([h, names], i)=>{
    const w = el('div', 'u2-wrap');
    names.forEach(n=>{ if(byName[n]){ w.appendChild(byName[n]); delete byName[n]; } });
    if(i === LINK.length - 1) Object.values(byName).forEach(a=>w.appendChild(a));                 // 之後新增的連結沒有分類時，放在最後，不會不見
    P.push(el('div', 'dd-h', h), w);
  });
  const bLink = drop('u2LinkMenu', '外部資料', P, false);

  // ── 工具 ──
  const bTool = drop('u2ToolMenu', '工具', [$('bVerifyPage'), $('b3dPage'), btnBy('taiwan_blank_map'), btnBy('downloadRangeCsv'), ...(phone ? [bSwap] : [])]);

  // ── 第一列：看什麼 ──
  const base = drop('u2BaseMenu', '底圖', ['bHimawari', 'himaBand', 'bTerrain', 'bWindField', 'bDarkSea', 'bTownName', 'bBlurRender'].map($));
  const A = el('div', 'u2-row u2-a'), modes = el('div', 'bg'), lay = el('div', 'bg');
  ['bRain', 'bEtr', 'bRisk', 'bWarn', 'bWind', 'bWave', 'bTemp'].forEach(k=>$(k) && modes.appendChild($(k)));
  ['bShort', 'bTyphoon', 'bMty', 'bAr6', 'bFac', 'bTrans'].forEach(k=>$(k) && lay.appendChild($(k)));
  lay.appendChild(base);
  A.append($('countyPick'), modes, el('span', 'u2-sep'), lay);

  // ── 第二列：看何時。觀測｜逐時｜預測，由左到右就是時間先後 ──
  const T = el('div', 'u2-row u2-time');
  const sec = (cls, name, ...n)=>{ const s = el('section', cls); s.append(el('b', '', name), ...n); return s; };
  const roll = n=>{ const d = el('div', 'u2-scroll'); d.appendChild(n); return d; };
  const b6 = drop('u2SegMenu', '6 小時段', [$('future6h-btns')]);
  const past = roll($('past-btns')), day = roll($('day-btns'));
  day.style.flex = '1 1 0'; day.style.minWidth = 0; past.style.minWidth = 0;
  [past, day].forEach(d=>d.addEventListener('wheel', e=>{ if(d.scrollWidth > d.clientWidth && !e.deltaX){ d.scrollLeft += e.deltaY; e.preventDefault(); } }, {passive:false}));      // 放不下時，滑鼠滾輪可以左右捲
  $('bCust').textContent = '範圍'; $('bCustomScale').textContent = '色階級距';                    // 這兩個常一起用，放在一起
  T.append(sec('u2-obs', '觀測', past), sec('u2-hr', '逐時', $('future1h-btns')), sec('u2-fc', '預測', b6, day), sec('u2-cus', '自訂', $('bCust'), $('bCustomScale')));

  // ── 第三列：用哪個預報 ──
  const wrap = $('model-row-wrap'), row = $('model-row'), G = [['融合', []], ['傳統物理', []], ['AI 模式', []]];
  let gi = -1;
  [...row.children].forEach(n=>{ if(n.tagName === 'SPAN'){ gi++; n.remove(); } else if(G[gi]) G[gi][1].push(n); });
  const mdl = el('div', 'u2-mdl'), MB = G.map(([name, nodes], i)=>{ const b = drop('u2Mdl' + i, name, nodes); mdl.appendChild(b); return [name, nodes.filter(n=>n.classList.contains('model-btn')), b]; });
  MB.forEach(([, nodes, b])=>nodes.forEach(n=>n.addEventListener('click', ()=>hide(b._menu))));
  row.replaceChildren(mdl);
  row.append(el('span', 'u2-only', '看觀測時不分模式'));
  if($('bNowcast')) mdl.appendChild($('bNowcast'));
  wrap.classList.add('u2-row');

  // ── 換上新的三列 ──
  ctrl.prepend(A, T, wrap);
  old.forEach(r=>{ if(r !== wrap && r.id !== 'cust-ctrl' && r.id !== 'custom-scale-editor') r.style.display = 'none'; });
  if(phone) lay.append(bLink, bTool); else hdr.append(bLink, bTool, bSwap, $('bAsk'));
  bSwap.style.marginLeft = '0'; if(!phone) bLink.style.marginLeft = 'auto';

  // ── 目前的選擇要看得到：收進選單的項目，把選到的名稱寫在按鈕上 ──
  function sync(){
    MB.forEach(([name, nodes, b])=>{ const on = nodes.find(n=>n.classList.contains('on')); b.innerHTML = `${name}${on ? `　<b>${on.textContent.trim()}</b>` : ''} ▾`; b.classList.toggle('on', !!on); });
    const s = [...$('future6h-btns').children].find(n=>n.classList.contains('on'));
    b6.innerHTML = `6 小時段${s ? `　<b>${s.title || s.textContent}</b>` : ''} ▾`; b6.classList.toggle('on', !!s);
    base.classList.toggle('on', ['bHimawari', 'bTerrain', 'bWindField', 'bDarkSea', 'bTownName'].some(k=>$(k) && $(k).classList.contains('on')));
    wrap.classList.toggle('u2-off', wrap.style.display === 'none');
  }
  function label(){                                      // 日期去掉星期的括號，放得下一整排；完整日期留在提示
    [$('past-btns'), $('day-btns')].forEach(c=>[...c.children].forEach(b=>{ const t = b.textContent, s = short(t); if(s !== t){ b.title = t; b.textContent = s; } }));
    let d = '';
    [...$('future6h-btns').children].forEach(b=>{ const m = b.textContent.match(/^(\d+\/\d+) /); if(m) d = m[1]; if(d && !b.title) b.title = m ? b.textContent : `${d} ${b.textContent}`; b.onmouseup = ()=>hide(b6._menu); });
    past.scrollLeft = 1e5;
  }
  let tk = 0; const later = ()=>{ if(!tk) tk = requestAnimationFrame(()=>{ tk = 0; label(); sync(); }); };
  const mo = new MutationObserver(later);
  ['past-btns', 'day-btns', 'future6h-btns'].forEach(k=>mo.observe($(k), {childList:true, subtree:true, attributes:true, attributeFilter:['class']}));
  MB.forEach(([, nodes])=>nodes.forEach(n=>mo.observe(n, {attributes:true, attributeFilter:['class']})));
  mo.observe(base._menu, {subtree:true, attributes:true, attributeFilter:['class']});
  mo.observe(wrap, {attributes:true, attributeFilter:['style']});
  later();

  // ── 手機：地圖占滿，其他內容從下方五個鍵打開 ──
  const I = {map:'<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>', ctrl:'<path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/>', lsb:'<path d="M12 4 2.5 20h19L12 4z"/><path d="M12 10v4M12 17v.5"/>', sb:'<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>', ask:'<path d="M4 5h16v11H10l-5 4v-4H4z"/>'};
  const nav = el('nav'); nav.id = 'u2-nav';
  const SHEET = ['ctrl', 'lsb', 'sb'];
  function open(k){
    document.querySelectorAll('.dd-menu').forEach(hide);
    const askOn = $('ask').classList.contains('on');
    if((k === 'ask') !== askOn) askToggle();
    const same = document.body.classList.contains('u2s-' + k);
    SHEET.forEach(s=>document.body.classList.toggle('u2s-' + s, s === k && !same));
    mark();
    if(k === 'sb' && !same) setTimeout(()=>{ try{ selected ? updateInfo(selected) : updateAllDistrictCharts(); }catch(e){} }, 60);      // 面板剛打開才有寬度，圖要重畫
  }
  function mark(){ const k = $('ask').classList.contains('on') ? 'ask' : SHEET.find(s=>document.body.classList.contains('u2s-' + s)) || 'map'; [...nav.children].forEach(b=>b.classList.toggle('on', b.dataset.k === k)); }
  [['map', '地圖'], ['ctrl', '圖層與時間'], ['lsb', '警戒'], ['sb', '鄉鎮'], ['ask', 'FORMOSA 說']].forEach(([k, t])=>{ const b = el('button', '', `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>${t}`); b.dataset.k = k; b.onclick = ()=>open(k); nav.appendChild(b); });
  document.body.appendChild(nav);
  new MutationObserver(mark).observe($('ask'), {attributes:true, attributeFilter:['class']});
  mark();
  //  選了日期、時段或主題就收起面板，直接看地圖；疊加圖層可以連續勾，不收
  ctrl.addEventListener('click', e=>{ if(phone && e.target.closest('#past-btns .b,#day-btns .b') || phone && modes.contains(e.target) && e.target.tagName === 'BUTTON') open('map'); });
  document.addEventListener('click', e=>{ if(phone && e.target.closest('#future6h-btns .b,.model-btn')) open('map'); });
  //  點了鄉鎮：地圖下方出現地名，點它看詳情（電腦版右側面板的內容）
  const pick = el('button'); pick.id = 'u2-pick'; pick.onclick = ()=>open('sb'); document.body.appendChild(pick);
  new MutationObserver(()=>{ const t = $('iTitle').textContent.trim(), on = typeof selected !== 'undefined' && !!selected; pick.classList.toggle('on', on); document.body.classList.toggle('u2-picked', on); pick.textContent = `${t}　看詳情 ›`; }).observe($('iTitle'), {childList:true, characterData:true, subtree:true});
  setTimeout(()=>{ try{ _afterMapResize(); if(phone) !sessionStorage.getItem('formosa-view') && map.fitBounds([[21.85, 119.95], [25.35, 122.05]], {animate:false}); }catch(e){} }, 350);
})();
