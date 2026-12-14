// 偽造資料偵測不可誤判真實模式（2026-12-14）
//   事故：東北季風小雨期間，真實模式「最大值都在 0.108×警戒值以下、與警戒值正相關」，
//   被當成 10/11 那種偽造資料；12/13–14 ECMWF、GFS、AIFS、GEM、CWA+ECMWF 全被踢掉，
//   FORMOSA 只剩 Météo-France 一個成員（北部比每個模式都低）。
//   守住：① 12/14 真實資料一個都不能判偽造  ② 10/11 真正的偽造資料照樣抓到 gem/icon/kma/cma
const fs=require('fs'), pup=require('puppeteer'), path=require('path');
const E=[process.env.PUPPETEER_EXECUTABLE_PATH,'/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find(p=>p&&fs.existsSync(p));
const L={args:['--no-sandbox','--disable-dev-shm-usage']}; if(E) L.executablePath=E;
const REAL=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures','real_monsoon_20261214.json'),'utf8'));
const FAKE=JSON.parse(fs.readFileSync(path.join(__dirname,'fixture_fabricated_20261011.json'),'utf8'));
const fails=[]; const ok=(c,m)=>{ console.log((c?'  OK  ':'  FAIL ')+m); if(!c) fails.push(m); };
(async()=>{
  const b=await pup.launch(L), pg=await b.newPage();
  await pg.setRequestInterception(true);
  pg.on('request',r=>{ if(!r.url().startsWith('http://127.0.0.1')) return r.abort(); r.continue(); });
  await pg.goto('http://127.0.0.1:8899/_local.html',{waitUntil:'networkidle2',timeout:180000});
  await new Promise(r=>setTimeout(r,3000));
  const r=await pg.evaluate((REAL,FAKE)=>({
    real:[...detectSynthetic(REAL.townships).blocked].sort(),
    fake:[...detectSynthetic(FAKE.townships).blocked].sort()}), REAL, FAKE);
  ok(r.real.length===0, `12/14 真實資料不判偽造（判出：${r.real.join('、')||'無'}）`);
  ok(['cma','gem','icon','kma'].every(k=>r.fake.includes(k)), `10/11 偽造資料照樣抓到（${r.fake.join('、')}）`);
  await b.close();
  console.log(fails.length?`\n${fails.length} 項失敗`:'\n全部通過'); process.exit(fails.length?1:0);
})();
