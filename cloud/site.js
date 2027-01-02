/* ── 網站本體（要先登入才看得到）──
   登入由 Cloudflare Access 處理：沒有通過的請求在碰到這段程式之前就被擋下。這裡再檢查一次 ctx.access，沒有登入資訊就一律拒絕，
   所以就算忘了開 Access，也只會是「誰都進不來」，不會是「誰都看得到」。
   設定（Settings → Variables and Secrets／Bindings）：
     AI        Binding  Workers AI（聊天用；不設就只有資料問答）
     GH_TOKEN  Secret   選填。儲存庫改成私有之後才需要：只給這一個儲存庫、只有 Contents 讀取權限的權杖
     REPO      Text     選填。儲存庫名稱，預設 chiao-ntu/rainfall-monitor
     ANTHROPIC_API_KEY、MODEL  選填，同 chat/worker.js */
const TYPE = {html:'text/html; charset=utf-8', js:'text/javascript; charset=utf-8', css:'text/css; charset=utf-8', json:'application/json; charset=utf-8', geojson:'application/json; charset=utf-8', csv:'text/csv; charset=utf-8', png:'image/png', jpg:'image/jpeg', webp:'image/webp', svg:'image/svg+xml', ico:'image/x-icon', woff2:'font/woff2', gz:'application/gzip', bin:'application/octet-stream', pmtiles:'application/octet-stream', mp4:'video/mp4'};
const SAFE = {'x-content-type-options':'nosniff', 'x-frame-options':'SAMEORIGIN', 'referrer-policy':'same-origin', 'strict-transport-security':'max-age=31536000', 'permissions-policy':'camera=(), microphone=()', 'cross-origin-resource-policy':'same-origin', 'cross-origin-opener-policy':'same-origin-allow-popups', 'x-robots-tag':'noindex, nofollow, noarchive'};
//  同一個人十分鐘內讀太多檔，多半是有人在整批下載：先擋下來。一般操作（含 3D 轉來轉去）遠低於這個數
const MANY = 4000, reads = new Map();
function flood(id){ const n = Date.now(), a = reads.get(id); if(!a || n - a[0] > 6e5){ if(reads.size > 2000) reads.clear(); reads.set(id, [n, 1]); return false; } return ++a[1] > MANY; }
//  只給網頁用得到的檔案；程式碼、排程、測試、設定檔一律不提供
export function asset(path){
  let p; try{ p = decodeURIComponent(path).replace(/^\/+/, ''); }catch(e){ return null; } if(!p || p.endsWith('/')) p += 'index.html';
  if(/(^|\/)\.|\.\.|\\|[\x00-\x1f]/.test(p) || /^(line|chat|cloud|opendata\/raw)\//.test(p) || /(^|\/)(test_|audit_|probe_|.*backup)/.test(p) || /^archive\/(?!(brief|outlook)\.json$|verify\/|maps\/)/.test(p)) return null;      // 歷年觀測與預報存檔只給後端用
  const live = p.startsWith('live/'), x = (p.split('.').pop() || '').toLowerCase(); if(!TYPE[x]) return null;
  return {branch:live ? 'live' : 'main', p:live ? p.slice(5) : p, type:TYPE[x], ttl:live ? 30 : /^(bld|flood|villages|ar6|vendor|archive\/maps)\//.test(p) ? 86400 : 60};
}
export default {
  async fetch(req, env, ctx){
    const who = ctx && ctx.access; if(!who) return new Response('這個網站要先登入。如果你是管理者：請在這個 Worker 的 Access 分頁開啟保護，範圍選 All traffic。', {status:403, headers:{'content-type':'text/plain; charset=utf-8', ...SAFE}});
    const u = new URL(req.url);
    if(u.pathname === '/chat'){
      if(req.method !== 'POST' || (req.headers.get('origin') || u.origin) !== u.origin) return J({error:'只接受網站本身的提問'}, 403, SAFE);
      const id = await who.getIdentity().catch(()=>null); if(busy((id && id.email) || req.headers.get('cf-connecting-ip') || '')) return J({error:'問得有點快，休息一下再來。'}, 429, SAFE);
      const b = await body(req); if(!b) return J({error:'格式不對'}, 400, SAFE); const [r, s] = await talk(b, env); return J(r, s, SAFE);
    }
    if(req.method !== 'GET' && req.method !== 'HEAD') return new Response('', {status:405, headers:SAFE});
    if(u.pathname === '/ask/chat.json'){ const id = await who.getIdentity().catch(()=>null); return J({...(env.AI || env.ANTHROPIC_API_KEY ? {url:'chat', sso:1} : {url:''}), who:(id && id.email) || ''}, 200, SAFE); }      // 已經登入過，聊天不用再輸入通行碼；who 寫進下載的表格，流出去查得到來源
    const a = asset(u.pathname); if(!a) return new Response('找不到', {status:404, headers:{'content-type':'text/plain; charset=utf-8', ...SAFE}});
    const me = await who.getIdentity().catch(()=>null); if(flood((me && me.email) || req.headers.get('cf-connecting-ip') || '')) return new Response('讀取太頻繁，十分鐘後再試', {status:429, headers:{'content-type':'text/plain; charset=utf-8', 'retry-after':'600', ...SAFE}});
    const part = /^bytes=\d+-\d+$/.exec(req.headers.get('range') || '');      // 淹水圖、建物、路網是一個大檔分段讀：沒有把範圍轉過去的話，每一小塊都會下載整份
    const r = await fetch(`https://raw.githubusercontent.com/${env.REPO || 'chiao-ntu/rainfall-monitor'}/${a.branch}/${a.p.split('/').map(encodeURIComponent).join('/')}`, {headers:{...(env.GH_TOKEN ? {authorization:`Bearer ${env.GH_TOKEN}`} : {}), ...(part ? {range:part[0]} : {})}, cf:{cacheEverything:true, cacheTtlByStatus:{'200-299':a.ttl, '400-599':0}}});
    if(!r.ok) return new Response(r.status === 404 ? '找不到' : '資料來源暫時沒有回應', {status:r.status === 404 ? 404 : 502, headers:{'content-type':'text/plain; charset=utf-8', ...SAFE}});
    const cr = r.status === 206 && r.headers.get('content-range');
    return new Response(req.method === 'HEAD' ? null : r.body, {status:cr ? 206 : 200, headers:{...(cr ? {'content-range':cr} : {}), 'accept-ranges':'bytes', 'content-type':a.type, 'cache-control':`private, max-age=${Math.min(a.ttl, 3600)}`, ...SAFE}});
  }
};
