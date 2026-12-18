# ETF 溢价雷达 · GitHub 版本

纳指 ETF 换仓与购买决策、溢价曲线、VIX/VXN 与美股指数对照、市盈率历史与分位参考。

- GitHub Pages 入口：https://tcbjmaster.github.io/us-etf-premium-live/etf-radar/
- 完整项目：https://github.com/Tcbjmaster/us-etf-premium-live/tree/main/etf-radar
- 原仓库首页继续保留，本项目位于独立的 `etf-radar/` 目录。

网页使用 GitHub Pages 发布，后台由本仓库的 GitHub Actions 定时采集。上传代码、自动采集成功、Pages 发布成功、在中国大陆普通网络访问成功，是需要分别确认的状态。

## 网页可以做什么

1. 纳指 ETF 的换仓决策、换仓验证、新钱购买、矿源循环。
2. 纳指与标普 ETF 的溢价率、相对偏离、结构性偏离、弹性偏离、两基金价差曲线。
3. VIX、VXN、标普500、纳斯达克100四线同图，独立显示开关、时间缩放、基期归一化与双轴。
4. 恐慌指数规则的历史回测，显示实际历史覆盖、交易费用、收益与回撤。
5. 两指数的滚动与远期市盈率、历史中位数、百分位及按数据日期生成的仓位参考。
6. 自选基金、CSV 导入导出、浏览器内计算和交互。

## GitHub Pages 与完整服务器版

| 项目 | GitHub Pages 网页 | Node.js 服务器版 |
| --- | --- | --- |
| 入口 | 本目录的 `index.html` | `npm start` 后由 `public/` 提供网页 |
| 数据 | Actions 定时更新本目录 `data/`，再发布到 Pages | 同域 `/api/` 请求行情源，并在失败时保留真实归档 |
| 点击刷新 | 检查最近发布的数据，不会立即触发后台采集 | 请求服务器刷新，受数据源和缓存限制 |
| 图表、比较、回测 | 浏览器内执行 | 浏览器内执行 |
| 后台采集与持久保存 | Actions 执行，真实观测提交到仓库 | Node 进程执行，并保存到持久目录 |
| 访客登录 | 无需登录 GitHub 或 ChatGPT | 无需登录 GitHub 或 ChatGPT |

**Pages 版采用定时快照，并非秒级行情。** 工作流计划在每小时第7、22、37、52分钟运行。GitHub 调度、上游数据源及 Pages 发布均可能延迟，不能保证严格每15分钟得到新值。页面可见时默认每60秒检查已发布的数据。

后台按以下层次工作：

- ETF 价格及四指数报价：每轮尝试采集。闭市时、源端没有新报价或仅提供日收盘的指数，数值不一定改变。
- ETF 历史收盘价/净值、指数日线、日度 PE：首次初始化后，每天北京时间09:30之后补采；失败保留旧记录及实际日期。PE 不会因为网页每分钟检查就产生新的盈利预测数据。
- 受展示许可限制的长期远期 PE 原始序列：仍只在浏览器按需加载，不写入公共仓库。

网页顶部“数据更新状态”分别列出采集时间、来源观测时间及失败信息。`data/update-status.json` 是当前采集状态记录；`release-info.json` 是代码构建时的打包记录，两者用途不同。任何失败都不能用新的抓取时间替代旧行情日期。

