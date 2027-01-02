"""用字檢查：FORMOSA 只轉述官方發布的內容、提供提醒，不發布警戒、不下命令。
掃網頁、對話、兵推文件、LINE、推播會顯示的文字（註解不算）。官方自己的名稱與文件標題另外列在 OK。"""
import io, re, sys, tokenize

FILES = ['index.html', 'ask.js', 'ahead.js', 'air.js', 'capacity.py', 'cases.js', 'cwa_win.js', 'drill.js', 'effect.js', 'exdoc.js', 'exercise.js', 'exits.js', 'feats.js', 'figs.js', 'flood_live.js', 'flow.js', 'gauge.js', 'impact.js', 'layout.js',
         'models.js', 'nlsc3d.js', 'bldtip.js', 'fx.js', 'warn_obs.js', 'places.js', 'push.js', 'rain.js', 'route.js', 'scene.js', 'short.js', 'sources.js', 'view3d.js', 'water3d.js', 'windmap.js', 'verify.html', 'line/webhook.js', 'line/README.md', 'chat/worker.js', 'ask/know.json']
BAD = [  # (規則, 為什麼)
    (r'行動(較)?不便|撐不住|撐不到|收不下|收得下|待不住|留在樓上|沒有樓上|哪一面山坡|容易淹水的地方', '口語，改用災害管理、氣象、水土保持的專業用詞（脆弱度較高的地區與場所、避難弱勢族群、垂直避難、收容量能、整備量能、迎風坡、易淹水地區）'),
    (r'(請|應|要|須|必須|立即|馬上|儘速|盡速|儘快|盡快|趕快|趕緊|立刻)[^，。；、\n]{0,8}(撤離|疏散|離開|撤出)', '下命令'), (r'(撤離|疏散)(命令|指示)(?!由)', '命令'), (r'(不要|禁止|不得|不可)(前往|進入|靠近|外出|出門|開車)', '下命令'),
    (r'(FORMOSA|我們?|本系統|系統|本團隊)[^，。；\n]{0,8}(發布|發出|發送|升級|解除)[^，。；\n]{0,6}(警戒|警報|特報|警告)', '自己發布警戒'), (r'(?<!公路局)(?<!道路)(?<!水利署)(?<!水保署)(?<!氣象署)(警戒|警報)(通知|推播|訊息推送)', '把提醒說成警戒'),
    (r'(ETR2%?|雨量)[^，。；\n]{0,6}(紅色|黃色)警戒(?!是|由|門檻)', '用自己的數值稱警戒'), (r'先離開(?!危險)|快離開|別去|別出門', '下命令'), (r'(淹水|水災)[^，。；\n]{0,12}(要|需要?)收容\s*[約\d]', '水災寫成收容人數')]
OK = ['水災危險潛勢地區疏散撤離標準作業程序', '疏散避難由', '疏散撤離由', '勸告或強制', '是否疏散', '撤離與否']
#  官方機關說的話（防災知識引用官方文件，每一則都附出處）與緊急求救：不在此限
SKIP = {'ask/know.json': r'.', 'chat/worker.js': r'不替任何人決定', 'ask.js': r'SOS\.test|馬上打 119|夠不夠\|'}


def strip(name, s):
    if name.endswith('.py'):
        out = []
        for t in tokenize.generate_tokens(io.StringIO(s).readline):
            if t.type == tokenize.STRING and not t.line.strip().startswith(('"""', "'''")) and '\n' not in t.string:
                out.append((t.start[0], t.string))
        return out
    s = re.sub(r'<!--.*?-->|/\*.*?\*/', lambda m: '\n' * m.group().count('\n'), s, flags=re.S)
    return [(i, re.sub(r'(^|[\s;{}),])//.*$', r'\1', l)) for i, l in enumerate(s.split('\n'), 1)]


def scan(files=FILES):
    hit = []
    for f in files:
        try:
            with open(f, encoding='utf-8') as h:
                s = h.read()
        except FileNotFoundError:
            continue
        for i, l in strip(f, s):
            if f in SKIP and re.search(SKIP[f], l):
                continue
            for r, why in BAD:
                for m in re.finditer(r, l):
                    c = l[max(0, m.start() - 14):m.end() + 14]
                    if not any(o in l[max(0, m.start() - 30):m.end() + 30] for o in OK):
                        hit.append((f, i, why, c))
    return hit


if __name__ == '__main__':
    H = scan(sys.argv[1:] or FILES)
    for f, i, why, c in H:
        print(f'  ✗ {f}:{i} {why}：{c}')
    #  檢查規則本身有沒有在運作
    import os, tempfile
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, 'a.js')
        with open(p, 'w', encoding='utf-8') as h:
            h.write("const a = '請立即撤離到安全處所';\n// 註解：請撤離\nconst b = 'FORMOSA 發布大雨警戒';\nconst c = '水災需要收容 300 人';\nconst d = '水保署發布土石流紅色警戒';\nconst e = '行動較不便的地方';\n")
        n = [x[1] for x in scan([p])]
    good = n == [1, 3, 4, 6]
    print(('  ✓ ' if good else '  ✗ ') + '規則抓得到、也不誤抓' + ('' if good else str(n)))
    print('用字檢查：' + ('通過' if not H and good else f'{len(H)} 處要改'))
    sys.exit(bool(H) or not good)
