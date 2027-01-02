// FORMOSA 說：聽得懂各種問法（ask.js），並依問題決定要不要圖、要哪一種圖（feats.js 的 plan）
// 執行：node test_chart_choice.js（不需要瀏覽器）。問題分類依 Amar, Eagan & Stasko 2005；圖的選擇依 Saket et al. 2019、Vessey 1991
const fs = require('fs'), vm = require('vm'); let n = 0, bad = 0; const ok = (c, m)=>{ n++; if(!c){ bad++; console.log('✗', m); } };
const A = require('./ask.js'), C = {}, load = async f=>C[f] || (C[f] = JSON.parse(fs.readFileSync(f.replace(/^.*\/live\//, 'live/'), 'utf8'))), W = {window:{}, document:{getElementById:()=>null}, console}; vm.runInNewContext(fs.readFileSync('feats.js', 'utf8'), W); const F = W.window.Feats;
//  問題 → [主題, 圖（空＝只用文字）]；圖用字首比對
const Q = [
  ['蘇澳和羅東明天哪個雨比較大', 'cmp', ['rows']], ['臺中和高雄比較哪裡熱', 'cmp', ['rows']], ['信義和大安哪個雨大', 'cmp', ['rows']], ['宜蘭縣這週哪一天雨最多', 'peak', ['rows']], ['蘇澳雨什麼時候下最大', 'peak', ['rows']], ['哪些地方雨超過20毫米', 'over', null], ['哪些地方ETR2%超過50%', 'over', null],
  ['屏東風大不大', 'wind', ['rows']], ['明天臺東幾度', 'temp', ['rows']], ['花蓮浪高多少', 'wave', ['rows']], ['蘇澳明天幾度', 'temp', ['temp']], ['蘇澳今天下午幾度', 'temp', ['temph']],
  ['蘇澳明天會下雨嗎', 'rain', ['daily']], ['蘇澳今天下午會下雨嗎', 'rain', ['hyeto']], ['接下來一週臺北天氣怎麼樣', 'rain', ['county']], ['花蓮秀林未來三天累積雨量趨勢', 'rain', ['daily']], ['不要圖，直接跟我說蘇澳明天雨量', 'rain', []], ['畫蘇澳的雨量圖給我', 'rain', ['daily']],
  ['五結鄉下500毫米會淹多深', 'flood', ['curve']], ['五結哪裡會淹水', 'flood', ['map:fl']], ['蘇澳下多少雨會淹水', 'flood', ['curve']], ['羅東會不會淹水', 'flood', ['map:fl']], ['蘇澳有幾個里會受土石流影響', 'vill', ['slope']],
  ['信義鄉還差多少雨到警戒', 'margin', ['margin']], ['南投信義鄉土石流安全嗎', 'alert', ['margin', 'map:sl']], ['現在全臺有土石流警戒嗎', 'alert', []], ['蘇澳收容所在哪', 'shelter', ['map:df']], ['蘇澳收容所夠不夠', 'cap', ['cap']], ['蘇澳有哪些超市', 'supply', null],
  ['現在有什麼特報', 'warn', []], ['有颱風嗎', 'ty', []], ['謝謝', 'talk', []], ['停班停課標準是什麼', 'know', []], ['為什麼你說明天雨會變小', 'why', []], ['你準不準', 'ver', []], ['台九線能走嗎', 'road', []], ['太平山這週末適合去嗎', 'go', ['hyeto']], ['上次蘇澳下最多雨是什麼時候', 'case', ['rec']],
  ['家裡會進水嗎', 'flood', null], ['山坡會不會垮下來', 'alert', null], ['回家的路通不通', 'road', null], ['要穿外套嗎', 'temp', null], ['我晚餐要吃什麼', 'help', []]];
(async()=>{
  const NUM = /(毫米|度|級|公尺|%)/; for(const [q, t, figs] of Q){ const r = await A.ask(q, load, null), p = F.plan(q, r, r.place); ok(r.topic === t, `「${q}」聽成 ${r.topic}，應該是 ${t}`); if(figs) ok(p.figs.length === figs.length && figs.every((k, i)=>p.figs[i].startsWith(k)), `「${q}」附的圖是 ${p.figs.join('、') || '沒有'}，應該是 ${figs.join('、') || '沒有'}`); ok(p.figs.length <= 3, '一次最多三張'); if(r.rows) ok(r.rows.L.length && r.rows.L.every(x=>x.n && x.t && isFinite(x.v)) && r.rows.L.slice(0, 2).every(x=>r.text.includes(x.t.replace(/（.*$/, '').replace(/^最[高多] /, ''))), `「${q}」圖上的數字要和文字一樣`); ok(!/undefined|NaN|null/.test(r.text), `「${q}」${r.text.slice(0, 60)}`); }
  //  接著問、反問
  let r = await A.ask('臺中中和區雨量', load, null); ok(r.topic !== 'cmp', '沒有在比較就不當成比較'); r = await A.ask('那哪一天雨最大', load, {c:'宜蘭縣', t:'蘇澳鎮', topic:'rain'}); ok(r.topic === 'peak' && r.place.t === '蘇澳鎮', '接著問同一個地方的哪一天'); r = await A.ask('山上會不會有事', load, null); ok(!(r.place && r.place.t === '山上區'), '「山上」不是臺南山上區'); r = await A.ask('臺南山上區雨量', load, null); ok(r.place && r.place.t === '山上區', '寫明臺南山上區就是山上區');
  ok(F.plan('蘇澳明天雨量', {topic:'rain', place:{c:'宜蘭縣', t:'蘇澳鎮'}}, {c:'宜蘭縣', t:'蘇澳鎮'}).more.length > 0, '沒有附的圖可以按「更多圖表」');
  console.log(bad ? `${bad}/${n} 項失敗` : `通過 ${n} 項`); process.exit(bad ? 1 : 0);
})();
