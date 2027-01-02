// 右側面板：逐日圖畫到最後一天、字看得清楚、圖不變形
// ====================================================================
// 使用者回報兩件事，這裡各擋住一種「同類問題再發生」：
//   ① 逐日雨量圖的 ETR2% 少最後一天 —— 每個模式最後一天都不滿 24 小時，圖問的是當天 24 時。
//      擋法：凡是有雨量預報的日子，有警戒值的鄉鎮就要有 ETR2%；整天沒有預報的日子兩者都要是空的，不可寫成 0。
//   ② 字太小、圖被壓扁 —— 畫布大小和顯示大小各寫各的。
//      擋法：面板裡看得到的字至少 12 像素；每一張圖的作圖比例和顯示比例一致；縮放視窗後會自己重畫。
const fs = require('fs');
const puppeteer = require('puppeteer');
const _EXEC = [process.env.PUPPETEER_EXECUTABLE_PATH, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium/chrome-linux/chrome'].find(p => p && fs.existsSync(p));
const _LAUNCH = { args: ['--no-sandbox', '--disable-dev-shm-usage'] }; if (_EXEC) _LAUNCH.executablePath = _EXEC;
const bad = []; let n = 0; const ok = (c, m) => { n++; if (!c) bad.push(m); };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const br = await puppeteer.launch(_LAUNCH), pg = await br.newPage();
  await pg.setViewport({ width: 1500, height: 2600 });
  pg.on('pageerror', e => bad.push('頁面例外：' + e.message));
  await pg.goto('http://127.0.0.1:8899/_local.html', { waitUntil: 'domcontentloaded', timeout: 180000 });
  await pg.waitForFunction('window._dataGenAt && TOWNSHIPS.length > 300', { timeout: 120000 }); await wait(2500);

  // ① 每個模式、每個有警戒值的鄉鎮、每一天
  const a = await pg.evaluate(() => {
    const out = []; const was = forecastModel;
    for (const m of Object.keys(MODEL_FIELD)) {
      const f = MODEL_FIELD[m]; let lack = 0, zero = 0, extra = 0, last = 0; forecastModel = m;
      for (const t of TOWNSHIPS) {
        if (!(t.alert_val > 0)) continue;
        const d = _townChartData(t, 'daily', f), q = getQpfArr(t, f);
        for (let i = 0; i < d.nItems; i++) {
          const has = [0, 1, 2, 3].some(k => q[i * 4 + k] != null);
          if (has && d.rain[i] != null && d.etr[i] == null) lack++;
          if (has) last = Math.max(last, i);
          if (!has && i > 0 && q.length >= i * 4 + 4) { if (d.rain[i] === 0) zero++; if (d.etr[i] != null) extra++; }
        }
      }
      out.push({ m, lack, zero, extra, last });
    }
    forecastModel = was; return out;
  });
  for (const r of a) { ok(!r.lack, `${r.m}：有雨量卻沒有 ETR2% 的有 ${r.lack} 筆`); ok(!r.zero, `${r.m}：沒有預報的日子雨量寫成 0，${r.zero} 筆`); ok(!r.extra, `${r.m}：沒有預報的日子卻有 ETR2%，${r.extra} 筆`); }
  //  逐時的線仍然只畫到有預報的地方，不會往後延長
  ok(await pg.evaluate(() => { const t = TOWNSHIPS.find(t => t.alert_val > 0), q = getQpfArr(t, 'qpf_blend'), L = q.reduce((a, v, i) => v != null ? i : a, -1); return L % 4 === 3 || calcEtr2AtSeg(t, Math.floor(L / 4) * 4 + 3, 'qpf_blend', true) == null; }), '逐時：超過預報長度還有值');

  // ② 展開全部段落後量字級與圖
  const open = () => pg.evaluate(async () => { for (const a of document.querySelectorAll('#sb .sec-arrow')) if (a.textContent.trim() === '▸') { (a.closest('.sec-h') || a.parentElement).click(); await new Promise(r => setTimeout(r, 60)); } await new Promise(r => setTimeout(r, 1500)); });
  const look = () => pg.evaluate(() => {
    const small = {}, w = document.createTreeWalker(document.getElementById('sb'), NodeFilter.SHOW_TEXT); let x;
    while (x = w.nextNode()) { const t = x.textContent.trim(), e = x.parentElement; if (!t || e.tagName === 'OPTION' || !e.offsetParent) continue; const f = parseFloat(getComputedStyle(e).fontSize); if (f < 12) small[f + ' ' + t.slice(0, 12)] = 1; }
    const cv = [...document.querySelectorAll('#sb canvas')].filter(c => c.offsetWidth).map(c => ({ id: c.id, k: (c.width / c.offsetWidth) / (c.height / c.offsetHeight), w: c.offsetWidth, d: c._dw }));
    const sc = document.getElementById('sb-scroll'); const hid = ['seg-rows'].filter(i => { const e = document.getElementById(i), h = document.getElementById('arrow-seg'); return h.textContent.trim() === '▾' && !e.offsetHeight && document.getElementById('sec-seg').offsetParent; });
    return { small: Object.keys(small).slice(0, 6), bent: cv.filter(c => Math.abs(c.k - 1) > .03).map(c => c.id + ' ' + c.k.toFixed(2)), stale: cv.filter(c => Math.abs((c.d || 0) - c.w) > 1).map(c => c.id), n: cv.length, over: sc.scrollWidth - sc.clientWidth, hid };
  });
  const judge = (r, s) => { ok(!r.small.length, `${s}：字小於 12 像素 ${r.small.join('、')}`); ok(!r.bent.length, `${s}：圖被拉扁 ${r.bent.join('、')}`); ok(!r.stale.length, `${s}：圖沒有跟著寬度重畫 ${r.stale.join('、')}`); ok(r.over <= 1, `${s}：內容超出面板 ${r.over} 像素`); ok(!r.hid.length, `${s}：段落標成展開卻沒有內容 ${r.hid.join('、')}`); ok(r.n >= 6, `${s}：圖只有 ${r.n} 張`); };
  await open(); judge(await look(), '全臺');
  await pg.evaluate(() => focusTownship('宜蘭縣', '蘇澳鎮')); await wait(1500); await open(); judge(await look(), '鄉鎮');
  const settle = () => pg.waitForFunction(() => [...document.querySelectorAll('#sb canvas')].filter(c => c.offsetWidth).every(c => Math.abs((c._dw || 0) - c.offsetWidth) <= 1), { timeout: 15000, polling: 200 }).catch(() => 0);      // 機器忙的時候晚一點才重畫，等到畫完再量
  await pg.setViewport({ width: 1900, height: 2600 }); await wait(600); await settle(); judge(await look(), '放寬視窗後');
  await pg.setViewport({ width: 1100, height: 2600 }); await wait(600); await settle(); judge(await look(), '縮窄視窗後');

  //  提示框：白底上不可以用白色寫數值；圖表的提示框不蓋住正在看的圖；沒有預報的日子要說沒有預報
  const tip = await pg.evaluate(async () => {
    const T = TOWNSHIPS.filter(t => _windRow(t) && _waveRow(t)).slice(0, 30), white = T.filter(t => /[; "]color:\s*(#fff(fff)?|#FFFF00|#00FFFF|#00FF00)\b/i.test(_windRow(t) + _waveRow(t) + _tempRow(t) + _windowRisk(t))).length;
    await new Promise(r => setTimeout(r, 200)); const c = document.getElementById('cv'), m = forecastModel; if (!secOpen.daily) toggleSec('daily'); c.scrollIntoView({ block: 'center' }); await new Promise(r => setTimeout(r, 400));
    const at = async () => { const G = _chartGeom('cv'), f = (G.pL + G.itemW * 15.5) / c._vw, r = c.getBoundingClientRect(); showChartTooltip({ clientX: r.left + r.width * f, clientY: r.top + 60 }, 'cv'); const e = document.getElementById('chart-hover-tip'), q = e.getBoundingClientRect(); return { t: e.innerText, r: q.right, l: document.getElementById('sb').getBoundingClientRect().left }; };
    const a = await at(); forecastModel = 'icon'; updateInfo(selected); await new Promise(r => setTimeout(r, 300)); const b = await at(); forecastModel = m; updateInfo(selected); hideChartTooltip(); return { n: T.length, white, a, b };
  });
  ok(tip.n > 5 && !tip.white, `提示框有 ${tip.white} 個鄉鎮用淺色寫數值，白底看不見`); ok(tip.a.r <= tip.a.l, '圖表提示框蓋住右側面板的圖'); ok(/預報到 \d+ 時/.test(tip.a.t) && /18-24時：\s*—\s*$/m.test(tip.a.t), '最後一天沒有寫預報到幾時'); ok(/沒有預報到這一天/.test(tip.b.t), `預報較短的模式，後面的日子沒有說明：${tip.b.t.slice(0, 40)}`);

  //  圖上的字互相不疊在一起（最窄的面板；把每一次寫字的位置記下來比對）
  const hitText = await pg.evaluate(async () => {
    const P = CanvasRenderingContext2D.prototype, f = P.fillText, rec = new Map(); P.fillText = function (t, x, y) { const c = this.canvas, m = this.getTransform(); if (c.id && Math.abs(m.b) < 1e-6 && String(t).trim()) { const w = this.measureText(t).width, h = parseFloat(/([\d.]+)px/.exec(this.font)[1]), l = this.textAlign === 'center' ? x - w / 2 : this.textAlign === 'right' ? x - w : x; (rec.get(c.id) || rec.set(c.id, []).get(c.id)).push([String(t), l, y - h * .8, l + w, y]); } return f.apply(this, arguments); };
    const out = []; for (const id of Object.keys(_PANEL_DRAW)) { const c = document.getElementById(id); if (!c || !c.offsetWidth) continue; rec.delete(id); _PANEL_DRAW[id](); const L = rec.get(id) || []; for (let i = 0; i < L.length; i++) { if (L[i][1] < -1 || L[i][3] > c._vw + 1) out.push(`${id}：「${L[i][0]}」超出圖邊`); for (let j = i + 1; j < L.length; j++) { const a = L[i], b = L[j], ox = Math.min(a[3], b[3]) - Math.max(a[1], b[1]), oy = Math.min(a[4], b[4]) - Math.max(a[2], b[2]); if (ox > 1.5 && oy > 4) out.push(`${id}：「${a[0]}」「${b[0]}」`); } } }
    P.fillText = f; return out;
  });
  ok(!hitText.length, `圖上的字疊在一起 ${hitText.length} 處：${hitText.slice(0, 12).join('、')}`);

  //  長條圖點得到正確的那一列（作圖座標和顯示大小不同時容易點錯）
  const hit = await pg.evaluate(async () => {
    const c = document.getElementById('cv-countytowns'); c.scrollIntoView({ block: 'center' }); await new Promise(r => setTimeout(r, 300)); drawCountyTowns();
    const r = c.getBoundingClientRect(), h = c._ctHits[3], k = r.width / c._vw; c.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 200, clientY: r.top + h.y * k })); await new Promise(r => setTimeout(r, 300)); return [selected && selected.county + selected.township, h.t.county + h.t.township];
  });
  ok(hit[0] === hit[1], `點第 4 列選到 ${hit[0]}，應為 ${hit[1]}`);

  // 手機
  await pg.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); await pg.reload({ waitUntil: 'domcontentloaded' }); await pg.waitForFunction('window._dataGenAt && TOWNSHIPS.length > 300', { timeout: 120000 }); await wait(2500);
  await pg.evaluate(() => { focusTownship('宜蘭縣', '大同鄉'); [...document.querySelectorAll('#u2-nav button')].find(b => /鄉鎮/.test(b.textContent)).click(); }); await wait(900); await open(); judge(await look(), '手機');

  await br.close(); bad.forEach(x => console.log('✗', x)); console.log(`${bad.length ? '✗' : '✓'} 右側面板 ${n - bad.length}/${n}`); process.exit(bad.length ? 1 : 0);
})().catch(e => { console.log('✗', e.message); process.exit(1); });
