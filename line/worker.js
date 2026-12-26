/* 自動產生，請勿直接修改：由 line/build.js 合併 ask.js 與 line/webhook.js */
/* 問 FORMOSA：查詢助理的解析與回答（2026-12-26）。網頁與 LINE 共用同一份，只查表、不推算。
   資料：archive/brief.json（雨量、ETR2%、警戒、特報、颱風）、ask/index.json 與 ask/<縣市>.json（收容所、村里）、ask/risk.json（坡地災害村里）、formosa_now.json（目前這一段）
   用法：AskFormosa.ask(問題, load, 上一個地點) → Promise<{text, more:[建議問題], place, topic}>；load(檔名) → Promise<物件> */
var AskFormosa = (function(){
  'use strict';
  const DAY = '日一二三四五六', norm = s=>String(s || '').replace(/台/g, '臺').replace(/[０-９]/g, c=>String.fromCharCode(c.charCodeAt(0) - 65248)).replace(/[\s　,，。？?！!、~～]/g, '');
  const TOPIC = [['shelter', /收容|避難(?!小屋)|躲|安置/], ['risk', /風險|危險|脆弱|優先|哪些村|哪個村|保全/], ['alert', /土石流|警戒|崩塌|ETR|坡地|疏散|撤離|大崩/i], ['ty', /颱風|熱帶性低氣壓/],
    ['warn', /特報|警報/], ['obs', /(現在|目前|剛|已經|今天到現在|觀測|實測|累積到).*雨|雨.*(排行|最大|最多|哪裡大)|哪裡.*雨/], ['rain', /雨|天氣|毫米|mm/i]];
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
    const find = (list, full)=>list.flatMap(c=>idx[c][1].filter(t=>full ? q.includes(t) : t.length > 2 && q.includes(short(t))).map(t=>({c, t})));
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
      const [past, rest] = part(q), done = Math.max(n[0] || 0, Math.round(past * 10) / 10), D = t[0].slice(), rd = Math.round(rest * 10) / 10;
      const lo = n[2].length ? Math.min(rd, part(n[2])[1]) : null, hi = n[3].length ? Math.max(rd, part(n[3])[1]) : null;
      D[0] = [Math.round((done + rd) * 10) / 10, lo == null ? null : Math.round(done + lo), hi == null ? null : Math.round(done + hi), n[0], lo, hi];
      if(r && sg === 3 && D[1]) D[1] = [Math.round(q.slice(4, 8).reduce((s, x)=>s + (x || 0), 0) * 10) / 10, D[1][1], D[1][2]];
      T[k] = [D, ...t.slice(1)];
    }
    return {...b, t:T};
  }

  const stamp = b=>`資料時間 ${b.at.slice(5, 7) * 1}/${b.at.slice(8, 10) * 1} ${b.at.slice(11)}`;
  const name = p=>p.c + p.t;
  const etr = t=>t && t[4] ? t[3] : null;

  function rainTown(b, p, w){
    const t = b.t[name(p)]; if(!t) return `查不到${name(p)}的預報。`;
    const L = [], sum = [];
    for(let i = w.a; i <= Math.min(w.b, t[0].length - 1); i++){ const [v, lo, hi, obs, l2, h2] = t[0][i]; sum.push(v);
      if(obs >= 1){ L.push(`${fmtDay(b.base, i)} 全天約 ${mm(v)} 毫米（已下 ${mm(obs)}，之後${h2 < 1 ? '沒有明顯降雨' : `約 ${Math.round(l2)}–${Math.round(h2)}`}）`); continue; }
      L.push(`${fmtDay(b.base, i)} ${i > 6 ? `趨勢約 ${mm(v)}` : mm(v)} 毫米${lo != null && Math.round(hi) > Math.round(lo) ? `（${lo}–${hi}）` : ''}`); }
    if(!L.length) return '預報只到未來 10 天。';
    return `${name(p)}雨量預報\n${L.join('\n')}${L.length > 1 ? `\n合計約 ${mm(sum.reduce((x, y)=>x + y, 0))} 毫米` : ''}`;
  }
  function rainCounty(b, c, w){
    const R = Object.entries(b.t).filter(([k])=>k.startsWith(c)).map(([k, t])=>[k.slice(3), t[0].slice(w.a, w.b + 1).reduce((s, x)=>s + x[0], 0)]).sort((x, y)=>y[1] - x[1]);
    const d = w.a === w.b ? fmtDay(b.base, w.a) : `${fmtDay(b.base, w.a)}至${fmtDay(b.base, w.b)}`;
    if(!R.length) return `查不到${c}的預報。`;
    if(R[0][1] < 1) return `${c} ${d}各地雨量預報都不到 1 毫米。`;
    return `${c} ${d}雨量預報，較大的地方：\n${R.slice(0, 5).map(x=>`${x[0]} ${mm(x[1])} 毫米`).join('\n')}`;
  }
  function etrLine(t){
    const e = etr(t); if(!e || t[2] == null) return '';
    const f = k=>e[k] ? `${e[k][0]}–${e[k][2]}%` : '—';
    return `ETR2% 目前 ${Math.round(t[2])}%，未來 24 小時 ${f('24h')}、72 小時 ${f('72h')}、7 天 ${f('7d')}（達 100% 即到警戒值 ${t[4]} 毫米）`;
  }
  const official = (b, pre)=>[...b.df.map(x=>[...x, '土石流']), ...b.ll.map(x=>[...x, '大規模崩塌'])].filter(x=>x[1].startsWith(pre)).sort((x, y)=>x[0] < y[0] ? -1 : 1);
  function alertText(b, p){
    const pre = p ? name(p) : '', A = official(b, pre), n = k=>A.filter(x=>x[0] === k).length, L = [];
    L.push(A.length ? `${pre || '全臺'}官方警戒：紅色 ${n('r')} 處、黃色 ${n('y')} 處` : `${pre || '全臺'}目前沒有官方發布的土石流或大規模崩塌警戒。`);
    A.slice(0, 8).forEach(x=>L.push(`${x[0] === 'r' ? '紅色' : '黃色'}｜${x[3]} ${x[2]}（${x[1]}）`));
    if(A.length > 8) L.push(`其餘 ${A.length - 8} 處請看地圖。`);
    if(p && p.t){ const t = b.t[pre];
      if(t && (t[5][0] || t[5][1])) L.push(`境內有土石流潛勢溪流 ${t[5][0]} 條、大規模崩塌潛勢區 ${t[5][1]} 處。`);
      const e = etrLine(t); if(e) L.push(e); else if(t && !t[4]) L.push('這裡沒有土石流警戒值。'); }
    if(A.length) L.push('是否疏散，請依當地公所與縣市政府通知。');
    return L.join('\n');
  }
  function shelterText(D, p, q){
    const T = D.towns[p.t]; if(!T || !T.s.length) return `查不到${name(p)}的避難收容所。`;
    const v = Object.keys(T.v).filter(x=>q.includes(x) || x.length > 2 && q.includes(x.slice(0, -1)) && /[村里]/.test(q)).sort((x, y)=>y.length - x.length)[0];
    const kind = /水災|淹水/.test(q) ? '水災' : /地震|震災/.test(q) ? '震災' : /海嘯/.test(q) ? '海嘯' : /土石流|坡地|崩塌/.test(q) ? '土石流' : '';
    let S = T.s.filter(s=>(!kind || s[4].includes(kind)));
    const near = v ? S.filter(s=>s[1] === v) : [];
    const list = near.length ? near : S;
    if(!list.length) return `${name(p)}沒有登記適用${kind}的收容所。`;
    list.sort((x, y)=>x[5].length - y[5].length || (y[3] || 0) - (x[3] || 0));
    const L = [`${name(p)}${v || ''}${kind ? `適用${kind}的` : ''}避難收容所，共 ${list.length} 處${v && !near.length ? `（${v}沒有，以下為全${p.t.slice(-1)}）` : ''}`];
    list.slice(0, 5).forEach(s=>L.push(`${s[0]}（${s[1] ? s[1] + '，' : ''}可收容 ${s[3] || '—'} 人）\n　${s[2] || '地址未登記'}${s[5].length ? `\n　位於${s[5].some(z=>/LL/.test(z)) ? '大規模崩塌' : '土石流'}影響範圍內，坡地災害時不宜使用` : ''}`));
    if(list.length > 5) L.push(`其餘 ${list.length - 5} 處請開地圖「重要公共設施」的避難收容所圖層。`);
    L.push('是否開設，請以當地公所公布為準。');
    return L.join('\n');
  }
  // 風險＝危害（未來 72 小時 ETR2%）× 暴露度（保全戶）× 脆弱度，取幾何平均後乘 10
  function score(v, b, h){
    const t = b.t[v.c + v.t], e = etr(t), x = h && e && e[h] ? Math.min(1, e[h][1] / 100) : null;
    return h ? (x == null ? 0 : Math.cbrt(x * v.E * v.V) * 10) : Math.sqrt(v.E * v.V) * 10;
  }
  function riskText(b, R, p){
    const V = R.v.filter(v=>v.hh > 0 && (!p || v.c === p.c && (!p.t || v.t === p.t)));
    if(!V.length) return `${p ? name(p) : '全臺'}沒有列管保全戶的坡地災害村里。`;
    const H = V.map(v=>[score(v, b, '72h'), v]).sort((x, y)=>y[0] - x[0]);
    const wet = H.some(x=>{ const e = etr(b.t[x[1].c + x[1].t]); return e && e['72h'] && e['72h'][1] >= 40; });
    const L = wet ? H : V.map(v=>[score(v, b, ''), v]).sort((x, y)=>y[0] - x[0]);
    const out = [`${p ? name(p) : '全臺'}坡地災害要先留意的村里${wet ? '（未來 72 小時）' : '（目前各地 ETR2% 都低，以平時的暴露度與脆弱度排序）'}`];
    L.slice(0, 6).forEach(([s, v], i)=>out.push(`${i + 1}. ${v.c}${v.t}${v.v}　${s.toFixed(1)}\n　保全戶至少 ${v.hh} 戶${v.e65 != null ? `、65 歲以上 ${v.e65}%` : ''}${v.sd != null ? `、最近可用收容所約 ${v.sd} 公里` : ''}`));
    return out.join('\n');
  }
  function warnText(b, c){
    const L = [], pick = o=>Object.entries(o).filter(([k])=>!c || k === c);
    const by = {};
    pick(b.hw).forEach(([k, v])=>(by[v[0] + '特報'] = by[v[0] + '特報'] || []).push(k));
    pick(b.ow).forEach(([k, v])=>v.forEach(x=>(by[x + '特報'] = by[x + '特報'] || []).push(k)));
    Object.entries(by).forEach(([k, v])=>L.push(`${k}：${v.join('、')}`));
    return L.length ? `中央氣象署目前發布\n${L.join('\n')}` : `${c || '全臺'}目前沒有大雨、豪雨或強風特報。`;
  }
  const tyText = b=>b.ty.length ? b.ty.map(y=>`${y[0]}：${y[1].slice(5, 7) * 1}/${y[1].slice(8, 10) * 1} ${y[1].slice(11)} 位於北緯 ${y[2]} 度、東經 ${y[3]} 度，近中心最大風速每秒 ${y[4]} 公尺，中心氣壓 ${y[5]} 百帕${y[6] ? `，七級風暴風半徑 ${y[6]} 公里` : ''}`).join('\n') : '目前西北太平洋沒有命名颱風或列報中的熱帶性低氣壓。';
  function obsText(b, p){
    if(p && p.t){ const t = b.t[name(p)]; return t && t[1] != null ? `${name(p)}過去 24 小時最大雨量 ${Math.round(t[1])} 毫米。` : `查不到${name(p)}的實測雨量。`; }
    const S = p ? Object.entries(b.t).filter(([k, t])=>k.startsWith(p.c) && t[1] > 0).sort((x, y)=>y[1][1] - x[1][1]).slice(0, 5).map(([k, t])=>`${k.slice(3)} ${Math.round(t[1])} 毫米`)
      : b.top.slice(0, 6).map(x=>`${x[2]} ${x[1]} ${Math.round(x[0])} 毫米`);
    return S.length ? `${p ? p.c : '全臺'}過去 24 小時雨量較大的地方：\n${S.join('\n')}` : `${p ? p.c : '全臺'}過去 24 小時沒有明顯降雨。`;
  }
  const HELP = '可以這樣問：\n南澳明天會下多少雨\n花蓮縣未來三天雨量\n信義鄉土石流警戒\n蘇澳朝陽里收容所\n哪裡風險最高\n現在哪裡雨最大\n有颱風嗎';

  async function ask(q0, load, last, now){
    const ms = now ? Date.parse(now + ':00+08:00') : Date.now();              // now：測試用，臺灣時間 YYYY-MM-DDTHH:MM
    now = new Date(ms + 288e5).toISOString().slice(0, 10);
    const q = norm(q0), idx = await load('ask/index.json'), b = live(await load('archive/brief.json'), await load('formosa_now.json').catch(()=>null), ms);
    let topic = (TOPIC.find(x=>x[1].test(q)) || [''])[0], P = places(q, idx);
    if(/^(help|說明|怎麼用|功能|你好|哈囉|嗨|hi|hello)/i.test(q) || !q) return {text:HELP, more:['哪裡風險最高', '現在哪裡雨最大'], topic:'help'};
    if(P.length > 1){
      const s = P[0].t ? short(P[0].t) : P[0].c.slice(0, 2), rest = P.reduce((z, x)=>z.replace(name(x), '').replace(x.t || x.c, ''), q).replace(s, '').slice(0, 14);
      return {text:`「${s}」有 ${P.length} 個地方，要查哪一個？`, more:P.slice(0, 8).map(x=>name(x) + rest), topic:'which'};
    }
    let p = P[0] || null;
    if(!p && last && !/全臺|全國|哪裡|各地/.test(q) && (topic && !['ty', 'warn'].includes(topic) || /那|呢|明天|後天|[週周]末|未來/.test(q))) p = last;        // 接著問同一個地方
    if(!topic) topic = p ? (/天|日|[週周]|\d/.test(q.replace(p.t, '').replace(p.c, '')) ? 'rain' : 'all') : '';
    if(!topic) return {text:`沒有看懂這個問題。\n${HELP}`, more:['哪裡風險最高', '現在哪裡雨最大'], topic:'help'};
    const w = when(q, b.base, now);
    let text, more = [];
    if(topic === 'rain'){
      if(w.far) text = '預報只到未來 10 天。';
      else if(!p) text = topRain(b, w);
      else text = p.t ? rainTown(b, p, w) : rainCounty(b, p.c, w);
    } else if(topic === 'all'){
      const t = b.t[name(p)];
      text = p.t ? [rainTown(b, p, when('未來三天', b.base, now)), etrLine(t), ...official(b, name(p)).slice(0, 3).map(x=>`官方${x[0] === 'r' ? '紅色' : '黃色'}警戒：${x[3]} ${x[2]}`), b.hw[p.c] ? `${p.c}有${b.hw[p.c][0]}特報` : ''].filter(Boolean).join('\n')
        : rainCounty(b, p.c, when('未來三天', b.base, now)) + (b.hw[p.c] ? `\n${p.c}有${b.hw[p.c][0]}特報` : '');
    } else if(topic === 'alert') text = alertText(b, p);
    else if(topic === 'shelter') text = !p ? '要查哪個鄉鎮市區的收容所？例如：蘇澳朝陽里收容所' : !p.t ? `${p.c}的哪個鄉鎮市區？例如：${p.c}${idx[p.c][1][0]}收容所` : shelterText(await load(`ask/${idx[p.c][0]}.json`), p, q);
    else if(topic === 'risk') text = riskText(b, await load('ask/risk.json'), p);
    else if(topic === 'warn') text = warnText(b, p && p.c);
    else if(topic === 'ty') text = tyText(b);
    else text = obsText(b, p);
    if(p && p.t) more = [['rain', '未來一週雨量'], ['alert', '土石流警戒'], ['shelter', '收容所'], ['risk', '哪些村里風險高']].filter(x=>x[0] !== topic).map(x=>short(p.t).length > 1 ? name(p) + x[1] : '');
    else if(p) more = [['risk', '風險最高的村里'], ['obs', '目前雨量'], ['warn', '特報'], ['rain', '未來三天雨量']].filter(x=>x[0] !== topic).map(x=>p.c + x[1]).slice(0, 3);
    else more = [['risk', '哪裡風險最高'], ['obs', '現在哪裡雨最大'], ['alert', '全臺土石流警戒'], ['ty', '有颱風嗎']].filter(x=>x[0] !== topic).map(x=>x[1]).slice(0, 3);
    return {text:`${text}\n${stamp(b)}`, more:more.filter(Boolean).slice(0, 4), place:p || undefined, topic};
  }
  function topRain(b, w){
    const R = Object.entries(b.t).map(([k, t])=>[k, t[0].slice(w.a, w.b + 1).reduce((s, x)=>s + x[0], 0)]).sort((x, y)=>y[1] - x[1]).slice(0, 6);
    return `${w.a === w.b ? fmtDay(b.base, w.a) : `${fmtDay(b.base, w.a)}至${fmtDay(b.base, w.b)}`}雨量預報較大的地方：\n${R.map(x=>`${x[0]} ${mm(x[1])} 毫米`).join('\n')}`;
  }
  return {ask, norm, places, when, score, live, HELP};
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
  return f=>m[f] || (m[f] = fetch(new URL(f, site), {cf:{cacheTtl:/brief|now/.test(f) ? 120 : 3600, cacheEverything:true}}).then(r=>{ if(!r.ok) throw new Error(`${f} HTTP ${r.status}`); return r.json(); }));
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
