# 緩步跑開放時間

把康文署各區運動場的「緩步跑開放時間」整理成一頁：可以按日期時間查邊度開，也可以按地區看月曆。

資料頁：<https://www.lcsd.gov.hk/clpss/tc/webApp/Facility/District.do?ftid=38>

每個場地頁面有未來兩個月的 Excel。格子裡的代號（A、L、B、M 等）每個場地自己定義，程式會讀該檔的圖例說明，再分成：

- 可跑
- 只開部分線道（外圍線道、草地保養、草地被預訂）
- 可跑，但場內同時有其他活動
- 關閉（團體包場、緩跑徑關閉、場地關閉）

中西區、油尖旺區在康文署頁面沒有運動場。灣仔運動場、長洲運動場、元朗大球場這次沒有上載 Excel。

## 開啟

```powershell
cd jogging-hours
node server.mjs
```

瀏覽器打開 <http://localhost:4173>。頁面右上方的「更新時間表」會重新下載各區 Excel，完成後自動重新載入。需要 Node.js 20 或更新的版本。

## 更新時間表

```powershell
node scripts/refresh.mjs
node scripts/build-hours.mjs
```

第一個指令重新下載各區頁面和 Excel。第二個指令把表格讀成 `public/hours.json`。

## 每 6 小時更新

`.github/workflows/refresh-jogging-hours.yml` 會在公開 repository 的預設 branch 上自動執行。GitHub 用 UTC，對應香港時間大約是 02:17、08:17、14:17、20:17。只有 `public/hours.json` 有變才會 commit。

把 `jogging-hours` push 到 GitHub 後，到 Actions 頁面確認 workflow 已啟用。也可以用 Run workflow 手動跑一次。公開網站沒有本機 server，「更新時間表」按鈕會隱藏。
