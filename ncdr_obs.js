// 國家災害防救科技中心「客製化雨量圖」公開查詢頁 → 逐日測站雨量（2026-12-25）
//
// 做的事和人工操作完全相同：填起訖時間 → 按「繪圖」→ 按「雨量站資料」→ 存下那一天的測站雨量。
// 只是改成夜間、一天一天慢慢做，存成每日一檔（寫入後不再改動，不會讓儲存庫的版本歷史膨脹）。
//
// ★ 原則：不造成對方負擔、對方不同意就停
//   ・一次只有一個查詢，兩次之間停 25 秒；每輪最多 6 天，只在 22 時至隔日 5 時執行
//   ・氣象署發布警報、特報期間不執行（那是對方最忙的時候）
//   ・頁面回 401、403、429 → 立刻停止，並寫入 blocked，之後不再自動執行，由人決定
//   ・一輪內連續 2 次失敗就結束；連續 3 輪都失敗，停 7 天再試
//   ・停用：在儲存庫放一個檔名為 ncdr_stop 的檔案（內容不拘），或刪除本檔
//
// 產出：archive/ncdr/YYYY/YYYYMMDD.csv.gz（站號,雨量mm,有效時數）、archive/ncdr/stations.json（站號→經緯度、站名、縣市、鄉鎮）、archive/ncdr/state.json
// 匯入：ncdr_obs.py（鄉鎮日最大值，與 FORMOSA 現有實測的定義相同）
// 執行：node ncdr_obs.js            （由 probe_api_latency.py 呼叫）
//       node ncdr_obs.js --days 2 --now   （手動試跑兩天，不看時段）
const fs = require('fs'), path = require('path'), zlib = require('zlib');

const URL0 = process.env.NCDR_URL || 'https://watch.ncdr.nat.gov.tw/plotrainonline';
const DIR = process.env.NCDR_DIR || path.join(__dirname, 'archive', 'ncdr');
const GAP = +(process.env.NCDR_GAP_MS || 25000), WAIT = +(process.env.NCDR_WAIT_MS || 120000);
const FIRST = '2024-01-01';                      // 歷次預報公開資料自 2024 年 1 月起，再早無法配對
const LAG = 3;                                   // 三天前以前的才抓：等對方補齊資料
const MIN_STN = 600;                             // 正常約 1,300 站；過少視為資料不完整，不存
const arg = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };

const sleep = ms => new Promise(r=>setTimeout(r, ms));
const ymd = t => new Date(t).toISOString().slice(0, 10);
const add = (d, n) => ymd(Date.parse(d + 'T00:00:00Z') + n * 864e5);
const tpe = () => new Date(Date.now() + 8 * 36e5);
const fileOf = d => path.join(DIR, d.slice(0, 4), d.replace(/-/g, '') + '.csv.gz');
const read = (p, v) => { try{ return JSON.parse(fs.readFileSync(p, 'utf8')); }catch(e){ return v; } };

//  文字檔 → {rows, stn}；期間不符、站數過少、數值不合理就丟出錯誤，不存
function parse(txt, day){
  const L = txt.replace(/^\ufeff/, '').split(/\r?\n/), dt = [...L[0].matchAll(/(\d{4})[-\/](\d{2})[-\/](\d{2})[ T](\d{2})/g)].map(m=>`${m[1]}-${m[2]}-${m[3]} ${m[4]}`);
  if(dt[0] !== day + ' 00' || dt[1] !== add(day, 1) + ' 00') throw new Error(`期間不符：要 ${day}，得到 ${L[0].slice(0, 80)}`);
  const rows = [], stn = {};
  for(const l of L.slice(1)){
    const c = l.split(',').map(s=>s.trim()); if(c.length < 8) continue;
    const [id, lon, lat, mm, h, name, county, town] = c, v = +mm, hr = +h;
    if(!id || !(+lon > 110 && +lon < 125) || !(+lat > 9 && +lat < 28) || mm === '' || !Number.isFinite(v) || v < 0 || v > 2000) continue;
    rows.push([id, Math.round(v * 10) / 10, Number.isFinite(hr) ? hr : '']);
    stn[id] = [Math.round(lon * 1e4) / 1e4, Math.round(lat * 1e4) / 1e4, name, county, town];
  }
  if(rows.length < MIN_STN) throw new Error(`只有 ${rows.length} 站，資料不完整`);
  return {rows, stn};
}

