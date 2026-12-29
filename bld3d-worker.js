/* 影響建物（impact.js、view3d.js）的背景工作：解開一塊建物（格式見 bld_pack.py），做成可以直接畫的頂點。
   每個頂點 16 位元組：x、y（圖磚內座標，int16）、z、這棟的高度（公寸，uint16）、
   四種雨量的淹水深度×50（uint8×4）、法線 x、y（int8×2）、是不是屋頂、旗標（1 沒有高度、2 在影響範圍內） */
importScripts('vendor/earcut.min.js');
const REP = [0, 20, 37, 75, 125, 175];              // 各級別的代表深度 0.4、0.75、1.5、2.5、3.5 公尺 ×50（與 bld_pack.py 的 REP 相同）
async function gunzip(b){
  return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
function decode(b, n){
  let p = 0;
  const u = ()=>{ let v = 0, k = 1, c; do{ c = b[p++]; v += (c & 127) * k; k *= 128; }while(c & 128); return v; }, z = ()=>{ const v = u(); return v & 1 ? -(v + 1) / 2 : v / 2; };
  const at = new Uint32Array(n + 1), xy = [], h = new Uint16Array(n), base = new Uint16Array(n), lv = new Uint16Array(n), zone = new Int32Array(n).fill(-1), fl = new Uint8Array(n);
  let x0 = 0, y0 = 0;
  for(let i = 0; i < n; i++){
    const f = u(); fl[i] = f & 3; h[i] = u();
    if(f & 4) base[i] = u();
    if(f & 8) lv[i] = u();
    if(f & 2) zone[i] = u();
    const m = u();
    let x = x0 += z(), y = y0 += z();
    xy.push(x, y);
    for(let k = 1; k < m; k++) xy.push(x += z(), y += z());
    at[i + 1] = at[i] + m;
  }
  if(p !== b.length) throw new Error('建物資料長度不符');
  return {n, at, xy:Int16Array.from(xy), h, base, lv, zone, fl};
}
function mesh(D){
  const V = D.at[D.n], nv = V * 5, buf = new ArrayBuffer(nv * 16), I16 = new Int16Array(buf), U16 = new Uint16Array(buf), U8 = new Uint8Array(buf), I8 = new Int8Array(buf), idx = [];
  let o = 0;
  const put = (x, y, z, top, d, nx, ny, up, f)=>{
    const a = o * 8, c = o * 16;
    I16[a] = x; I16[a + 1] = y; U16[a + 2] = z; U16[a + 3] = top;
    U8[c + 8] = d[0]; U8[c + 9] = d[1]; U8[c + 10] = d[2]; U8[c + 11] = d[3];
    I8[c + 12] = nx; I8[c + 13] = ny; U8[c + 14] = up; U8[c + 15] = f;
    return o++;
  };
  //  牆依建物高度由矮到高排在前面、屋頂排在後面：遠處的矮牆不到一個像素，畫的時候可以整段跳過
  const roof = [], cut = [], H = [0, 3, 5, 8, 12, 18, 30, 60], seq = Array.from({length:D.n}, (_, i)=>i).sort((a, b)=>D.h[a] - D.h[b]); let hi = 0;
  for(const i of seq){
    while(hi < H.length && D.h[i] / 2 > H[hi]) cut.push([H[hi++], idx.length]);
    const s = D.at[i], e = D.at[i + 1], m = e - s, top = D.h[i] * 5, bot = D.base[i] * 5, f = D.fl[i], q = D.lv[i];
    const d = [REP[q % 6], REP[(q / 6 | 0) % 6], REP[(q / 36 | 0) % 6], REP[(q / 216 | 0) % 6]], ring = [];
    const r0 = o;
    for(let k = s; k < e; k++){ const x = D.xy[2 * k], y = D.xy[2 * k + 1]; ring.push(x, y); put(x, y, top, top, d, 0, 0, 127, f); }
    if(m === 3) roof.push(r0, r0 + 1, r0 + 2);
    else for(const t of earcut(ring)) roof.push(r0 + t);
    for(let k = 0; k < m; k++){
      const x = ring[2 * k], y = ring[2 * k + 1], j = (k + 1) % m, X = ring[2 * j], Y = ring[2 * j + 1], L = Math.hypot(X - x, Y - y) || 1, nx = Math.round((Y - y) / L * 127), ny = Math.round((x - X) / L * 127);
      const a = put(x, y, bot, top, d, nx, ny, 0, f); put(X, Y, bot, top, d, nx, ny, 0, f); put(X, Y, top, top, d, nx, ny, 0, f); put(x, y, top, top, d, nx, ny, 0, f);
      idx.push(a, a + 1, a + 2, a, a + 2, a + 3);
    }
  }
  while(hi < H.length) cut.push([H[hi++], idx.length]);
  const all = new Uint32Array(idx.length + roof.length); all.set(idx); all.set(roof, idx.length);
  return {vtx:buf, idx:all, cut};      // cut：高度不到 H 公尺的牆到第幾個索引為止
}
if(typeof self !== 'undefined') self.onmessage = async e=>{
  const {id, buf, n, mesh:want} = e.data;
  try{
    const D = decode(await gunzip(buf), n), M = want === false ? null : mesh(D);      // 平面圖只要輪廓，不做立體
    self.postMessage({id, D, M}, M ? [M.vtx, M.idx.buffer, D.xy.buffer] : [D.xy.buffer]);
  }catch(err){ self.postMessage({id, err:String(err && err.message || err)}); }
};
