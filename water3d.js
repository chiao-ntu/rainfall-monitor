/* 3D 的水面：平地、山區、拉近、縮小都是同一套，由 view3d.js 呼叫
   之前有兩套（平地拉近才有波光水面，山區和縮小時只有漣漪），換地方或按「貼近看」就換一種動畫，還要重新讀取，所以合成這一套：
     · 水面高度＝地形高度＋這個雨量下的水深，都是公尺；拉近時水有厚度，矮的建物會整棟在水面下（fx.js 畫它的輪廓）
     · 波光：四道方向不同的正弦波疊加求法線（Tessendorf 2001 的簡化作法），反光用 Fresnel（Schlick 1994, Computer Graphics Forum 13, 233）。
       波長跟著畫面上一個像素是幾公尺走，遠近都看得到同樣粗細的波紋，縮放時慢慢過渡，不會突然換花樣
     · 雨滴：水面上稀疏的漣漪，和波光一起在顯示卡上算，不另外疊一層
     · 一塊水面 256×256 格的水深只讀一次：八種雨量各一個通道，拉雨量時由顯示卡內插，不重新讀取
     · 依預報、歷史案例時，每個鄉鎮市區雨量不同，直接用各自雨量算好的水深
     · 兵推自己畫的淹水範圍也在這裡畫，和淹水潛勢同一種水面
   動態只用來指出哪裡有水、水多深（Harrower & Fabrikant 2008, Geographic Visualization, 49） */
