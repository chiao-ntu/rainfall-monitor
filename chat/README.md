# FORMOSA 說：開啟自由聊天（選用）

不設定也能用：系統資料、防災知識、帶不帶傘、適不適合出門，這些都不需要外部服務。
要能聊任何話題，才需要下面這一步。約 10 分鐘，一個 Cloudflare 免費帳號就可以。

通行碼與金鑰只填在 Cloudflare 的設定頁，不要放進 GitHub，也不要貼到任何對話。

1. 登入 Cloudflare → Workers & Pages → Create → 建立一個 Worker，名稱例如 `formosa-chat`，按 Deploy。
2. 按 Edit code，把範例全部刪掉，貼上這個資料夾裡 `worker.js` 的全部內容，按 Deploy。
3. 到這個 Worker 的 Settings：
   - Bindings → Add → Workers AI，變數名稱填 `AI`。
   - Variables and Secrets → 新增 `CODE`（類型 Secret），自己取一組通行碼。
   - Variables and Secrets → 新增 `SITE`（類型 Text），填 `https://chiao-ntu.github.io`。
4. 複製 Worker 的網址（結尾是 `workers.dev`），填進儲存庫 `ask/chat.json` 的 `"url"`，存檔。
5. 打開 FORMOSA，問一句系統答不出來的話，輸入通行碼一次，之後這台裝置就記得。

費用：Workers AI 每天有免費額度，一般聊天大約可以用到 500 句，超過當天就停，不會自動收費（免費方案）。
想要回答更好，可以另外新增 Secret `ANTHROPIC_API_KEY` 改用 Claude，會依用量計費。

會送出去的內容：你打的那句話、最近幾句對話，以及一段公開的現況摘要（雨量排名、警戒、颱風）。不會送出帳號、位置或任何內部資料；Worker 也不保存對話。

防止亂講數字：模型只能引用現況摘要裡的數字，其他天氣數字會被整句拿掉，改請你直接問地名。
