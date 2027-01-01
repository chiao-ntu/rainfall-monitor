/* 資料來源：工具 → 資料來源。內容全部讀 sources.json，和 audit_sources.py 檢查的是同一份，不會一邊改了另一邊沒改。 */
(function(){
'use strict';
const COL = {gov:'#38d39f', wx:'#4cc3ff', via:'#ffd166', pub:'#c9a7ff', osm:'#ff9f6e', calc:'#9fb6cc'};
const CSS = `#src-win{position:fixed;inset:0;z-index:4300;display:none;align-items:center;justify-content:center;background:rgba(2,8,16,.62);backdrop-filter:blur(3px)}
#src-win.on{display:flex}#src-win .w{position:relative;width:min(1080px,94vw);max-height:88vh;display:flex;flex-direction:column;background:#07131f;border:1px solid #1f4058;border-radius:14px;color:#dbe8f4;box-shadow:0 18px 60px rgba(0,0,0,.6);font-size:13.5px;line-height:1.55}
#src-win h2{margin:0;padding:18px 22px 10px;font-size:19px}#src-win .x{position:absolute;right:14px;top:12px;width:34px;height:34px;border:0;border-radius:8px;background:none;color:#a9bfd2;font-size:21px;cursor:pointer}#src-win .x:hover{background:#123048}
#src-win .nt{margin:0;padding:0 22px 10px;color:#a9bfd2}#src-win .bar{display:flex;flex:none;height:10px;gap:2px;margin:0 22px;border-radius:5px;overflow:hidden}#src-win .bar i{display:block;min-width:4px}
#src-win .f{display:flex;flex-wrap:wrap;gap:6px 8px;padding:10px 22px 12px;border-bottom:1px solid #16324a}
#src-win .f button{display:flex;align-items:center;gap:7px;padding:5px 11px;border:1px solid #24465f;border-radius:16px;background:none;color:#cfe0ee;font:inherit;font-size:13px;cursor:pointer}#src-win .f button.on{background:#17415f;border-color:#4cc3ff}
#src-win .f i,#src-win td i{display:inline-block;width:9px;height:9px;border-radius:50%;flex:none}#src-win .f b{font-weight:600;color:#fff}
#src-win .lst{overflow:auto;padding:0 22px 20px}#src-win h3{margin:16px 0 4px;font-size:14px;color:#8fb4d0;font-weight:600}
#src-win table{width:100%;border-collapse:collapse;table-layout:fixed}#src-win td{padding:7px 10px 7px 0;border-top:1px solid #12293c;vertical-align:top}#src-win td:first-child{width:46%}#src-win td:last-child{width:112px;padding-right:0;color:#a9bfd2}
#src-win a{color:#e8f3fc;text-decoration:underline;text-decoration-color:#33607f;text-underline-offset:3px}#src-win a:hover{text-decoration-color:#4cc3ff}#src-win small{display:block;margin-left:16px;color:#93a9bc;font-size:12.5px}#src-win td i{margin-right:7px}
@media(max-width:640px){#src-win h2{padding:14px 16px 8px}#src-win .bar{margin:0 16px}#src-win .f,#src-win .lst{padding-left:16px;padding-right:16px}#src-win td:last-child{display:none}#src-win td:first-child{width:56%}}`;
const E = s=>String(s).replace(/[&<>"]/g, c=>({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
let el = null, D = null, pick = '';
function draw(){
  const K = Object.keys(D.kinds), n = k=>D.src.filter(s=>s.k === k).length, G = [...new Set(D.src.map(s=>s.g))];
  el.innerHTML = `<div class="w" role="dialog" aria-label="資料來源"><button class="x" aria-label="關閉">×</button><h2>資料來源</h2><p class="nt">以上言論僅提供學術討論之用，氣象預報應以中央氣象署為準；土石流與大規模崩塌警戒以農村發展及水土保持署發布為準。</p><div class="bar">${K.map(k=>`<i style="flex:${n(k)};background:${COL[k]}"></i>`).join('')}</div>
<div class="f">${K.map(k=>`<button data-k="${k}" class="${pick === k ? 'on' : ''}"><i style="background:${COL[k]}"></i>${E(D.kinds[k])}<b>${n(k)}</b></button>`).join('')}</div>
<div class="lst">${G.map(g=>{ const R = D.src.filter(s=>s.g === g && (!pick || s.k === pick)); return R.length ? `<h3>${E(g)}</h3><table>${R.map(s=>`<tr><td><i style="background:${COL[s.k]}"></i><a href="${E(s.url)}" target="_blank" rel="noopener">${E(s.n)}</a>${s.note ? `<small>${E(s.note)}</small>` : ''}</td><td>${E(s.org)}</td><td>${E(s.u)}</td></tr>`).join('')}</table>` : ''; }).join('')}</div></div>`;
  el.querySelector('.x').onclick = close;
  el.querySelectorAll('[data-k]').forEach(b=>b.onclick = ()=>{ pick = pick === b.dataset.k ? '' : b.dataset.k; draw(); });
}
function close(){ el.classList.remove('on'); }
async function open(){
  if(!el){
    document.head.appendChild(Object.assign(document.createElement('style'), {textContent:CSS}));
    el = document.body.appendChild(Object.assign(document.createElement('div'), {id:'src-win'}));
    el.addEventListener('mousedown', e=>{ if(e.target === el) close(); });
    document.addEventListener('keydown', e=>{ if(e.key === 'Escape') close(); });
  }
  if(!D){ const r = await fetch('sources.json'); if(!r.ok) throw new Error('sources.json ' + r.status); D = await r.json(); }
  pick = ''; draw(); el.classList.add('on');
}
window.Sources = {open, close};
})();
