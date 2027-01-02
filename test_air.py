"""防空避難設施（air_shelter.py）：各縣市公開名冊的欄位寫法都不同，逐一核對讀得到；不該上圖的不上圖。
欄名照政府資料開放平臺登錄的「主要欄位說明」，內容是假的。執行：python3 test_air.py"""
import io, json, os, sys, tempfile, zipfile
import air_shelter as A, base_data as B, infra_data as I
REAL, A.HAND = A.HAND, tempfile.mkdtemp()                       # 儲存庫裡真的有人工下載的檔案，測試時不讀
bad = 0
def ok(c, m):
    global bad; bad += not c; print('✓' if c else '✗', m)
csv = lambda h, *r: ('\n'.join([h, *r]) + '\n').encode('utf-8-sig')
one = lambda raw: A.rows(raw)[0]
LA, LO = '24.677', '121.768'
# 緯經度同一欄、兩欄相反、經緯度欄名寫反（新北）、英文欄名（屏東）、地址拆成很多欄（雲林、彰化、桃園）、TWD97
r = one(csv('類別,電腦編號,村里別,地址,緯經度,地下樓層數,可容納人數,轄管分局,備註', f'大樓,1,a里,宜蘭縣羅東鎮中正路1號,"{LA}, {LO}",2,"1,234",羅東分局,'))
ok(r == {'n': '', 'xy': (121.768, 24.677), 'f': 2, 'q': 1234, 'a': '宜蘭縣羅東鎮中正路1號'}, '緯經度寫在同一欄、人數有逗號')
ok(one(csv('category,number,village,address,latitude,longitude,floor,capacity,unit,note', f'大樓,1,a里,新北市板橋區中山路1號,{LO},{LA},B1,300,板橋分局,'))['xy'] == (121.768, 24.677), '經緯度欄名寫反也放對位置')
r = one(csv('No(編號),Category(類別),BuildingName(大樓名稱),SerialNum(電腦編號),Village(村里別),Address(地址),LatitudeAndLongitude(經緯度),BasementLevelsNum(地下樓層數),Capacity(可容納人數),Jurisdiction(轄管分局),Notes(備註)', f'1,大樓,○○大樓,1,a里,屏東市中正路1號,"{LO},{LA}",1,90,屏東分局,')); ok((r['n'], r['f'], r['q'], r['a']) == ('○○大樓', 1, 90, '屏東市中正路1號'), '英文欄名')
r = one(csv('編號,建築物名稱,縣,鄉鎮市區,村里別,路街,巷,弄,號,附號,緯度,經度,地下避難樓層,防空避難設備面積,容量人數,轄管分局', f'1,○○市場,雲林縣,斗六市,a里,中正路,5,,12,3,{LA},{LO},地下1層,99,120,斗六分局')); ok(r['a'] == '中正路5巷12號之3' and r['q'] == 120 and r['f'] == 1, f'地址拆成好幾欄：{r["a"]}')
r = one(csv('電腦編號,建築物名稱,縣市,鄉鎮市區,村里別,地址(街道名稱),地址(巷),地址(弄),地址(號),地址(附號),緯度,經度,地下避難樓層,容量人數,轄管分局,備註', f'1,○○大樓,彰化縣,彰化市,a里,中山路二段,10,,8,,{LA},{LO},1,77,彰化分局,')); ok(r['a'] == '中山路二段10巷8號' and r['q'] == 77, '彰化的地址欄')
r = one(csv('建築物名稱,轄管分局,地址_縣市別代碼,地址_行政區域代碼,里別,地址_鄰,地址_路,地址_非路,地址_街,地址_段,地址_巷,地址_弄,地址_衖,地址_號,地址_之號,地址_樓,地址_其他,地下樓層數,可容納人數,緯度,經度,備註', f'○○社區,桃園分局,68000,68000010,a里,1,中正路,,,2,,,,15,,,,1,66,{LA},{LO},')); ok(r['a'] == '中正路2段15號', f'桃園的地址欄：{r["a"]}')
r = one(csv('電腦編號,建築物名稱,縣（市）,鄉鎮市區,村里別,地址,緯度,經度,避難樓層,防空避難設備面積,容量,依容納人數分級,轄管分局', f'1,○○國小,澎湖縣,馬公市,a里,中正路1號,{LA},{LO},1,50,88,小型,馬公分局')); ok(r['q'] == 88, '澎湖：分級欄不會被當成人數')
r = one(csv('類別,建築物名稱,電腦編號,里別,座落,緯度,經度,新計算容量,轄管分局', f'大樓,○○,1,a里,新竹市東區光復路1號,{LA},{LO},45,東區分局')); ok(r['q'] == 45 and r['a'].startswith('新竹市'), '新竹市：座落、新計算容量')
ok(one(csv('編號,類別,里別,地址,避難所在之地下樓層數,可容納人數,轄區分局,經度,緯度', f'1,大樓,a里,臺中市西區民權路1號,3,500,第一分局,{LO},{LA}'))['f'] == 3, '臺中：避難所在之地下樓層數')
ok(abs(one(csv('建築物名稱,地址,X坐標,Y坐標,可容納人數', '○○,宜蘭縣羅東鎮1號,326000,2730000,10'))['xy'][0] - 326000) < 1, 'TWD97 先照原值讀進來，位置由 Towns.loc 換算')
r = A.rows(csv('建築物名稱,地址,緯經度,可容納人數,聯絡人,聯絡電話', f'王宅,a路1號,"{LA},{LO}",10,某某,0912345678', f'國民住宅,a路2號,"{LA},{LO}",10,某某,0912345678', f'○○大樓,a路3號,"{LA},{LO}",,某某,0912345678')); ok([x['n'] for x in r] == ['', '國民住宅'] and '0912' not in json.dumps(r), '私人住宅只留地址、不讀聯絡人與電話、沒有人數的不收')
# 空格寫成 N/A（桃園）、只寫類別的名稱、管制設施
r = one(csv('電腦編號,建築物名稱,地址(街道名稱),地址(段),地址(巷),地址(弄),地址(號),地址(附號),緯度,經度,地下避難樓層,容量人數', f'1,公寓,前龍街,N/A,N/A,n/a,11,N/A,{LA},{LO},1,50'))
ok(r['a'] == '前龍街11號' and r['n'] == '', '空格寫成 N/A 的不會跑進地址；「公寓」不當成名稱')
ok([A.name(x) for x in ('私人住宅大樓', '透天住宅', '公寓(無名稱)', '工廠', '湖光國宅公寓', '國立臺灣大學', '復興大樓')] == ['', '', '', '', '湖光國宅公寓', '國立臺灣大學', '復興大樓'], '只寫類別的留地址，真的名稱照留')
ok([r['n'] for r in A.rows(csv('建築物名稱,地址,緯經度,可容納人數', *(f'{x},a路1號,"{LA},{LO}",10' for x in ('某某電廠', '某變電所', '某某監獄', '某營區宿舍', '某大學總變電站'))))] == ['某營區宿舍', '某大學總變電站'], '電廠、變電所、監獄不列')
# 屋主姓名不可以跟著名冊放上去；括號內外分開看
ok([A.name(x) for x in ('王大明', '陳林小美', '王大明住宅大樓', '王大明(透天厝)', '民宅(王大明)', '大樓(王大明)')] == [''] * 6, '名稱欄寫的是屋主姓名，只留地址')
ok([A.name(x) for x in ('某某社區(王大明)', '大樓(某某大樓)', '竹南高中(活動中心)', '某國小（一）', '仁愛醫院', '麥當勞', '高雄女中')] == ['某某社區', '某某大樓', '竹南高中(活動中心)', '某國小（一）', '仁愛醫院', '麥當勞', '高雄女中'], '真的名稱照留')
ok([A.floors(x) for x in ('1.2.3', '1、2', 'B01', '地下2、3層', '地上1層', '53', '', '2.0')] == [3, 2, 1, 3, 0, 0, 0, 2], '地下樓層寫成 1.2.3 是三層，不是一層')
ok([r['n'] for r in A.rows(csv('建築物名稱,地址,緯經度,可容納人數,備考', f'甲國小,a路1號,"{LA},{LO}",10,', f'乙農會,a路2號,"{LA},{LO}",10,不對外開放'))] == ['甲國小'], '寫明不對外開放的不列')
r = one(csv('編號,類別,里別,地址,避難所在之地下樓層數,可容納人數,經度,緯度', f'1,兆豐銀行,甲里,臺中市西區a路1號,1,410,{LO},{LA}')); ok(r['n'] == '兆豐銀行', '沒有名稱欄的（臺中），名稱寫在類別欄')
#  儲存庫裡人工下載的檔案：看得出是哪個縣市，沒有人名、電話
import csv as _c, re as _r
for f in sorted(os.listdir(os.path.join(B.HERE, REAL))) if os.path.isdir(os.path.join(B.HERE, REAL)) else []:
    L = list(_c.DictReader(open(os.path.join(B.HERE, REAL, f), encoding='utf-8-sig')))
    ok(list(L[0]) == ['建築物名稱', '地址', '經度', '緯度', '地下樓層數', '可容納人數'] and len(L) > 300 and all(A.name(x['建築物名稱']) == x['建築物名稱'] for x in L) and not any(_r.search(r'(?<![\d.])0\d{1,2}[- ]?\d{6,8}(?!\d)', x['建築物名稱'] + ' ' + x['地址']) for x in L), f'{f}：{len(L)} 處，沒有人名與電話')
