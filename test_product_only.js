// 網頁只顯示後端算好的 FORMOSA（2026-12-25）
//   ① 原始碼裡沒有任何融合、校正或觀測接管的計算（融合算法只能有後端那一份）
//   ② 畫面取到的量、警戒、強弱降雨＝data.json 的成品，一個數字都不改
//   ③ 觀測接管只在「同一天、同一段、75 分鐘內」採用；關掉就回到主排程的預報
//   ④ 沒有成品時顯示為無資料，不拿別的模式頂替
//   ⑤ 明細面板、極端訊號、F-c 起始權重都讀後端給的表
//   ⑥ 逐時實測：某一小時的雨＝結束那個整點的鍵
// 執行：node test_product_only.js（需要 puppeteer；本機 8899 開著 _local.html）
const fs = require('fs'), puppeteer = require('puppeteer');
const E = [process.env.PUPPETEER_EXECUTABLE_PATH, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find(p=>p && fs.existsSync(p));
const L = {args: ['--no-sandbox', '--disable-dev-shm-usage']}; if(E) L.executablePath = E;
const bad = [], ok = (c, m)=>{ console.log((c ? '  OK  ' : '  FAIL ') + m); if(!c) bad.push(m); };
const src = fs.readFileSync('index.html', 'utf8');
const GONE = ['_blendQpf', '_blendMembers', '_calibrate', 'calDay', 'pointQ', 'biasFactor', 'leadFactor', '_applyNowcast', '_nowcastSeg',
  '_noRainEvidence', 'detectSynthetic', '_dropDeadZeroModels', 'BLEND_WARN_Q', 'CWA_BLEND_W', 'BLEND_LEAD', 'ADAPTIVE_BLEND', 'rain_hourly.json'];
const left = GONE.filter(k=>new RegExp('(^|[^\\w])' + k.replace('.', '\\.') + '(?!\\w)', 'm').test(src)); ok(!left.length, `原始碼沒有融合算法（${left.join('、') || '無'}）`);
(async()=>{
  const b = await puppeteer.launch(L), g = await b.newPage(), errs = [];
  g.on('pageerror', e=>errs.push(String(e).slice(0, 160)));
  await g.setRequestInterception(true); g.on('request', r=>/^http:\/\/127\.0\.0\.1|^data:|^blob:/.test(r.url()) ? r.continue() : r.abort());
  await g.goto('http://127.0.0.1:8899/_local.html', {waitUntil: 'domcontentloaded', timeout: 90000});
  await g.waitForFunction('!!window._auxDone', {timeout: 60000}); await g.evaluate(()=>window._auxDone);
  const R = await g.evaluate(()=>{
    const o = {}, eq = (a, c)=>JSON.stringify(a) === JSON.stringify(c), p = n=>String(n).padStart(2, '0');
    const keep = window.FORMOSA_NOW, has = !!window.BLEND;
    if(!has){                                       // data.json 還是舊格式：造一份最小的成品
      window.BLEND = {v: 4, skip: ['cma', 'icon'], members: {}, mix: {}, cwa: {}, skill: {}, fc: {}, fc_auto: {}};
      FC_ZONES.forEach(z=>{ BLEND.members[z] = ['ecmwf', 'gfs']; BLEND.mix[z] = Array(16).fill({ecmwf: 60, gfs: 40}); BLEND.cwa[z] = Array(16).fill(30);
        BLEND.skill[z] = {ecmwf: [1.2, 8, 30]}; BLEND.fc[z] = {cwa: 1.5, ecmwf: 1}; BLEND.fc_auto[z] = {ecmwf: .45}; });
      TOWNSHIPS.forEach((t, i)=>{ t.qpf_blend = Array.from({length: 64}, (_, k)=>(i + k) % 9); t.qpf_warn = t.qpf_blend.map(v=>v + 2); t.blend_day = Array(8).fill([4, 5, 1.2, 8]); });
    }
    window.FORMOSA_NOW = null;
    o.same = TOWNSHIPS.filter(t=>eq(getQpfArr(t, 'qpf_blend'), t.qpf_blend) && eq(getQpfArr(t, 'qpf_warn'), t.qpf_warn)
      && eq(getQpfArr(t, 'qpf_hi'), t.qpf_hi) && eq(getQpfArr(t, 'qpf_lo'), t.qpf_lo)).length; o.n = TOWNSHIPS.length;
    // 觀測接管
    const t = TOWNSHIPS.find(x=>x.qpf_wrf && x.stations && x.stations.length) || TOWNSHIPS[0], k = t.county + t.township, s = _nowSeg(), d = SEG_EPOCH();
    const day = `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`, z = new Date(Date.now() + 8 * 3600e3).toISOString();
    const N = {at: z.slice(0, 16), date: day, seg: s, hours: 2, t: {[k]: [77.7, 88.8, 66.6, 99.9, 12.3, 20.5, 3.4]}};
    const get = n=>{ window.FORMOSA_NOW = n; return [getQpfArr(t, 'qpf_blend').slice(s, s + 3), getQpfArr(t, 'qpf_warn').slice(s, s + 3)]; };
    const base = get(null), on = get(N);
    o.on = eq(on, [[77.7, 66.6, t.qpf_blend[s+2]], [88.8, 99.9, t.qpf_warn[s+2]]]);
    o.off = {seg: eq(get({...N, seg: (s + 1) % 4}), base), date: eq(get({...N, date: '2020-01-01'}), base),
             old: eq(get({...N, at: new Date(Date.now() + 8 * 3600e3 - 80 * 60e3).toISOString().slice(0, 16)}), base)};
    window.FORMOSA_NOW = N; _nowcastOn = false; o.off.btn = eq([getQpfArr(t, 'qpf_blend').slice(s, s + 3), getQpfArr(t, 'qpf_warn').slice(s, s + 3)], base); _nowcastOn = true;
    o.keep = t.qpf_blend[s] !== 77.7;                  // 不可改到原始成品
    // 明細面板
    forecastModel = 'blend'; segFrom = segTo = s; renderBlendDetail(t); o.panel = document.getElementById('blend-detail').innerText;
    // 極端訊號與被排除的模式
    const m0 = (BLEND.members[_zoneOf(t)] || [])[0], f0 = MODEL_FIELD[m0], sv = t[f0], sc = t.qpf_cma;
    t[f0] = sv.slice(); t[f0][s] = 300; t.qpf_cma = Array(64).fill(150); const fl = _extremeFlag(t, s); t[f0] = sv; t.qpf_cma = sc;
    o.flag = fl && [fl.hits[0].v, fl.hits[0].m === m0, fl.blocked.map(x=>x.m).join(), fl.suppressed];
    o.fc = FC_ZONES.every(q=>FC_MODELS.every(([m])=>_fcDefault()[q][m] === ((BLEND.fc[q] || {})[m] || 0))) && _fcAutoWeight('山區', 'ecmwf') === BLEND.fc_auto['山區'].ecmwf;
    // 沒有成品
    const x = Object.assign({}, t); delete x.qpf_blend; delete x.qpf_warn; window.FORMOSA_NOW = null;
    o.none = [getQpfArr(x, 'qpf_blend').some(v=>v != null), getQpfArr(x, 'qpf_warn').some(v=>v != null)];
    renderBlendDetail(x); o.nonePanel = document.getElementById('blend-detail').innerText;
    // 逐時實測
    const h = window.RAIN_HOURLY_HOURS, H = window.RAIN_HOURLY; window.RAIN_HOURLY_HOURS = ['2026-12-25T14']; window.RAIN_HOURLY = {[k]: [5]};
    o.hour = [_obsAtHour(t, new Date(2026, 11, 25, 13)), _obsAtHour(t, new Date(2026, 11, 25, 14))]; window.RAIN_HOURLY_HOURS = h; window.RAIN_HOURLY = H;
    // 共用測站只列一次
    const c = _stnOnce(); o.once = [c({sid: 'A'}), c({sid: 'A'}), c({sid: ''}), c({sid: ''})];
    window.FORMOSA_NOW = keep; o.has = has; return o;
  });
  ok(R.same === R.n && R.n > 300, `${R.n} 個鄉鎮：量、警戒、強弱降雨與成品完全相同${R.has ? '' : '（data.json 還是舊格式，用測試成品）'}`);
  ok(R.on && R.keep, '觀測接管：目前這一段與下一段換成接管值、其他段不動，也不改到原始成品');
  ok(R.off.seg && R.off.date && R.off.old && R.off.btn, '不是同一段、不是同一天、超過 75 分鐘、或按鈕關閉 → 一律回到主排程的預報');
  ok(/77.7 mm/.test(R.panel) && /88.8 mm/.test(R.panel) && /過去 2 小時實測平均 12.3 mm、最大 20.5 mm/.test(R.panel) && /未來 1 小時 3.4 mm/.test(R.panel), '明細面板：兩條軌道與接管來源');
  ok(/%/.test(R.panel) && /地形分群/.test(R.panel), '明細面板：各模式占比');
  ok(R.flag && R.flag[0] === 300 && R.flag[1] && R.flag[2] === 'cma' && R.flag[3] === true, '極端訊號：成員報 300、排除名單的模式另列');
  ok(R.fc, 'F-c 起始權重與建議權重來自後端');
  ok(!R.none[0] && !R.none[1] && /還沒有 FORMOSA 成品/.test(R.nonePanel), '沒有成品 → 無資料並說明，不拿別的模式頂替');
  ok(R.hour[0] === 5 && R.hour[1] === null, '13–14 時的雨讀鍵 T14；14–15 時還沒有');
  ok(R.once.join() === 'true,false,true,true', '同一站是兩個鄉鎮的代表站 → 排行只列一次');
  ok(!errs.length, `無頁面錯誤（${errs.join('｜') || '無'}）`);
  await b.close(); console.log(bad.length ? `\n${bad.length} 項失敗` : '\n全部通過'); process.exit(bad.length ? 1 : 0);
})().catch(e=>{ console.log('❌ 例外：', e); process.exit(1); });
