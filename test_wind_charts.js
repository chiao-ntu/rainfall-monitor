#!/usr/bin/env node
// 風力／氣溫／浪高圖的天數與點位，以及全站平滑曲線（直接取 index.html、verify.html 裡的函式來測，不開瀏覽器）
const fs = require('fs'), src = fs.readFileSync('index.html', 'utf8'), ver = fs.readFileSync('verify.html', 'utf8');
let bad = 0; const ok = (c, m)=>{ console.log((c ? '  OK  ' : '  !!  ') + m); if(!c) bad++; };
const fn = (s, n)=>{ const i = s.indexOf('function ' + n + '('); if(i < 0) throw new Error('找不到 ' + n); let d = 0, j = s.indexOf('){', i) + 1; for(let k = j; ; k++){ if(s[k] === '{') d++; if(s[k] === '}' && !--d) return s.slice(i, k + 1); } };
const H = 3600e3, now = Date.now(), day0 = (()=>{ const d = new Date(); d.setHours(0,0,0,0); return d.getTime(); })();
const code = ['_monoTangents', '_curvePath', '_curvePts', '_strokeNullableSeries', '_windSeries', '_hourlyPts', '_dayPts', '_envHistPts', '_tempSeries'].map(n=>fn(src, n)).join('\n')
  + "\nconst _day0 = ()=>{ const d = new Date(); d.setHours(0,0,0,0); return d.getTime(); }; const _dayAhead = pts => pts.filter(p=>p.ms >= _day0()).length;";
const iso = ms => new Date(ms + 8*H).toISOString().slice(0, 19) + '+08:00', hk = ms => iso(ms).slice(0, 13);
const start = Math.floor(now / (3*H)) * 3*H, seg = [], tmp = [], hist = {}, env = {};
for(let h = 0; h < 96; h += 3){ seg.push({start: iso(start + h*H), end: iso(start + (h+3)*H), ws: 5, bf: 3 + (h / 3) % 4, wd: 45, res: 3}); tmp.push({start: iso(start + h*H), t: 20, tmax: null, tmin: null, res: 3}); }
for(let h = 96; h < 168; h += 12){ seg.push({start: iso(start + h*H), end: iso(start + (h+12)*H), ws: 9, bf: 5, res: 12}); tmp.push({start: iso(start + h*H), t: 18, tmax: 27, tmin: 12, res: 12}); }
for(let h = 72; h > 0; h--){ hist[hk(now - h*H)] = {'甲縣乙鄉': {ws: 4, bf: 3}}; env[hk(now - h*H)] = {'甲縣乙鄉': {t: 19}}; }
const window = {WIND_FCST: {'甲縣': {'乙鄉': seg}}, WIND_HIST: hist, TEMP_FCST: {'甲縣': {'乙鄉': tmp}}, ENV_HIST: env, GUST_FCST: {}}, t = {county: '甲縣', township: '乙鄉'};
const G = new Function('window', 'windKind', '_wsToBf', '_gustFactor', code + '\nreturn {_monoTangents,_curvePath,_curvePts,_strokeNullableSeries,_windSeries,_hourlyPts,_dayPts,_tempSeries,_day0,_dayAhead};')(window, 'mean', w=>Math.round(w / 2), ()=>1.4);

console.log('── 逐時圖 ──');
const hr = G._hourlyPts(G._windSeries(t)), fut = hr.filter(p=>!p.past);
ok(Math.max(...hr.map(p=>p.ms)) <= now + 72*H && Math.max(...hr.map(p=>p.ms)) > now + 68*H, '未來剛好 3 天');
ok(fut.every(p=>p.res === 3 && p.key) && fut.slice(1).every((p, i)=>p.ms - fut[i].ms === 3*H), '只放逐 3 小時的官方點，不混入逐 12 小時的週預報');
const pa = hr.filter(p=>p.past); ok(pa[0].ms < now - 46*H && pa[pa.length-1].ms > now - 3*H && pa.every(p=>!p.key), '過去 2 天只畫線、不畫點');
const st = [3,3,3,5,5,5,4,4,4,4,4,4,4,4,2,2,2].map((bf, i)=>({ms: now - (20 - i)*H, bf, past: true})), sq = G._hourlyPts(st);
ok(sq.map(p=>p.bf).join() === '3,5,4,4,2' && sq[0].ms === st[0].ms && sq[4].ms === st[16].ms && sq.slice(1).every((p, i)=>p.ms > sq[i].ms), '連續重複的值收成一點，不畫成階梯；頭尾時間不變');
console.log('── 逐日圖 ──');
const dy = G._dayPts(G._windSeries(t, null, G._day0() - 48*H)), dd = dy.map(p=>(p.ms - 12*H - day0) / (24*H));
const lastDay = Math.floor((Date.parse(seg[seg.length-1].start) - day0) / (24*H));
ok(dd.every((d, i)=>d === i - 2) && dd[dd.length-1] === lastDay && G._dayAhead(dy) === lastDay + 1, `一天一點：過去 2 天＋未來 ${lastDay + 1} 天，資料有多長畫多長`);
ok(dy.every(p=>new Date(p.ms).getHours() === 12), '點放在當天中午');
const td = G._dayPts(G._tempSeries(t, G._day0() - 48*H)); ok(td[td.length-1].bf === 27 && td[2].bf <= 20, '氣溫逐日：第 4 天以後用官方最高溫，不是平均溫');
ok(!/未來7天|（7天）/.test(src.slice(src.indexOf('function drawWindDayChart'), src.indexOf('function drawAllWindCharts') + 400)), '天數由資料算出，不寫死');

