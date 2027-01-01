/* 影響建物（impact.js、view3d.js）的背景工作：解開一塊建物（格式見 bld_pack.py），做成可以直接畫的頂點。
   每個頂點 20 位元組：x、y（圖磚內座標，int16）、z、這棟的高度（公寸，uint16）、
   八種雨量的淹水深度×50（uint8×8，雨量見 rain-core.js 的 NODE）、法線 x、y（int8×2）、是不是屋頂、旗標（1 沒有高度、2 在影響範圍內）
   每一棟周圍「下到第幾級雨量會淹到各深度」由淹水圖磚取樣（沿外牆往外 5 公尺與中心，取最早淹到的，做法同 bld_pack.py），所以任何雨量都能算 */
importScripts('vendor/earcut.min.js', 'rain-core.js?v=20270101b');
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
//  每一棟的門檻：th[i*5+k]＝第 i 棟周圍水深到第 k 級的雨量代碼。第 13 層淹水圖磚是建物圖磚（第 14 層）的兩倍大
const OUT5 = 5 / (40075016.7 * Math.cos(23.7 * Math.PI / 180) / (8192 * 16384));
function thresholds(D, A, qx, qy){
  const T = new Uint8Array(D.n * 5).fill(255); if(!A) return T; const N = 65536, at = (x, y, o)=>{ const X = Math.max(0, Math.min(255, (qx * 8192 + x) >> 6)), Y = Math.max(0, Math.min(255, (qy * 8192 + y) >> 6)), p = Y * 256 + X; for(let k = 0; k < 5; k++){ const v = A[p + k * N]; if(v < T[o + k]) T[o + k] = v; } };
  for(let i = 0; i < D.n; i++){ const s = D.at[i], e = D.at[i + 1], m = e - s, o = i * 5; let cx = 0, cy = 0; for(let j = s; j < e; j++){ cx += D.xy[2 * j]; cy += D.xy[2 * j + 1]; } cx /= m; cy /= m; at(cx, cy, o);
    for(let j = s; j < e; j++){ const x = D.xy[2 * j], y = D.xy[2 * j + 1], h = j + 1 < e ? j + 1 : s, X = D.xy[2 * h], Y = D.xy[2 * h + 1], L = Math.hypot(X - x, Y - y) || 1, vx = x - cx, vy = y - cy, v = Math.hypot(vx, vy) || 1; at((x + X) / 2 + (Y - y) / L * OUT5, (y + Y) / 2 - (X - x) / L * OUT5, o); at(x + vx / v * OUT5, y + vy / v * OUT5, o); } } return T;
}
//  有專屬造型的地標（models.js）：原本素色的那幾棟不畫。skip＝[[圖磚內 x, y, 半徑]…]
function hide(D, skip){ D.hide = new Uint8Array(D.n); for(let i = 0; i < D.n; i++){ const s = D.at[i], m = D.at[i + 1] - s; let cx = 0, cy = 0; for(let j = s; j < s + m; j++){ cx += D.xy[2 * j] / m; cy += D.xy[2 * j + 1] / m; } if(skip.some(q=>Math.hypot(cx - q[0], cy - q[1]) < q[2])) D.hide[i] = 1; } }
function mesh(D, h){
  const V = D.at[D.n], nv = V * 5, buf = new ArrayBuffer(nv * 20), I16 = new Int16Array(buf), U16 = new Uint16Array(buf), U8 = new Uint8Array(buf), I8 = new Int8Array(buf), idx = [];
  let o = 0;
  const put = (x, y, z, top, d, nx, ny, up, f)=>{
    const a = o * 10, c = o * 20;
    I16[a] = x; I16[a + 1] = y; U16[a + 2] = z; U16[a + 3] = top;
    U8.set(d, c + 8);
    I8[c + 16] = nx; I8[c + 17] = ny; U8[c + 18] = up; U8[c + 19] = f;
    return o++;
  };
  //  牆依建物高度由矮到高排在前面、屋頂排在後面：遠處的矮牆不到一個像素，畫的時候可以整段跳過
  const roof = [], cut = [], H = [0, 3, 5, 8, 12, 18, 30, 60], seq = Array.from({length:D.n}, (_, i)=>i).filter(i=>!D.hide || !D.hide[i]).sort((a, b)=>D.h[a] - D.h[b]); let hi = 0;
  for(const i of seq){
    while(hi < H.length && D.h[i] / 2 > H[hi]) cut.push([H[hi++], idx.length]);
    const s = D.at[i], e = D.at[i + 1], m = e - s, top = D.h[i] * 5, bot = D.base[i] * 5, f = D.fl[i];
    const d = FR.NODE[h].map(mm=>Math.min(255, Math.round(FR.depth(D.th, h, mm, i * 5) * 50))), ring = [];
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
  const {id, buf, n, mesh:want, h = 24, x, y, skip} = e.data;
  try{
    const [b, A] = await Promise.all([gunzip(buf), x == null ? null : FR.tile(h, 13, x >> 1, y >> 1).catch(()=>null)]), D = decode(b, n); D.h_ = h; D.th = thresholds(D, A, x & 1, y & 1); if(skip && skip.length) hide(D, skip); const M = want === false ? null : mesh(D, h);      // 平面圖只要輪廓，不做立體
    self.postMessage({id, D, M}, M ? [M.vtx, M.idx.buffer, D.xy.buffer] : [D.xy.buffer]);
  }catch(err){ self.postMessage({id, err:String(err && err.message || err)}); }
};
