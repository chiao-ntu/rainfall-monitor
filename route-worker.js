/* 路線與時間（背景執行緒）：路網只抓用得到的圖磚，在這台裝置上算，出發地與目的地不會傳出去。資料由 street_data.py 產生
   · 時間＝路長 ÷ 各等級道路的行車速率，再加每個路口的停等；步行每秒 1.2 公尺（成人平常走路的速度，Bohannon & Andrews 2011, Physiotherapy 97, 182）
   · 避開災害：影響範圍內、會淹 0.3 公尺以上的路段成本加重，不是完全禁止；真的繞不開時仍會給路線，並標出是哪一段（Pregnolato et al. 2017）
   · 最短路徑：Dijkstra 1959；起點與終點各接到附近幾條路，離路的距離用步行算 */
'use strict';
//  淹水：每一段路存三種延時「下到第幾級雨量會淹 0.3 公尺」（代碼同 rain-core.js；255＝不會）。舊檔只有 24 小時四種情境，換算成代碼
const HS = [24, 12, 6], OLD = [255, 3, 6, 9, 12];
const Q = 1e5, ONE = 1, TUN = 2, BRI = 4, LINK = 8, NOCAR = 16, NOMOTO = 32, NOFOOT = 64, SLOPE = 128;
const SPD = {walk:[0, 4.3, 4.3, 4.3, 4.3, 4.3, 4.3, 4.3, 4.3, 4.3, 4.3, 4.3, 2.6], moto:[0, 55, 48, 43, 37, 31, 24, 15, 13, 13, 0, 0, 0], car:[92, 70, 56, 48, 40, 33, 24, 15, 13, 13, 0, 0, 0]}, STOP = {walk:0, moto:1.8, car:2.5}, BAN = {walk:NOFOOT, moto:NOMOTO, car:NOCAR};
const lng2x = (l, z)=>(l + 180) / 360 * 2 ** z, lat2y = (l, z)=>(1 - Math.asinh(Math.tan(l * Math.PI / 180)) / Math.PI) / 2 * 2 ** z;
const origin = (x, y, z)=>[Math.round(((x + .5) / 2 ** z * 360 - 180) * Q), Math.round(Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / 2 ** z))) * 180 / Math.PI * Q)];

// ── 讀圖磚 ───────────────────────────────
const IX = {}, TC = new Map(); let bust = '';
async function range(u, a, b){ const r = await fetch(u, {headers:{Range:`bytes=${a}-${b}`}}); if(!r.ok) throw new Error('HTTP ' + r.status); const d = await r.arrayBuffer(); return r.status === 200 ? d.slice(a, b + 1) : d; }
const index = f=>IX[f] || (IX[f] = (async()=>{ let u = `net/${f}.bin${bust}`, b = await range(u, 0, 65535); const n = new DataView(b).getUint32(0, true); if(n + 4 > b.byteLength) b = await range(u, 0, n + 3); const h = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))); return {h, o:n + 4, u:`${u}`}; })().catch(e=>{ delete IX[f]; throw e; }));
const inflate = async b=>new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
//  排程剛換上新檔時，瀏覽器可能拿到舊的目錄配新的內容：解不開就整份目錄重抓一次
async function tile(f, k){ const b0 = bust; try{ return await tile1(f, k); }catch(e){ if(bust === b0){ if(b0) throw e; bust = `?t=${Date.now()}`; for(const q in IX) delete IX[q]; TC.clear(); } return tile1(f, k); } }
async function tile1(f, k){
  const id = f + k; if(TC.has(id)) return TC.get(id); const p = (async()=>{ const I = await index(f), t = I.h.t[k]; if(!t) return null; const b = await inflate(await range(I.u, I.o + t[0], I.o + t[0] + t[1] - 1)); if(f === 'mark') return JSON.parse(new TextDecoder().decode(b));
    const v = new DataView(b), n = v.getUint32(0, true), m = v.getUint32(4, true), q = v.getUint32(8, true), [x, y] = k.split('/').map(Number), [ox, oy] = origin(x, y, I.h.z); let o = 12; const u16 = c=>{ const a = new Uint16Array(b, o, c); o += c * 2; return a; }, i16 = c=>{ const a = new Int16Array(b, o, c); o += c * 2; return a; }, u8 = c=>{ const a = new Uint8Array(b, o, c); o += c; return a; };
    const L = u16(n), nm = u16(n), sx = i16(n), sy = i16(n), dx = i16(m), dy = i16(m), c = u8(n), fg = u8(n), fv = u8(n), np = u8(n), v2 = I.h.v >= 2, w = {24:v2 ? u8(n) : fv.map(x=>OLD[x & 7]), 12:v2 ? u8(n) : null, 6:v2 ? u8(n) : null}, names = JSON.parse(new TextDecoder().decode(new Uint8Array(b, o, q)));
    const at = new Uint32Array(n + 1), P = new Int32Array((n + m) * 2); let j = 0, d = 0; for(let i = 0; i < n; i++){ at[i] = j; let X = ox + sx[i], Y = oy + sy[i]; P[2 * j] = X; P[2 * j + 1] = Y; j++; for(let h = 1; h < np[i]; h++){ X += dx[d]; Y += dy[d]; d++; P[2 * j] = X; P[2 * j + 1] = Y; j++; } } at[n] = j;
    return {k, x, y, z:I.h.z, n, L, nm, c, f:fg, w, at, P, names}; })().catch(e=>{ TC.delete(id); throw e; }); TC.set(id, p); if(TC.size > 90) TC.delete(TC.keys().next().value); return p;
}
//  這一段在目前的雨量下會不會淹；sc＝{延時:級數}。舊檔沒有 6、12 小時的資料時，不當成不會淹：用 24 小時同樣嚴重的那一級
const floods = (T, e, sc)=>{ for(const h of HS){ const l = sc && sc[h]; if(!l) continue; const w = T.w[h]; if(w ? w[e] <= l : T.w[24][e] <= l + (h === 12 ? 3 : 4)) return true; } return false; };
const cover = (b, z)=>{ const O = [], x0 = Math.floor(lng2x(b[0], z)), x1 = Math.floor(lng2x(b[2], z)), y0 = Math.floor(lat2y(b[3], z)), y1 = Math.floor(lat2y(b[1], z)); for(let x = x0; x <= x1; x++) for(let y = y0; y <= y1; y++) O.push(`${x}/${y}`); return O; };
const pad = (b, k)=>{ const a = k / 101.5, c = k / 110.6; return [b[0] - a, b[1] - c, b[2] + a, b[3] + c]; };

