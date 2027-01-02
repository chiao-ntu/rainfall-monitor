# 登入才看得到、資料不公開，也不需要自己的電腦

分兩段做。第一段做完就有登入保護；第二段讓程式和資料也不公開，由免費的雲端主機接手排程。
兩段都可以隨時退回原本的樣子。

金鑰、權杖只填在 Cloudflare 或 GitHub 的設定頁，不要放進檔案，也不要貼到任何對話。

## 建議的順序：兩段一起做

只做登入、儲存庫還公開著，別人一樣下載得到全部東西，意義不大。所以一次做到底：

1. 準備主機（第二段的 1–5）。這時什麼都還沒改變，排程照常在 GitHub 跑。
2. 建好 Cloudflare 的入口，自己先登入看過（第一段的 1–4）。
3. 儲存庫改成私有、排程交給主機、網站改讀私有資料（第二段的 6–10）。免費帳號的 GitHub Pages 只支援公開儲存庫，舊網址在這一步失效，所以入口要先備妥。

---

## 每一步做完，外人還抓得到什麼

| | 現在 | 做完第一段 | 做完第二段 |
|---|---|---|---|
| 打開網站看圖 | 可以 | 要在名單上、收得到驗證碼 | 同左 |
| 直接讀網站的資料檔 | 可以 | 不行 | 不行 |
| 從 GitHub 下載全部程式與資料 | 可以 | **還是可以** | 不行 |
| 看排程紀錄 | 可以 | 還是可以 | 不行 |
| 登入的人存下自己看得到的內容 | — | 擋不住，但整批下載會被擋、表格上寫著是誰匯出的 | 同左 |

網站不必整個搬到 Cloudflare：程式、資料、排程都留在原地，只是換一個要登入的大門。

## 還沒設定以前，先做這幾件（各一分鐘）

- 儲存庫首頁右上 About 的齒輪 → 把說明文字與網址清空。別人在 GitHub 搜尋「臺灣降雨」就不會直接找到。
- 刪掉用不到的舊檔：`index-backup.html`、`index.public.html`、`fetch_rainfall-backup.py`、`fetch_qpesums_hourly-backup.py`、`formosa_tests.tar.gz`，以及檔名 `tests_`、`tools_tests_` 開頭的壓縮檔。
- GitHub 帳號開兩步驟驗證：Settings → Password and authentication。
- 每個月留一份在自己的硬碟：儲存庫首頁綠色的 Code → Download ZIP（約 400 MB）。帳號出事或資料被改壞時救得回來。

---

## 第一段：登入才能看網站（免費，約 20 分鐘）

1. **建立 Worker**：Cloudflare → Workers & Pages → Create → Worker，名稱例如 `formosa` → Deploy → Edit code → 刪掉範例，貼上這個資料夾 `worker.js` 的全部內容 → Deploy。
   這時打開網址會看到「這個網站要先登入」，代表保護有作用。
2. **開啟登入**：這個 Worker 的 Access 分頁 → Protect this Worker behind Access → 範圍選 **All traffic** → Apply Access。第一次會請你啟用 Zero Trust（免費，50 人以內）。
   再到 Zero Trust → Access → Applications → 剛才那一個 → Policies，允許的對象改成 **Emails**，填你和信任的人的信箱；登入方式用 One-time PIN（寄驗證碼到信箱）。
3. **開啟聊天**：Worker 的 Settings → Bindings → Add → Workers AI，變數名稱填 `AI`。不想開就跳過。
4. **試用**：用自己的信箱登入看一遍；再用無痕視窗、不在名單上的信箱試一次，確認進不來。
5. **關掉公開網址**：GitHub 儲存庫 → Settings → Pages → 停用。之後只剩 Cloudflare 這個入口。

做到這裡，不認識的人打不開網站。但儲存庫還是公開的，知道網址的人仍看得到程式與資料，要做第二段才會完全關起來。

---

## 第二段：程式和資料也不公開

儲存庫一改成私有，GitHub 代管主機每月只有 2,000 分鐘免費，FORMOSA 每 10 分鐘跑一次，不夠用。
接在自己的主機上跑不算在這個額度裡。主機用甲骨文雲端的永久免費方案（2 核心、12 GB 記憶體、200 GB 硬碟，24 小時開著），不需要自己的電腦。

### 準備主機（約 40 分鐘，只做一次）

1. **申請**：cloud.oracle.com → Free Tier。要手機號碼和信用卡驗證身分，不升級付費方案就不會扣款。主要區域（Home Region）選東京或首爾，之後不能改。
2. **開一臺主機**：Compute → Instances → Create。映像檔選 **Ubuntu 24.04**，規格選 **Ampere → VM.Standard.A1.Flex**，2 OCPU、12 GB（2026 年 6 月起免費上限就是這樣，超過會被停機）；Advanced options 勾 **Require an authorization header**；下載它給的私密金鑰（.key），收好。
   出現 Out of capacity 是那個區域暫時沒有空的主機，隔幾小時再試。
