#!/usr/bin/env node
/* 產生 cloud/workflows/*.yml：排程檔的「在哪裡跑」改成看儲存庫的設定。
   沒有設定 RUNNER 這個變數時，和現在一樣用 GitHub 的主機；設成 formosa 就改用自己的雲端主機（cloud/host.sh）。上傳之後隨時可以切換，不必再改檔案。
   排程檔改過之後執行一次：node cloud/workflows.js（test_cloud.js 會檢查是否一致） */
const fs = require('fs'), path = require('path'), src = path.join(__dirname, '../.github/workflows'), out = path.join(__dirname, 'workflows');
const LIST = ['update_qpesums', 'update_rainfall', 'probe_latency', 'fetch_opendata', 'build_offline'], make = n=>{ const s = fs.readFileSync(path.join(src, n + '.yml'), 'utf8'), r = s.replace(/^(\s*runs-on:) ubuntu-latest\s*$/gm, "$1 ${{ vars.RUNNER || 'ubuntu-latest' }}"); if(r === s) throw new Error(n + '：找不到 runs-on'); return r; };
if(require.main === module){ fs.mkdirSync(out, {recursive:true}); for(const n of LIST) fs.writeFileSync(path.join(out, n + '.yml'), make(n)); }
module.exports = {LIST, make};
