"use strict";

const NAMES = {
  中国: "CN", China: "CN", "中华人民共和国": "CN",
  香港: "HK", "Hong Kong": "HK", "中国香港": "HK",
  澳门: "MO", Macao: "MO", Macau: "MO", "中国澳门": "MO",
  台湾: "TW", Taiwan: "TW", "中国台湾": "TW",
  日本: "JP", Japan: "JP",
  韩国: "KR", "South Korea": "KR", Korea: "KR", "Republic of Korea": "KR",
  朝鲜: "KP", "North Korea": "KP",
  蒙古: "MN", Mongolia: "MN",
  美国: "US", "United States": "US", "United States of America": "US", USA: "US",
  加拿大: "CA", Canada: "CA",
  墨西哥: "MX", Mexico: "MX",
  英国: "GB", "United Kingdom": "GB", UK: "GB", England: "GB",
  法国: "FR", France: "FR",
  德国: "DE", Germany: "DE",
  意大利: "IT", Italy: "IT",
  西班牙: "ES", Spain: "ES",
  葡萄牙: "PT", Portugal: "PT",
  荷兰: "NL", Netherlands: "NL",
  比利时: "BE", Belgium: "BE",
  瑞士: "CH", Switzerland: "CH",
  奥地利: "AT", Austria: "AT",
  瑞典: "SE", Sweden: "SE",
  挪威: "NO", Norway: "NO",
  丹麦: "DK", Denmark: "DK",
  芬兰: "FI", Finland: "FI",
  冰岛: "IS", Iceland: "IS",
  爱尔兰: "IE", Ireland: "IE",
  波兰: "PL", Poland: "PL",
  捷克: "CZ", Czechia: "CZ", "Czech Republic": "CZ",
  匈牙利: "HU", Hungary: "HU",
  希腊: "GR", Greece: "GR",
  俄罗斯: "RU", Russia: "RU",
  乌克兰: "UA", Ukraine: "UA",
  土耳其: "TR", Turkey: "TR", Türkiye: "TR",
  澳大利亚: "AU", Australia: "AU",
  新西兰: "NZ", "New Zealand": "NZ",
  新加坡: "SG", Singapore: "SG",
  马来西亚: "MY", Malaysia: "MY",
  泰国: "TH", Thailand: "TH",
  越南: "VN", Vietnam: "VN",
  印度尼西亚: "ID", Indonesia: "ID",
  菲律宾: "PH", Philippines: "PH",
  印度: "IN", India: "IN",
  巴基斯坦: "PK", Pakistan: "PK",
  孟加拉国: "BD", Bangladesh: "BD",
  斯里兰卡: "LK", "Sri Lanka": "LK",
  尼泊尔: "NP", Nepal: "NP",
  阿联酋: "AE", "United Arab Emirates": "AE", UAE: "AE",
  沙特阿拉伯: "SA", "Saudi Arabia": "SA",
  卡塔尔: "QA", Qatar: "QA",
  以色列: "IL", Israel: "IL",
  埃及: "EG", Egypt: "EG",
  南非: "ZA", "South Africa": "ZA",
  巴西: "BR", Brazil: "BR",
  阿根廷: "AR", Argentina: "AR",
  智利: "CL", Chile: "CL",
  秘鲁: "PE", Peru: "PE",
  哥伦比亚: "CO", Colombia: "CO",
  古巴: "CU", Cuba: "CU"
};

// GeoAPI supplies localized country names, not ISO country codes.
const regions = new Map();
for (const locale of ["zh-CN", "en"]) {
  const names = new Intl.DisplayNames([locale], { type: "region", fallback: "none" });
  for (const a of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    for (const b of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
      const name = names.of(a + b);
      if (name) regions.set(name, a + b);
    }
  }
}

function countryCode(name, fallback) {
  const key = String(name || "").trim();
  return (Object.hasOwn(NAMES, key) && NAMES[key]) || regions.get(key) ||
    (/^[A-Za-z]{2}$/.test(fallback || "") ? fallback.toUpperCase() : "");
}

module.exports = { countryCode };
