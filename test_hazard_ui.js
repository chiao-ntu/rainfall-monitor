#!/usr/bin/env node
// 災害潛勢選單、村里風險圖層、問 FORMOSA 面板：直接檢查 index.html 的程式與資料，不開瀏覽器
const fs = require('fs'), s = fs.readFileSync('index.html', 'utf8');
let n = 0, bad = 0; const ok = (c, m)=>{ n++; if(!c){ bad++; console.log('✗', m); } };
const fn = nm=>{ const i = s.indexOf('function ' + nm + '('); let d = 0, k = s.indexOf('){', i) + 1; for(; ; k++){ if(s[k] === '{') d++; if(s[k] === '}' && !--d) return s.slice(i, k + 1); } };
ok(/<button class="b" id="bAsk"/.test(s) && /<section id="ask"/.test(s), '右上角按鈕與對話面板');
ok(!/alert\(|confirm\(/.test(fn('askSend') + fn('_askSay') + fn('renderHazLayer')), '不跳警示視窗');
ok(/textContent = text/.test(fn('_askSay')) && !/innerHTML/.test(fn('_askSay')), '回答一律當純文字顯示');
ok(/eval\(|new Function/.test(fs.readFileSync('ask.js', 'utf8')) === false, 'ask.js 不用 eval（CSP）');
ok(/AskFormosa\.score\(/.test(fn('_riskScore')), '地圖與助理用同一支風險公式');
ok(/'0'/.test(fn('_riskScore')) && /haz-risk/.test(s) && /if\(_haz\.risk\) return/.test(fn('_townFill')), '顯示村里風險時雨量著色讓開');
ok(/_haz\.geo/.test(fn('renderDebrisLayer')) && /G\.la/.test(fn('renderLandslideLayer')) && /G\.lp/.test(fn('renderLandslideLayer')), '警戒圖層的影響範圍改讀 impact_geo.json');
ok(!/_debrisGeo\.affect\b(?!\s*\|\|\s*\{\};\s*\/\/舊)/.test(fn('renderDebrisLayer')), '不再使用縮成一點的舊多邊形');
// 選單標籤 ↔ 圖層
const m = new Function('_haz', s.match(/const HAZ_POLY = [\s\S]*?const RISK_PAL[^\n]*\n/)[0] + fn('_hazMenuHtml') + fn('_hazLegendHtml') + '; const _hazAny = ()=>true; return [_hazMenuHtml(), _hazLegendHtml(), HAZ_POLY, HAZ_TILE, RISK_PAL];')({on:{df:true, sens:true}, flood:'500', risk:'72h'});
['土石流影響範圍', '大規模崩塌影響範圍', '山崩與地滑地質敏感區', '順向坡', '500 毫米', '未來 72 小時'].forEach(t=>ok(m[0].includes(t), '選單缺「' + t + '」'));
ok(m[1].includes('土石流影響範圍') && m[1].includes('500 毫米') && m[1].includes('未來 72 小時'), '圖例');
const lum = h=>{ const [r, g, b] = [1, 3, 5].map(i=>parseInt(h.slice(i, i + 2), 16)); return .3 * r + .59 * g + .11 * b; };
ok(m[4].every((c, i)=>!i || lum(c) < lum(m[4][i - 1]) - 15), '風險色階由淺到深');
ok(['df', 'la', 'lp', 'ws'].every(k=>m[2][k]), '四種影響範圍');
// 點在多邊形內
const inR = new Function(s.match(/const _inRing = [^\n]*/)[0] + 'return _inRing;')(); ok(inR(.5, .5, [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]) && !inR(1.5, .5, [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]), '提示框的位置判定');
console.log(`${n - bad}/${n} 通過`); process.exit(bad ? 1 : 0);
