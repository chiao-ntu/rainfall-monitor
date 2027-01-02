/* FORMOSA 說：自己有哪些功能、怎麼看、直接打開
   每一項：k 代號、n 名稱、re 會怎麼問、t 說明（能看到什麼、怎麼看）、go 打開、fig 附的圖（figs.js 的種類）、url 另開的頁面
   match(問題, 有沒有地名) → {…} 或 null：問「怎麼看、在哪、是什麼、打開」才當成在問功能；「蘇澳淹水」這種是在問資料，不攔 */
(function(){
'use strict';
const $ = i=>document.getElementById(i), on = (i, v = true)=>{ const b = $(i); if(b && b.classList.contains('on') !== v) b.click(); }, sec = k=>()=>{ document.body.classList.contains('no-sb') && $('sb-toggle') && $('sb-toggle').click(); if(innerWidth <= 1000 && window._u2sheet) _u2sheet('sb'); if(!secOpen[k]) toggleSec(k); const e = $('arrow-' + k) || $('body-' + k); setTimeout(()=>e && e.scrollIntoView({block:'start', behavior:'smooth'}), 60); }, menu = i=>()=>{ const b = $(i); if(b) setTimeout(()=>b.click(), 30); }, flood = async m=>{ await Rain.mode(m); };
const town = f=>()=>{ if(!selected){ const t = [...TOWNSHIPS].sort((a, b)=>(b.etr2_pct || 0) - (a.etr2_pct || 0))[0]; if(t) focusTownship(t.county, t.township); } f(); };      // 要先有鄉鎮市區才看得到的圖：沒選時先帶到目前 ETR2% 最高的地方
const F = [
  ['rain', '累積雨量圖', /累積雨量圖?|雨量圖|降雨預報圖|qpf/, '各鄉鎮市區的雨量，過去看觀測、未來看預報。下面的時間列可以選逐時、6 小時、逐日，按 ▶ 會一格一格播放。未來 48 小時用中央氣象署的預報，之後是各國模式的融合。', ()=>on('bRain'), ['terr']],
  ['etr', 'ETR2% 圖', /etr2?%?(圖|是什麼|怎麼看)?|有效累積雨量/, 'ETR2% 是有效累積雨量占農村水保署土石流警戒值的比例，100% 就是到警戒值。我用它提醒哪裡的坡地要多留意，警戒由農村水保署發布。', ()=>on('bEtr'), ['etr']],
  ['margin', '警戒餘裕', /警戒餘裕|餘裕|還差多少雨/, '離農村水保署的警戒值還差多少雨量，往前看 12 小時、往後看 36 小時。線愈靠近上面的 0，表示剩下的空間愈少。', town(sec('margin')), ['margin', 'etr']],
  ['hyeto', '雨量組體圖', /組體圖|逐時雨量圖?|雨量組體/, '一根柱子是一小時的雨，線是 ETR2%。看得出雨集中在哪幾個小時、ETR2% 什麼時候最高。', town(sec('hyeto2')), ['hyeto', 'daily']],
  ['daily', '逐日雨量', /逐日雨量圖?|每天的雨量圖/, '未來兩週每天的雨量與 ETR2%。前面幾天比較可靠，愈後面看趨勢就好。', town(sec('daily')), ['daily']],
  ['ctown', '縣市內各鄉鎮比較', /各鄉鎮(比較|排行|排名)|鄉鎮排行/, '同一個縣市裡，哪個鄉鎮市區雨最多、哪個離警戒值最近。左邊細條是地形分類。', town(sec('countytowns')), ['county', 'countyMargin']],
  ['elev', '雨量與地形', /(雨量|降雨).{0,3}(地形|海拔)|地形雨(量)?圖?|海拔與雨量/, '把測站高度和雨量放在一起看，知道雨集中在山區還是平地。', town(sec('elevrain')), ['elev', 'terr']],
  ['rank', '測站雨量排行', /測站(雨量)?排(行|名)|雨量排(行|名)/, '哪一個測站雨下最多。', sec('rank'), ['top']],
  ['short', '短時監測', /短時(監測|預報|降雨)|未來(三|3)小時|雷達外推|水氣(通量|圖|剖面)/, '未來 3 小時的雨會往哪裡移動，加上衛星雲圖和水氣通量。適合看接下來一兩個小時。', ()=>on('bShort'), ['top']],
  ['wind', '風力預測', /風力(預測)?圖|風場|流線|風力預測/, '顏色是蒲福風級，地圖上的線表示風往哪裡吹、愈密風愈強。點鄉鎮市區可以看逐時和逐日。', ()=>on('bWind'), ['wind', 'windh']],
  ['temp', '氣溫', /氣溫(預測)?圖/, '逐日和逐時氣溫。', ()=>on('bTemp'), ['temp', 'temph']], ['wave', '浪高', /浪高(預測)?圖/, '沿海鄉鎮市區的浪高預測。', ()=>on('bWave'), ['wave', 'waveh']],
  ['ty', '颱風', /颱風(路徑)?圖|颱風路徑/, '颱風的觀測路徑和各國預報路徑，可以和雨量疊在一起看。', ()=>on('bTyphoon'), ['cases']],
  ['flood', '淹水情境', /淹水(潛勢|情境|模擬|圖)|自訂雨量|雨量(情境|推估)|情境列/, '拉雨量看會淹到哪裡、多深、影響多少人。1、3、6、12、24 小時都可以選，也能套用歷史案例或未來的預報。點地圖上任何一點，會畫出那裡的地面多高、水到哪裡。', ()=>flood('c'), ['curve', 'map:fl']],
  ['case', '歷史降雨案例', /(歷史|經典)(降雨)?案例|以前的颱風/, '2000 年以來對在地影響大的颱風、共伴效應、梅雨，直接套用當時的雨量，看現在會影響哪些地方。', ()=>flood('k'), ['cases', 'rec']],
  ['drill', '兵推', /兵推|兵棋推演|hseep|msel|情境手冊|狀況卡/, '自己定雨量、降雨的時間分布、哪裡淹多深，我排出時間軸，依 HSEEP 產出演習計畫、情境手冊、災害實況文件、促成者與評核官手冊、主要境況清單、狀況卡、演習評核手冊、事件後報告與精進計畫。左側「兵推」按鈕也能打開。', ()=>toggleDrill(true), ['map', 'rec']],
  ['slope', '坡地災害範圍', /(土石流|大規模崩塌|坡地|坡災).{0,3}(範圍|潛勢|圖)|災害潛勢/, '農村水保署公告的土石流與大規模崩塌影響範圍，點下去看警戒值、保全戶數。', ()=>Scene.pick('debris'), ['slope:df', 'slope:la', 'map:sl']],
  ['imp', '影響建物', /影響(的)?建物|建物清單|哪些房子/, '哪些建物受淹水影響、水深多少，或在坡地災害影響範圍內，可以下載清單。', ()=>{ if(!Impact || !Impact.S.on) toggleImpact(); }, ['vill']],
  ['cap', '整備量能', /整備(量能)?|量能/, '收容、機構與病患、物資、對外交通、維生設施，哪一項的量能在這個雨量下不足。', town(sec('cap')), ['cap', 'shel']],
  ['shel', '避難收容所', /(收容所|避難所)(圖|圖層|在哪裡看|怎麼看)/, '收容所的位置、能收多少人、適用哪一種災害。顏色分成水災與土石流、水災與地震、只有地震。', ()=>Scene.user('f:shelter', true), ['shel']],
  ['air', '防空避難設施', /防空避難(設施|處所|所)?(圖層|圖)?|空襲(圖層|圖)/, '各縣市警察局列冊的防空避難設施：可以容納多少人、地下幾層、走過去要多久，也看得出哪些地方下大雨時周圍會淹水。在地圖上點一個位置，會列出最近的三處。', ()=>Scene.user('f:air', true), ['air']],
  ['fac', '公共設施', /公共設施|圖層.{0,3}(醫院|學校)|物資(點|圖)/, '醫院、學校、消防、警察、長照機構、超市、加油站、水電通訊據點。點圖示看電話和周圍會不會淹。', menu('bFac'), ['sup']],
  ['road', '道路與路況', /(道路|路況|公路局).{0,4}(提醒|圖|監控|功能)|監控路段/, '公路局監控路段離預警門檻還差多少，以及在坡地災害、淹水範圍內的路。', sec('road'), ['road']], ['trans', '交通圖層', /交通圖(層)?|捷運圖|火車圖/, '公路、鐵路、高鐵、捷運和車站出入口。', menu('bTrans'), ['road']],
  ['sens', '淹水感測器', /淹水感測(器)?|感測器/, '水利署與縣市的淹水感測器，現在哪裡量到積水、多深。', ()=>Scene.user('sens', true), []],
  ['d3', '3D 檢視', /3d|立體|三維/, '地形、建物、淹水深度都是一比一，水有厚度、會流動。滑鼠移到建物上看它多高、水淹到哪一樓的什麼位置；整棟在水面下的建物會用黃色虛線畫出輪廓，一樣可以點；右邊的按鈕可以飛到附近淹得最深的地方。點一下會立一根水位標尺，按住右鍵拖曳可以轉方向。', ()=>open3d(selected ? selected.county + selected.township : ''), ['curve']],
  ['bld', '建物高度與水深', /(建物|房子|大樓|這棟|樓)(的)?(高度|多高|幾公尺|幾層)|淹到(幾樓|哪一樓|建物|樓)|外觀模型/, '拉近到街道，滑鼠移到建物上：多高、約幾層樓、周圍水深多少、淹到哪一樓的什麼位置、地面和水面的海拔，旁邊附一比一的剖面圖。手機點一下就有。', ()=>open3d(selected ? selected.county + selected.township : ''), ['depth', 'curve']],
  ['loc', '定位與路線', /定位|我的位置|附近(與|和)?路線|避災路線|導航|路線規劃/, '找到你在哪裡，列出附近的收容所、醫院、物資，以及避開災害範圍的走法和時間。位置只在你的裝置上用。', ()=>Places.locate(), []],
  ['ver', '預報校驗', /校驗|驗證|準(不準|確度)|命中率/, '每天把前一天的預報和中央氣象署的觀測對答案，看哪個模式、哪種天氣報得準。', null, [], 'verify.html'], ['cwa', '和氣象署對照', /(和|跟|與)?氣象署(的)?(對照|比較|時段)/, '用氣象署 08–20、20–08 時的時段，把我的雨量和氣象署的圖放在一起比。', ()=>CwaWin.open(), []],
  ['push', '推播預覽', /推播|圖文懶人包|傳給(特定)?人員/, '依時間軸分三段：現在的官方觀測、未來 48 小時轉述氣象署的預報、第 3 天以後物理模式、AI 模式和 FORMOSA 並列。定位是學術研究討論與紀錄，圖點了可以放大，也可以複製文字、下載圖文。', ()=>_lib('push.js').then(()=>Push.open()), ['cwa48', 'mrange', 'mheat']],
  ['src', '資料來源', /資料來源|資料(從)?哪裡來|參考文獻/, '每一種資料來自哪個機關、多久更新一次、用了哪些研究。', ()=>$('bSrc').click(), []], ['model', '切換模式', /(切換|換|選)(預報)?模式|融合|ai模式|傳統物理/, '時間列下面可以選融合、傳統物理模式或 AI 模式。平常看融合就好，想知道各國模式差多少再切換。', null, ['daily']],
  ['range', '自訂時段與色階', /自訂(範圍|時段|色階)|色階(級距)?/, '「範圍」自己選起訖時間，「色階級距」自己定每一段的顏色門檻。', ()=>$('bCust').click(), []], ['csv', '下載資料', /下載.{0,4}(資料|csv|圖)|匯出/, '工具選單裡可以下載目前時段各鄉鎮市區的數值，也有空白地圖可以自己上色。', menu('u2ToolMenu'), []]
].map(([k, n, re, t, go, fig, url])=>({k, n, re, t, go, fig:fig || [], url}));
const OPEN = /打開|開啟|開一下|打開來|帶我(去)?看|切到|切換到|我要看|給我看|叫出|顯示/, HOW = /怎麼|如何|在哪|哪裡(可以)?看|是什麼|什麼是|做什麼|幹嘛|功能|有沒有|能不能|可不可以|可以.*嗎|會不會|介紹|用法|教我|說明|看得到|支援/;
function match(q0, place){
  const q = q0.toLowerCase().replace(/\s/g, ''); if(/(有|會)(哪些|什麼)功能|功能(列表|清單|有哪些|介紹)|你(會|能|可以)(做)?(什麼|哪些)|能做什麼|怎麼用(你|formosa)|^功能$/.test(q)) return {all:1};
  const o = OPEN.test(q), h = HOW.test(q); let b = null; for(const f of F){ const m = q.match(f.re); if(m && (!b || m[0].length > b.l)) b = {f, l:m[0].length}; } if(!b) return null; const bare = q.replace(b.f.re, '').replace(/[的圖嗎呢啊喔？?！!。，,]/g, '').length === 0;
  if(!(o || (h && !place) || bare && !place)) return null; if(/安全|會不會淹|會淹嗎|多少人|幾毫米|多大|最近的|附近|我(這|家)/.test(q) && !o) return null; return {f:b.f, open:o};
}
const list = ()=>F.map(f=>f.n), get = k=>F.find(f=>f.k === k || f.n === k);
function run(f){ try{ const r = f.url ? window.open(f.url, '_blank', 'noopener') : f.go && f.go(); if(r && r.catch) r.catch(e=>console.warn('功能', f.k, e.message)); }catch(e){ console.warn('功能', f.k, e.message); } }
//  回答資料問題時，要附哪些圖：第一個是最直接的那一張
const EV = {rain:p=>p.t ? ['daily', 'hyeto', 'cases'] : p.c ? ['county', 'terr'] : ['terr'], all:p=>p.t ? ['hyeto', 'daily', 'margin'] : ['county', 'countyMargin'], go:()=>['daily', 'temp'], wind:()=>['wind', 'windh'], temp:()=>['temp', 'temph'], wave:()=>['wave', 'waveh'], margin:p=>p.t ? ['margin', 'hyeto'] : p.c ? ['countyMargin'] : ['etr'], alert:p=>p.t ? ['hyeto', 'margin', 'map:sl'] : p.c ? ['countyEtr', 'countyMargin'] : ['etr'],
  flood:p=>p.t ? ['map:fl', 'vill', 'curve'] : ['terr'], shelter:()=>['shel', 'map:df'], case:()=>['cases', 'rec'], risk:()=>['map:sl', 'slope:df', 'slope:la'], road:()=>['road'], how:()=>['road'], cap:()=>['cap', 'shel', 'sup'], start:p=>p.t ? ['hyeto', 'daily'] : ['terr'], now3:p=>p.c ? ['top', 'countyObs'] : ['top'], obs:p=>p.t ? ['hyeto', 'top'] : p.c ? ['countyObs', 'top'] : ['top'], supply:()=>['sup', 'map:fl'], air:p=>p.c ? ['air'] : [], hosp:()=>['map:fl'], building:()=>['vill', 'map:fl'], ty:()=>['cases'], warn:()=>['rain24', 'top'], spot:()=>['map', 'hyeto', 'rec'], sens:()=>['top'], why:()=>['daily'], help:()=>['terr', 'etr']},
  KN = {airdo:[], rain:['rain24'], etr:['etr'], dfwarn:['etr'], dfsign:['etr'], slide2:['etr'], flood:['deep'], car:['deep'], wind:['bft'], ty:['cases'], tyk:['bft'], hot:['temp'], cold:['temp'], src:['terr']};
// ── 這一題要不要圖、要哪一種 ──────────────────────────
//  先分辨問的是哪一類問題，再決定圖：查一個值、是或不是、電話、說明用文字就夠；隨時間變化用折線或逐時長條；比大小、排名用依大小排的長條；
//  在哪裡、多大範圍用地圖；離門檻多少用門檻圖；問整體狀況才一次給兩三張。
//  問題的分類取自 Amar, Eagan & Stasko 2005（IEEE InfoVis, 111，十種分析任務）；同一種圖對不同任務的好壞差很多（Saket, Endert & Demiralp 2019, IEEE TVCG 25, 2505）；
//  查單一數值用文字或表格，看關係和趨勢用圖（認知適配：Vessey 1991, Decision Sciences 22, 219）
const ASKS = [
  ['none', /(不用|不要|不必|免|別)(附|給|畫|放|看)?圖|只要?(文字|數字)|直接(說|講|跟我說)|簡單(說|講)|一句話/],
  ['want', /(畫|附|看|秀|列|放|來|給)[^。]{0,8}(圖|圖表|折線|長條|曲線|地圖)|圖表|視覺化|有圖嗎/],
  ['gap', /還(差|要|能|可以)[^。]{0,6}(多少|幾)|離[^。]{0,8}(警戒|門檻)|(下|雨量)?(多少|幾)(毫米|mm)[^。]{0,6}(才|會|就|開始)|下多少[^。]{0,6}(會|才|就)|門檻|餘裕/],
  ['trend', /趨勢|變化|走勢|逐時|逐日|逐小時|每(天|日|小時)|(什麼時候|何時|幾點|哪一?天|哪個時段)|(未來|接下來|往後|這)[^。]{0,4}(天|日|[週周]|小時|禮拜|星期)|一[週周]|會不會(變|停|愈|越)|(愈|越)來(愈|越)|還會(下|增|漲)|累積/],
  ['where', /在哪|哪(裡|邊|一帶|一區)|哪些?(地方|區|地區|位置|路|條)|範圍|分布|附近|周圍|位置|地圖上/],
  ['rank', /哪(一?個|些|幾個)|最(多|大|高|低|嚴重|危險|慘|強|冷|熱|深)|排(行|名|序)|前[幾\d]|比較|差別/],
  ['over', /狀況|情況|安全|怎(麼)?樣|概況|整理|總結|危不危險|要不要緊|有沒有事|擔心/],
  ['value', /多少|幾(度|級|公尺|人|處|棟|戶|毫米|點|公分|床)|多(高|深|大|遠|久|強)|電話|地址|是不是|有沒有|會不會|[嗎呢]$|夠不夠/]];
const kindQ = q=>{ const s = q.replace(/[\s　？?。！!]/g, ''), K = ASKS.filter(x=>x[1].test(s)).map(x=>x[0]); return {none:K.includes('none'), want:K.includes('want') && !K.includes('none'), k:K.find(x=>x !== 'none' && x !== 'want') || 'plain'}; };
const HR = q=>/小時|逐時|今天|今晚|現在|目前|等一下|待會|幾點|下午|晚上|早上|凌晨|中午/.test(q);      // 問的是幾個小時內的事：給逐時的圖，不給逐日
//  每個主題、每一類問題給哪些圖。沒有列的就是文字回答夠了
const PLAN = {
  rain:(k, p, q)=>p.t ? k === 'over' ? ['daily', 'hyeto'] : [HR(q) ? 'hyeto' : 'daily'] : k === 'trend' && p.c && /模式|各國/.test(q) ? ['mrange'] : p.c ? ['county'] : ['terr'],
  obs:(k, p)=>p.t ? k === 'value' ? [] : ['hyeto'] : p.c ? ['countyObs'] : ['top'], peak:()=>['rows'], cmp:()=>['rows'], over:()=>['rows'],
  all:(k, p)=>p.t ? ['hyeto', 'daily', 'margin'] : ['county', 'countyMargin'], go:(k, p)=>p.t ? ['hyeto'] : [], start:(k, p)=>p.t ? ['hyeto'] : [], now3:(k, p)=>p.t ? ['hyeto'] : p.c ? ['countyObs'] : ['top'],
  wind:(k, p, q)=>p.t ? [HR(q) ? 'windh' : 'wind'] : ['rows'], temp:(k, p, q)=>p.t ? [HR(q) ? 'temph' : 'temp'] : ['rows'], wave:(k, p, q)=>p.t ? [HR(q) ? 'waveh' : 'wave'] : ['rows'],
  margin:(k, p)=>p.t ? ['margin'] : p.c ? ['countyMargin'] : ['etr'], alert:(k, p)=>k === 'where' ? p.t ? ['map:sl'] : ['etr'] : p.t ? k === 'over' ? ['margin', 'map:sl'] : k === 'trend' ? ['hyeto'] : ['margin'] : p.c ? ['countyEtr'] : k === 'value' || k === 'plain' ? [] : ['etr'],
  flood:(k, p, q)=>!p.t ? k === 'where' || k === 'rank' ? ['terr'] : [] : k === 'gap' ? ['curve'] : k === 'where' ? ['map:fl'] : k === 'over' ? ['map:fl', 'curve'] : /多深|水深|幾樓/.test(q) ? ['curve'] : /多少人|人數|村|里/.test(q) ? ['vill'] : ['map:fl'], vill:(k, p, q)=>/淹|水/.test(q) ? ['vill'] : ['slope:df'],
  shelter:(k, p, q)=>!p.t || /電話|地址/.test(q) ? [] : k === 'where' ? ['map:df'] : ['shel'], cap:(k, p)=>!p.t ? [] : k === 'over' || k === 'plain' ? ['cap', 'shel'] : ['cap'], risk:(k, p)=>!p.t ? [] : k === 'where' ? ['map:sl'] : ['slope:df', 'slope:la'],
  road:(k, p, q)=>/機率|順序|哪|最/.test(q) ? ['road'] : [], how:()=>[], case:(k, p)=>p.t ? ['rec'] : ['cases'], supply:(k, p)=>p.t ? k === 'where' ? ['map:fl'] : ['sup'] : [], hosp:(k, p)=>p.t && k === 'where' ? ['map:fl'] : [], building:()=>['vill'], d3:(k, p)=>p.t ? ['vill'] : [],
  models:(k, p)=>p.c ? ['mrange'] : [], ver:()=>[], ty:()=>[], warn:()=>[], tel:()=>[], spot:(k, p, q)=>/電話|地址/.test(q) ? [] : k === 'value' && !/安全|淹|雨/.test(q) ? [] : ['map', 'hyeto'], sens:()=>[], why:()=>[], talk:()=>[], help:()=>[], iso:()=>[], air:(k, p, q)=>p.c && !p.t ? ['air'] : [], care:()=>[], heli:()=>[], life:()=>[], res:()=>[]};
//  → {figs 現在就附的, more 按「看圖表」才畫的}
function plan(q, R, p){ p = p || {c:'', t:''}; const t = R.topic, K = kindQ(q), base = t === 'know' ? KN[R.id] || [] : PLAN[t] ? PLAN[t](K.k, p, q) : [], all = [...new Set([...base, ...evid(t, p, R)])].filter(k=>k !== 'rows' || R.rows), figs = K.none ? [] : [...new Set(base)].filter(k=>k !== 'rows' || R.rows).slice(0, 3); if(K.want && !figs.length) figs.push(...all.slice(0, 1)); return {k:K.k, figs, more:all.filter(k=>!figs.includes(k)).slice(0, 3)}; }
const evid = (topic, p, r)=>{ const f = topic === 'know' ? KN[r && r.id] : EV[topic] && EV[topic](p || {}); return f ? [...new Set(f)].slice(0, 3) : []; };
window.Feats = {plan, kindQ, F, match, list, get, run, evid};
})();
