// 國家災害防救科技中心「警戒值查詢」公開頁 → 各鄉鎮市區淹水警戒雨量（flood/warn.json，2027-01-01）
//
// 做的事和人工操作相同：選縣市 → 按「查詢」→ 抄下表格。一輪最多 5 個縣市、每次間隔 10 秒，全部縣市有資料後每 180 天才重查一次。
// 只在 22 時至隔日 5 時、氣象署沒有發布警報特報時執行；對方回 401、403、429 就停止。停用：在儲存庫放一個檔名為 warn_stop 的檔案
// 水利署自 2024 年起只訂 1、3、6 小時的警戒值。引用時註明：國家災害防救科技中心
// 執行：node warn_obs.js （由 probe_api_latency.py 呼叫）；node warn_obs.js --now 不看時段
const fs = require('fs'), path = require('path');
const N = require('./ncdr_obs.js'), URL0 = process.env.WARN_URL || 'https://dmap.ncdr.nat.gov.tw/1109/analysis-and-download/%E8%AD%A6%E6%88%92%E5%80%BC%E6%9F%A5%E8%A9%A2/';
const DIR = process.env.WARN_DIR || __dirname, F = path.join(DIR, 'flood', 'warn.json'), ST = path.join(DIR, 'archive', 'base', 'warn.json'), GAP = +(process.env.WARN_GAP_MS || 10000), EACH = 5, AGE = 180;
const CTY = ['基隆市', '臺北市', '新北市', '桃園市', '新竹市', '新竹縣', '苗栗縣', '臺中市', '彰化縣', '南投縣', '雲林縣', '嘉義市', '嘉義縣', '臺南市', '高雄市', '屏東縣', '臺東縣', '花蓮縣', '宜蘭縣'];
const read = (p, v)=>{ try{ return JSON.parse(fs.readFileSync(p, 'utf8')); }catch(e){ return v; } }, sleep = ms=>new Promise(r=>setTimeout(r, ms)), today = ()=>new Date(Date.now() + 288e5).toISOString().slice(0, 10);

//  一列文字 [地名, 坡地, 土石流, 1h 一級, 1h 二級, 3h…, 6h…, …] → [名稱, 八個數字]；不合理就回 null
function row(c, cty, names){
  const num = s=>/^\d+(\.\d+)?$/.test(s) ? +s : null, t = cty + c[0].trim().replace('台', '臺'), v = c.slice(1, 9).map(s=>num(s.trim())), ok = (a, b, lo, hi)=>a != null && b != null && a >= b && b >= lo && a <= hi;
  return names.has(t) && ok(v[2], v[3], 15, 150) && ok(v[4], v[5], 40, 350) && ok(v[6], v[7], 60, 500) && v[2] < v[4] && v[4] < v[6] ? [t, v] : null;
}
//  這一輪要查哪些縣市：沒有資料的先，再來是最久沒更新的
function todo(W, S, now = today()){ const has = new Set(Object.keys(W.t || {}).map(k=>k.slice(0, 3))), old = c=>!S[c] || (Date.parse(now) - Date.parse(S[c])) / 864e5 > AGE; return [...CTY.filter(c=>!has.has(c)), ...CTY.filter(c=>has.has(c) && old(c)).sort((a, b)=>(S[a] || '') < (S[b] || '') ? -1 : 1)].slice(0, EACH); }

async function main(){
  const S = read(ST, {}), stop = fs.existsSync(path.join(__dirname, 'warn_stop')) ? '已停用（warn_stop）' : N.why(S), W = read(F, {t:{}}), L = todo(W, S), names = new Set(Object.keys(read(path.join(__dirname, 'town_polys.json'), {})));
  if(!L.length) return 0; if(stop){ console.log('淹水警戒值：' + stop); return 0; }
  let pp; for(const m of ['puppeteer-core', 'puppeteer']) try{ pp = require(m); break; }catch(e){} if(!pp){ console.log('淹水警戒值：沒有 puppeteer-core，略過'); return 0; }
  const exe = [process.env.PUPPETEER_EXECUTABLE_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p=>p && fs.existsSync(p)), b = await pp.launch({executablePath:exe, args:['--disable-dev-shm-usage']}).catch(()=>pp.launch({executablePath:exe, args:['--no-sandbox', '--disable-dev-shm-usage']})); let n = 0, deny = 0;
  try{
    const page = await b.newPage(); await page.setViewport({width:1400, height:1000}); page.on('response', r=>{ if([401, 403, 429].includes(r.status()) && new URL(r.url()).host === new URL(URL0).host) deny = r.status(); });
    await page.goto(URL0, {waitUntil:'domcontentloaded', timeout:60000}); await page.waitForFunction(()=>[...document.querySelectorAll('select option')].some(o=>/基隆市/.test(o.textContent)), {timeout:45000});
    for(const c of L){
      if(deny) break; const old = c.replace('臺', '台');
      const ok = await page.evaluate((a, z)=>{ const s = [...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>/基隆市/.test(o.textContent))), o = s && [...s.options].find(o=>[a, z].includes(o.textContent.trim())); if(!o) return false; s.value = o.value; s.dispatchEvent(new Event('change', {bubbles:true})); return true; }, c, old); if(!ok){ console.log(`  ${c}：選單裡沒有`); continue; }
      await sleep(1500); await page.evaluate(()=>{ const b = [...document.querySelectorAll('button,a,input[type=button]')].filter(e=>e.offsetParent && (e.innerText || e.value || '').replace(/\s/g, '') === '查詢'); if(b.length) b[0].click(); }); await sleep(4000);
      const R = await page.evaluate(()=>[...document.querySelectorAll('tr')].map(r=>[...r.children].map(d=>d.innerText)).filter(c=>c.length >= 11 && /^[\u4e00-\u9fff]{2,4}$/.test(c[0].trim()))), got = R.map(r=>row(r, c, names)).filter(Boolean), all = [...names].filter(k=>k.startsWith(c)).length;
      if(got.length < all * .8){ console.log(`  ${c}：只讀到 ${got.length}／${all} 區，不採用`); continue; } for(const [k, v] of got) W.t[k] = v; S[c] = today(); n++; console.log(`  ${c}：${got.length} 區`); await sleep(GAP);
    }
  }catch(e){ console.log('  頁面開啟失敗：' + e.message); }finally{ await b.close().catch(()=>{}); }
  if(deny) S.blocked = `HTTP ${deny}，${today()}`; S.fail = n ? 0 : (S.fail || 0) + 1; delete S.until; if(S.fail >= 3){ S.until = N.add(today(), 7); S.fail = 0; }
  if(n){ W.asof = today(); W.t = Object.fromEntries(Object.entries(W.t).sort((a, b)=>a[0] < b[0] ? -1 : 1)); fs.writeFileSync(F, JSON.stringify(W)); } fs.mkdirSync(path.dirname(ST), {recursive:true}); fs.writeFileSync(ST, JSON.stringify(S) + '\n');
  console.log(`淹水警戒值：本輪 ${n} 個縣市，共 ${Object.keys(W.t).length} 區`); return 0;
}
module.exports = {row, todo, CTY};
if(require.main === module) main().then(c=>process.exit(c), e=>{ console.log('淹水警戒值：' + e.message); process.exit(0); });