# XLSX、ODS、JSON
def xlsx(R):
    b = io.BytesIO(); z = zipfile.ZipFile(b, 'w'); N = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'.strip('{}')
    z.writestr('xl/worksheets/sheet1.xml', f'<worksheet xmlns="{N}"><sheetData>' + ''.join(f'<row r="{i+1}">' + ''.join(f'<c r="{chr(65+j)}{i+1}" t="inlineStr"><is><t>{v}</t></is></c>' for j, v in enumerate(r) if v != '') + '</row>' for i, r in enumerate(R)) + '</sheetData></worksheet>'); z.close(); return b.getvalue()
r = A.rows(xlsx([['臺東縣防空疏散避難設施'], ['電腦編號', '建築物名稱', '鄉鎮市區', '村里別', '地址', '緯度', '經度', '避難樓層', '容量(人)', '轄管分局'], ['1', '', '臺東市', 'a里', '中正路1號', LA, LO, '1', '321', '臺東分局']])); ok(len(r) == 1 and r[0]['q'] == 321 and r[0]['n'] == '', 'XLSX：前面有標題列、中間有空格子')
def ods(R):
    b = io.BytesIO(); z = zipfile.ZipFile(b, 'w'); T, X = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'urn:oasis:names:tc:opendocument:xmlns:text:1.0'
    z.writestr('content.xml', f'<d xmlns:t="{T}" xmlns:x="{X}"><t:table>' + ''.join('<t:table-row>' + ''.join(f'<t:table-cell><x:p>{v}</x:p></t:table-cell>' if v else '<t:table-cell t:number-columns-repeated="1"/>' for v in r) + '<t:table-cell t:number-columns-repeated="16000"/></t:table-row>' for r in R) + '</t:table></d>'); z.close(); return b.getvalue()
