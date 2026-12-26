#!/usr/bin/env node
/* 產生 line/worker.js：把 ask.js（問答引擎，與網頁同一份）和 LINE 收發程式合成單一檔案，貼進 Cloudflare Worker 就能用。
   ask.js 改過之後執行一次：node line/build.js（test_line_worker.js 會檢查兩邊是否一致） */
const fs = require('fs'), path = require('path'), R = path.join(__dirname, '..');
const eng = fs.readFileSync(path.join(R, 'ask.js'), 'utf8').replace(/\nif\(typeof module[^\n]*\n?$/, '\n');
const out = `/* 自動產生，請勿直接修改：由 line/build.js 合併 ask.js 與 line/webhook.js */\n${eng}\n${fs.readFileSync(path.join(__dirname, 'webhook.js'), 'utf8')}`;
if(require.main === module) fs.writeFileSync(path.join(__dirname, 'worker.js'), out);
module.exports = out;