// ── 路網 ────────────────────────────────
let G0 = null;
async function graph(R, M){      const full = (await index('road')).h.full;
  // R＝全部道路的圖磚，M＝主要道路的圖磚
  const key = [...R].sort().join() + '|' + [...M].sort().join(); if(G0 && G0.key === key) return G0; const T = (await Promise.all([...R.map(k=>tile('road', k)), ...M.map(k=>tile('main', k))])).filter(Boolean), has = {13:new Set(R), 10:new Set(M)}; if(!T.length) return null;
  let ne = 0; for(const t of T) ne += t.n; const id = new Map(), nx = [], ny = [], u = new Int32Array(ne), v = new Int32Array(ne), et = new Int32Array(ne), ei = new Int32Array(ne), nd = (x, y)=>{ const k = x * 1e7 + y; let i = id.get(k); if(i === undefined){ i = nx.length; id.set(k, i); nx.push(x); ny.push(y); } return i; }; let m = 0;
  T.forEach((t, a)=>{ for(let i = 0; i < t.n; i++){ const p = t.at[i], q = t.at[i + 1] - 1, X = t.P[2 * p], Y = t.P[2 * p + 1]; const kx = Math.floor(lng2x(X / Q, t.z)), ky = Math.floor(lat2y(Y / Q, t.z)); if((kx !== t.x || ky !== t.y) && has[t.z].has(`${kx}/${ky}`)) continue; u[m] = nd(X, Y); v[m] = nd(t.P[2 * q], t.P[2 * q + 1]); et[m] = a; ei[m] = i; m++; } });      // 跨圖磚的路段兩邊都有一份，只留一份
  const N = nx.length, deg = new Uint32Array(N + 1); for(let i = 0; i < m; i++){ deg[u[i]]++; deg[v[i]]++; } const st = new Uint32Array(N + 1); for(let i = 0; i < N; i++) st[i + 1] = st[i] + deg[i]; const w = st.slice(), ad = new Int32Array(m * 2); for(let i = 0; i < m; i++){ ad[w[u[i]]++] = i * 2; ad[w[v[i]]++] = i * 2 + 1; }      // 偶數＝順向，奇數＝逆向
  return G0 = {key, full, T, N, m, nx, ny, u, v, et, ei, st, ad, deg};
}
//  每一段：秒數、是否危險（1 影響範圍、2 會淹、4 感測器量到積水）
function weigh(g, mode, sc, wet){
  const id = `${mode}|${JSON.stringify(sc)}|${wet ? wet.map(p=>p.join()).join(';') : ''}`; g.w = g.w || {}; if(g.w[id]) return g.w[id]; const S = SPD[mode], s = STOP[mode], ban = BAN[mode], t = new Float32Array(g.m), hz = new Uint8Array(g.m), W = (wet || []).map(p=>[p[0] * Q, p[1] * Q]);
  for(let i = 0; i < g.m; i++){ const T = g.T[g.et[i]], e = g.ei[i], f = T.f[e], c = T.c[e], k = f & LINK ? Math.min(S[c], mode === 'walk' ? 9 : 40) : S[c]; if(f & ban || !k){ t[i] = Infinity; continue; } t[i] = T.L[e] / 2 / (k / 3.6) * (mode !== 'walk' && c > 1 && !g.full ? 1 + .5 * Math.min(1, T.n / (T.z === 13 ? 250 : 9000)) : 1) + (g.deg[g.v[i]] > 2 ? s : 0); hz[i] = (f & SLOPE ? 1 : 0) | (floods(T, e, sc) ? 2 : 0);
    if(W.length) for(const p of W){ let hit = false; for(let j = T.at[e]; j < T.at[e + 1] && !hit; j++) hit = Math.abs(T.P[2 * j] - p[0]) < 110 && Math.abs(T.P[2 * j + 1] - p[1]) < 100; if(hit){ hz[i] |= 4; break; } } }
  //  連得出去的才算：同一塊路網總長不到最大一塊的 15%，是圖資裡沒接上的小段，不從那裡出發
  const p = new Int32Array(g.N).map((_, i)=>i), root = i=>{ while(p[i] !== i) i = p[i] = p[p[i]]; return i; }, sum = new Float64Array(g.N); let top = 0; for(let i = 0; i < g.m; i++) if(t[i] < Infinity){ const a = root(g.u[i]), b = root(g.v[i]); if(a !== b) p[a] = b; } const len = i=>g.T[g.et[i]].L[g.ei[i]]; for(let i = 0; i < g.m; i++) if(t[i] < Infinity){ const a = root(g.u[i]); sum[a] += len(i); if(sum[a] > top) top = sum[a]; } const ok = new Uint8Array(g.m); for(let i = 0; i < g.m; i++) ok[i] = t[i] < Infinity && sum[root(g.u[i])] >= top * .15 ? 1 : 0;
  return g.w[id] = {t, hz, ok, acc:mode === 'walk' || g.full ? 1.2 : 4};      // 離路的那一小段：有巷弄資料時用走的，還沒有時車子照樣開得到
}
//  點 → 附近能走的路（最多 5 條），從路上的垂足進出
function snap(g, w, c, lim){
  const X = c[0] * Q, Y = c[1] * Q, kx = 1.1132 * Math.cos(c[1] * Math.PI / 180), ky = 1.10574, B = []; const r = lim || 600, rx = r / kx, ry = r / ky;
  for(let i = 0; i < g.m; i++){ if(!w.ok[i]) continue; const T = g.T[g.et[i]], e = g.ei[i], a = T.at[e], b = T.at[e + 1]; if(b - a < 40){ let ok = false, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for(let j = a; j < b; j++){ const x = T.P[2 * j], y = T.P[2 * j + 1]; if(x < x0) x0 = x; if(x > x1) x1 = x; if(y < y0) y0 = y; if(y > y1) y1 = y; } ok = x0 < X + rx && x1 > X - rx && y0 < Y + ry && y1 > Y - ry; if(!ok) continue; }
    let bd = 1e9, bl = 0, bx = 0, by = 0, bj = 0, l = 0, tot = 0; for(let j = a; j < b - 1; j++){ const x = T.P[2 * j], y = T.P[2 * j + 1], dx = (T.P[2 * j + 2] - x) * kx, dy = (T.P[2 * j + 3] - y) * ky, q = dx * dx + dy * dy, s = q ? Math.max(0, Math.min(1, ((X - x) * kx * dx + (Y - y) * ky * dy) / q)) : 0, d = Math.hypot((X - x) * kx - s * dx, (Y - y) * ky - s * dy), h = Math.sqrt(q); if(d < bd){ bd = d; bl = l + s * h; bx = x + s * dx / kx; by = y + s * dy / ky; bj = j - a; } l += h; } tot = l || 1; if(bd <= r) B.push({i, d:bd, f:bl / tot, x:bx, y:by, j:bj}); }
  B.sort((p, q)=>p.d - q.d); if(!B.length) return lim ? [] : snap(g, w, c, 3000); return B.filter(b=>b.d <= B[0].d + 60).slice(0, 5);
}
const HVY = 25, FIX = 90;      // 危險路段：時間算 25 倍，再加 90 秒
function run(g, w, S, avoid, stop, cap){      // S＝起點接到的路；回傳各節點的成本、實際秒數、從哪一段來
  const N = g.N, C = new Float64Array(N).fill(Infinity), T = new Float64Array(N), F = new Int32Array(N).fill(-1), H = new Uint8Array(N); let h = [], n = 0; const HN = new Int32Array(g.m * 2 + 32), HC = new Float64Array(g.m * 2 + 32);
  const push = (c, i)=>{ let k = n++; while(k){ const p = (k - 1) >> 1; if(HC[p] <= c) break; HC[k] = HC[p]; HN[k] = HN[p]; k = p; } HC[k] = c; HN[k] = i; }, pop = ()=>{ const r = HN[0], c = HC[--n], i = HN[n]; let k = 0; for(;;){ let q = 2 * k + 1; if(q >= n) break; if(q + 1 < n && HC[q + 1] < HC[q]) q++; if(HC[q] >= c) break; HC[k] = HC[q]; HN[k] = HN[q]; k = q; } HC[k] = c; HN[k] = i; return r; };
  const cost = (i, f)=>avoid && w.hz[i] ? w.t[i] * f * HVY + FIX : w.t[i] * f, one = i=>g.T[g.et[i]].f[g.ei[i]] & ONE, foot = w.foot;
  for(const s of S){ const t = s.d / w.acc; for(const [nd, f, ok] of [[g.v[s.i], 1 - s.f, 1], [g.u[s.i], s.f, foot || !one(s.i)]]){ if(!ok) continue; const c = t + cost(s.i, f); if(c < C[nd]){ C[nd] = c; T[nd] = t + w.t[s.i] * f; F[nd] = -2 - S.indexOf(s); push(c, nd); } } }
  let left = stop ? stop.size : 0; while(n){ const a = pop(); if(H[a]) continue; H[a] = 1; if(cap && T[a] > cap) continue; if(stop && stop.has(a) && --left <= 0) break; for(let k = g.st[a]; k < g.st[a + 1]; k++){ const e = g.ad[k], i = e >> 1, r = e & 1; if(w.t[i] === Infinity || r && !foot && one(i)) continue; const b = r ? g.u[i] : g.v[i]; if(H[b]) continue; const c = C[a] + cost(i, 1); if(c < C[b]){ C[b] = c; T[b] = T[a] + w.t[i]; F[b] = e; push(c, b); } } }
  return {C, T, F, S};
}
const ends = (g, w, E)=>{ const s = new Set(); for(const e of E){ s.add(g.u[e.i]); s.add(g.v[e.i]); } return s; };
//  到終點：從終點接到的路，兩端哪一邊進來最省
function arrive(g, w, D, E, avoid){
  const one = i=>g.T[g.et[i]].f[g.ei[i]] & ONE, cost = (i, f)=>avoid && w.hz[i] ? w.t[i] * f * HVY + FIX : w.t[i] * f; let best = null; const put = (c, t, e, nd, r, s)=>{ if(c < Infinity && (!best || c < best.c)) best = {c, t, e, nd, r, s}; };
  for(const e of E){ const t = e.d / w.acc; put(D.C[g.u[e.i]] + cost(e.i, e.f) + t, D.T[g.u[e.i]] + w.t[e.i] * e.f + t, e, g.u[e.i], 0); if(w.foot || !one(e.i)) put(D.C[g.v[e.i]] + cost(e.i, 1 - e.f) + t, D.T[g.v[e.i]] + w.t[e.i] * (1 - e.f) + t, e, g.v[e.i], 1);
    for(const s of D.S) if(s.i === e.i && (e.f >= s.f || w.foot || !one(e.i))){ const f = Math.abs(e.f - s.f); put(s.d / w.acc + cost(e.i, f) + t, s.d / w.acc + w.t[e.i] * f + t, e, -1, 0, s); } }
  return best;
}
const pts = (g, i)=>{ const T = g.T[g.et[i]], e = g.ei[i], O = []; for(let j = T.at[e]; j < T.at[e + 1]; j++) O.push([T.P[2 * j] / Q, T.P[2 * j + 1] / Q]); return O; };
function trace(g, w, D, a, A, B){      // → 整條線、危險的幾段、依序經過的路名
  const seg = [], put = (i, P)=>{ if(P.length > 1) seg.push([i, P]); }, X = e=>[e.x / Q, e.y / Q], part = (i, f0, j0, p0, f1, j1, p1)=>{ const P = pts(g, i); return f0 <= f1 ? [p0, ...P.slice(j0 + 1, j1 + 1), p1] : [p0, ...P.slice(j1 + 1, j0 + 1).reverse(), p1]; };
  if(a.nd < 0) put(a.e.i, part(a.e.i, a.s.f, a.s.j, X(a.s), a.e.f, a.e.j, X(a.e)));
  else{ const back = []; let n = a.nd; for(;;){ const f = D.F[n]; if(f <= -2){ const s = D.S[-2 - f], P = pts(g, s.i); const fw = g.v[s.i] === n && !(g.u[s.i] === n && s.f < .5); back.push([s.i, fw ? [X(s), ...P.slice(s.j + 1)] : [X(s), ...P.slice(0, s.j + 1).reverse()]]); break; } const i = f >> 1, P = pts(g, i); back.push([i, f & 1 ? P.reverse() : P]); n = f & 1 ? g.v[i] : g.u[i]; } back.reverse().forEach(s=>put(...s)); const P = pts(g, a.e.i); put(a.e.i, a.r ? [...P.slice(a.e.j + 1).reverse(), X(a.e)] : [...P.slice(0, a.e.j + 1), X(a.e)]); }
  const line = [], bad = [], names = [], m = {1:0, 2:0, 4:0}; let len = 0, cu = null; for(const [i, P] of seg){ const l = P.reduce((s, p, k)=>k ? s + Math.hypot((p[0] - P[k - 1][0]) * 111320 * Math.cos(p[1] * Math.PI / 180), (p[1] - P[k - 1][1]) * 110574) : 0, 0), T = g.T[g.et[i]], nm = T.names[T.nm[g.ei[i]] - 1] || '', h = w.hz[i]; len += l; line.push(...(line.length ? P.slice(1) : P)); for(const k of [1, 2, 4]) if(h & k) m[k] += l;
    if(h){ if(cu && cu.h === h) cu.p.push(...P.slice(1)); else bad.push(cu = {h, p:P.slice(), n:nm}); }else cu = null; const z = names[names.length - 1]; z && z[0] === nm ? z[1] += l : names.push([nm, l]); }
  return {line:[A, ...line, B], bad, len:len + (a.nd < 0 ? a.s.d : D.S.length ? (D.S.find(s=>s.x / Q === (line[0] || [])[0]) || {d:0}).d : 0) + a.e.d, slope:Math.round(m[1]), flood:Math.round(m[2]), wet:Math.round(m[4]), names:names.filter(q=>q[0]).map(q=>[q[0], Math.round(q[1])])};
}
const kmOf = (a, b)=>Math.hypot((a[0] - b[0]) * 111.32 * Math.cos((a[1] + b[1]) * Math.PI / 360), (a[1] - b[1]) * 110.57);
async function net(a, b){ const d = kmOf(a, b), B = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]; await index('road'); if(d <= 11) return graph(cover(pad(B, Math.max(1.5, d * .3)), 13), []); await index('main'); return graph([...new Set([a, b].flatMap(p=>cover(pad([...p, ...p], 3.5), 13)))], cover(pad(B, Math.min(40, Math.max(8, d * .25))), 10)); }

