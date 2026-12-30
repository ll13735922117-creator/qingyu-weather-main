// Optional integration test. Requires Playwright and Chromium. No external API calls.
"use strict";
const { chromium } = require("playwright");
const { createServer } = require("../server");
const { buildFixtures } = require("./fixtures");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const http = require("node:http");
const os = require("node:os");
const assert = require("node:assert/strict");
const time = Date.parse("2026-12-30T04:12:00Z");
const root = path.resolve(__dirname, "../..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "qingyu-smoke-"));
const fixture = buildFixtures(time);
const calls = [];
for (const [row, code, type, value] of [
  [fixture.current, "307", "rain", 4],
  [fixture.hourly.hours[0], "307", "rain", 4],
  [fixture.hourly.hours[1], "402", "snow", 2]
]) {
  row.condition.code = code;
  row.precipitation.type = type;
  row.precipitation.amount.value = value;
}
fixture.daily.metadata.attributions.push("测试数据提供方");
const fetchImpl = async url => {
  const name = new URL(url).pathname.startsWith("/geo/") ? "lookup" : new URL(url).pathname.split("/")[3];
  calls.push(name);
  if (name === "lookup") return Response.json(fixture.geo);
  assert.ok(fixture[name]);
  return Response.json(fixture[name]);
};
const listen = async server => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
};
const site = http.createServer((req, res) => {
  let file = new URL(req.url, "http://localhost").pathname;
  if (file.endsWith("/")) file += "index.html";
  if (!/^\/(?:(?:m\/|go\/)?index\.html|(?:engine|weather-config|weather-client|sw|place-search)\.js|(?:art|atlas)\/[\w-]+\.(?:webp|bin)|[\w-]+\.(?:png|webmanifest|bin))$/.test(file) ||
      !fs.existsSync(root + file)) return res.writeHead(404).end();
  res.setHeader("Content-Type", ({
    ".html":"text/html;charset=utf-8", ".js":"application/javascript;charset=utf-8",
    ".webp":"image/webp", ".png":"image/png", ".webmanifest":"application/manifest+json"
  })[path.extname(file)] || "application/octet-stream");
  fs.createReadStream(root + file).pipe(res);
});

