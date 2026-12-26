# LINE 問答設定

`worker.js` 是現成的程式（由 `ask.js` 與 `webhook.js` 合併，和網頁右上角「問 FORMOSA」同一套回答）。照下面做一次即可，約需一個 LINE 官方帳號和一個 Cloudflare 免費帳號。

密鑰與權杖只填在 Cloudflare 的設定頁，不要放進 GitHub，也不要貼到任何對話。

## 一、LINE 官方帳號
1. 到 LINE 官方帳號管理後台（manager.line.biz）建立一個**新的**官方帳號。不要用 weather-bot 那個：一個帳號只能設一個 Webhook 網址，共用會讓原本的功能失效。
2. 在該帳號的「設定」裡啟用 Messaging API，選一個服務提供者（provider）。選定後不能更改。
3. 同一個後台，把「加入好友的歡迎訊息」與「自動回應訊息」關閉。
4. 到 LINE Developers Console（developers.line.biz/console）打開這個頻道，先記住兩個值在哪裡：
   - Basic settings 分頁的 **Channel secret**
   - Messaging API 分頁的 **Channel access token**（按 Issue 產生）

## 二、Cloudflare Worker
1. 登入 Cloudflare，進入 Workers & Pages → Create application → Create Worker（Hello World 範例），名稱例如 `formosa-line`，按 Deploy。
2. 按 Edit code，把範例全部刪掉，貼上 `worker.js` 的全部內容，再按 Deploy。
3. 到 Settings → Variables and Secrets 新增四項：

   | 名稱 | 類型 | 內容 |
   |---|---|---|
   | `LINE_SECRET` | Secret | Channel secret |
   | `LINE_TOKEN` | Secret | Channel access token |
   | `SITE` | Text | `https://chiao-ntu.github.io/rainfall-monitor/` |
   | `ALLOW` | Text | 先留空 |

4. 記下 Worker 的網址（結尾是 `workers.dev`）。

## 三、接起來
1. 回到 LINE Developers Console 的 Messaging API 分頁，Webhook URL 填 Worker 網址 → Verify 出現 Success → 打開 Use webhook。
2. 用手機加這個帳號為好友，隨便傳一句話。它會回「尚未開放」和一串代碼。
3. 把代碼填進 Cloudflare 的 `ALLOW`，多個用逗號分隔。之後只有名單內的人或群組問得到內容。

## 群組
要先在官方帳號後台允許加入群組。在群組裡用「問 南澳明天」或直接 @ 這個帳號才會回答，平常聊天不會插話。群組有自己的代碼，要另外加進 `ALLOW`。

## 之後
- 改名或換網址：只改 `SITE`。
- `ask.js` 有更新時：執行 `node line/build.js`，再把新的 `worker.js` 貼一次。資料本身會自動更新，不用動。
- 只用「回覆」，不主動推播，不計入 LINE 每月訊息則數。
