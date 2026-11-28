# 拾年 ChronoAlbum

- 应用 ID：`chronoalbum`（发布后不变）
- 应用内版本：1.0.0，由 `package.json` 维护；manifest 不写 version，市场编号由顶箭分配。
- 运行环境：顶箭内置 Electron，Windows / macOS；不部署到服务器，不监听网络端口。
- 数据：SQLite（内置 `node:sqlite`），全部持久化与 Electron 运行数据都位于 `TOPARROW_DATA_DIR`。
- 元数据：本地打包的 exifr 7.1.3（MIT）及只读 MP4/MOV 容器解析。
- 界面：原生 HTML/CSS/JS，中英切换；以白色为主、浅灰侧栏与克制蓝色强调的亮色界面，统一 SVG 线框图标与分层筛选工具栏；系统字体，无远程资源。

## 启动链路

`manifest.json` 的 `runtime.type` 为 `electron`、`entry.main` 为应用根 `.`；顶箭启动 Electron 后，由根目录 `package.json` 的 `main: main.js` 加载主进程。`main.js` 直接使用 Electron 的 `app`、`BrowserWindow`、`dialog`、`ipcMain` 等 API，并拒绝被普通 Node 进程启动。后台 Worker 使用 Node 内置模块是 Electron 架构的一部分，应用不提供 Node HTTP 服务。

顶箭的类型探测依赖 `package.json` 中的 `dependencies` / `devDependencies` / `optionalDependencies` 是否声明 `electron`，不会仅凭入口代码导入 Electron 判定。本项目在 `devDependencies` 明确声明实际使用的 Electron 43.6.0；平台启动时仍使用顶箭内置运行时，不需要 npm install，也不打包 Electron 二进制。白名单打包脚本会检查该声明，防止再次被误判为 Node。

## 目录结构

- `main.js`：Electron 生命周期、安全 IPC、本地媒体协议、缩略图队列、系统打开及来源选择。
- `app/context-menu.cjs`：根据媒体在线状态与相簿归属生成双语右键菜单动作。
- `ui/interactions.js`：可拖动侧栏、只读媒体变换、可键盘操作的应用内右键菜单。
- `app/preload.cjs`：沙箱中的窄接口桥接，不向界面开放 Node。
- `app/cache-files.cjs`：版本化缩略图路径与旧缓存兼容。
- `app/worker.cjs`：数据库 RPC、扫描调度和缓存淘汰。
- `app/store.cjs`：数据库迁移、索引、相簿关系、检索、分页和统计。
- `app/summary.sql`：相簿物化成员、时间分桶统计与更新触发器。
- `app/scanner.cjs`：递归只读扫描、文件身份、增量元数据和中断保护。
- `ui/`：相簿首页、编辑、虚拟图库、时间轴、媒体浏览、来源及设置；独立沙箱照片／视频解码页。
- `lang/strings.js`：集中维护中英文界面文字。
- `assets/icon.svg` / `icon.png`：原创可编辑标志及正式 512×512 PNG 图标。
- `vendor/exifr/`：固定版本解析器与原始许可。
- `scripts/`：本地集成测试、模拟百万索引基准、图标渲染与白名单 ZIP 打包工具。
- `tests/`：索引与原始文件安全回归。
- `README.md`：用户操作与格式限制。

## 功能模块

1. 相簿：名称、简介、封面，多来源绑定；同一来源可用于多个相簿。
2. 媒体库：共享实际文件索引，重叠目录去重；原始文件不复制、不移动、不修改。
3. 检索：相簿内／全局、文件名、日期范围、种类、格式和来源组合检索；名称和时间排序。
4. 浏览：年月日时间范围，受限分页与虚拟滚动，照片／视频滚轮缩放、拖动、90° 旋转、水平／垂直翻转、适应窗口、原始尺寸和还原；保留视频播放。
5. 收藏与封面：收藏全局共享，封面属于相簿。
6. 来源：后台扫描、取消、任务历史、离线保护、重新定位。
7. 交互：侧栏分隔线拖动并记忆宽度，双击还原；图库与查看器右键提供文件定位、系统打开、路径复制、收藏及相簿封面操作。
8. 缓存：JPEG 缩略图与预览，默认 4GB，容量配置、淘汰及手动清空。

详细模型与约束见 `media_architecture.md`，验证范围与性能见 `../testcase/1.0.0-validation.md`。
