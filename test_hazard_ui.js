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
// 選單標籤 ↔ 圖層
const mk = haz=>new Function('_haz', 'showDebris', 'showLandslide', 'showDisaster', s.match(/const HAZ_POLY = [\s\S]*?const RISK_PAL[^\n]*\n/)[0] + s.match(/const HAZ_SWCB = [^\n]*\n/)[0] + fn('_hazSwatch') + fn('_hazMenuHtml') + fn('_hazLegendHtml') + '; const _hazAny = ()=>true; return [_hazMenuHtml(), _hazLegendHtml(), HAZ_POLY, HAZ_TILE, RISK_PAL];')(haz, true, false, false);
const m = mk({on:{df:true, sens:true}, flood:'500', risk:''}), m2 = mk({on:{}, flood:'', risk:'72h', geo:{df:{}, ws:{}}});
['土石流警戒', '大規模崩塌警戒', '二次災害高風險區', '土石流影響範圍', '大規模崩塌影響範圍', '山崩與地滑地質敏感區', '順向坡', '500 毫米', '未來 72 小時'].forEach(t=>ok(m[0].includes(t), '選單缺「' + t + '」'));
const sec = m[0].slice(m[0].indexOf('水保署'), m[0].indexOf('坡地地質潛勢'));
ok(['土石流警戒', '大規模崩塌警戒', '二次災害高風險區', '土石流影響範圍'].every(t=>sec.includes(t)), '警戒、二次災害與影響範圍都在「水保署」分類下');
ok(['bDebris', 'bLandslide', 'bDisaster'].every(b=>new RegExp('id="' + b + '"[^>]*display:none').test(s)), '原本三顆按鈕已收進選單');
ok(m[1].includes('土石流影響範圍') && m[1].includes('500 毫米') && m2[1].includes('未來 72 小時'), '圖例');
ok((m2[0].match(/（圖資建立中）/g) || []).length === 2 && (mk({on:{}, flood:'', risk:'', noGeo:true})[0].match(/（圖資建立中）/g) || []).length === 4, '沒有圖資的項目要在選單上直接寫明，不讓人勾了沒反應');
// 四種坡地範圍要分得出來：土石流與大崩色相不同；影響範圍實線填滿、集水區與潛勢區虛線
{ const Z = m[2], hue = h=>{ const [r, g, b] = [1, 3, 5].map(i=>parseInt(h.slice(i, i + 2), 16) / 255), M = Math.max(r, g, b), d = M - Math.min(r, g, b); return 60 * (M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4); }, gap = Math.abs(hue(Z.df[1]) - hue(Z.la[1]));
  ok(Math.min(gap, 360 - gap) > 90 && Z.df[1] === Z.ws[1] && Z.la[1] === Z.lp[1], '同一種災害同色相，兩種災害色相差 90 度以上');
  ok(['df', 'la'].every(k=>Z[k][2] >= .8 && !Z[k][4]) && ['ws', 'lp'].every(k=>Z[k][2] <= .12 && Z[k][4]), '影響範圍填滿、來源區只畫虛線外框'); }
ok(m[1].includes('stroke-dasharray') === false && mk({on:{ws:true}, flood:'', risk:''})[1].includes('stroke-dasharray'), '圖例的樣本與地圖畫法相同');
// 淹水：藍色五級、由淺到深、右下角色條，地圖上不留文字
const FP = new Function(s.match(/const FLOOD_PAL = [^\n]*/)[0] + '\nreturn FLOOD_PAL;')(), blue = h=>{ const [r, g, b] = [1, 3, 5].map(i=>parseInt(h.slice(i, i + 2), 16)); return b > g && g > r; };
ok(FP.length === 5 && FP.every(x=>blue(x[1])) && /淹水深度（公尺）/.test(fn('renderLegend')) && /FLOOD_PAL/.test(fn('renderLegend')), '淹水深度改用藍色色條');
{ const M = [...'20 0 -20 0 -12.4'.split(' ').map(Number)], a = (r, g, b)=>M[0] * r + M[2] * b + M[4]; ok(fn('_floodFilter').includes('20 0 -20 0 -12.4') && [[254, 246, 4], [254, 191, 8], [251, 120, 0], [252, 2, 0], [177, 2, 3]].every(c=>a(...c.map(x=>x / 255)) > .5) && a(0, 0, 0) < 0 && a(1, 1, 1) < 0, '濾鏡保留官方五級、去掉黑白文字'); }
{ const lv = new Function('return ' + fn('_floodFilter').match(/const lv = (i=>[^;]*);/)[1])(), at = (r, g)=>lv(Math.min(19, Math.floor((r + g) / 2 / 255 * 20))); ok([[254, 246], [254, 191], [251, 120], [252, 2], [177, 2]].map(c=>at(...c)).join() === '0,1,2,3,4', '官方配色 → 深度級別'); }
ok(/L\.tileLayer\.wms\(FLOOD_WMS/.test(fn('_floodLayer')) && !/imageOverlay/.test(fn('_floodLayer')) && /_try=/.test(fn('_floodLayer')) && /載入中/.test(fn('_floodLayer')) && /\.flood-img img\{filter:url\(#floodBlue\)\}/.test(s), '淹水圖要切磚、失敗重試、載入中要有提示；不可改回整個畫面要一張大圖（水利署會逾時）');
ok(/in2="SourceAlpha" operator="in"/.test(fn('_floodFilter')) && /operator="dilate" radius="[6-9]"/.test(fn('_floodFilter')), '深度文字去掉後要用周圍的深度補滿，而且只補在原圖有畫東西的地方（否則會出現文字形狀的破洞）');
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
ok(['df', 'la', 'lp', 'ws'].every(k=>m[2][k]), '四種影響範圍');
// 點在多邊形內
const inR = new Function(s.match(/const _inRing = [^\n]*/)[0] + 'return _inRing;')(); ok(inR(.5, .5, [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]) && !inR(1.5, .5, [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]), '提示框的位置判定');
console.log(`${n - bad}/${n} 通過`); process.exit(bad ? 1 : 0);
