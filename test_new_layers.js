// 2026-11-08 新增圖層守門：AR6 危害度、村里界、交通下拉、重要公共設施、各國颱風路徑。
//   ‧ 未開啟前不下載（首頁不被拖慢）
//   ‧ 開得起來、畫得出東西、tooltip 有內容、關得乾淨
//   ‧ 線／面 pane 一律不攔截指標事件（否則鄉鎮點不到）
//   ‧ 不拖慢鄉鎮著色
const puppeteer=require('puppeteer');
(async()=>{
 const b=await puppeteer.launch({executablePath:process.env.PUPPETEER_EXECUTABLE_PATH||'/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
   args:['--no-sandbox','--disable-dev-shm-usage'],defaultViewport:{width:1400,height:900}});
 const pg=await b.newPage(); const errs=[], req=[];
 pg.on('pageerror',e=>errs.push(String(e).slice(0,200)));
 pg.on('request',r=>req.push(r.url()));
 await pg.goto('http://127.0.0.1:8899/_local.html',{waitUntil:'networkidle2',timeout:120000});
 await new Promise(r=>setTimeout(r,6000));
 const early=req.filter(u=>!/^data:/.test(u)&&/ar6\/|villages\/|transport\.json|schools\.json|multity\.json/.test(u));
 const R=await pg.evaluate(async(early)=>{
  const fails=[], log=[];
  const ok=(c,m)=>{ if(!c) fails.push(m); log.push((c?'OK  ':'!!  ')+m); };
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  //  2026-12-30 點位改由 places.js 統一畫（同一地點合成一個、擠在一起的標數量）：PTS＝目前畫面上代表的據點，TIPS＝各據點卡片內容
  const PTS=async()=>{ await Places.load(); Places.render(); return [...Places._M.values()].flatMap(m=>m.s); };
  const TIPS=(S,ks)=>S.flatMap(s=>s.r.filter(q=>ks.includes(q.k)).map(q=>_trPointTip(q.k,_tr.data[q.k][q.i],_tr.data.line_color||{})));
  ok(early.length===0, `①未開啟前不下載新圖資（實得 ${early.length} 筆${early.length ? '：' + early : ''}）`);
  ['bAr6','bTrans','bFac','bMty'].forEach(id=>ok(!!document.getElementById(id), `①按鈕 ${id} 存在`));
  ok(!document.querySelector('#layer-row2 button#bRoads'), '①原「道路」按鈕已併入「交通」下拉');
  const bench=()=>{ const t=performance.now(); try{ renderLayer(); }catch(e){} return performance.now()-t; };
  bench(); const base=Math.min(bench(),bench(),bench());

  // ── AR6 ──
  ok(AR6_SC.length===4, '②AR6：四種情境（選單已併入「災害潛勢」）');
  await _ar6Set('flood', true); await wait(1500);
  ok(_ar6.layers.length>=1, `②淹水危害度疊圖 ${_ar6.layers.length} 張`);
  ok(map.getPane('ar6Pane').style.pointerEvents==='none', '②ar6Pane 不攔截點擊');
  // 宜蘭五結（淹水高潛勢）取得等級
  const lv=_ar6LevelAt('flood', L.latLng(24.69, 121.79));
  ok(lv>=3, `②宜蘭五結淹水危害度可讀出（第 ${lv} 級）`);
  const lvMt=_ar6LevelAt('flood', L.latLng(24.45, 121.35));
  ok(lvMt===0, `②中央山脈無淹水危害（實得 ${lvMt}）`);
  for(const [k] of AR6_SC){ await _ar6Scen(k); ok(_ar6.layers.length>=1, `②情境 ${k} 有疊圖`); }
  await _ar6Set('slope', true); await wait(800);
  ok(/坡地危害度/.test(document.getElementById('overlay-legend').innerHTML), '②圖例列出坡地危害度');
  await _ar6Set('flood', false); await _ar6Set('slope', false);
  ok(_ar6.layers.length===0, '②關閉後疊圖移除');

  // ── 交通 ──
  await _trSet('rail', true); await _trSet('hsr', true); await _trSet('st_hsr', true);
  await _trSet('airport', true); await wait(500);
  ok(_tr.data && _tr.data.rail.length>10, `③交通圖資載入（臺鐵 ${_tr.data && _tr.data.rail.length} 條）`);
  ok(map.getPane('railPane').style.pointerEvents==='none', '③railPane 不攔截點擊');
  { const n=(await PTS()).length; ok(n>0, `③車站／機場點 ${n} 個`); }
  ok(/交通/.test(document.getElementById('overlay-legend').innerHTML), '③圖例列出交通');
  const withL=Math.min(bench(),bench(),bench());
  ok(withL < base*2+25, `③不拖慢鄉鎮著色（${base.toFixed(0)}→${withL.toFixed(0)}ms）`);
  await _trSet('road', true); await wait(2000);
  ok(_roadOn, '③下拉「道路」開啟既有道路圖層');
  await _trSet('road', false);
  // ── 2026-11-08 官方路線色／點位統一顯示／實心圖示／不出現縮放級數 ──
  const OFF={'淡水信義線':'#E3002C','板南線':'#0070BD','文湖線':'#C48C31','環狀線':'#FFDB00',
    '桃園機場捷運':'#8246AF','紅線':'#E20B65','橘線':'#FAA73F','烏日文心北屯線（綠線）':'#8EC31C','安坑輕軌':'#C3B091'};
  const allLines=[..._tr.data.mrt,..._tr.data.lrt];
  const badC=Object.entries(OFF).filter(([n,c])=>!allLines.some(f=>f.n===n&&f.c===c));
  ok(!badC.length, `③各線為官方路線色（不符：${badC.map(x=>x[0]).join('、')||'無'}）`);
  ok(_tr.data.rail.filter(f=>/^臺鐵/.test(f.n)).every(f=>f.c==='#090980')
     && _tr.data.hsr.every(f=>f.c==='#C35617'), '③臺鐵／高鐵為官方識別色');
  ok(allLines.filter(f=>!f.depot).every(f=>/^#[0-9A-F]{6}$/i.test(f.c)&&f.c!==TR_NO_OFFICIAL&&f.term),
     '③捷運／輕軌路線全部有官方色與起訖（灰色只用於機廠軌道）');
  ok(allLines.every(f=>f.n), '③沒有未標名稱的捷運／輕軌段（圖資未標名者已依位置標為機廠軌道）');
  ok(allLines.filter(f=>f.depot).every(f=>/機廠（機廠軌道）$/.test(f.n)&&f.c===TR_NO_OFFICIAL), '③機廠軌道以機廠名稱標示、中性灰');
  ok(_tr.data.rail.every(f=>f.n), '③沒有未判定經營者的鐵路段');
  ok(allLines.some(f=>f.n==='紅線'&&f.term==='小港－岡山車站') && allLines.some(f=>f.n==='新北投支線'),
     '③正式名稱與起訖（高雄紅線小港－岡山車站、新北投支線）');
  const stn=_tr.data.st_mrt;
  ok(!stn.some(s=>/出入口|興建中|_[A-Z]{1,2}\d/.test(s.n)), `③捷運站名不含出入口／站碼／興建中（${stn.length} 站）`);
  ok(stn.every(s=>s.ln&&s.ln.length), '③每個捷運站都有所屬路線');
  const gt=stn.find(s=>s.n==='古亭站');
  ok(gt&&gt.ln.length===2&&stn.filter(s=>s.n==='古亭站').length===1, '③轉乘站（古亭）只一站、兩條路線');
  const ja=stn.find(s=>s.n==='景安站');
  ok(ja&&ja.sys.length===2&&ja.ln.includes('環狀線')&&ja.ln.includes('中和新蘆線'), '③跨系統同站（景安）合併');
  map.setView(TW_HOME.center, TW_HOME.zoom, {animate:false}); await wait(300);
  ['st_tra','st_mrt','port','mrt'].forEach(k=>_tr.on[k]=true); renderTransLayer(); await wait(300);
  const all0=await PTS(), nAll=all0.length;
  ok(nAll >= 640, `③全臺視野（預設縮放）勾選即顯示所有點位（${nAll} 個）`);
  const leg=document.getElementById('overlay-legend').innerHTML;
  ok(!/放大到|級顯示/.test(leg), '③圖例不出現「放大到 N 級顯示」');
  ok(/#E3002C|rgb\(227, 0, 44\)/i.test(leg) && /#8246AF|rgb\(130, 70, 175\)/i.test(leg), '③圖例列出各線官方色');
  const ptTip=TIPS(all0,['port']).find(t=>/漁港/.test(t))||'';
  ok(/類別<\/span><span class="vl">漁港/.test(ptTip), '③碼頭 tooltip 列出類別');
  ok(/圖資日期<\/span><span class="vl">\d{4}\/\d{2}/.test(ptTip), '③點位 tooltip 列出圖資日期');
  const ap=_tr.data.airport.find(f=>f.n2==='恆春航空站');
  ok(ap && /^<div[^>]*>恆春航空站<\/div>/.test(_trPointTip('airport',ap,{})) && /全名/.test(_trPointTip('airport',ap,{})), '③機場標題用通稱、全名另列');
  ok(['mCwa','mCwaf'].every(id=>!document.getElementById(id).title), '③CWA／CWA+F 按鈕不加 tooltip');
  ok(document.querySelectorAll('.pl .pl-g').length>20 && !document.querySelector('.tr-badge'), '③車站、機場、碼頭都是有圖案的圖示，不是色點');
  map.setView([25.05, 121.52], 13, {animate:false}); await wait(400); renderTransLayer();
  const tipTxt=TIPS(await PTS(),['st_mrt','st_tra','st_hsr']).join('|');
  ok(/板南線/.test(tipTxt)&&/淡水信義線/.test(tipTxt), '③車站 tooltip 列出所屬路線');
  ok(/出入口<small>\d+ 處(，\d+ 處無障礙)?</.test(tipTxt) && (tipTxt.match(/<div class="xl"><b>\w+<\/b><span>[^<]*[路街口站]/g) || []).length > 3, '③捷運站 tooltip 列出各出入口位置');
  // ── 臺北捷運官方出入口（2026-11-09 併入：資料服務／出入口座標／無障礙電梯坡道／電梯位置）──
  const LC0=_tr.data.line_color||{};
  const S=n=>stn.find(s=>s.n===n);
  const dp=S('頂埔站'), tdp=_trPointTip('st_mrt',dp,LC0);
  ok(dp.exo && dp.exo.length===4 && /<b>1<\/b><span>中央路4段約100號旁/.test(tdp),
     '③頂埔站：官方出口名稱＋位置說明');
  ok(/出入口<small>4 處，3 處無障礙</.test(tdp) && /<em class="ok">無障礙/.test(tdp) && /<em>電梯/.test(tdp) && /<em>電扶梯/.test(tdp),
     '③頂埔站：無障礙／電梯／電扶梯標示');
  ok(/資料：臺北捷運公司、交通部 TDX 2026\/09\/02/.test(tdp), '③出入口資料註明來源與日期');
  const tm=_trPointTip('st_mrt',S('臺北車站'),LC0);
  ok(/<b>M1<\/b>/.test(tm) && /<b>M8<\/b>/.test(tm) && /無障礙電梯</.test(tm) && /1號電梯/.test(tm), '③臺北車站 M1～M8 與無障礙電梯位置');
  const md=_trPointTip('st_mrt',S('明德站'),LC0);
  ok(/<b>出<\/b><span>明德路95號/.test(md) && /圖資沒有寫位置/.test(md) && /<em>坡道/.test(md),
     '③明德站：資料服務單一出口與座標資料 1～3 號出口並列，不互相推論');
  ok(/新北市中和區中山路二段/.test(_trPointTip('st_mrt',S('中和站'),LC0).replace(/<[^>]+>/g,'')) || /中山路二段/.test(_trPointTip('st_mrt',S('中和站'),LC0)),
     '③環狀線（無資料服務）沿用國土測繪出口位置，並補無障礙註記');
  const ks=stn.find(s=>(s.sys||[]).includes('高雄捷運') && s.ex && s.ex.length);
  ok(ks && !ks.exo && /出入口<small>\d+ 處</.test(_trPointTip('st_mrt',ks,LC0)), `③非臺北捷運站維持原出口呈現（${ks&&ks.n}）`);
  ok(stn.filter(s=>(s.sys||[]).some(x=>/臺北捷運|新北捷運/.test(x)) && !/貓空纜車/.test(s.n) && !(s.ln||[]).every(l=>/輕軌|三鶯線/.test(l))).every(s=>s.exo && s.exo.length),
     '③臺北／新北捷運各站（纜車、輕軌、三鶯線除外）都有官方出口資料');
  const fake=Object.assign({},dp,{exo:[{i:'1',l:'<img src=x onerror=alert(1)>'}]});
  ok(!/<img/.test(_trPointTip('st_mrt',fake,LC0)), '③出口文字經過跳脫（不注入 HTML）');
  ok(/站碼/.test(tipTxt) && /站址/.test(tipTxt), '③捷運站 tooltip 列出站碼、站址');
  ok(/路線<\/span><span class="vl">縱貫線/.test(tipTxt) && /電話/.test(tipTxt), '③臺鐵站 tooltip 列出路線與電話');
  ['rail','hsr','st_hsr','airport','st_tra','st_mrt','port','mrt'].forEach(k=>_tr.on[k]=false); renderTransLayer();
  await wait(200); ok(Places._M.size===0, '③交通關閉後清空');

  // ── 學校 ──
  map.setView([25.03, 121.52], 14, {animate:false}); await wait(400);
  await _facSet('school', true); await wait(600);
  { const n=(await PTS()).length; ok(n>5, `④學校點（臺北市中心 ${n} 處）`); }
  ok(!!_fac.poly, '④放大 14 級顯示校地範圍');
  map.setView(TW_HOME.center, TW_HOME.zoom, {animate:false}); await wait(500); renderFacLayer();
  const sAll=await PTS(); ok(sAll.length>3000, `④全臺視野勾選即顯示學校（${sAll.length} 所）`);
  ok(!/放大到|級顯示/.test(document.getElementById('overlay-legend').innerHTML), '④圖例不出現縮放級數');
  const s0=sAll[0].r.find(q=>q.k==='school'), stip=_facTip('school',_fac.school.feats[s0.i]);
  ok(/學制/.test(stip) && /校地面積/.test(stip), '④學校 tooltip 列出學制與校地面積');
  ok(/位置<\/span><span class="vl">\S+[縣市]\S+[鄉鎮市區]/.test(stip) && /圖資日期<\/span><span class="vl">\d{4}\/\d{2}/.test(stip), '④學校 tooltip 列出所在鄉鎮與圖資日期');
  ok((_fac.school.feats||_fac.school).every(f=>f.tw && f.k && f.d), '④每所學校都有鄉鎮、學制、圖資日期（schools.json 為新版）');
  const multi=(_fac.school.feats||_fac.school).find(f=>f.np>1);
  ok(multi && multi.tot>=multi.ha, '④同校多筆範圍有筆數與合計面積');
  ok(_fac.school.feats.every(f=>!/[校學部院]\d+$/.test(f.n)), '④校名不帶圖資流水號');
  const sch=(_fac.school.feats||_fac.school);
  const rost=sch.filter(f=>f.code&&f.a&&f.pub);
  ok(rost.length>3500, `④學校併入教育部名錄（${rost.length} 所有公私立、地址）`);
  const jg=sch.find(f=>f.n==='臺北市立建國高級中學');
  ok(jg && /臺北市/.test(jg.a) && /^<div[^>]*>市立建國中學<\/div>/.test(_facTip('school',jg)) && /全銜/.test(_facTip('school',jg)), '④學校 tooltip 標題用名錄校名、另列全銜與地址');
  await _facSet('school', false);
  // ── 2026-11-09 災害應變中心、消防單位、露營場 ──
  map.setView(TW_HOME.center, TW_HOME.zoom, {animate:false}); await wait(400);
  for(const k of ['eoc','fire','camp']) await _facSet(k, true);
  ok(_fac.data && _fac.data.eoc.length>=22 && _fac.data.fire.length>700 && _fac.data.camp.length>1500,
     `④設施筆數：應變中心 ${_fac.data.eoc.length}、消防 ${_fac.data.fire.length}、露營場 ${_fac.data.camp.length}`);
  { const q=(await PTS()).flatMap(s=>s.r).filter(x=>['eoc','fire','camp'].includes(x.k)).length; ok(q >= _fac.data.eoc.length+_fac.data.fire.length+_fac.data.camp.length-25, `④全臺視野勾選即全部顯示（${q}）`); }
  const leg2=document.getElementById('overlay-legend').innerHTML;
  ok(/災害應變中心/.test(leg2)&&/消防單位/.test(leg2)&&/露營場/.test(leg2), '④圖例列出三類');
  const camp=_fac.data.camp.find(f=>!f.legal&&f.vio);
  ok(camp && /違反相關法規/.test(_facTip('camp',camp)) && /原住民族地區/.test(_facTip('camp',camp)), '④露營場 tooltip 列出法規與原民區');
  const allIn=_fac.data.fire.every(f=>f.c[0]>118&&f.c[0]<122.5&&f.c[1]>21.5&&f.c[1]<26.5&&f.tw);
  ok(allIn, '④消防單位座標皆經縣市核對（無 0 座標）');
  for(const k of ['eoc','fire','camp']) await _facSet(k, false);
  await wait(200); ok(Places._M.size===0, '④全部關閉後清空');

  // ── 2026-11-09（二）雨量測站、避難收容所併入重要公共設施；地下水／地層下陷監測 ──
  ok(!document.querySelector('button#bStnLayer') && !document.querySelector('button#bShelter'),
     '④雨量測站、避難收容所不再另開按鈕');
  openFacMenu(document.getElementById('bFac')); await wait(800);
  const mh=document.getElementById('ddFac').innerHTML;
  ok(/雨量測站/.test(mh) && /避難收容所/.test(mh) && /地下水觀測井/.test(mh) && /深層水準樁/.test(mh),
     '④選單列出雨量測站、避難收容所與水利署監測點');
  ok(['police','hosp','siren'].every(k=>_facHas(k) === !!(_fac.data[k]&&_fac.data[k].length)),
     '④沒有資料的類別（警察、醫院、海嘯警報臺）不出現空選項');
  _ddToggle('ddFac', document.getElementById('bFac'));
  await _facSet('shelter', true); await wait(1500);
  const shS=await PTS(); ok(_shelterOn && shS.length>5000, `④從選單開啟避難收容所（${shS.length} 處）`);
  ok(document.getElementById('bFac').classList.contains('on'), '④開啟收容所時「重要公共設施」按鈕亮起');
  Places.open(shS[0]); await wait(2500); const shTips=document.querySelector('.pc').innerText; Places.close();
  ok(/可收容/.test(shTips) && !/管理人/.test(shTips) && _shelterData && !_shelterData.features.some(f=>'mgr' in f.properties || 'tel' in f.properties),
     '④收容所不含管理人姓名、電話（圖資與 tooltip 都沒有）');
  await _facSet('shelter', false);
  await wait(200); ok(!_shelterOn && Places._M.size===0, '④從選單關閉避難收容所');
  await _facSet('rainstn', true); await wait(300);
  ok(_stnLayerOn, '④從選單開啟雨量測站'); await _facSet('rainstn', false);
  ok(!_stnLayerOn && !document.getElementById('bFac').classList.contains('on'), '④全部關閉後按鈕熄滅');
  for(const k of ['gw','lsw','lsst','bm']) await _facSet(k, true);
  ok(_fac.data.gw.length>900 && _fac.data.lsw.length>50 && _fac.data.bm.length===9,
     `④水利署監測點：觀測井 ${_fac.data.gw.length}、下陷監測井 ${_fac.data.lsw.length}、監測站 ${_fac.data.lsst.length}、水準樁 ${_fac.data.bm.length}`);
  const km=_fac.data.gw.filter(f=>/^金門縣/.test(f.tw)), ph=_fac.data.gw.filter(f=>/^澎湖縣/.test(f.tw));
  ok(km.length>=8 && km.every(f=>f.c[0]<118.6) && ph.length>=5 && ph.every(f=>f.c[0]>119.3&&f.c[0]<119.8),
     `④離島分帶正確：金門 ${km.length} 口在東經 118 度、澎湖 ${ph.length} 口在 119.5 度`);
  const g0=_fac.data.gw.find(f=>f.dep);
  ok(/井深<\/span><span class="vl">[\d.]+ 公尺/.test(_facTip('gw',g0)) && /經濟部水利署/.test(_facTip('gw',g0)), '④觀測井 tooltip 列出井深與資料來源');
  for(const k of ['gw','lsw','lsst','bm']) await _facSet(k, false);
  map.setView([25.03, 121.52], 14, {animate:false}); await wait(400);

  // ── 村里界（跟行政區名綁定）──
  if(!showTownName) toggleTownNameLayer();
  await wait(2500);
  ok(!!_vill.layer, '⑤行政區名開啟且放大 ≥12 → 村里界');
  ok(_vill.lbl && _vill.lbl.getLayers().length>5, `⑤村里名稱 ${_vill.lbl && _vill.lbl.getLayers().length} 個`);
  ok(map.getPane('villPane').style.pointerEvents==='none', '⑤villPane 不攔截點擊');
  map.setZoom(10, {animate:false}); await wait(800);
  ok(!_vill.layer, '⑤縮小到 12 級以下不畫村里');
  toggleTownNameLayer(); await wait(300);

  // ── 衛星雲圖：氣象廳時間清單取不到時不得無限重抓（11/9 查出每秒數百次請求）──
  {
    const _f=window.fetch, _tg=toggleHimawari; let nList=0, nToggle=0;
    window.fetch=(u,...a)=>{ if(/targetTimes_fd\.json/.test(String(u))){ nList++; return Promise.reject(new TypeError('blocked')); } return _f(u,...a); };
    toggleHimawari=function(){ nToggle++; return _tg.apply(this,arguments); };
    try{
      if(_himaOn) _tg();
      _himaTimes=null; _himaTimesTriedAt=-Infinity;
      toggleHimawari(); await wait(2500);
      ok(_himaOn && nList===1 && nToggle===1,
         `⑦氣象廳清單取不到：只試 1 次、不重建圖層（清單請求 ${nList} 次、重建 ${nToggle} 次）`);
      ok(!!_himaLayer && /\/\d{14}\/fd\//.test(_himaLayer._url), '⑦取不到清單時仍以推算時刻顯示雲圖');
      _tg();
    } finally { window.fetch=_f; toggleHimawari=_tg; }
  }

  // ── 各國颱風路徑 ──
  await _mtyLoad();
  if(!_mtyGroups().size){ log.push('略過 ⑥目前沒有颱風，各國路徑沒有東西可畫'); return {fails, log}; }
  ok(_mtyGroups().size>=2, `⑥各國路徑分組 ${_mtyGroups().size} 組`);
  if(!showTyphoon) toggleTyphoonLayer(); await wait(500);
  ok(_mty.layer && _mty.layer.getLayers().length>0, '⑥颱風圖層開啟時畫出各國路徑');
  const k0=[..._mtyGroups().keys()][0];
  const n0=_mty.layer.getLayers().length;
  _mtySet(k0, false); await wait(300);
  ok(_mty.layer.getLayers().length < n0, `⑥取消勾選「${k0}」後該組不畫（${n0}→${_mty.layer.getLayers().length}）`);
  ok(JSON.parse(localStorage.getItem(MTY_LS)||'[]').indexOf(k0)<0, '⑥勾選記住（localStorage）');
  _mtyAll(true); toggleTyphoonLayer(); await wait(200);
  ok(!_mty.layer, '⑥颱風圖層關閉時各國路徑一起移除');
  return {fails, log};
 }, early);
 console.log(R.log.join('\n'));
 if(errs.length) console.log('\n*** pageerror ***\n'+errs.join('\n'));
 console.log(`\n${R.fails.length?'FAIL '+R.fails.length:'ALL PASS'} / ${R.log.length} 項`);
 await b.close();
 process.exit(R.fails.length||errs.length?1:0);
})();
