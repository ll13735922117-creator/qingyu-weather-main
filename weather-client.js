// Shared by /, /go/ and /m/. Keep weather credentials on the Node server.
window.QingyuWeather = (() => {
  "use strict";

  function checkAbort(signal) {
    if (signal?.aborted) throw signal.reason ?? new DOMException('已取消', 'AbortError')
  }

  async function request(endpoint, params, signal, timeout) {
    checkAbort(signal)
    const controller = new AbortController()
    const cancel = () => controller.abort()
    const timer = setTimeout(cancel, timeout)
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      const response = await fetch(endpoint + '?' + new URLSearchParams(params), {
        signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer'
      })
      if (!response.ok) throw Object.assign(new Error('天气服务 HTTP ' + response.status),{status:response.status})
      const data = await response.json()
      checkAbort(signal)
      return data
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
  }

  const clocks = new Map()
  function localNow(timezone,ms=Date.now()) {
    let fmt=clocks.get(timezone)
    if(!fmt){
      fmt=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hourCycle:'h23',hour:'2-digit',minute:'2-digit'})
      clocks.set(timezone,fmt)
    }
    const parts=fmt.formatToParts(new Date(ms))
    const part=k=>parts.find(v=>v.type===k).value
    return part('year')+'-'+part('month')+'-'+part('day')+'T'+part('hour')+':'+part('minute')
  }
  const num=x=>Number.isFinite(x)?x:null
  const rain=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?Math.round((a+b)*10)/10:null

  function readHour(row,i,timezone,atHour) {
    const read=key=>i==null?row[key]:row[key]?.[i]
    const epoch=read('time'), temp=read('temperature_2m'), code=read('weather_code')
    if(![epoch,temp,code].every(Number.isFinite))throw Error('天气字段不完整')
    return {epoch,time:localNow(timezone,epoch*1000),temp,code,
      feels:num(read('apparent_temperature')),humidity:num(read('relative_humidity_2m')),
      wind:num(read('wind_speed_10m')),dir:num(read('wind_direction_10m')),
      rain:rain(read('rain'),read('showers')),snow:num(read('snowfall')),
      pop:num(read('precipitation_probability'))??atHour?.pop??null,
      isDay:read('is_day')==null?atHour?.isDay:Boolean(read('is_day'))}
  }
  function normalizeReport(input,place,ms=Date.now()){
    const {current,hourly,daily,utc_offset_seconds:offset}=input
    const timezone=place.timezone
    const now=localNow(timezone,ms)
    if(!Number.isSafeInteger(offset)||!Array.isArray(daily?.time)||daily.time.length<7||!Array.isArray(hourly?.time))throw Error('天气时间范围不足')
    if(!Number.isFinite(current?.time)||ms-current.time*1000>3600000||current.time*1000-ms>5*60000)throw Error('当前天气时间异常')
    // The seven daily aggregates use the supplier's day labels. Sunrise, sunset
    // and each forecast hour are actual instants, converted separately.
    const dates=Array.from({length:7},(_,i)=>new Date(Date.parse(now.slice(0,10)+'T00:00Z')+i*86400000).toISOString().slice(0,10))
    // 首次访问没有过去的逐时数据。今天从首个可用小时起算，后续天仍须完整。
    const hours=[],days=[]
    const supplied=daily.time.map(v=>Number.isSafeInteger(v)?localNow(timezone,v*1000).slice(0,10):null)
    for(const date of dates){
      const i=supplied.indexOf(date)
      if(i<0)throw Error('每日预报日期不一致')
      const high=daily.temperature_2m_max[i],low=daily.temperature_2m_min[i],code=daily.weather_code[i]
      if(![high,low,code].every(Number.isFinite)||low>high)throw Error('每日预报不完整')
      const clock=key=>Number.isFinite(daily[key]?.[i])?localNow(timezone,daily[key][i]*1000):null
      days.push({date,high,low,code,sunrise:clock('sunrise'),sunset:clock('sunset'),
        riseEpoch:num(daily.sunrise?.[i]),setEpoch:num(daily.sunset?.[i]),
        pop:num(daily.precipitation_probability_max?.[i]),rain:rain(daily.rain_sum?.[i],daily.showers_sum?.[i]),
        snow:num(daily.snowfall_sum?.[i]),wind:num(daily.wind_speed_10m_max?.[i]),count:0})
    }
    let previous
    for(let i=0;i<hourly.time.length;i++){
      const epoch=hourly.time[i]
      if(!Number.isSafeInteger(epoch))throw Error('逐时预报时间无效')
      const date=localNow(timezone,epoch*1000).slice(0,10)
      const index=dates.indexOf(date)
      if(index<0)continue
      if(previous!=null&&previous+3600!==epoch)throw Error('逐时预报存在缺口')
      const row=readHour(hourly,i,timezone)
      const d=days[index]
      if(!d.count){
        if(index!==0&&row.time.slice(11,13)!=='00'&&!(row.time.slice(11)==='01:00'&&localNow(timezone,(epoch-60)*1000).slice(0,10)!==date))throw Error('缺少当天首小时')
        d.start=hours.length
        d.epoch=epoch
      }
      d.count++
      previous=epoch
      hours.push(row)
    }
    for(const d of days){
      if(!d.count||(d!==days[0]&&d.count<23)||d.count>25||localNow(timezone,(hours[d.start+d.count-1].epoch+3600)*1000).startsWith(d.date))throw Error('逐时预报时段不完整')
      if(!d.sunrise||!d.sunset||d.sunrise===d.sunset||(d.sunrise.slice(11)==='00:00'&&d.sunset.slice(11)==='00:00')){
        const span=hours.slice(d.start,d.start+d.count)
        d.polar=span.every(h=>h.isDay===true)?'极昼':span.every(h=>h.isDay===false)?'极夜':''
        d.sunrise=null;d.sunset=null
      }

    }
    const atHour=hours.find(r=>r.epoch<=current.time&&current.time<r.epoch+3600) ??
      hours.find(r=>r.epoch<=ms/1000&&ms/1000<r.epoch+3600)
    if(!atHour||!localNow(timezone,current.time*1000).startsWith(dates[0]))throw Error('当前天气与预报日期不符')
    return {timezone,now,current:readHour(current,null,timezone,atHour),hours,days,source:'live',fetchedAt:ms}
  }
  // A partial response can still supply a dated current reading. Never pad missing days or observations.
  function availableReport(raw,place,ms=Date.now()){
   try{return normalizeReport(raw,place,ms)}catch(original){
     const c=raw?.current
     if(!c||!Number.isFinite(c.time)||ms-c.time*1000>3600000||c.time*1000-ms>300000)throw original
     const timezone=place.timezone, now=localNow(timezone,ms)
     const current=readHour(c,null,timezone)
     if(current.time.slice(0,10)!==now.slice(0,10))throw original
     return {timezone,now,current,partial:true,hours:[],days:[{date:now.slice(0,10)}],source:'live',fetchedAt:ms}
   }
  }
  const stillValid=(d,ms=Date.now())=>!!d&&ms>=d.fetchedAt&&ms-d.fetchedAt<1800000&&
     ms-d.current.epoch*1000<=3600000&&d.current.epoch*1000-ms<=300000&&localNow(d.timezone,ms).startsWith(d.days[0].date)

  function service(path) {
    const raw = window.QINGYU_WEATHER_API;
    if (!raw) throw Error("天气服务尚未配置");
    const url = new URL(raw);
    const local = host => ["localhost","127.0.0.1","[::1]"].includes(host);
    const dev = local(location.hostname) && local(url.hostname) && url.protocol === "http:";
    if ((!dev && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) {
      throw Error("天气服务地址无效");
    }
    return url.href.replace(/\/$/, "") + path;
  }

  function parse(data, place) {
    if (data?.source !== "qweather") throw Error("天气来源无效");
    const report = availableReport(data, place);
    report.estimated = data.current?.estimated === true;
    report.attributions = data.attributions;
    if (data.cache?.startsWith("stale-")) report.source = "cached";
    return report;
  }

  async function getWeather(place, { force = false, signal } = {}) {
    checkAbort(signal);
    const endpoint = service("/v1/forecast");
    const params = {
      latitude: Number(place.lat).toFixed(2),
      longitude: Number(place.lon).toFixed(2),
      timezone: place.timezone
    };
    // Keep older providers' local data separate, even after a service worker upgrade.
    const key = "qingyu.qweather-v1." + endpoint + "?" + new URLSearchParams(params);
    let cached;
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      const age = Date.now() - saved.ms;
      if (age >= 0 && age < 1800000) {
        cached = { ...parse(saved.data, place), fetchedAt: saved.ms, source: "cached" };
        if (!force && age < (cached.partial ? 180000 : 900000)) return cached;
      }
    } catch { /* private mode, a corrupt entry or expired observations */ }
    try {
      const data = await request(endpoint, params, signal, 13000);
      const report = parse(data, place);
      try {
        localStorage.setItem(key, JSON.stringify({ data, ms: report.fetchedAt }));
      } catch { /* the shared cache still works without local storage */ }
      return report;
    } catch (error) {
      checkAbort(signal);
      if (stillValid(cached)) return cached;
      throw error;
    }
  }

  function attribution(node, entries) {
    if (!node) return;
    const values = Array.isArray(entries) ? [...new Set(entries)] : [];
    const key = JSON.stringify(values);
    if (node.dataset.entries === key) return;
    node.dataset.entries = key;
    node.replaceChildren();
    for (const value of values) {
      if (!value || value === "和风天气" || value === "QWeather") continue;
      const label = typeof value === "string" ? value : JSON.stringify(value);
      const link = /^https?:\/\/[^\s]+$/i.test(label);
      const item = document.createElement(link ? "a" : "span");
      item.textContent = label;
      if (link) {
        item.href = label;
        item.target = "_blank";
        item.rel = "noopener noreferrer";
      }
      node.append(" · ", item);
    }
  }

  function stamp(report, others = []) {
    const entries = [report, ...others].flatMap(row => row?.attributions || []);
    attribution(document.getElementById("weather-attributions"), entries);
    if (!report) return "";
    return (report.source === "cached" ? "缓存 · " : "") +
      (report.estimated ? "逐时预报 " : "数据时间 ") + report.current.time.slice(11, 16);
  }

  async function lookup(name, countryCode, signal) {
    const params = { name, count: 20 };
    if (countryCode) params.countryCode = countryCode;
    const data = await request(service("/v1/geo/search"), params, signal, 12500);
    const node = document.getElementById("geo-attributions");
    if (node) {
      attribution(node, data.attributions);
      node.hidden = false;
    }
    return data.results || [];
  }

  // Loading a page on a phone should not spend quota on every saved city
  // below the fold. The comparison dialog explicitly requests all its cities.
  const visible = new Set();
  let observer;
  function observeCities(places, load) {
    observer?.disconnect();
    visible.clear();
    if (!window.IntersectionObserver) {
      places.forEach(place => load(place));
      return;
    }
    const cities = new Map(places.map(place => [place.id, place]));
    observer = new IntersectionObserver((entries, current) => {
      if (observer !== current) return;
      for (const entry of entries) {
        const place = cities.get(entry.target.dataset.key);
        if (!place) continue;
        if (entry.isIntersecting) {
          visible.add(place.id);
          if (!document.hidden) load(place);
        } else visible.delete(place.id);
      }
    });
    for (const row of document.querySelectorAll("#cards [data-key]")) observer.observe(row);
  }

  function visibleCities(places) {
    if (!observer || document.querySelector("#dialog[open] #compareList")) return places;
    return places.filter(place => visible.has(place.id));
  }

  return { getWeather, stillValid, stamp, lookup, observeCities, visibleCities };
})();
