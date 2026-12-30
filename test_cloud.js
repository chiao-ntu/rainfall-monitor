// 雲端版（cloud/worker.js）：沒登入一律拒絕、程式碼不外流、權杖不外洩、聊天不用通行碼但限速；用假的 fetch 在 Node 直接跑
const fs = require('fs'), path = require('path'), os = require('os'); let ok = 0, n = 0; const chk = (t, a)=>{ n++; if(a) ok++; console.log(a ? '✔' : '✘', t); };
(async()=>{
  const src = fs.readFileSync(__dirname + '/cloud/worker.js', 'utf8'); chk('cloud/worker.js 與來源一致（改過請執行 node cloud/build.js）', src === require('./cloud/build.js'));
  const f = path.join(os.tmpdir(), `cloud${process.pid}.mjs`); fs.writeFileSync(f, src); const {default:W, asset} = await import('file://' + f); fs.unlinkSync(f);
  const seen = [], real = globalThis.fetch; globalThis.fetch = async (u, o)=>{ seen.push([String(u), o]); return /nofile/.test(u) ? new Response('404', {status:404}) : /down/.test(u) ? new Response('x', {status:500, headers:{'x-secret':'1'}}) : new Response('{"a":1}', {headers:{'x-github-request-id':'abc', 'set-cookie':'z=1'}}); };
  const A = {access:{aud:'x', getIdentity:async()=>({email:'a@b.c'})}}, go = (p, c = A, env = {}, o = {})=>W.fetch(new Request('https://formosa.example.workers.dev' + p, o), env, c);
  for(const p of ['/', '/data.json', '/chat', '/live/now/meta.json']) chk(`沒有登入：${p} 拒絕，而且沒有去讀資料`, (await go(p, {})).status === 403 && !seen.length);
  let r = await go('/'); chk('登入後看得到首頁', r.status === 200 && r.headers.get('content-type').startsWith('text/html') && seen.pop()[0].endsWith('/main/index.html'));
  chk('回應只帶自己的標頭，來源的標頭不外流', !r.headers.get('x-github-request-id') && !r.headers.get('set-cookie') && r.headers.get('cache-control').startsWith('private') && r.headers.get('x-frame-options') === 'SAMEORIGIN');
  r = await go('/live/now/flood.json?v=3'); chk('即時資料讀 live 分支', r.status === 200 && seen.pop()[0].endsWith('/live/now/flood.json'));
  for(const p of ['/fetch_rainfall.py', '/.github/workflows/update_rainfall.yml', '/line/worker.js', '/chat/worker.js', '/cloud/README.md', '/..%2f..%2fother/repo/main/a.json', '/test_ask.js', '/opendata/raw/manifest.json', '/index-backup.html', '/a%00.json']) { const c = seen.length; r = await go(p); chk(`不提供 ${p}`, r.status === 404 && seen.length === c); }
  await go('/%2e%2e/%2e%2e/other/x.json'); chk('往上層跳也離不開這個儲存庫', seen.pop()[0].endsWith('/chiao-ntu/rainfall-monitor/main/other/x.json'));
  await go('/data.json', A, {GH_TOKEN:'t0ken'}); let s = seen.pop(); chk('私有儲存庫的權杖只送給 GitHub', new URL(s[0]).host === 'raw.githubusercontent.com' && s[1].headers.authorization === 'Bearer t0ken');
  r = await go('/down.json', A, {GH_TOKEN:'t0ken'}); chk('來源出錯時不透露細節', r.status === 502 && !/t0ken|github/i.test(await r.text() + JSON.stringify([...r.headers])));
  chk('沒有的檔案回 404', (await go('/nofile.json')).status === 404); chk('不能寫入', (await go('/data.json', A, {}, {method:'PUT', body:'x'})).status === 405);
  chk('建物等大檔快取一天、即時資料 30 秒', asset('/bld/a.bin').ttl === 86400 && asset('/live/now/meta.json').ttl === 30 && asset('/data.json').ttl === 60);
  chk('沒有設定模型：聊天不啟用', (await (await go('/ask/chat.json')).json()).url === ''); chk('設定了模型：登入過就不用通行碼', (await (await go('/ask/chat.json', A, {AI:{}})).json()).sso === 1);
  let sys = ''; const env = {AI:{run:async (m, o)=>{ sys = o.messages[0].content; return {response:'其實還好，明天雨會到 999 毫米。早一點出發比較安心。'}; }}}, post = (b, h = {})=>go('/chat', A, env, {method:'POST', body:JSON.stringify(b), headers:{origin:'https://formosa.example.workers.dev', ...h}});
  r = await post({q:'明天去爬山好嗎', ctx:'烏來 20 毫米'}); const j = await r.json(); chk('聊天有回答，沒有依據的數字拿掉', r.status === 200 && !/999/.test(j.text) && /早一點出發/.test(j.text));
  chk('語氣設定與安全規則都有送出', /怪怪的/.test(sys) && /不要假裝自己是那位主人本人/.test(sys) && /1925/.test(sys) && /119/.test(sys)); chk('別的網站不能借用聊天', (await post({q:'x'}, {origin:'https://evil.example'})).status === 403);
  let last; for(let i = 0; i < 32; i++) last = await post({q:'嗨'}); chk('同一個人十分鐘最多 30 句', last.status === 429);
  const all = src + fs.readFileSync(__dirname + '/cloud/README.md', 'utf8'); chk('檔案裡沒有金鑰、姓名與信箱', !/sk-ant-|ghp_|github_pat_[A-Za-z0-9]{5}|許博超|Lucien|@gmail/.test(all));
  globalThis.fetch = real; console.log(`${ok}/${n} 通過`); process.exit(ok === n ? 0 : 1);
})().catch(e=>{ console.log('✘', e.stack); process.exit(1); });
