import { needsLiveData, asksWestBengalChiefMinister } from "./browser-ai-tools.js";

const WB_CHIEF_MINISTER = "https://wb.gov.in/government-meet-the-chief-minister.aspx";
const INDIAN_GEOSTRAT = "https://indiangeostrat.work.gd/";
const INDIAN_GEOSTRAT_ARCHIVE = "https://indiangeostrat.github.io/IndianGeostrat/";
const MAX_SOURCE_BYTES = 384 * 1024;
const RECENT_ARTICLE_MS = 21 * 24 * 60 * 60 * 1000;
const OFFICIAL_CHECK_MS = 10 * 60 * 1000;
const CLOCK_SKEW_MS = 10 * 60 * 1000;
const ARTICLE_HOSTS = new Set([
  "apnews.com", "reuters.com", "bbc.com", "pib.gov.in", "coal.gov.in", "newsonair.gov.in",
  "hindustantimes.com", "thehindu.com", "indianexpress.com", "business-standard.com",
  "ndtv.com", "indiatoday.in", "theprint.in", "anandabazar.com", "tv9bangla.com"
]);
let chiefMinisterRecord;
const NEWS_LOCALES = {
  en: { hl: "en-IN", gl: "IN", ceid: "IN:en" },
  bn: { hl: "bn", gl: "IN", ceid: "IN:bn" },
  hi: { hl: "hi", gl: "IN", ceid: "IN:hi" }
};

const BENGAL_PERSPECTIVE = "For social, economic and political analysis, pay attention to Bengali language and culture, Bengal's regional context, labour rights, public services, social equality, civil liberties, secular governance and democratic accountability. Present verified facts first and keep facts independent of interpretation. Apply the same scrutiny across parties, consider credible counterarguments and avoid assuming Bengali people share one political view. Address the topic directly without naming or adding a heading for an editorial perspective.";

export function perspectivePrompt(value) {
  return value === "neutral" ? "When relevant, present a nonpartisan analysis and distinguish evidence from interpretation." : BENGAL_PERSPECTIVE;
}

function decodeEntities(value) {
  const named = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘" };
  return value.replace(/&(#(?:x[0-9a-f]+|\d+)|[a-z]+);/gi, (entity, code) => {
    const kind = code.toLowerCase();
    if (!kind.startsWith("#")) return Object.hasOwn(named, kind) ? named[kind] : entity;
    const number = kind.startsWith("#x") ? Number.parseInt(kind.slice(2), 16) : Number(kind.slice(1));
    return Number.isInteger(number) && number >= 32 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff)
      ? String.fromCodePoint(number) : " ";
  });
}

function plainText(value) {
  const content = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return decodeEntities(content).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

async function publicText(url, accept, { timeout = 5300, maxBytes = MAX_SOURCE_BYTES, headOnly = false } = {}) {
  try {
    const response = await fetch(url, {
      headers: { Accept: accept, "User-Agent": "GeostratAI/1.0 (+https://geostratai.dpdns.org/)" },
      redirect: headOnly ? "error" : "follow", signal: AbortSignal.timeout(timeout)
    });
    if (!response.ok || !response.body) return "";
    if (headOnly && !/^text\/html\b/i.test(response.headers.get("Content-Type") || "")) return "";
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let data = "";
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return data + decoder.decode();
        size += value.byteLength;
        data += decoder.decode(value, { stream: true });
        if (headOnly) {
          const end = data.search(/<\/head>|<body\b/i);
          if (end >= 0 && end <= maxBytes) {
            await reader.cancel();
            return data.slice(0, end);
          }
        }
        if (size > maxBytes) {
          await reader.cancel();
          return "";
        }
      }
    } finally {
      reader.releaseLock();
    }
  } catch {
    return "";
  }
}