(function(){
'use strict';
const ZT = FR.ZT, TS = FR.TS, N1 = FR.N1, GRID = 64, MESH = 15, CIR = 40075016.7 * Math.cos(23.7 * Math.PI / 180), SMALL = matchMedia('(max-width:760px)').matches, CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const V3 = ()=>window.View3D, {lng2x, lat2y} = FR, x2lng = x=>x * 360 - 180, y2lat = y=>Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
let g = null, prog = null, nil = null, base = null;

// ── 一塊圖磚的水深貼圖 ─────────────────────────────
//  TX：`情境/z/x/y` → {w:兩張貼圖的內容（算好、還沒送上顯示卡）, tex:[兩張], no:這塊沒有水}
const TX = new Map(), jobs = []; let busy = 0, sig = '';
const per = ()=>!!(window.Rain && Rain.per() && _haz.flood);
const now3 = ()=>V3().now3(), sigOf = ()=>per() ? `p${Rain.dv}` : `h${now3()[0]}`;
async function make(k, z, x, y, s){
  const o = TX.get(k); try{
    if(s[0] === 'p'){ const d = await Rain.depths(z, x, y); if(d){ o.w = [d]; o.one = 1; } else o.no = 1; }
    else{ const h = +s.slice(1), T = await FR.tile(h, z, x, y); if(!T) o.no = 1; else{ const N = FR.NODE[h], A = [new Uint8Array(N1 * 4), new Uint8Array(N1 * 4)]; let any = false, t = performance.now();
      for(let j = 0; j < TS; j++){ if(!(j & 15) && performance.now() - t > 5){ await new Promise(r=>setTimeout(r, 0)); t = performance.now(); }      // 一次最多算 5 毫秒就讓給畫面
        for(let p = j * TS, e = p + TS; p < e; p++){ if(T[p] === FR.NO) continue; any = true; for(let n = 0; n < 8; n++) A[n >> 2][p * 4 + (n & 3)] = Math.min(255, Math.round(FR.depth(T, h, N[n], p, N1) * 50)); } }
      if(any) o.w = A; else o.no = 1; } } o.ok = 1;
  }catch(e){ TX.delete(k); console.warn('水面', k, e.message); }
}
const pump = ()=>{ while(busy < 3 && jobs.length){ const [k, ...a] = jobs.shift(); if(!TX.has(k)) continue; busy++; make(k, ...a).finally(()=>{ busy--; pump(); const q = V3(); if(q && q.V.on) q.gl.triggerRepaint(); }); } };
function tex(z, x, y){ const k = `${sig}/${z}/${x}/${y}`; let o = TX.get(k); if(!o){ TX.set(k, o = {use:0}); jobs.push([k, z, x, y, sig]); pump(); } o.use = performance.now(); return o; }
const mk = (w, h, f, d, il)=>{ const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); g.pixelStorei(g.UNPACK_ALIGNMENT, 1); g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false); g.texImage2D(g.TEXTURE_2D, 0, f, w, h, 0, f === g.R8 ? g.RED : g.RGBA, g.UNSIGNED_BYTE, d); for(const [a, b] of [[g.TEXTURE_MIN_FILTER, il], [g.TEXTURE_MAG_FILTER, il], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, a, b); return t; };
const up = o=>{ if(o.w && !o.tex){ o.tex = o.w.map(d=>mk(TS, TS, d.length === N1 ? g.R8 : g.RGBA8, d, g.LINEAR)); o.w = null; } return o.tex; };

// ── 兵推自己畫的淹水範圍：畫成同樣大小的水深貼圖 ──────────────────
const ZN = new Map(); let zk = '', zc = null; const zones = ()=>window.Exer && Exer.S.on && Exer.S.x ? Exer.S.x.zones.filter(z=>z.k !== 'mud' && z.p.length > 2) : [];
const zsig = Z=>Z.map(z=>z.id + z.d + z.p.length + z.p[0]).join();
function own(z, x, y){ const Z = zones(), s = zsig(Z); if(s !== zk){ zk = s; for(const t of ZN.values()) if(t) g.deleteTexture(t); ZN.clear(); } if(!Z.length) return null; const k = `${z}/${x}/${y}`; if(ZN.has(k)) return ZN.get(k); const n = 2 ** z, P = Z.map(q=>[q.d, q.p.map(c=>[(lng2x(c[0]) * n - x) * TS, (lat2y(c[1]) * n - y) * TS])]).filter(([, r])=>{ let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for(const [u, v] of r){ a = Math.min(a, u); b = Math.min(b, v); c = Math.max(c, u); d = Math.max(d, v); } return c > 0 && d > 0 && a < TS && b < TS; }).sort((a, b)=>a[0] - b[0]); let t = null;
  if(P.length){ if(!zc){ zc = document.createElement('canvas'); zc.width = zc.height = TS; } const q = zc.getContext('2d', {willReadFrequently:true}); q.clearRect(0, 0, TS, TS); for(const [d, r] of P){ q.fillStyle = `rgb(${Math.min(255, Math.round(d * 50))},0,0)`; q.beginPath(); r.forEach((p, i)=>i ? q.lineTo(p[0], p[1]) : q.moveTo(p[0], p[1])); q.fill(); } const D = q.getImageData(0, 0, TS, TS).data, A = new Uint8Array(N1); for(let i = 0; i < N1; i++) A[i] = D[i * 4] * D[i * 4 + 3] / 255; t = mk(TS, TS, g.R8, A, g.LINEAR); }
  if(ZN.size > 120) for(const [k, v] of [...ZN].slice(0, 40)){ if(v) g.deleteTexture(v); ZN.delete(k); } ZN.set(k, t); return t; }

// ── 看得到哪幾塊：近的切細、遠的切粗 ────────────────────────
function cover(f, px){
  const gl = V3().gl, T = gl.transform, w = T.width, h = T.height, e = V3().V.flat ? 0 : f.e, F = []; for(const [x, y0] of [[-40, h + 60], [w + 40, h + 60], [w + 40, -40], [-40, -40]]){ let q = null; for(let y = y0; y <= h + 60 && !q; y += 12){ const a = f.from(x, y, e), b = a && f.to(a[0], a[1], e); if(b && b[2] < f.D * 9) q = a; } if(q) F.push(q); } if(F.length < 3) return [];
  const B = [Math.min(...F.map(p=>p[0])), Math.min(...F.map(p=>p[1])), Math.max(...F.map(p=>p[0])), Math.max(...F.map(p=>p[1]))], sg = F.reduce((s, p, i)=>{ const q = F[(i + 1) % F.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) < 0 ? -1 : 1, c = gl.getCenter(), b = gl.getBearing() * Math.PI / 180, p = gl.getPitch() * Math.PI / 180, W = f.W, cx = lng2x(c.lng) - Math.sin(b) * Math.sin(p) * f.D / W, cy = lat2y(c.lat) + Math.cos(b) * Math.sin(p) * f.D / W, hc = Math.cos(p) * f.D, O = [];
  const out = (x0, y0, x1, y1)=>{ if(x1 < B[0] || x0 > B[2] || y1 < B[1] || y0 > B[3]) return true; for(let i = 0; i < F.length; i++){ const a = F[i], q = F[(i + 1) % F.length], dx = q[0] - a[0], dy = q[1] - a[1]; if([[x0, y0], [x1, y0], [x0, y1], [x1, y1]].every(([x, y])=>(dx * (y - a[1]) - dy * (x - a[0])) * sg < 0)) return true; } return false; };
  const go = (z, x, y)=>{ const n = 2 ** z, x0 = x / n, y0 = y / n, s = 1 / n; if(out(x0, y0, x0 + s, y0 + s)) return; const d = Math.hypot((Math.max(x0, Math.min(x0 + s, cx)) - cx) * W, (Math.max(y0, Math.min(y0 + s, cy)) - cy) * W, hc), size = s * W * f.D / d; if(z < MESH && size > (SMALL ? 620 : 480)){ for(let j = 0; j < 2; j++) for(let i = 0; i < 2; i++) go(z + 1, x * 2 + i, y * 2 + j); return; } O.push([z, x, y, d]); };
  const n = 128; for(let x = Math.floor(B[0] * n); x <= Math.floor(B[2] * n); x++) for(let y = Math.floor(B[1] * n); y <= Math.floor(B[3] * n); y++) if(x >= 105 && x <= 108 && y >= 53 && y <= 57) go(7, x, y); return O.sort((a, b)=>a[3] - b[3]).slice(0, 110);      // 臺灣範圍以外沒有淹水潛勢
}

// ── 山區：每個格點的地形高度 ───────────────────────────
const HM = new Map(), M1 = (GRID + 1) * (GRID + 1); let spent = 0;
function heights(z, x, y){ const k = `${z}/${x}/${y}`, v = V3(); let q = HM.get(k); if(!q) HM.set(k, q = {v:-1, b:null, va:null, ok:false}); q.use = performance.now(); if(q.v === v.demVer || spent > 7) return q; const t = performance.now(), n = 2 ** z, A = new Float32Array(M1), ex = v.V.ex; let bad = 0, sum = 0;
  for(let j = 0, o = 0; j <= GRID; j++){ const la = y2lat((y + j / GRID) / n); for(let i = 0; i <= GRID; i++, o++){ const h = v.demAt(x2lng((x + i / GRID) / n), la); if(h == null){ A[o] = NaN; bad++; } else{ A[o] = h / ex; sum += A[o]; } } } q.v = v.demVer; spent += performance.now() - t; if(bad > M1 * .6) return q; if(bad){ const m = sum / (M1 - bad); for(let i = 0; i < M1; i++) if(A[i] !== A[i]) A[i] = m; }
  //  水是平的：拉近時把格點的高低取附近平均，不跟著 20 公尺地形的小起伏上下
  let D = A; if(z >= 14){ D = new Float32Array(M1); const w = GRID + 1; for(let j = 0; j < w; j++) for(let i = 0; i < w; i++){ let s = 0, c = 0; for(let b = Math.max(0, j - 1); b <= Math.min(GRID, j + 1); b++) for(let a = Math.max(0, i - 1); a <= Math.min(GRID, i + 1); a++){ s += A[b * w + a]; c++; } D[j * w + i] = i && j && i < GRID && j < GRID ? s / c : A[j * w + i]; } }
  if(!q.va){ q.va = g.createVertexArray(); q.b = g.createBuffer(); g.bindVertexArray(q.va); grid(); g.bindBuffer(g.ARRAY_BUFFER, q.b); g.enableVertexAttribArray(1); g.vertexAttribPointer(1, 1, g.FLOAT, false, 0, 0); g.bindVertexArray(null); } g.bindBuffer(g.ARRAY_BUFFER, q.b); g.bufferData(g.ARRAY_BUFFER, D, g.DYNAMIC_DRAW); g.bindBuffer(g.ARRAY_BUFFER, null); q.ok = true; return q; }
const grid = ()=>{ g.bindBuffer(g.ARRAY_BUFFER, base.v); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, base.i); };

const PAL = `vec3 pal(float d){ vec3 c = vec3(.725,.859,.973); c = mix(c, vec3(.486,.725,.933), smoothstep(.40,.60,d)); c = mix(c, vec3(.239,.545,.839), smoothstep(.85,1.15,d)); c = mix(c, vec3(.102,.341,.671), smoothstep(1.8,2.2,d)); return mix(c, vec3(.039,.165,.400), smoothstep(2.8,3.2,d)); }`;
//  水面高度取四個相鄰格裡最深的，邊緣才會像切開的水塊、有側面；近看時由下往上疊幾層半透明的水，看得到厚度（uL＝這一層在水深的幾成）
//  uB：山區時和地形比遠近，往觀看者移近一點，貼著地面的水才不會和自己腳下的地形互相穿插
const VS = `#version 300 es
in vec2 aP; in float aH; uniform mat4 uM; uniform float uK; uniform float uG; uniform vec4 uW; uniform vec4 uX; uniform vec4 uR; uniform float uL; uniform float uS; uniform float uPx; uniform float uD; uniform float uNm; uniform float uSz; uniform vec2 uO; uniform vec3 uE; uniform vec3 uB; uniform float uOne; uniform sampler2D uT; uniform sampler2D uU; uniform sampler2D uZ; out vec2 vU; out vec2 vQ; out float vT; out float vN; out vec3 vV;
float at(ivec2 p){ p = clamp(p, ivec2(0), ivec2(255)); float a = texelFetch(uT, p, 0).r; return (uOne > .5 ? a : dot(texelFetch(uT, p, 0), uW) + dot(texelFetch(uU, p, 0), uX))*5.1; }
void main(){ vU = uR.xy + aP*uR.z; vQ = aP*uSz; vec4 c = uM*vec4(aP, aH*uG, 1.); float lp = uPx*c.w/uD; vN = clamp(1.9 - lp*1.6, 0., 1.)*uNm; ivec2 p = ivec2(vU*256. - .5 + .001); float a = max(max(at(p), at(p + ivec2(1,0))), max(at(p + ivec2(0,1)), at(p + ivec2(1,1)))), b = (uOne > .5 ? textureLod(uT, vU, 0.).r : dot(textureLod(uT, vU, 0.), uW) + dot(textureLod(uU, vU, 0.), uX))*5.1, z = textureLod(uZ, vU, 0.).r*5.1;
  vT = max(mix(b, a, vN), z); vec2 q = uO + vQ; float w = (sin(q.x*.21 + uS*1.5) + sin(q.y*.27 - uS*1.3) + sin((q.x + q.y)*.16 + uS*1.9))*.022*vN*step(.3, vT), h = max(0., vT*uL + w*uL); vV = uE - vec3(vQ, aH + h); gl_Position = uM*vec4(aP, aH*uG + h*uK, 1.); if(uB.z > 0.){ float W = gl_Position.w; gl_Position.z = (uB.x + uB.y/(W*(1. - uB.z)))*W; } }`;
const FS = `#version 300 es
precision highp float; in vec2 vU; in vec2 vQ; in float vT; in float vN; in vec3 vV; uniform sampler2D uT; uniform sampler2D uU; uniform sampler2D uZ; uniform vec4 uW; uniform vec4 uX; uniform vec2 uO; uniform float uS; uniform float uL; uniform float uF; uniform float uOne; uniform float uRn; out vec4 o; ${PAL}
const float T = 6.2831853;
//  一組波：每邊剛好整數個波，相鄰圖磚接得起來。回傳坡度與高度
vec3 wv(vec2 m, float un){ vec2 u = fract(uO/un) + m/un; vec3 r = vec3(0.); vec2 k; float p;
  k = vec2(3., 2.); p = T*dot(k, u) + uS*1.15 + .9*sin(T*(u.y*2. - u.x)); r += vec3(k*.036*cos(p), sin(p)); k = vec2(-2., 5.); p = T*dot(k, u) + uS*1.5 + 1.1*sin(T*(u.x*3. - u.y)); r += vec3(k*.026*cos(p), sin(p)); k = vec2(7., -3.); p = T*dot(k, u) + uS*1.9 + 1.2*sin(T*(u.y*3. + u.x + .1)); r += vec3(k*.016*cos(p), sin(p));
  k = vec2(6., 13.); p = T*dot(k, u) + uS*2.7 + .7*sin(T*(u.x*5.)); r.xy += k*.0058*cos(p); k = vec2(-19., 8.); p = T*dot(k, u) + uS*3.4 + .7*sin(T*(u.y*4.)); r.xy += k*.0038*cos(p); k = vec2(17., 24.); p = T*dot(k, u) + uS*4.3; r.xy += k*.0016*cos(p); return r; }
float hs(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }
//  稀疏的雨滴：每 120 個像素左右一格，同一時間大約四成的格子有漣漪
float rain(vec2 m, float px){ float c = 120.*px; vec2 q = uO + m, i = floor(q/c), f = q - i*c; i = mod(i, 1024.); float a = hs(i), t = uS/2.1 + a*7., n = floor(t), e = t - n; if(hs(i + n*1.7) > .42*uRn) return 0.; vec2 s = c*(.22 + .56*vec2(hs(i + n + 3.1), hs(i - n + 8.7))); float d = length(f - s)/px, k = 0.; for(int j = 0; j < 2; j++){ float b = e*1.35 - float(j)*.32; if(b > 0. && b < 1.) k = max(k, (1. - b)*(1. - float(j)*.35)*clamp(1.35 - abs(d - 2. - 17.*b), 0., 1.)); } return k; }
void main(){ float s0 = (uOne > .5 ? textureLod(uT, vU, 0.).r : dot(textureLod(uT, vU, 0.), uW) + dot(textureLod(uU, vU, 0.), uX))*5.1, vD = max(s0, textureLod(uZ, vU, 0.).r*5.1), cut = mix(.12, max(.12, vT*.42), vN); if(vD < cut) discard; float deep = mix(vD, vT, vN); vec3 c = pal(deep);
  if(uL < .99){ float e = 1. - smoothstep(0., .12, vD - cut); o = vec4(mix(c*.62, vec3(.72,.88,1.), e*.5), 1.)*mix(.13, .34, e)*vN; return; }
  float l = clamp(log2(max(length(dFdx(vQ)), length(dFdy(vQ))) + 1e-5), -5., 9.), i = floor(l), f = l - i, un = exp2(i + 8.); vec3 r = mix(wv(vQ, un), wv(vQ, un*2.), f); vec2 gr = r.xy;
  vec3 v = normalize(vV), n = normalize(vec3(-gr, 1.)); float up = v.z, nv = max(dot(n, v), 0.), fr = .03 + .97*pow(1. - nv, 5.), sp = max(dot(reflect(-normalize(vec3(-.45,.55,.62)), n), v), 0.), h = r.z/3., net = exp(-h*h/.009)*smoothstep(.15, .5, vD);
  float gl = (pow(sp, 30.)*.34 + pow(sp, 160.)*.9) + net*mix(.06, .17, up), rn = mix(rain(vQ, exp2(i)), rain(vQ, exp2(i + 1.)), smoothstep(.35, .65, f))*smoothstep(.2, .35, vD);
  float e = vD - cut, foam = (1. - smoothstep(.0, mix(.13, .30, vN), e))*(.62 + .38*sin(e*34. - uS*2.6 + gr.x*9.));
  if(uF > .5){ float a = clamp(gl*.85 + max(0., gr.x*.5 - gr.y*.7)*.5, 0., .55); a = max(a, rn*.9)*smoothstep(.12, .3, vD); o = vec4(vec3(.90,.97,1.)*a, a); if(a < .01) discard; return; }      // 縮小時深度的顏色由地形上的淹水圖畫，這裡只加波光和雨滴
  c *= .95 + .8*(gr.x*.6 - gr.y*.8); c = mix(c, vec3(.60,.80,.98), clamp(fr, 0., .46)); c += gl*vec3(.95,.98,1.); c = mix(c, vec3(.95,.99,1.), foam*.6);
  float al = mix(.66, .88, clamp(deep/2.5, 0., 1.))*mix(smoothstep(.10, .26, vD), 1., vN); al = max(al, foam*.7); c = mix(c, vec3(.93,.98,1.), rn*.9); al = max(al, rn*.9); o = vec4(min(c, 1.)*al, al); }`;

function init(q){ g = q; const sh = (t, s)=>{ const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); if(!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(x)); return x; }, p = g.createProgram(); g.attachShader(p, sh(g.VERTEX_SHADER, VS)); g.attachShader(p, sh(g.FRAGMENT_SHADER, FS)); g.bindAttribLocation(p, 0, 'aP'); g.bindAttribLocation(p, 1, 'aH'); g.linkProgram(p); if(!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p)); const u = {}; for(let i = 0; i < g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i++){ const n = g.getActiveUniform(p, i).name; u[n] = g.getUniformLocation(p, n); } prog = {p, u};
  nil = mk(1, 1, g.RGBA8, new Uint8Array(4), g.NEAREST); const n = GRID, a = new Float32Array(M1 * 2), ix = new Uint16Array(n * n * 6); let o = 0; for(let y = 0; y <= n; y++) for(let x = 0; x <= n; x++){ a[o++] = x / n; a[o++] = y / n; } o = 0; for(let y = 0; y < n; y++) for(let x = 0; x < n; x++){ const c = y * (n + 1) + x; ix[o++] = c; ix[o++] = c + 1; ix[o++] = c + n + 2; ix[o++] = c; ix[o++] = c + n + 2; ix[o++] = c + n + 1; }
  base = {v:g.createBuffer(), i:g.createBuffer(), va:g.createVertexArray(), n:ix.length}; g.bindBuffer(g.ARRAY_BUFFER, base.v); g.bufferData(g.ARRAY_BUFFER, a, g.STATIC_DRAW); g.bindVertexArray(base.va); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, base.i); g.bufferData(g.ELEMENT_ARRAY_BUFFER, ix, g.STATIC_DRAW); grid(); g.bindVertexArray(null); }