function save(day, {rows, stn}){
  const f = fileOf(day); fs.mkdirSync(path.dirname(f), {recursive: true});
  fs.writeFileSync(f, zlib.gzipSync(rows.sort((a, b)=>a[0] < b[0] ? -1 : 1).map(r=>r.join(',')).join('\n') + '\n', {level: 9}));
  const p = path.join(DIR, 'stations.json'), S = read(p, {}), n0 = Object.keys(S).length;
  for(const k in stn) if(!S[k]) S[k] = stn[k];             // 以最新的座標為準：由新到舊抓，先到的不覆蓋
  if(Object.keys(S).length !== n0) fs.writeFileSync(p, '{\n' + Object.keys(S).sort().map(k=>JSON.stringify(k) + ':' + JSON.stringify(S[k])).join(',\n') + '\n}\n');
}

//  還沒抓的日子：由近到遠，任何時候停下來都是一段連續的紀錄
function todo(n){
  const out = []; let d = add(ymd(tpe()), -LAG);
  for(; d >= FIRST && out.length < n; d = add(d, -1)) if(!fs.existsSync(fileOf(d))) out.push(d);
  return out;
}

//  現在能不能執行；可以就回空字串
function why(state, now = tpe(), here = __dirname){
  if(fs.existsSync(path.join(here, 'ncdr_stop'))) return '已停用（ncdr_stop）';
  if(state.blocked) return `對方拒絕存取（${state.blocked}），不再自動執行`;
  if(state.until && ymd(now) < state.until) return `連續失敗，${state.until} 再試`;
  if(process.argv.includes('--now')) return '';
  const h = now.getUTCHours(); if(h > 5 && h < 22) return '只在 22 時至隔日 5 時執行';
  //  typhoon_warn 會留著已解除、已過期的警報，要看有效時間
  const w = read(path.join(here, 'data.json'), {}), T = now.getTime() - 288e5;
  if((w.typhoon_warn || []).some(x=>Date.parse(x.expires) > T && !/解除/.test(x.headline || '')) || Object.keys(w.heavy_rain_counties || {}).length) return '氣象署警報、特報期間不執行';
  return '';
}

