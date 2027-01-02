// FORMOSA 說（ask.js）與 LINE 收發（line/worker.js）：地點、時間、數字來源、簽章、允許名單、與網頁同一份引擎
const fs = require('fs'), path = require('path'), crypto = require('crypto'), vm = require('vm');
let n = 0, bad = 0; const ok = (c, m)=>{ n++; if(!c){ bad++; console.log('✗', m); } };
const A = require('./ask.js');
const day = (v, lo, hi)=>[v, lo, hi], T = {};
const idx = JSON.parse(fs.readFileSync('ask/index.json'));
Object.keys(idx).forEach(c=>idx[c][1].forEach(t=>{ T[c + t] = [Array.from({length:10}, (_, i)=>day(i, i ? i - 1 : 0, i + 5)), 3, 20, {'24h':[10, 20, 30], '72h':[10, 20, 30], '7d':[10, 20, 30]}, 300, [1, 0], [0, [0, 0, 0, 0, 1, 0, 0, 0], [0, 0, 0, 0], [1, 1, 1, 1]]]; }));
const k = '宜蘭縣南澳鄉';
T[k] = [[day(26, 5, 60), ...Array.from({length:9}, (_, i)=>day(10 * (i + 1), 5, 20 * (i + 1)))], 31, 60, {'24h':[60, 80, 120], '72h':[70, 95, 140], '7d':[70, 95, 150]}, 400, [9, 2], [30, [4, 6, 12, 4, 1, 2, 3, 4], [1, 2, 6, 2], [6, 9, 24, 8]]];
const B = ()=>({at:'2026-12-26T12:23', base:'2026-12-26', t:T, df:[['r', k + '澳花村', '宜縣DF001'], ['y', '花蓮縣秀林鄉和平村', '花縣DF002']], ll:[], hw:{'宜蘭縣':['豪雨', '2026-12-27T06:00']}, ow:{}, ty:[], top:[[31, '南澳', k]]});
let now10 = null;
const load = async f=>f === 'archive/brief.json' ? B() : f === 'formosa_now.json' ? (now10 || Promise.reject(new Error('404'))) : JSON.parse(fs.readFileSync(f));
const Q = (q, last, at = '2026-12-26T13:30')=>A.ask(q, load, last, at);
const L = (c, t)=>({c, t});
(async()=>{
  // 地點
  const P = q=>A.places(A.norm(q), idx).map(p=>p.c + p.t).join();
  [['台北市信義區', '臺北市信義區'], ['花蓮未來三天', '花蓮縣'], ['花蓮市', '花蓮縣花蓮市'], ['南澳', k], ['阿里山', '嘉義縣阿里山鄉'], ['新竹市東區', '新竹市東區'], ['基隆中正區', '基隆市中正區'], ['中正區', '基隆市中正區,臺北市中正區'], ['南投信義', '南投縣信義鄉'], ['我想吃飯', '']]
    .forEach(([q, w])=>ok(P(q).split(',').sort().join() === w.split(',').sort().join(), `地點「${q}」→ ${P(q)}，應為 ${w}`));
  let all = 0; Object.keys(idx).forEach(c=>idx[c][1].forEach(t=>{ if(P(c + t) !== c + t) all++; })); ok(all === 0, `368 個鄉鎮市區寫全名都要找對（錯 ${all}）`);
  for(const q of ['新竹 明天', '嘉義會下雨嗎', '大安區']){ const r = await Q(q, L('臺東縣', '')); ok(r.topic === 'which' && r.more.length === 2, `${q} 要反問，不可沿用上一個地點`); }
  // 時間（2026-12-26 是星期六）
  const W = (q, d = '2026-12-26')=>{ const w = A.when(A.norm(q), '2026-12-26', d); return w.far ? 'far' : w.a + '-' + w.b; };
  [['明天', '1-1'], ['後天', '2-2'], ['大後天', '3-3'], ['未來三天', '0-2'], ['5天', '0-4'], ['一週', '0-6'], ['這週末', '0-1'], ['下週一', '2-2'], ['下週', '2-8'], ['12/31', '5-5'], ['1月3日', '8-8'], ['週三', '4-4'], ['3/1', 'far']].forEach(([q, w])=>ok(W(q) === w, `時間「${q}」→ ${W(q)}，應為 ${w}`));
  ok(W('明天', '2026-12-27') === '2-2', '跨過午夜、資料還沒更新時，「明天」要往後推一天');
  // 今天全天＝已觀測＋之後的預報：13:30 → 已過 14 小時；第 3 段剩 4/6
  let r = await Q('南澳今天雨量'); const rest = Math.round((12 * 4 / 6 + 4) * 10) / 10;
  ok(r.text.includes(`今天大概會下到 ${Math.round(30 + rest)} 毫米，已經下了 30，後面應該還有 6–24。`), '今天全天：' + r.text);
  now10 = {at:'2026-12-26T13:23', date:'2026-12-26', seg:2, t:{[k]:[24, 24, 0, 0]}};
  r = await Q('南澳今天雨量'); ok(r.text.includes('會下到 46 毫米'), '目前這一段要換成每 10 分鐘更新的值：再下 24×4/6：' + r.text);
  ok(!(await Q('南澳今天雨量', null, '2026-12-26T15:30')).text.includes('會下到 46'), '超過 75 分鐘沒更新就不採用'); now10 = null;
  // 內容
  r = await Q('南澳明天會下多少雨'); ok(r.text.startsWith('南澳明天大概 10 毫米，抓 5–20') && r.text.includes('資料時間 12/26 12:23'), r.text);
  const r2 = await Q('那後天呢', r.place); ok(r2.place.t === '南澳鄉' && r2.text.startsWith('南澳12/28（一）大概 20 毫米'), '可以接著問同一個地方：' + r2.text);
  r = await Q('南澳土石流警戒'); ok(/紅色/.test(r.text) && r.text.includes('紅色警戒 1 處') && r.text.includes('宜縣DF001') && r.text.includes('70–140%') && r.text.includes('當地公所'), r.text);
  r = await Q('全臺土石流警戒'); ok(r.text.includes('紅色警戒 1 處、黃色警戒 1 處'), r.text);
  for(const [q, w] of [['南澳', '紅色警戒'], ['秀林土石流警戒', '黃色警戒 1 處'], ['宜蘭縣土石流警戒', '紅色警戒 1 處'], ['來義土石流警戒', '沒有']]){ r = await Q(q); ok(r.text.includes(w), `警戒必須照官方資料：${q} → ${r.text}`); }
  r = await Q('有什麼特報'); ok(r.text.includes('豪雨特報：宜蘭縣'), r.text);
  r = await Q('有颱風嗎'); ok(r.text.includes('沒有'), r.text);
  r = await Q('蘇澳朝陽里收容所'); ok(r.text.includes('朝陽社區活動中心') && !/公所確認|出發前/.test(r.text), r.text);
  r = await Q('哪裡風險最高'); ok(/1\. .+[村里]　\d/.test(r.text), r.text);
  // 打開只打招呼；回答後面也不列建議問題（同名地點要選才列）
  ok(/^(早安|午安|晚安)，我是 FORMOSA。$/.test(A.greet(Date.parse('2026-12-26T13:30:00+08:00'))), A.greet(Date.parse('2026-12-26T13:30:00+08:00')));
  for(const q of ['南澳明天會下多少雨', '南澳收容所', '哪裡風險最高', '有颱風嗎', '南澳']) ok(!(await Q(q)).more.length, `${q}：不附建議問題`);
  r = await Q('我想吃飯'); ok(r.topic === 'help' && !r.chart, r.text);
  for(const q of ['謝謝', '哈囉', '你是誰', '好累喔']) ok((await Q(q)).topic === 'talk', `閒聊：${q}`);
  r = await Q('救命我被困住了'); ok(r.topic === 'sos' && r.text.includes('119') && r.text.includes('112'), '緊急狀況先給 119、112：' + r.text);
  // 和現成圖表有關的回答要帶圖
  const E = B(); E.t = {...T, [k]:[...T[k].slice(0, 7), [4, 5, 6, 7, 6, 5, 4], [[14, 20], [15, 21], [16, 22], [16, 22], [16, 22], [16, 22], [16, 22]], [1.2, 1.5, 2, 2.5]]};
  const load2 = async f=>f === 'archive/brief.json' ? E : f === 'ask/fac.json' ? {[k]:{hosp:[['甲醫院', '某路1號', '地區醫院', []]], care:[['乙長照', '某路2號', 40, ['宜縣DF001']], ['丙長照', '某路3號', 90, []]], iso:[['澳花村', 315, 980, 200, 3, 1, ['花縣DF024'], '甲醫院']]}} : load(f);
  const Q2 = q=>A.ask(q, load2, null, '2026-12-26T13:30');
  for(const [q, c] of [['南澳明天會下多少雨', 'daily'], ['南澳', 'hyeto'], ['南澳土石流警戒', 'hyeto'], ['宜蘭縣明天', 'county'], ['南澳風大嗎', 'wind'], ['南澳明天會冷嗎', 'temp'], ['南澳浪高', 'wave'], ['哪裡風險最高', null], ['南澳收容所', null], ['南澳警戒餘裕', 'margin'], ['南澳還要下多少雨才會到警戒', 'margin'], ['宜蘭縣警戒餘裕', 'countyMargin'], ['哪裡快到警戒', 'countyMargin'], ['全臺警戒餘裕', 'countyMargin']]) ok(((await Q2(q)).chart || null) === c, `${q} 要附的圖：${c}`);
  // 警戒餘裕：還差多少 %、還要再下幾毫米，和圖同一個算法
  { const t = E.t[k], u = t[2], a = t[4]; t[2] = 60; t[4] = 400; r = await Q2('南澳警戒餘裕'); ok(r.topic === 'margin' && r.text.includes('還差 40%') && r.text.includes('160 毫米') && r.text.includes('警戒值 400 毫米'), r.text);
    t[2] = 125; r = await Q2('南澳警戒餘裕'); ok(r.text.includes('超過警戒值 25%') && r.text.includes('100 毫米') && !/還差|預報/.test(r.text), '已經超過：' + r.text);
    r = await Q2('宜蘭縣警戒餘裕'); ok(/南澳鄉　已經超過 25%/.test(r.text.split('\n')[1]), '超過的排最前面：' + r.text); t[2] = u; t[4] = a; }
  for(const q of ['南澳餘裕', '南澳離警戒多遠', '南澳多久會到警戒', '南澳接近警戒了嗎']) ok((await Q2(q)).topic === 'margin', `看得懂：${q}`);
  // 道路、物資、維生服務、救災資源
  { const X = {road:{at:'2026-09-01T06:00', segv:'v1', prob:{臺東縣:[5, 72, 45], 臺中市:[2, 3, 1]}, peak:{臺東縣:1, 臺中市:1}, rank:[1, 1], mon:{'臺7線1K~2K|一級監控路段':{tw:'宜蘭縣大同鄉', s:'甲', r:[], lv:2, p:[130, 105, 60], f:[[130, 140, 160, 0, 0], [105, 110, 130, 0, 0], [60, 80, 120, null, 7]]}, '臺8線3K~4K|一級監控路段':{tw:'花蓮縣秀林鄉', s:'乙', r:[], lv:0, p:[5, 3, 2], f:[[5, 9, 20, null, null], [3, 5, 9, null, null], [2, 3, 5, null, null]]}},
      town:{'宜蘭縣大同鄉':[[33, 52, 13, 31], 0, 0, 0, 0, 0, 0], '花蓮縣秀林鄉':[0, 0, 0, 0, 0, 0, 0]}}};
    const S = {'宜蘭縣大同鄉':{stock:[1, ['大同鄉公所']], cvs:[2, []], super:[1, ['大同農會超市']], psvc:[1, ['台電某服務所']], res:[[3, 1, 2, 0, 4, 100], [['大同鄉公所', [3, 1, 2, 0, 4, 100]]]], reg:2}}, C = {town:{'宜蘭縣大同鄉':[1, 2, 30, 4, 0, 5]}}, Fa = {'宜蘭縣大同鄉':{iso:[['甲村', 10, 100, 5, 2, 1, ['x'], 'h', 1]]}};
    const L = async f=>f === 'formosa_now.json' ? X : f === 'ask/supply.json' ? S : f === 'road_curve.json' ? C : f === 'ask/fac.json' ? Fa : f === 'ask/road_seg.json' ? {asof:'v1', from:2018, reg:{cal:[[1, 1, 340, 0, 50], [1, 17, 15.7, 12, 35], [1, 37, 1.2, 30, 9], [1, 67, .4, 67, 7]], top:55}, s:[['臺20線', 155, 159.9, '臺東縣海端鄉', 146, 40, '2026-03-05'], ['臺8線', 75.3, 79.8, '臺中市和平區', 71, 27, '2026-09-04']]} : load(f), Q3 = q=>A.ask(q, L, null, '2026-09-01T07:00');
    r = await Q3('哪些路可能會封'); ok(r.topic === 'road' && /臺7線1K~2K（大同鄉）雨量已經到公路局警戒門檻/.test(r.text) && !/臺8線/.test(r.text) && /宜蘭縣大同鄉（三到五成）/.test(r.text), r.text);
    r = await Q3('台8線'); ok(r.topic === 'road' && r.text.includes('到不了公路局預警門檻') && r.text.includes('72 小時內最高約 20%'), r.text);
    r = await Q3('大同鄉道路'); ok(r.text.includes('道路坡災三到五成') && r.text.includes('9/1 06:00'), r.text);
    r = await Q3('大同鄉有超市嗎'); ok(r.topic === 'supply' && r.text.includes('便利商店 2 處') && r.text.includes('大同農會超市') && r.text.includes('食物跟水照標準各要備 3,000 人份。其中 1 處對外中斷時走不到超商、超市、五金行或加油站（100 人）') && r.text.includes('物資存放點有 1 處：大同鄉公所') && !/日份|公斤/.test(r.text), r.text);
    for(const [q, t] of [['900人份給10個人可以撐幾天', '可以供應 30 天'], ['900 人份，30 人', '可以供應 10 天'], ['1,800人份 100位民眾', '可以供應 6 天'], ['50人份給30個人', '不到 1 天'], ['100人，900人份，水1500公升', '水會先用完，所以實際只能供應 2 天'], ['100人，300人份，水3000公升', '食物會先用完，所以實際只能供應 1 天']]){ r = await Q3(q); ok(r.topic === 'last' && r.text.includes(t), q + ' → ' + r.text); }
    ok((await Q3('大同鄉要準備幾人份')).topic === 'supply', '沒有存量時照舊回答應備量');
    { const cd = JSON.parse(fs.readFileSync('ask/capacity.json', 'utf8')), L2 = async f=>{ if(f === 'archive/outlook.json') throw new Error('沒有逐段預報'); return L3(f); }, L3 = f=>f === 'ask/capacity.json' ? cd : f === 'formosa_now.json' ? {cap:{'嘉義縣東石鄉':3}} : L(f), Q4 = q=>A.ask(q, L2, null, '2026-09-01T08:00');
      for(const q of ['嘉義縣哪一項量能先不足', '民雄鄉500毫米撐得住嗎', '收容所夠不夠', '阿里山鄉物資夠不夠', '烏來有替代道路嗎', '整備量能怎麼算']) ok((await Q4(q)).topic === 'cap', q);
      r = await Q4('烏來500毫米撐得住嗎'); ok(/【低於標準】/.test(r.text) && /存量不足 1 天，水先用完，標準是 10 天/.test(r.text), r.text);
      r = await Q4('阿里山鄉物資夠不夠'); ok(/沒有數量資料/.test(r.text) && !/收容/.test(r.text), '只問物資就只回物資 ' + r.text);
      r = await Q4('整備量能怎麼算'); ok(/不加總/.test(r.text) && /嘉義縣 14 天/.test(r.text) && /NCDR/.test(r.text), r.text);
      r = await Q4('南投縣這幾天收容夠不夠'); ok(/雨量還沒有影響/.test(r.text), r.text);
      ok((await Q4('大同鄉收容所在哪')).topic === 'shelter', '找收容所不受影響'); }
    { const bt = JSON.parse(fs.readFileSync('bld/town.json', 'utf8')), rd = (o = {})=>({radar:{t:'2026-09-01T08:00:00+08:00', fc:18, towns:{'嘉義縣民雄鄉':[[2, 5], [10, 32], [0, .4]], '嘉義縣竹崎鄉':[[20, 45], [1, 2], [0, 0]], '屏東縣霧臺鄉':[[30, 60], [40, 80], [10, 30]]}, ...o}, vapor:{step:[['2026090114', 640, 20], ['2026090120', 1240, 60]]}});
      const Q5 = (q, m = rd(), now = '2026-09-01T08:12')=>A.ask(q, async f=>f === 'bld/town.json' ? bt : /live\/now\/meta/.test(f) ? m : L(f), null, now);
      for(const q of ['民雄未來3小時會下雨嗎', '等一下會下雨嗎', '竹崎的雨什麼時候停', '水氣通量多少']) ok((await Q5(q)).topic === 'now3', q);
      r = await Q5('民雄未來三小時雨量'); ok(/到 09:00：2 到 5 毫米/.test(r.text) && /到 10:00：10 到 32 毫米/.test(r.text) && /到 11:00：沒有明顯降雨/.test(r.text), r.text);
      r = await Q5('等一下哪裡會下大雨'); ok(/屏東縣霧臺鄉 80 毫米（10:00 前）/.test(r.text) && /竹崎鄉 45/.test(r.text), r.text);
      r = await Q5('等一下會下雨嗎', rd(), '2026-09-01T09:30'); ok(/資料停在 08:00/.test(r.text), '雷達資料太舊時不硬答');
      r = await Q5('等一下會下雨嗎', null); ok(/還沒有/.test(r.text), '還沒有即時資料時講清楚');
      r = await Q5('水氣通量多少'); ok(/1240 kg/.test(r.text) && /算強/.test(r.text), r.text);
      r = await Q5('民雄鄉3D'); ok(r.topic === 'd3' && /500 毫米：1,121 棟/.test(r.text), r.text); ok((await Q5('嘉義縣有幾棟會淹')).topic === 'd3', '問幾棟');
      for(const [q, t] of [['未來三天會下雨嗎', 'rain'], ['明天民雄會下雨嗎', 'rain'], ['民雄會淹水嗎', 'flood']]) ok((await Q5(q)).topic === t, `${q} 仍是 ${t}`); }
    r = await Q3('台20線落石'); ok(r.topic === 'road' && r.text.includes('臺東縣：9/1 一成以下、9/2 七成以上、9/3 四到七成') && r.text.includes('第 1　臺20線 155–160 公里（臺東縣海端鄉）') && r.text.includes('臺20線 155–160 公里（臺東縣海端鄉）：40 天') && !r.text.includes('臺8線'), r.text);
    r = await Q3('台8線'); ok(r.text.includes('臺中市省道傳出較嚴重落石坍方的機率都在一成以下') && !r.text.includes('路段順序'), r.text);
    for(const q of ['機率是怎麼算的', '落石的級別標準是什麼', '路段順序怎麼排', '七成的依據']) ok((await Q3(q)).topic === 'how', q);
    r = await Q3('機率是怎麼算的'); ok(['七成以上：67%', '一年不到 1 天', '55% 排在前四分之一', 'Taggart', 'Guzzetti', 'Keefer', '50% 的災情發生在一成以下的日子'].every(x=>r.text.includes(x)), r.text);
    ok((await Q3('大同鄉的路容易坍方嗎')).topic === 'road', '一般道路問題不受影響');
    X.road.segv = '別版'; r = await Q3('台20線落石'); ok(!r.text.includes('路段順序') && !r.text.includes('七成'), r.text); X.road.segv = 'v1';
    r = await Q3('大同鄉停電'); ok(r.topic === 'life' && r.text.includes('台電某服務所') && r.text.includes('停電或電桿受損 30 件') && !r.text.includes('瓦斯管線受損'), r.text);
    r = await Q3('大同鄉有挖土機嗎'); ok(r.topic === 'res' && r.text.includes('搶通機具 4 輛') && r.text.includes('大同鄉公所'), r.text);
    for(const [q, t] of [['颱風路徑', 'ty'], ['大同鄉聯外道路會不會中斷', 'iso'], ['大同鄉收容所', 'shelter'], ['大同鄉警戒餘裕', 'margin']]) ok((await Q3(q)).topic === t, `${q} 仍要回答 ${t}`); }
  { const t = E.t['臺北市大安區'], a = t[4]; t[4] = null; r = await Q2('臺北市大安區警戒餘裕'); ok(r.text.includes('沒有訂土石流警戒值') && !r.chart, r.text); t[4] = a; }
  // 淹水潛勢：面積、預報對應情境、周邊會淹水的設施
  { const D = {names:['6h150', '6h250', '6h350', '12h200', '12h300', '12h400', '24h200', '24h350', '24h500', '24h650'], t:{'宜蘭縣大同鄉':{km:100, a:[[.05, 0, 0], [2, 1, .5], [4, 2, 1], [8, 4, 2]], s:{shelter:[['甲國小', '0123'], ['乙國小', '0001']], hosp:[['丙醫院', '0245']]}}}}, N = {flood:{'宜蘭縣大同鄉':[6, 7]}};
    const L = async f=>{ if(f === 'archive/outlook.json') throw new Error('沒有逐段預報'); return f === 'ask/flood.json' ? D : f === 'formosa_now.json' ? N : load(f); }, Q4 = q=>A.ask(q, L, null, '2026-09-01T07:00');
    r = await Q4('大同鄉會淹水嗎'); ok(r.topic === 'flood' && ['200 毫米：不到 0.1 平方公里', '350 毫米：約 2.0 平方公里（全區 2%），其中 0.5 平方公里會超過 1 公尺', '大約是 24 小時 200 毫米的情境，強降雨的話會到 24 小時 350 毫米', '收容所 1 處（甲國小）', '醫院 1 處（丙醫院）'].every(x=>r.text.includes(x)), r.text);
    N.flood = {}; r = await Q4('大同鄉積水'); ok(r.text.includes('還沒到模擬裡最小的情境'), r.text); delete N.flood; r = await Q4('大同鄉積水'); ok(!r.text.includes('未來 3 天'), r.text);
    r = await Q4('南澳鄉淹水'); ok(r.text.includes('水深都不到 0.3 公尺'), r.text); N.flood = {'宜蘭縣大同鄉':[-1, 7]}; r = await Q4('哪裡會淹水'); ok(r.topic === 'flood' && r.text.includes('1 個鄉鎮市區：宜蘭縣大同鄉（24 小時 350 毫米）'), r.text);
    //  任意雨量：650 毫米以內是水利署模擬的內插，以上講明是推估；門檻字串決定列哪些設施
    D.mm = [200, 350, 500, 650, 800, 1000, 1500, 2000]; D.t['宜蘭縣大同鄉'].r = [.05, 2, 4, 8, 9, 11, 14, 16]; D.t['宜蘭縣大同鄉'].s = {shelter:[['甲國小', '0123', '3568A----------'], ['乙國小', '0000', 'GKM------------']]}; N.flood = {};
    r = await Q4('大同鄉下800毫米會怎樣'); ok(r.topic === 'flood' && /如果 24 小時下 800 毫米，會淹 0\.3 公尺以上的範圍約 9\.0 平方公里/.test(r.text) && /依地形往上推估/.test(r.text) && /收容所 1 處（甲國小）/.test(r.text), r.text);
    r = await Q4('大同鄉賀伯等級的雨會怎樣'); ok(r.topic === 'flood' && /1,750 毫米/.test(r.text) && /收容所 2 處/.test(r.text), r.text);
    r = await Q4('大同鄉雨量500毫米會怎樣'); ok(/500 毫米/.test(r.text) && !/推估/.test(r.text), r.text);
    for(const [q, t] of [['大同鄉適用水災的收容所', 'shelter'], ['大同鄉哪條路會淹水', 'road'], ['大同鄉明天雨量', 'rain']]) ok((await Q4(q)).topic === t, `${q} 仍要回答 ${t}`); }
  ok((await Q2('南澳土石流警戒')).topic === 'alert' && (await Q2('南澳今天會下多少雨')).topic === 'rain', '原本的問法不受影響');
  r = await Q2('南澳風大嗎'); ok(r.text.includes('12/29（二）　最大 7 級'), r.text);
  r = await Q('南澳浪高'); ok(!r.text.includes('不靠海'), '摘要還是舊格式時，不可以說成不靠海：' + r.text);
  // 幾點開始下：氣象署逐 3 小時降雨機率（跨午夜的雨要說得出是前一天晚上還是凌晨）
  { const PP = [...Array(8).fill(10), 10, 10, 10, 10, 10, 10, 20, 80, 80, 80, 70, 20, 20, 20, 20, 20]; for(const [q, w] of [['南澳什麼時候會下雨', '12/27（日）21 時開始，降雨機率從 20% 升到 80%，12/28（一）09 時以後降到 20%'], ['南澳明天幾點開始下雨', '12/27（日）21 時'], ['南澳幾點會下', '21 時']]){ const g = await A.ask(q, async f=>{ const x = await load(f); if(f === 'archive/brief.json') x.t[k][11] = PP; return x; }, null, '2026-12-26T13:30'); ok(g.topic === 'start' && g.text.includes(w), q + ' → ' + g.text); }
    T[k].length = 11; const g = await A.ask('南澳什麼時候會下雨', load, null, '2026-12-26T13:30'); ok(g.text.includes('拿不到'), '舊摘要沒有逐 3 小時資料要直說：' + g.text); ok((await Q('南澳雨什麼時候停')).topic === 'now3', '問什麼時候停仍走短時'); }
  // 設施與孤島
  r = await Q2('南澳長照'); ok(r.text.includes('2 處，其中 1 處在坡地災害影響範圍內') && r.text.indexOf('乙長照') < r.text.indexOf('丙長照'), '影響範圍內的先列：' + r.text);
  r = await Q2('南澳聯外道路'); ok(r.text.includes('315 戶') && r.text.includes('至少要經過 1 處坡災影響範圍（花縣DF024）'), r.text);
  r = await A.ask('南澳長照', async f=>f === 'ask/fac.json' ? Promise.reject(new Error('404')) : load2(f), null, '2026-12-26T13:30'); ok(r.text.includes('還在建'), '資料還沒建好要直說：' + r.text);
  ok(![A.greet(), ...(await Promise.all(['南澳', '南澳收容所', '哪裡風險最高', '我想吃飯', '全臺土石流警戒'].map(q=>Q(q)))).map(x=>x.text)].some(t=>/請依|公布為準|敬請|您/.test(t)), '說話方式：不用公文語氣');
  // 所有收容所回答都不帶個資（管理人姓名、電話）
  const raw = ['ask', 'ask/air'].flatMap(d=>fs.readdirSync(d).filter(f=>f.endsWith('.json')).map(f=>fs.readFileSync(d + '/' + f, 'utf8'))).join(''); ok(!/09\d{2}-?\d{6}|管理人/.test(raw), '查詢資料不可含管理人姓名、電話');
  // LINE：與網頁同一份引擎
  const src = fs.readFileSync('line/worker.js', 'utf8'); ok(src === require('./line/build.js'), 'line/worker.js 與 ask.js 不同步，請執行 node line/build.js');
  const sent = [], hits = [];
  const env = {LINE_SECRET:'s3cret', LINE_TOKEN:'tok', SITE:'https://x.test/site/', ALLOW:'Uok, Cgrp'};
  const RealDate = Date, FD = class extends RealDate{ constructor(...a){ super(...(a.length ? a : [RealDate.parse('2026-12-26T13:30:00+08:00')])); } static now(){ return RealDate.parse('2026-12-26T13:30:00+08:00'); } };
  const ctx = {crypto:crypto.webcrypto, TextEncoder, atob, Uint8Array, URL, Response, Request, Map, Date:FD, console:{log(){}}, module:{exports:{}}, fetch:async (u, o)=>{
    u = String(u); if(u.includes('api.line.me')){ sent.push([o.headers.authorization, JSON.parse(o.body)]); return new Response('{}'); }
    hits.push(u); const f = u.replace(env.SITE, ''); try{ return new Response(JSON.stringify(await load(f))); }catch(e){ return new Response('', {status:404}); } }};
  vm.runInNewContext(src.replace('export default', 'this.W ='), ctx);
  const post = async (events, sig)=>{ const body = JSON.stringify({events}); sent.length = 0;
    return (await ctx.W.fetch(new Request('https://w.test/', {method:'POST', body, headers:{'x-line-signature':sig ?? crypto.createHmac('sha256', env.LINE_SECRET).update(body).digest('base64')}}), env)).status; };
  const ev = (text, source, mention)=>({type:'message', replyToken:'r1', source, message:{type:'text', text, mention}});
  const U = {type:'user', userId:'Uok'}, G = {type:'group', groupId:'Cgrp', userId:'Uother'};
  ok(await post([ev('南澳明天', U)], 'AAAA') === 401 && !sent.length && await post([ev('南澳明天', U)], '%%%') === 401, '簽章不對一律拒絕');
  ok(await post([ev('南澳明天', U)]) === 200 && sent[0][1].messages[0].text.includes('南澳明天大概 10 毫米') && sent[0][0] === 'Bearer tok', '個人對話');
  await post([ev('新竹 明天', U)]); ok(sent[0][1].messages[0].quickReply.items.length === 2 && sent[0][1].messages[0].quickReply.items.every(x=>x.action.label.length <= 20), '同名地點：快速回覆標籤不超過 20 字');
  await post([ev('南澳明天', U)]);
  await post([ev('那後天呢', U)]); ok(sent[0][1].messages[0].text.includes('12/28（一）大概 20 毫米'), 'LINE 也能接著問');
  hits.length = 0; await post([ev('南澳明天', {type:'user', userId:'Uno'})]); ok(sent[0][1].messages[0].text.includes('尚未開放') && sent[0][1].messages[0].text.includes('Uno') && !hits.length, '不在名單的人只看到代碼');
  await post([ev('問題是明天會下雨嗎', G)]); ok(!sent.length, '群組裡的一般聊天不插話');
  await post([ev('問 新竹 明天', G)]); ok(sent.length === 1 && sent[0][1].messages[0].quickReply.items[0].action.text.startsWith('問 '), '群組：「問」開頭');
  await post([ev('@FORMOSA 南澳明天', G, {mentionees:[{index:0, length:8, isSelf:true}]})]); ok(sent[0][1].messages[0].text.includes('南澳明天'), '群組：提及帳號');
  await post([ev('問 南澳明天', {type:'group', groupId:'Cno', userId:'Uok'})]); ok(sent[0][1].messages[0].text.includes('尚未開放'), '群組要另外列入名單');
  await post([{type:'follow', replyToken:'x', source:U}]); ok(!sent.length, '其他事件不處理');
  // 歷史案例、短延時雨量
  { const A = await Q('蘇澳以前最嚴重的是哪一場雨'), B = await Q('光復鄉歷史災情'), C = await Q('宜蘭市1小時下90毫米會怎樣'), D = await Q('宜蘭市下500毫米會怎樣'), x = r=>r.text || r; ok(/鳳凰颱風/.test(x(A)) && /梅姬颱風.*940 毫米/.test(x(A)) && /181\.5 毫米/.test(x(A)) && /樺加沙颱風/.test(x(B)), '以前最嚴重的幾場：每個地方不同'); ok(/在 1 小時內下 90 毫米，淹水範圍大約和 24 小時 350 毫米差不多/.test(x(C)) && /一級淹水警戒值是 1 小時 50 毫米，已經超過/.test(x(C)) && !/小時內下/.test(x(D)) && /24 小時下 500 毫米/.test(x(D)), '1 小時雨量：換算後再回答，並對照當地警戒值'); }
  // 免費方案每次只有 10 毫秒運算時間
  const T0 = process.cpuUsage(); for(let i = 0; i < 40; i++) await Q('哪裡風險最高'); const c = process.cpuUsage(T0); console.log(`風險查詢平均運算 ${((c.user + c.system) / 40e3).toFixed(1)} 毫秒`);
  console.log(`${n - bad}/${n} 通過`); process.exit(bad ? 1 : 0);
})();
