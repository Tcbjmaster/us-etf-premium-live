# ETF 溢价雷达：独立服务器部署

本文件说明 Node.js 服务器版的部署。GitHub Pages 归档版见同目录的 README.md。原托管地址在部分访问环境出现平台拦截；独立部署同时覆盖页面、图表、归档数据和 `/api/` 行情服务。服务器版从同一域名提供运行资源，访问者无需登录 ChatGPT。实际网络可达性需在目标网络验证。

## 准备托管位置

需要一台可运行 Node.js 22.13 或更新版本的 Linux 服务器，以及你控制的域名和 HTTPS 证书。无需安装 npm 依赖；前端已编译，服务端只使用 Node 内置模块。腾讯云、阿里云的普通云服务器均可按下列方式部署。

使用腾讯云中国大陆资源提供网站服务前，应完成相应 ICP 备案；已在其他服务商备案的域名还应确认接入备案要求。腾讯云官方说明：[备案云资源](https://cloud.tencent.com/document/product/243/18908)。香港服务器不适用该大陆备案条件，但跨境访问效果仍须实测，不能仅凭地区名称保证直连质量。

服务器需能访问腾讯财经及东方财富公开数据接口；恐慌指数模块还需访问Cboe、FRED、Yahoo Finance对应公开数据接口。访问者通过本站同域API获取数据。数据源可能延迟或暂时失败，页面会保留有日期标记的真实归档，不会把模拟数据当成实时行情。

## 本版功能

首页默认进入12只纳指ETF的四个决策工作区：换仓决策、换仓验证、新钱购买、矿源循环。原有纳指与标普共16只基金的全市场曲线、导入导出、自选及页面内溢价提示继续保留。

决策台的绝对溢价、相对偏离、100点中位结构项、弹性项和换仓超额均可用曲线查看；历史分档收益、购买信号、回归事件和矿源资格由随包数据重算。`source/docs/decision-parity.md` 说明各项功能与计算口径。

新增“恐慌指数与回测”：VIX/标普500、VXN/纳斯达克100对照图，四项带来源时间的报价，视频思路对应的上涨速度、降温和底部抬高读数，以及可编辑规则的历史回测。VIX配对近30年，VXN配对从2001年开始，不补造早期数据。`source/docs/volatility-methodology.md`记录来源和算法；默认进入`/#volatility`可直达本模块。

其中“四指数同图对比”将VIX、VXN、标普500和纳斯达克100叠加在同一图表，支持独立勾选各条曲线、共同基期100/原始点位双轴切换及独立时间缩放。

## 启动：任选一种

将整个包解压到 `/opt/etf-radar`，确保 `server.mjs` 与 `public/`、`server/` 同级。

### Docker Compose

在解压目录执行：

```bash
docker compose up -d --build
curl --fail http://127.0.0.1:8080/healthz
docker compose logs --tail=50
```

镜像默认使用 `node:22-alpine`。若服务器无法拉取 Docker Hub，请在你的云服务商配置可用镜像仓库，或导入已下载的可信 Node 22 镜像，再用 `NODE_IMAGE=你的镜像地址 docker compose up -d --build`。包内没有运行时 npm 下载步骤。

服务启动时会同步两个指数的日度滚动 PE、日度远期 PE 及长期滚动 PE，此后每周二至周六北京时间 09:30 自动采集，即使没有访客也会运行。可保存的新观测按日期并入各自口径的历史记录。来源暂时中断时保留上次有效数值和原始日期。Docker Compose 将这些归档保存在 `valuation-data` 命名卷中，应用文件仍然只读。备份或迁移服务时应一并保留该卷。下方的 systemd 配置使用 `/var/lib/etf-radar` 保存相同归档。

### Node 与 systemd

先确认 `node --version` 满足要求，使用普通服务账号，不要以 root 运行程序。以下假定该账号名为 `etf-radar`，Node 路径为 `/usr/bin/node`；按实际安装路径修改。

```ini
# /etc/systemd/system/etf-radar.service
[Unit]
Description=ETF Premium Radar
After=network-online.target
Wants=network-online.target

[Service]
User=etf-radar
Group=etf-radar
WorkingDirectory=/opt/etf-radar
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=8080
Environment=VALUATION_DATA_DIR=/var/lib/etf-radar
StateDirectory=etf-radar
ExecStart=/usr/bin/node /opt/etf-radar/server.mjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now etf-radar
curl --fail http://127.0.0.1:8080/healthz
```

## 域名与 HTTPS

把域名 DNS 指向服务器公网地址，将 `nginx.conf.example` 中的 `etf.example.com` 和证书路径替换成真实值，加入 Nginx 配置，执行 `nginx -t` 成功后重载。示例域名是占位符，不能直接当成成品网址。公网开放 80/443；8080 保持仅本机可访问。页面与行情 API 都通过同一个 HTTPS 域名提供，避免页面能开而数据接口仍被旧域名阻断。

## 上线验收

以下项目**需在最终服务器和中国大陆普通网络完成，制作本包不代表已通过**：

- 关闭 VPN、系统代理及浏览器代理，在电脑和手机分别打开新域名。
- 至少覆盖电信、联通、移动网络，检查首页、图表资源和行情 API 均可加载。
- 切换四个决策工作区，修改换仓日期与成本，检查结果随输入改变；再检查纳指/标普全市场曲线、时间范围及基金选择。
- 点击刷新，核对实际行情时间与净值日期；接口失败时应显示归档/延迟提示，不应把旧日期标为实时。
- 打开“恐慌指数与回测”，切换两组指数和三种图表模式；比较两组30年选项的实际历史起点，修改回测阈值和成本并检查结果，确认VXN日收盘标签及四项报价时间分别可见。
- 通过最终域名检查 `/healthz`、`/api/market`、`/api/history?market=nasdaq&days=800` 和 `/api/decision-history?market=nasdaq&days=800`。后两个接口分别为同日净值和上一可用净值口径；健康检查成功仅说明进程可用，不代表上游行情必然可用。
- 同时检查`/api/volatility`、`/api/volatility?view=quotes`和`/data/volatility.json`。报价自动刷新与交易所逐笔实时服务不同；日线完成后才用于回测。上游不可用时应保留原始日期。

- 访问 `/#valuation`，切换标普500与纳斯达克100，在“每日最新”中核对滚动与远期市盈率各自的观测日，并在“月度历史”核对长期样本区间和历史回看。两组本地估值通过 `/api/valuation?symbol=SPX` 和 `/api/valuation?symbol=NDX` 刷新。历史远期曲线直接向来源方取数，外部访问失败时同域的 `/api/valuation-summary` 仍可提供有日期的历史统计。

迁移验收通过后再把新 HTTPS 网址发给访问者。服务器账号、证书私钥和 API 密钥只在托管平台或服务器中配置，不要粘贴到聊天里。

## 修改与重新打包

`source/` 保留本版本使用的页面、图表、计算方法、数据采集模块和构建脚本。只有需要修改程序时才执行以下命令；运行已经编译好的版本无需执行。

```bash
cd source
npm install
npm run build
```

新部署目录为 `source/outputs/etf-radar-portable/`，将其中内容替换服务器的应用目录后重启服务。`release-info.json` 记录本包构建时间与归档数据覆盖范围，`SHA256SUMS` 可用于检查文件完整性。