function sourceLink(link) {
  try {
    let url = new URL(decodeEntities(link.trim()));
    if (/^(?:www\.)?bing\.com$/.test(url.hostname) && url.pathname === "/news/apiclick.aspx") {
      url = new URL(url.searchParams.get("url") || "");
    }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.href.length > 2100) return "";
    return url.href;
  } catch {
    return "";
  }
}

function rssField(item, tag) {
  return item.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"))?.[1] || "";
}

function parseRecentNews(xml, now) {
  const articles = [];
  const links = new Set();
  for (const [, item] of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    const url = sourceLink(rssField(item, "link"));
    const title = plainText(rssField(item, "title")).slice(0, 175);
    const published = Date.parse(plainText(rssField(item, "pubDate")));
    if (!url || links.has(url) || !title || !Number.isFinite(published) || now - published > RECENT_ARTICLE_MS || published - now > CLOCK_SKEW_MS) continue;
    const source = plainText(rssField(item, "source") || rssField(item, "News:Source")).slice(0, 70);
    const publishedOn = indianDate(published);
    const summary = plainText(rssField(item, "description")).slice(0, 380);
    articles.push({ url, publisher: source || new URL(url).hostname, headline: title, published, title: `${title} · ${publishedOn}`, text: `${publishedOn}${source ? ` · ${source}` : ""} · ${title}${summary && summary !== title ? ` — ${summary}` : ""}` });
    links.add(url);
    if (articles.length >= 12) break;
  }
  return articles;
}

function indianDate(time) {
  return new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone: "Asia/Kolkata" }).format(time);
}

function directNewsArticle(source) {
  const url = new URL(source.url);
  return url.protocol === "https:" && !url.port && ARTICLE_HOSTS.has(url.hostname.replace(/^www\./, "")) &&
    url.pathname.length > 12 && !/\.(?:pdf|xml)$/i.test(url.pathname);
}

async function readArticleDetails(source, now) {
  const head = await publicText(source.url, "text/html", { timeout: 3200, maxBytes: 192 * 1024, headOnly: true });
  const metadata = new Map();
  for (const [tag] of head.matchAll(/<meta\b[^>]+>/gi)) {
    const attributes = Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
      .map(([, name, doubleQuoted, singleQuoted]) => [name.toLowerCase(), doubleQuoted ?? singleQuoted]));
    const key = (attributes.property || attributes.name || "").toLowerCase();
    if (key && attributes.content) metadata.set(key, plainText(attributes.content));
  }
  const description = (metadata.get("og:description") || metadata.get("description") || "").slice(0, 520);
  const updated = Date.parse(metadata.get("article:modified_time") || metadata.get("og:updated_time") || "");
  if (description && !source.text.includes(description)) source.text += " · Publisher summary: " + description;
  if (Number.isFinite(updated) && updated > source.published && updated <= now + CLOCK_SKEW_MS) {
    const date = indianDate(updated);
    source.updated = updated;
    source.title += " · updated " + date;
    source.text += " · Publisher marked the article updated on " + date;
  }
}

