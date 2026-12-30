#!/usr/bin/env node
/* 產生 cloud/worker.js：把聊天（chat/worker.js）和網站（cloud/site.js）合成單一檔案，貼進 Cloudflare Worker 就能用。
   其中一邊改過之後執行一次：node cloud/build.js（test_cloud.js 會檢查是否一致） */
const fs = require('fs'), path = require('path');
const chat = fs.readFileSync(path.join(__dirname, '../chat/worker.js'), 'utf8').replace(/^\/\*[\s\S]*?\*\/\n/, '').replace(/export default \{[\s\S]*$/, '').replace(/^export (async )?function/gm, '$1function').replace(/^const same = .*\n/m, '');
const out = `/* 自動產生，請勿直接修改：由 cloud/build.js 合併 chat/worker.js 與 cloud/site.js。設定步驟見 cloud/README.md */\n${chat}\n${fs.readFileSync(path.join(__dirname, 'site.js'), 'utf8')}`;
if(require.main === module) fs.writeFileSync(path.join(__dirname, 'worker.js'), out);
module.exports = out;
