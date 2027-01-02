/* 版面：把既有的按鈕搬到新的位置，不複製、不改動原本的功能。
   電腦：地圖滿版，標題列、左側圖示列、警戒與鄉鎮面板、下方時間列都浮在地圖上；手機：地圖占滿，其他內容從下方五個鍵打開。
   本檔載入失敗時，頁面仍以原本的排列顯示，功能照常。 */
(function(){
  try{ localStorage.removeItem('formosa-ui'); const U = new URL(location.href); if(U.searchParams.has('ui')){ U.searchParams.delete('ui'); history.replaceState(null, '', U); } }catch(e){}
  const phone = window.matchMedia('(max-width:1000px)').matches;                                             // 放得下幾欄
  const $ = id=>document.getElementById(id);
  const el = (tag, cls, html)=>{ const e = document.createElement(tag); if(cls) e.className = cls; if(html != null) e.innerHTML = html; return e; };
  const short = s=>s.replace(/^昨天\((.*)\)$/, '$1').replace(/^今天\((.*)\)$/, '今天').replace(/[（(].[）)]/g, '');

  const css = el('style'); css.textContent = `
:root{--bg:#050f1a;--panel:rgba(7,20,33,.94);--line:#1d425f;--bd:#28557a;--btn:#0b2236;--ink:#e3eef8;--ink2:#a9c6dc;--ink3:#7f9db6;--accent:#6bc8e8;--hot:#ffd08a;--L:92px;--R:10px;--D:10px;--LX:10px;--LG:0px;--DL:92px;--SBW:336px}
body.ui2{background:var(--bg);color:var(--ink);font-family:"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif}
.pn{background:var(--panel);border:1px solid var(--line);border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.34)}
body.ui2 .b,.pn button,.pn select{font-family:inherit;font-size:13px!important;line-height:1.35;padding:4px 10px!important;color:var(--ink2)!important;background:var(--btn);border:1px solid var(--bd)!important;border-radius:6px;cursor:pointer}
body.ui2 .b:hover,.pn button:hover{background:#123250}
body.ui2 .b.on,.pn button[aria-pressed=true]{background:#1b5a86!important;color:#fff!important;border-color:#3f95cf!important;font-weight:500}
body.ui2 .b.vo-btn{border-style:dashed!important}body.ui2 .b.hi-btn.on{background:#8a2f1a!important;border-color:#ff7a55!important}body.ui2 .b.lo-btn.on{background:#1a4a8a!important}
body.ui2 button:focus-visible,body.ui2 select:focus-visible,body.ui2 input:focus-visible,body.ui2 a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.seg{display:inline-flex;border:1px solid var(--bd);border-radius:7px;overflow:hidden;flex:none}
.seg>button,.seg>.b{border:0!important;border-radius:0!important;white-space:nowrap}.seg>*+*{border-left:1px solid var(--bd)!important}
body.ui2 input[type=range]{-webkit-appearance:none;appearance:none;height:6px;border-radius:3px;background:#1d3f5c;accent-color:#5bb8e6}
body.ui2 input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;border-radius:50%;background:#5bb8e6;border:2px solid #dff1fb;box-shadow:0 1px 5px rgba(0,0,0,.5);cursor:pointer}
.u2-row{display:flex;align-items:center;gap:8px}.u2-row .bg{gap:3px;flex-wrap:nowrap}
#ctrl section{display:flex;align-items:center;gap:7px;min-width:0}#ctrl section>b{font-size:13px;font-weight:500;color:var(--ink3);white-space:nowrap}
.u2-scroll{overflow-x:auto;scrollbar-width:none}.u2-scroll::-webkit-scrollbar{display:none}
.u2-obs #past-btns{flex-direction:row-reverse}
body.ui2 #model-row-wrap{display:flex!important;flex-wrap:nowrap}
body.ui2 #model-row-wrap.u2-off .u2-mdl,body.ui2 #model-row-wrap.u2-off #sys-note{opacity:.35;pointer-events:none}
.u2-mdl{display:flex;gap:6px;align-items:center}.u2-mdl .b b{font-weight:700;color:#fff}
.u2-only{display:none;font-size:12px;color:var(--ink3)}.u2-off .u2-only{display:inline}
body.ui2 #sys-note>span,body.ui2 #sys-note .b{font-size:12px!important}
#sys-note{white-space:nowrap;overflow-x:auto;scrollbar-width:none}#sys-note::-webkit-scrollbar{display:none}#u2NoteMenu #sys-note{white-space:normal;line-height:2.2;overflow:visible}
body.ui2 .dd-menu{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 13px;font-size:13px;color:var(--ink);box-shadow:0 8px 28px rgba(0,0,0,.45)}
body.ui2 .dd-h{color:var(--accent);font-weight:700;margin:7px 0 4px}body.ui2 .dd-h:first-child{margin-top:0}.dd-d{border-top:1px solid var(--line);margin-top:6px}.dd-d>summary{display:flex;align-items:center;gap:8px;list-style:none;cursor:pointer;padding:8px 2px;color:var(--accent);font-weight:700}.dd-d>summary::-webkit-details-marker{display:none}.dd-d>summary::before{content:'';width:7px;height:7px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(-45deg);transition:transform .2s;flex:none;margin:0 3px}.dd-d[open]>summary::before{transform:rotate(45deg)}.dd-d>summary:hover{color:#fff}.dd-d>summary b{margin-left:auto;min-width:18px;text-align:center;border-radius:9px;background:#1b6fa8;color:#fff;font-size:12px;line-height:18px;padding:0 5px}.u2-gt{flex-basis:100%;color:var(--accent);font-size:13px;font-weight:700;margin-top:4px}body.ui2 .dd-it{padding:3px 4px;border-radius:5px}body.ui2 .dd-it:hover{background:rgba(107,200,232,.12)}
.u2-panel{max-width:min(420px,94vw)!important}.u2-panel .u2-wrap{display:flex;flex-wrap:wrap;gap:6px}
body.ui2 .ext-btn{font-size:13px;padding:4px 10px;color:var(--ink2);background:var(--btn);border:1px solid var(--bd)!important;border-radius:6px}
body.ui2 #cust-ctrl,body.ui2 #custom-scale-editor{border-top:1px solid var(--line);background:none!important;border-bottom:0!important;padding:8px 2px 2px!important}
#u2-nav,#u2-pick{display:none}
/* 右側面板 */
body.ui2 #sb{background:var(--panel)}body.ui2 #iTitle{font-size:20px!important;color:#fff!important;padding:12px 64px 6px 14px!important}
/* 右側面板字級：面板裡各段落自己寫 9～12 像素，這裡統一提高，之後新增的段落也不會再出現看不清楚的小字 */
body.ui2 :is(#sb,#lsb,#chart-hover-tip,#scatter-tip,.leaflet-tooltip,.leaflet-popup) :is([style*="font-size:8px"],[style*="font-size: 8px"],[style*="font-size:9px"],[style*="font-size: 9px"],[style*="font-size:10px"],[style*="font-size: 10px"]){font-size:12.5px!important}
body.ui2 :is(#sb,#lsb,#chart-hover-tip,#scatter-tip,.leaflet-tooltip,.leaflet-popup) :is([style*="font-size:11px"],[style*="font-size: 11px"]),body.ui2 #sb .station-row span{font-size:13px!important}
body.ui2 #sb :is([style*="font-size:12px"],[style*="font-size: 12px"]),body.ui2 #sb .ir{font-size:14px!important}body.ui2 #sb .ir .l{color:var(--ink2)}body.ui2 #sb .station-row .sn{color:var(--ink2)}body.ui2 #sb .sr{font-size:13px;grid-template-columns:86px 1fr 62px;margin-bottom:6px}body.ui2 #sb .sbw{height:9px}body.ui2 #sb :is(.sl2,.sv){color:var(--ink2)}
body.ui2 #sbCountyPick,body.ui2 #townSearch{font-size:14px!important;padding:6px 8px!important;background:var(--btn)!important;border:1px solid var(--bd)!important;border-radius:6px!important;color:var(--ink)!important}
body.ui2 .sec{margin:0;border:0;border-top:1px solid var(--line);border-radius:0;background:none}body.ui2 .sec-h{background:none;color:var(--ink);font-size:16px;font-weight:700;padding:10px 12px}body.ui2 .sec-h:hover{background:rgba(107,200,232,.08)}body.ui2 .sec-arrow{color:var(--ink3);font-size:13px}
body.ui2 .sec-body{padding:2px 12px 12px}body.ui2 #cv,body.ui2 .sec-body canvas{border-radius:6px}
body.ui2 #sb-scroll{scrollbar-width:thin;scrollbar-color:#2a5070 transparent;padding:0}
body.ui2 #bl-legends,body.ui2 #map-panel-body{z-index:1000!important}
/* 可以拖著走的面板：抓標題列 */
.grip{display:block;cursor:move;touch-action:none;user-select:none;-webkit-user-select:none}.grip::before{content:'⠿';margin-right:7px;color:var(--ink3);font-weight:400}.dragged{transition:none!important;z-index:2400!important}
/* 警戒面板 */
body.ui2 #lsb{background:var(--panel);border:1px solid var(--line)}
body.ui2 #lsb>div{border-top-color:var(--line)!important;border-top-width:1px!important}body.ui2 #lsb>div:first-child{border-top:0!important}
body.ui2 #lsb>div>div:first-child{background:none!important;border-bottom:0!important;padding:9px 11px!important}body.ui2 #lsb>div>div:first-child>span:first-child{font-size:13px!important}
body.ui2 #lsb>div>div:last-child{background:none!important;padding:0 11px 9px!important;font-size:12px!important}
body.ui2 #lsb>div>div:first-child{flex-wrap:nowrap!important;gap:6px}body.ui2 #lsb>div>div:first-child>span:first-child{white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis;letter-spacing:-.01em}body.ui2 #lsb>div>div:first-child>:not(:first-child){flex:none}
body.ui2 #lsb button{white-space:nowrap;font-size:11px!important;padding:1px 5px!important;background:none!important;border:1px solid var(--bd)!important;border-radius:5px!important;color:var(--ink3)!important}
/* 地圖上的圖例 */
body.ui2 #colorbar,body.ui2 #scalebar-wrap,body.ui2 #overlay-legend,body.ui2 #wf-legend,body.ui2 #typhoon-legend{background:var(--panel)!important;border-color:var(--line)!important;border-radius:9px!important;color:var(--ink)!important;box-shadow:0 4px 16px rgba(0,0,0,.3)!important}
body.ui2 #wf-legend .wk{display:flex;flex-wrap:wrap;gap:3px 14px;align-items:center;font-size:13px;line-height:1.5}body.ui2 #wf-legend .wk span{white-space:nowrap}body.ui2 #wf-legend .wr{display:inline-flex;align-items:center;gap:6px}body.ui2 #colorbar *,body.ui2 #wf-legend *,body.ui2 #typhoon-legend *,body.ui2 #overlay-legend *{color:var(--ink)!important;border-color:rgba(255,255,255,.35)}body.ui2 #cb-title{font-size:12px!important;font-weight:500!important;color:var(--ink2)!important}
body.ui2 .leaflet-control-scale-line{color:var(--ink)!important;border-color:var(--ink3)!important;text-shadow:none!important}
body.ui2 .leaflet-container{background:#05101c!important}
body.ui2 .leaflet-bar{border:1px solid var(--line)!important;border-radius:9px;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,.3)}body.ui2 .leaflet-bar a{background:var(--panel);color:var(--ink);border-bottom-color:var(--line);width:32px;height:32px;line-height:32px}body.ui2 .leaflet-bar a:hover{background:#123250;color:#fff}body.ui2 .leaflet-bar a.leaflet-disabled{background:var(--panel);color:#46627a}
body.ui2 .leaflet-control-attribution{background:rgba(7,20,33,.62)!important;color:var(--ink3);font-size:11px;border-radius:6px 0 0 0}body.ui2 .leaflet-control-attribution a{color:var(--ink2)}
body.ui2 #map-panel-toggle{background:var(--panel)!important;border-color:var(--line)!important;color:var(--ink)!important;border-radius:7px!important}
body.ui2 #ask{background:var(--panel);border-color:var(--line);border-radius:12px;font-size:14px}
body.st-far .leaflet-overlay-pane canvas{filter:none!important;opacity:.75}
body.imp-near #colorbar{display:none!important}
/* 3D：原本的 2D 畫面藏起來，圖示與提示框留在上面 */
#gl3d{position:absolute;inset:0;z-index:1;background:#0b1d2c}#gl3d canvas{pointer-events:auto!important}
.is3d .leaflet-map-pane canvas.leaflet-zoom-animated,.is3d .leaflet-map-pane svg.leaflet-zoom-animated,.is3d .leaflet-tile-container,.is3d .leaflet-image-layer,.is3d #map-overlay{visibility:hidden!important;pointer-events:none!important}
.is3d .leaflet-map-pane{pointer-events:none}.is3d .leaflet-map-pane .leaflet-marker-icon,.is3d .leaflet-map-pane .leaflet-popup{pointer-events:auto}.v3-off{visibility:hidden!important;pointer-events:none!important}
.is3d .leaflet-control-attribution{display:none}
/* 3D 時面板不做毛玻璃：背後的畫面每一格都在變，每一格都要重新模糊一次 */
.is3d .pn,.is3d .dd-menu,body.is3d.ui2 #ask{--panel:rgba(7,20,33,.95)}
#sb #body-impact button{border:0!important;background:none;padding:4px 0!important;border-radius:4px}#sb #body-impact .im-csv{border:1px solid var(--bd)!important;padding:3px 9px!important}
.maplibregl-ctrl-attrib{font-size:11px;color:#2b3a46;background:rgba(255,255,255,.72)!important}
#v3-ctl{position:absolute;z-index:1000;display:flex;flex-direction:column;overflow:hidden}#v3-ctl button{width:34px;height:34px;padding:0!important;border:0!important;border-radius:0;background:none;display:grid;place-items:center}#v3-ctl button+button{border-top:1px solid var(--line)!important}#v3-ctl svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
#dock{position:absolute;z-index:1250;display:flex;flex-direction:column;gap:8px;pointer-events:none;align-items:center}#dock>*{pointer-events:auto;width:100%;max-width:960px;box-sizing:border-box}
@media (min-width:1001px){
  body.ui2 #main{position:fixed;inset:0;display:block}
  body.ui2 #map{position:absolute!important;inset:0;width:100%;height:100%}
  body.ui2 #ctrl-toggle,body.ui2 #ctl-full,body.ui2 #lsb-toggle,body.ui2 #time-nav,body.ui2 #time-nav-show,body.ui2 #compass{display:none!important}
  body.ui2 #hdr{position:fixed;top:10px;left:10px;right:10px;height:50px;z-index:1500;display:flex;align-items:center;gap:12px;padding:0 12px;flex-wrap:nowrap;box-sizing:border-box}
  body.ui2 #hdr h1{font-size:18px;letter-spacing:.06em;margin:0;line-height:1.15;color:#fff;display:flex;align-items:baseline;gap:10px}body.ui2 #hdr .sub{font-size:12px;white-space:nowrap;margin-top:2px}
  body.ui2 #hdr .tag.time{border:0;background:none;padding:0;font-size:12px;font-weight:400;letter-spacing:0;color:var(--ink3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:26em}
  body.ui2 #hdr>select{font-size:13px!important}
  .u2-modes{overflow-x:auto;scrollbar-width:none;min-width:0;flex:0 1 auto}.u2-modes::-webkit-scrollbar{display:none}.u2-modes .bg{gap:0;flex-wrap:nowrap}
  #u2-rail{position:absolute;left:10px;top:70px;z-index:1300;width:72px;display:flex;flex-direction:column;overflow:hidden}
  #u2-rail .b,#u2-rail button{width:100%;border:0!important;border-radius:0!important;background:none;display:flex;flex-direction:column;align-items:center;gap:3px;padding:8px 0 7px!important;font-size:12px!important;white-space:nowrap}#u2-rail .b+.b{border-top:1px solid rgba(29,66,95,.55)!important}.u2-g+.u2-g{border-top:2px solid #2b6088}.u2-g>i{display:block;text-align:center;font:600 11px/1 inherit;font-family:inherit;font-style:normal;letter-spacing:.2em;text-indent:.2em;color:var(--accent);padding:7px 0 3px;background:rgba(107,200,232,.07)}
  #u2-rail .b.on{box-shadow:inset 3px 0 0 var(--accent)}
  @media (max-height:740px){#u2-rail .b,#u2-rail button{padding:5px 0 4px!important;gap:1px}#u2-rail svg{width:18px;height:18px}.u2-g>i{padding:4px 0 1px}}
  #u2-rail svg,#u2-nav svg{width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
  body.ui2 #lsb{position:absolute!important;left:92px;top:70px;width:248px!important;max-height:calc(100% - 80px - max(20px,var(--LG) + 8px));height:auto;z-index:1200;border-radius:10px}body.ui2.no-lsb #lsb{display:none!important}
  body.ui2 #lsb>div{flex:0 1 auto!important}body.ui2 #lsb>div>div:last-child{max-height:32vh}
  body.ui2 #sb{position:absolute!important;right:10px;top:70px;bottom:26px;width:var(--SBW)!important;z-index:1200;border-radius:10px;border:1px solid var(--line)}body.ui2.no-sb #sb{display:none!important}
  body.ui2 #sb-toggle,body.ui2 #sb-full{position:absolute!important;z-index:1210!important;top:78px;width:26px;height:26px;padding:0!important;border:0!important;background:none!important;writing-mode:horizontal-tb!important;margin:0!important;color:var(--ink3)!important;font-size:15px!important;display:grid;place-items:center}
  body.ui2 #sb-toggle{right:16px}body.ui2 #sb-full{right:42px}body.ui2.no-sb #sb-full{display:none}body.ui2.no-sb #sb-toggle{right:10px;top:70px;width:34px;height:34px;background:var(--panel)!important;border:1px solid var(--line)!important;border-radius:9px!important}
  body.ui2.panel-full #sb{left:92px;width:auto!important}body.ui2.panel-full #lsb,body.ui2.panel-full #dock{display:none!important}
  body.ui2 #dock{left:var(--DL);right:calc(var(--R) + 10px);bottom:10px}
  body.ui2 #ctrl{display:flex!important;flex-direction:column;gap:8px;padding:10px 14px;max-height:none;overflow:visible;border-bottom:1px solid var(--line)}
  body.ui2.st-on #ctrl{display:none!important}
  #u2-play{width:42px;height:42px;border-radius:50%!important;padding:0!important;font-size:16px!important;background:#1b6fa8!important;color:#fff!important;border-color:#3f95cf!important;flex:none}
  .u2-hr{flex:1;min-width:0}.u2-hr>b{display:none}body.ui2 #future1h-btns{flex:1!important;gap:8px!important;min-width:0!important}body.ui2 #h1-range{flex:1!important;width:auto!important;min-width:40px}body.ui2 #h1-label{display:none}
  #u2-val{font-size:15px;font-weight:700;color:#fff;text-align:right;min-width:9.6em;line-height:1.3;font-variant-numeric:tabular-nums;background:none!important;border:0!important;padding:0!important}#u2-val small{display:block;font-weight:400;font-size:12px;color:var(--ink2)}
  .u2-obs{flex:0 1 auto;max-width:42%}.u2-fc{flex:1 1 0}.u2-cus{margin-left:auto;display:flex;gap:6px;flex:none}
  body.ui2 #past-btns .b,body.ui2 #day-btns .b{padding:4px 8px!important}
  #u2-fold{width:26px;height:26px;padding:0!important;border:0!important;background:none!important;flex:none}body.u2-fold #ctrl>*:not(.u2-top){display:none!important}
  body.ui2 .leaflet-top.leaflet-left{left:calc(var(--L) + 2px);top:60px}body.ui2 .leaflet-bottom.leaflet-right{right:var(--R)}
  #v3-ctl{right:calc(var(--R) + 10px);top:112px}
  body.ui2 #compass-wrap{right:calc(var(--R) + 10px)!important;top:76px!important}
  body.ui2 #map-panel-body{right:calc(var(--R) + 10px)!important;bottom:calc(var(--D) + 12px)!important}body.ui2 #bl-legends{left:var(--LX)!important;bottom:10px!important;max-width:330px}
  #ask{top:70px;right:10px;height:min(640px,calc(100vh - 100px))}
  .maplibregl-ctrl-bottom-right{right:var(--R)!important}
}
@media (min-width:1001px) and (max-width:1420px){body.ui2 #hdr .tag.time{max-width:15em}#ctrl .u2-cus>b{display:none}.u2-mdl{gap:4px}body.ui2 .u2-mdl .b,body.ui2 .u2-cus .b{padding:4px 7px!important}}
@media (min-width:1001px) and (max-width:1140px){#model-row-wrap.u2-row{flex-wrap:wrap;row-gap:6px}#model-row-wrap .u2-mdl{flex-wrap:wrap}}
@media (min-width:1001px) and (max-width:1320px){body.ui2 #hdr .sub{display:none}body.ui2 #hdr{gap:8px}}
@media (max-width:1000px){
  :root{--N:56px;--HD:41px}
  html{-webkit-text-size-adjust:100%;text-size-adjust:100%;overscroll-behavior:none}
  body.ui2{height:100vh;height:100dvh;width:100%;overscroll-behavior:none}
  /* 輸入框、下拉小於 16px 時，iPhone 點下去會把整頁放大而且不會自己縮回來，看起來就像版面超出螢幕 */
  body.ui2.ui2 :is(#ctrl,#sb,#ask,#time-nav,#cwc,.dd-menu,body) :is(select,textarea,input:not([type=range]):not([type=checkbox]):not([type=radio])){font-size:16px!important}
  body.ui2 #hdr{flex-wrap:nowrap;padding:6px 12px;gap:10px}
  body.ui2 #hdr .sub,body.ui2 #ctrl-toggle,body.ui2 #ctl-full,body.ui2 #lsb-toggle,body.ui2 #sb-full,body.ui2 #sb-toggle,body.ui2 #hdr #bAsk{display:none!important}
  body.ui2 #hdr h1{font-size:16px}
  body.ui2 #hdr .tag.time{font-size:12px;margin-left:auto}
  body.ui2 #main{margin-bottom:calc(var(--N) + env(safe-area-inset-bottom))}
  body.ui2 #ctrl,body.ui2 #lsb,body.ui2 #sb{display:none!important}
  body.ui2.u2s-lsb #lsb,body.ui2.u2s-sb #sb{display:flex!important;position:fixed!important;left:0;right:0;top:var(--HD);bottom:calc(var(--N) + env(safe-area-inset-bottom));width:100%!important;max-width:none!important;z-index:2500;border:0}
  body.ui2.u2s-ctrl #ctrl{display:flex!important;position:fixed;left:0;right:0;bottom:calc(var(--N) + env(safe-area-inset-bottom));max-height:72dvh;overflow-y:auto;opacity:1;z-index:2500;border-top:1px solid #2a6a8a;border-radius:12px 12px 0 0;box-shadow:0 -8px 28px rgba(0,0,0,.6)}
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
  body.ui2 .dd-menu{left:8px!important;right:8px!important;top:auto!important;bottom:calc(var(--N) + 8px + env(safe-area-inset-bottom));max-width:none!important;max-height:64dvh!important;border-radius:10px;padding:10px 14px;z-index:5200}
  body.ui2 #time-nav{z-index:1000!important;top:8px!important;width:calc(100% - 16px);flex-wrap:wrap;justify-content:center;gap:6px!important;border-radius:12px!important;padding:6px 8px!important}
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
  body.ui2 #wf-legend{padding:4px 8px!important}body.ui2 #wf-legend .wk{font-size:12px;gap:2px 10px}
  body.ui2 #ask{top:auto;left:0;right:0;bottom:calc(var(--N) + env(safe-area-inset-bottom));width:100%;height:calc(100dvh - var(--HD) - var(--N) - env(safe-area-inset-bottom));border-radius:0;border-width:1px 0 0}
  body.ui2 #ask-in,body.ui2 #townSearch{font-size:16px!important}
  body.ui2 #lsb span{font-size:14px!important}body.ui2 #sb .sec-h{font-size:16px!important}
  body.ui2 #lsb button{font-size:12px!important;padding:5px 10px!important}
  body.ui2 #lsb>div>div:first-child{padding:11px 12px!important}
  #u2-nav{display:flex;position:fixed;left:0;right:0;bottom:0;height:calc(var(--N) + env(safe-area-inset-bottom));padding-bottom:env(safe-area-inset-bottom);background:#091520;border-top:1px solid #1a3348;z-index:6100}
  #u2-nav button{flex:1 1 auto;min-width:0;padding:0 3px;white-space:nowrap;background:none;border:0;color:#8aa8c0;font-size:12px;font-family:inherit;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px}
  #u2-nav svg{width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
  #u2-nav button.on{color:#7ee8a8}
  body.u2-picked #bl-legends{bottom:62px!important}
  #u2-pick.on{display:flex;position:fixed;left:8px;bottom:calc(var(--N) + 10px + env(safe-area-inset-bottom));z-index:1200;align-items:center;gap:10px;background:#0d2a44;border:1px solid #3a8acc;color:#e6f4ff;border-radius:20px;padding:9px 18px;font-size:15px;font-family:inherit;box-shadow:0 4px 16px rgba(0,0,0,.5);white-space:nowrap}
  body[class*="u2s-"] #u2-pick{display:none}
  :root{--panel:rgba(7,20,33,.985)}
  body.ui2 #main{position:relative}
  .u2-a .seg{flex:1 1 100%;min-width:0;flex-wrap:wrap;border:0;overflow:visible}.u2-a .seg>.b{border:1px solid var(--bd)!important;border-radius:6px!important}
  body.ui2 #u2-pick.on{bottom:calc(var(--N) + 10px + env(safe-area-inset-bottom) + var(--D))}
  body.ui2 #dock{left:8px;right:8px;bottom:8px}
  #u2-v3{position:absolute;z-index:1100;right:52px;top:109px;background:var(--panel)}
  #v3-ctl{right:8px;top:156px}
  #u2-nav svg{width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
  body.ui2.st-on #bl-legends,body.ui2.st-on #map-panel-body,body.ui2.imp-on #bl-legends,body.ui2.imp-on #map-panel-body{bottom:calc(var(--D) + 12px)!important}
  body.ui2 #cwc,body.ui2 #st-sec{max-width:calc(100vw - 16px)}
}
@media (max-width:350px){body.ui2 #time-nav select{padding:5px 0!important;letter-spacing:-.05em}#u2-nav button{font-size:11px}}
/* 手機橫放：高度很少，標題列收掉，時間與選單排成一列 */
@media (max-width:1000px) and (max-height:520px){
  :root{--N:40px;--HD:0px}
  body.ui2 #hdr{display:none!important}
  body.ui2 #time-nav{flex-wrap:nowrap;top:6px!important;padding:4px 6px!important}body.ui2 #time-nav::before{display:none}body.ui2 #time-nav select{flex:0 1 7.5em;padding:3px 2px!important}body.ui2 #time-nav .b{padding:4px 12px!important}
  body.ui2 .leaflet-top{top:52px}#u2-v3{top:62px}body.ui2 #compass-wrap{top:60px!important}#v3-ctl{top:108px}
  #u2-nav button{flex-direction:row;gap:6px}#u2-nav svg{width:17px;height:17px}
  body.ui2 #colorbar{zoom:.78}
  body.ui2.u2s-ctrl #ctrl{max-height:calc(100dvh - var(--N))}
}`;
  document.head.appendChild(css);
  document.body.classList.add('ui2');

  const ctrl = $('ctrl'), hdr = $('hdr'), main = $('main');
  //  面板擋到地圖時可以抓著標題拖走（滑鼠、觸控都可以）；留一截在畫面裡才抓得回來；連按兩下回到原位
  window.dragPanel = (e, h)=>{
    if(!h || h._d) return; h._d = true; h.title = '拖曳可以移動，連按兩下回到原位'; let s = null; const home = ()=>{ ['left', 'top', 'right', 'bottom', 'transform'].forEach(k=>e.style[k] = ''); e.classList.remove('dragged'); };
    const put = (x, y)=>{ const p = e.offsetParent && getComputedStyle(e).position !== 'fixed' ? e.offsetParent.getBoundingClientRect() : {left:0, top:0}, w = e.offsetWidth, nav = phone ? 60 : 8; x = Math.max(70 - w, Math.min(innerWidth - 70, x)); y = Math.max(4, Math.min(innerHeight - nav - 36, y)); Object.assign(e.style, {left:x - p.left + 'px', top:y - p.top + 'px', right:'auto', bottom:'auto', transform:'none'}); };
    h.addEventListener('pointerdown', v=>{ if(v.button) return; const r = e.getBoundingClientRect(); s = [v.clientX - r.left, v.clientY - r.top]; h.setPointerCapture(v.pointerId); e.classList.add('dragged'); v.preventDefault(); });
    h.addEventListener('pointermove', v=>{ if(s) put(v.clientX - s[0], v.clientY - s[1]); }); const up = ()=>{ s = null; }; h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up); h.addEventListener('dblclick', home);
  };
  const I = {map:'<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>', ctrl:'<path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/>', lsb:'<path d="M12 4 2.500 20h19L12 4z"/><path d="M12 10v4M12 17v.5"/>', sb:'<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>', ask:'<path d="M4 5h16v11H10l-5 4v-4H4z"/>',
    short:'<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3.500 2"/>', imp:'<path d="M4 20V9l5-4 5 4v11"/><path d="M14 20v-8h6v8M2.500 20h19"/><path d="M8 12h2M8 15.500h2"/>', ty:'<circle cx="12" cy="12" r="2.600"/><path d="M12 5.500a6.500 6.500 0 0 1 6.500 6.500c0 4-3 7-7.500 7.500M12 18.500A6.500 6.500 0 0 1 5.500 12c0-4 3-7 7.500-7.500"/>', haz:'<path d="M3 17c2 0 2-1.500 4.500-1.500S10 17 12 17s2-1.500 4.500-1.500S19 17 21 17M3 21c2 0 2-1.500 4.500-1.500S10 21 12 21s2-1.500 4.500-1.500S19 21 21 21"/><path d="m5 12 5-7 4 5 2-2 3 4"/>', fac:'<path d="M4 21V8l8-5 8 5v13M9 21v-6h6v6"/>', road:'<path d="M8 3 4 21M16 3l4 18M12 4v3M12 10.500v3M12 17v3"/>', base:'<path d="M4 6h16v12H4z"/><path d="m4 15 4-4 4 4 3-3 5 5"/>', drill:'<path d="M4 4h16v12H4zM12 16v4M8 20.500h8"/><path d="M7.500 8h4M7.500 12h6M15 7.500l1.300 1.400L18.500 6.500"/>'};
  const svg = k=>`<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;
  const dock = el('div'); dock.id = 'dock'; main.appendChild(dock);
  //  面板的寬度與下方時間列的高度，讓圖例、控制鈕與「縮放到這個範圍」都避開
  const bl = $('bl-legends');
  //  右側面板：螢幕寬就跟著寬一點（336～400 像素），字放大後表格才放得下
  const sbW = ()=>Math.round(Math.max(336, Math.min(400, innerWidth * .255)));
  function inset(){
    const s = document.body.style, c = document.body.classList; if(!phone){
      const off = c.contains('no-lsb'), h = bl.offsetHeight, w = h ? bl.offsetWidth : 0, r = $('u2-rail'), x = h && r && r.getBoundingClientRect().bottom > innerHeight - h - 18 ? 92 : 10; s.setProperty('--L', off ? '82px' : '340px'); s.setProperty('--SBW', sbW() + 'px'); s.setProperty('--R', c.contains('no-sb') ? '0px' : sbW() + 10 + 'px');
      s.setProperty('--LX', x + 'px'); s.setProperty('--LG', (h ? h + 10 : 0) + 'px'); s.setProperty('--DL', Math.max(off ? 92 : 350, w ? x + w + 10 : 0) + 'px');
    } s.setProperty('--D', dock.offsetHeight + (dock.offsetHeight ? 10 : 0) + 'px');
  }
  { const ro = new ResizeObserver(inset); ro.observe(dock); ro.observe(bl); addEventListener('resize', inset); }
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
  const bSrc = el('button', 'b', '資料來源'); bSrc.id = 'bSrc';                                    // 點了才載入 sources.js
  bSrc.onclick = ()=>{ hide($('u2ToolMenu')); const go = ()=>Sources.open().catch(e=>console.warn('資料來源清單讀不到：', e.message)); if(window.Sources) go(); else document.head.appendChild(Object.assign(document.createElement('script'), {src:'sources.js?v=20270102g', onload:go})); };
  const bPush = el('button', 'b', '推播預覽'); bPush.id = 'bPush'; bPush.onclick = ()=>{ hide($('u2ToolMenu')); _lib('push.js').then(()=>Push.open()).catch(e=>console.warn('推播預覽', e.message)); };
  const bTool = drop('u2ToolMenu', '工具', [$('bVerifyPage'), bPush, bSrc, btnBy('taiwan_blank_map'), btnBy('downloadRangeCsv')]);

  // ── 看什麼：指標（累積雨量、ETR2%…）與疊加的圖層 ──
  const grp = (t, ...K)=>{ const w = el('div', 'u2-wrap'); K.forEach(k=>$(k) && w.appendChild($(k))); return [el('div', 'dd-h', t), w]; };
  const wx = drop('u2WxMenu', '天氣系統', [...grp('颱風', 'bTyphoon', 'bMty'), ...grp('衛星雲圖', 'bHimawari', 'himaBand'), ...grp('風', 'bWindField')], false);
  const base = drop('u2BaseMenu', '底圖', ['bTerrain', 'bDarkSea', 'bTownName', 'bBlurRender'].map($));
  const A = el('div', 'u2-row u2-a'), modes = el('div', 'bg seg'), lay = el('div', 'bg');
  ['bRain', 'bEtr', 'bRisk', 'bWarn', 'bWind', 'bWave', 'bTemp'].forEach(k=>$(k) && modes.appendChild($(k)));
  const lsb = el('button', 'b on', '提醒'); lsb.id = 'u2-lsb'; lsb.onclick = ()=>{ lsb.classList.toggle('on', !document.body.classList.toggle('no-lsb')); inset(); };
  //  由大範圍到小範圍：天氣系統 → 災害 → 當地現況
  const LAY = [['天氣', [[wx, 'ty', '天氣系統'], [$('bShort'), 'short', '短時監測']]], ['災害', [[lsb, 'lsb', '提醒'], [$('bAr6'), 'haz', '災害潛勢'], [$('bImpact'), 'imp', '影響建物'], [$('bDrill'), 'drill', '兵推']]], ['現況', [[$('bFac'), 'fac', '公共設施'], [$('bTrans'), 'road', '交通'], [base, 'base', '底圖']]]];
  const seg3 = el('span', 'seg'); seg3.id = 'u2-v3'; seg3.setAttribute('role', 'group'); seg3.setAttribute('aria-label', '檢視方式'); ['b2d', 'b3d'].forEach(k=>seg3.appendChild($(k)));
  const mwrap = el('div', 'u2-modes'); mwrap.appendChild(modes);
  if(phone){ LAY.forEach(([t, L])=>{ lay.appendChild(el('span', 'u2-gt', t)); L.forEach(([b])=>b && b !== lsb && lay.appendChild(b)); }); A.append($('countyPick'), modes, el('span', 'u2-sep'), lay); main.appendChild(seg3); }
  else{
    const rail = el('nav', 'pn'); rail.id = 'u2-rail'; rail.setAttribute('aria-label', '圖層'); LAY.forEach(([g, L])=>{ const d = el('div', 'u2-g'); d.setAttribute('role', 'group'); d.setAttribute('aria-label', g); d.appendChild(el('i', '', g)); L.forEach(([b, k, t])=>{ if(!b) return; b.innerHTML = `${svg(k)}<span>${t}</span>`; b.title = ''; d.appendChild(b); }); rail.appendChild(d); }); main.appendChild(rail);
    hdr.classList.add('pn'); $('ask').classList.add('pn'); $('sb').classList.add('pn'); hdr.querySelector('h1').appendChild($('base-tag')); const ga = $('bAsk'); hdr.append($('countyPick'), mwrap, seg3, bLink, bTool, ga); seg3.style.marginLeft = 'auto'; ga.style.marginLeft = '0'; ga.textContent = 'FORMOSA 說';
    const t = $('sb-toggle'), f = $('sb-full'); main.append(f, t); t.onclick = ()=>{ if(_sbFull) toggleSidebarFull(); const c = document.body.classList.toggle('no-sb'); t.textContent = c ? '‹' : '×'; t.setAttribute('aria-label', c ? '打開右側面板' : '收起右側面板'); inset(); }; t.textContent = '×'; t.setAttribute('aria-label', '收起右側面板'); f.setAttribute('aria-label', '右側面板放到全螢幕');
  }

  // ── 看何時：逐時拉桿；觀測｜預測，由左到右就是時間先後 ──
  const T = el('div', 'u2-row u2-time'), sec = (cls, name, ...n)=>{ const s = el('section', cls); s.append(el('b', '', name), ...n); return s; };
  const roll = n=>{ const d = el('div', 'u2-scroll'); d.appendChild(n); return d; };
  const b6 = drop('u2SegMenu', '6 小時段', [$('future6h-btns')]);
  const cwBox = el('div', 'u2-wrap'), bCmp = el('button', 'b', '和氣象署對照'), bO = window.CwaWin ? drop('u2CwaMenu', '氣象署時段', [cwBox, bCmp], false) : null;      // 官方圖以 08–20、20–08 時發布，和整天（0–24 時）不同
  if(bO){ bCmp.id = 'bCwaCmp'; bCmp.style.marginTop = '10px'; bCmp.onclick = ()=>{ hide(bO._menu); CwaWin.open(); }; CwaWin.bind(cwBox); }
  const past = roll($('past-btns')), day = roll($('day-btns'));
  day.style.flex = '1 1 0'; day.style.minWidth = 0; past.style.minWidth = 0;
  [past, day].forEach(d=>d.addEventListener('wheel', e=>{ if(d.scrollWidth > d.clientWidth && !e.deltaX){ d.scrollLeft += e.deltaY; e.preventDefault(); } }, {passive:false}));      // 放不下時，滑鼠滾輪可以左右捲
  $('bCust').textContent = '範圍'; $('bCustomScale').textContent = '色階級距';                    // 這兩個常一起用，放在一起
  const hr = sec('u2-hr', '逐時', $('future1h-btns')), cus = sec('u2-cus', '自訂', $('bCust'), $('bCustomScale'));

  // ── 用哪個預報 ──
  const wrap = $('model-row-wrap'), row = $('model-row'), G = [['融合', []], ['傳統物理', []], ['AI 模式', []]];
  let gi = -1;
  [...row.children].forEach(n=>{ if(n.tagName === 'SPAN'){ gi++; n.remove(); } else if(G[gi]) G[gi][1].push(n); });
  const mdl = el('div', 'u2-mdl'), MB = G.map(([name, nodes], i)=>{ const b = drop('u2Mdl' + i, name, nodes); mdl.appendChild(b); return [name, nodes.filter(n=>n.classList.contains('model-btn')), b]; });
  MB.forEach(([, nodes, b])=>nodes.forEach(n=>n.addEventListener('click', ()=>hide(b._menu))));
  row.replaceChildren(mdl);
  row.append(el('span', 'u2-only', '看觀測時不分模式'));
  if($('bNowcast')) mdl.appendChild($('bNowcast'));
  wrap.classList.add('u2-row');
  //  官方資料狀態、自訂倍率、情境：平常收起來，用到才打開；有套用時按鈕會亮
  const bNote = phone ? null : drop('u2NoteMenu', '倍率與情境', [$('sys-note'), $('model-src-note')], false); if(bNote) mdl.appendChild(bNote);

  // ── 換上新的排列 ──
  if(phone){ T.append(sec('u2-obs', '觀測', past), hr, sec('u2-fc', '預測', b6, ...(bO ? [bO] : []), day), cus); ctrl.prepend(A, T, wrap); lay.append(bLink, bTool); }
  else{
    const top = el('div', 'u2-row u2-top'), pl = el('button', '', '▶'), val = el('button'), fold = el('button', '', '▾'); pl.id = 'u2-play'; pl.setAttribute('aria-label', '播放'); val.id = 'u2-val'; val.title = '點選時段'; fold.id = 'u2-fold'; fold.setAttribute('aria-label', '收合時間列');
    top.append(pl, hr, val, fold); T.append(sec('u2-obs', '觀測', past), sec('u2-fc', '預測', b6, ...(bO ? [bO] : []), day)); const last = el('div', 'u2-row'); cus.style.marginLeft = 'auto'; last.append(wrap, cus); wrap.style.minWidth = 0; ctrl.classList.add('pn'); ctrl.prepend(top, T, last); dock.appendChild(ctrl);
    //  ▶ 沿著目前的尺度（逐時、6 小時段、逐日）一格一格往後播
    let tm = 0; const stop = ()=>{ clearInterval(tm); tm = 0; pl.textContent = '▶'; pl.setAttribute('aria-label', '播放'); }; pl.onclick = ()=>{ if(tm) return stop(); pl.textContent = '❚❚'; pl.setAttribute('aria-label', '暫停'); tm = setInterval(()=>{ const a = $('time-nav-label').textContent; stepWin(1); setTimeout(()=>{ if($('time-nav-label').textContent === a) stop(); }, 60); }, 850); };
    val.onclick = e=>openTimePicker(e); const MN = {rain:'累積雨量', etr:'ETR2%', risk:'風險指標', warn:'警特報', wind:'風力預測', wave:'浪高', temp:'氣溫'};
    const show = ()=>{ const s = $('nav-model'), o = s && s.selectedOptions && s.selectedOptions[0], seen = wrap.style.display === 'none'; val.innerHTML = `${$('time-nav-label').textContent.replace(/\s+/g, ' ')}<small>${MN[$('nav-layer').value] || ''}${typeof MODE_SOURCE !== 'undefined' && MODE_SOURCE[$('nav-layer').value] ? `　${MODE_SOURCE[$('nav-layer').value]}` : seen ? '　觀測' : o ? `　${o.textContent}` : ''}</small>`; }; new MutationObserver(show).observe($('time-nav'), {childList:true, characterData:true, subtree:true, attributes:true}); new MutationObserver(show).observe(wrap, {attributes:true, attributeFilter:['style']}); ['nav-model', 'nav-layer'].forEach(k=>$(k).addEventListener('change', show)); document.addEventListener('click', ()=>setTimeout(show, 80)); show();
    fold.onclick = ()=>{ const c = document.body.classList.toggle('u2-fold'); fold.textContent = c ? '▴' : '▾'; fold.setAttribute('aria-label', c ? '展開時間列' : '收合時間列'); };
    let auto = false; new MutationObserver(()=>{ const i = document.body.classList.contains('imp-on'); if(i !== auto){ auto = i; if(document.body.classList.contains('u2-fold') !== i) fold.click(); } }).observe(document.body, {attributes:true, attributeFilter:['class']});      // 看影響建物時，時間列收成一列
  }
  if(!phone) lsb.onclick();                      // 提醒面板先收著，地圖留大一點；要看時按左側「提醒」
  _ddSelect($('countyPick')); _ddSelect($('sbCountyPick'));
  old.forEach(r=>{ if(r !== wrap && r.id !== 'cust-ctrl' && r.id !== 'custom-scale-editor') r.style.display = 'none'; });
  inset();
  //  縮放到縣市、路段時避開面板；固定尺寸的動畫（animate:false）不受影響
  if(!phone){ const fit = map.fitBounds; map.fitBounds = function(b, o){ o = o || {}; if(o.animate === false || o.paddingTopLeft) return fit.call(map, b, o); const s = getComputedStyle(document.body), v = k=>parseFloat(s.getPropertyValue(k)) || 0, p = (o.padding || [10, 10])[0]; return fit.call(map, b, {...o, padding:null, paddingTopLeft:[v('--L') + p, 64 + p], paddingBottomRight:[v('--R') + p, v('--D') + p]}); }; }

  // ── 目前的選擇要看得到：收進選單的項目，把選到的名稱寫在按鈕上 ──
  function sync(){
    MB.forEach(([name, nodes, b])=>{ const on = nodes.find(n=>n.classList.contains('on')); b.innerHTML = `${name}${on ? `　<b>${on.textContent.trim()}</b>` : ''} ▾`; b.classList.toggle('on', !!on); });
    const s = [...$('future6h-btns').children].find(n=>n.classList.contains('on'));
    b6.innerHTML = `6 小時段${s ? `　<b>${s.title || s.textContent}</b>` : ''} ▾`; b6.classList.toggle('on', !!s);
    if(bO){ const c = CwaWin.cur(); bO.innerHTML = `氣象署時段${c != null ? `　<b>${CwaWin.name(c)}</b>` : ''} ▾`; bO.classList.toggle('on', c != null); }
    wx.classList.toggle('on', ['bTyphoon', 'bMty', 'bHimawari'].some(k=>$(k) && $(k).classList.contains('on')));
    wrap.classList.toggle('u2-off', wrap.style.display === 'none'); if(bNote) bNote.classList.toggle('on', !!bNote._menu.querySelector('.b.on'));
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
  [wx].forEach(b=>mo.observe(b._menu, {subtree:true, attributes:true, attributeFilter:['class']}));
  mo.observe(wrap, {attributes:true, attributeFilter:['style']}); if(bNote) mo.observe($('sys-note'), {childList:true, subtree:true, attributes:true, attributeFilter:['class']});
  later();

  // ── 手機：地圖占滿，其他內容從下方五個鍵打開 ──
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
  [['map', '地圖'], ['ctrl', '圖層與時間'], ['lsb', '提醒'], ['sb', '鄉鎮'], ['ask', 'FORMOSA 說']].forEach(([k, t])=>{ const b = el('button', '', `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>${t}`); b.dataset.k = k; b.onclick = ()=>open(k); nav.appendChild(b); });
  window._u2sheet = k=>{ if(!document.body.classList.contains('u2s-' + k)) open(k); };      // FORMOSA 說要打開某個面板時用
  document.body.appendChild(nav);
  new MutationObserver(mark).observe($('ask'), {attributes:true, attributeFilter:['class']});
  mark();
  //  選了日期、時段或主題就收起面板，直接看地圖；疊加圖層可以連續勾，不收
  ctrl.addEventListener('click', e=>{ if(phone && e.target.closest('#past-btns .b,#day-btns .b') || phone && modes.contains(e.target) && e.target.tagName === 'BUTTON') open('map'); });
  document.addEventListener('click', e=>{ if(phone && e.target.closest('#future6h-btns .b,.model-btn')) open('map'); });
  //  點了鄉鎮：地圖下方出現地名，點它看詳情（電腦版右側面板的內容）
  const pick = el('button'); pick.id = 'u2-pick'; pick.onclick = ()=>open('sb'); document.body.appendChild(pick);
  new MutationObserver(()=>{ const t = $('iTitle').textContent.trim(), on = typeof selected !== 'undefined' && !!selected; pick.classList.toggle('on', on); document.body.classList.toggle('u2-picked', on); pick.textContent = `${t}　看詳情 ›`; }).observe($('iTitle'), {childList:true, characterData:true, subtree:true});

  //  開場與「回到臺灣本島」：本島剛好填滿面板之間的空間。手機上方有時間列，不避開的話整個北部都被蓋住
  window._fitHome = anim=>{ const s = map.options.zoomSnap, B = [[21.85, 119.95], [25.35, 122.05]]; map.options.zoomSnap = .1;
    if(phone){ const m = map.getContainer().getBoundingClientRect(), n = $('time-nav').getBoundingClientRect(), t = n.height ? Math.max(0, n.bottom - m.top) : 0; map.fitBounds(B, {animate:!!anim, paddingTopLeft:[6, t + (innerHeight > innerWidth ? 46 : 8)], paddingBottomRight:[6, (innerHeight > innerWidth ? 54 : 26) + (parseFloat(getComputedStyle(document.body).getPropertyValue('--D')) || 0)]}); }
    else map.fitBounds([[21.6, 119.95], B[1]], {padding:[6, 6]}); map.options.zoomSnap = s; };      // 電腦版南端多留一點給風級圖例
  const first = ()=>{ try{ _afterMapResize(); _fitHome(false); }catch(e){} }; setTimeout(first, 350);
  if(phone) matchMedia('(orientation:portrait)').addEventListener('change', ()=>setTimeout(first, 400));      // 轉向之後重新對好
})();