function newsQuery(prompt) {
  return prompt.replace(/^(?:please )?(?:what(?: is| are| did| has|'s|’s)|who(?: is| are|'s)|tell me about|give me|please|find)\s+/i, "")
    .replace(/^(?:happening in|going on in|update me on|what happened in)\s+/i, "")
    .replace(/^(?:the )?(?:latest |recent )?(?:updates|news|information)\s+(?:on|about|for)\s+(?:the )?/i, "")
    .replace(/^(?:the )?(?:latest|update)\s+(?:on|about|for)\s+/i, "")
    .replace(/\b(?:say about|in the latest reports)\b/gi, " ")
    .replace(/[\p{C}"<>?¿]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 180);
}

async function recentNews(prompt, language, now) {
  const query = newsQuery(prompt);
  if (query.length < 2) return [];
  const locale = NEWS_LOCALES[language] || NEWS_LOCALES.en;
  const search = new URL("https://news.google.com/rss/search");
  search.search = new URLSearchParams({ q: `${query} when:21d`, ...locale });
  const fresh = new URL(search);
  fresh.searchParams.set("q", `${query} when:2d`);
  const alternate = new URL("https://www.bing.com/news/search");
  alternate.search = new URLSearchParams({ q: query, format: "rss", setlang: locale.hl });
  const sources = await Promise.all([fresh, search, alternate].map(async url =>
    parseRecentNews(await publicText(url, "application/rss+xml, application/xml, text/xml"), now)));
  const selected = new Map();
  const links = new Set();
  const publisherCounts = new Map();
  const publishedOrder = sources.flat().sort((a, b) => b.published - a.published);
  for (const source of publishedOrder) {
    const publisher = source.publisher.toLowerCase();
    const headline = source.headline.toLowerCase();
    const suffix = " - " + publisher;
    const title = headline.endsWith(suffix) ? headline.slice(0, -suffix.length) : headline;
    const key = title.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
    const count = publisherCounts.get(publisher) || 0;
    if (selected.has(key) || links.has(source.url) || count >= 2) continue;
    selected.set(key, source);
    links.add(source.url);
    publisherCounts.set(publisher, count + 1);
    if (selected.size >= 6) break;
  }
  const reports = [...selected.values()];
  await Promise.all(reports.filter(directNewsArticle).slice(0, 3).map(source => readArticleDetails(source, now)));
  return reports.sort((a, b) => (b.updated || b.published) - (a.updated || a.published));
}

async function chiefMinister(now, language) {
  if (!chiefMinisterRecord || now - chiefMinisterRecord.checkedAt >= OFFICIAL_CHECK_MS) {
    const html = await publicText(WB_CHIEF_MINISTER, "text/html");
    const profile = html.match(/<h3\b[^>]*>\s*Meet the Chief Minister\s*<\/h3>([\s\S]{0,2400})/i)?.[1];
    const nameHtml = profile?.match(/\bName\s*:\s*([^<]{1,150})<br\b/i)?.[1];
    const name = nameHtml ? plainText(nameHtml) : "";
    if (!/^\p{L}[\p{L}\p{M}.'’ -]{2,77}$/u.test(name)) return null;
    chiefMinisterRecord = { name, checkedAt: now };
  }
  const { name, checkedAt } = chiefMinisterRecord;
  const bengali = /^suvendu adhikari$/i.test(name) ? "শুভেন্দু অধিকারী" : name;
  const checked = new Intl.DateTimeFormat(NEWS_LOCALES[language]?.hl || "en-IN", { dateStyle: "long", timeZone: "Asia/Kolkata" }).format(checkedAt);
  const text = {
    en: `**${name}** is the Chief Minister of West Bengal. I checked the Government of West Bengal’s official profile on ${checked} (IST).`,
    bn: `পশ্চিমবঙ্গের মুখ্যমন্ত্রী **${bengali}**। ${checked} (ভারতীয় সময়) পশ্চিমবঙ্গ সরকারের সরকারি প্রোফাইল থেকে যাচাই করেছি।`,
    hi: `पश्चिम बंगाल के मुख्यमंत्री **${name}** हैं। ${checked} (भारतीय समय) को पश्चिम बंगाल सरकार की आधिकारिक प्रोफ़ाइल से इसकी पुष्टि की गई।`
  }[language] || `**${name}** is the Chief Minister of West Bengal.`;
  return { text, model: "Official source", sources: [{ title: "Government of West Bengal · Meet the Chief Minister", url: WB_CHIEF_MINISTER }] };
}

async function latestPublicEdition(now, language) {
  const options = { timeout: 9500, maxBytes: 700 * 1024 };
  const archiveEntries = /\bconst SEED_ARCHIVE_LINKS\s*=\s*\{([\s\S]*?)\n\s*\};/;
  const html = await publicText(INDIAN_GEOSTRAT, "text/html", options);
  let archive = html.match(archiveEntries)?.[1] || "";
  let sourceUrl = INDIAN_GEOSTRAT;
  if (!archive && html.includes(INDIAN_GEOSTRAT_ARCHIVE)) {
    const redirected = await publicText(INDIAN_GEOSTRAT_ARCHIVE, "text/html", options);
    archive = redirected.match(archiveEntries)?.[1] || "";
    if (archive) sourceUrl = INDIAN_GEOSTRAT_ARCHIVE;
  }
  const today = indianDate(now);
  const dates = Array.from(archive.matchAll(/"(\d{4}-\d{2}-\d{2})"\s*:\s*\{\s*url:\s*"https:\/\/drive\.google\.com\/drive\/folders\//g),
    entry => entry[1]).filter(date => date <= today && Number.isFinite(Date.parse(date)));
  const latest = dates.sort().at(-1);
  const dateLabel = latest && new Intl.DateTimeFormat(NEWS_LOCALES[language]?.hl || "en-IN", {
    dateStyle: "long", timeZone: "Asia/Kolkata"
  }).format(new Date(latest + "T00:00:00+05:30"));
  const text = {
    en: dateLabel ? `The newest edition listed in Indian Geostrat’s public archive is dated **${dateLabel}**. Open Latest Releases on the site to read it or check for newer uploads.` : "I couldn't verify an edition date from Indian Geostrat’s public archive. Open Latest Releases on the site to check.",
    bn: dateLabel ? `ইন্ডিয়ান জিওস্ট্র্যাটের সর্বসাধারণের জন্য উন্মুক্ত আর্কাইভে সর্বশেষ তালিকাভুক্ত সংস্করণের তারিখ **${dateLabel}**। পড়তে বা নতুন প্রকাশনা দেখতে সাইটে Latest Releases খুলুন।` : "ইন্ডিয়ান জিওস্ট্র্যাটের উন্মুক্ত আর্কাইভ থেকে সর্বশেষ সংস্করণের তারিখ যাচাই করতে পারিনি। সাইটের Latest Releases দেখুন।",
    hi: dateLabel ? `इंडियन जियोस्ट्रैट के सार्वजनिक अभिलेख में सबसे नया सूचीबद्ध संस्करण **${dateLabel}** का है। इसे पढ़ने या नया संस्करण देखने के लिए साइट पर Latest Releases खोलें।` : "इंडियन जियोस्ट्रैट के सार्वजनिक अभिलेख से नवीनतम संस्करण की तारीख़ की पुष्टि नहीं हो सकी। साइट पर Latest Releases देखें।"
  };
  return { text: text[language] || text.en, model: "Publisher source", sources: [{ title: "Indian Geostrat · Latest Releases", url: sourceUrl }] };
}

export async function liveResearch(prompt, language, requested, topic = prompt) {
  if (!requested && !needsLiveData(prompt)) return null;
  const locale = /\bin English\b|ইংরেজিতে|अंग्रेज़ी में/iu.test(prompt) ? "en"
    : /\p{Script=Bengali}/u.test(prompt) ? "bn" : /\p{Script=Devanagari}/u.test(prompt) ? "hi"
    : Object.hasOwn(NEWS_LOCALES, language) ? language : "en";
  const now = Date.now();
  if (/\bIndian\s+Geostrat\b|ইন্ডিয়ান\s+জিওস্ট্র্যাট|इंडियन\s+जियोस्ट्रैट/iu.test(prompt) &&
      /\beditions?\b|\bissues?\b|\breleases?\b|সংস্করণ|প্রকাশনা|संस्करण/iu.test(prompt)) {
    return { answer: await latestPublicEdition(now, locale) };
  }
  if (asksWestBengalChiefMinister(prompt)) {
    const official = await chiefMinister(now, locale);
    if (official) return { answer: official };
    return { sources: await recentNews("West Bengal chief minister", locale, now) };
  }
  return { sources: await recentNews(topic, locale, now) };
}
