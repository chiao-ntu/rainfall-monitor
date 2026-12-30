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
  return f=>/^ask\/(places|spots)\.json$/.test(f) ? Promise.reject(new Error('LINE 版不用地標'))      // 1.4 MB，超過免費 Worker 一次能用的運算時間
    : m[f] || (m[f] = fetch(new URL(f, site), {cf:{cacheTtl:/brief|now/.test(f) ? 120 : 3600, cacheEverything:true}}).then(r=>{ if(!r.ok) throw new Error(`${f} HTTP ${r.status}`); return r.json(); }));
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
