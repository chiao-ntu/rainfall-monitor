# 建物資料的來源與授權

`bld/*.bin`、`bld/town.json` 由 `bld_pack.py` 產生，供「影響建物」與 3D 檢視使用。`bld/list/*.bin` 是影響範圍內每一棟的清單。

- 建物輪廓與高度：3D-GloBFP（Che et al. 2024, Earth System Science Data 16, 5357），CC BY 4.0
- 補漏的輪廓、高度與建物部件：© OpenStreetMap contributors，ODbL 1.0
- 淹水深度：經濟部水利署第三代淹水潛勢圖；影響範圍：農業部農村發展及水土保持署（政府資料開放授權條款第 1 版）

因為含有 OpenStreetMap 的衍生資料，`bld/*.bin`、`bld/list/*.bin` 與從網頁下載的清單依 ODbL 1.0 提供：可以使用與再散布，但要標示來源，改作後的資料庫也要用相同條款分享。

高度是 2020 年由衛星影像推估，原文誤差約 1.9–14.6 公尺，不適合量測單一棟建物。
