# 桃園污水管地圖

一張給一般民眾看的地圖，回答三件事：

- **今天哪裡在挖污水管？** 會標出現在是否在施工時段、有沒有縮減車道
- **我家門口有沒有污水管？** 依已完工的管線圖資算出最近距離
- **我家在不在可接管公告區？**

網站：https://irk656522.github.io/taoyuan-sewer-map/

## 資料來源

都來自[桃園市下水道雲端智慧管理系統（民眾版）](https://sewergis.tycg.gov.tw/Map/PeopleMap)網站自己使用的 API（不是正式的開放資料，以後可能改版）：

| 檔案 | API | 更新 |
|---|---|---|
| `data/construction.geojson` | `GET SewerLayer/GetTodayConsData` | 每天 06/12/18 點 |
| `data/history/YYYY-MM-DD.json`、`data/cases.json` | 同上，每天留一份 | 同上 |
| `data/pipes.geojson` | `POST SewageSewer/GetCompletionSewerLayerDataInBounds`、`GetBOTCompletionSewerLayerDataInBounds`（市府 + 桃園／埔頂／中壢 BOT） | 每週一 |
| `data/areas.geojson` | `POST SewageSewer/GetSewageExpectedAnnouncementAreaData` | 每週一 |

抓資料：`node scripts/fetch.mjs construction|areas|pipes|all`（Node 18+，不用裝套件）。
測試：`node test/lib.test.mjs`

## 架構

- 純靜態網站（`index.html`、`app.js`、`lib.js`），MapLibre GL + 國土測繪中心電子地圖，放在 GitHub Pages
- `.github/workflows/update-data.yml` 定時抓資料、提交到 `data/`
- 地址查詢用 OpenStreetMap Nominatim（台灣門牌常查不到，會退到路名）

## 之後可以做

- 用 data.gov.tw「桃園市道路挖掘資訊」補上未來的施工（預告）
- 「挖了又挖」：用 `data/cases.json` 統計同一條路被挖幾次
- 訂閱路段，開工時推播通知
- 各區管線長度、公告區的變化趨勢
