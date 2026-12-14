// 地圖回看（2026-12-14）：校驗面板選日期／時次 → 地圖換成當時系統上的資料
//   守住：
//   ① 平常（沒有 ?replay）完全不動：Date 是原生的、沒有回看列、雷達等即時輔助檔照常載入
//   ② 回看：整頁的「現在」＝快照產出時刻；資料來自快照；即時輔助檔一律不混進來
//   ③ 回看時校驗面板切到「單日＝那一天」
//   ④ 選單從 archive/maps/index.json 產生，05:30 為預設時次；按鈕產生正確的回看網址
//   ⑤ .gz 由前端自行解壓（Pages 不保證加 Content-Encoding）
// 快照用 repo 的 data.json 改造（請求攔截供應），不依賴 archive/ 裡實際有哪些檔。
const puppeteer = require('puppeteer');
const fs = require('fs'), zlib = require('zlib'), path = require('path');
const fails = [];
const ok = (c, m)=>{ console.log((c ? '  OK  ' : '  FAIL ') + m); if(!c) fails.push(m); };

const live = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
const snap = JSON.parse(JSON.stringify(live));
snap.generated_at = '2026-12-07T05:50:09';
snap.base_time = '2026-12-07T00:00:00';
snap.townships[0].etr2 = 123.4;                    // 記號：回看時地圖上的值必須是這個
['temp_fcst', 'tide_fcst', 'wave_fcst'].forEach(k=>delete snap[k]);
const GZ = zlib.gzipSync(Buffer.from(JSON.stringify(snap)));
const INDEX = JSON.stringify({maps: {
  '2026120705': {date: '2026-12-07', slot: '05:30', generated_at: '2026-12-07T05:50', file: '2026120705.json.gz'},
  '2026120711': {date: '2026-12-07', slot: '11:30', generated_at: '2026-12-07T11:31', file: '2026120711.json.gz'},
  '2026120605': {date: '2026-12-06', slot: '05:30', generated_at: '2026-12-06T05:31', file: '2026120605.json.gz'}}});

async function open(b, q){
  const pg = await b.newPage();
  const errs = [], aux = [];
  pg.on('pageerror', e=>errs.push(String(e).slice(0, 200)));
  await pg.setRequestInterception(true);
  pg.on('request', r=>{
    const u = r.url();
    if(/\/(radar|rain_hourly|etr2_now|typhoon_now|wind_hist|env_hist)\.json/.test(u)) aux.push(u.split('/').pop().split('?')[0]);
    if(u.includes('/archive/maps/index.json'))
      return r.respond({status: 200, contentType: 'application/json', body: INDEX});
    if(u.includes('/archive/maps/2026120705.json.gz'))
      return r.respond({status: 200, contentType: 'application/gzip', body: GZ});
    if(!u.startsWith('http://127.0.0.1')) return r.abort();
    r.continue();
  });
  await pg.goto('http://127.0.0.1:8899/_local.html' + q, {waitUntil: 'networkidle2', timeout: 120000});
  await new Promise(r=>setTimeout(r, 7000));
  return {pg, errs, aux};
}

