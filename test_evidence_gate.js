// 2026-12-25：融合算法移到後端，這支原本檢查的行為改由 test_formosa_product.py 守住
//   （網頁那一側只顯示成品，由 test_product_only.js 守住）。
require('child_process').execFileSync('python3', ['test_formosa_product.py'], {stdio: 'inherit'});