async function one(b, page, day){
  await page.bringToFront();
  const key = [day, '00:00', add(day, 1), '00:00'];
  //  四個文字框依序為起日、起時、迄日、迄時
  const got = await page.evaluate(k=>{
    const box = [...document.querySelectorAll('input')].filter(e=>/^(text|date|time|)$/.test(e.getAttribute('type') || '') && e.offsetParent && !e.disabled).slice(0, 4);
    if(box.length < 4) return null;
    box.forEach((e, i)=>{ Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, k[i]); e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); e.blur(); });
    return box.map(e=>e.value);
  }, key);
  if(!got) throw new Error('找不到起訖時間的欄位，頁面可能改版');
  if(got.some((v, i)=>v.replace(/\//g, '-').slice(0, key[i].length) !== key[i])) throw new Error('起訖時間填不進去：' + got.join(' '));
  const press = t => page.evaluate(t=>{
    const c = [...document.querySelectorAll('button,a,input[type=button],input[type=submit],[onclick]')].filter(e=>e.offsetParent && ((e.innerText || e.value || '').replace(/\s/g, '') === t));
    if(!c.length) return false; c[c.length - 1].click(); return true;
  }, t);
  if(!await press('繪圖')) throw new Error('找不到「繪圖」按鈕');
  await page.waitForFunction((a, z)=>{ const s = document.body.innerText; return new RegExp(a + ' 00:00\\s*-\\s*' + z + ' 00:00').test(s); }, {timeout: WAIT, polling: 1000}, key[0], key[2]);
  await sleep(1500);
  const open = new Promise((ok, no)=>{ const t = setTimeout(()=>{ b.off('targetcreated', f); no(new Error('「雨量站資料」沒有開啟')); }, 30000); const f = g=>{ if(g.type() === 'page'){ clearTimeout(t); b.off('targetcreated', f); ok(g); } }; b.on('targetcreated', f); });
  open.catch(()=>{});
  if(!await press('雨量站資料')) throw new Error('找不到「雨量站資料」');
  const tab = await (await open).page();
  try{
    let txt = '';
    for(let i = 0; i < 30 && !/\n.*\n/.test(txt); i++){ await sleep(500); txt = await tab.evaluate(()=>document.body ? document.body.innerText : '').catch(()=>''); }
    const R = parse(txt, day); save(day, R); return R.rows.length;
  }finally{ await tab.close().catch(()=>{}); }
}

async function main(){
  const sp = path.join(DIR, 'state.json'), S = read(sp, {fail: 0}), stop = why(S);
  if(stop){ console.log('NCDR 測站日雨量：' + stop); return 0; }
  const days = todo(+(arg('--days') || 6));
  if(!days.length){ console.log('NCDR 測站日雨量：已全部取得'); return 0; }
  let pp; for(const m of ['puppeteer-core', 'puppeteer']) try{ pp = require(m); break; }catch(e){}
  if(!pp){ console.log('NCDR 測站日雨量：沒有 puppeteer-core，略過'); return 0; }
  const exe = [process.env.PUPPETEER_EXECUTABLE_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p=>p && fs.existsSync(p));
  //  先用瀏覽器的隔離保護開啟；環境不支援時才退回不隔離
  const args = ['--disable-dev-shm-usage', '--disable-popup-blocking'];
  const b = await pp.launch({executablePath: exe, args}).catch(()=>pp.launch({executablePath: exe, args: ['--no-sandbox', ...args]}));
  let n = 0, bad = 0;
  try{
    const page = await b.newPage(); await page.setViewport({width: 1400, height: 1000});
    page.on('dialog', d=>d.dismiss().catch(()=>{}));
    let deny = 0; page.on('response', r=>{ if([401, 403, 429].includes(r.status()) && new URL(r.url()).host === new URL(URL0).host) deny = r.status(); });
    const load = async ()=>{ await page.goto(URL0, {waitUntil: 'domcontentloaded', timeout: 60000}); await page.waitForFunction(()=>/\d{4}-\d{2}-\d{2} \d{2}:\d{2}\s*-/.test(document.body.innerText), {timeout: 45000}).catch(()=>{}); };
    await load();
    for(const d of days){
      if(deny) break;
      try{ const k = await one(b, page, d); n++; bad = 0; console.log(`  ${d}：${k} 站`); }
      catch(e){ bad++; console.log(`  ${d}：未取得（${e.message}）`); if(bad >= 2 || deny) break; await sleep(GAP); await load(); }
      if(d !== days[days.length - 1]) await sleep(GAP);
    }
    if(deny){ S.blocked = `HTTP ${deny}，${ymd(tpe())}`; console.log('  對方拒絕存取，停止並不再自動執行'); }
  }catch(e){ console.log('  頁面開啟失敗：' + e.message); }
  finally{ await b.close().catch(()=>{}); }
  S.fail = n ? 0 : (S.fail || 0) + 1; delete S.until; if(S.fail >= 3){ S.until = add(ymd(tpe()), 7); S.fail = 0; }
  const left = todo(1e5); S.oldest = left.length ? add(left[0], 1) : FIRST; S.left = left.length; S.updated = tpe().toISOString().slice(0, 16);
  fs.mkdirSync(DIR, {recursive: true}); fs.writeFileSync(sp, JSON.stringify(S) + '\n');
  console.log(`NCDR 測站日雨量：本輪 ${n} 天，連續紀錄起自 ${S.oldest}，尚餘 ${S.left} 天`);
  return 0;
}

module.exports = {parse, todo, why, add, fileOf};
if(require.main === module) main().then(c=>process.exit(c), e=>{ console.log('NCDR 測站日雨量：' + e.message); process.exit(0); });
