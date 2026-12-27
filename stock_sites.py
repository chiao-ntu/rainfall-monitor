#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""縣市公開的物資存放點 → opendata/stock_sites.json（supply_data.py 併入 supply.json）

民生物資的庫存由各縣市登錄在衛福部的管理平臺，沒有全國的開放資料；只有三個縣市自己另外公開清單（2026-12-27 逐一查過年份）：
  嘉義縣  133979  檔名標明 114 年，86 處，有座標、沒有數量                → 採用
  臺中市  84947   71 處，沒有標示年份、沒有數量                            → 不採用
  臺南市  79982   有品項與數量，但最新一份是 110-07-05，另兩份是 109-10-06 與更早沒標日期的，三份的數字差很多 → 不採用
執行  python3 stock_sites.py 放檔案的資料夾   （不看檔名，看欄位判斷；承辦人、管理人的姓名與電話一律不保留，民宅只寫村里）
"""
import csv
import io
import os
import re
import sys

import base_data as B


def norm(s):
    return re.sub(r'\s+', '', str(s or '')).replace('台', '臺').replace('\ufeff', '')


def table(p):
    b = open(p, 'rb').read()
    for enc in ('utf-8-sig', 'cp950', 'big5hkscs'):
        try:
            t = b.decode(enc)
            break
        except UnicodeDecodeError:
            t = b.decode('cp950', 'replace')
    R = list(csv.reader(io.StringIO(t)))
    H = [norm(h) for h in R[0]] if R else []
    return [dict(zip(H, r)) for r in R[1:] if any(r)]


def build(folder):
    """→ [[名稱, 經度, 緯度, 鄉鎮市區]]、座標不在所寫鄉鎮的"""
    import infra_data as I
    T = I.Towns()
    vill = {}
    for v in B.rd('risk_vill.json')['v']:
        vill.setdefault(v['c'] + v['t'], []).append(v['v'])
    out, lost = [], []
    F = [table(os.path.join(folder, f)) for f in sorted(os.listdir(folder)) if f.lower().endswith('.csv')]
    for r in next((R for R in F if R and '物資存放點名稱' in R[0] and '地址(經度)' in R[0]), []):
        n, a = norm(r['物資存放點名稱']), norm(r['地址'])
        tw = next((k for k, _, _ in T.T if k.startswith('嘉義縣' + norm(r['鄉鎮市'])[:2])), '')
        for v in vill.get(tw, []):                                          # 檔案缺字（石硦村、文峯村）以村里名單補回
            if len(v) == 3:
                n = re.sub('^' + v[0] + r'[?？\ufffd]', v[:2], n)
        if re.search('宅|家$', n):
            v = next((v for v in vill.get(tw, []) if v in a or v in n), '')
            n = f'{v}民宅存放點' if v else '民宅存放點'
        n = re.sub(r'\?|？|\ufffd', '', n)
        n = n if n.startswith(tw[3:5]) else tw[3:] + n
        g = T.loc(r['地址(經度)'], r['地址(緯度)'], tw[:3])
        if not g or g[2] != tw and T.at(g[0], g[1], tw) != tw:
            lost.append((tw, n))
        else:
            out.append([n, g[0], g[1], tw])
    return out, lost


if __name__ == '__main__':
    r, lost = build(sys.argv[1])
    B.wr('opendata/stock_sites.json', {'src': '嘉義縣政府（政府資料開放平臺 133979，114 年）', 's': r})
    print(len(r), '處；座標與所寫鄉鎮不符', len(lost), lost)