3. **連進去**：主機頁面右上的 Cloud Shell 可以在瀏覽器裡操作，不必在電腦裝東西。上傳剛才的 .key，輸入
   `chmod 600 你的金鑰.key && ssh -i 你的金鑰.key ubuntu@主機的公開 IP`
4. **安裝**：把這個資料夾的 `host.sh` 傳上去，輸入
   `sudo bash host.sh https://github.com/你的帳號/rainfall-monitor`
   照畫面提示貼兩樣東西：GitHub 給的執行器登錄碼，以及把它印出來的一行加到 Deploy keys。
5. **把門關上**：主機的網路 → Security List → Ingress Rules，刪掉 22 埠那一條（來源 0.0.0.0/0）。執行器只會主動連出去，不需要對外的門；之後要進主機時再加回來，用完刪掉。

### 切換（約 15 分鐘，照順序做）

6. **上傳排程檔**：GitHub 儲存庫打開 `.github/workflows` 這個資料夾 → Add file → Upload files → 把這裡 `workflows` 資料夾的 5 個檔拖進去。這一步還不會改變任何事。
7. **停用用不到的排程**：Actions → 「發布公開版（程式碼）」「發布到公開 repo」→ 右上 ⋯ → Disable workflow。
8. **改成私有**：Settings → 最下面 Change visibility → Private。
   一定要先改私有再做下一步：公開的儲存庫接自己的主機，別人送來的程式有機會在主機上執行。
9. **交給主機跑**：Settings → Secrets and variables → Actions → Variables → New variable，名稱 `RUNNER`，值 `formosa`。下一輪就會在主機上跑。
   想退回 GitHub 的主機，把這個變數刪掉就好。
10. **讓網站讀得到私有的資料**：GitHub → Settings → Developer settings → Fine-grained tokens，只選這個儲存庫，權限只給 Contents: Read-only；填進 Worker 的 Secret，名稱 `GH_TOKEN`。重新整理網站，有資料就完成。

### 甲骨文如果被入侵，會損失什麼

主機上只放程式、政府公開資料和算出來的結果，沒有個資、帳號密碼、付款資料。

| 主機上有的 | 外流的影響 | 做法 |
|---|---|---|
| 程式與分析結果 | 別人看得到內容 | 擋不掉的風險，和放在 GitHub 一樣；著作權聲明在 LICENSE |
| 排程執行時用到的金鑰（氣象署等） | 別人可以用你的額度查資料 | 只在執行的那幾分鐘存在；到原機關重發一把，填回 GitHub Secrets |
| 備份用的 Deploy key | 讀得到儲存庫，不能改 | 到 GitHub 刪掉重建 |
| 執行器登錄 | 可能冒充主機接工作 | GitHub → Settings → Actions → Runners 移除，主機重裝 |

主機整臺不見也沒關係：`host.sh` 可以在任何一臺 Ubuntu 主機重裝，約 40 分鐘，包括你自己的電腦。

### 為什麼不用另一個公開的儲存庫代跑

公開儲存庫的 GitHub 主機不限分鐘數，所以網路上有人另外開一個公開儲存庫，專門替私有的那個跑排程。
GitHub 的條款不允許代管主機做和那個儲存庫的專案無關的事，情節重大可以停用帳號。FORMOSA 的全部資料都在這個帳號裡，不值得冒這個險。

---

## 這樣擋掉什麼

| 情況 | 做法 |
|---|---|
| 不認識的人打開網站、搜尋引擎收錄 | 沒有登入，請求到不了網站 |
| 忘了開 Access | 全部拒絕，不會變成公開 |
| 有人看程式碼、排程、歷年觀測與預報存檔 | 網站不提供這些檔案；第二段之後儲存庫也看不到 |
| 登入的人整批下載 | 同一個人十分鐘內讀取過多會被擋下 |
| 匯出的表格流出去 | 最後一列寫著誰、什麼時候匯出 |
| 別的網站把 FORMOSA 的資料嵌進去用 | 瀏覽器會拒絕 |
| 大量連線癱瘓網站 | 由 Cloudflare 的防護先擋 |
| 有人借用聊天額度 | 只接受登入者從網站提問，每人十分鐘 30 句 |
| 資料被改壞、被刪掉、GitHub 帳號出事 | 主機上每天留一份完整備份，被覆寫的版本也在 |
| 傳輸途中被偷看 | 全程 HTTPS；GitHub、Cloudflare、甲骨文存放時也都加密 |

## 擋不住的

- **已經登入的人**可以截圖、抄數字。名單只放信得過的人，不再合作時從 Policies 移除。
- **改成私有以前**已經被別人下載走的，收不回來。
- 在網頁裡放一組密碼的做法不算保護：密碼和資料都會先送到對方的瀏覽器，懂的人看得到。所以登入一定要在網站前面做。

## 帳號本身

GitHub、Cloudflare、甲骨文、收驗證碼的信箱，四個都要開兩步驟驗證。帳號被拿走，前面的保護就都沒有用。
權杖外洩時，到 GitHub 把那一把刪掉重建即可，它只能讀、不能改。
