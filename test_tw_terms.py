#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""使用者看得到的文字一律用臺灣用語（2026-12-26）。只查頁面與程式輸出的字串，不查註解。執行：python3 test_tw_terms.py"""
import ast
import glob
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
#  不該出現的用法 → 臺灣用法
BAD = {'反映': '反應（回應、變化）或直接寫「呈現、代表」', '網絡': '網路', '信息': '資訊、訊息', '視頻': '影片', '默認': '預設', '激活': '啟用', '優化': '最佳化、改善', '反饋': '回饋',
       '軟件': '軟體', '硬件': '硬體', '服務器': '伺服器', '屏幕': '螢幕', '鼠標': '滑鼠', '點擊': '點選', '打印': '列印', '登錄': '登入', '界面': '介面', '用戶': '使用者', '鏈接': '連結',
       '加載': '載入', '緩存': '快取', '內存': '記憶體', '硬盤': '硬碟', '文件夾': '資料夾', '字符': '字元', '字節': '位元組', '調用': '呼叫', '調試': '除錯', '拖拽': '拖曳', '窗口': '視窗', '彈窗': '彈出視窗',
       '圖標': '圖示', '實時': '即時', '智能': '智慧', '泥石流': '土石流', '山體滑坡': '山崩', '應急': '緊急應變', '氣象局': '氣象署', '短臨': '即時', '集合預報': '系集預報', '場景': '情境', '範式': '典範',
       '量級': '等級、規模', '移動端': '行動裝置', '客戶端': '用戶端', '線下': '實體', '短信': '簡訊', '郵箱': '信箱', '閾值': '門檻值', '閥值': '門檻值', '概率': '機率', '置信': '信賴', '可視化': '視覺化',
       '熱力圖': '熱區圖', '柱狀圖': '長條圖', '餅圖': '圓餅圖', '散點圖': '散布圖', '坐標': '座標', '走勢': '趨勢', '隱患': '潛在風險', '占比': '比例', '站點': '測站', '落地': '落實', '賦能': '協助'}
SKIP = re.compile(r'圖標題|圓餅圖|系集成員|-backup|index\.public')      # 切字造成的誤判


def page(p):
    s = open(p, encoding='utf-8').read()
    s = re.sub(r'<!--.*?-->|/\*.*?\*/', lambda m: '\n' * m[0].count('\n'), s, flags=re.S)
    for i, x in enumerate(s.split('\n'), 1):
        if len(x) < 20000:
            yield i, re.sub(r'(^|[\s;{})])//.*$', r'\1', x)


def code(p):
    t = ast.parse(open(p, encoding='utf-8').read())
    doc = {id(n.body[0].value) for n in ast.walk(t) if isinstance(n, (ast.Module, ast.FunctionDef, ast.ClassDef)) and n.body and isinstance(n.body[0], ast.Expr)}
    for n in ast.walk(t):
        if isinstance(n, ast.Constant) and isinstance(n.value, str) and id(n) not in doc:
            yield n.lineno, n.value


bad = []
F = [p for p in glob.glob(os.path.join(HERE, '*.html')) + [os.path.join(HERE, x) for x in ('ask.js', 'line/webhook.js')] + glob.glob(os.path.join(HERE, '*.py')) if not re.search(r'backup|index\.public|/(test|probe|audit)_', p)]
for p in F:
    for i, x in (code if p.endswith('.py') else page)(p):
        x = SKIP.sub('', x)
        for w, tw in BAD.items():
            if w in x:
                k = x.index(w)
                bad.append(f'{os.path.basename(p)} 第 {i} 行：「…{x[max(0, k - 10):k + 12].strip()}…」→ {tw}')
print('\n'.join('  !!  ' + b for b in bad) or f'  OK  {len(F)} 個檔案都用臺灣用語')
sys.exit(1 if bad else 0)