const bfF = new Function(src.match(/const BF_MS = [^;]+;/)[0] + fn(src, '_bfFine') + 'return _bfFine;')();
ok([[5.5, 4], [7.9, 4], [8, 5], [11, 6], [70, 17], [0, 0]].every(([ws, bf])=>Math.floor(bfF({ws, bf}).bf) === bf) && bfF({ws: 7.9, bf: 4}).bf > bfF({ws: 5.6, bf: 4}).bf + .8 && bfF({ws: null, bf: 3}).bf === 3, '帶小數的風級：整數部分永遠等於官方風級，色帶不會錯');
console.log('── 平滑曲線 ──');
const seg6 = new Function(fn(src, '_segCurve') + 'return _segCurve;')(); let sgBad = 0, kink = 0, kinkLin = 0;
for(let k = 0; k < 400; k++){
  const e = Array.from({length: 8}, ()=>Math.random() < .3 ? 0 : Math.random() ** 2 * 300), y = [], z = [];
  for(let i = 2; i < 6; i++) for(let h = 0; h < 6; h++){ const u = (h + 1) / 6; y.push(seg6(e[i-2], e[i-1], e[i], e[i+1], u)); z.push(e[i-1] + (e[i] - e[i-1]) * u);
    if(y[y.length-1] < Math.min(e[i-1], e[i]) - 1e-9 || y[y.length-1] > Math.max(e[i-1], e[i]) + 1e-9) sgBad++; if(h === 5 && Math.abs(y[y.length-1] - e[i]) > 1e-9) sgBad++; }
  const bend = v => Math.max(...[5, 11, 17].map(i=>Math.abs(v[i+1] - 2*v[i] + v[i-1]))); kink += bend(y); kinkLin += bend(z);
}
ok(!sgBad, '逐時 ETR2%：每 6 小時的官方值不變，段內不高於也不低於兩端');
ok(kink < kinkLin * .75, `逐時 ETR2%：每 6 小時交界處的轉折比走直線時平順（${(kink / kinkLin * 100).toFixed(0)}%）`);
ok(['_etrAtHour', '_etr2HourlySeries'].every(n=>fn(src, n).includes('_segCurve(')), '圖、地圖、面板的逐時 ETR2% 同一支算法');
let worst = 0, miss = 0;
for(let k = 0; k < 300; k++){
  const p = Array.from({length: 12}, (_, i)=>({ms: i * H, bf: Math.random() < .4 ? 0 : Math.random() ** 3 * 200})), c = G._curvePts(p, 20);
  p.forEach(a=>{ if(!c.includes(a)) miss++; });
  c.forEach(q=>{ const i = Math.min(10, Math.floor(q.ms / H)), a = Math.min(p[i].bf, p[i+1].bf), b = Math.max(p[i].bf, p[i+1].bf); worst = Math.max(worst, a - q.bf, q.bf - b); });
}
ok(miss === 0 && worst < 1e-6, '300 組隨機雨量：每個資料點都通過，兩點之間不高過、不低過，不會畫出假尖峰或負雨量');
const ops = []; G._strokeNullableSeries({beginPath(){}, stroke(){}, moveTo(x, y){ ops.push('M'); }, bezierCurveTo(...a){ ops.push('C' + a[4]); }}, [1, 2, 3, null, 5, 6], i=>i, v=>v);
ok(ops.join() === 'M,C1,C2,M,C5', '缺值處斷開，不連線');
const cd = new Function(fn(ver, 'curveD') + 'return curveD;')();
ok(cd([[0, 10], [10, 0], [20, 10]]) === 'M0.0 10.0C3.3 0.0 6.7 0.0 10.0 0.0C13.3 0.0 16.7 0.0 20.0 10.0' || /^M0\.0 10\.0C.* 10\.0 0\.0C.* 20\.0 10\.0$/.test(cd([[0, 10], [10, 0], [20, 10]])), '校驗頁同一套曲線');
ok(cd([[0, 1], [10, 2]], true) === 'L10.0 2.0C6.7 1.7 3.3 1.3 0.0 1.0' && cd([]) === '' && cd([[1, 2]]) === 'M1.0 2.0', '範圍帶下緣反向畫、單點與空資料不出錯');
ok(!/ctx\.lineTo\(X\(p/.test(src + ver) && !/'L' : 'M'\) \+ x\(i\)/.test(ver), '沒有遺漏的折線');
console.log(bad ? `FAIL ${bad}` : '全過'); process.exit(bad ? 1 : 0);
