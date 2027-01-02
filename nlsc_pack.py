#!/usr/bin/env python3
"""國土測繪中心三維建物模型：把各縣市的清單（tileset.json，一份 16–62 MB）壓成 nlsc/<代號>.bin（幾十到三百多 KB）

為什麼要做：
  · 瀏覽器第一次開 3D 要先下載、解析整份清單才知道附近有哪些模型檔，慢而且容易逾時；清單其實只有「樹的形狀」和「位置」兩種資訊
  · 檔名可以從它在四元樹裡的位置推出來（0_2_1_3__0.glb），不必存；模型檔（.glb）仍然即時向國土測繪中心讀，這裡不存、不轉發
  · 伺服器換了新版清單、檔名對不上時，網頁會自動改讀線上的清單（nlsc3d.js）

用法：python3 nlsc_pack.py <放清單的資料夾> [輸出資料夾，預設 nlsc]
  清單檔名要有縣市名稱，分棟版的要有「分棟版」三個字，例如 宜蘭縣分棟版建物模型.json（資料夾可以有子資料夾）
  清單在 https://3dtiles.nlsc.gov.tw/tiles3d/Service ，那臺主機只接受國內連線，所以要在國內的電腦下載，不能交給雲端排程

檔案格式（整檔 gzip）：uint32 檔頭長度、檔頭 JSON、每個節點一個位元組（依先序；低 4 位元＝有哪幾個子節點，16＝區塊的起點）、
  每個區塊三個變長整數：經度、緯度與前一個區塊的差（1e-5 度，約 1 公尺，zigzag）、半徑（公尺）
區塊＝外接球半徑不超過 130 公尺的最上層節點（約一個街廓）：近看讀它底下最細的幾個檔合成一份，遠看只讀它自己那一個檔
四元樹與外接球剔除的做法見 OGC 3D Tiles 1.1（OGC 22-025r4）、Samet（1984）The quadtree and related hierarchical data structures
"""
import glob, gzip, json, math, os, re, struct, sys

ID = {'臺北市': (30, 0), '臺中市': (None, 1), '基隆市': (None, 2), '臺南市': (None, 3), '高雄市': (None, 4), '新北市': (35, 5), '宜蘭縣': (36, 6), '桃園市': (37, 7), '嘉義市': (None, 8),
      '新竹縣': (39, 9), '苗栗縣': (40, 10), '南投縣': (41, 11), '彰化縣': (42, 12), '新竹市': (None, 13), '雲林縣': (44, 14), '嘉義縣': (45, 15), '屏東縣': (46, 16), '花蓮縣': (47, 17),
      '臺東縣': (48, 18), '澎湖縣': (None, 19), '金門縣': (None, 20), '連江縣': (None, 21)}
RB = 130  # 區塊半徑上限（公尺），和 nlsc3d-worker.js 的 RB 相同
A, F = 6378137.0, 1 / 298.257223563
E2, B = F * (2 - F), 6378137.0 * (1 - F)
EP2 = (A * A - B * B) / (B * B)


def lola(x, y, z):
    p, t = math.hypot(x, y), math.atan2(z * A, math.hypot(x, y) * B)
    return math.degrees(math.atan2(y, x)), math.degrees(math.atan2(z + EP2 * B * math.sin(t) ** 3, p - E2 * A * math.cos(t) ** 3))


def uri(t):
    c = t.get('contents') or ([t['content']] if t.get('content') else [])
    return c[0]['uri'] if c else ''


def varint(out, v):
    while v > 127:
        out.append(v & 127 | 128)
        v >>= 7
    out.append(v)


def pack(raw):
    """→ (檔頭, 內容)。檔名推不出來就停下來，不猜"""
    d = json.loads(raw)
    root = d['root']
    m = re.fullmatch(r'0((?:__0)?\.\w+)', uri(root))
    if not m:
        raise ValueError(f'根節點的檔名不是預期的樣子：{uri(root)}')
    suf, mask, blk = m.group(1), bytearray(), []

    def digit(t, path):
        u = uri(t)
        k = len(path)
        if not (u.startswith(path + '_') and u.endswith(suf) and len(u) == k + 2 + len(suf) and u[k + 1] in '0123'):
            raise ValueError(f'檔名和位置對不上：{path} → {u}')
        return int(u[k + 1])

    st = [(root, '0', False)]
    while st:
        t, path, inside = st.pop()
        s = t['boundingVolume']['sphere']
        kids = sorted((digit(c, path), c) for c in t.get('children') or [] if c['boundingVolume']['sphere'][3] > 0) if t.get('children') else []
        v = sum(1 << q for q, _ in kids)
        if bin(v).count('1') != len(kids):
            raise ValueError(f'同一個位置有兩個子節點：{path}')
        if not inside and (s[3] <= RB or not kids):
            v |= 16
            inside = True
            blk.append((*lola(*s[:3]), s[3]))
        mask.append(v)
        for q, c in reversed(kids):
            st.append((c, f'{path}_{q}', inside))
    out, lo0, la0 = bytearray(), 0, 0
    zz = lambda x: x * 2 if x >= 0 else -x * 2 - 1
    for lo, la, r in blk:
        x, y = round(lo * 1e5), round(la * 1e5)
        varint(out, zz(x - lo0))
        varint(out, zz(y - la0))
        varint(out, math.ceil(r))
        lo0, la0 = x, y
    return {'v': 1, 'src': d.get('id') or d.get('name') or '', 'suf': suf, 'm': len(mask), 'n': len(blk), 'rb': RB, 'raw': len(raw.encode('utf-8'))}, bytes(mask) + bytes(out)


sys.setrecursionlimit(10000)


def main(src, dst='nlsc'):
    files = {os.path.basename(p): p for p in glob.glob(os.path.join(src, '**', '*.json'), recursive=True)}
    os.makedirs(dst, exist_ok=True)
    tot = [0, 0]
    for c, (fine, merged) in ID.items():
        i = fine if fine is not None else merged
        hit = [p for n, p in files.items() if c in n and '建物模型' in n and ('分棟版' in n) == (fine is not None)]
        if not hit:
            print(f'  {c}：找不到清單，網頁會改讀線上的')
            continue
        h, body = pack(open(hit[0], encoding='utf-8-sig').read())
        h.update(id=i, name=c)
        hj = json.dumps(h, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        z = gzip.compress(struct.pack('<I', len(hj)) + hj + body, 9, mtime=0)
        open(os.path.join(dst, f'{i}.bin'), 'wb').write(z)
        tot[0] += h['raw']
        tot[1] += len(z)
        print(f"  {c}（{h['src']}）：{h['raw'] / 1e6:.1f} MB → {len(z) / 1e3:.0f} KB，{h['m']:,} 個節點、{h['n']:,} 個區塊")
    print(f'合計 {tot[0] / 1e6:.0f} MB → {tot[1] / 1e6:.2f} MB')


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(*sys.argv[1:3])