(async()=>{
  const b = await puppeteer.launch({executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'], defaultViewport: {width: 1400, height: 880}});

  console.log('① 平常模式');
  let {pg, errs, aux} = await open(b, '');
  let R;
  R = await pg.evaluate((c, t)=>({
    dn: Date.name, rp: !!window._REPLAY, bar: !!document.getElementById('replay-bar'),
    row: document.getElementById('rp-row').style.display,
    dates: [...document.getElementById('rp-date').options].map(o=>o.value),
    slot: document.getElementById('rp-slot').value,
    slots: [...document.getElementById('rp-slot').options].map(o=>o.textContent),
    e0: (TOWNSHIPS.find(x=>x.county === c && x.township === t) || {}).etr2,
  }), live.townships[0].county, live.townships[0].township);
  ok(R.dn === 'Date' && !R.rp && !R.bar, '沒有 ?replay：Date 是原生的、沒有回看狀態與回看列');
  ok(aux.includes('radar.json') && aux.includes('rain_hourly.json'), '即時輔助檔照常載入');
  ok(R.row === 'flex' && R.dates.join() === '2026-12-07,2026-12-06', '回看選單由索引產生（新到舊）');
  ok(R.slot === '2026120705' && R.slots.join() === '05:30 版,11:30 版', '預設時次是 05:30');
  ok(R.e0 !== 123.4, '平常模式的值不是快照的');
  ok(!errs.length, '平常模式無頁面錯誤' + (errs.length ? '：' + errs.join(' | ') : ''));
  const href = await pg.evaluate(()=>_replayUrl());
  ok(/[?&]replay=202612070550$/.test(href || ''), `「在地圖上看」產生回看網址（${href}）`);
  await pg.close();

  console.log('② 回看 12/07 05:50');
  ({pg, errs, aux} = await open(b, '?replay=202612070550'));
  R = await pg.evaluate((c, t)=>({
    dn: Date.name, now: Date.now(), nowNew: new Date().getTime(),
    base: document.getElementById('base-tag').textContent,
    bar: (document.getElementById('replay-bar') || {}).textContent || '',
    e0: (TOWNSHIPS.find(x=>x.county === c && x.township === t) || {}).etr2,
    rh: Object.keys(window.RAIN_HOURLY || {}).length,
    vd: document.getElementById('vf-days').value, vt: document.getElementById('vf-date').value,
    rpd: document.getElementById('rp-date').value,
  }), live.townships[0].county, live.townships[0].township);
  const want = Date.UTC(2026, 11, 6, 21, 51);      // 12/07 05:51 臺灣時間
  ok(R.dn !== 'Date' && Math.abs(R.now - want) < 5 * 60e3 && Math.abs(R.nowNew - want) < 5 * 60e3,
     `整頁的「現在」＝快照時刻（Date.now 與 new Date 都是 12/07 05:5x）`);
  ok(/12\/7 05:50/.test(R.base), `標頭更新時間顯示快照時刻（${R.base}）`);
  ok(R.bar.includes('回看中') && R.bar.includes('回到即時'), '底部有回看列與回到即時連結');
  ok(R.e0 === 123.4, '地圖用的是快照裡的值');
  ok(!aux.length && R.rh === 0, `即時輔助檔一律不讀（實際請求：${aux.join(',') || '無'}）`);
  ok(R.vd === '1' && R.vt === '2026-12-07' && R.rpd === '2026-12-07', '校驗面板切到單日＝回看那天');
  ok(!errs.length, '回看無頁面錯誤' + (errs.length ? '：' + errs.join(' | ') : ''));
  await pg.close();

  console.log('③ 全日實測：選 12/06 → 用隔天（12/07）05:30 版、切到「昨天」');
  ({pg, errs, aux} = await open(b, ''));
  R = await pg.evaluate(()=>{
    const ds = document.getElementById('rp-date'); ds.value = '2026-12-06'; _fillReplaySlots();
    const opts = [...document.getElementById('rp-slot').options].map(o=>[o.value, o.textContent]);
    document.getElementById('rp-slot').value = '2026120705|past0';
    return {opts, url: _replayUrl()};
  });
  ok(R.opts.some(o=>o[0] === '2026120705|past0' && o[1].includes('全日實測')), '12/06 的時次選單有「全日實測」');
  ok(/replay=202612070550/.test(R.url) && /view=past0/.test(R.url), `網址帶 view=past0（${R.url}）`);
  await pg.close();
  ({pg, errs, aux} = await open(b, '?replay=202612070550&view=past0'));
  R = await pg.evaluate(()=>({win: winKey, bar: (document.getElementById('replay-bar') || {}).textContent || '',
    on: (document.getElementById('bpast0') || {}).className || '',
    vt: document.getElementById('vf-date').value, rpd: document.getElementById('rp-date').value,
    slot: document.getElementById('rp-slot').value}));
  ok(R.vt === '2026-12-06' && R.rpd === '2026-12-06' && R.slot === '2026120705|past0',
     `校驗面板與回看選單都停在 12/06 全日實測（${R.vt}／${R.rpd}／${R.slot}）`);
  ok(R.win === 'past0' && /on/.test(R.on), `載入後直接在「昨天」視窗（winKey=${R.win}）`);
  ok(R.bar.includes('12/6 全日實測'), '回看列標示「12/6 全日實測」');
  ok(!errs.length, '無頁面錯誤' + (errs.length ? '：' + errs.join(' | ') : ''));
  await pg.close();
  await b.close();
  console.log(fails.length ? `\n${fails.length} 項失敗` : '\n全部通過');
  process.exit(fails.length ? 1 : 0);
})();
