const DIGIT_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const PRECEDENCE = { "+": 1, "-": 1, "*": 2, "/": 2, "^": 3 };
const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹";

export function asksWestBengalChiefMinister(prompt) {
  const text = prompt.normalize("NFKC").toLowerCase().trim();
  const past = /\b(?:who was|former|first|since \d{4}|in \d{4}|previous)\b|সাবেক|প্রাক্তন|প্রথম|ছিলেন|पूर्व|पहले|था\s/u.test(text);
  const followUp = /\b(?:powers|duties|eligibility|responsibilities|what did|said|say|says|news|latest|update|policy|speech|decision|announc\w*)\b|কী বলেছেন|কি বলেছেন|সংবাদ|সর্বশেষ|क्या कहा|ताज़ा/u.test(text);
  return !past && !followUp && /\b(?:west bengal|wb|bengal)\b|পশ্চিমবঙ্গ|বাংলা|पश्चिम बंगाल/u.test(text) &&
    /\b(?:chief minister|c\.?m\.?)\b|মুখ্যমন্ত্রী|मुख्यमंत्री/u.test(text);
}

export function needsLiveData(prompt) {
  const text = prompt.normalize("NFKC").toLowerCase();
  if (asksWestBengalChiefMinister(text)) return true;
  if (/\b(?:what(?:'s|’s| is) (?:happening|going on) (?:in|with)|update me on|recent updates? on|this morning in)\b|(?:এখন|আজ)\s+কী\s+ঘটছে|(?:अभी|आज)\s+क्या\s+हो\s+रहा/iu.test(text)) return true;
  return /\b(?:current affairs|breaking news|latest|right now|this week|this month|as of today|today(?:'s|’s)?\s+(?:news|weather|headlines|updates?|price|score)|recent developments|recent news|what happened today|most recent|live updates?|so far|(?:status|update|news|forecast|result|score|price|toll)\b.{0,65}\b(?:today|tonight|now|currently))\b/u.test(text) ||
    /\b(?:current|present|sitting|incumbent)\s+(?:\p{L}+\s+){0,2}(?:chief minister|governor|prime minister|president|mayor|minister|leader|price|rate|weather|score)\b/u.test(text) ||
    (/\b(?:chief minister|prime minister|president|governor|(?:wb|bengal) cm)\b/u.test(text) && /\b(?:announc\w*|say|says|said|respond\w*|statement|decision|speech)\b/u.test(text)) ||
    /\b(?:who(?:'s| is))\s+(?:the\s+)?(?:\p{L}+\s+){0,2}(?:chief minister|prime minister|president|governor|mayor)\s+(?:of|in)\b/u.test(text) ||
    /সাম্প্রতিক|সর্বশেষ|এখনও\s*কত|বর্তমান\s*(?:মুখ্যমন্ত্রী|প্রধানমন্ত্রী|রাষ্ট্রপতি|খবর)|আজকের\s*(?:খবর|আবহাওয়া|সংবাদ|ফল|দাম)|ताज़ा|नवीनतम|वर्तमान\s*(?:मुख्यमंत्री|प्रधानमंत्री|राष्ट्रपति)|आज\s+(?:की\s+(?:खबर|ख़बर)|का\s+(?:मौसम|भाव|स्कोर))/u.test(text);
}

function fraction(numerator, denominator = 1n) {
  if (!denominator) throw new RangeError("Division by zero is undefined.");
  if (denominator < 0n) return fraction(-numerator, -denominator);
  let a = numerator < 0n ? -numerator : numerator;
  let b = denominator;
  while (b) [a, b] = [b, a % b];
  const n = numerator / a;
  const d = denominator / a;
  if (String(n).length > 251 || String(d).length > 250) throw new RangeError("This result exceeds the calculator’s size limit.");
  return [n, d];
}

function operate(operator, [a, b], [c, d]) {
  switch (operator) {
    case "+": return fraction(a * d + c * b, b * d);
    case "-": return fraction(a * d - c * b, b * d);
    case "*": return fraction(a * c, b * d);
    case "/": return fraction(a * d, b * c);
    case "^":
      if (d !== 1n || c < -100n || c > 100n) {
        throw new RangeError("Use a whole-number exponent between −100 and 100.");
      }
      return c < 0n ? fraction(b ** -c, a ** -c) : fraction(a ** c, b ** c);
  }
}

function evaluate(tokens) {
  let position = 0;

  function parse(minimumPrecedence = 1) {
    const token = tokens[position++];
    let value;
    if (token === "+" || token === "-") {
      const [n, d] = parse(3);
      return binary([token === "-" ? -n : n, d], minimumPrecedence);
    }
    if (token === "(") {
      value = parse();
      if (tokens[position++] !== ")") throw new SyntaxError();
    } else {
      if (!token || !/^[\d.]+$/.test(token) || !/\d/.test(token)) throw new SyntaxError();
      const [whole, decimal = ""] = token.split(".");
      value = fraction(BigInt(whole + decimal), 10n ** BigInt(decimal.length));
    }
    if (tokens[position] === "%") {
      position++;
      value = fraction(value[0], value[1] * 100n);
    }
    return binary(value, minimumPrecedence);
  }

  function binary(value, minimumPrecedence) {
    while (PRECEDENCE[tokens[position]] >= minimumPrecedence) {
      const operator = tokens[position++];
      const next = PRECEDENCE[operator] + (operator === "^" ? 0 : 1);
      value = operate(operator, value, parse(next));
    }
    return value;
  }

  const result = parse();
  if (position !== tokens.length) throw new SyntaxError();
  return result;
}

function formatFraction([numerator, denominator]) {
  if (denominator === 1n) return String(numerator);
  const sign = numerator < 0n ? "-" : "";
  const magnitude = numerator < 0n ? -numerator : numerator;
  const integer = magnitude / denominator;
  let remainder = magnitude % denominator;
  let decimals = "";
  while (remainder && decimals.length < 12) {
    remainder *= 10n;
    decimals += remainder / denominator;
    remainder %= denominator;
  }
  if (remainder) return numerator + "/" + denominator;
  return sign + integer + "." + decimals;
}

export function calculateBrowserAnswer(question) {
  const normalized = question.trim().replace(
    /([?？])\s*(?:give|provide)\s+(?:only\s+)?(?:the answer|the number|a (?:short|one-sentence) answer)[.!]?$/i, "$1"
  );
  const expression = normalized.toLowerCase()
    .replace(/^(?:what is|what's|calculate|compute|evaluate|solve)\s+/, "")
    .replace(/[?？=.]$/, "").trim()
    .replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/g, word => DIGIT_WORDS.indexOf(word))
    .replace(/[০-৯०-९]/g, digit => (digit.charCodeAt(0) & 127) - 102)
    .replace(/⁻?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, powers => "^" + Array.from(powers, digit => digit === "⁻" ? "-" : SUPERSCRIPTS.indexOf(digit)).join(""))
    .replace(/\b(?:divided by|over)\b|÷/g, "/").replace(/\b(?:times|multiplied by)\b|×/g, "*").replace(/\*\*/g, "^")
    .replace(/\b(?:to the power of)\b/g, "^").replace(/\bplus\b/g, "+").replace(/\bminus\b|−/g, "-")
    .replace(/\bpercent\b/g, "%").replace(/%\s*of\b/g, "% *")
    .replace(/\b\d{1,3}(?:,\d{3})+\b/g, number => number.replace(/,/g, ""));
  if (expression.length > 160 || !/^[\d.+*/%()^\s-]+$/.test(expression) || !/\d/.test(expression)) return null;
  try {
    const tokens = expression.match(/\d+(?:\.\d*)?|\.\d+|[+*/%()^-]|\./g);
    return formatFraction(evaluate(tokens));
  } catch (error) {
    return error instanceof RangeError ? error.message : "I couldn’t parse that calculation. Check the operators and parentheses.";
  }
}

const CAPITAL = "P36";
const DISCOVERER = "P61";
const AUTHOR = "P50";
const WIKIDATA = "https://www.wikidata.org/w/api.php";
const wikiCache = new Map();
let wikiRetryAt = 0;
const normalizeTitle = value => value.normalize("NFC").replace(/_/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const markdownText = value => value.replace(/[\\`*_{}\[\]<>|]/g, "\\$&");

export function browserFactQuestion(question) {
  const text = question.trim()
    .replace(/(?:[?？.!]\s*)?(?:answer briefly|give (?:me )?(?:a (?:brief|short|one-sentence) answer|the answer only))[.!]?$/i, "")
    .trim().replace(/[?？.!।]+$/, "");
  const language = /\p{Script=Bengali}/u.test(text) ? "bn" : /\p{Script=Devanagari}/u.test(text) ? "hi" : "en";
  const patterns = [
    [CAPITAL, /^(?:(?:what is|what's) (?:the )?)?capital (?:city )?of (.+)$/i],
    [CAPITAL, /^(.+?)(?:ের|র) রাজধানী (?:কী|কি|কোথায়)$/u],
    [CAPITAL, /^(.+?) की राजधानी (?:क्या|कहाँ|कहां)(?: है)?$/u],
    [DISCOVERER, /^who (?:discovered|invented) (.+)$/i],
    [AUTHOR, /^who (?:wrote|is the author of) (.+)$/i],
    ["definition", /^(?:what (?:is|was|are)|what's|who (?:is|was|are)|who's|where is|define|explain|tell me about) (.+)$/i],
    ["definition", /^what does (.+) mean$/i],
    ["definition", /^(.+?) (?:কী|কি|কে|क्या है|कौन है)$/u]
  ];
  for (const [property, pattern] of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const topic = match[1].trim().replace(/^["“](.+)["”]$/, "$1");
    if (!/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .,'’()+=–-]{0,95}$/u.test(topic)) return { property, language };
    if (/^(?:how|why|when)\b|\b(?:my|our|me|you|your|it|they|this|that|their)\b/i.test(topic)) return null;
    if (/\b(?:latest|today|currently|current|now)\b/i.test(topic)) {
      return { property, language };
    }
    return { property, language, topic };
  }
  return null;
}

async function wikiRequest(endpoint, params, signal) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({ ...params, format: "json", formatversion: "2", origin: "*" });
  const cached = wikiCache.get(url.href);
  if (cached?.expires > Date.now()) return cached.result;
  if (wikiRetryAt > Date.now()) throw new Error("Lookup rate limit");
  const response = await fetch(url, {
    signal, credentials: "omit", referrerPolicy: "no-referrer",
    headers: { "Api-User-Agent": "GeostratAI/1.0 (https://github.com/IndianGeostrat/GeostratAI)" }
  });
  if (response.status === 429) {
    const retry = response.headers.get("Retry-After");
    wikiRetryAt = retry && /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry) || Date.now() + 30000;
  }
  if (!response.ok) throw new Error("Lookup failed");
  const result = await response.json();
  if (result.error) throw new Error("Lookup failed");
  if (wikiCache.size >= 64) wikiCache.delete(wikiCache.keys().next().value);
  wikiCache.set(url.href, { result, expires: Date.now() + 300000 });
  return result;
}

export async function findWikipediaSources(prompt, language, signal) {
  const locale = ["en", "bn", "hi"].includes(language) ? language : "en";
  const topic = prompt.trim().replace(/^(?:(?:please )?(?:search (?:the web|wikipedia) for|tell me about|what (?:is|are)|who (?:is|was)|research|find sources (?:on|for)|show me sources (?:on|for))\s+)/i, "")
    .replace(/[?？]+$/, "").trim().slice(0, 180);
  if (topic.length < 2) return [];
  const result = await wikiRequest(`https://${locale}.wikipedia.org/w/api.php`, {
    action: "query", list: "search", srsearch: topic, srlimit: "4"
  }, signal);
  const hits = result.query?.search || [];
  return hits.slice(0, 4).map(({ pageid, title, snippet }) => ({
    pageid, title, snippet: typeof snippet === "string" ? snippet.replace(/<[^>]*>/g, " ").slice(0, 430) : ""
  }));
}

async function entityProperty(item, property, language, signal) {
  if (!/^Q\d+$/.test(item)) return null;
  const data = await wikiRequest(WIKIDATA, { action: "wbgetclaims", entity: item, property }, signal);
  const statements = (data.claims?.[property] || []).filter(statement => statement.rank !== "deprecated"
    && !statement.qualifiers?.P582?.length);
  const preferred = statements.filter(statement => statement.rank === "preferred");
  const ids = [...new Set((preferred.length ? preferred : statements)
    .map(statement => statement.mainsnak?.datavalue?.value?.id)
    .filter(id => /^Q\d+$/.test(id)))];
  if (!ids.length || ids.length > 10) return null;
  const { entities } = await wikiRequest(WIKIDATA, {
    action: "wbgetentities", ids: ids.join("|"), props: "labels", languages: [language, "en"].join("|")
  }, signal);
  const labels = ids.map(id => entities?.[id]?.labels?.[language]?.value || entities?.[id]?.labels?.en?.value);
  return labels.every(Boolean) ? labels.map(markdownText).join(", ") : null;
}

export async function lookupBrowserFact({ topic, property, language }, signal) {
  if (!topic) return null;
  const host = "https://" + language + ".wikipedia.org";
  const { query } = await wikiRequest(host + "/w/api.php", {
    action: "query", generator: "prefixsearch", gpssearch: topic, gpslimit: "5", gpsnamespace: "0", redirects: "1",
    prop: "pageprops|extracts", ppprop: "disambiguation|wikibase_item", exintro: "1", exsentences: "2",
    explaintext: "1", exlimit: "max"
  }, signal);
  const title = normalizeTitle(topic);
  const redirect = query?.redirects?.find(item => normalizeTitle(item.from) === title);
  const page = query?.pages?.find(item => normalizeTitle(item.title) === normalizeTitle(redirect?.to || title));
  if (!page || !Number.isInteger(page.pageid) || page.pageprops?.disambiguation !== undefined) return null;
  const wikipedia = { title: "Wikipedia · " + page.title, url: host + "/?curid=" + page.pageid };
  if (property === "definition") {
    const extract = page.extract?.trim().split("\n").filter(Boolean).join(" ");
    return extract ? { text: markdownText(extract), sources: [wikipedia], model: "Wikipedia" } : null;
  }
  const item = page.pageprops?.wikibase_item;
  const answer = await entityProperty(item, property, language, signal);
  if (!answer) return null;
  return { text: "**" + answer + "**", sources: [wikipedia,
    { title: "Wikidata", url: "https://www.wikidata.org/wiki/" + item + "#" + property }], model: "Wikidata" };
}
