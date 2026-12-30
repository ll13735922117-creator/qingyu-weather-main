# 晴屿天气 · 和风天气缓存服务

GitHub Pages 只能托管静态页面，不能保存密钥，也不能让所有访客共用一份缓存。这个目录是单独部署的小型服务：浏览器只请求这里，和风天气凭据只放在服务器环境变量里。

本仓库的这次改动**不会**自动部署该服务，也**不会**改 DNS 或线上站点。

## 龙龙需要准备的凭据

到 [和风天气开发者控制台](https://console.qweather.com/) 注册或登录（不要在本仓库提交任何密钥），然后提供：

1. **API Host**：控制台 → 设置。形如 `xxxx.yy.qweatherapi.com`，不要带 `https://`。
2. 下面两种认证方式**只选一种**：
   - **API KEY**：控制台 → 项目 → 添加凭据 → API KEY。填到环境变量 `QWEATHER_API_KEY`。
   - **JWT（更推荐）**：本地生成 Ed25519 密钥，把公钥上传到项目凭据，然后提供：
     - `QWEATHER_PRIVATE_KEY`：PKCS#8 私钥全文
     - `QWEATHER_KID`：凭据 ID
     - `QWEATHER_ISS`：开发者 ID（以 Q 开头）
     - `QWEATHER_SUB`：项目 ID

可选：

- `MONTHLY_REQUEST_CAP`：每月向上游发出的请求上限，默认 `45000`。和风天气当前公开价目里，天气预报 / GeoAPI 等基础服务每月前 5 万次为 0 元。默认上限留在免费额度内。超过后服务只返回仍有效的共享缓存，不再请求和风天气。
- `WEATHER_STATE_PATH`：缓存和月计数的落盘路径。不设则只放在进程内存里，重启后清空。
- `ALLOWED_ORIGINS`：允许的网站来源，默认 `https://qingyutianqi.com,https://www.qingyutianqi.com`。
- `PORT`：监听端口。服务绑定 `0.0.0.0`。

不要购买节省计划或其他付费套餐，除非龙龙自己决定。

## 本地运行

```bash
cd weather-api
QWEATHER_API_HOST=你的API_HOST \
QWEATHER_API_KEY=你的API_KEY \
PORT=8787 \
node server.js
```

然后把站点根目录的 `weather-config.js` 设为：

```js
window.QINGYU_WEATHER_API = "http://127.0.0.1:8787";
```

接口：

- `GET /health`
- `GET /v1/forecast?latitude=31.23&longitude=121.47&timezone=Asia/Shanghai`
- `GET /v1/geo/search?name=上海&count=8`

同一地点的缓存由所有访客共用。只有有人打开该地点、并且缓存过期时，才会请求和风天气。热门地点约 15 分钟刷新一次，较少访问的地点约 3 小时刷新一次。一次完整刷新会计 3 次上游请求（实时、逐小时、每日）。

## 上线前还要做的事

1. 把本服务部署到能跑 Node 的主机，并写入上面的环境变量。
2. 确认 `GET /health` 返回 `ok: true`。
3. 把 `weather-config.js` 改成该服务的公开 HTTPS 地址。
4. 再合并并发布静态站点。

页面展示的是和风天气预报，经字段映射、单位换算和取整，**不是**当地气象局的原始预报。页面需保留“和风天气 / QWeather”以及接口返回的归因链接。

## 测试

```bash
cd weather-api
npm test
```
