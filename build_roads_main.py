#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""國道、快速公路與省道的線形改用官方圖資 → roads_main.geojson（地圖「交通 → 道路」用）。

資料：內政部國土測繪中心「國道及省道(含快速公路以上等級)道路中線」https://data.gov.tw/dataset/73232（政府資料開放授權，TWD97 二度分帶）。
      官方檔沒有收錄的主要道路（多半是不屬省道的市區幹道、交流道連絡道）才保留 OpenStreetMap 的線，屬性標 o=0，畫面上分得出來。
用法：python3 build_roads_main.py <解壓後的 .shp>；官方換版時重跑一次即可。需要 pyshp、pyproj、shapely、numpy。
"""
import collections
import json
import re
import sys

KIND = {'HW': ('motorway', 0), 'HU': ('motorway', 1), '1E': ('trunk', 0), '1W': ('primary', 0), '1U': ('primary', 0)}
TOL = 3.0            # 線形化簡容許偏移（公尺），小於圖上一個像素
NEAR = 30.0          # 與官方線相距在此以內視為同一條路


def main(shp):
    import numpy as np
    import shapefile
    from pyproj import Transformer
    from shapely import STRtree
    from shapely.geometry import LineString, MultiLineString
    from shapely.ops import linemerge
    inv = Transformer.from_crs('EPSG:3826', 'EPSG:4326', always_xy=True)
    fwd = Transformer.from_crs('EPSG:4326', 'EPSG:3826', always_xy=True)
    r = shapefile.Reader(shp, encoding='utf-8')
    G = collections.defaultdict(list)
    ver = 0
    for s in r.iterShapeRecords():
        d = s.record.as_dict()
        k = KIND.get(d['ROADCLASS1'])
        if not k:
            continue
        ver = max(ver, int(d['UPD_YYYYMM'] or 0))
        nb = d['BRITUNNAME'] or ''
        st = 't' if re.search('隧道|地下道', nb) else 'b' if re.search('橋|高架', nb) else ''
        ref = '、'.join(x for x in (d['ROADNUM'], d['ROADNUM1'], d['ROADNUM2']) if x)
        parts = list(s.shape.parts) + [len(s.shape.points)]
        for a, b in zip(parts, parts[1:]):
            if b - a > 1:
                G[(*k, ref, (d['ROADNAME'] or '') + (d['RDNAMESECT'] or ''), st, nb if st else '')].append(s.shape.points[a:b])
    out, L = [], []

    def put(c, p):
        c = c.simplify(TOL)
        x, y = inv.transform(*np.array(c.coords).T)
        q = [[round(float(a), 5), round(float(b), 5)] for a, b in zip(x, y)]
        out.append({'type': 'Feature', 'properties': p, 'geometry': {'type': 'LineString', 'coordinates': q}})
    for (c, lk, ref, nm, st, nb), ls in G.items():
        m = linemerge([LineString(x) for x in ls])
        for g in (m.geoms if isinstance(m, MultiLineString) else [m]):
            L.append(g)
            put(g, {k: v for k, v in dict(c=c, lk=lk, ref=ref, name=nm, sn=nb, b=int(st == 'b'), t=int(st == 't'), o=1).items() if v})
    n1, T, n2 = len(out), STRtree(L), 0
    for f in json.load(open('roads_major.geojson', encoding='utf-8'))['features']:
        p = f['properties']
        if p['c'] != 'primary' and not p.get('lk'):
            continue                                                     # 國道、快速公路主線一律以官方為準
        g = LineString(np.array(fwd.transform(*np.array(f['geometry']['coordinates'])[:, :2].T)).T)
        pts = [g.interpolate(t, normalized=True) for t in (.1, .3, .5, .7, .9)]
        far = sum(1 for q in pts if q.distance(L[T.nearest(q)]) > NEAR)
        if far >= 3:
            put(g, {**{k: v for k, v in p.items() if k in ('c', 'lk', 'ref', 'name', 'b', 't')}, 'o': 0})
            n2 += 1
    ymd = re.search(r'(\d{3})(\d{2})(\d{2})', shp.split('/')[-1])
    asof = f'{int(ymd[1]) + 1911}-{ymd[2]}-{ymd[3]}' if ymd else f'{ver // 100}-{ver % 100:02d}'
    json.dump({'type': 'FeatureCollection', 'asof': asof, 'src': '內政部國土測繪中心 https://data.gov.tw/dataset/73232', 'features': out},
              open('roads_main.geojson', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(f'官方 {n1} 條、{sum(g.length for g in L) / 1000:.0f} 公里；官方未收錄的主要道路 {n2} 條；圖資日期 {asof}')


if __name__ == '__main__':
    main(sys.argv[1])