async function run() {
  let browser, api;
  try {
    const origin = await listen(site);
    api = createServer({
      env: {
        QWEATHER_API_HOST: "test.xy.qweatherapi.com", QWEATHER_API_KEY: randomUUID(),
        WEATHER_STATE_PATH: path.join(temp,"usage.json"), ALLOWED_ORIGINS: origin
      }, fetchImpl, now: () => time
    });
    const backend = await listen(api);
    const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
    browser = await chromium.launch({
      executablePath: fs.existsSync(chrome) ? chrome : undefined,
      args: ["--enable-unsafe-swiftshader"]
    });
    for (const route of ["/", "/go/", "/m/"]) {
      const mobile = route === "/m/";
      const context = await browser.newContext({
        viewport: route === "/" ? { width: 1360, height: 880 } : { width: 390, height: 844 },
        locale:"zh-CN", timezoneId:"Asia/Shanghai", serviceWorkers:"block", permissions:[]
      });
      let engines = 0;
      const errors = [];
      await context.addInitScript(url => {
        window.QINGYU_WEATHER_API = url;
        localStorage.setItem("isle.saved", JSON.stringify(["shanghai","beijing"]));
        localStorage.setItem("isle.last", JSON.stringify("shanghai"));
      }, backend);
      const page = await context.newPage();
      page.setDefaultTimeout(16000);
      await page.clock.setFixedTime(time);
      page.on("pageerror", e => errors.push(e.message));
      page.on("response", r => { if (r.url().startsWith(backend) && !r.ok()) errors.push("API " + r.status()); });
      await context.route("**/*", r => {
        const u = new URL(r.request().url());
        if (![origin, backend].includes(u.origin)) {
          errors.push("Unexpected remote request " + u.hostname);
          return r.abort();
        }
        if (u.pathname === "/engine.js") {
          engines++;
          if (route === "/go/" && engines === 1 && !u.searchParams.has("retry")) return r.abort();
          if (route === "/go/" && engines === 2 && u.searchParams.get("retry") !== "1") errors.push("Missing retry marker");
        }
        return r.continue();
      });
      try {
        await page.goto(origin + route + (route === "/" ? "" : "#shanghai"));
        await page.waitForFunction(() => document.querySelector("#week").children.length === 7);
        assert.match(await page.locator(mobile ? "#desc" : "#condition").textContent(), /大雨/);
        assert.match(await page.locator("#weather-attributions").textContent(), /测试数据提供方/);
        assert.match(await page.locator("body").innerText(), /不是当地气象台的原始预报/);
        if (mobile) {
          assert.equal(await page.locator("#hours > div").count(), 24);
        } else {
          await page.waitForSelector("#rotate:visible");
          assert.equal(engines, route === "/go/" ? 2 : 1);
          assert.ok(await page.locator("#island").isVisible());
          assert.ok(await page.locator("#hourTrack .slot").count() >= 24);
          if (route === "/go/") {
            assert.ok(await page.locator("#cards .brief").first().evaluate(el =>
              el.getBoundingClientRect().top > innerHeight));
            assert.equal(await page.locator("#cards .brief").first().textContent(), "更新中");
          }
          await page.locator("#cards .brief").first().scrollIntoViewIfNeeded();
          await page.waitForFunction(() => document.querySelector("#cards .brief")?.textContent.includes("大雨"));
          await page.locator("#cards .unfold").first().click();
          await page.waitForSelector("#peek-beijing button:visible");
          for (const [value, expected] of [[60,"大雪"],[120,"晴"]]) {
            await page.locator("#hour").evaluate((el, n) => {
              el.value = n;
              el.dispatchEvent(new Event("input", {bubbles:true}));
            }, value);
            assert.ok((await page.locator("#condition").textContent()).includes(expected));
          }
          await page.locator("#week button").nth(6).click();
          assert.equal(await page.locator("#hour").getAttribute("max"), "1439");
          await page.locator("#about").click();
          assert.match(await page.locator("#dialog").innerText(), /和风天气 QWeather/);
          await page.locator("#close").click();
          await page.locator("#compareCities").click();
          await page.locator('[data-at="720"]').click();
          assert.equal(await page.locator("#compareList .card").count(), 2);
          await page.locator("#close").click();
          if (route === "/") {
            await page.locator("#city").click();
            await page.locator("#query").fill("上海");
            await page.locator("#online").click();
            await page.waitForSelector("#geo-credit:visible");
            assert.match(await page.locator("#geo-attributions").innerText(), /qweather/);
          } else {
            await page.reload();
            await page.waitForSelector(".place-details #source:visible");
            await page.waitForSelector("#outlook:visible");
            assert.match(await page.locator("#source").innerText(), /缓存天气/);
            const badge = await page.locator("#source").boundingBox();
            const outlook = await page.locator("#outlook").boundingBox();
            assert.ok(badge.y + badge.height <= outlook.y, "cached status must stay above the forecast hint");
            console.log("PASS mobile cached status and weather change hint do not overlap");
          }
        }
        assert.deepEqual(errors, []);
        console.log("PASS", route, mobile ? "24 hours, 7 days" : "3D, rain/snow/clear, cities, 7 days" +
          (route === "/go/" ? ", recovered from first engine failure" : ""));
      } catch (e) {
        console.error(route, errors, (await page.locator("body").innerText()).slice(0,420));
        throw e;
      } finally {
        await context.close();
      }
    }
    assert.equal(calls.filter(s => s !== "lookup").length, 6, "one three-request bundle per city across visitors");
    assert.equal(calls.filter(s => s === "lookup").length, 1);
    console.log("PASS three independent sessions, six simulated weather requests and one explicit city lookup");
    // Even after a production address is added, test a blank configuration.
    const offline = await browser.newContext({ permissions: [] });
    await offline.addInitScript(() => { window.QINGYU_WEATHER_API = ""; });
    const page = await offline.newPage();
    const outgoing = [];
    offline.on("request", r => {
      if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin) outgoing.push(r.url());
    });
    await offline.route("**/*", r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
    await page.goto(origin + "/#shanghai");
    await page.waitForFunction(() => navigator.serviceWorker.controller != null, null, {timeout: 15000});
    const keys = await page.evaluate(async () => {
      const names = await caches.keys();
      const bucket = await caches.open(names.find(name => name.startsWith("qingyu-primary-")));
      return (await bucket.keys()).map(r => new URL(r.url).pathname);
    });
    for (const key of ["/","/go/","/weather-config.js","/weather-client.js","/engine.js"]) assert.ok(keys.includes(key),key);
    await offline.setOffline(true);
    await page.goto(origin + "/go/#shanghai");
    await page.waitForFunction(() => Boolean(window.QingyuWeather) && document.querySelector("#stamp")?.textContent === "点击重试");
    assert.deepEqual(outgoing, []);
    await offline.close();
    console.log("PASS service worker, offline /go/ and blank config with no fallback provider");
  } finally {
    await browser?.close();
    for (const server of [api,site]) { server?.closeAllConnections(); server?.close(); }
    if (path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith("qingyu-smoke-")) {
      fs.rmSync(temp, {recursive:true});
    }
  }
}
run().catch(e => { console.error(e); process.exitCode=1; });