在仓库的 [Actions 页面](https://github.com/Tcbjmaster/us-etf-premium-live/actions) 可查看每轮采集和发布是否成功。工作流推送数据后显式请求 Pages 构建，并核对实际构建的提交；仅成功写入仓库不算网页发布成功。

本地手动采集（无需安装 npm 依赖）：

```sh
node source/scripts/collect-pages-data.mjs --mode=auto
```

`--mode=quotes` 仅采集报价；`--mode=daily` 同时补采历史与估值。GitHub 工作流还提供手动运行入口。长期无仓库活动时，GitHub 可能停用定时任务；发生时网页会显示采集延后，需在 Actions 中重新启用。

GitHub 官方说明 Pages 是静态托管服务，不能直接运行本项目的 Node 服务端：
https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages

Pages 域名在中国大陆各网络的可达性需实际测试，本项目不承诺所有运营商、所有电脑均能访问。

## 首次发布归档的实际日期

以下为2026-12-08首次发布时的起始归档，不代表当前日期。后续自动采集的最新范围以网页来源日期及 `data/update-status.json` 为准。

| 数据 | 本次包内的有效观测范围或最近日期 |
| --- | --- |
| ETF 行情快照 | 2026-12-08；披露净值日为 2026-12-07 |
| VIX、标普500、纳斯达克100报价 | 2026-12-08，具体时间以页面为准 |
| VXN 报价 | 2026-12-07 日收盘，非盘中实时 |
| 四指数日线 | 至 2026-12-07 |
| ETF 同日价格/净值历史 | 至 2026-11-30 |
| ETF 决策历史 | 至 2026-12-01 |
| 两指数日度滚动 PE | 至 2026-12-02 |
| 两指数日度远期 PE | 至 2026-12-01 |

没有成功刷新的数据保留原观测日期，不补造中间日期。VXN 从2001年开始，不能提供不存在的30年真实历史。

### 远期 PE 长期曲线

受来源展示许可限制的长期远期 PE 数据只在浏览器中按需加载，不写入服务器归档或 GitHub。来源无法访问时，页面提供已有的同站 SVG 归档图与统计摘要。日度远期 PE、长期滚动 PE和长期远期终端序列采用各自明确的来源口径，不能互相替代。

## 在自己的服务器运行完整版

需要 Node.js 22.13 或更新版本。已提供编译后的前端与服务端模块，运行时无需安装 npm 依赖。

```sh
cd etf-radar
npm start
```

默认监听8080端口。也可使用 Docker Compose：

```sh
docker compose up -d --build
```

生产环境的域名、HTTPS、持久数据与启动说明见 [服务器部署说明](README.zh-CN.md)。运行服务器的网络必须能够访问相应的金融数据来源；页面可打开不等于上游行情一定可获取。

## 修改网页与重新构建

完整可编辑源码在 `source/`。使用 Node.js 22.13 或更新版本：

```sh
cd source
npm install
npm run build:pages
```

Pages 成品生成在 `source/outputs/pages/`。将其中 `index.html`、`assets/`、`data/`、`favicon.svg` 和 `.nojekyll` 更新到本目录，再提交 GitHub。更新时同时移除旧的 Pages `assets/`，保留 `public/`、`server/`、`source/` 与文档。

完整 Node 版重新构建：

```sh
cd source
npm run build
```

成品位于 `source/outputs/etf-radar-portable/`，含完整运行文件及可重建源码。不要把生成的 `node_modules/`、`outputs/`、本地 `state/`、环境变量或凭据提交到 GitHub。

## 目录说明

| 路径 | 用途 |
| --- | --- |
| `index.html`、`assets/`、`data/` | GitHub Pages 网页与定时快照 |
| `server.mjs`、`server/` | 完整版同域 Node API |
| `public/` | 完整 Node 版的网页及归档 |
| `source/` | React、图表、计算、采集和构建源码 |
| 仓库根目录 `.github/workflows/` | 定时采集、提交快照并请求 Pages 发布 |
| `Dockerfile`、`compose.yaml` | 容器部署 |
| `nginx.conf.example` | 域名与 HTTPS 配置示例 |
| `THIRD_PARTY_NOTICES.md` | 第三方软件许可证声明 |
| `SHA256SUMS` | 文件完整性校验 |

## 数据与计算说明

详细口径见 [换仓决策说明](source/docs/decision-parity.md) 与 [恐慌指数回测说明](source/docs/volatility-methodology.md)。数据源有延迟与失败风险；历史净值公告可得时间不完整，不能将这些事后历史比较称为无前视偏差的可执行收益保证。
