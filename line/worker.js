/* 自動產生，請勿直接修改：由 line/build.js 合併 ask.js 與 line/webhook.js */
/* FORMOSA 說：對話助理的解析與回答（2026-12-26）。網頁與 LINE 共用同一份，只查表、不推算。
   資料：archive/brief.json（雨量、ETR2%、警戒、特報、颱風）、ask/index.json 與 ask/<縣市>.json（收容所、村里）、ask/risk.json（坡地災害村里）、ask/fac.json（醫院、長照與社福機構、易成孤島地區）、formosa_now.json（目前這一段）
   用法：AskFormosa.ask(問題, load, 上一個地點) → Promise<{text, more:[同名地點的選項], place, topic, chart 要附的圖, win 時段}>；load(檔名) → Promise<物件> */
var AskFormosa = (function(){
  'use strict';
  const cnNum = a=>{ const N = '一二三四五六七八九', i = a.indexOf('十'); return i < 0 ? N.indexOf(a) + 1 : (i ? N.indexOf(a[0]) + 1 : 1) * 10 + (a[i + 1] ? N.indexOf(a[i + 1]) + 1 : 0); };
  const DAY = '日一二三四五六', norm = s=>String(s || '').replace(/台/g, '臺').replace(/[０-９]/g, c=>String.fromCharCode(c.charCodeAt(0) - 65248)).replace(/[\s　,，。？?！!、~～]/g, '').replace(/臺([一二三四五六七八九十]{1,3})([甲乙丙丁]?線)/g, (m, a, b)=>'臺' + cnNum(a) + b);      // 「台九線」＝台9線
  const TOPIC = [['d3', /3\s*[DdＤ]|３Ｄ|立體|[幾多]少?棟|棟數/], ['cap', /撐[得不]住|整備量能|量能|後送|低於標準|替代道路|(收容所|收容|物資|存糧|糧食|食物).{0,5}(夠不夠|夠嗎|足夠|不夠|不足|夠用|收得下)|(夠不夠|不夠).{0,4}(收容|住)|哪(一)?項.{0,4}(問題|不足|不夠)|維生設施/], ['how', /(機率|級別|等級|順序|一成|[四七]成).{0,14}(怎麼|標準|依據|評估|意思|定義|[訂算])|(怎麼|如何).{0,4}(評估|判斷|[算訂分排]).{0,10}(機率|落石|坍方|級|路段|順序)/], ['care', /長照|護理之家|安養|養護|老人|身障|身心障礙|教養院|育幼|兒少|社福/], ['iso', /孤島|聯外|對外道路|出得去|出不去|路.{0,4}(中斷|會斷|斷掉)|部落/], ['hosp', /醫院|急診|就醫/], ['heli', /直升機|起降/],
    ['shelter', /收容|避難(?!小屋)|躲|安置/], ['road', /封路|道路|公路|省道|縣道|路況|坍方|落石|搶通|通行|[哪那這山](條|些|段)?路(?!徑)|路(?!徑).{0,3}(封|走|過得|能開|注意|小心|留意|危險|出事)|(的|條|段)路$|臺\d+(臨\d+)?[甲乙丙丁]?線/],
    ['case', /(歷史|歷年|歷來|史上|以前|曾經|經典|上次|最近一次|有史以來|過去.{0,4}最).{0,12}(雨|颱風|災情|水災|淹|案例)|(最慘|最嚴重)的?.{0,3}(一次|一場|颱風|水災|雨)|哪一?場.{0,3}(雨|颱風)/], ['flood', /淹水|積水|淹[多到大]|[會水]淹|淹得|淹掉|退水|水退|正在淹|哪裡.{0,3}淹|(下|雨量|小時).{0,6}\d{2,4}\s*(毫米|公釐|mm).{0,10}(怎樣|怎麼樣|如何|影響|安全)|(賀伯|莫拉克|八八風災).{0,8}(雨|規模|等級|程度|再來)/], ['res', /發電機|抽水機|衛星電話|挖土機|怪手|沙包|砂包|淨水設備|機具|救災資源/], ['supply', /物資|超商|便利商店|超市|量販|賣場|五金|糧食|存糧|泡麵|補給|幾天份|人份|存量|買(得到|東西|水|吃)/], ['life', /台電|臺電|停電|供電|電力公司|自來水|停水|瓦斯|天然氣|停氣|電信|通訊|訊號|基地[台臺]|服務(據點|所)/], ['margin', /餘裕|餘量|達標|(離|距|差).{0,8}(警戒|達標)|警戒.{0,6}(還差|差多少|差幾|多久|多遠|距離)|(快|接近|逼近|多久|何時|什麼時候).{0,8}警戒|(還|再)(能|可以|要|會)?再?(下|累積)多少.{0,8}(警戒|才)/], ['risk', /風險|危險|脆弱|優先|哪些村|哪個村|保全/], ['alert', /土石流|警戒|崩塌|ETR|坡地|疏散|撤離|大崩/i], ['ty', /颱風|熱帶性低氣壓/],
    ['start', /(什麼時候|何時|幾點|多晚|多早)[^停]{0,6}(下|降|有)[^停]{0,3}雨|雨[^停天日]{0,6}(什麼時候|何時|幾點)[^停]{0,4}(來|開始|到|下)|幾點[^停]{0,4}(開始下|會下)/],
    ['now3', /(未來|接下來|往後|這)[^天日週周]{0,3}([一二兩三幾1-3])個?(小時|鐘頭)|等一下|等下|待會|短時|水氣|剖面|(雨|下)[^天日]{0,4}(什麼時候|何時|多久|幾點).{0,3}停|快(要)?下雨/], ['warn', /特報|警報/], ['wave', /浪/], ['temp', /氣溫|溫度|幾度|冷|熱(?!帶)/], ['wind', /風(?!險)/], ['obs', /(現在|目前|剛|已經|今天到現在|觀測|實測|累積到).*雨|雨.*(排行|最大|最多|哪裡大)|哪裡.*雨/], ['rain', /雨|天氣|毫米|mm/i]];
  const CN = {一:1, 二:2, 兩:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9, 十:10};
  const short = t=>t.length > 2 ? t.slice(0, -1) : t;
  const addDay = (d, n)=>{ const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x; };
  const fmtDay = (base, n)=>{ const x = addDay(base, n); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}（${DAY[x.getUTCDay()]}）`; };
  const mm = v=>v < 1 ? '不到 1' : String(Math.round(v));

  // ── 地點：先比對全名，再比對省略「鄉鎮市區」的簡稱；有寫縣市就只在該縣市找 ──
  function places(q, idx){
    const cs = Object.keys(idx), hitC = cs.filter(c=>q.includes(c));
    let cty = hitC.length ? hitC : cs.filter(c=>q.includes(c.slice(0, 2)) && !['新竹', '嘉義'].includes(c.slice(0, 2)));
    if(!cty.length) cty = cs.filter(c=>q.includes(c.slice(0, 2)));
    const find = (list, full)=>list.flatMap(c=>idx[c][1].filter(t=>full ? q.includes(t) : t.length > 2 && new RegExp(short(t) + '(?![山湖潭島溪路街])').test(q)).map(t=>({c, t})));
    let r = [];
    for(const [list, full] of [[cty, 1], [cty, 0], [cs, 1], [cs, 0]]){
      if(!list.length || r.length) continue;
      r = find(list, full).filter(x=>full || short(x.t) !== x.c.slice(0, 2) || q.split(short(x.t)).length > 2);      // 「花蓮」指花蓮縣，不是花蓮市
    }
    const L = Math.max(0, ...r.map(x=>x.t.length));                      // 同時命中長短名時取最長（例：中正區、中區）
    r = r.filter(x=>x.t.length === L || !r.some(y=>y !== x && y.t.length > x.t.length && y.t.includes(short(x.t))));
    return r.length ? r : cty.map(c=>({c, t:''}));                     // 只寫「新竹」「嘉義」會有兩個，交給 ask() 反問
  }

  // ── 時間 → 第幾天到第幾天（0＝今天）──
  function when(q, base, now){
    const off = Math.max(0, Math.round((Date.parse(now + 'T00:00:00Z') - Date.parse(base + 'T00:00:00Z')) / 864e5)), w = addDay(now, 0).getUTCDay();
    const S = (a, b, n)=>({a:a + off, b:(b ?? a) + off, n});
    let m = q.match(/(\d{1,2})[\/月](\d{1,2})/);
    if(m){ for(let i = 0; i < 16; i++){ const x = addDay(now, i); if(x.getUTCMonth() + 1 === +m[1] && x.getUTCDate() === +m[2]) return S(i); } return {far:1}; }
    if(/大後天/.test(q)) return S(3);
    if(/後天/.test(q)) return S(2);
    if(/明後/.test(q)) return S(1, 2);
    if(/明[天日早晚]/.test(q)) return S(1);
    m = q.match(/(?:未來|接下來|這|近)?(\d+|[一二兩三四五六七八九十])[天日](?!本)/);
    if(m){ const n = +m[1] || CN[m[1]]; return S(0, Math.min(n, 10) - 1); }
    if(/下[週周](末)?/.test(q) && !/下[週周][一二三四五六日天]/.test(q)) return S(8 - (w || 7), Math.min(14 - (w || 7), 9));
    m = q.match(/(下)?(?:[週周]|星期|禮拜)([一二三四五六日天])/);
    if(m){ const d = '日一二三四五六'.indexOf(m[2] === '天' ? '日' : m[2]); let i = (d - w + 7) % 7; if(m[1]) i = 7 - (w || 7) + (d || 7); return i > 9 ? {far:1} : S(i); }
    if(/[週周]末/.test(q)) return w === 0 ? S(0) : S(6 - w, 7 - w);
    if(/一?[週周]|星期|禮拜/.test(q)) return S(0, 6);
    if(/今[天日晚]|現在|目前/.test(q)) return S(0);
    return S(0, 2);
  }

  // 今天全天＝已觀測＋之後的預報，與地圖 getAccum() 的「今天」同一個算法；目前這一段與下一段先換上每 10 分鐘更新的 formosa_now.json
  function live(b, N, ms){
    const day = new Date(ms + 288e5).toISOString(), h = +day.slice(11, 13);
    if(day.slice(0, 10) !== b.base) return b;
    const sg = Math.floor(h / 6), ok = N && N.t && N.seg === sg && N.date === b.base && ms - Date.parse(N.at + ":00+08:00") <= 75 * 6e4, T = {};
    for(const k in b.t){
      const t = b.t[k], n = t[6], r = ok ? N.t[k] : null;
      if(!n || !n[1] || n[1].length < 8){ T[k] = t; continue; }
      const q = n[1].slice(), part = v=>[0, 1, 2, 3].reduce((s, g)=>{ const B = g * 6 + 6, f = B <= h + 1 ? 0 : Math.min(1, (B - h - 1) / 6); return [s[0] + (v[g] || 0) * (1 - f), s[1] + (v[g] || 0) * f]; }, [0, 0]);
      if(r){ if(r[0] != null) q[sg] = r[0]; if(r[2] != null) q[sg + 1] = r[2]; }
      const [past, rest] = part(q), done = n[0] != null ? n[0] : Math.round(past * 10) / 10, D = t[0].slice(), rd = Math.round(rest * 10) / 10;
      const lo = n[2].length ? Math.min(rd, part(n[2])[1]) : null, hi = n[3].length ? Math.max(rd, part(n[3])[1]) : null;
      D[0] = [Math.round((done + rd) * 10) / 10, lo == null ? null : Math.round(done + lo), hi == null ? null : Math.round(done + hi), n[0], lo, hi];
      if(r && sg === 3 && D[1]) D[1] = [Math.round(q.slice(4, 8).reduce((s, x)=>s + (x || 0), 0) * 10) / 10, D[1][1], D[1][2]];
      T[k] = [D, ...t.slice(1)];
    }
    return {...b, t:T};
  }

  const stamp = b=>`（資料時間 ${b.at.slice(5, 7) * 1}/${b.at.slice(8, 10) * 1} ${b.at.slice(11)}）`;
  const name = p=>p.c + p.t;
  const etr = t=>t && t[4] ? t[3] : null;
  //  平常講話的叫法：全國只有一個的講「南澳」，同名的才加縣市「臺北信義區」
  let DUP = null;
  const cn = c=>/新竹|嘉義/.test(c) ? c : c.slice(0, 2);
  const nick = p=>!p.t ? cn(p.c) : DUP && DUP[short(p.t)] === 1 && short(p.t) !== p.c.slice(0, 2) ? short(p.t) : cn(p.c) + p.t;
  const learn = b=>{ if(DUP) return; DUP = {}; Object.keys(b.t).forEach(k=>{ const t = short(k.slice(3)); DUP[t] = (DUP[t] || 0) + 1; }); };
  const rg = (a, b)=>Math.round(a) === Math.round(b) ? `${Math.round(a)}` : `${Math.round(a)}–${Math.round(b)}`;

  // ── 說話方式：像同事在講話，先講結論；不確定就給範圍，不知道就說不知道 ──
  function rainTown(b, p, w){
    const t = b.t[name(p)]; if(!t) return `我這邊查不到${nick(p)}的預報，不好意思。`;
    const D = t[0].slice(w.a, Math.min(w.b, t[0].length - 1) + 1); if(!D.length) return FAR;
    const day = i=>i === w.off ? '今天' : i === w.off + 1 ? '明天' : fmtDay(b.base, i);
    if(D.length === 1){
      const [v, lo, hi, obs, l2, h2] = D[0], d = day(w.a);
      if(obs >= 1) return `${nick(p)}${d}大概會下到 ${mm(v)} 毫米，已經下了 ${mm(obs)}，後面${h2 < 1 ? '應該沒什麼雨了' : `應該還有 ${rg(l2, h2)}`}。`;
      if(v < 1) return `${nick(p)}${d}看起來沒什麼雨${hi >= 10 ? `，不過最多也可能到 ${Math.round(hi)} 毫米` : ''}。`;
      return `${nick(p)}${d}大概 ${mm(v)} 毫米${lo != null && Math.round(hi) > Math.round(lo) ? `，抓 ${rg(lo, hi)} 會比較保險` : ''}。`;
    }
    const sum = D.reduce((s, x)=>s + x[0], 0), top = D.reduce((m, x, i)=>x[0] > D[m][0] ? i : m, 0);
    if(sum < 1) return `${nick(p)}這幾天看起來都沒什麼雨。`;
    return `${nick(p)}接下來看起來是這樣：\n${D.map(([v, lo, hi, obs], i)=>`${fmtDay(b.base, w.a + i)}　${w.a + i > 6 ? '約 ' : ''}${mm(v)} 毫米${obs >= 1 ? `（已經下了 ${mm(obs)}）` : lo != null && Math.round(hi) > Math.round(lo) ? `（${rg(lo, hi)}）` : ''}`).join('\n')}`
      + `\n加起來大概 ${mm(sum)} 毫米${D[top][0] >= sum * .5 && sum >= 10 ? `，主要集中在 ${fmtDay(b.base, w.a + top)}` : ''}。`;
  }
  const FAR = '預報只到未來 10 天，再後面的我就不敢亂說了。';
  const span = (b, w)=>w.a === w.b ? w.a === w.off ? '今天' : w.a === w.off + 1 ? '明天' : fmtDay(b.base, w.a) : `${fmtDay(b.base, w.a)}到${fmtDay(b.base, w.b)}`;
  function rainList(b, c, w){
    const R = Object.entries(b.t).filter(([k])=>!c || k.startsWith(c)).map(([k, t])=>[c ? k.slice(3) : k, t[0].slice(w.a, w.b + 1).reduce((s, x)=>s + x[0], 0)]).sort((x, y)=>y[1] - x[1]);
    if(!R.length) return `我這邊查不到${cn(c)}的預報，不好意思。`;
    if(R[0][1] < 1) return `${c ? cn(c) : '全臺'}${span(b, w)}看起來都沒什麼雨。`;
    return `${c ? cn(c) : '全臺'}${span(b, w)}雨比較多的是這幾個地方：\n${R.filter(x=>x[1] >= 1).slice(0, 6).map(x=>`${x[0]}　${mm(x[1])} 毫米`).join('\n')}`;
  }
  function etrLine(t){
    const e = etr(t); if(!e || t[2] == null) return '';
    const h = e['72h'];
    if(!h) return `ETR2% 現在是 ${Math.round(t[2])}%。`;
    return `ETR2% 現在 ${Math.round(t[2])}%，未來 72 小時大概在 ${rg(h[0], h[2])}% 之間，${h[2] >= 100 ? `有機會碰到警戒值（${t[4]} 毫米），這個要留意一下` : h[2] >= 70 ? `離警戒值（${t[4]} 毫米）不算遠，先放在心上` : '離警戒值還有一段距離'}。`;
  }
  //  列出縣市時的順序：水保署六個分署，各分署轄下由北到南（和網頁的 COUNTY_SEQ 相同）
  const CSEQ = '基隆市臺北市新北市桃園市新竹縣新竹市宜蘭縣連江縣苗栗縣臺中市彰化縣南投縣雲林縣嘉義市嘉義縣臺南市高雄市屏東縣澎湖縣金門縣臺東縣花蓮縣', cRank = c=>{ const i = CSEQ.indexOf(String(c).slice(0, 3)); return i < 0 ? 99 : i / 3; }, byC = (x, y)=>cRank(x) - cRank(y);
  const official = (b, pre)=>[...b.df.map(x=>[...x, '土石流']), ...b.ll.map(x=>[...x, '大規模崩塌'])].filter(x=>x[1].startsWith(pre)).sort((x, y)=>(x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0) || byC(x[1], y[1]));
  function alertText(b, p){
    const pre = p ? name(p) : '', A = official(b, pre), n = k=>A.filter(x=>x[0] === k).length, L = [];
    L.push(A.length ? `${p ? nick(p) : '全臺'}目前有${[['r', '紅色'], ['y', '黃色']].filter(x=>n(x[0])).map(x=>`${x[1]}警戒 ${n(x[0])} 處`).join('、')}，都是農村水保署發布的：` : `${p ? nick(p) : '全臺'}目前沒有農村水保署發布的土石流或大規模崩塌警戒。`);
    A.slice(0, 8).forEach(x=>L.push(`${x[0] === 'r' ? '紅色' : '黃色'}　${x[3]} ${x[2]}（${x[1]}）`));
    if(A.length > 8) L.push(`還有 ${A.length - 8} 處，直接看地圖會比較清楚。`);
    if(p && p.t){ const t = b.t[pre];
      if(t && (t[5][0] || t[5][1])) L.push(`這裡列管的有${[t[5][0] ? `土石流潛勢溪流 ${t[5][0]} 條` : '', t[5][1] ? `大規模崩塌潛勢區 ${t[5][1]} 處` : ''].filter(Boolean).join('、')}。`);
      const e = etrLine(t); if(e) L.push(e); else if(t && !t[4]) L.push('這裡本來就沒有訂土石流警戒值。'); }
    if(p && !p.t){ const R = Object.entries(b.t).filter(([k, t])=>k.startsWith(p.c) && t[2] != null && t[4]).sort((x, y)=>y[1][2] - x[1][2]).slice(0, 5); if(R.length) L.push(`目前 ETR2% 比較高的是${R.map(([k, t])=>`${k.slice(3)} ${Math.round(t[2])}%`).join('、')}。`); }
    if(A.length) L.push('是否疏散避難，由當地公所通知。');
    return L.join('\n');
  }
  // 警戒餘裕：離警戒值（ETR2% 100%）還差多少，換算成還要再累積的雨量；與右側「警戒餘裕」圖同一個算法
  function marginText(b, p){
    if(p && p.t){
      const t = b.t[name(p)], e = etr(t);
      if(!t || !t[4]) return `${nick(p)}沒有訂土石流警戒值，算不出警戒餘裕。`;
      if(t[2] == null) return `我這邊查不到${nick(p)}現在的 ETR2%，不好意思。`;
      const left = 100 - t[2], mmL = Math.round(left * t[4] / 100), L = [];
      L.push(left <= 0 ? `${nick(p)}已經超過警戒值 ${Math.round(-left)}%，等於多了 ${-mmL} 毫米（警戒值 ${t[4]} 毫米）。` : `${nick(p)}離警戒值還差 ${Math.round(left)}%，大概還要再累積 ${mmL} 毫米才會到（警戒值 ${t[4]} 毫米）。`);
      if(left > 0 && e){ const h = ['24h', '48h', '72h'].find(x=>e[x] && e[x][2] >= 100), m = ['24h', '48h', '72h'].find(x=>e[x] && e[x][1] >= 100), g = e['72h'];
        L.push(m ? `照現在的預報，${parseInt(m)} 小時內就可能到警戒值，提醒先留意。` : h ? `雨如果下得比較多，${parseInt(h)} 小時內有機會到警戒值，留意一下。` : g ? `未來 72 小時 ETR2% 最高大概到 ${Math.round(g[2])}%，看起來還不會到警戒值。` : ''); }
      return L.filter(Boolean).join('\n');
    }
    const R = Object.entries(b.t).filter(([k, t])=>(!p || k.startsWith(p.c)) && t[4] && t[2] != null).sort((x, y)=>y[1][2] - x[1][2]);
    if(!R.length) return `${p ? nick(p) : '全臺'}沒有訂土石流警戒值的鄉鎮市區，算不出警戒餘裕。`;
    return `${p ? nick(p) : '全臺'}目前離警戒值最近的是這幾個地方：\n${R.slice(0, 6).map(([k, t])=>t[2] >= 100 ? `${p ? k.slice(3) : k}　已經超過 ${Math.round(t[2] - 100)}%` : `${p ? k.slice(3) : k}　還差 ${Math.round(100 - t[2])}%，約 ${Math.round((100 - t[2]) * t[4] / 100)} 毫米`).join('\n')}`;
  }
  const inZone = z=>z && z.length ? `，在${z.some(x=>/LL/.test(x)) ? '大規模崩塌' : '土石流'}影響範圍內` : '';
  const DEP = ['', '0.3–0.5 公尺', '0.5–1 公尺', '1–2 公尺', '2–3 公尺', '3 公尺以上'];
  function shelterText(D, p, q, W){
    const T = D.towns[p.t]; if(!T || !T.s.length) return `我這邊查不到${nick(p)}的避難收容所，不好意思。`;
    const v = Object.keys(T.v).filter(x=>q.includes(x) || x.length > 2 && q.includes(x.slice(0, -1)) && /[村里]/.test(q)).sort((x, y)=>y.length - x.length)[0];
    const kind = /水災|淹水/.test(q) ? '水災' : /地震|震災/.test(q) ? '震災' : /海嘯/.test(q) ? '海嘯' : /土石流|坡地|崩塌/.test(q) ? '土石流' : '';
    const S = T.s.filter(s=>(!kind || s[4].includes(kind))), near = v ? S.filter(s=>s[1] === v) : [], list = (near.length ? near : S).slice();
    if(!list.length) return `${nick(p)}沒有登記適用${kind}的收容所，要再跟公所確認一下。`;
    //  問水災時，24 小時 350 毫米就會淹的排後面；每一處都寫明最先淹水的情境
    const FL = Object.fromEntries((((W && W.t && W.t[name(p)] || {}).s || {}).shelter || []).map(x=>[x[0], x[1]])), wet = s=>FL[s[0]] || FL[p.c + p.t + s[0]] || '0000', first = s=>[...wet(s)].findIndex(x=>+x);
    list.sort((x, y)=>(kind === '水災' ? (+wet(x)[1] > 0) - (+wet(y)[1] > 0) : 0) || x[5].length - y[5].length || !!x[8] - !!y[8] || (y[3] || 0) - (x[3] || 0));
    const L = [`${v && !near.length ? `${v}沒有登記${kind ? `適用${kind}的` : ''}收容所，先看整個${p.t}的，` : `${nick(p)}${near.length ? v : ''}${kind ? `適用${kind}的` : '的'}避難收容所`}有 ${list.length} 處${list.length > 5 ? '，先列收容人數比較多的' : ''}：`];
    list.slice(0, 5).forEach(s=>L.push(`${s[0]}（${s[1] ? s[1] + '，' : ''}可收容 ${s[3] || '—'} 人）\n　${s[2] || '地址沒有登記'}${s[5].length ? `\n　這處${inZone(s[5]).slice(1)}，不適用坡地災害` : ''}${first(s) >= 0 && first(s) < 3 ? `\n　24 小時下到 ${[200, 350, 500][first(s)]} 毫米，周邊會淹 ${DEP[+wet(s)[first(s)]]}` : ''}${s[8] ? `\n　${s[8]}` : ''}`));
    if(list.length > 5) L.push(`其他 ${list.length - 5} 處在地圖的「重要公共設施」看得到。`);
    return L.join('\n');
  }
  // 風險＝危害（未來 72 小時 ETR2%）× 暴露度（保全戶）× 脆弱度，取幾何平均後乘 10
  function score(v, b, h){
    const t = b.t[v.c + v.t], e = etr(t), x = h && e && e[h] ? Math.min(1, e[h][1] / 100) : null;
    return h ? (x == null ? 0 : Math.cbrt(x * v.E * v.V) * 10) : Math.sqrt(v.E * v.V) * 10;
  }
  function riskText(b, R, p){
    const V = R.v.filter(v=>v.hh > 0 && (!p || v.c === p.c && (!p.t || v.t === p.t)));
    if(!V.length) return `${p ? nick(p) : '全臺'}沒有坡地災害的保全戶，這部分風險比較低。`;
    const H = V.map(v=>[score(v, b, '72h'), v]).sort((x, y)=>y[0] - x[0]);
    const wet = H.some(x=>{ const e = etr(b.t[x[1].c + x[1].t]); return e && e['72h'] && e['72h'][1] >= 40; });
    const L = wet ? H : V.map(v=>[score(v, b, ''), v]).sort((x, y)=>y[0] - x[0]);
    const out = [wet ? `${p ? nick(p) : '全臺'}坡地災害值得先留意的村里，看未來 72 小時的話是這幾個：` : `現在${p ? nick(p) : '各地'}的 ETR2% 都不高，先照平時的條件來看，${p ? '' : '全臺'}比較需要留意的村里是：`];
    L.slice(0, 6).forEach(([s, v], i)=>out.push(`${i + 1}. ${p && p.t ? '' : v.c + v.t}${v.v}　${s.toFixed(1)} 分\n　保全戶至少 ${v.hh} 戶${v.e65 != null ? `，65 歲以上占 ${v.e65}%` : ''}${v.sd != null ? `，走到最近可用的收容所約 ${mins(v.sd * 1172)}` : ''}`));
    return out.join('\n');
  }
  function warnText(b, c){
    const by = {}, pick = o=>Object.entries(o).filter(([k])=>!c || k === c);
    pick(b.hw).forEach(([k, v])=>(by[v[0] + '特報'] = by[v[0] + '特報'] || []).push(k));
    pick(b.ow).forEach(([k, v])=>v.forEach(x=>(by[x + '特報'] = by[x + '特報'] || []).push(k)));
    const L = Object.entries(by).map(([k, v])=>`${k}：${v.sort(byC).join('、')}`);
    return L.length ? `氣象署目前有發布：\n${L.join('\n')}` : `${c ? cn(c) : '全臺'}目前沒有大雨、豪雨或強風特報。`;
  }
  const tyText = b=>b.ty.length ? b.ty.map(y=>`${y[0]}在 ${y[1].slice(5, 7) * 1}/${y[1].slice(8, 10) * 1} ${y[1].slice(11)} 的位置是北緯 ${y[2]} 度、東經 ${y[3]} 度，近中心最大風速每秒 ${y[4]} 公尺，中心氣壓 ${y[5]} 百帕${y[6] ? `，七級風暴風半徑 ${y[6]} 公里` : ''}。`).join('\n') : '西北太平洋目前沒有颱風，也沒有列報中的熱帶性低氣壓。';
  function obsText(b, p){
    if(p && p.t){ const t = b.t[name(p)]; return !t || t[1] == null ? `我這邊查不到${nick(p)}的實測雨量，不好意思。` : t[1] < 1 ? `${nick(p)}過去 24 小時幾乎沒下雨。` : `${nick(p)}過去 24 小時最多下了 ${Math.round(t[1])} 毫米。`; }
    const S = p ? Object.entries(b.t).filter(([k, t])=>k.startsWith(p.c) && t[1] >= 1).sort((x, y)=>y[1][1] - x[1][1]).slice(0, 5).map(([k, t])=>`${k.slice(3)}　${Math.round(t[1])} 毫米`)
      : b.top.slice(0, 6).map(x=>`${x[2]} ${x[1]}　${Math.round(x[0])} 毫米`);
    return S.length ? `${p ? nick(p) : '全臺'}過去 24 小時雨比較大的是：\n${S.join('\n')}` : `${p ? nick(p) : '全臺'}過去 24 小時沒什麼雨。`;
  }
  // 風、氣溫、浪：逐日最大（最高、最低）
  function envText(b, p, k, w){
    const t = b.t[name(p)], D = t && t[k === 'wind' ? 7 : k === 'temp' ? 8 : 9], nm = {wind:'風力', temp:'氣溫', wave:'浪高'}[k];
    if(t && t.length < 10) return NO_FAC;
    if(!D || !D.length) return k === 'wave' ? `${nick(p)}不靠海，沒有浪高預報。` : `我這邊查不到${nick(p)}的${nm}預報，不好意思。`;
    const S = D.map((x, i)=>[i, x]).slice(w.a, w.b + 1).filter(x=>x[1] != null);
    if(!S.length) return `${nm}預報沒有那麼遠，先看近一點的吧。`;
    const f = x=>k === 'wind' ? `最大 ${x} 級` : k === 'temp' ? `${rg(x[0], x[1])} 度` : `最高 ${x} 公尺`;
    if(S.length === 1) return `${nick(p)}${span(b, {a:S[0][0], b:S[0][0], off:w.off})}${k === 'temp' ? '氣溫大概' : k === 'wind' ? '平均風力' : '浪高'} ${f(S[0][1])}。`;
    return `${nick(p)}接下來的${nm}：\n${S.map(x=>`${fmtDay(b.base, x[0])}　${f(x[1])}`).join('\n')}`;
  }
  // 設施與孤島（ask/fac.json）
  const NO_FAC = '這部分的資料還在建，建好就能查了。';
  function facText(F, p, kinds, what){
    if(!Object.values(F).some(t=>kinds.some(k=>t[k]))) return NO_FAC;
    if(!p) return `你要看哪裡的${what}？跟我說地名就好。`;
    const L = Object.entries(F).filter(([k])=>k.startsWith(name(p))).flatMap(([k, t])=>kinds.flatMap(q=>(t[q] || []).map(x=>[k, ...x])));
    if(!L.length) return `${nick(p)}沒有登記的${what}。`;
    const bad = L.filter(x=>x[4].length);
    L.sort((x, y)=>y[4].length - x[4].length || (+y[3] || 0) - (+x[3] || 0));
    return `${nick(p)}的${what}有 ${L.length} 處${bad.length ? `，其中 ${bad.length} 處在坡地災害影響範圍內，要優先注意` : ''}：\n${L.slice(0, 6).map(x=>`${x[1]}${x[3] ? `（${typeof x[3] === 'number' ? x[3] + ' 床' : x[3]}）` : ''}${inZone(x[4])}`).join('\n')}${L.length > 6 ? `\n其他 ${L.length - 6} 處在地圖的「重要公共設施」看得到。` : ''}`;
  }
  function isoText(b, F, p){
    const A = Object.entries(F).filter(([k])=>!p || k.startsWith(name(p))).flatMap(([k, t])=>(t.iso || []).map(x=>[k, x[0].replace(k, '') || x[0], ...x.slice(1)]));
    if(!A.length) return p ? `${nick(p)}沒有列管的易成孤島地區。` : NO_FAC;
    const h = k=>{ const e = etr(b.t[k]); return e && e['72h'] ? e['72h'][1] : 0; };
    if(p && p.t) return `${nick(p)}列管的易成孤島地區有 ${A.length} 處：\n${A.slice(0, 6).map(x=>`${x[1]}：${x[2] ?? '—'} 戶 ${x[3] ?? '—'} 人${x[5] ? `，走到公所約 ${x[5]} 小時` : ''}\n　${x[6] == null ? '聯外路線還沒有算出來' : x[6] === 0 ? '往最近的醫院有路可以避開坡災影響範圍' : `往最近的醫院不管怎麼走，至少要經過 ${x[6]} 處坡災影響範圍（${x[7].slice(0, 4).join('、')}${x[7].length > 4 ? '…' : ''}）`}`).join('\n')}`;
    A.sort((x, y)=>(h(y[0]) >= 40 ? h(y[0]) : 0) - (h(x[0]) >= 40 ? h(x[0]) : 0) || (y[6] || 0) - (x[6] || 0) || (y[3] || 0) - (x[3] || 0));
    return `${p ? nick(p) : '全臺'}列管的易成孤島地區有 ${A.length} 處，${A.some(x=>x[6] != null) ? '聯外道路最容易受影響的是' : '聯外路線還沒有算出來，先列人口比較多的'}：\n${A.slice(0, 6).map(x=>`${x[0]}${x[1]}（${x[3] ?? '—'} 人）${x[6] ? `，出去至少要經過 ${x[6]} 處坡災影響範圍` : ''}`).join('\n')}`;
  }

  // ── 道路：公路局監控路段占官方雨量門檻的比例、鄉鎮市區道路災害潛勢（formosa_now.json 的 road，後端算好）──
  const RLV = ['', '公路局預警', '公路局警戒', '公路局行動'], TEN = '零一二三四五六七八九十';
  const odds = (a, b)=>b < 10 ? '很少' : a >= 90 ? '九成以上' : Math.round(a / 10) === Math.round(b / 10) || b - a < 5 ? `約${TEN[Math.max(1, Math.round((a + b) / 20))]}成` : a < 10 ? `${TEN[Math.round(b / 10)]}成以下` : `${TEN[Math.round(a / 10)]}到${TEN[Math.round(b / 10)]}成`;
  const PB = ['一成以下', '一到四成', '四到七成', '七成以上'], pcls = v=>[10, 40, 70].filter(x=>v >= x).length;
  //  省道級別怎麼來的：road_learn.py 的檢驗結果（ask/road_seg.json）
  function howText(G){
    const g = G && G.reg; if(!g) return '省道落石坍方機率的說明資料還沒更新，晚一點再問我。';
    return [`先算縣市，再排路段。機率是「這個縣市當天至少有一段省道傳出較嚴重落石坍方」，用公路局 ${G.from} 年以來的災情，對上氣象署的兩天雨量、再往前 5 天的雨量，還有各路段過去出事的次數算出來。`,
      `拿沒參與計算的年份回頭檢查，各區間實際發生的比例是：`, ...[3, 2, 1, 0].map(i=>`${PB[i]}：${g.cal[i][1]}%（每個縣市一年${g.cal[i][2] < 1 ? '不到 1' : `約 ${Math.round(g.cal[i][2])}`} 天）`),
      `預報雨量有誤差，所以弱降雨、預報、強降雨三種都算，再加權合併。`,
      `路段順序是同一天、同一個縣市裡比先後，出事的路段有 ${g.top}% 排在前四分之一。`,
      `切點 10%、40%、70% 取自 Taggart 與 Wilke 2025 年的警特報分級研究；以區域為預警單位參考 Guzzetti 等人 2020 年對 26 套系統的回顧；三種雨量的加權是 Keefer 與 Bodily 1983 年的方法。`,
      `要注意，還是有 ${g.cal[0][4]}% 的災情發生在一成以下的日子。`].join('\n');
  }
  //  淹水潛勢：水利署第三代模擬（ask/flood.json）＋預報對應的情境（formosa_now.json 的 flood）
  //  淹水門檻字串（flood_rain.py 的 text：24、12、6 小時各五碼）：下到多少毫米，水深就到 0.3、0.5、1、2、3 公尺；650 毫米以上是依地形推估
  const MM24 = [100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600, 650, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000], CH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', cd = (w, k)=>{ if(w && w.length === 4 && /^\d+$/.test(w)){ const i = [...w].findIndex(v=>+v > k); return i < 0 ? Infinity : [200, 350, 500, 650][i]; } const c = w && w[k]; return !c || c === '-' ? Infinity : MM24[CH.indexOf(c) - 1]; }, lv24 = (w, m)=>{ let n = 0; while(n < 5 && cd(w, n) <= m) n++; return n; }, w4 = w=>!w ? '0000' : w.length === 4 && /^\d+$/.test(w) ? w : [200, 350, 500, 650].map(m=>lv24(w, m)).join('');
  //  問句裡的雨量（毫米）：「下 800 毫米會怎樣」；沒講回 0。賀伯、莫拉克用阿里山 24 小時的實測值
  //  「1 小時下 80 毫米」：1、3、6、12 小時換成淹水面積差不多的 24 小時雨量（倍數：1、3 小時對 6 小時取水利署警戒值的比例，6、12 小時對 24 小時取水利署模擬的比例，同 rain-core.js）
  const HN = {一:1, 三:3, 六:6, 十二:12}, EQ24 = {1:2.8 * 1.35, 3:1.44 * 1.35, 6:1.35, 12:1.17}, askH = q=>{ const m = /(?:(\d{1,2})|(十二|[一三六]))\s*個?(?:小時|鐘頭)[^\d]{0,8}(\d{2,4})(?:\.\d)?\s*(?:毫米|公釐|mm)/i.exec(q) || /時雨量[^\d]{0,6}()()(\d{2,3})/.exec(q); if(!m) return null; const h = m[1] ? +m[1] : HN[m[2]] || 1, v = +m[3]; return EQ24[h] && v >= 20 ? {h, v, mm:Math.round(v * EQ24[h] / 50) * 50} : null; };
  const askMm = q=>{ const e = askH(q); if(e) return Math.max(100, Math.min(2000, e.mm)); const m = /(\d[\d,]{2,5})(?:\.\d)?\s*(?:毫米|公釐|公厘|mm|ｍｍ)/i.exec(q) || /(?:下到?|雨量|降雨)\s*(\d{3,4})(?!\s*[年戶人棟處])/.exec(q) || /\b(200|350|500|650|800|1000|1200|1500|2000)\b/.exec(q); if(m) return Math.max(100, Math.min(2000, +m[1].replace(/,/g, ''))); return /賀伯/.test(q) ? 1750 : /莫拉克|八八風災/.test(q) ? 1600 : 0; };
  const FK = {shelter:'收容所', hosp:'醫院', care:'老人福利機構', nurse:'護理之家', disab:'身障機構', fire:'消防單位', police:'警察機關'};
  //  短時間的雨：先說和 24 小時多少毫米差不多，再對照水利署的淹水警戒值（flood/warn.json）
  function hourText(W, p, H){ if(!H || H.h > 6 || !p || !p.t) return ''; const a = W && W.t && W.t[name(p)], i = {1:2, 3:4, 6:6}[H.h], v = a && a[i]; return `${nick(p)}在 ${H.h} 小時內下 ${H.v} 毫米，淹水範圍大約和 24 小時 ${Math.max(100, H.mm)} 毫米差不多。${v ? H.v >= v ? `水利署這裡的一級淹水警戒值是 ${H.h} 小時 ${v} 毫米，已經超過了，易淹水地區會開始積淹水。` : `水利署這裡的一級淹水警戒值是 ${H.h} 小時 ${v} 毫米，還沒到。` : ''}`; }
  //  以前最嚴重的幾場（cases.json）：當地有重大災情的先講，再講一整天和 1 小時最大的
  function caseText(C, p){
    if(!C || !C.ev) return '歷年案例的資料我還在整理，晚一點再問我。'; const nm = i=>`${C.ev[i][2]}${/年/.test(C.ev[i][2]) ? '' : `（${C.ev[i][0].slice(0, 4)}）`}`;
    if(!p || !p.t){ const J = C.towns.map((t, j)=>j).filter(j=>!p || C.towns[j].startsWith(p.c)), A = C.ev.map((e, i)=>[i, J.filter(j=>C.d[i][j] >= 200).length, Math.max(...J.map(j=>C.d[i][j]))]).sort((a, b)=>b[1] - a[1] || b[2] - a[2]).slice(0, 5); return `2000 年以來，${p ? nick(p) : '全臺'}豪雨範圍最大的幾場：\n${A.map(([i, n, m])=>`${nm(i)}：${n} 個鄉鎮市區一天超過 200 毫米，最多 ${m.toLocaleString()} 毫米`).join('\n')}\n跟我說鄉鎮市區，我可以講那裡自己的。`; }
    const k = name(p), j = C.towns.indexOf(k), H = (C.hit || {})[k] || [], L = [], T = C.ev.map((e, i)=>[i, C.d[i][j]]).filter(x=>x[1] >= 50).sort((a, b)=>b[1] - a[1]).slice(0, 3), h = ((C.h || {})[k] || {})['1'];
    for(const i of H) if(C.note[i]) L.push(`${nm(i)}：${C.note[i][0]}。`); if(T.length) L.push(`一天下最多的：${T.map(([i, v])=>`${nm(i)} ${v.toLocaleString()} 毫米`).join('、')}。`); if(h && h.length) L.push(`1 小時下最大的：${h[0][2].slice(0, 10).replace(/-/g, '/')} ${h[0][0]} 毫米（${h[0][1]}站${h[0][3] ? `，${h[0][3]}` : ''}）。`);
    return L.length ? `${nick(p)}從 2000 年以來：\n${L.join('\n')}\n地圖的雨量情境選「案例」，可以看那幾場在現在會影響哪裡。` : `我這邊沒有${nick(p)}的歷年觀測。`;
  }
  //  選定時段的淹水情境與整備情境（archive/outlook.json，每 6 小時一格）→ {f:{鄉鎮:[中間值, 強降雨]}, c:{鄉鎮:情境}, n:時段說法}。
  //  沒講時間就看未來 72 小時；講了明天、這週，就看那幾天
  const WHEN = /今[天日晚]|明[天日後早晚]|後天|[週周]|星期|禮拜|\d{1,2}[\/月]\d{1,2}|(?:\d+|[一二兩三四五六七八九十])[天日]/;
  function ahead(O, b, w, q, ms){
    if(!O || !O.f) return null; const D0 = Date.parse(O.d0 + 'T00:00:00Z'), now = Math.max(O.k0, Math.floor((ms + 288e5 - D0) / 216e5)), tm = WHEN.test(q) && !w.far, db = Math.round((Date.parse(b.base + 'T00:00:00Z') - D0) / 864e5);
    const a = tm ? Math.max(now, (w.a + db) * 4) : now, z = tm ? (w.b + db) * 4 + 3 : now + 11, f = {}, c = {};
    for(const [k, v] of Object.entries(O.f)){ let m = -1, h = -1; for(let i = 1; i < v.length; i++) if(v[i][0] >= a && v[i][0] <= z){ m = Math.max(m, v[i][1]); h = Math.max(h, v[i][2]); } if(h >= 0){ f[k] = [m < 0 ? -1 : v[0][m], v[0][h]]; c[k] = O.c[k][h]; } }
    for(const [k, v] of Object.entries(O.e || {})) if(c[k] == null){ let m = 0; for(let i = a; i <= z; i++) m = Math.max(m, v[2][i - O.k0] || 0); if(m >= 100) c[k] = 0; }
    return {f, c, n:tm ? span(b, w) : '未來 72 小時'};
  }
  function floodText(D, F, p, n = '未來 3 天', mm = 0, yes = false){
    if(!D || !D.t) return '淹水潛勢的資料我還在整理，晚一點再問我。';
    const nm = i=>D.names[i].replace(/^(\d+)h(\d+)$/, '$1 小時 $2 毫米'), MM = [200, 350, 500, 650], L = [], km = (x, t)=>x < .1 ? '不到 0.1 平方公里' : `約 ${x.toFixed(1)} 平方公里${t ? `（全區${x / t < .01 ? '不到 1%' : ` ${Math.round(100 * x / t)}%`}）` : ''}`;
    if(p && p.t){
      const t = D.t[name(p)], q = F && F[name(p)];
      const cv = m=>{ if(!t || !t.r || !D.mm) return null; let i = -1; while(i < D.mm.length - 1 && D.mm[i + 1] <= m) i++; return i < 0 ? 0 : t.r[i]; };
      if(mm){ const x = cv(mm); if(x != null) L.push(x ? `${nick(p)}如果 24 小時下 ${mm.toLocaleString()} 毫米，會淹 0.3 公尺以上的範圍${km(x, t.km)}${mm > 650 ? '。這個雨量超過水利署的模擬，是我依地形往上推估的' : ''}。` : `${nick(p)}24 小時下 ${mm.toLocaleString()} 毫米，水深都還不到 0.3 公尺。`); }
      if(!t || !t.a[3][0] && !cv(2000)) return [...L, `${nick(p)}24 小時下到 ${t && t.r || D.mm ? '2,000' : '650'} 毫米，水深都不到 0.3 公尺。`].slice(0, 1).join('');
      if(!t.a[3][0]){ const i = t.r.findIndex((v, j)=>v > 0 && D.mm[j] > 650), e = t.r.findIndex(v=>v > 0); L.push(e >= 0 && D.mm[e] <= 650 ? `水利署的模擬到 650 毫米只有零星積水，範圍不到 0.1 平方公里。` : i < 0 ? '水利署的模擬到 650 毫米都不會淹。' : `水利署的模擬到 650 毫米都不會淹；依地形推估，要下到 ${D.mm[i].toLocaleString()} 毫米左右才開始淹。`); return L.join('\n'); }
      const fl = F ? !q ? `${n}的預報雨量都還沒到模擬裡最小的情境（24 小時 200 毫米）${yes ? `，${nick(p)}照預報不會淹到 0.3 公尺` : ''}。` : `${n}的預報雨量${q[0] >= 0 ? `大約是 ${nm(q[0])}的情境` : '還沒到模擬的情境'}${q[1] !== q[0] ? `，強降雨的話會到 ${nm(q[1])}` : ''}。` : ''; if(yes === true && fl) L.push(fl);      // 問會不會，先回答會不會
      if(yes === 2 && t.r && D.mm){ const i = t.r.findIndex(v=>v >= .05); if(i >= 0) L.length = 0, L.push(`${nick(p)}24 小時下到 ${D.mm[i].toLocaleString()} 毫米左右，開始有地方淹到 0.3 公尺以上${D.mm[i] > 650 ? '（依地形推估）' : ''}。`); }      // 問下多少會淹，先回答門檻
      L.push(`${nick(p)}會淹 0.3 公尺以上的範圍（水利署模擬，24 小時雨量）：`);
      MM.forEach((m, i)=>t.a[i][0] > 0 && L.push(`${m} 毫米：${km(t.a[i][0], t.km)}${t.a[i][2] >= .1 ? `，其中${km(t.a[i][2]).replace('約', '')}會超過 1 公尺` : ''}`));
      if(yes !== true && fl) L.push(fl);
      const m0 = mm || 350, S = Object.entries(t.s || {}).filter(([k])=>FK[k]).map(([k, v])=>[FK[k], v.filter(x=>x[2] ? cd(x[2], 0) <= m0 : +x[1][1])]).filter(x=>x[1].length);
      if(S.length) L.push(`24 小時下到 ${m0.toLocaleString()} 毫米，周邊會淹水的有${S.map(([k, v])=>`${k} ${v.length} 處（${v.slice(0, 3).map(x=>x[0].replace(p.c + p.t, '')).join('、')}${v.length > 3 ? '等' : ''}）`).join('、')}。`);
    } else {
      const T = Object.entries(D.t).filter(([k])=>!p || k.startsWith(p.c)), N = Object.entries(F || {}).filter(([k])=>!p || k.startsWith(p.c));
      if(N.length) L.push(`${n}預報雨量或強降雨達到淹水模擬情境的有 ${N.length} 個鄉鎮市區：${N.sort((x, y)=>Math.max(...y[1]) - Math.max(...x[1])).slice(0, 8).map(([k, v])=>`${p ? k.slice(3) : k}（${nm(Math.max(...v))}）`).join('、')}。`);
      else if(F) L.push(`${n}的預報雨量，各地都還沒到淹水模擬裡最小的情境（24 小時 200 毫米）。`);
      L.push(`24 小時下到 350 毫米時，${p ? nick(p) : '全臺'}淹水範圍比較大的是：`);
      T.sort((x, y)=>y[1].a[1][0] - x[1].a[1][0]).slice(0, 5).forEach(([k, t])=>L.push(`${p ? k.slice(3) : k}：${km(t.a[1][0], t.km)}`));
    }
    L.push('這是防洪設施正常運作時的模擬，雨下得更急，範圍外也可能積水。');
    return L.join('\n');
  }
  function roadText(b, p, q, R, ms, G){
    if(!R || !R.mon) return '道路的資料我還在整理，不好意思。';
    const t0 = Date.parse(R.at + ':00+08:00'), at = h=>{ const d = new Date(t0 + h * 36e5 + 288e5); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${d.getUTCHours()} 時`; };
    const line = (q.match(/臺\d+(臨\d+)?[甲乙丙丁]?線/) || [''])[0], up = x=>Math.max(0, ...x.f.map((y, i)=>y && y[2] >= 100 ? i + 1 : 0)), pk = x=>Math.max(...x.f.map(y=>y ? y[2] : 0), ...x.p.map(y=>y || 0));
    const A = Object.entries(R.mon).map(([k, x])=>[k.split('|')[0], x]).filter(([k, x])=>line ? k.startsWith(line) : !p || (x.tw || '').startsWith(name(p))).sort((x, y)=>y[1].lv - x[1].lv || up(y[1]) - up(x[1]) || pk(y[1]) - pk(x[1]));
    const one = ([k, x])=>{ const u = up(x), f = u && x.f[u - 1];
      return `${k}（${(x.tw || '').slice(3)}）${x.lv ? `雨量已經到${RLV[x.lv]}門檻` : u ? `未來 72 小時可能到${RLV[u]}門檻${f[4] ? `，最快 ${at(f[4])}` : ''}` : `目前 ${x.p.find(v=>v != null) ?? 0}%，72 小時內最高約 ${pk(x)}%`}`; };
    const L = [], hot = A.filter(([, x])=>x.lv || up(x));
    //  省道每 5 公里一段：歷年災情與雨量（ask/road_seg.json），縣市機率在 R.prob、路段在縣市內的順序在 R.rank
    const same = G && G.asof === R.segv && R.prob, S = G && G.s ? G.s.map((s, i)=>({r:s[0], a:s[1], b:s[2], tw:s[3], n:s[4], m:s[5], k:same ? R.rank[i] : 0})).filter(s=>line ? s.r === line : !p || s.tw.startsWith(name(p))) : [];
    const sn = s=>`${s.r} ${Math.floor(s.a)}–${Math.ceil(s.b)} 公里${line || !p ? `（${s.tw}）` : p.t ? '' : `（${s.tw.slice(3)}）`}`, day = n=>{ const d = addDay(new Date(ms + 288e5).toISOString().slice(0, 10), n); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
    const segs = ()=>{
      const W = [...S].sort((x, y)=>y.m - x.m || y.n - x.n).filter(s=>s.m).slice(0, 3), cs = same ? [...new Set(S.map(s=>s.tw.slice(0, 3)))].sort((x, y)=>Math.max(...R.prob[y] || [0]) - Math.max(...R.prob[x] || [0])) : [];
      const hi = cs.filter(c=>R.prob[c] && Math.max(...R.prob[c]) >= 10).slice(0, 6).sort(byC), days = c=>{ const q = R.prob[c].map(pcls); return q.every(x=>x === q[0]) ? `都是${PB[q[0]]}` : q.map((x, n)=>`${day(n)} ${PB[x]}`).join('、'); };
      if(cs.length) L.push(hi.length ? `未來 3 天縣市內省道傳出較嚴重落石坍方的機率：\n${hi.map(c=>`${c}：${days(c)}`).join('\n')}` : `未來 3 天${cs.length > 3 ? '各縣市' : cs.sort(byC).join('、')}省道傳出較嚴重落石坍方的機率都在一成以下。`);
      if(hi.length && (p || line)){ const X = S.filter(s=>hi.includes(s.tw.slice(0, 3))).sort((x, y)=>x.k - y.k).slice(0, 5); if(X.length) L.push(`${line || nick(p)}路段順序（縣市內排名）：\n${X.map(s=>`${line && hi.length > 1 ? s.tw.slice(0, 3) : ''}第 ${s.k}　${sn(s)}`).join('\n')}`); }
      if((line || p) && W.length) L.push(`${G.from} 年以來最常出狀況的路段（只算坍方、土石流或封路較久的落石）：\n${W.map(s=>`${sn(s)}：${s.m} 天`).join('\n')}`);
    };
    if(line && !A.length){ if(!S.length) return `${line}沒有公路局訂雨量門檻的監控路段，也沒有查到落石坍方的紀錄。`; segs(); if(!L.length) return `${line}沒有公路局訂雨量門檻的監控路段，過去也很少有較嚴重的落石坍方。`; L.push(`（資料時間 ${+R.at.slice(5, 7)}/${+R.at.slice(8, 10)} ${R.at.slice(11, 16)}）`); return L.join('\n'); }
    if(hot.length) L.push(`${line || (p ? nick(p) : '全臺')}要留意的監控路段有 ${hot.length} 段：\n${hot.slice(0, 6).map(one).join('\n')}`);
    else if(A.length) L.push(`${line || (p ? nick(p) : '全臺')}的公路局監控路段，未來 72 小時雨量看起來都到不了公路局預警門檻。${A.length > 1 ? '最接近的是' : ''}\n${A.slice(0, line || p ? 3 : 4).map(one).join('\n')}`);
    else if(p) L.push(`${nick(p)}沒有公路局監控路段。`);
    segs();
    if(!line && R.town){
      const T = Object.entries(R.town).filter(([k])=>!p || k.startsWith(name(p))).map(([k, D])=>[k, ...[0, 2].map(i=>D.slice(0, 3).reduce((m, d, n)=>d && d[i + 1] > m[1] ? [d[i], d[i + 1], n] : m, [0, 0, 0]))]);
      if(p && p.t && T.length) L.push(`未來 3 天道路坡災${odds(T[0][1][0], T[0][1][1])}、道路積淹水${odds(T[0][2][0], T[0][2][1])}（過去颱風下到同樣雨量時，有傳出災情的鄉鎮比例）。`);
      else [['道路坡災', 1], ['道路積淹水', 2]].forEach(([n, i])=>{ const X = T.filter(x=>x[i][1] >= 15).sort((x, y)=>y[i][1] - x[i][1] || y[i][0] - x[i][0]).slice(0, 5); if(X.length) L.push(`未來 3 天比較可能有${n}的：${X.map(x=>`${p ? x[0].slice(3) : x[0]}（${odds(x[i][0], x[i][1])}）`).join('、')}`); });
    }
    L.push(`（資料時間 ${+R.at.slice(5, 7)}/${+R.at.slice(8, 10)} ${R.at.slice(11, 16)}）`);
    return L.join('\n');
  }
  // ── 物資、維生服務、救災資源（ask/supply.json）──
  const SUPN = {cvs:'便利商店', super:'超市、量販店', hw:'五金行', market:'市場', psvc:'台電', wsvc:'自來水', gsvc:'天然氣、瓦斯行', tsvc:'電信門市'}, RESN = ['發電機', '抽水機', '衛星電話與偏鄉無線電', '供水與淨水設備', '搶通機具', '沙包'], RESU = ['臺', '臺', '支（套）', '臺', '輛', '包'];
  const sumSup = (S, p)=>Object.entries(S).filter(([k])=>!p || k.startsWith(name(p)));
  //  幾人份給幾個人可以撐幾天：存量 ÷（人數 × 每天用量），食物和水取先用完的（同美國 CDC 的物資消耗率算法）；1 人份＝1 餐，一天 3 餐、水 7.5 公升
  function lastText(q){
    const n = re=>{ const m = q.replace(/,/g, '').match(re); return m ? +m[1] : 0; };
    const f = n(/(\d+)人份/), w = n(/(\d+(?:\.\d+)?)(?:公升|升|[lL])/), ppl = n(/(\d+)(?:個|位|名)?(?:人(?!份)|民眾|災民)/); if(!ppl || !f && !w) return '';
    const days = x=>x < 1 ? '不到 1 天' : `${Math.floor(x)} 天`, a = f / ppl / 3, b = w / ppl / 7.5, N = ppl.toLocaleString();
    if(f && w) return `${N} 個人一天 3 餐，食物 ${f.toLocaleString()} 人份可以供應${days(a) === '不到 1 天' ? '' : ' '}${days(a)}；水 ${w.toLocaleString()} 公升可以供應${days(b) === '不到 1 天' ? '' : ' '}${days(b)}（每人一天 7.5 公升）。\n${Math.floor(a) === Math.floor(b) ? '兩樣差不多同時用完。' : `${a < b ? '食物' : '水'}會先用完，所以實際只能供應${Math.min(a, b) < 1 ? '' : ' '}${days(Math.min(a, b))}。`}`;
    if(f) return `${f.toLocaleString()} 人份給 ${N} 個人吃，一天 3 餐，可以供應${a < 1 ? '' : ' '}${days(a)}。\n水要另外算：${N} 個人一天要 ${Math.ceil(ppl * 7.5).toLocaleString()} 公升，飲用水不足時，食物存量再多也無法彌補。`;
    return `${w.toLocaleString()} 公升的水給 ${N} 個人用，每人一天 7.5 公升，可以供應${b < 1 ? '' : ' '}${days(b)}。`;
  }
  //  整備量能（ask/capacity.json，capacity.py 產生）：五項各自和標準比；sc＝0 只有坡地災害、1 起為 24 小時各級雨量（capacity.json 的 rain）、'f' 依預報
  const CPN = ['避難收容量能', '脆弱族群後送', '物資存量', '對外交通', '基礎維生設施'];
  //  短時降雨與水氣（nowcast.py、vapor.py 每 10 分鐘更新，放在 live 分支）
  const LIVE = 'https://raw.githubusercontent.com/chiao-ntu/rainfall-monitor/live/now/meta.json';
  function nowText(M, p, q, ms){
    const r = M && M.radar, V = M && M.vapor;
    if(/水氣|剖面/.test(q)){
      if(!V || !V.step) return '水氣通量的資料我現在還沒有，晚一點再問我一次。';
      const m = V.step.reduce((a, b)=>b[1] > a[1] ? b : a), v = Math.round(m[1] / 10) * 10, k = m[0];
      return `氣象署 WRF 預報，臺灣上空的整層水氣通量最大約 ${v} kg/(m·s)，在 ${+k.slice(4, 6)}/${+k.slice(6, 8)} ${k.slice(8, 10)} 時前後，${v >= 750 ? '算強，山區容易有持續性的大雨' : v >= 250 ? '有明顯的水氣進來' : '水氣不多'}。\n按「短時監測」選「水氣」，可以在地圖上拉一條線看剖面。`;
    }
    if(!r) return '短時降雨的資料我現在還沒有，晚一點再問我一次。';
    const t0 = Date.parse(r.t), old = (ms - t0) / 6e4, hm = d=>new Date(d + 288e5).toISOString().slice(11, 16), rg = ([a, b])=>b < 1 ? '沒有明顯降雨' : Math.round(a) >= Math.round(b) ? `約 ${Math.round(b)} 毫米` : a < 1 ? `最多 ${Math.round(b)} 毫米` : `${Math.round(a)} 到 ${Math.round(b)} 毫米`;
    if(old > 60) return `雷達資料停在 ${hm(t0)}，我沒辦法判斷接下來的雨，請先看氣象署的雷達。`;
    if(!r.fc) return r.warm ? '雷達資料剛開始累積，大約半小時後才能推估。' : `${hm(t0)} 的雷達看起來，全臺沒有明顯降雨。`;
    const line = v=>v.map((x, i)=>`到 ${hm(t0 + (i + 1) * 36e5)}：${rg(x)}`).join('\n'), end = '\n前面是平均，後面是可能最大。第 3 小時比較不準，新生對流也推估不到。';
    if(p && p.t){ const v = r.towns[name(p)]; return v ? `${nick(p)}未來 3 小時，每小時的雨量：\n${line(v)}${end}` : `${hm(t0)} 的雷達看起來，${nick(p)}未來 3 小時沒有明顯降雨。`; }
    const K = Object.entries(r.towns).filter(([k])=>!p || k.startsWith(p.c)).map(([k, v])=>[k, Math.max(...v.map(x=>x[1])), v]).filter(x=>x[1] >= 1).sort((a, b)=>b[1] - a[1]).slice(0, 5);
    return K.length ? `${p ? nick(p) : '全臺'}未來 3 小時雨最大的地方（1 小時可能最大）：\n${K.map(([k, m, v])=>`${p ? k.slice(3) : k} ${Math.round(m)} 毫米（${hm(t0 + (v.findIndex(x=>x[1] === m) + 1) * 36e5)} 前）`).join('\n')}\n第 3 小時比較不準，新生對流也推估不到。` : `${hm(t0)} 的雷達看起來，${p ? nick(p) : '全臺'}未來 3 小時沒有明顯降雨。`;
  }
  //  各雨量會淹到幾棟建物（bld/town.json，bld_pack.py）
  function d3Text(B, p, mm = 0){
    if(!B || !B.t) return '建物資料我現在讀不到，等一下再問我一次。';
    const K = Object.keys(B.t).filter(k=>!p || k.startsWith(p.c + (p.t || ''))), T24 = Array.isArray(B.step) ? B.step : B.step['24'], at = m=>{ let i = 0; while(i < T24.length - 1 && T24[i + 1] <= m) i++; return i; }, M0 = mm || 500, n = (k, m)=>B.t[k][1][at(m)].reduce((a, b)=>a + b, 0), all = f=>K.reduce((a, k)=>a + f(B.t[k]), 0), N = v=>v.toLocaleString();
    if(!K.length) return '這裡沒有建物資料。';
    const L = [...new Set([200, 350, 500, 650, ...(T24.includes(1000) ? [1000] : []), ...(mm ? [T24[at(mm)]] : [])])].sort((a, b)=>a - b).map(m=>[m, K.reduce((a, k)=>a + n(k, m), 0)]), z = all(v=>v[3][0]), y = all(v=>v[3][1]);
    let s = `${p ? nick(p) : '全臺'}有 ${N(all(v=>v[0]))} 棟建物。24 小時雨量不同，周圍會淹 0.3 公尺以上的有：\n${L.map(([m, v])=>`${m.toLocaleString()} 毫米：${N(v)} 棟${m > 650 ? '（依地形推估）' : ''}`).join('\n')}`;
    if(K.length > 1) s += `\n${T24[at(M0)].toLocaleString()} 毫米時最多的是${K.map(k=>[k, n(k, M0)]).filter(x=>x[1]).sort((a, b)=>b[1] - a[1]).slice(0, 5).map(([k, v])=>`${p ? k.slice(3) : k} ${N(v)} 棟`).join('、')}。`;
    const T5 = all(v=>(v[5] || [])[at(M0)] || 0), U5 = all(v=>(v[6] || [])[at(M0)] || 0);
    if(T5 || U5) s += `\n${T24[at(M0)].toLocaleString()} 毫米時${T5 ? `估計有 ${N(T5)} 棟沒有不淹水的樓層，無法垂直避難` : ''}${T5 && U5 ? '；' : ''}${U5 ? `另外 ${N(U5)} 棟淹 1 公尺以上但樓層不明` : ''}。`;
    if(z || y) s += `\n在${[z ? `土石流影響範圍內的有 ${N(z)} 棟` : '', y ? `大規模崩塌影響範圍內的有 ${N(y)} 棟` : ''].filter(Boolean).join('，')}。`;
    return s + '\n按「看 3D」可以看是哪些建物，右邊面板有村里彙整和每一棟的清單可以下載。';
  }
  const capHow = C=>[`五項各看各的，不加總，因為一項不足不能靠別項補：水不夠，便當再多也沒用。英國的 NEWS2 病況評分也是這樣，單一項目嚴重就要處理。`,
    `收容：可用收容所可收容多少人，對上要收容的人數。會去收容所的比例用 NCDR 整理的 37 場颱風豪雨，土石流三到五成、水災六到七成。`,
    `後送：受影響的機構有沒有路可以避開坡災影響範圍、也不經過淹水 0.3 公尺以上的地方（Pregnolato 等人 2017）。`,
    `物資：存量除以人數和每天用量，食物跟水取先用完的，再和安全存量日數比。衛福部訂 ${C.days[''][0]} 天，${Object.entries(C.days).filter(([k])=>k).map(([k, v])=>`${k} ${v[0]} 天`).join('、')}，取比較嚴的。`,
    `交通：易成孤島地區有沒有路可以避開影響範圍。維生：供水的淨水場、當地的變電所會不會受影響。`, `沒有資料的我會直接說沒有，不會當成沒問題。`].join('\n');
  //  沒講雨量就看預報；預報還沒有影響、又沒有指定日子的，再說一種下大雨的情境，不要只回「不需要」
  function capText(C, N, p, q, A0){
    if(!C || !C.t) return '整備量能的資料還沒更新，晚一點再問我。';
    if(!askMm(q) && !WHEN.test(q) && !/預報|這幾天|未來/.test(q)){ const c = A0 ? A0.c : (N && N.cap) || {}, K = Object.keys(C.t).filter(k=>!p || k.startsWith(name(p))); if(!/(怎麼|如何|標準|依據).{0,6}(算|訂|評估|判斷|來)|依據|標準是(什麼|多少)/.test(q) && !K.some(k=>c[k] != null)) return `${A0 ? A0.n : '未來 3 天'}的雨量還沒有影響。\n${capText(C, N, p, q + ' 500 毫米', A0)}`; }
    if(/(怎麼|如何|標準|依據).{0,6}(算|訂|評估|判斷|來)|依據|標準是(什麼|多少)/.test(q)) return capHow(C);
    const m = askMm(q), f = !m && !!(A0 || N && N.cap), sc = m ? (i=>i < 0 ? C.rain.length : i + 1)(C.rain.findIndex(v=>v >= m)) : 3, cap = A0 ? A0.c : (N && N.cap) || {}, tn = A0 ? A0.n : '未來 3 天';
    const at = k=>f ? cap[k] == null ? -1 : cap[k] : sc, st = k=>at(k) < 0 ? '00000' : C.t[k].s[at(k)], K = Object.keys(C.t).filter(k=>!p || k.startsWith(name(p)));
    const only = [/收容|住/, /後送/, /物資|存糧|糧食|食物/, /替代道路/, /維生設施/].map((x, n)=>x.test(q.replace(/撐[得不]住/g, '')) ? n : -1).filter(n=>n >= 0), IX = only.length ? only : [0, 1, 2, 3, 4];      // 只問某一項就只回那一項
    const w = f ? `照${tn}的預報，強降雨時` : `如果 24 小時下 ${C.rain[sc - 1].toLocaleString()} 毫米`, r = v=>(v >= 100 ? Math.round(v / 10) * 10 : v).toLocaleString();
    if(p && p.t){
      const k = K[0], e = C.t[k]; if(!e) return `${nick(p)}的整備量能資料還沒算出來。`;
      const i = at(k), S = st(k); if(i < 0) return `${nick(p)}${tn}的雨量還沒有影響。想看豪雨時哪一項量能先不足，可以問我「${short(p.t)} 500 毫米撐得住嗎」。`;
      const A = (e.ex || []).filter(x=>x[2][i]), no = A.filter(x=>x[3][i] === 0), L = (e.life || [])[i] || [], n = e.need && e.need[i], sk = e.stock;
      const T = [n && n[1] ? S[0] === '9' ? '收容所沒寫適用哪種災害，無法判斷夠不夠' : `估計 ${r(n[0])} 到 ${r(n[1])} 人要收容（只算土石流和大規模崩塌），可用收容所可收容 ${r(e.cap[i])} 人` : e.who && e.who[i] && e.who[i][0] ? `沒有坡地災害的收容需求；水災大約 ${r(e.who[i][0])} 人受影響，多半就地垂直避難，有需要的再另外處理` : '沒有受影響的人',
        A.length ? `${A.length} 處受影響${no.length ? `，${no.length === A.length ? '' : `其中 ${no.length} 處`}到醫院的路都會經過災害影響範圍：${no.slice(0, 4).map(x=>x[0].replace(k, '')).join('、')}${no.length > 4 ? '等' : ''}` : '，到醫院的路都避得開災害影響範圍'}` : '沒有機構或病患在影響範圍內',
        !sk ? '沒有數量資料' : sk.length < 3 ? `沒有數量資料，易成孤島地區照標準要備 ${sk[0].toLocaleString()} 人份（${sk[1]} 天）` : `${sk[2] < 1 ? '存量不足 1 天' : `可以供應 ${Math.floor(sk[2])} 天`}，${sk[3]}先用完，標準是 ${sk[1]} 天`,
        e.iso ? `${e.iso[1].toLocaleString()} 人住在易成孤島地區${e.iso[2] ? `，${e.iso[2] === e.iso[1] ? '都' : `${e.iso[2].toLocaleString()} 人`}沒有替代道路` : '，都還有替代道路'}` : '沒有易成孤島地區',
        S[4] === '9' ? '沒有設施資料' : L.length ? `${L.slice(0, 3).join('、')}${L.length > 3 ? `等 ${L.length} 處` : ''}會受影響` : '供水和變電設施都不受影響'];
      const G = [['2', '低於標準'], ['1', '要確認'], ['9', '沒有資料'], ['0', only.length ? '達到標準' : '沒問題的']].map(([v, h])=>{ const X = IX.filter(x=>S[x] === v); return !X.length ? '' : v === '0' && !only.length ? `${h}：${X.map(x=>CPN[x]).join('、')}` : `【${h}】\n${X.map(x=>`${CPN[x]}：${T[x]}`).join('\n')}`; }).filter(Boolean);
      return `${w}，${nick(p)}：\n${G.join('\n')}`;
    }
    if(f && !K.some(k=>at(k) >= 0)) return `${p ? nick(p) : '全臺'}${tn}的雨量還沒有影響。想看豪雨時哪一項量能先不足，可以問我「${p ? p.c.slice(0, 2) : '全臺'} 500 毫米撐得住嗎」。`;
    const R = [0, 1, 2, 3, 4].map(n=>IX.includes(n) ? K.filter(k=>st(k)[n] === '2') : []), un = IX.includes(2) ? K.filter(k=>st(k)[2] === '9').length : 0;
    if(only.length === 1 && only[0] === 2 && un === K.length) return `${p ? nick(p) : '全臺'}的物資存量都還沒有數量資料，沒辦法判斷夠不夠。`;
    if(!R.some(x=>x.length)) return `${w}，${p ? nick(p) : '全臺'}${only.length ? only.map(n=>CPN[n]).join('、') : ''}沒有低於標準的${only.length ? '鄉鎮市區' : '項目'}。${un ? `不過物資還有 ${un} 個鄉鎮市區沒有數量資料。` : ''}`;
    return `${w}，${p ? nick(p) : '全臺'}低於標準的有：\n${R.map((x, n)=>x.length ? `${CPN[n]} ${x.length} 個：${x.slice(0, p ? 12 : 5).map(k=>p ? k.slice(3) : k).join('、')}${x.length > (p ? 12 : 5) ? '等' : ''}` : '').filter(Boolean).join('\n')}\n${un ? `物資有 ${un} 個鄉鎮市區沒有數量資料，還判斷不了。` : ''}`.trim();
  }
  function supplyText(S, F, p, topic, H){
    if(!Object.keys(S).length) return '這份資料我還在整理，過一陣子再問我。';
    const A = sumSup(S, p), w = p ? nick(p) : '全臺', L = [];
    const cnt = k=>A.reduce((n, [, t])=>n + ((t[k] || [0])[0] || 0), 0), ex = k=>[...new Set(A.flatMap(([, t])=>(t[k] || [0, []])[1]))].filter(x=>!Object.values(SUPN).includes(x)).slice(0, 5), built = ['cvs', 'super', 'psvc', 'tsvc'].some(k=>Object.values(S).some(t=>t[k]));
    if(topic === 'res'){
      const q = A.reduce((m, [, t])=>t.res ? m.map((v, i)=>v + t.res[0][i]) : m, [0, 0, 0, 0, 0, 0]);
      if(!q.some(Boolean)) return `${w}在消防署的救災資源資料庫裡沒有登記這類設備。`;
      const T = A.flatMap(([k, t])=>t.res ? t.res[1].map(x=>[k, ...x]) : []).sort((x, y)=>y[2][4] * 5 + y[2][0] + y[2][1] - x[2][4] * 5 - x[2][0] - x[2][1]).slice(0, p && p.t ? 5 : 4);
      return `${w}登記的救災資源：${q.map((v, i)=>v ? `${RESN[i]} ${v.toLocaleString()} ${RESU[i]}` : '').filter(Boolean).join('、')}。\n數量比較多的單位：\n${T.map(x=>`${x[1]}：${x[2].map((v, i)=>v ? `${RESN[i]} ${v.toLocaleString()}` : '').filter(Boolean).join('、')}`).join('\n')}`;
    }
    if(topic === 'supply'){
      if(!built) L.push(`${w}的商店點位我還在整理。`);
      else {
        const reg = A.reduce((n, [, t])=>n + (t.reg || 0), 0);
        L.push(`${w}地圖上查得到${['cvs', 'super', 'hw', 'market'].map(k=>`${SUPN[k]} ${cnt(k).toLocaleString()} 處`).join('，')}${reg ? `；五大超商登記有 ${reg.toLocaleString()} 家` : ''}。`);
        if(p && p.t && ex('super').length) L.push(`超市、量販店：${ex('super').join('、')}`);
      }
      if(p && cnt('stock')) L.push(`縣府公開的物資存放點有 ${cnt('stock')} 處${p.t ? `：${A.flatMap(([, t])=>(t.stock || [0, []])[1]).slice(0, 6).join('、')}` : ''}（114 年清單，只有地點，沒有數量）。`);
      const I = Object.entries(F).filter(([k])=>!p || k.startsWith(name(p))).flatMap(([k, t])=>(t.iso || []).map(x=>[k, ...x])), pop = I.reduce((n, x)=>n + (x[3] || 0), 0), lone = I.filter(x=>x[9]).sort((x, y)=>(y[3] || 0) - (x[3] || 0));
      if(pop) L.push(`易成孤島地區 ${I.length} 處共 ${pop.toLocaleString()} 人，食物跟水照標準各要備 ${I.reduce((n, x)=>n + (x[10] ? x[10][0] : (x[3] || 0) * 30), 0).toLocaleString()} 人份。${lone.length ? `其中 ${lone.length} 處對外中斷時走不到超商、超市、五金行或加油站（${lone.reduce((n, x)=>n + (x[3] || 0), 0).toLocaleString()} 人），只能靠事先存放的物資${p && p.t ? '' : `；人口比較多的是${lone.slice(0, 4).map(x=>`${x[0].slice(p ? 3 : 0)}${x[1]}`).join('、')}`}。` : ''}`);
      if(pop) L.push('（1 人份是 1 個人 1 餐，一天 3 餐：食物 700 大卡、水 2.5 公升）');
      return L.join('\n');
    }
    const h = A.length ? Object.entries(H || {}).filter(([k])=>!p || k.startsWith(name(p))).reduce((m, [, v])=>m.map((x, i)=>x + (v[i + 2] || 0)), [0, 0, 0, 0]) : [0, 0, 0, 0];
    L.push(built ? `${w}查得到的服務據點：${['psvc', 'wsvc', 'gsvc', 'tsvc'].map(k=>`${SUPN[k]} ${cnt(k).toLocaleString()} 處`).join('，')}。` : `${w}的服務據點我還在整理。`);
    if(p && p.t) ['psvc', 'wsvc', 'gsvc', 'tsvc'].forEach(k=>{ if(ex(k).length) L.push(`${SUPN[k]}：${ex(k).slice(0, 3).join('、')}`); });
    if(h.some(Boolean)) L.push(`111 到 113 年颱風期間通報過${[['停電或電桿受損', 0], ['停水', 1], ['瓦斯管線受損', 2], ['電信中斷', 3]].filter(([, i])=>h[i]).map(([n, i])=>`${n} ${h[i].toLocaleString()} 件`).join('、')}。`);
    return L.join('\n');
  }

  // ── 防災知識：每一則都有官方出處（ask/know.json），問「是什麼、標準、怎麼辦」時先查這裡 ──
  const DEF = /標準|定義|意思|差(別|在哪)|(是|要|算|到)幾(毫米|級|度)|怎麼(分|算|看|辦|做|報|準備)|分(級|幾級)|是什麼|什麼(是|叫)|(多少|幾毫米|多大|多深|幾度|幾級)(才|就)?(算|會|叫|能|可以)|(要|該|應該)(準備|帶|注意)(什麼|哪些)?|準備(什麼|哪些)|前兆|徵兆|預兆|可以(開|騎|走)|能(不能)?(開|騎|走|過)|電話|幾號|代表什麼/;
  const DIRECT = /避難包|防災包|停班|停課|颱風假|山鳴|112|前兆|徵兆|降雨機率/;
  function knowText(K, q, free){ if(!K || !(free || DEF.test(q) || DIRECT.test(q))) return null; const r = K.k.find(x=>new RegExp(x[1], 'i').test(q)); return r ? {text:`${r[2]}\n出處：${r[3]}`, link:['看官方說明', r[4]], id:r[0]} : null; }

  // ── 幾點開始下：氣象署鄉鎮預報逐 3 小時降雨機率 ──
  function startText(b, p, w, ms){
    const K = Object.keys(b.t).filter(k=>!p || k.startsWith(name(p)) && (!p.t || k === name(p))), S = K.map(k=>b.t[k][11] || []).filter(x=>x.length); if(!S.length) return '現在拿不到逐 3 小時的降雨機率，晚點再問我一次。';
    if(!p) return '你要看哪裡的？跟我說縣市或鄉鎮市區就好。';
    const n = Math.max(...S.map(x=>x.length)), now = Math.max(0, Math.floor((ms + 288e5 - Date.parse(b.base)) / 108e5)), V = [...Array(n)].map((_, i)=>{ const q = S.map(x=>x[i]).filter(x=>x != null).sort((x, y)=>x - y); return q.length ? q[q.length >> 1] : null; });
    const at = i=>`${fmtDay(b.base, Math.floor(i / 8))}${String(i % 8 * 3).padStart(2, '0')} 時`, a = Math.max(now, w.a > w.off ? w.a * 8 : 0), z = w.a > w.off ? Math.min(n, (w.b + 1) * 8) : n, who = p.t ? nick(p) : `${nick(p)}多數鄉鎮市區`;
    if(a >= n) return '逐 3 小時的預報只到三天左右，再後面還看不到幾點。'; if(V[a] >= 50 && a === now){ let e = a; while(e < n && V[e] >= 50) e++; return `${who}現在降雨機率就有 ${V[a]}%${e < n ? `，到 ${at(e)}降到 ${V[e]}%` : '，而且這幾天都偏高'}。\n這是氣象署逐 3 小時的降雨機率。`; }
    for(let i = a; i < z; i++) if(V[i] >= 50 && (i === a || V[i - 1] < 50)){ let e = i; while(e < n && V[e] >= 50) e++; return `${who}大概 ${at(i)}開始，降雨機率${i ? `從 ${V[i - 1]}% ` : ''}升到 ${V[i]}%${e < n ? `，${at(e)}以後降到 ${V[e]}%` : ''}。\n這是氣象署逐 3 小時的降雨機率，前後差個幾小時都有可能。`; }
    const m = Math.max(...V.slice(a, z).map(x=>x || 0)); return `${who}${w.a > w.off ? '那段時間' : '這幾天'}降雨機率最高 ${m}%，沒有哪個時段明顯會下。`;
  }

  // ── 要不要帶傘、適不適合出門：把雨、降雨機率、風、浪、警戒合起來講，最後怎麼決定還是看你 ──
  const GO = /帶傘|帶雨(具|衣)|雨具|(適合|可以|能|要|好).{0,9}(出門|出遊|出去玩|去玩|郊遊|爬山|登山|健行|露營|溯溪|戲水|玩水|泡溫泉|釣魚|海邊|衝浪|騎車|上山|洗車|晒衣服|曬衣服|晒棉被|曬棉被|烤肉|野餐)/, HILL = /爬山|登山|健行|露營|溯溪|戲水|玩水|上山|溫泉/, SEA = /釣魚|海邊|衝浪|戲水/;
  function goText(b, p, w, q){
    const t = b.t[name(p)]; if(!t) return `我這邊查不到${nick(p)}的預報，不好意思。`; const i = Math.min(w.a, t[0].length - 1), D = t[0][i], pop = (t[10] || [])[i], bf = (t[7] || [])[i], wv = (t[9] || [])[i], d = i === w.off ? '今天' : i === w.off + 1 ? '明天' : fmtDay(b.base, i), L = [];
    const hi = Math.max(D[0], D[2] || 0), wetP = pop == null ? hi >= 1 : pop >= 30;
    L.push(`${nick(p)}${d}${pop == null ? '' : `降雨機率最高 ${Math.round(pop)}%，`}雨量${D[0] < 1 ? '' : '大概'} ${mm(D[0])} 毫米${hi >= D[0] + 5 ? `，多的話到 ${Math.round(hi)} 毫米` : ''}。`);
    if(/傘|雨具|雨衣/.test(q)) L.push(pop != null && pop >= 70 || D[0] >= 5 ? '帶著比較好。' : wetP ? '不一定會下，怕淋濕的話帶著比較保險。' : '應該用不到。');
    else if(/洗車|衣服|棉被/.test(q)) L.push(wetP || D[0] >= 1 ? '可能會白忙一場，等乾一點的日子吧。' : '看起來沒問題。');
    else {
      const bad = [], h = b.hw[p.c]; if(hi >= 80) bad.push('雨量可能到大雨的標準（24 小時 80 毫米）'); if(h) bad.push(`${cn(p.c)}現在有${h[0]}特報`); if(official(b, name(p)).length) bad.push('水保署在這裡發布了土石流或大規模崩塌警戒'); if(bf >= 7) bad.push(`風大約 ${bf} 級`); if(SEA.test(q) && wv >= 2) bad.push(`浪高大約 ${wv} 公尺`);
      const e = etr(t); if(HILL.test(q) && t[2] >= 50) bad.push(`前幾天下的雨還沒退（ETR2% ${Math.round(t[2])}%）`); if(HILL.test(q) && e && e['24h'] && e['24h'][2] >= 70) bad.push('接下來一天可能接近坡地警戒值');
      L.push(bad.length ? `要注意的是：${bad.join('、')}。這種狀況我會改天再去。` : HILL.test(q) ? `目前沒看到要特別擔心的。${hi >= 10 ? '不過山區午後的雨變化快，溪水變濁或變大就離開溪邊。' : '出發前再看一次特報，溪水變濁或變大就離開溪邊。'}` : `目前沒看到要特別擔心的${wetP ? '，記得帶雨具' : ''}。`);
    }
    return L.join('\n');
  }
  // ── 正在淹水、退水：淹水感測器（flood_sensor.py，每 10 分鐘） ──
  function floodNow(M, p){
    const F = M && M.flood; if(!F) return '';
    const old = Date.now() / 6e4 - F.at > 60, T = F.top.filter(x=>!p || x[0].startsWith(name(p))), nm = {1:'還在漲', '-1':'正在退', 0:'沒什麼變化'};
    if(old) return ''; if(!F.wet) return `淹水感測器目前都沒有量到 0.1 公尺以上的積水（全臺 ${F.ok.toLocaleString()} 支有回報）。`;
    if(p && !T.length) return F.wet > F.top.length ? '' : `${nick(p)}的淹水感測器目前沒有量到 0.1 公尺以上的積水。`;
    return `淹水感測器量到${p ? nick(p) : `全臺 ${F.wet} 處`}積水${p ? '' : `，${F.deep} 處在 0.3 公尺以上，${F.down} 處正在退`}：\n${T.map(x=>`${p && p.t ? '' : `${x[0]} `}${x[1]}　${(x[2] / 100).toFixed(2)} 公尺，${nm[x[3]]}`).join('\n')}`;
  }

  // 閒聊與緊急狀況
  // ── 地標與「我這裡」：據點（ask/places.json，places.py）、觀光署景點（ask/spots.json），或網頁給的定位 ──
  const plain = s=>norm(s).replace(/國民小學/g, '國小').replace(/國民中學/g, '國中').replace(/國民中小學/g, '國中小').replace(/高級中學/g, '高中').replace(/(高級)?(工商|商工|農工|家商|工業|商業|海事)(職業學校)?/g, '$2').replace(/火車站|車站/g, '站').replace(/醫學院附設醫院/g, '醫院').replace(/榮民總醫院/g, '榮總').replace(/臺灣大學/g, '臺大').replace(/成功大學/g, '成大').replace(/紀念醫院/g, '醫院').replace(/國際(機場|航空站)|航空站/g, '機場').replace(/交通部民用航空局/g, '').replace(/^(臺灣)?臺北機場$/, '松山機場').replace(/^高雄機場$/, '小港機場').replace(/^臺中機場$/, '清泉崗機場');
  const GENERIC = /^(社區|里民|村民|市民|老人|綜合|多功能|聯合|文康|休閒|戶外|室內|室外)*(活動中心|集會所|圖書館|體育館|公園|停車場|公所|派出所|分駐所|消防分隊|運動公園|文化中心|大?禮堂|操場|教室|停機坪|部落|車?站|營區|露營區|漁港|醫院|國小|國中|高中)(-?(室內|室外|戶外))?$/, LK = ['st_hsr', 'st_tra', 'st_mrt', 'airport', 'hosp', 'school', 'spot', 'eoc', 'port', 'tribe', 'camp', 'fire', 'police', 'shelter'], LN = {st_hsr:'高鐵站', st_tra:'臺鐵站', st_mrt:'捷運站', airport:'機場', hosp:'醫院', school:'學校', eoc:'應變中心', port:'港口', tribe:'部落', camp:'露營場', fire:'消防單位', police:'警察機關', shelter:'收容所', nurse:'護理之家', care:'老人福利機構', disab:'身障機構', stock:'物資存放點'};
  const km = (a, b)=>Math.hypot((a[0] - b[0]) * 111.32 * Math.cos((a[1] + b[1]) * Math.PI / 360), (a[1] - b[1]) * 110.6), DIR8 = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'], toward = (a, b)=>DIR8[(Math.round(Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) / Math.PI * 4) + 8) % 8], far = d=>d < 1 ? `${Math.max(10, Math.round(d * 100) * 10)} 公尺` : `${d.toFixed(1)} 公里`;
  let LM = null;
  function landmarks(P, S, idx){
    if(LM && LM.of === P) return LM; const m = new Map(), O = [], skip = new Set(Object.entries(idx).flatMap(([c, v])=>[c, c.slice(0, 2), ...v[1], ...v[1].map(short)])), add = (n, o)=>{ if(n.length < 3 && !/^.大$/.test(n) || skip.has(n) || GENERIC.test(n)) return; const a = m.get(n); a ? a.includes(o) || a.push(o) : m.set(n, [o]); };
    P.s.forEach((s, i)=>{ const o = {i, n:s[0], c:[s[1] / 1e5, s[2] / 1e5], tw:s[3] < 0 ? '' : P.tw[s[3]], fl:w4(s[4]), w:s[4] || '', z:s[5] || [], k:s[6].map(r=>P.k[r[0]]), r:s[6]}; O.push(o); s[6].forEach((r, j)=>{ const k = P.k[r[0]]; if(!LK.includes(k)) return; const n = plain(r[3] || s[0]).replace(/[（(].*$/, ''), t = o.tw ? n.replace(o.tw, '').replace(o.tw.slice(0, 3), '') : n; for(const x of new Set([n, t, t.replace(/^[國縣市私]立|^臺灣(?=.{2}機場)/, '').replace(/(機場)第.航廈$/, '$1'), t.replace(/^.{2}[縣市](政府|[國縣市私]?立)?/, ''), /^st_/.test(k) ? t.replace(/^(臺鐵|高鐵|捷運)/, '') : '', /醫院$/.test(t) ? t.replace(/^.*(醫療|社團|財團)+法人/, '') : '', /醫院$/.test(t) && t.length > 5 ? t.replace(/^.*(醫療|社團|財團)+法人/, '').replace(/醫院$/, '') : '', k === 'airport' ? n.replace('松山', '臺北').replace('小港', '高雄').replace('清泉崗', '臺中') : '', t.replace(/^(臺灣基督長老教會|天主教|財團法人|國立|佛教|行政院|衛生福利部).{0,14}?(?=(馬偕|慈濟|亞東|新光|臺大|成大|聖母|輔仁|長庚|門諾|耕莘))/, '').replace(/醫療財團法人/, '')])) add(x, o); }); });
    if(S && S.s) for(const x of S.s) add(plain(x[0]).replace(/[（(].*$/, ''), {n:x[0], c:[x[1] / 1e5, x[2] / 1e5], tw:x[3], k:['spot'], r:[], fl:w4(x[4]), w:x[4] || '', z:x[5] || [], i:-1});
    return LM = {of:P, m, O, L:Math.max(...[...m.keys()].map(k=>Math.min(20, k.length)))};
  }
  //  問句裡最長的地標名稱 → [那幾處, 名稱]；同名的先用問句裡的縣市、上一個問到的縣市縮小
  function landmark(L, q, idx, last){
    const w = plain(q); for(let n = Math.min(L.L, w.length); n >= 2; n--) for(let i = 0; i + n <= w.length; i++){ const k = w.slice(i, i + n); if(n === 2 && !/^.大$/.test(k)) continue; let A = L.m.get(k); if(!A) continue; const P = places(w.replace(k, '｜'), idx), B = P.flatMap(p=>A.filter(o=>o.tw.startsWith(p.c + p.t))); if(B.length) A = B; else if(P.length) continue;      /* 地名要寫在地標名稱以外才拿來篩：「和平國小」不等於在和平區 */ if(A.length > 1 && last && last.c){ const C = A.filter(o=>o.tw === last.c + last.t), D = A.filter(o=>o.tw.startsWith(last.c)); if(C.length) A = C; else if(D.length) A = D; }
      A = [...A].sort((x, y)=>Math.min(...x.k.map(z=>LK.indexOf(z) + 1 || 99)) - Math.min(...y.k.map(z=>LK.indexOf(z) + 1 || 99))); if(A.every(o=>km(o.c, A[0].c) < (/^(st|air)/.test(A[0].k[0]) ? 4 : 1.2))) A = [A[0]]; return [A, k]; } return null;
  }
  const safeS = o=>!o.z.length && o.fl[2] === '0' && o.r.some(r=>o._k[r[0]] === 'shelter' && r[2] && r[2][0] & 5 && r[2][2] & 1 && !r[2][3]);      // 適用水災或土石流、有室內空間、位置確定
  function nearest(L, c, k, n, ok){ const K = L.of.k; return L.O.filter(o=>o.k.includes(k)).map(o=>(o._k = K, [km(c, o.c), o])).filter(x=>x[0] < 40 && (!ok || ok(x[1]))).sort((x, y)=>x[0] - y[0]).slice(0, n); }
  const zoneN = z=>z.some(x=>/LL|^D\d+$|大規模/.test(x)) && !z.some(x=>/DF/.test(x)) ? '大規模崩塌' : z.some(x=>/LL|大規模/.test(x)) ? '土石流和大規模崩塌' : '土石流';
  //  o＝{n 名稱, c 經緯度, tw, v 村里, fl 淹水四碼, z 影響範圍, k 身分, gps}
  //  要花多久：網頁用路網算（ctx.times，route.js），LINE 用直線距離乘 1.4 估
  const mins = s=>{ const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} 分` : `${Math.floor(m / 60)} 小時${m % 60 >= 5 ? ` ${Math.round(m % 60 / 5) * 5} 分` : ''}`; }, est = d=>({walk:d * 1172, moto:d * 210 + 60, car:d * 210 + 120}), took = t=>[t.walk != null && t.walk <= 5400 && `步行 ${mins(t.walk)}`, t.moto != null && `騎車 ${mins(t.moto)}`, t.car != null && `開車 ${mins(t.car)}`].filter(Boolean).join('、');
  async function spotNear(o, L, topic, ctx){
    const sh = o.k && o.k.includes('shelter'), S = nearest(L, o.c, 'shelter', topic === 'shelter' ? 5 : 2, x=>safeS(x) && (o.gps || km(x.c, o.c) > .03 || !sh)), H = !(o.k || []).includes('hosp') && (topic === 'hosp' || topic !== 'supply' && !(o.k || []).length) ? nearest(L, o.c, 'hosp', topic === 'hosp' ? 3 : 1) : [], G = topic === 'supply' && ctx && ctx.goods ? (await ctx.goods(o.c).catch(()=>[])).map(x=>[km(o.c, x.c), x]) : [], A = [...S, ...H, ...G];
    let T = A.map(x=>est(x[0])); if(ctx && ctx.times && A.length) T = await ctx.times(o.c, A.map(x=>x[1].c)).catch(()=>T); A.forEach((x, i)=>{ x[2] = T[i]; }); const by = (p, q)=>p[2].walk - q[2].walk; return {S:S.sort(by), H:H.sort(by), G};
  }
  function spotText(o, b, L, topic, W, N, am = 0){
    const p = {c:o.tw.slice(0, 3), t:o.tw.slice(3)}, t = b.t[o.tw], e = etr(t), w = o.w != null ? o.w : o.fl, m0 = w ? cd(w, 0) : Infinity, i = m0 <= 650 ? 0 : -1, A = [], sh = o.k && o.k.includes('shelter');
    A.push(o.gps ? `你在${o.tw}${o.v || ''}附近${o.acc > 300 ? `（定位誤差約 ${o.acc < 1000 ? Math.round(o.acc / 10) * 10 + ' 公尺' : (o.acc / 1000).toFixed(1) + ' 公里'}）` : ''}。` : `${o.n}在${o.tw}。${o.k && o.k.length > 1 ? `同時是${[...new Set(o.k.map(k=>LN[k]).filter(Boolean))].slice(0, 4).join('、')}。` : ''}`);
    const at = m=>{ const v = lv24(w, m); return v ? `會淹 ${DEP[v]}` : '還不會淹到 0.3 公尺'; }, big = m=>m > 650 ? '（超過水利署的模擬，是依地形推估）' : '';
    const fl = w == null ? '淹水圖資現在讀不到。' : (am ? `24 小時下 ${am.toLocaleString()} 毫米，周圍${at(am)}${big(am)}。` : '') + (m0 === Infinity ? am ? '' : '24 小時下到 2,000 毫米，周圍水深也不到 0.3 公尺。' : `24 小時下到 ${m0.toLocaleString()} 毫米，周圍就開始淹 0.3 公尺以上${am || m0 > 500 ? '' : `，500 毫米時${at(500)}`}${am ? '' : big(m0)}。`), zn = o.z.length ? `在${zoneN(o.z)}的影響範圍裡${sh ? '，雖然登記是收容所，不適用坡地災害' : ''}。` : '不在土石流和大規模崩塌的影響範圍裡。';
    topic === 'flood' ? A.push(fl, zn) : A.push(zn, fl);
    const n = W && W.f[o.tw], of = official(b, o.tw); if(t){ const D = t[0].slice(b._off || 0, (b._off || 0) + 3), hi = Math.max(...D.map(x=>x[2] || 0)); A.push(`${short(p.t)}未來 3 天一天最多${hi < 1 ? '不到 1 毫米' : `大概 ${mm(Math.max(...D.map(x=>x[0])))} 毫米，強降雨時 ${mm(hi)} 毫米`}${e && e['72h'] && t[2] != null ? `；ETR2% 現在 ${Math.round(t[2])}%，72 小時內最高約 ${rg(e['72h'][0], e['72h'][2] ?? e['72h'][1])}%` : ''}。`); }
    A.splice(1, 0, of.length ? `目前水保署在這裡發布了${of.some(x=>x[0] === 'r') ? '紅色' : '黃色'}警戒，疏散避難的通知由公所發布。` : i >= 0 && n && Math.max(...n) >= 0 ? '照預報的雨量，這幾天有機會淹水，低的地方可以先把東西墊高、車子移走。' : o.z.length && e && e['72h'] && (e['72h'][2] ?? e['72h'][1]) >= 70 ? '雨再下，離警戒值會愈來愈近，可以先把要帶的東西準備好，留意公所通知。' : '照現在的預報，這幾天看起來還好。雨如果變大，再看一次官方發布的警戒。');      // 先講判斷，再講為什麼
    const {S, H, G} = N, cap = x=>{ const r = x.r && x.r.find(r=>L.of.k[r[0]] === 'shelter' && r[2]); return r && r[2][1] ? `，可收容 ${r[2][1].toLocaleString()} 人` : ''; };
    if(G.length) A.push(`附近買得到或領得到東西的地方：\n${G.map(([, x, t])=>`${x.n}（${took(t)}）`).join('\n')}`);
    if(S.length && topic !== 'supply' && topic !== 'hosp') A.push(`最近、豪雨時可用的收容所：\n${S.map(([, x, t])=>`${x.n}（${took(t)}${cap(x)}）`).join('\n')}`);
    if(H.length) A.push(topic === 'hosp' ? `最近的醫院：\n${H.map(([, x, t])=>`${x.n}（${took(t)}）`).join('\n')}` : `最近的醫院是${H[0][1].n}（${took(H[0][2])}）。`);
    return A.join('\n');
  }
  //  怎麼去：從哪裡（沒說就是我的位置）到哪裡（地標，或最近的收容所、醫院、超商）
  async function wayText(q, L, idx, last, ctx){
    if(!L) return null; const m = /^從(.+?)(?:到|去|走到)(.+?)(怎麼|路線|要|需要|大概|多久|$)/.exec(q), one = s=>{ const f = s && landmark(L, s, idx, last); return f ? f[0][0] : null; }, K = [[/收容所|避難所/, 'shelter'], [/醫院|急診/, 'hosp'], [/超商|便利商店|超市|買東西|物資/, 'goods'], [/消防/, 'fire'], [/派出所|警察/, 'police']];
    let a = null, b = null, h = null; const kind = (K.find(x=>x[0].test(m ? m[2] : q)) || [])[1]; if(m && !/我(這|家|現在|的位置)?|這裡/.test(m[1])){ a = one(m[1]); if(!a) return {text:`我找不到「${m[1]}」。換個寫法，或說附近的學校、車站。`, more:[], topic:'way'}; } b = one(m ? m[2] : q.replace(/怎麼|路線|多久/g, '')); if(!b && !kind) return m ? {text:`我找不到「${m[2]}」。換個寫法，或說附近的學校、車站。`, more:[], topic:'way'} : null;
    if(!a){ if(!b && last && last.s && !last.s.gps) a = last.s; else{ h = await ctx.here(); if(typeof h === 'string') return {text:h, more:[], topic:'here'}; a = {c:h.c, n:'我的位置'}; } }
    if(!b){ const G = kind === 'goods' ? (await ctx.goods(a.c)).filter(x=>x.k !== 'fuel').map(x=>[km(a.c, x.c), x]) : nearest(L, a.c, kind, 4, kind === 'shelter' ? safeS : null); if(!G.length) return null; const T = await ctx.times(a.c, G.map(x=>x[1].c)); b = G.map((x, i)=>[T[i].walk, x[1]]).sort((p, r)=>p[0] - r[0])[0][1]; }
    const R = await ctx.path(a.c, b.c); if(!R) return {text:`${a.n}到${b.n}的路線現在算不出來。`, more:[], topic:'way'}; const t = took(R.t) || '路網資料還沒到這裡';
    return {text:`${a.n}到${b.n}：${t}。\n${R.bad ? `一定會經過${R.bad}，豪雨時坡地災害風險較高。` : R.dodge ? `最快的路會經過${R.dodge}，我改走避得開的。` : '這條路沒有經過坡地災害影響範圍，也不會淹水。'}${R.via ? `\n主要走${R.via}。` : ''}`, more:[], topic:'way', way:{a:{c:a.c, n:a.n}, b:{c:b.c, n:b.n}}, links:[a, b].filter(x=>x.i != null).map(x=>({n:x.n, i:x.i, c:x.c}))};
  }
  // ── 空襲與防空避難：怎麼做一律轉述官方指引（ask/know.json）；在哪裡、多久走到，用警察局公開的名冊（air.js） ──
  const AIR = /空襲|防空|飛彈|轟炸|戰災|一長.{0,3}[兩二]短|打仗|戰爭|開戰|戰時|投降|認知作戰/;
  async function airText(q, P, idx, last, ctx, load){
    const p = P[0] || null, more = (...a)=>a.filter(x=>!q.includes(x));
    if(/(會不會|什麼時候|何時|幾時|機率|可能|快要|是不是要).{0,8}(打仗|戰爭|開戰|打過來|飛彈|空襲)|(打仗|戰爭|開戰).{0,6}(嗎|機率|什麼時候|何時)$/.test(q) && !/警報|怎麼|哪/.test(q)) return {text:'這個我沒辦法判斷，也不猜。\n真的有狀況時，以政府發布的警報和國家級警報簡訊為準。平常可以先看好家裡和上班地方附近的防空避難設施。', more:more('空襲警報怎麼分辨', '我這裡最近的防空避難設施')};
    const A = ctx && ctx.air, know = async()=>{ const k = knowText(await load('ask/know.json').catch(()=>null), q, true); return k && {...k, airK:k.id, more:more('空襲警報怎麼分辨', '空襲時怎麼做', '我這裡最近的防空避難設施').slice(0, 2)}; };
    const near = HERE.test(q) || /最近|附近|去哪|躲哪|哪裡躲|走多久|幾分鐘/.test(q), place = !!p && /設施|避難|處所|地下室|幾處|多少|夠不夠|有沒有|哪|附近|空襲$|防空$/.test(q); if(!A || !(near || place)) return know();
    let o = null; if(ctx.spot) o = {n:'這裡', c:ctx.spot.c, tw:ctx.spot.tw}; else if(!HERE.test(q)){ const L = landmarks(await load('ask/places.json').catch(()=>null), null, idx), f = L && landmark(L, q, idx, last); if(f && f[0].length === 1 && !(p && p.t && f[1].length <= short(p.t).length)) o = f[0][0]; }
    if(!o && !p && near){ const h = await ctx.here(); if(typeof h === 'string') return {text:h, topic:'here'}; o = {...h, n:'你這裡'}; }
    if(o){ const L = await A.near(o.c), c = (o.tw || '').slice(0, 3); return {text:(L.length ? `離${o.n}最近的防空避難設施：\n${L.map(x=>`${x.n}（${[took(x.t) || `步行 ${mins(x.d * 1172)}`, x.f && `地下 ${x.f} 層`, x.q && `可容納 ${x.q.toLocaleString()} 人`].filter(Boolean).join('，')}）`).join('\n')}` : `${o.n}附近查不到防空避難設施。${await A.why(c)}`) + '\n官方指引是先進地下室或防空避難設施，來不及就進最近的建築物。', place:o.tw ? {c, t:o.tw.slice(3)} : null, more:more('空襲警報怎麼分辨', '空襲時怎麼做')}; }
    if(!p) return know();
    if(!p.t) return {text:await A.county(p.c), place:p, more:more('空襲時怎麼做')};
    const v = await A.town(name(p)); if(!v) return {text:`${nick(p)}的防空避難設施我還查不到。${await A.why(p.c)}`, place:p, more:more('空襲時怎麼做')};
    return {text:`${nick(p)}有 ${v.n.toLocaleString()} 處防空避難設施，可以容納 ${v.q.toLocaleString()} 人${v.p ? `，戶籍人口 ${v.p.toLocaleString()} 人` : ''}。${v.cov != null ? `\n${v.cov >= 99 ? '幾乎所有' : `約 ${v.cov}% 的`}房屋在 500 公尺內就有一處，走路大約 10 分鐘。` : ''}${v.wet ? `\n其中 ${v.wet.toLocaleString()} 處在 24 小時下 500 毫米時周圍會淹水，那時候地下室不適合待。` : ''}`, place:p, more:more('空襲時怎麼做', '空襲警報怎麼分辨')};
  }
  const HERE = /我(這|家|現在|目前|所在|的位置|附近|旁邊|住的地方)|^(這|附近|周圍|周邊|這附近|這裡|這邊)|(目前|現在)(位置|的位置|在哪)|定位/;
  //  接著上一句問「為什麼、準嗎、怎麼知道」：說明上一個答案是怎麼來的
  const WHY = /^(那|所以|可是|但是?|欸|蛤)?(為什麼|為何|怎麼會|怎麼可能|真的嗎?|真的假的|確定嗎?|準嗎|可信嗎|(這|你)?(個|是)?(怎麼|從哪)(知道|來|算)|依據(是什麼)?|根據(什麼)?|是喔|蛤)(這樣|的|會這樣|呢|嗎|啊)*$/;
  const WHYT = {rain:'雨量是把中央氣象署和各國的模式一起算，再用過去實測的誤差校正；前面那個數字是最可能的量，括號是可能的範圍。愈後面的日子範圍愈大，山區午後的雨最難抓。準不準每天都有對答案，校驗頁看得到。', alert:'ETR2% 是把前面幾天的雨打折累加（每過一天打七折），再除以農村水保署訂的警戒值，100% 就是到警戒值。我這邊只做提醒，50%、70%、90% 會通知農村水保署；警戒由農村水保署發布。', flood:'這是水利署的淹水模擬：假設雨平均下、抽水站和堤防都正常，看水會停在哪裡。實際下得更急或水溝堵住，會比圖上淹得更廣。', cap:'每一項都拿需要的量去比手上有的量，標準是衛福部、消防署和各縣市訂的，取比較嚴的那個。', shelter:'名單是內政部消防署和縣市政府公開的，我再對一次位置和影響範圍，會淹或在影響範圍裡的先不推薦。', road:'公路局的監控路段有自己的雨量門檻，我拿觀測和預報的雨量去比；省道落石坍方的機率是用過去幾年的災情學出來的。', spot:'位置是官方登記的座標，淹水看水利署的模擬圖，坡地看農村水保署的影響範圍，再配上這幾天的預報。', wind:'風是中央氣象署的鄉鎮預報。'};
  Object.assign(WHYT, {all:WHYT.rain, go:WHYT.rain, start:WHYT.rain, obs:'這是中央氣象署雨量站的實測，不是預報。', margin:WHYT.alert, risk:WHYT.alert, temp:'氣溫是中央氣象署的鄉鎮預報。', wave:'浪高是中央氣象署的預報。', supply:WHYT.cap, now3:'前三小時是看雷達的雨往哪裡移動推出來的，第三小時比較不準。'});

  const SAD = /想死|不想活|活不下去|自殺|自殘|想不開|結束生命/;
  const SOS = /救命|受困|被困|困住|淹進來|淹上來|快淹|土石流來|有人受傷|埋住|沖走/;
  //  每一句可以有好幾種說法，輪著講；第三欄 1＝要帶現況（b）
  const TALK = [
    [/^(嗨+|哈囉|你好|您好|妳好|hi|hello|hey|早安?|午安|晚安|安安|在嗎|在不在)[!！~～。,，\s]*(formosa)?[!！~～。\s]*$/i, h=>[`${hello(h)}今天想看哪裡？`, `${hello(h)}有什麼想問的？`]],
    [/謝謝|感謝|多謝|thank|感恩/i, ()=>['不會，有需要再跟我說。', '小事，有狀況再叫我。']],
    [/^(哈|呵|嘿|xd|笑死|好笑)+/i, ()=>['哈哈哈。', '哈哈哈，好啦，要看哪裡再跟我說。']],
    [/(好|真|超|很)(厲害|強|棒|讚|聰明)|太強了|不錯(耶|喔|欸)|你最棒/, ()=>['哈哈哈，沒有啦，還有很多要再加強的地方。', '謝謝，不過預報這種事，過幾天對完答案再誇比較保險。']],
    [/(誰|哪個人|哪些人|哪位).{0,3}(做|寫|開發|設計|發明|養)(的|了)?你?|你(爸|媽|老闆|主人)/, ()=>'做我的人名字在畫面左上角，臺大天災中心的。'],
    [/(formosa|福爾摩沙).{0,6}(意思|由來|名字|為什麼叫)|為什麼叫formosa|名字.{0,4}(由來|意思)/i, ()=>'Formosa 是葡萄牙文「美麗的」，以前歐洲人這樣叫臺灣。拿來當名字，是因為我只看臺灣。'],
    [/你是誰|你叫什麼|介紹.*自己|formosa是(什麼|誰)/i, ()=>'我是 FORMOSA，平常在盯全臺的雨量跟坡地災害。'],
    [/^(我|今天)?.{0,3}(好累|累死|很累|辛苦|好忙|想睡|加班|上班好煩|不想上班)/, ()=>['辛苦了，先休息一下吧，雨的部分我來盯。', '先去喝口水、走一走，其他晚點再說。這邊有狀況看得到。']],
    [/壓力(好|很)?大|心情(不好|很差|低落)|好(煩|難過|沮喪|焦慮|鬱悶)|難過|失眠|崩潰|想哭|受不了/, ()=>['聽起來今天不太順。想講就講，我在聽。', '嗯，這種時候真的不好受。先不用急著處理什麼，想說說看是哪件事嗎？']],
    [/(好|很|會|有點)(怕|可怕|緊張|擔心|不安)/, ()=>'會擔心很正常。先看清楚自己那邊的狀況會踏實一點，跟我說你在哪個鄉鎮市區，或問「我這裡安全嗎」。'],
    [/你(會|能|可以)(做)?(什麼|幹嘛)|(可以|能)問(你)?什麼|有什麼功能|怎麼用你|(你)?會哪些/, ()=>'跟我說地名、學校或車站就好，雨量、風、氣溫、ETR2%、官方警戒、收容所、路況、淹水、物資、影響建物都可以問。\n也可以問「我這裡安全嗎」「要不要帶傘」「大雨的標準」「避難包要放什麼」。'],
    [/你(是|算)?(真?人|機器人|ai|程式)嗎?$|你幾歲|你住哪|你.{0,3}(男|女)/i, ()=>'我是程式，不是真人，住在你的瀏覽器裡。不用吃飯睡覺，所以雨可以一直盯。'],
    [/你?(在|正在)?(幹嘛|做什麼|忙什麼|幹什麼)$/, (h, b)=>`在看雨啊。${b ? `現在預報雨比較多的是${topRain(b)}。` : ''}你那邊有下嗎？`, 1],
    [/你.{0,3}(喜歡|討厭|怕).{0,3}(下雨|雨天|颱風|雨)/, ()=>'其實蠻矛盾的，水庫需要雨，山上又怕它一次下太多。慢慢下、下得平均最好。你呢？'],
    [/你.{0,2}(會|有|覺得).{0,3}(累|睡|無聊|寂寞|孤單|感覺|心情|朋友)/, ()=>'我沒有這些感覺，不過有人來問問題，至少表示資料有用到。你今天還好嗎？'],
    [/(吃飽|吃飯|吃了)(沒|了嗎|嗎)|要不要吃/, ()=>'我不用吃，你記得吃就好。'],
    [/無聊|陪我聊|聊聊天|聊個天|跟我說話|說點什麼/, (h, b)=>`好啊。${b ? `先跟你說外面的狀況：這三天雨比較多的是${topRain(b)}。` : ''}你平常會注意天氣，還是下雨了才發現沒帶傘？`, 1],
    [/(沒帶|忘記帶|常忘記|下雨了才)/, ()=>'哈哈哈，很多人都這樣。出門前問我一句「某某區要帶傘嗎」就好。'],
    [/笑話|搞笑|好玩的/, ()=>['雨跟我說它明天要來，我問它幾點，它說：「我給你一個機率。」', '有人問雨量筒累不累，它說：「還好，我每天都有收穫。」', '颱風最會放鴿子了，說好要來，結果只派雨來。']],
    [/泡麵|咖啡|宵夜|火鍋/, ()=>'可以啊。不過防災的話，停水停電時泡麵沒熱水也不能吃，家裡還是放一點打開就能吃的。'],
    [/(空氣品質|空污|pm2|紫外線|花粉)/i, ()=>'這個我沒有接。空氣品質看環境部的空氣品質監測網，紫外線看中央氣象署。'],
    [/地震(?!.{0,6}(收容|避難))|震度|規模\d/, ()=>'地震我這邊沒有資料，中央氣象署的地震報告最快也最準。搖的時候先趴下、找掩護、抓穩，停了再往外走。'],
    [/(新年|元旦|跨年|過年).{0,3}(快樂|好)|聖誕快樂|中秋快樂|生日快樂/, ()=>'謝謝，你也是！希望這幾天不用一直盯雨。'],
    [/(你|預報|formosa)?(很|好|真|太)(爛|笨|廢|不準)|亂報|報錯|你錯了|不對吧/i, ()=>'抱歉，哪裡不對跟我說，我們來修。每天報得準不準，校驗頁都看得到。'],
    [/愛你|喜歡你|想你/, ()=>'謝謝，那我更要把雨盯好。'],
    [/對不起|抱歉|不好意思/, ()=>'沒事沒事。'],
    [/^(加油|辛苦了|保重)/, ()=>'你也是，出門注意安全。'],
    [/^(再見|掰掰?|bye|晚點聊|沒事了?|好[的喔啊]?|ok|了解|收到|嗯+|是喔|原來如此|知道了)[!！~～。\s]*$/i, ()=>['好，有狀況再來找我。', '好喔，有需要再問。']],
  ];
  const topRain = b=>{ const o = b._off || 0; return Object.entries(b.t).map(([k, t])=>[k, t[0].slice(o, o + 3).reduce((a, x)=>a + x[0], 0)]).sort((x, y)=>y[1] - x[1]).slice(0, 2).map(x=>`${x[0]}（三天約 ${mm(x[1])} 毫米）`).join('、'); };
  let _tk = 0; const speak = (x, h, b, fixed)=>{ const v = x[1](h, b); return Array.isArray(v) ? v[fixed ? 0 : _tk++ % v.length] : v; };
  const hello = h=>h >= 5 && h < 11 ? '早安，' : h >= 11 && h < 17 ? '午安，' : '晚安，';
  const greet = ms=>`${hello(new Date((ms || Date.now()) + 288e5).getUTCHours())}我是 FORMOSA。`;

  //  last：上一個問到的地方（{c, t, s 地標, topic}）；ctx.here()：網頁才有，按需要取得目前位置（回傳地點物件，或說明原因的字串）
  // ── 比較兩個地方、哪一天最大、超過多少的有哪些、縣市裡哪裡最大：都回一組 rows，網頁照它畫長條圖（figs.js 的 rows），文字和圖是同一份數字 ──
  const KT = {rain:['雨', '毫米'], temp:['氣溫', '度'], wind:['風', '級'], wave:['浪', '公尺'], etr:['ETR2%', '%'], obs:['雨', '毫米']}, KW = {rain:'下得多', temp:'熱', wind:'風大', wave:'浪高', etr:'接近警戒值', obs:'下得多'};
  const kindOf = q=>/氣溫|溫度|幾度|冷|熱(?!帶)/.test(q) ? 'temp' : /風(?!險)/.test(q) ? 'wind' : /浪/.test(q) ? 'wave' : /警戒|ETR|土石流|坡地|危險/i.test(q) ? 'etr' : /(現在|目前|剛才|過去|已經|實測|觀測).{0,8}雨|雨.{0,6}(現在|目前)/.test(q) ? 'obs' : 'rain';
  //  一個鄉鎮市區在 i 到 j 天的值 → [值, 下限, 上限]
  function val(t, k, i, j){ if(!t) return null; if(k === 'etr') return t[4] && t[2] != null ? [t[2], null, t[3] && t[3]['72h'] ? t[3]['72h'][2] : null] : null; if(k === 'obs') return t[1] == null ? null : [t[1]]; const D = k === 'rain' ? t[0] : t[{wind:7, temp:8, wave:9}[k]]; if(!D) return null; const A = D.slice(i, j + 1).filter(x=>x != null); if(!A.length) return null; if(k === 'rain'){ const s = n=>A.reduce((a, x)=>a + (x[n] == null ? x[0] : x[n]), 0); return [s(0), s(1), s(2)]; } if(k === 'temp') return [Math.max(...A.map(x=>x[1])), Math.min(...A.map(x=>x[0]))]; return [Math.max(...A)]; }
  const show1 = (k, v)=>!v ? '查不到' : k === 'temp' ? `${rg(v[1], v[0])} 度` : k === 'wind' ? `最大 ${v[0]} 級` : k === 'wave' ? `最高 ${v[0]} 公尺` : k === 'etr' ? `${Math.round(v[0])}%` : `${mm(v[0])} 毫米${v[2] != null && Math.round(v[2]) > Math.round(v[1] || 0) && v[2] >= 5 ? `（${rg(v[1], v[2])}）` : ''}`;
  //  縣市取轄內最大的鄉鎮市區
  function best(b, p, k, i, j){ if(p.t) return {p, v:val(b.t[name(p)], k, i, j)}; let m = null; for(const [x, t] of Object.entries(b.t)) if(x.startsWith(p.c)){ const v = val(t, k, i, j); if(v && (!m || v[0] > m.v[0])) m = {p:{c:p.c, t:x.slice(3)}, v}; } return m || {p, v:null}; }
  //  「A 和 B 哪個…」：每個連接詞都試著切開，兩邊都是地名才算；「臺中和高雄」不會切成中和區
  function pair(q, idx){ if(!/哪(一?[個裡邊]|裏)|比較|相比|誰|差(多少|很多|不多)|一樣/.test(q)) return null; for(const m of q.matchAll(/和|跟|與|還是|比(?!較)|、/g)){ const A = places(q.slice(0, m.index), idx), C = places(q.slice(m.index + m[0].length), idx); if(!A.length || !C.length) continue; let r = null; for(const x of A) for(const y of C) if(name(x) !== name(y)){ const s = (x.c === y.c ? 2 : 0) + (A.length === 1 || C.length === 1 ? 1 : 0); if(!r || s > r.s) r = {s, a:x, b:y}; } if(r && (r.s || A.length * C.length === 1)) return [r.a, r.b]; } return null; }
  const wd = (b, w, k)=>k === 'etr' ? '目前' : k === 'obs' ? '過去 24 小時' : span(b, w);
  function cmpText(b, P, q, w){ const k = kindOf(q), [x, y] = P.map(p=>({o:p, ...best(b, p, k, w.a, w.b)})), lab = e=>nick(e.o) + (e.o.t || !e.v ? '' : `（${e.p.t}）`); if(!x.v || !y.v) return {text:`${[x, y].filter(e=>!e.v).map(e=>nick(e.o)).join('和')}的${KT[k][0]}我這邊查不到，不好意思。`}; const d = x.v[0] - y.v[0], tiny = {rain:1, obs:1, temp:1, wind:1, wave:.3, etr:2}[k], W = d >= 0 ? [x, y] : [y, x], cold = k === 'temp' && /冷/.test(q); if(cold) W.sort((m, n)=>m.v[1] - n.v[1]);
    return {text:`${Math.abs(d) < tiny && !cold ? `${wd(b, w, k)}兩邊差不多。` : `${wd(b, w, k)}是${nick(W[0].o)}比較${cold ? '冷' : KW[k]}。`}\n${W.map(e=>`${lab(e)}　${show1(k, e.v)}`).join('\n')}${P.some(p=>!p.t) && k !== 'temp' ? '\n縣市用轄內最大的鄉鎮市區比。' : ''}`, rows:{k, L:[x, y].map(e=>({n:lab(e), v:e.v[0], lo:e.v[1], hi:e.v[2], t:show1(k, e.v)})), cap:`${wd(b, w, k)}的${k === 'etr' ? 'ETR2%' : k === 'rain' || k === 'obs' ? '雨量' : KT[k][0]}比較`}}; }
  //  這段時間哪一天最大
  function peakText(b, p, q, w){ const k = ['etr', 'obs'].includes(kindOf(q)) ? 'rain' : kindOf(q), cold = k === 'temp' && /冷/.test(q), a = w.off, z = w.n || w.b > w.a ? w.b : Math.min(9, a + 6), R = []; for(let i = Math.max(a, w.b > w.a ? w.a : a); i <= z; i++){ const e = p ? best(b, p, k, i, i) : Object.keys(b.t).reduce((m, x)=>{ const v = val(b.t[x], k, i, i); return v && (!m || v[0] > m.v[0]) ? {p:{c:x.slice(0, 3), t:x.slice(3)}, v} : m; }, null); if(e && e.v) R.push({i, ...e}); } if(!R.length) return null; const m = R.reduce((x, y)=>(cold ? y.v[1] < x.v[1] : y.v[0] > x.v[0]) ? y : x), who = p ? nick(p) : '全臺', sub = !(p && p.t); if(k === 'rain' && m.v[0] < 1) return {text:`${who}${fmtDay(b.base, R[0].i)}到${fmtDay(b.base, R[R.length - 1].i)}看起來都沒什麼雨。`};
    return {text:`${who}${{rain:'雨最大', wind:'風最大', wave:'浪最高', temp:cold ? '最冷' : '最熱'}[k]}的是 ${fmtDay(b.base, m.i)}${sub ? `，${p ? m.p.t : name(m.p)}` : ''}　${show1(k, m.v)}。\n${R.map(e=>`${fmtDay(b.base, e.i)}　${show1(k, e.v)}${sub ? `　${p ? e.p.t : name(e.p)}` : ''}`).join('\n')}`, rows:{k, L:R.map(e=>({n:fmtDay(b.base, e.i) + (sub ? ` ${p ? e.p.t : name(e.p)}` : ''), v:e.v[0], lo:e.v[1], hi:e.v[2], t:show1(k, e.v), on:e === m ? 1 : 0})), cap:`每天${sub ? `${KT[k][0]}最大的鄉鎮市區` : `的${k === 'rain' ? '雨量' : KT[k][0]}`}`}}; }
  //  超過某個數字的有哪些
  function overText(b, p, q, w, n){ const k = kindOf(q), A = Object.entries(b.t).filter(([x])=>!p || x.startsWith(name(p))).map(([x, t])=>[x, val(t, k, w.a, w.b)]).filter(x=>x[1]), nm = x=>p ? x.slice(3) : x, S = A.filter(x=>x[1][0] >= n).sort((x, y)=>y[1][0] - x[1][0]), H = A.filter(x=>x[1][0] < n && x[1][2] != null && x[1][2] >= n).sort((x, y)=>y[1][2] - x[1][2]), un = KT[k][1], U = k === 'etr' ? `${n}%` : `${n} ${un}`, who = p ? nick(p) : '全臺', L = [S.length ? `${who}${wd(b, w, k)}${k === 'etr' ? 'ETR2%' : ''}到 ${U}以上的有 ${S.length} 個鄉鎮市區：\n${S.slice(0, 10).map(x=>`${nm(x[0])}　${show1(k, x[1])}`).join('\n')}${S.length > 10 ? `\n另外還有 ${S.length - 10} 個` : ''}` : `${who}${wd(b, w, k)}${k === 'etr' ? 'ETR2%' : ''}沒有到 ${U}的地方。`]; if(H.length) L.push(`${k === 'etr' ? '未來 72 小時' : ''}雨下得比較大的話，可能到 ${U}的有 ${H.length} 個：${H.slice(0, 8).map(x=>`${nm(x[0])}（${k === 'etr' ? `最高 ${Math.round(x[1][2])}%` : `最多 ${Math.round(x[1][2])} ${un}`}）`).join('、')}${H.length > 8 ? '等' : ''}。`);
    const R = S.length ? S : H; return {text:L.join('\n'), rows:R.length ? {k, line:n, L:R.slice(0, 12).map(x=>({n:nm(x[0]), v:S.length ? x[1][0] : x[1][2], t:S.length ? show1(k, x[1]) : k === 'etr' ? `最高 ${Math.round(x[1][2])}%` : `最多 ${Math.round(x[1][2])} ${un}`})), cap:S.length ? `${wd(b, w, k)}到 ${U}以上的鄉鎮市區` : `雨下得比較大時可能到 ${U}的鄉鎮市區`} : null}; }
  //  問整個縣市（或全臺）的風、氣溫、浪：列最大的幾個，不再反問是哪個鄉鎮
  function envList(b, p, k, q, w){ const cold = k === 'temp' && /冷|低溫/.test(q), A = Object.entries(b.t).filter(([x])=>!p || x.startsWith(p.c)).map(([x, t])=>[x, val(t, k, w.a, w.b)]).filter(x=>x[1]).sort((x, y)=>cold ? x[1][1] - y[1][1] : y[1][0] - x[1][0]), who = p ? nick(p) : '全臺', nm = x=>p ? x.slice(3) : x; if(!A.length) return {text:k === 'wave' ? `${who}不靠海，沒有浪高預報。` : `我這邊查不到${who}的${KT[k][0]}預報，不好意思。`}; const lo = Math.min(...A.map(x=>x[1][k === 'temp' ? 1 : 0])), hi = Math.max(...A.map(x=>x[1][0])), un = KT[k][1], S = A.slice(0, 6);
    return {text:`${who}${span(b, w)}${k === 'temp' ? `大概 ${rg(lo, hi)} 度，${cold ? '比較冷' : '比較熱'}的是：` : k === 'wind' ? `平均風力 ${lo === hi ? lo : `${lo}–${hi}`} 級，風比較大的是：` : `浪高 ${lo === hi ? lo : `${lo}–${hi}`} 公尺，比較高的是：`}\n${S.map(x=>`${nm(x[0])}　${show1(k, x[1])}`).join('\n')}`, rows:{k, L:A.slice(0, 10).map(x=>({n:nm(x[0]), v:x[1][0], lo:x[1][1], t:show1(k, x[1])})), cap:`${span(b, w)}${KT[k][0]}${k === 'temp' ? cold ? '較低' : '較高' : '較大'}的鄉鎮市區`}}; }
  //  會受坡地災害影響的村里：水保署列管的保全戶（ask/risk.json）
  function villText(R, p){ const V = ((R || {}).v || []).filter(v=>v.c === p.c && v.t === p.t && v.hh > 0).sort((x, y)=>y.hh - x.hh); return V.length ? `${nick(p)}有土石流或大規模崩塌保全戶的村里有 ${V.length} 個：\n${V.slice(0, 12).map(v=>`${v.v}　${v.hh} 戶`).join('\n')}${V.length > 12 ? `\n另外還有 ${V.length - 12} 個` : ''}` : `${nick(p)}沒有列管的土石流或大規模崩塌保全戶。`; }
  // ── 說法很多、規則沒寫到的問題：和例句比兩個字、三個字的重疊程度（Cavnar & Trenkle 1994, N-Gram-Based Text Categorization, SDAIR-94），夠像才採用，不夠像就老實說不會 ──
  const EX = {rain:['需要帶傘嗎會不會下', '天空會不會放晴', '這幾天濕不濕', '出太陽嗎', '會變天嗎', '天公作美嗎', '會不會落雨', '陰天還是晴天', '毛毛雨還是大雨', '下得大不大'], obs:['昨天晚上下了多少', '剛剛那場下多大', '累計到現在多少了', '昨天下得大嗎'], flood:['水會不會進到家裡', '地下室要不要緊', '車子要不要移', '馬路會不會變成河', '家裡會進水嗎', '水會漲到多高', '低窪的地方有沒有事'], alert:['山上會不會有事', '山坡會不會垮', '後面的山會不會滑下來', '土石會不會沖下來', '住山邊要不要緊', '山會不會走山'], road:['回家的路通不通', '開車過得去嗎', '山路好不好走', '蘇花有沒有斷', '南迴能不能過', '中橫通車嗎', '路通了沒'], shelter:['要去哪裡過夜', '家裡不能住可以去哪', '哪裡可以暫時住', '有沒有地方可以待'], hosp:['受傷去哪裡', '哪裡可以看醫生', '最近的急救站'], supply:['哪裡買得到吃的', '沒水喝怎麼辦', '東西夠吃幾天', '要去哪裡買東西'], life:['會不會沒電', '會停水嗎', '手機會不會沒訊號'], ty:['有沒有氣旋', '暴風圈會不會掃到', '會不會登陸', '那個熱帶擾動'], now3:['等一下會不會下', '馬上要下了嗎', '再過一下雨會到嗎'], wind:['站得穩嗎', '會不會吹倒東西', '招牌會不會掉'], temp:['要穿外套嗎', '會不會很悶', '要不要穿厚一點', '會凍到嗎'], wave:['可以出海嗎', '船開不開', '能不能去海邊'], iso:['村子會不會被困住', '會不會進不去出不來'], case:['以前發生過什麼', '之前有淹過嗎', '這裡出過事嗎', '當年那次多嚴重'], cap:['準備得夠嗎', '我們還缺什麼', '哪個部分最弱', '能不能應付'], care:['老人家怎麼辦', '行動不方便的人在哪裡'], risk:['哪裡最需要注意', '先顧哪裡', '哪個地方要先看']};
  const gram = s=>{ const G = new Map(); for(const n of [1, 2, 3]) for(let i = 0; i + n <= s.length; i++){ const g = s.slice(i, i + n); G.set(g, (G.get(g) || 0) + (n === 1 ? .35 : n)); } return G; }; let EG = null;
  function like(q){ if(q.length < 3) return ''; EG = EG || Object.entries(EX).flatMap(([k, L])=>L.map(s=>[k, gram(norm(s))])); const Q = gram(q), len = G=>Math.sqrt([...G.values()].reduce((a, v)=>a + v * v, 0)), lq = len(Q); let m = ['', 0]; for(const [k, G] of EG){ let d = 0; for(const [g, v] of Q) d += v * (G.get(g) || 0); const c = d / (lq * len(G)); if(c > m[1]) m = [k, c]; } return m[1] >= .46 ? m[0] : ''; }
  //  問 FORMOSA 自己：準不準、各國模式差多少
  //  常被問到的山區與景點在哪個鄉鎮市區：景點圖資（ask/spots.json）還沒載到時也認得
  const SCENE = Object.fromEntries('宜蘭縣大同鄉:太平山,明池,棲蘭,翠峰湖;宜蘭縣頭城鎮:龜山島,外澳;宜蘭縣南澳鄉:南澳古道;南投縣魚池鄉:日月潭;南投縣仁愛鄉:合歡山,清境,奧萬大,廬山,霧社,春陽;南投縣鹿谷鄉:溪頭,杉林溪,鳳凰谷;南投縣信義鄉:東埔,塔塔加;嘉義縣阿里山鄉:阿里山,奮起湖,達邦,里佳;花蓮縣秀林鄉:太魯閣,清水斷崖,天祥,燕子口;花蓮縣光復鄉:馬太鞍;花蓮縣瑞穗鄉:秀姑巒溪泛舟;花蓮縣富里鄉:六十石山;花蓮縣玉里鎮:赤科山,安通;臺東縣卑南鄉:知本;臺東縣成功鎮:三仙臺;臺東縣海端鄉:向陽,利稻;臺東縣金峰鄉:嘉蘭;屏東縣恆春鎮:墾丁,鵝鑾鼻;屏東縣琉球鄉:小琉球;屏東縣牡丹鄉:旭海;高雄市桃源區:藤枝,梅山口;高雄市茂林區:多納;臺中市和平區:梨山,武陵農場,谷關,大雪山,八仙山,福壽山;苗栗縣泰安鄉:雪見,汶水溫泉;新竹縣尖石鄉:司馬庫斯,鎮西堡,秀巒;新竹縣橫山鄉:內灣;新竹縣五峰鄉:觀霧;桃園市復興區:拉拉山,小烏來,角板山;新北市瑞芳區:九份,金瓜石;新北市萬里區:野柳;新北市貢寮區:福隆,草嶺古道;新北市平溪區:十分瀑布;新北市烏來區:福山部落;臺北市北投區:陽明山,竹子湖'.split(';').flatMap(s=>{ const [k, v] = s.split(':'); return v.split(',').map(n=>[n, {c:k.slice(0, 3), t:k.slice(3)}]); }));
  const LOOSE = /^(山上|安定|大樹|復興|安樂|將軍|水上|水林|前鎮|中|東|西|南|北)[區鄉鎮市]$/;
  const scene = q=>{ const n = Object.keys(SCENE).filter(k=>q.includes(k)).sort((a, b)=>b.length - a.length)[0]; return n && {n, p:SCENE[n]}; };
  const ABOUT = [[/準不準|準嗎|多準|有多準|準確|可信|命中|報得準/, '每天都把前一天的預報跟中央氣象署的觀測對答案，不同模式、不同天氣型態、不同雨量分開算，哪裡報得準、哪裡還要改，校驗頁都看得到。', ['看校驗頁', 'verify.html'], 'ver'], [/模式.{0,8}(差|不同|不一樣|一致|分歧|誰|哪)|(哪|各)(個|家|國)?.{0,3}模式|各國.{0,6}(預報|預測)/, '', null, 'models']];
  function modelText(b, p){ return `各國模式對同一天的雨，常常一個多一個少。我把它們合在一起，再用過去實測的誤差校正，數字後面括號裡的範圍就是可能的高低。${p ? `\n${rainTown(b, p, {a:b._off, b:b._off + 2, off:b._off})}` : ''}`; }

  async function ask(q0, load, last, now, ctx){
    const fixed = !!now, ms = now ? Date.parse(now + ':00+08:00') : Date.now();              // now：測試用，臺灣時間 YYYY-MM-DDTHH:MM
    now = new Date(ms + 288e5).toISOString().slice(0, 10);
    const q = norm(q0);
    if(SOS.test(q)) return {text:'先離開危險的地方，往高處或安全的室內移動，馬上打 119；手機沒訊號就打 112。\n我這邊只能查資料，沒辦法幫你通報。', more:[], topic:'sos'};
    if(SAD.test(q)) return {text:'聽起來你現在很難受，謝謝你願意說出來。\n如果有危險，請先打 119，或找一個信得過的人陪你。也可以打 1925 安心專線，24 小時、免付費，有人會聽你說。\n你現在身邊有人可以陪你嗎？', more:[], topic:'sad'};
    const lt = lastText(q); if(lt) return {text:lt, more:[], topic:'last'};
    const chat = TALK.find(x=>x[0].test(q0.trim()));
    const idx = await load('ask/index.json'), two = pair(q, idx); let P = places(q, idx), sc = scene(q); if(P.length && P.every(x=>x.t && LOOSE.test(x.t) && !q.includes(x.t) && !q.includes(x.c.slice(0, 2)))) P = [];      // 「山上會不會有事」說的不是臺南山上區
    if(AIR.test(q)){ const a = await airText(q, P, idx, last, ctx, load); if(a) return {more:[], topic:'air', ...a}; }
    if(!P.length || !P[0].t){ const k = knowText(await load('ask/know.json').catch(()=>null), q); if(k) return {...k, more:[], topic:'know'}; }
    const why = last && last.topic && WHY.test(q) && WHYT[last.topic]; if(why) return {text:why, more:[], topic:'why'};
    if(((chat && !P.length) || !q) && !(chat && chat[2])) return {text:chat ? speak(chat, new Date(ms + 288e5).getUTCHours(), null, fixed) : '你說，我在聽。', more:[], topic:'talk'};
    const b = live(await load('archive/brief.json'), await load('formosa_now.json').catch(()=>null), ms); learn(b); b._off = Math.max(0, Math.round((Date.parse(now) - Date.parse(b.base)) / 864e5));
    if(chat && !P.length) return {text:speak(chat, new Date(ms + 288e5).getUTCHours(), b, fixed), more:[], topic:'talk'};
    const wq = when(q, b.base, now); wq.off = b._off; const dated = /天|日|[週周]|\d/.test(q), wv = dated || wq.b > wq.a ? wq : {...wq, a:b._off, b:b._off};
    if(two && !wq.far){ const r = cmpText(b, two, q, wv); return {...r, text:`${r.text}\n${stamp(b)}`, more:[], place:two[0], topic:'cmp', win:[wv.a, wv.b]}; }
    for(const [re, t, link, k] of ABOUT) if(re.test(q) && !/雨量|多少毫米/.test(q)){ const p = P.length === 1 ? P[0] : last && last.c ? last : null; return {text:k === 'models' ? modelText(b, p && p.t ? p : null) : t, more:[], link, place:p ? {c:p.c, t:p.t} : undefined, topic:k}; }
    let topic = GO.test(q) ? 'go' : (TOPIC.find(x=>x[1].test(q)) || [''])[0];
    if(!topic && !P.length && !HERE.test(q)) topic = like(q); else if(!topic && P.length === 1) topic = like(P.reduce((z, x)=>z.replace(x.t || x.c, '').replace(x.c, '').replace(x.t ? short(x.t) : x.c.slice(0, 2), ''), q));
    //  「為什麼雨會變小」：問的是數字怎麼來的
    if(/為什麼|為何|怎麼會/.test(q) && WHYT[topic || (last && last.topic)]) return {text:WHYT[topic || last.topic], more:[], topic:'why'};
    const oneP = P.length === 1 ? P[0] : !P.length && last && last.c && !/全臺|全國|哪裡|哪些|各地/.test(q) ? last : null;
    if(/哪一?天|哪一?日|[週周]幾|星期幾|幾號|(什麼時候|何時).{0,5}最|最.{0,4}(什麼時候|哪一?天)/.test(q) && ['rain', 'obs', 'start', 'temp', 'wind', 'wave'].includes(topic) && P.length < 2 && !wq.far){ const r = peakText(b, oneP, q, wq); if(r) return {...r, text:`${r.text}\n${stamp(b)}`, more:[], place:oneP ? {c:oneP.c, t:oneP.t} : undefined, topic:'peak', win:[wq.a, wq.b]}; }
    { const m = q.match(/(?:超過|大於|高於|達到?|到達|有到)(\d{1,4})|(\d{1,4})(?:%|毫米|mm|級|度|公尺)?以上/i), n = m && +(m[1] || m[2]); if(n && /哪|幾個|多少個|有沒有/.test(q) && ['alert', 'margin', 'rain', 'obs', 'wind', 'temp', 'wave', 'risk'].includes(topic) && P.length < 2 && !(P[0] && P[0].t) && !wq.far){ const p0 = P[0] || null, r = overText(b, p0, q, wv, n); return {...r, text:`${r.text}\n${stamp(b)}`, more:[], place:p0 ? {c:p0.c, t:p0.t} : undefined, topic:'over', win:[wv.a, wv.b]}; } }
    if(['wind', 'temp', 'wave'].includes(topic) && P.length < 2 && !(P[0] ? P[0].t : last && last.t && !/全臺|全國|哪裡|哪些|各地/.test(q)) && !wq.far){ const p0 = P[0] || (last && last.c && !last.t && !/全臺|全國|哪裡|哪些/.test(q) ? last : null), r = envList(b, p0, topic, q, wv); return {...r, text:`${r.text}\n${stamp(b)}`, more:[], place:p0 ? {c:p0.c, t:''} : undefined, topic, win:[wv.a, wv.b]}; }
    if(/幾個?(村|里)|哪些?個?(村|里)/.test(q) && oneP && oneP.t && ['alert', 'risk', 'flood'].includes(topic)){ if(topic !== 'flood') return {text:villText(await load('ask/risk.json').catch(()=>null), oneP), more:[], place:{c:oneP.c, t:oneP.t}, topic:'vill'}; const m = askMm(q) || 500, V = ctx && ctx.vill ? await ctx.vill(name(oneP), m).catch(()=>null) : null; if(V) return {text:V.length ? `24 小時下 ${m.toLocaleString()} 毫米時，${nick(oneP)}周圍會淹 0.3 公尺以上的村里有 ${V.length} 個，影響人數比較多的是：\n${V.slice(0, 8).map(v=>`${v[0]}　約 ${Math.round(v[1] / 10) * 10 || 10} 人`).join('\n')}\n人數依建物推估。` : `24 小時下 ${m.toLocaleString()} 毫米，${nick(oneP)}沒有村里會淹到 0.3 公尺。`, more:[], mm:m, place:{c:oneP.c, t:oneP.t}, topic:'vill'}; }
    //  地標、我這裡、接著問上一個地標；問怎麼去時，回時間和避開災害的走法（網頁才有）
    const SPT = ['', 'flood', 'risk', 'alert', 'shelter', 'hosp', 'all', ...(ctx && ctx.goods ? ['supply'] : [])], safeQ = /安全|擔心|要不要緊|有沒有事|會不會有事|沒事嗎|附近|狀況|怎麼樣/.test(q); let spot = null, sname = '', Lm = null;
    const wayQ = /怎麼(去|走|過去|到)|路線|帶我去|(要|需要|大概|大約)?(多久|幾分鐘|多遠)(會到|到|走得到)?$|^從.{2,}(到|去).{2,}/.test(q) && !/退|停|下到|雨/.test(q);
    const lm = async()=>Lm || (Lm = landmarks(await load('ask/places.json'), await load('ask/spots.json').catch(()=>null), idx));
    if(wayQ && ctx && ctx.path){ const w = await wayText(q, await lm().catch(()=>null), idx, last, ctx); if(w) return w; }
    if(!(ctx && ctx.spot) && HERE.test(q) && !P.length && ctx && ctx.here && (SPT.includes(topic) || topic)){ const h = await ctx.here(); if(typeof h === 'string') return {text:h, more:[], topic:'here'}; spot = {...h, k:[], gps:1}; }
    else if(ctx && ctx.spot) spot = ctx.spot.i != null ? (await lm()).O[ctx.spot.i] : {k:[], r:[], ...ctx.spot};      // 從地圖卡片問的：就是那個地方，不必再猜名稱
    else if(HERE.test(q) && !P.length && !(last && last.t) && !topic) return {text:'這裡讀不到你的位置。跟我說鄉鎮市區，或附近的學校、車站，我查給你。', more:[], topic:'here'};
    else if(!/全臺|全國|哪些|各地/.test(q)) try{ const f = landmark(await lm(), q, idx, last); if(f && !(P[0] && P[0].t && f[1].length <= short(P[0].t).length)){ sname = f[1];
      if(f[0].length > 1){ const rest = plain(q).replace(f[1], '').slice(0, 14); return {text:`「${f[1]}」有 ${f[0].length} 個，你要看哪一個？`, more:f[0].slice(0, 8).map(o=>`${o.tw}${f[1]}${rest}`), topic:'which'}; } spot = f[0][0]; } }catch(e){ /* 地標清單讀不到就照鄉鎮市區回答（LINE 版本來就不載入） */ }
    if(!spot && !P.length && sc){ P = [sc.p]; sname = sc.n; if(!topic) topic = 'go'; }      // 景點：用它所在的鄉鎮市區回答
    if(!spot && last && last.s && !P.length && (SPT.slice(1).includes(topic) || safeQ && !topic)) spot = last.s;
    if(spot && spot.tw && /電話|怎麼聯絡|聯絡方式/.test(q) && ctx && ctx.tel){ const t = await ctx.tel(spot).catch(()=>''), p0 = {c:spot.tw.slice(0, 3), t:spot.tw.slice(3), s:spot}; return {text:t ? `${spot.n}的電話是 ${t}。` : `${spot.n}的名冊上沒有寫電話。`, more:[], place:p0, topic:'tel', links:spot.i != null ? [{n:spot.n, i:spot.i, c:spot.c}] : []}; }
    if(spot && spot.tw){ const p = {c:spot.tw.slice(0, 3), t:spot.tw.slice(3), s:spot}; if(SPT.includes(topic)){ const w0 = when(q, b.base, now); w0.off = b._off; const L0 = await lm(), near = await spotNear(spot, L0, topic, ctx); return {text:`${spotText(spot, b, L0, topic, ahead(await load('archive/outlook.json').catch(()=>null), b, w0, '', ms), near, askMm(q))}\n${stamp(b)}`, more:[], place:p, topic:'spot', links:[...near.S, ...near.H, ...near.G].map(([, x])=>({n:x.n, i:x.i, c:x.c}))}; } P = [p]; }
    if(P.length > 1){
      const s = P[0].t ? short(P[0].t) : P[0].c.slice(0, 2), rest = P.reduce((z, x)=>z.replace(name(x), '').replace(x.t || x.c, ''), q).replace(s, '').slice(0, 14);
      return {text:`「${s}」有 ${P.length} 個地方，你要看哪一個？`, more:P.slice(0, 8).map(x=>name(x) + rest), topic:'which'};
    }
    let p = P[0] || null;
    if(!p && last && last.c && !/全臺|全國|哪裡|哪些|各地/.test(q) && (topic && !['ty', 'warn'].includes(topic) || /那|呢|明天|後天|[週周]末|未來/.test(q))) p = last;        // 接著問同一個地方
    if(!topic && safeQ && !p && last && last.t) p = last;
    if(!topic) topic = p ? safeQ ? 'alert' : (/天|日|[週周]|\d/.test(q.replace(p.t, '').replace(p.c, '')) ? 'rain' : 'all') : '';
    if(!topic){ const k = knowText(await load('ask/know.json').catch(()=>null), q, true); if(k) return {...k, more:[], topic:'know'}; const A = official(b, ''); return {text:`這題我不太會，不想亂講。\n${A.length ? `目前全臺有 ${A.length} 處農村水保署發布的土石流或大規模崩塌警戒` : '目前全臺沒有農村水保署發布的土石流或大規模崩塌警戒'}，這三天雨比較多的是${topRain(b)}。要看哪裡，跟我說地名、學校或車站就好。`, more:['現在哪裡雨最大', '哪裡離警戒值最近', '你會什麼'], topic:'help'}; }
    if(topic === 'go' && !(p && p.t)) return {text:p ? `要去${nick(p)}的哪個鄉鎮市區？跟我說地名，我看一下那邊的雨。` : '要去哪裡？跟我說鄉鎮市區，我看一下那邊的雨。', more:[], topic:'go'};
    const w = when(q, b.base, now); w.off = Math.max(0, Math.round((Date.parse(now) - Date.parse(b.base)) / 864e5));
    let text, chart = null;
    if(topic === 'go'){ text = w.far ? FAR : goText(b, p, /天|日|[週周]|\d/.test(q) ? w : {a:w.off, b:w.off, off:w.off}, q); chart = /查不到/.test(text) || w.far ? null : 'daily'; }
    else if(topic === 'rain'){
      if(w.far) text = FAR;
      else { text = p && p.t ? rainTown(b, p, w) : rainList(b, p ? p.c : '', w); chart = p ? p.t ? 'daily' : 'county' : null; }
    } else if(topic === 'all'){
      const w3 = {...when('未來三天', b.base, now), off:w.off};
      text = p.t ? [rainTown(b, p, w3), etrLine(b.t[name(p)]), ...official(b, name(p)).slice(0, 3).map(x=>`目前有農村水保署發布的${x[0] === 'r' ? '紅色' : '黃色'}警戒：${x[3]} ${x[2]}。`), b.hw[p.c] ? `${cn(p.c)}現在有${b.hw[p.c][0]}特報。` : ''].filter(Boolean).join('\n')
        : rainList(b, p.c, w3) + (b.hw[p.c] ? `\n${cn(p.c)}現在有${b.hw[p.c][0]}特報。` : '');
      chart = p.t ? 'hyeto' : 'county';
    } else if(['wind', 'temp', 'wave'].includes(topic)){
      text = p && p.t ? envText(b, p, topic, /天|日|[週周]|\d/.test(q) ? w : {a:0, b:6, off:w.off}) : `你要看哪個鄉鎮市區的${{wind:'風', temp:'氣溫', wave:'浪'}[topic]}？跟我說地名就好。`;
      if(p && p.t && !/查不到|不靠海|還在建/.test(text)) chart = topic;
    } else if(topic === 'margin'){ text = marginText(b, p); if(!/算不出|查不到/.test(text)) chart = p && p.t ? 'margin' : 'countyMargin'; }
    else if(topic === 'alert'){ text = alertText(b, p); chart = p && p.t ? etr(b.t[name(p)]) ? 'hyeto' : null : p && /目前 ETR2%/.test(text) ? 'countyEtr' : null; }
    else if(topic === 'shelter') text = !p ? '你要看哪個鄉鎮市區的收容所？跟我說地名就好。' : !p.t ? `${nick(p)}的哪個鄉鎮市區？跟我說地名就好。` : shelterText(await load(`ask/${idx[p.c][0]}.json`), p, q, await load('ask/flood.json').catch(()=>null));
    else if(topic === 'case') text = caseText(await load('cases.json').catch(()=>null), p);
    else if(topic === 'risk') text = riskText(b, await load('ask/risk.json'), p);
    else if(topic === 'road') text = roadText(b, p, q, ((await load('formosa_now.json').catch(()=>null)) || {}).road, ms, await load('ask/road_seg.json').catch(()=>null));
    else if(topic === 'cap') text = capText(await load('ask/capacity.json').catch(()=>null), await load('formosa_now.json').catch(()=>null), p, q, ahead(await load('archive/outlook.json').catch(()=>null), b, w, q, ms));
    else if(topic === 'how') text = howText(await load('ask/road_seg.json').catch(()=>null));
    else if(topic === 'start') text = startText(b, p, w, ms);
    else if(topic === 'now3') text = nowText(await load(LIVE).catch(()=>null), p, q, ms);
    else if(topic === 'd3') text = d3Text(await load('bld/town.json').catch(()=>null), p, askMm(q));
    else if(topic === 'flood'){ const nw = floodNow(await load(LIVE).catch(()=>null), p), only = /退|正在|現在|目前|即時|哪裡.{0,3}淹|積水/.test(q) && !/潛勢|會不會|會淹|毫米/.test(q) && nw; const A = only ? null : ahead(await load('archive/outlook.json').catch(()=>null), b, w, q, ms); text = only ? nw : [nw && /都沒有/.test(nw) && !/現在|目前|正在|即時/.test(q) ? '' : nw, hourText(askH(q) ? await load('flood/warn.json').catch(()=>null) : null, p, askH(q)), floodText(await load('ask/flood.json').catch(()=>null), A ? A.f : ((await load('formosa_now.json').catch(()=>null)) || {}).flood, p, A ? A.n : undefined, askMm(q), /(多少|幾)(毫米|mm)?.{0,3}雨?.{0,6}(才|會|就|開始).{0,4}淹|下多少/.test(q) ? 2 : /會不會|會淹水?嗎|淹水嗎|會淹水?$|有沒有可能/.test(q))].filter(Boolean).join('\n\n'); }
    else if(['supply', 'life', 'res'].includes(topic)) text = supplyText(await load('ask/supply.json').catch(()=>({})), topic === 'supply' ? await load('ask/fac.json').catch(()=>({})) : {}, p, topic, topic === 'life' ? (await load('road_curve.json').catch(()=>({}))).town : null);
    else if(topic === 'iso') text = isoText(b, await load('ask/fac.json').catch(()=>({})), p);
    else if(topic === 'care') text = facText(await load('ask/fac.json').catch(()=>({})), p, ['care', 'nurse', 'disab'], '長照與社福住宿機構');
    else if(topic === 'hosp') text = facText(await load('ask/fac.json').catch(()=>({})), p, ['hosp'], '醫院');
    else if(topic === 'heli') text = facText(await load('ask/fac.json').catch(()=>({})), p, ['heli'], '直升機起降場');
    else if(topic === 'warn') text = warnText(b, p && p.c);
    else if(topic === 'ty') text = tyText(b);
    else { text = obsText(b, p); chart = p && p.t ? 'hyeto' : /毫米/.test(text) ? 'countyObs' : null; }
    const T = ['go', 'rain', 'start', 'all', 'alert', 'margin', 'risk', 'warn', 'ty', 'obs', 'wind', 'temp', 'wave'].includes(topic) ? `\n${stamp(b)}` : '';
    if(!spot && sc && p === sc.p) text = `${sc.n}在${nick(p)}，我用${short(p.t)}的資料看。\n${text}`;
    if(spot && p && p.t) text = `${spot.gps ? '你那邊' : spot.n}在${nick(p)}，我用${short(p.t)}的資料看。\n${text}`;
    return {text:text + T, more:[], mm:topic === 'flood' ? askMm(q) : 0, place:p ? {c:p.c, t:p.t, ...(spot ? {s:spot} : {})} : undefined, topic, chart, win:topic === 'all' ? [w.off, w.off + 2] : [w.a, w.b]};
  }
  //  給自由聊天服務參考的現況摘要：讓它講到數字時，只能用這裡面的
  async function brief(load, last){
    const ms = Date.now(), b = live(await load('archive/brief.json'), await load('formosa_now.json').catch(()=>null), ms); learn(b); const off = Math.max(0, Math.round((Date.parse(new Date(ms + 288e5).toISOString().slice(0, 10)) - Date.parse(b.base)) / 864e5)), w = {a:off, b:off + 2, off};
    return [`現在時間 ${new Date(ms + 288e5).toISOString().slice(0, 16).replace('T', ' ')}（臺灣）`, rainList(b, '', w), alertText(b, null).split('\n')[0], b.ty.length ? tyText(b) : '目前沒有颱風。', last && last.t && !(last.s && last.s.gps) ? `上一個問到的地方：${last.s && !last.s.gps ? last.s.n + '，' : ''}${rainTown(b, last, w)}\n${alertText(b, last)}` : ''].filter(Boolean).join('\n').slice(0, 1500);
  }
  return {ask, norm, places, when, score, live, greet, brief, ahead, landmarks, landmark};
})();

/* LINE 官方帳號 → FORMOSA 問答（Cloudflare Worker）。
   只用「回覆」（Reply API，不計入每月則數），不主動推播；資料一律讀網站上已公開的 JSON，這裡不存任何對話。
   需要的設定（Worker 的 Settings → Variables and Secrets）：
     LINE_SECRET  Secret  頻道密鑰（Channel secret），驗證訊息確實由 LINE 送來
     LINE_TOKEN   Secret  頻道存取權杖（Channel access token）
     SITE         Text    FORMOSA 網址，結尾含 /
     ALLOW        Text    允許使用的對象代碼，逗號分隔（U 開頭是個人、C 開頭是群組、R 開頭是聊天室）；沒列入的一律不回答內容 */
const _last = new Map();                                   // 上一個問到的地點（只留在記憶體，Worker 休眠就消失）
async function _signed(body, sig, secret){
  const e = new TextEncoder(), k = await crypto.subtle.importKey('raw', e.encode(secret), {name:'HMAC', hash:'SHA-256'}, false, ['verify']);
  let raw; try{ raw = Uint8Array.from(atob(sig || ''), c=>c.charCodeAt(0)); }catch(x){ return false; }
  return crypto.subtle.verify('HMAC', k, raw, e.encode(body));
}
function _loader(site){
  const m = {};
  return f=>/^ask\/(places|spots)\.json$/.test(f) ? Promise.reject(new Error('LINE 版不用地標'))      // 1.4 MB，超過免費 Worker 一次能用的運算時間
    : m[f] || (m[f] = fetch(new URL(f, site), {cf:{cacheTtl:/brief|now/.test(f) ? 120 : 3600, cacheEverything:true}}).then(r=>{ if(!r.ok) throw new Error(`${f} HTTP ${r.status}`); return r.json(); }));
}
async function _answer(ev, env){
  const s = ev.source || {}, id = s.groupId || s.roomId || s.userId || '', M = ev.message || {}, group = !!(s.groupId || s.roomId);
  if(ev.type !== 'message' || M.type !== 'text' || !ev.replyToken) return null;
  let q = M.text.trim();
  if(group){                                               // 群組裡要叫名字才回答，平常的聊天不插話
    const me = ((M.mention || {}).mentionees || []).filter(x=>x.isSelf);
    if(!me.length && !/^(formosa|問[\s:：])/i.test(q)) return null;
    me.sort((a, b)=>b.index - a.index).forEach(x=>{ q = q.slice(0, x.index) + q.slice(x.index + x.length); });
    q = q.replace(/^\s*(formosa|問)[\s:：,，]*/i, '').trim();
  }
  const ok = (env.ALLOW || '').split(/[,\s，]+/).filter(Boolean);
  if(!ok.includes(id)) return {text:`這個帳號目前尚未開放。\n代碼：${id}`, more:[]};
  try{
    const r = await AskFormosa.ask(q.slice(0, 60), _loader(env.SITE), _last.get(id));
    if(r.place){ if(_last.size > 500) _last.clear(); _last.set(id, r.place); }
    return r;
  }catch(e){ console.log('查詢失敗', e.message); return {text:'目前讀不到查詢資料，請稍後再試。', more:[]}; }
}
export default {
  async fetch(req, env){
    if(req.method !== 'POST') return new Response('FORMOSA LINE webhook');
    const body = await req.text();
    if(!env.LINE_SECRET || !(await _signed(body, req.headers.get('x-line-signature'), env.LINE_SECRET))) return new Response('bad signature', {status:401});
    for(const ev of JSON.parse(body).events || []){
      const r = await _answer(ev, env); if(!r) continue;
      const items = (r.more || []).slice(0, 12).map(t=>({type:'action', action:{type:'message', label:t.length > 20 ? t.slice(0, 19) + '…' : t, text:(ev.source.type === 'user' ? '' : '問 ') + t}}));
      const x = await fetch('https://api.line.me/v2/bot/message/reply', {method:'POST', headers:{'content-type':'application/json', authorization:`Bearer ${env.LINE_TOKEN}`},
        body:JSON.stringify({replyToken:ev.replyToken, messages:[{type:'text', text:r.text.slice(0, 4900), ...(items.length ? {quickReply:{items}} : {})}]})});
      if(!x.ok) console.log('LINE 回覆失敗', x.status, await x.text());
    }
    return new Response('ok');
  }
};
