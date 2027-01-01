#!/usr/bin/env node
// 災害潛勢選單、村里風險圖層、FORMOSA 說 面板：直接檢查 index.html 的程式與資料，不開瀏覽器
const fs = require('fs'), s = fs.readFileSync('index.html', 'utf8');
let n = 0, bad = 0; const ok = (c, m)=>{ n++; if(!c){ bad++; console.log('✗', m); } };
const fn = nm=>{ const i = s.indexOf('function ' + nm + '('); let d = 0, k = s.indexOf('){', i) + 1; for(; ; k++){ if(s[k] === '{') d++; if(s[k] === '}' && !--d) return s.slice(i, k + 1); } };
ok(/<button class="b" id="bAsk"/.test(s) && /<section id="ask"/.test(s), '右上角按鈕與對話面板');
ok(!/alert\(|confirm\(/.test(fn('askSend') + fn('_askSay') + fn('renderHazLayer')), '不跳警示視窗');
ok(/textContent = text/.test(fn('_askSay')) && !/innerHTML/.test(fn('_askSay')), '回答一律當純文字顯示');
ok(/eval\(|new Function/.test(fs.readFileSync('ask.js', 'utf8')) === false, 'ask.js 不用 eval（CSP）');
ok(/AskFormosa\.score\(/.test(fn('_riskScore')), '地圖與助理用同一支風險公式');
ok(/'0'/.test(fn('_riskScore')) && /haz-risk/.test(s) && /if\(_haz\.risk \|\| _haz\.flood\) return/.test(fn('_townFill')), '顯示村里風險、淹水潛勢時雨量著色讓開');
ok(/_haz\.geo/.test(fn('renderDebrisLayer')) && /G\.la/.test(fn('renderLandslideLayer')) && /G\.lp/.test(fn('renderLandslideLayer')), '警戒圖層的影響範圍改讀 impact_geo.json');
ok(!/_debrisGeo\.affect\b(?!\s*\|\|\s*\{\};\s*\/\/舊)/.test(fn('renderDebrisLayer')), '不再使用縮成一點的舊多邊形');
// 選單標籤 ↔ 圖層。預測時段（ahead.js）另有 test_ahead.js，這裡用替身
const AH = global.Ahead = {S:{d:{f:{}}}, label:()=>'未來 72 小時', html:()=>'<i>預測時段</i>', key:()=>'', flood:k=>AH.S.d.f[k] || [-1, -1], cap:()=>-1, mm:k=>AH.S.d && AH.S.d.q && AH.S.d.q[k] || null}; global.TMAP = {}; global._loadJsonOnce = async f=>JSON.parse(fs.readFileSync(f, 'utf8')); const FRC = global.FR = require('./rain-core.js');
// 雨量情境（rain.js）的替身：只用情境與面積，畫面另由 test_rain_ui.js 檢查
const mkRain = v=>{ const c = /^(\d+)h(\d+)$/.exec(v || ''), T = {t:{甲:{24:[[1], [1], [1]]}}}; return {src:()=>/^f/.test(v || '') ? 'f' : /^k/.test(v || '') ? 'k' : c ? 'c' : '', cas:()=>/^k/.test(v || ''), lab:()=>c ? `${c[1]} 小時 ${(+c[2]).toLocaleString()} 毫米` : '未來 72 小時', fc:()=>/^f/.test(v || ''), custom:()=>!!c, cur:()=>c ? {h:+c[1], mm:+c[2]} : {h:24, mm:500}, name:(h, m)=>`${h} 小時 ${m.toLocaleString()} 毫米`, kind:(h, m)=>m > FRC.OFF[h] ? '依地形推估' : '水利署模擬', TR:T, area:k=>{ const q = AH.mm(k); return q && q[24][1] >= 200 ? 2 : 0; }, site:w=>FRC.cls(FRC.codes(w, 24), FRC.lvl(24, c ? +c[2] : 500))}; };
const mk = haz=>{ global.Rain = mkRain(haz.flood); return new Function('_haz', 'showDebris', 'showLandslide', 'showDisaster', s.match(/const HAZ_POLY = [\s\S]*?const RISK_PAL[^\n]*\n/)[0] + s.match(/const HAZ_SWCB = [^\n]*\n/)[0] + s.match(/const SL_LV = [^\n]*\n/)[0] + fn('_floodLegend') + 'const window = {}, map = {getZoom:()=>8}, _ddO = {};' + fn('_ddG') + fn('_hazSwatch') + fn('_hazMenuHtml') + fn('_hazLegendHtml') + '; const _hazAny = ()=>true; return [_hazMenuHtml(), _hazLegendHtml(), HAZ_POLY, HAZ_TILE, RISK_PAL, SL_LV];')(haz, true, false, false); };
const m = mk({on:{df:true, sens:true}, flood:'24h500', risk:''}), m2 = mk({on:{}, flood:'', risk:'a', geo:{df:{}, ws:{}}});
['土石流提醒', '大規模崩塌提醒', '二次災害高風險區', '土石流影響範圍', '大規模崩塌影響範圍', '山崩與地滑地質敏感區', '順向坡', '依預測時段', '平時（暴露度 × 脆弱度）'].forEach(t=>ok(m[0].includes(t), '選單缺「' + t + '」'));
const sec = m[0].slice(m[0].indexOf('水保署'), m[0].indexOf('坡地地質潛勢'));
ok(['土石流提醒', '大規模崩塌提醒', '二次災害高風險區', '土石流影響範圍'].every(t=>sec.includes(t)), '提醒、二次災害與影響範圍都在「水保署」分類下');
ok(['bDebris', 'bLandslide', 'bDisaster'].every(b=>new RegExp('id="' + b + '"[^>]*display:none').test(s)), '原本三顆按鈕已收進選單');
ok(m[1].includes('土石流影響範圍') && m[1].includes('24 小時 500 毫米') && m2[1].includes('未來 72 小時'), '圖例');
ok((m2[0].match(/（圖資建立中）/g) || []).length === 2 && (mk({on:{}, flood:'', risk:'', noGeo:true})[0].match(/（圖資建立中）/g) || []).length === 4, '沒有圖資的項目要在選單上直接寫明，不讓人勾了沒反應');
// 四種坡地範圍要分得出來：土石流與大崩色相不同；影響範圍實線填滿、集水區與潛勢區虛線
{ const Z = m[2], hue = h=>{ const [r, g, b] = [1, 3, 5].map(i=>parseInt(h.slice(i, i + 2), 16) / 255), M = Math.max(r, g, b), d = M - Math.min(r, g, b); return 60 * (M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4); }, gap = Math.abs(hue(Z.df[1]) - hue(Z.la[1]));
  ok(Math.min(gap, 360 - gap) > 90 && Z.df[1] === Z.ws[1] && Z.la[1] === Z.lp[1], '同一種災害同色相，兩種災害色相差 90 度以上');
  ok(['df', 'la'].every(k=>Z[k][2] >= .8 && !Z[k][4]) && ['ws', 'lp'].every(k=>Z[k][2] <= .12 && Z[k][4]), '影響範圍填滿、來源區只畫虛線外框'); }
{ const L = m[5], lum = h=>[1, 3, 5].reduce((a, i, n)=>a + parseInt(h.slice(i, i + 2), 16) * [.2126, .7152, .0722][n], 0); ok(L.length === 4 && ['df', 'la'].every(k=>L.every((x, i)=>!i || lum(x[2][k]) < lum(L[i - 1][2][k]) - 15)), '影響範圍的顏色：占警戒值愈多愈深'); ok(L.every(x=>{ const [a, b] = ['df', 'la'].map(k=>[1, 3, 5].map(i=>parseInt(x[2][k].slice(i, i + 2), 16))); return a[0] > a[2] && b[2] > b[1]; }), '每一級都分得出土石流（橘）和大規模崩塌（紫）'); }
ok(m[1].includes('stroke-dasharray') === false && mk({on:{ws:true}, flood:'', risk:''})[1].includes('stroke-dasharray'), '圖例的樣本與地圖畫法相同');
// 淹水：藍色五級、由淺到深、右下角色條，地圖上不留文字
const FP = new Function(s.match(/const FLOOD_PAL = [^\n]*/)[0] + '\nreturn FLOOD_PAL;')(), blue = h=>{ const [r, g, b] = [1, 3, 5].map(i=>parseInt(h.slice(i, i + 2), 16)); return b > g && g > r; };
ok(FP.length === 5 && FP.every(x=>blue(x[1])) && /淹水深度（公尺）/.test(fn('renderLegend')) && /FLOOD_PAL/.test(fn('renderLegend')), '淹水深度改用藍色色條');
// 淹水潛勢：任意雨量都用自己的圖資（flood/r*.bin），顏色 ↔ 級別對得回來
{ ok([24, 12, 6].every(h=>fs.existsSync(`flood/r${h}.bin`)) && !/HAZ_FLOOD|FLOOD_NAME|_floodPack/.test(s), '三種延時都有圖資，固定四種情境的舊選單已移除');
  ok(!/FLOOD_WMS|floodBlue|maps\.wra\.gov\.tw/.test(s), '不再依賴水利署的圖磚服務與濾鏡'); ok(/<details class="dd-d" open[^>]*><summary>水保署：提醒與影響範圍<b>\d<\/b>/.test(m[0]) && !/undefined/.test(m[0] + m[1]), '有勾選的分組自己展開，並標出開了幾項');
  const pal = fs.readFileSync('flood_pack.py', 'utf8').match(/PAL = \[([^\]]+)\]/)[1].match(/[0-9a-f]{6}/g); ok(pal.join() === FP.map(x=>x[1].slice(1)).join(), '圖磚顏色與色條、判讀深度用的顏色相同');
  const d = v=>{ global.Rain = mkRain(v); return new Function('FLOOD_PAL', '_haz', `${s.match(/const _depthTxt = [^\n]+/)[0]}\n${s.match(/const _flTxt = [^\n]+/)[0]}; return [_depthTxt, _flTxt];`)(FP, {flood:v}); }, w = '69CG-----------';
  ok(d('24h800')[0](5) === '3 公尺以上' && d('24h800')[0](1) === '0.3–0.5 公尺' && d('24h800')[1](w) === '24 小時下 350 毫米開始淹 0.3 公尺；24 小時 800 毫米會淹 1–2 公尺' && d('24h300')[1](w) === '24 小時下 350 毫米開始淹 0.3 公尺' && d('')[1](w) === '24 小時下 350 毫米開始淹 0.3 公尺' && d('24h800')[1]('') === '', d('24h800')[1](w)); }
{ const mk2 = (q, v = 'fch')=>{ global.Rain = mkRain(v); AH.S.d = q && {f:{}, q}; const r = new Function('window', '_haz', fn('_floodLegend') + '; return _floodLegend();')({}, {flood:v}); AH.S.d = {f:{}}; return r; };
  ok(/1 個鄉鎮市區/.test(mk2({甲:{24:[100, 380]}})) && /還不到會淹水的雨量/.test(mk2({甲:{24:[20, 60]}})) && /更新後/.test(mk2(null)) && /24 小時 1,200 毫米（依地形推估）/.test(mk2({}, '24h1200')), '依預報顯示：有達到、都沒達到、還沒有資料；自訂雨量寫清楚是模擬還是推估'); }
// 道路預警：級別、可能達到的級別
{ const R = new Function('window', '_tpeMs', 'Date', `const RR_LV = ['', '預警', '警戒', '行動'];${s.match(/const _roadNow = [^\n]+/)[0]}\n${fn('_rrMon')};return _rrMon;`);
  const at = '2026-09-01T06:00', ms = Date.UTC(2026, 7, 31, 22), N = {road:{at, mon:{'臺7線|一級監控路段':{lv:1, p:[120, 80, 40], f:[[120, 130, 150, 0, 0], [80, 95, 110, null, 5], [40, 50, 60, null, null]]}}}};
  const f = R({FORMOSA_NOW:N}, ()=>ms, {now:()=>ms + 36e5}), g = R({FORMOSA_NOW:N}, ()=>ms, {now:()=>ms + 9 * 36e5});
  ok(f({n:'臺7線', lv:'一級監控路段'}).slice(0, 2).join() === '1,2', '目前達預警、72 小時內可能到警戒'); ok(g({n:'臺7線', lv:'一級監控路段'})[2] === null, '資料太舊就不顯示'); ok(f({n:'臺8線', lv:'一級監控路段'})[2] === null, '沒有門檻的路段不判斷'); }
{ const o = new Function(`${s.match(/const _roadOdds = [^\n]+/)[0]}; return _roadOdds;`)(); ok(o(1, 4) === '很少' && o(33, 52) === '三到五成' && o(91, 100) === '九成以上' && o(6, 38) === '四成以下' && !/undefined|零/.test([[0, 12], [4, 18], [13, 19], [23, 39], [46, 57], [75, 86], [75, 100]].map(x=>o(...x)).join()), '比例說成幾成'); }
// 提示框：不超出畫面、可點選固定
ok(/L\.Tooltip\.prototype\._setPosition/.test(s) && /_pinTip/.test(s) && /max-width:min\(340px/.test(s), '提示框自動換行、夾在畫面內、可點選固定');
const lum = h=>{ const [r, g, b] = [1, 3, 5].map(i=>parseInt(h.slice(i, i + 2), 16)); return .3 * r + .59 * g + .11 * b; };
ok(m[4].every((c, i)=>!i || lum(c) < lum(m[4][i - 1]) - 15), '風險色階由淺到深');
// 省道落石坍方：縣市機率區間、路段在縣市內的順序；清單與後端不是同一版時不顯示；沒有「容易」這類名稱
{ const line = nm=>s.match(new RegExp('const ' + nm + ' = [^\\n]+'))[0];
  const M = (segv, prob)=>new Function('_roadNow', '_rr', `${line('PB_TX')}\n${line('_pbCls')}\n${fn('_rrSeg')}; return [_rrSeg, PB_TX, PB_COL, _pbCls];`)(()=>({segv, prob, peak:{南投縣:1}, rank:[2, 1]}), {segv:'v1', data:{seg:[{tw:'南投縣信義鄉'}, {tw:'花蓮縣秀林鄉'}]}, cnt:{南投縣:48}});
  const [g, tx, col, k] = M('v1', {南投縣:[5, 72, 40]}); const v = g(0);
  ok(v.c === 3 && v.d === 1 && v.k === 2 && v.n === 48 && g(1) === null && M('v2', {南投縣:[5, 72, 40]})[0](0) === null, JSON.stringify(v));
  ok([0, 9, 10, 39, 40, 69, 70, 100].map(k).join('') === '00112233' && tx.length === 4 && new Set(col).size === 4, '切點 10、40、70');
  const lum = h=>[1, 3, 5].reduce((a, i, n)=>a + parseInt(h.slice(i, i + 2), 16) * [.2126, .7152, .0722][n], 0); ok(col.map(lum).every((x, i, a)=>!i || x < a[i - 1]), '機率愈高顏色愈深');
  ok(!/很容易|要留意落石|RS_LV/.test(s) && !/很容易/.test(fs.readFileSync('ask.js', 'utf8')), '不再使用容易、很容易的說法'); }
// 整備量能：顏色代表哪一項、實心空心代表狀態；沒有資料要標問號；文字寫實際結果
{ const from = s.indexOf('const CP_IT = {'), to = s.indexOf('async function _cpLoad(){'), D = JSON.parse(fs.readFileSync('capacity.json', 'utf8'));
  const M = (NOW, sc)=>new Function('window', 'D', 'Rain', 'Drill', s.slice(from, to) + '; _cp.data = D; return {IT:CP_IT, K:CP_K, st:_cpSt, tx:_cpTxt, bd:_cpBadge, ix:_cpIdx};')({FORMOSA_NOW:NOW, Drill:sc !== 'f'}, D, {custom:()=>sc !== 'f', cur:()=>({h:24, mm:500}), name:(h, x)=>`${h} 小時 ${x} 毫米`}, {idx:()=>sc});
  const a = M(null, 3), k = '新北市烏來區';
  ok(new Set(a.K.map(x=>a.IT[x][1])).size === 5 && new Set(a.K.map(x=>a.IT[x][2])).size === 5 && !a.K.some(x=>/^#(0|1|2)[0-9a-f](7|8|9|a|b)[0-9a-f]4/.test(a.IT[x][1])), '五項各有自己的顏色與圖示，不用綠色');
  ok(a.bd('life', 2).includes('fill="#2b7fd9" stroke="#fff"') && a.bd('life', 1).includes('fill="#fff" stroke="#2b7fd9"') && a.bd('life', 9).includes('>?</text>') && !a.bd('life', 0).includes('#2b7fd9'), '實心低於標準、空心要確認、問號沒有資料、達標灰色');
  ok(/存量不足 1 天（水先用完），標準是 10 天/.test(a.tx('stock', k)) && /都沒有替代道路/.test(a.tx('road', k)) && /沒有數量資料；易成孤島地區照標準要備 25,788 人份（14 天）/.test(a.tx('stock', '嘉義縣阿里山鄉')), a.tx('stock', k));
  AH.cap = x=>x === k ? 0 : -1; const b = M(null, 'f'); ok(b.st(k)[3] === 2 && b.st('嘉義縣民雄鄉').every(x=>x === 0) && b.tx('shelter', '嘉義縣民雄鄉') === '未來 72 小時的雨量，這裡沒有受影響', '依預報：預報到不了的不標');
  ok(D.t && Object.keys(D.t).every(t=>a.K.every(q=>{ const x = a.tx(q, t); return x && !/undefined|NaN|null/.test(x); })), '每個鄉鎮市區每一項都有說明'); }
// 物資用幾人份，不用日份
{ const n1 = new Function(`${s.match(/const _needTxt = [^\n]+/)[0]}; return _needTxt;`)();
  ok(n1({need:[2940, 10]}) === '食物、水各 2,940 人份（10 天）' && n1({}) === '' && s.includes('1 人份＝1 個人 1 餐，一天 3 餐') && !/1 人份.{0,8}1 天[：吃]/.test(s + fs.readFileSync('ask.js', 'utf8')) && !/日份/.test(s), '物資用幾人份表示'); }
ok(['df', 'la', 'lp', 'ws'].every(k=>m[2][k]), '四種影響範圍');
// 點在多邊形內
const inR = new Function(s.match(/const _inRing = [^\n]*/)[0] + 'return _inRing;')(); ok(inR(.5, .5, [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]) && !inR(1.5, .5, [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]), '提示框的位置判定');
console.log(`${n - bad}/${n} 通過`); process.exit(bad ? 1 : 0);