r = A.rows(ods([['類別', '電腦編號', '村里別', '地址', '緯經度', '地下樓層數', '可容納人數'], ['大樓', '1', '', '基隆市仁愛區愛一路1號', f'{LA},{LO}', '1', '55']])); ok(len(r) == 1 and r[0]['q'] == 55, 'ODS：空格子與整排的空白欄')
ok(one(json.dumps({'result': {'records': [{'類別': '大樓', '地址': 'a路1號', '緯經度': f'{LA},{LO}', '可容納人數': 7}]}}).encode())['q'] == 7, 'JSON')
try: A.rows(b'<html><body>error</body></html>'); ok(False, '網頁')
except ValueError: ok(True, '拿到錯誤網頁時不當成資料')
# 整個流程：檔案清單型（嘉義縣）、位置不在該縣市、管制區、檔案壞掉時留著舊的、到期才更新、一輪最多幾個來源
T0 = A.now().replace(microsecond=0); H = '建築物名稱,電腦編號,村里別,地址,緯經度,地下樓層數,可容納人數,轄管分局\n'
L = [f'大樓{i},{i},a里,宜蘭縣羅東鎮{i}號,"{24.67 + i * .001:.4f}, 121.768",1,100,羅東分局\n' for i in range(12)] + ['外縣市,99,a里,宜蘭縣,"22.63, 120.30",1,50,x\n', '沒座標,98,a里,宜蘭縣,,1,50,x\n']
D = {'151608': (H + ''.join(L)).encode('utf-8-sig'), '161583': (H + '○○電子公司,1,a里,臺南市新市區1號,"23.0977,120.2890",1,900,x\n南科實驗中學,2,a里,臺南市新市區2號,"23.1071,120.2907",1,800,x\n').encode('utf-8-sig'),
     '122729': '編號,檔案名稱,資源網址\n1,a,https://x.example/a.csv\n'.encode('utf-8-sig')}
def get(u):
    if '/rest/dataset/' in u: d = u.split('/')[-1]; return json.dumps({'result': {'distribution': [{'resourceDownloadUrl': 'x://' + d, 'resourceFormat': 'CSV'}] if d in D else []}}).encode()
    if u.endswith('a.csv'): return (H + '太保市公所,1,a里,嘉義縣太保市1號,"23.4592,120.3318",1,70,x\n民雄鄉公所,2,a里,嘉義縣民雄鄉1號,"23.5516,120.4286",1,71,x\n').encode('utf-8-sig')
    return D[u[4:]]
