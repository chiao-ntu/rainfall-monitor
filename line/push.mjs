/* LINE 推播：把 push.js 排好的內容傳給核准名單。沒有名單或沒有權杖就不送，只印出內容
   用法：node line/push.mjs now|h48|mid|etr|all        （在專案資料夾執行）
   環境變數（只填在 GitHub secrets 或自己電腦的環境變數，不寫進任何檔案）：
     LINE_TOKEN  Messaging API 的 Channel access token
     PUSH_TO     核准名單，JSON：[{"id":"U…或 C…", "area":"宜蘭縣蘇澳鎮", "what":["now","h48","mid","etr"], "until":"2027-12-31"}]
   · area 空字串＝全臺；what 沒寫＝三段都收，不含 etr；until 過了就不送，到期要重新核准
   · etr：有效累積雨量升到農村水保署警戒值的 50、70、90% 時提醒一次，降下來不發；上次的狀態記在 archive/push_state.json（只有地點和級距）
   · 記錄只寫送了幾則、幾個對象，不寫代碼 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
const Push = createRequire(import.meta.url)('../push.js'), J = f=>{ try{ return JSON.parse(fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8')); }catch(e){ return null; } }, STATE = new URL('../archive/push_state.json', import.meta.url);
export const people = (s, now = Date.now())=>{ let A; try{ A = JSON.parse(s || '[]'); }catch(e){ throw new Error('PUSH_TO 不是正確的 JSON'); } return (Array.isArray(A) ? A : []).filter(p=>/^[UCR][0-9a-f]{32}$/.test(p.id || '') && (!p.until || Date.parse(p.until + 'T23:59:59+08:00') >= now)).map(p=>({id:p.id, area:p.area || '', what:p.what || ['now', 'h48', 'mid']})); };
export async function send(id, text, token, f = fetch){ const r = await f('https://api.line.me/v2/bot/message/push', {method:'POST', headers:{'content-type':'application/json', authorization:`Bearer ${token}`}, body:JSON.stringify({to:id, messages:[{type:'text', text:text.slice(0, 4900)}]})}); if(!r.ok) throw new Error(`LINE HTTP ${r.status}`); }
export async function run(kind, env, D, {f = fetch, state = {}, now = Date.now(), log = console.log} = {}){
  const P = people(env.PUSH_TO, now), K = kind === 'all' ? ['now', 'h48', 'mid'] : [kind], age = (now - Date.parse(String(D.at).replace(/(:\d\d)$/, '$1') + (/[Z+]/.test(String(D.at).slice(10)) ? '' : '+08:00'))) / 36e5; if(!(age < 3)) return log('資料超過 3 小時沒更新，不送'), {n:0, state};
  const T = new Map(), text = (a, k)=>{ const q = a + '|' + k; if(!T.has(q)){ if(k === 'etr') T.set(q, Push.etr(D, state, a).text); else{ const M = Push.build(D, a, now), s = M.S.find(s=>s.k === k); T.set(q, `${M.head}\n【${s.n}】${s.sub}\n${s.L.join('\n')}\n來源：${s.src}\n\n${M.note}`); } } return T.get(q); };
  let n = 0, bad = 0; if(!P.length || !env.LINE_TOKEN){ log('沒有核准名單或權杖，只列出內容：'); for(const k of K) log(text('', k) || '（沒有需要提醒的地方）'); } else for(const p of P) for(const k of K){ if(!p.what.includes(k)) continue; const t = text(p.area, k); if(!t) continue; try{ await send(p.id, t, env.LINE_TOKEN, f); n++; }catch(e){ bad++; log(e.message); } }
  log(`送出 ${n} 則，${bad} 則失敗，名單 ${P.length} 個`); return {n, bad, state:K.includes('etr') ? Push.etr(D, state).next : state};
}
if(process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())){
  const kind = process.argv[2] || 'all', d = J('data.json'); if(!d || !['now', 'h48', 'mid', 'etr', 'all'].includes(kind)){ console.log('用法：node line/push.mjs now|h48|mid|etr|all'); process.exit(1); }
  const fl = await fetch('https://raw.githubusercontent.com/chiao-ntu/rainfall-monitor/live/now/meta.json').then(r=>r.ok ? r.json() : null).then(m=>m && m.flood, ()=>null), r = await run(kind, process.env, Push.from(d, {rd:(J('formosa_now.json') || {}).road, fl}), {state:J('archive/push_state.json') || {}});
  if(kind === 'etr' && r.n) fs.writeFileSync(STATE, JSON.stringify(r.state));
}
