/* 晴屿天气前端只访问本站天气缓存服务，不携带和风天气密钥。
   部署 weather-api 后，把下面的空字符串改成该服务的 HTTPS 地址，例如：
   window.QINGYU_WEATHER_API = "https://weather-api.example.com";
   在此之前请不要把这个分支发布到 qingyutianqi.com。 */
window.QINGYU_WEATHER_API = window.QINGYU_WEATHER_API || "";