//  上一次畫了什麼（測試與效能調整用）
const Q = {n:0, far:false, miss:0, tri:0}; let list = [], lk = '', lt = 0;
const layer = {id:'water', type:'custom', renderingMode:'3d', onAdd(m, q){ init(q); },
  render(q, a){
    const v = V3(); Q.n = Q.miss = Q.tri = 0; if(!v || !v.V.on || !window.Rain) return; const V = v.V, Z = zones(), on = v.wetNow(); if(!on && !Z.length) return; const gl = v.gl, z = gl.getZoom(), far = Q.far = !v.wave() && !Z.length; if(z < 6) return;
    const f = v.flat(), c = gl.getCenter(), rad = Math.PI / 180, px = 156543 * Math.cos(c.lat * rad) / 2 ** (z + 1), m = a.defaultProjectionData.mainMatrix, mz = maplibregl.MercatorCoordinate.fromLngLat(c, 1).z, t = performance.now(), W = v.wet(true), s = sigOf(); if(s !== sig){ sig = s; jobs.length = 0; }
    const k = `${z.toFixed(2)}|${c.lng.toFixed(5)}|${c.lat.toFixed(5)}|${gl.getBearing().toFixed(1)}|${gl.getPitch().toFixed(1)}|${gl.transform.width}|${V.flat}`; if(k !== lk && t - lt > (gl.isMoving() ? 110 : 0)){ lk = k; lt = t; list = cover(f, px); }
    const u = prog.u, slow = v.Q.lv, one = s[0] === 'p'; g.useProgram(prog.p); g.uniform1i(u.uT, 0); g.uniform1i(u.uU, 1); g.uniform1i(u.uZ, 2); g.uniform1f(u.uK, mz * V.ex); g.uniform1f(u.uG, V.flat ? 0 : mz * V.ex); g.uniform4fv(u.uW, W.subarray(0, 4)); g.uniform4fv(u.uX, W.subarray(4)); g.uniform1f(u.uOne, one ? 1 : 0); g.uniform1f(u.uS, CALM ? 3 : t / 1000 % 3600); g.uniform1f(u.uPx, px); g.uniform1f(u.uD, f.D); g.uniform1f(u.uNm, far || slow > 1 || SMALL ? 0 : 1); g.uniform1f(u.uF, far ? 1 : 0); g.uniform1f(u.uRn, CALM ? 0 : 1);
    const i3 = [3, 7, 11].reduce((p, q)=>Math.abs(m[q]) > Math.abs(m[p]) ? q : p), dA = m[i3 - 1] / m[i3], dB = m[14] - dA * m[15], bias = V.flat ? 0 : far ? .03 : Math.min(.02, .003 + .0009 * px); g.uniform3f(u.uB, dA, dB, bias);
    const b = gl.getBearing() * rad, p = gl.getPitch() * rad, mpp = CIR / f.W, ex = lng2x(c.lng) * CIR - Math.sin(b) * Math.sin(p) * f.D * mpp, ey = lat2y(c.lat) * CIR + Math.cos(b) * Math.sin(p) * f.D * mpp, ez = Math.cos(p) * f.D * mpp + (V.flat ? 0 : f.e);
    g.enable(g.DEPTH_TEST); g.depthFunc(g.LEQUAL); g.depthMask(false); g.disable(g.CULL_FACE); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); spent = 0; g.vertexAttrib1f(1, 0); const LY = far || slow > 1 || SMALL || px > 1.1 ? 0 : slow ? 2 : px < .5 ? 5 : 3, P2 = 2 ** 18;
    for(const [Lz, x, y, d] of list){ const n = 2 ** Lz; let tz = Math.min(Lz, ZT), o = null, sh = Lz - tz; if(on){ o = tex(tz, x >> sh, y >> sh); if(o.no) o = null; else if(!up(o)){ Q.miss++; for(let i = tz - 1; i >= 7; i--){ const r = TX.get(`${sig}/${i}/${x >> Lz - i}/${y >> Lz - i}`); if(r && r.ok && (r.w || r.tex)){ up(r); o = r; tz = i; sh = Lz - i; break; } } if(!o.tex) o = null; } }      // 這一塊還沒算好：先用上一層粗的，不留空白
      const zt = Z.length ? own(Math.min(Lz, ZT), x >> Math.max(0, Lz - ZT), y >> Math.max(0, Lz - ZT)) : null; if(!o && !zt) continue; if(!o){ tz = Math.min(Lz, ZT); sh = Lz - tz; } let H = null; if(!V.flat){ H = heights(Lz, x, y); if(!H.ok) continue; }
      const k2 = 2 ** sh, near = LY && Lz === MESH && px * d / f.D < 1.15, ox = x / n * CIR, oy = y / n * CIR; g.uniform4f(u.uR, (x % k2) / k2, (y % k2) / k2, 1 / k2, 0); g.uniform1f(u.uSz, CIR / n); g.uniform2f(u.uO, ox % P2, oy % P2); g.uniform3f(u.uE, ex - ox, ey - oy, ez); g.uniformMatrix4fv(u.uM, false, mul(m, x / n, y / n, 1 / n));
      g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, zt && tz === Math.min(Lz, ZT) ? zt : nil); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, o && o.tex[1] || nil); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, o ? o.tex[0] : nil); g.bindVertexArray(H ? H.va : base.va);
      if(near) for(let i = 1; i <= LY; i++){ g.uniform1f(u.uL, i / (LY + 1)); g.drawElements(g.TRIANGLES, base.n, g.UNSIGNED_SHORT, 0); Q.tri += base.n / 3; } g.uniform1f(u.uL, 1); g.drawElements(g.TRIANGLES, base.n, g.UNSIGNED_SHORT, 0); Q.tri += base.n / 3; Q.n++; }
    g.bindVertexArray(null); g.depthMask(true); if(spent > 7) gl.triggerRepaint(); tidy(t); }};
const mul = (m, x, y, s)=>{ const r = new Float32Array(16); for(let i = 0; i < 4; i++){ r[i] = m[i] * s; r[4 + i] = m[4 + i] * s; r[8 + i] = m[8 + i]; r[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i]; } return r; };      // 以圖磚左上角為原點，避免單精度抖動
//  只留最近用到的，顯示卡記憶體不會一直長大
let td = 0; function tidy(t){ if(t - td < 4000) return; td = t; const cut = (M, n, f)=>{ if(M.size <= n) return; const A = [...M].filter(([, o])=>t - o.use > 3000).sort((a, b)=>a[1].use - b[1].use); for(const [k, o] of A.slice(0, M.size - n)){ f(o); M.delete(k); } }; cut(TX, 70, o=>o.tex && o.tex.forEach(x=>g.deleteTexture(x))); cut(HM, 150, o=>{ if(o.va){ g.deleteVertexArray(o.va); g.deleteBuffer(o.b); } }); }

window.Water3D = {layer, Q, own, zones, zsig, get cover(){ return list; }, get busy(){ return busy + jobs.length; }, size:()=>[TX.size, HM.size, ZN.size]};
})();
