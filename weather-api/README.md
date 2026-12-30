# 晴屿天气的和风天气服务

`weather-api` 要单独运行。GitHub Pages 只负责静态页面。仓库根目录的 `weather-config.js` 默认留空，未接通后端时请保留主站现有版本。

## 服务器配置

使用单个 Node.js 22 或 24 LTS 进程，配备可写的持久卷及 HTTPS 入口。服务无第三方运行时依赖，在此目录运行 `npm start`。将下面的变量设在服务器的环境变量或密钥管理器中，避免把任何私钥、令牌、API KEY 放进 Git、前端或日志。

| 环境变量 | 设置方式 |
| --- | --- |
| `QWEATHER_API_HOST` | [控制台](https://console.qweather.com/)分配的 API Host，填写域名 |
| `QWEATHER_KID` | JWT 凭据 ID |
| `QWEATHER_ISS` | 开发者 ID |
| `QWEATHER_SUB` | 项目 ID |
| `QWEATHER_PRIVATE_KEY` | 服务器私有的 Ed25519 PKCS#8 PEM，可保留换行或用 `\n`，仅将公钥上传给和风天气 |
| `WEATHER_STATE_PATH` | 生产指定持久卷内的绝对文件路径，默认 `weather-api/.state/usage.json` |
| `MONTHLY_REQUEST_CAP` | 默认 45000，设为 0 时停止新上游请求 |
| `ALLOWED_ORIGINS` | 默认允许 `https://qingyutianqi.com` 和 `https://www.qingyutianqi.com`，用逗号分隔完整来源 |
| `PORT` | 默认 8787，经 HTTPS 反向代理提供服务 |

优先使用[和风天气 JWT 认证](https://dev.qweather.com/docs/configuration/authentication/)。仅在完全没有配置 JWT 时才考虑服务器变量 `QWEATHER_API_KEY`。兼容模式额外限制每天 1000 次。JWT 配置不完整或解析失败会停止上游请求。禁止为联调购买套餐或开通付费主机。

## 共享缓存与用量

- 天气请求以经纬度各两位小数和地点时区为键。只在有人查看且缓存缺失、超时或当地跨日时联络上游，没有定时预热。相同请求并发时共享一次刷新。手动刷新只会跳过浏览器缓存。
- 按过去 24 小时内的服务访问次数决定有效期。少于 8 次为 180 分钟，8 至 29 次为 40 分钟，30 次起为 15 分钟。只保留最近 30 次访问时间，热度随成功刷新落盘，重启时可能少计其后的访问。服务最多保存 1024 份预报。
- 每次刷新预扣 3 次额度，分别请求[实况](https://dev.qweather.com/docs/api/weather/weather-current/)、[逐小时](https://dev.qweather.com/docs/api/weather/weather-hourly-forecast/)和[逐日](https://dev.qweather.com/docs/api/weather/weather-daily-forecast/)。用户主动联网补查地名时扣 1 次。失败也计入。月、日边界按 UTC+8。受[缓存指引](https://dev.qweather.com/docs/best-practices/cache/)约束，地名补查只合并并发请求，不保存搜索结果列表。
- 达到上限或刷新失败时，仅可返回当地同日且不足 3 小时的有效缓存。无可用缓存时，额度不足返回 429。超过时效的实况由对应时段的逐小时预报替代，保留原始预报时间并在页面标注。没有过去小时数据时，图表从可用时段开始。降雪按水量毫米显示。
- 用量文件与并列的 `.cache/` 目录需位于持久卷，重启、更新和备份均须保留。需要清除天气缓存时，停机后仅清理后缀为 `.cache` 的缓存目录，再启动服务。用量文件损坏或遗失需先恢复。多实例不共享内存锁，禁止水平扩容或多进程并行运行。用量限制只覆盖此服务，不能涵盖同账号其他应用的调用。
- 反向代理应限制请求速率，并保留 Origin 请求头。CORS 能限制浏览器来源，不能代替对服务端调用的限流。

## 检查和发布

1. 在此目录运行 `npm test`。装有 Playwright 与 Chromium 的开发机还可执行 `node test/browser-smoke.cjs`。两者均使用合成数据，本地浏览器测试会阻止对外请求。
2. 将此目录部署到已获准使用的 Node 主机，配置服务器变量和持久卷。仅将公开 HTTPS 服务地址填入根目录 `weather-config.js`。检查 `GET /health` 的 `ok`、认证模式、用量和上限。健康检查只验证本地配置，不能证明和风授权有效。
3. 用真实凭据在服务端验证 `GET /v1/forecast?latitude=31.23&longitude=121.47&timezone=Asia%2FShanghai`。核对时间、温度、逐小时、七日、归因。重复请求应命中缓存且不增加上游计数。需要时通过 `GET /v1/geo/search?name=上海&count=8` 验证地名补查。
4. 在预览环境把前端来源临时加入服务允许列表。用未注入模拟数据的浏览器分别检查首页、`/go/`、`/m/`，确认真实天气、逐小时、七日和[归因信息](https://dev.qweather.com/docs/terms/attribution/)显示正常。检查地标、雨雪、“我的城市”和搜索。复核页面没有发出直连和风或旧供应商的请求，完成后移除预览来源。
5. 上述条件全部满足后才可发布主站。后续变更配置或静态脚本时，同步更新三个 HTML 和 `sw.js` 中的版本号，避免沿用旧离线缓存。
