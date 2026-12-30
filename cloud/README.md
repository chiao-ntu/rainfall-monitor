# 搬到 Cloudflare：登入後才看得到網站，聊天一起開

一支 Worker 同時負責兩件事：
- **網站**：要先用 email 收驗證碼登入，名單以外的人打不開，搜尋引擎也收不到。
- **聊天**：登入過就能直接聊，不用再輸入通行碼。

運算（抓資料、算預報）仍然在 GitHub Actions，不受影響。做到第 4 步，原本的網址都還能用，不滿意隨時可以停。

金鑰、權杖只填在 Cloudflare 的設定頁，不要放進 GitHub，也不要貼到任何對話。

## 先做這四步（免費方案即可，約 20 分鐘）

1. **建立 Worker**：Workers & Pages → Create → Worker，名稱例如 `formosa` → Deploy → Edit code → 刪掉範例，貼上這個資料夾 `worker.js` 的全部內容 → Deploy。
   這時打開網址會看到「這個網站要先登入」，代表保護有作用。
2. **開啟登入**：進這個 Worker 的 Access 分頁 → Protect this Worker behind Access → 範圍選 **All traffic** → Apply Access。第一次會先請你啟用 Zero Trust（免費，50 人以內）。
   再到 Zero Trust → Access → Applications → 剛才那一個 → Policies，把允許的對象改成 **Emails**，填上你和信任的人的信箱；登入方式用 One-time PIN（寄驗證碼到信箱）。
3. **開啟聊天**：Worker 的 Settings → Bindings → Add → Workers AI，變數名稱填 `AI`。不想開聊天就跳過。
4. **試用**：用自己的信箱登入看一遍，再用無痕視窗、不在名單上的信箱試一次，確認進不來。

## 確定要用之後

5. **關掉公開網址**：GitHub 儲存庫 → Settings → Pages → 停用。之後只剩 Cloudflare 這個入口。
   儲存庫還是公開的，知道網址的人仍看得到程式與資料。要完全保密，還要做第 6 步。
6. **儲存庫改成私有**：
   - 先建一把權杖：GitHub → Settings → Developer settings → Fine-grained tokens，只選這個儲存庫，權限只給 Contents: Read-only，填進 Worker 的 Secret，名稱 `GH_TOKEN`。
   - 再決定排程在哪裡跑。私有儲存庫的 GitHub Actions 每月免費約 2,000 分鐘，FORMOSA 每 10 分鐘跑一次，遠遠不夠。用一臺 24 小時開著的電腦當執行器（self-hosted runner）不計費；要用 GitHub 的主機就要付費。
   - 這一步沒有決定好之前不要改私有，否則排程會停。

## 這樣擋掉什麼

| 情況 | 做法 |
|---|---|
| 不認識的人打開網站、搜尋引擎收錄 | 沒有登入，請求到不了網站 |
| 有人大量連線想癱瘓網站 | 由 Cloudflare 的防護先擋 |
| 有人想看程式碼、排程、測試檔 | Worker 只提供網頁用得到的檔案 |
| 忘了開 Access | 全部拒絕，不會變成公開 |
| 有人借用聊天額度 | 只接受登入者從網站本身提問，每人十分鐘 30 句 |

權杖外洩時：到 GitHub 把那一把刪掉重建即可，它只能讀、不能改。
