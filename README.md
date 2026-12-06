# 采购单管理工具 v2.8.0 · GitHub Pages 网页版

纯前端静态网页版采购单/出库单管理工具：直接运行在浏览器内（`sql.js` WebAssembly SQLite + SheetJS `.xlsx`），零后端服务器成本，与桌面端（Python `v2.8.0` / 原生 WPF 轻量版）**100% 共用同一套 `purchase_orders_*.db.gz` 云端备份格式**。

## 部署到 GitHub Pages（仅需 3 步）

1. 在 GitHub 新建一个专门用于托管网页的仓库（例如 `purchase-order-web`；源码不含任何 Token 或业务数据，设为 Public 即可免费开启 GitHub Pages）。
2. 将本目录全部文件（含 `index.html`、`app.js`、`db.js`、`excel.js`、`cloud.js`、`md5.js`、`styles.css`、`app_icon.png`、`vendor/`）推送到该仓库 `main` 分支。
3. 打开仓库 **Settings → Pages → Source** 选择 **Deploy from a branch** → 分支 `main` / `/ (root)` → 保存，等待约 1 分钟即可通过 `https://<你的用户名>.github.io/purchase-order-web/` 访问。

> 本地直接预览也可运行：`python -m http.server 8080` 后浏览器访问 `http://localhost:8080`（注意：不要直接 `file://` 双击打开，因为浏览器禁止从 `file://` 加载 `sql-wasm.wasm`）。

## 安全与协同使用建议

- **业务数据存放在单独的「私有仓库」**：网页仓库只放前端代码；在网页右上角「⚙️ GitHub 设置」填写你的 **Private 私有备份仓库**（`用户名/仓库名`）和 Fine-grained PAT（仅授予该私有仓库 `Contents: Read and write` 权限）。
- **Token 仅存本地浏览器**：Token 仅写入当前浏览器 `localStorage`，切勿在公共电脑保存，也绝不要把 Token 写进代码里。
- **避免并发覆盖**：建议「打开网页 → 先从云端拉取最新快照 → 查询/编辑/建单 → 推送新快照回云端 → 桌面端再恢复」。若编辑期间云端有更新的文件，网页推送前会自动弹出提醒。