const JOB = {
  //  兩點之間：最快的，和避開危險路段的
  async path({a, b, mode, sc, wet}){
    const g = await net(a, b); if(!g) return null; const w = weigh(g, mode, sc, wet); w.foot = mode === 'walk'; const A = snap(g, w, a), E = snap(g, w, b); if(!A.length || !E.length) return null; const st = ends(g, w, E), O = {};
    for(const k of ['fast', 'safe']){ const D = run(g, w, A, k === 'safe', st), r = arrive(g, w, D, E, k === 'safe'); if(r) O[k] = {t:r.t, ...trace(g, w, D, r, a, b)}; } if(!O.fast) return null; O.same = !O.safe || Math.abs(O.safe.len - O.fast.len) < 30 && O.safe.slope === O.fast.slope && O.safe.flood === O.fast.flood; O.full = (await index('road')).h.full; return O;
  },
  //  一點到很多點：各要多久（走避開危險路段的路）
  async many({c, to, modes, sc, wet}){
    const B = [c[0], c[1], c[0], c[1]]; for(const p of to){ B[0] = Math.min(B[0], p[0]); B[1] = Math.min(B[1], p[1]); B[2] = Math.max(B[2], p[0]); B[3] = Math.max(B[3], p[1]); } const far = Math.max(...to.map(p=>kmOf(c, p)), .1); await index('road'); let g; if(far <= 9) g = await graph(cover(pad(B, 1), 13), []); else{ await index('main'); g = await graph([...new Set([c, ...to].flatMap(p=>cover(pad([...p, ...p], .8), 13)))].slice(0, 60), cover(pad(B, 6), 10)); } if(!g) return null;
    const O = to.map(()=>({})); for(const mode of modes){ const w = weigh(g, mode, sc, wet); w.foot = mode === 'walk'; const A = snap(g, w, c); if(!A.length) continue; const E = to.map(p=>snap(g, w, p)), st = new Set(E.flatMap(e=>[...ends(g, w, e)])), D = run(g, w, A, true, st); E.forEach((e, i)=>{ const r = e.length && arrive(g, w, D, e, true); if(r) O[i][mode] = Math.round(r.t); }); } return O;
  },
  //  這一點在哪條路旁邊
  async where({c}){ await index('road'); const g = await graph(cover(pad([...c, ...c], .3), 13), []); if(!g) return null; const w = weigh(g, 'car', null, null), S = snap(g, w, c, 250); for(const s of S){ const T = g.T[g.et[s.i]], n = T.names[T.nm[g.ei[s.i]] - 1]; if(n) return {n, d:Math.round(s.d)}; } return null; },
  //  一個範圍內的道路（3D 底圖用）：[等級, 旗標, 名稱, 座標]；和上次同一批圖磚就不重傳
  async roads({b, max, f = 'road', sig, bad}){ const I = await index(f), Z = I.h.z, K = cover(b, Z).filter(k=>I.h.t[k]), id = `${f}${max}|${K.join()}`; if(sig === id) return {same:1}; if(K.length > (f === 'road' ? 30 : 70)) return null; const T = (await Promise.all(K.map(k=>tile(f, k)))).filter(Boolean), has = new Set(K), O = []; for(const t of T) for(let i = 0; i < t.n; i++){ if(t.c[i] > max || bad && !bad(t, i)) continue; const p = t.at[i], kx = Math.floor(lng2x(t.P[2 * p] / Q, Z)), ky = Math.floor(lat2y(t.P[2 * p + 1] / Q, Z)); if((kx !== t.x || ky !== t.y) && has.has(`${kx}/${ky}`)) continue; const P = []; for(let j = p; j < t.at[i + 1]; j++) P.push([t.P[2 * j] / Q, t.P[2 * j + 1] / Q]); O.push([t.c[i], t.f[i], t.names[t.nm[i] - 1] || '', P, ...(bad ? [HS.map(h=>t.w[h] ? t.w[h][i] : 255)] : [])]); } return {sig:id, r:O}; },
  //  會淹 0.3 公尺以上的路
  async hazroads({b, max, f, lim}){ const R = await JOB.roads({b, max, f, bad:(t, i)=>floods(t, i, lim)}); return R && R.r.map(q=>[q[3], q[4], q[2], q[0]]); },
  //  有名稱的建物與院區
  async marks({b}){ let I; try{ I = await index('mark'); }catch(e){ return null; } const K = cover(b, I.h.z); if(K.length > 30) return null; const O = []; for(const t of (await Promise.all(K.map(k=>tile('mark', k)))).filter(Boolean)) for(const [k, n, cx, cy, d] of t){ const P = []; let x = cx, y = cy; for(let i = 0; i < d.length; i += 2){ x += d[i]; y += d[i + 1]; P.push([x / Q, y / Q]); } O.push({k, n, c:[cx / Q, cy / Q], p:P}); } return O; },
  async info(){ return (await index('road')).h; },
};
if(typeof self !== 'undefined' && self.postMessage) self.onmessage = async e=>{ const {id, job, arg} = e.data; try{ self.postMessage({id, r:await JOB[job](arg)}); }catch(x){ self.postMessage({id, e:x.message}); } };
if(typeof module !== 'undefined') module.exports = {JOB, floods, graph, tile, index, cover, snap, weigh};
