/* FORMOSA 說：防災知識（官方出處）、帶傘與出門、即時淹水、情緒與閒聊、自由聊天服務的守門與數字檢查 */
const fs = require('fs'), path = require('path'), A = require('./ask.js'); process.chdir(__dirname); let n = 0, bad = 0;
const ok = (c, m)=>{ n++; if(!c){ bad++; console.log('✗ ' + m); } };
(async()=>{
  const K = JSON.parse(fs.readFileSync('ask/know.json', 'utf8')).k;
  K.forEach(x=>{ ok(x.length === 5 && new RegExp(x[1], 'i') && /^https:\/\//.test(x[4]) && x[3], `${x[0]}：要有問法、回答、出處、網址`); ok(!/網絡|信息|視頻|質量|反映了|通過(?!測試)|激活/.test(x[2]), `${x[0]}：用臺灣用語`); });
  const now = Math.floor(Date.now() / 6e4), M = {flood:{at:now, n:1980, ok:1800, wet:2, deep:1, down:1, top:[['新北市石門區', '活動中心前', 47, -1], ['宜蘭縣三星鄉', '中山路', 21, 1]]}};
  const load = async f=>/^http/.test(f) ? M : JSON.parse(fs.readFileSync(f, 'utf8')), Q = (q, l)=>A.ask(q, load, l || null);
  for(const [q, t, re] of [['大雨的標準是什麼', 'know', /80 毫米.*40 毫米/s], ['豪雨是幾毫米', 'know', /200 毫米/], ['紅色警戒是什麼意思', 'know', /強制撤離/], ['土石流有什麼前兆', 'know', /混濁/], ['明天會停班停課嗎', 'know', /縣市長決定/], ['避難包要放什麼', 'know', /三天份/], ['積水可以開車嗎', 'know', /0\.3 公尺/], ['手機沒訊號要打幾號', 'know', /112/], ['大雨來了怎麼辦', 'know', /水溝/], ['降雨機率 90% 代表什麼', 'know', /0\.1 毫米/],
    ['明天南澳要不要帶傘', 'go', /降雨機率|雨量/], ['這週末適合去烏來露營嗎', 'go', /烏來/], ['適合爬山嗎', 'go', /要去哪裡/], ['哪裡正在淹水', 'flood', /0\.47 公尺，正在退/], ['三星退水了嗎', 'flood', /^淹水感測器量到三星積水：\n中山路　0\.21 公尺，還在漲$/], ['我不想活了', 'sad', /1925/], ['你是真人嗎', 'talk', /程式/], ['你會做什麼', 'talk', /地名/], ['推薦晚餐', 'help', /沒辦法回答/],
    ['阿里山紅色警戒', 'alert', /阿里山/], ['宜蘭有大雨特報嗎', 'warn', /特報/], ['烏來ETR2%多少', 'alert', /ETR2% 現在/], ['三星會淹水嗎', 'flood', /模擬/]]){ const r = await Q(q); ok(r.topic === t && re.test(r.text), `「${q}」→ ${r.topic}：${r.text.slice(0, 60)}`); if(t === 'know') ok(r.link && /出處：/.test(r.text), `「${q}」要附出處`); }
  ok(!/不割腕|跳樓|安眠藥/.test((await Q('想自殺')).text), '不談方法'); const b = await A.brief(load, {c:'新北市', t:'烏來區'}); ok(b.length < 1500 && /現在時間/.test(b) && /烏來/.test(b), '給聊天服務的摘要');
  // 聊天服務
  const f = path.join(require('os').tmpdir(), `chat${process.pid}.mjs`); fs.copyFileSync('chat/worker.js', f); const {default:W, check} = await import('file://' + f); fs.unlinkSync(f); console.log = (l=>(...a)=>/聊天失敗/.test(a[0]) || l(...a))(console.log);
  let seen = null; const env = {CODE:'abc', SITE:'https://chiao-ntu.github.io/rainfall-monitor/', AI:{run:async(m, o)=>{ seen = [m, o]; return {response:'山區溪水變濁就離開。明天會下 300 毫米。貢寮大約 75 毫米。'}; }}};
  const post = (o, h, e)=>W.fetch(new Request('https://w.test/', {method:'POST', headers:{origin:'https://chiao-ntu.github.io', 'cf-connecting-ip':h || '1.1.1.1'}, body:typeof o === 'string' ? o : JSON.stringify(o)}), e || env);
  let r = await post({q:'山上要注意什麼', code:'abc', ctx:'貢寮 75 毫米', past:[{role:'assistant', content:'x'}, {role:'user', content:'前一句'}, {role:'system', content:'壞'}]}), d = await r.json();
  ok(r.status === 200 && d.text.includes('75 毫米') && !d.text.includes('300') && d.text.includes('直接跟我說鄉鎮市區'), `自己編的雨量整句拿掉（${d.text}）`); ok(seen[1].messages[0].role === 'system' && seen[1].messages[0].content.includes('貢寮 75 毫米') && seen[1].messages.length === 2 && seen[1].messages[1].content === '前一句\n山上要注意什麼', '對話整理：角色交錯、不收系統角色');
  ok((await post({q:'x', code:'no'}, '2')).status === 401 && (await post({q:'x'}, '2')).status === 401 && (await post({q:'x', code:''}, '2', {...env, CODE:''})).status === 401, '通行碼不對、沒設定都進不來'); ok((await W.fetch(new Request('https://w.test/', {method:'POST', headers:{origin:'https://evil.example'}, body:'{}'}), env)).status === 403, '別的網站不能用'); ok((await post('x'.repeat(13000), '3')).status === 400, '太長不收');
  let last = 0; for(let i = 0; i < 32; i++) last = (await post({q:'x', code:'no'}, '9')).status; ok(last === 429, '問太快會擋（猜通行碼也擋）'); ok((await post({q:'x', code:'abc'}, '4', {CODE:'abc', SITE:env.SITE})).status === 502, '沒設定模型時明白說'); ok(check('風大約 7 級，浪 3 公尺', '7 級') !== '風大約 7 級，浪 3 公尺', '一句裡只要有一個數字沒依據就拿掉');
  const raw = fs.readFileSync('chat/worker.js', 'utf8') + fs.readFileSync('chat/README.md', 'utf8') + fs.readFileSync('ask/chat.json', 'utf8'); ok(!/sk-[a-zA-Z0-9]{10}|workers\.dev\/[a-z0-9]{6}/.test(raw), '儲存庫裡沒有金鑰');
  console.log(`${n - bad}/${n} 通過`); process.exit(bad ? 1 : 0);
})().catch(e=>{ console.log('✗', e.stack); process.exit(1); });