tmp = tempfile.mkdtemp(); real = B.wr, B.rd; mem = {}
B.wr = lambda n, d: mem.__setitem__(n, json.loads(json.dumps(d))); B.rd = lambda n: mem[n] if n in mem else (_ for _ in ()).throw(FileNotFoundError()) if n.startswith('ask/air/') else real[1](n)
import contextlib
with contextlib.redirect_stdout(io.StringIO()): A.main(get=get, only={'151608', '161583', '122729'}, t=T0)
X = mem['ask/air/index.json']; s = X['src']['151608']; ok((s['n'], s['nogeo'], s['bad']) == (12, 1, 1), '不在該縣市的、沒有座標的只計數，不上圖')
ok([r[0] for r in mem[f"ask/air/{X['c']['臺南市'][0]}"]['s']] == ['南科實驗中學'], '科學園區廠房裡的不列，學校列')
ok(X['c']['嘉義縣'][1] == 2, '資料集裡放的是檔案清單時，再往下抓')
ok('臺南市新市區' not in X['t'] and X['c']['臺南市'][3] == '' and X['t']['宜蘭縣羅東鎮'][0] >= 10 and 20 < X['t']['宜蘭縣羅東鎮'][3] < 100, '縣市名冊沒到的不統計；到了的算出涵蓋比例')
ok(all(len(r) == 10 and (r[7] == 0 or len(r[7]) == 15) for r in mem[f"ask/air/{X['c']['宜蘭縣'][0]}"]['s']), '每一處都有淹水門檻')
ok(A.main(get=get, only={'151608'}, t=T0 + A.timedelta(days=3)) is False, '沒有到期就不重抓')
D['151608'] = (H + L[0]).encode('utf-8-sig')
with contextlib.redirect_stdout(io.StringIO()): A.main(get=get, only={'151608'}, t=T0 + A.timedelta(days=26))
X = mem['ask/air/index.json']; ok(X['src']['151608']['n'] == 12 and 'err' in X['src']['151608'] and X['c']['宜蘭縣'][1] == 12, '新檔只剩一筆時視為壞掉，留著上一次的')
ok(A.main(get=get, only={'151608'}, t=T0 + A.timedelta(days=26, hours=2)) is False and A.due(X['src']['151608'], T0 + A.timedelta(days=26, hours=13), False), '失敗的 12 小時後再試')
# 讀檔規則改過：舊資料留著，重讀到新的才換
mem['ask/air/index.json']['src']['151608'].update(v=1); mem['ask/air/index.json']['src']['151608'].pop('err', None); n0 = mem['ask/air/index.json']['c']['宜蘭縣'][1]; D['151608'] = (H + ''.join(L)).encode('utf-8-sig')
with contextlib.redirect_stdout(io.StringIO()): A.main(get=get, only={'161583'}, t=T0 + A.timedelta(days=27))
ok(mem['ask/air/index.json']['c']['宜蘭縣'][1] == n0, '還沒重讀的縣市，舊資料照用')
with contextlib.redirect_stdout(io.StringIO()): A.main(get=get, only={'151608'}, t=T0 + A.timedelta(days=27, hours=1))
ok(mem['ask/air/index.json']['src']['151608']['v'] == A.READ, '讀檔規則改過的，不必等 25 天就重讀')
# 人工下載的檔案：照座標認縣市、只採用一次、聯絡人與電話不留
hd = tempfile.mkdtemp(); os.makedirs(hd + '/air'); raw = hd + '/raw.csv'
open(raw, 'wb').write(csv('建築物名稱,地址,緯經度,可容納人數,聯絡人,聯絡電話', *(f'基隆某國小{i},基隆市仁愛區{i}號,"25.128{i},121.741",10,某某,0912345678' for i in range(5))))
with contextlib.redirect_stdout(io.StringIO()): A.tidy(raw, hd + '/air/a.csv')
ok('09123' not in open(hd + '/air/a.csv', encoding='utf-8-sig').read() and '某某' not in open(hd + '/air/a.csv', encoding='utf-8-sig').read(), '整理過的檔案沒有聯絡人、電話')
import shutil
A.HAND, keep = hd + '/air', A.HAND                    # os.path.join 遇到絕對路徑就用絕對路徑
with contextlib.redirect_stdout(io.StringIO()): A.main(get=get, only={'x'}, t=T0 + A.timedelta(days=28))
X = mem['ask/air/index.json']; ok(X['src']['167234']['n'] == 5 and X['c']['基隆市'][1] == 5 and 'err' not in X['src']['167234'], '人工下載的基隆市名冊採用了')
ok(A.main(get=get, only={'x'}, t=T0 + A.timedelta(days=28, hours=2)) is False, '同一份檔案只採用一次')
A.HAND = keep; shutil.rmtree(hd)
n = []; mem.pop('ask/air/index.json')
with contextlib.redirect_stdout(io.StringIO()): A.main(get=lambda u: (n.append(u), get(u))[1], t=T0)
ok(len({u for u in n if '/rest/dataset/' in u}) <= A.STEP + len(A.SPARE), f'一輪最多 {A.STEP} 個來源')
B.wr, B.rd = real
ok({c for _, c in A.SRC.values() if c} == set(B.rd('ask/index.json')) - {'金門縣'}, '22 個縣市除了沒有公開的金門縣都有來源')
print('全部通過' if not bad else f'{bad} 項失敗'); sys.exit(bool(bad))
