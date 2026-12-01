// Pulls recent government-job headlines and per-exam updates (admit card, result, exam date)
// from job-site RSS feeds and Google News RSS, and writes them to data/feed.js for the website.
// Run with: npm run fetch   (needs Node 18+, no extra packages)

import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const JOBS_FILE = path.join(root, "data", "jobs.js");
const FEED_FILE = path.join(root, "data", "feed.js");

// ---------- sources ----------
// Job sites that publish their own RSS feed (read directly).
const SITE_FEEDS = [
  { name: "FreeJobAlert", url: "https://www.freejobalert.com/feed/" },
  { name: "GovtJobsAlert", url: "https://www.govtjobsalert.in/feed/" },
  { name: "RojgarResult", url: "https://www.rojgarresult.com/feed/" },
  { name: "IndGovtJobs", url: "https://www.indgovtjobs.in/feeds/posts/default?alt=rss" },
  { name: "Jobriya", url: "https://www.jobriya.in/feed/" },
  { name: "Times of India", url: "https://timesofindia.indiatimes.com/rssfeeds/913168846.cms" },
];
// Sites without a usable feed, searched through Google News.
const GOOGLE_SITES = [
  "sarkariresult.com", "sarkariexam.com", "freejobalert.com", "adda247.com", "jagranjosh.com",
  "testbook.com", "careerpower.in", "ndtv.com", "studyiq.com", "majhinaukri.in", "careers360.com",
  "bankersadda.com", "hindustantimes.com", "indianexpress.com", "news18.com", "pw.live",
];
// Topic searches across all of Google News.
const TOPIC_QUERIES = [
  "recruitment notification out apply online",
  "sarkari naukri notification apply online last date",
  "govt jobs notification released vacancies apply online",
  "vacancy notification out posts apply",
  "railway recruitment apply online posts",
  "bank recruitment notification apply online",
  "SSC OR UPSC notification apply online",
  "public service commission recruitment notification",
  "police constable recruitment notification",
  "army OR navy OR \"air force\" recruitment apply online",
  "teacher recruitment notification apply online",
  "NHM OR nurse OR medical officer recruitment notification",
  "PSU recruitment engineer trainee apply online",
  "apprentice recruitment apply online posts",
  "high court recruitment notification posts",
  "bharti 2026 apply online",
];
const SITE_QUERY = "(recruitment OR notification OR vacancy OR \"online form\" OR bharti)";

// Main job list: one page listing every open notification with last date and qualification.
const FJA_LIST_URL = "https://www.freejobalert.com/latest-notifications/";
// Each run reads the detail pages of this many jobs that don't have details yet (saved for later runs).
const DETAIL_LIMIT = +process.env.DETAIL_LIMIT || 400;
const DETAIL_WORKERS = 3;

const DRAFT_KEEP_DAYS = 30;   // drop a headline-only job if no headline mentioned it for this long
const MAX_DRAFTS = 4000;
const MAX_HEADLINES = 60;
const UPDATE_WORDS = '("admit card" OR result OR "exam date" OR "answer key" OR "city slip" OR "last date")';
const HEADLINE_DAYS = 10;
const JOB_NEWS_DAYS = 30;

function rssUrl(query) {
  return "https://news.google.com/rss/search?" +
    new URLSearchParams({ q: query, hl: "en-IN", gl: "IN", ceid: "IN:en" });
}

function decode(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/<[^>]+>/g, "").trim();
}

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : "";
}

// Reads any RSS feed. `sourceName` is used when items have no <source> tag.
async function fetchFeed(url, sourceName = "", tries = 3) {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 429 && tries > 1) {        // rate limited: wait and try again
    await pause(8000);
    return fetchFeed(url, sourceName, tries - 1);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  return [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const source = tag(item, "source") || sourceName;
    let title = tag(item, "title").replace(/\s+/g, " ");
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    const pub = new Date(tag(item, "pubDate"));
    return { title, url: tag(item, "link"), source, date: isNaN(pub) ? null : pub.toISOString() };
  }).filter((i) => i.title && /^https?:\/\//.test(i.url));
}

const fetchRss = (query) => fetchFeed(rssUrl(query));

function recent(items, days) {
  const cutoff = Date.now() - days * 86400000;
  return items.filter((i) => i.date && Date.parse(i.date) >= cutoff);
}

function dedupe(items) {
  const seen = new Set();
  return items.filter((i) => {
    const key = i.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const byDateDesc = (a, b) => Date.parse(b.date) - Date.parse(a.date);

async function loadJobs() {
  const ctx = { window: {} };
  vm.runInNewContext(await readFile(JOBS_FILE, "utf8"), ctx);
  return ctx.window.JOBS_DATA.jobs;
}

async function loadPreviousFeed() {
  try {
    const ctx = { window: {} };
    vm.runInNewContext(await readFile(FEED_FILE, "utf8"), ctx);
    return ctx.window.FEED_DATA || {};
  } catch { return {}; }
}

// ---------- draft job cards from headlines ----------

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MON = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const DATE = `(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON}|${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?)\\b`;
const END_RE = new RegExp(`(?:till|until|upto|up to|by|before|last date(?: is| to apply)?|deadline|ends?|closes?|extended to)\\s+(?:on\\s+)?${DATE}`, "i");
const EXAM_RE = new RegExp(`(?:exam|test|prelims)\\s+(?:on|date|from)\\s+(?:on\\s+)?${DATE}`, "i");
const START_RE = new RegExp(`(?:from|starts?|begins?|opens?|started)\\s+(?:on\\s+|from\\s+)?${DATE}`, "i");
// "Last Date 06-12-2026", "Last Date: 06/12/2026"
const NUM_END_RE = /(?:last date|apply by|till|deadline)[:\s-]*(\d{1,2})[-/.](\d{1,2})[-/.](20\d\d)\b/i;

function numDate(m) {
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[1] < 1 || +m[1] > 31) return null;
  return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

const IS_NOTIFICATION = /recruitment|notification|vacanc|bharti|apply online|online form/i;
const NOT_NOTIFICATION = /result|admit card|hall ticket|call letter|answer key|cut ?off|syllabus|exam date|exam pattern|previous year|strategy|how to|salary|merit list|city slip|score ?card|interview schedule|expected|preparation|tips|book list|kab|kya|entrance|admission|d\.el\.ed|\bb\.ed\b/i;
// Contract, research and one-off academic roles clutter the list, so skip them.
const SHORT_TERM = /consultant|project (associate|assistant|fellow|scientist)|research (associate|fellow)|\bjrf\b|\bsrf\b|guest (faculty|lecturer)|walk.?in|\bintern(s|ship)?\b|contractual|young professional|amrita|mahavidyalaya|fellows?\b|freshers|off ?campus|hiring|retired/i;
const MIN_POSTS = 5;
const GENERIC_NAME = /\b(govt|government|sarkari|latest|top|weekly|this week|today|jobs?|naukri)\b/i;

const CATEGORY_RULES = [
  [/\b(rrb|railway|rail|metro|nmrc|rites|ircon)\b/i, "Railway"],
  [/\b(bank|ibps|sbi|rbi|nabard|sidbi|exim|lic|insurance|nhb)\b/i, "Bank"],
  [/\b(army|navy|air force|iaf|bsf|crpf|cisf|itbp|ssb|assam rifles|police|constable|agniveer|coast guard|defence|home guard|fire ?fighter|ksfes)\b/i, "Defence / Police"],
  [/\b(high court|court|judicial|judiciary|civil judge|pcs j)\b/i, "Judiciary"],
  [/\b(teacher|tgt|pgt|prt|tet|htet|ctet|lecturer|professor|aees|kvs|nvs)\b/i, "Teaching"],
  [/\b(nhm|nurse|health|medical|hospital|aiims|esic|icmr|chs|cho|doctor|resident)\b/i, "Health"],
  [/\b(ntpc|nhpc|ongc|bhel|bel|bdl|beml|iocl|gail|sail|nlc|wcl|cil|coal|nspcl|nsic|hal|aai|powergrid|psu|trainee engineer|wbsetcl)\b/i, "PSU"],
  [/\b(ssc|upsc|isro|drdo|epfo|nta|central|icar|iit|nit|university|bhu|du)\b/i, "Central Govt"],
  [/\bpsc\b|public service commission|\b(bpsc|uppsc|mpsc|rpsc|tnpsc|kpsc|appsc|tspsc|opsc|wbpsc|hpsc|gpsc|jpsc|ukpsc|cgpsc)\b/i, "State PSC"],
  [/\b(dsssb|sssc|osssc|hssc|upsssc|board|state)\b/i, "State Govt"],
];
const STATES = ["Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Delhi", "Goa", "Gujarat",
  "Haryana", "Himachal", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya",
  "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
  "Uttar Pradesh", "Uttarakhand", "West Bengal", "Jammu", "Kashmir", "Ladakh", "Puducherry", "Chandigarh"];

function nameWords(name) {
  return [...new Set(name.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ")
    .filter((w) => w && !["new", "the", "out", "official", "and", "of", "for"].includes(w)))];
}

function toIsoDate(m, pubIso) {
  if (!m) return null;
  const day = +(m[1] || m[4]);
  const mon = MONTHS.indexOf((m[2] || m[3]).slice(0, 3).toLowerCase());
  if (!day || day > 31 || mon < 0) return null;
  const pub = new Date(pubIso);
  let year = pub.getUTCFullYear();
  if (mon < pub.getUTCMonth() - 2) year++;          // e.g. "till 15 Jan" in a November headline
  if (mon > pub.getUTCMonth() + 9) year--;          // e.g. "from 20 Dec" in a January headline
  return `${year}-${String(mon + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function draftFromHeadline(h) {
  const t = h.title.replace(/\s+/g, " ").trim();
  if (!IS_NOTIFICATION.test(t) || NOT_NOTIFICATION.test(t) || SHORT_TERM.test(t)) return null;
  const m = t.match(/^(.*?)\s+(?:Recruitment|Notification|Vacancy|Vacancies|Bharti|Apply Online|Online Form)\b/i);
  if (!m) return null;
  const name = m[1]
    .replace(/\b20\d\d(-\d\d)?\b/g, "")
    .replace(/^[^A-Za-z]+/, "")
    .replace(/[\s:,–-]+$/, "")
    .trim();
  if (name.length < 3 || name.length > 70 || GENERIC_NAME.test(name) || !/[A-Za-z]{2}/.test(name)) return null;

  const key = nameWords(name).sort().join("-");
  if (!key) return null;
  // "1,397 Clerk & PO Posts" -> 1397 (allows up to 5 words between the number and "posts")
  const posts = t.replace(/\b20\d\d\b/g, "")
    .match(/\b(\d{1,3}(?:,\d{2,3})+|\d+)\s*\+?\s*(?:[A-Za-z&()/.'-]+,?\s+){0,5}?(?:posts?|vacanc(?:y|ies)|seats)\b/i);
  if (posts && +posts[1].replace(/,/g, "") < MIN_POSTS) return null;
  const location = STATES.find((s) => t.toLowerCase().includes(s.toLowerCase())) || "";
  const category = (CATEGORY_RULES.find(([re]) => re.test(t)) || [, "Other"])[1];

  return {
    id: "auto-" + key,
    draft: true,
    title: `${name} Recruitment`,
    org: name,
    category,
    location: location || "Check notification",
    vacancies: posts ? +posts[1].replace(/,/g, "") : null,
    addedOn: h.date,
    lastSeen: h.date,
    formStart: toIsoDate(t.match(START_RE), h.date),
    formEnd: numDate(t.match(NUM_END_RE)) || toIsoDate(t.match(END_RE), h.date),
    examDate: toIsoDate(t.match(EXAM_RE), h.date),
    examDateText: "Not added yet",
    examLevels: [],
    salary: "Not added yet",
    minQualification: null,
    ageMin: null,
    ageMax: null,
    eligibility: "Not added yet. Read the news or official notification.",
    description: t,
    officialLink: h.url,
    newsQuery: name,
    syllabus: [],
    materials: [],
    updates: [],
    sources: [{ title: t, url: h.url, source: h.source, date: h.date }],
  };
}

// Combine an older and newer version of the same draft.
function mergeDraft(old, add) {
  const sources = [...old.sources];
  for (const s of add.sources) if (!sources.some((x) => x.url === s.url || x.title === s.title)) sources.push(s);
  sources.sort(byDateDesc);
  const newer = Date.parse(add.lastSeen) >= Date.parse(old.lastSeen);
  const pick = (f) => (newer ? add[f] ?? old[f] : old[f] ?? add[f]);
  return {
    ...old,
    vacancies: pick("vacancies"),
    formStart: pick("formStart"),
    formEnd: pick("formEnd"),
    examDate: pick("examDate"),
    location: old.location === "Check notification" ? add.location : old.location,
    category: old.category === "Other" ? add.category : old.category,
    description: sources[0].title,
    officialLink: sources[0].url,
    addedOn: Date.parse(add.addedOn) < Date.parse(old.addedOn) ? add.addedOn : old.addedOn,
    lastSeen: newer ? add.lastSeen : old.lastSeen,
    sources: sources.slice(0, 4),
  };
}

// Whole-word match, so "UP" doesn't match "update".
function titleHasAll(title, words) {
  const set = new Set(title.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" "));
  return words.length > 0 && words.every((w) => set.has(w));
}

function coveredByCurated(text, jobs) {
  const set = wordSet(text);
  return jobs.some((j) => {
    if (!j.newsQuery) return false;
    const words = j.newsQuery.toLowerCase().split(/\s+/).filter((w) => w.length > 1 && !/^\d+(\/\d+)?$/.test(w));
    return words.length && words.every((w) => set.has(w));
  });
}

function buildDrafts(rawHeadlines, previous, jobs) {
  const map = new Map();
  for (const d of previous || []) {
    if (!d.sources || coveredByCurated(d.sources[0].title, jobs)) continue;
    map.set(d.id, d);
  }
  for (const h of rawHeadlines) {
    if (coveredByCurated(h.title, jobs)) continue;
    const d = draftFromHeadline(h);
    if (!d) continue;
    map.set(d.id, map.has(d.id) ? mergeDraft(map.get(d.id), d) : d);
  }
  // Fold a vaguer name into a more specific one, e.g. "SIDBI" into "SIDBI Grade A and B",
  // as long as their post counts don't contradict each other.
  const list = [...map.values()].sort((a, b) => nameWords(b.org).length - nameWords(a.org).length);
  const merged = [];
  for (const d of list) {
    const words = nameWords(d.org);
    const target = merged.find((m) => {
      const mw = nameWords(m.org);
      return words.every((w) => mw.includes(w)) &&
        (!d.vacancies || !m.vacancies || d.vacancies === m.vacancies);
    });
    if (target) Object.assign(target, mergeDraft(target, d));
    else merged.push(d);
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const keepAfter = Date.now() - DRAFT_KEEP_DAYS * 86400000;
  return merged
    .filter((d) => (d.formEnd ? d.formEnd >= todayIso : Date.parse(d.lastSeen) >= keepAfter))
    .sort((a, b) => Date.parse(b.addedOn) - Date.parse(a.addedOn))
    .slice(0, MAX_DRAFTS);
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- full job list + detail pages ----------

async function fetchText(url, tries = 3) {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(25000) });
  if ((res.status === 429 || res.status >= 500) && tries > 1) {
    await pause(8000);
    return fetchText(url, tries - 1);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

function clean(html) {
  return decode(String(html).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

const FJA_SECTION = {
  "Banks": "Bank", "Other Govt Finance": "Bank", "UPSC": "Central Govt", "SSC": "Central Govt",
  "Other All India": "Central Govt", "All India Fellow": "Central Govt", "Defence": "Defence / Police",
  "Railways": "Railway", "Medical Jobs": "Health",
};
const ALL_INDIA_SECTIONS = new Set(Object.keys(FJA_SECTION));

function anyNumDate(s) {
  const m = String(s || "").match(/(\d{1,2})[-/.](\d{1,2})[-/.](20\d\d)/);
  return m ? numDate(m) : null;
}

// Lowest qualification mentioned, mapped to the levels used by the eligibility filter.
function qualLevel(text) {
  const t = ` ${String(text || "").toLowerCase()} `;
  if (/\b(10th|matric|sslc|class 10|8th|5th|read and write)\b/.test(t)) return "10th";
  if (/\b(12th|10\+2|inter(mediate)?|hsc|puc|class 12)\b/.test(t)) return "12th";
  if (/\b(diploma|iti|polytechnic|anm|gnm)\b/.test(t)) return "Diploma";
  const ug = t.replace(/post[\s-]?graduat\w*/g, " ");
  if (/\b(any graduate|graduat|degree|bachelor|b\.?\s?(a|sc|com|tech|e|ed|pharm|ca|ba|ds|ams|hms)\b|mbbs|llb|bds)/.test(ug)) return "Graduate";
  if (/\b(post graduat|pg\b|m\.?\s?(a|sc|com|tech|e|ba|phil|d|s|ca)\b|mba|pgdm|ph\.?d|ca\b|icai|cs\b|cma\b)/.test(t)) return "Post Graduate";
  return null;
}

function parseAges(text) {
  const t = String(text || "");
  let m = t.match(/(\d{2})\s*(?:to|-|–|and)\s*(\d{2})\s*(?:years?|yrs)/i);
  if (m && +m[1] < +m[2]) return { ageMin: +m[1], ageMax: +m[2] };
  const max = t.match(/(?:below|under|above|not (?:more|exceed)\w*(?: than)?|maximum|max\.?|upper(?: age)?(?: limit)?|up ?to)[:\s]*(?:the\s*)?(?:age\s*)?(?:of\s*)?(?:limit\s*)?(\d{2})\b/i);
  const min = t.match(/(?:minimum|min\.?|lower(?: age)?(?: limit)?|at least|attained(?: the)?(?: age)?(?: of)?)[:\s]*(?:age\s*)?(?:of\s*)?(\d{2})\b/i);
  let ageMax = max ? +max[1] : null;
  // "35 years (as on ...)" or "45 years (General), 50 years (SC/ST)": the first number is the general upper limit.
  if (ageMax == null && !min) {
    const bare = t.match(/^\D{0,15}?(\d{2})\s*(?:years?|yrs)\b/i);
    if (bare && +bare[1] >= 18 && +bare[1] <= 70) ageMax = +bare[1];
  }
  return { ageMin: min ? +min[1] : null, ageMax };
}

function parseFjaList(html) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const out = new Map();
  let section = "";
  const re = /<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>|<tr class="lattrbord[\s\S]*?<\/tr>/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[1] !== undefined) { section = clean(m[1]); continue; }
    const cells = [...m[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => clean(c[1]));
    const link = (m[0].match(/href="(https:\/\/www\.freejobalert\.com\/articles\/[^"]+)"/) || [])[1];
    if (!link || cells.length < 6) continue;
    const [posted, board, postCell, qual, , last] = cells;
    const num = (link.match(/-(\d+)\/?$/) || [, link])[1];
    const id = "fja-" + num;
    if (out.has(id)) continue;
    const formEnd = anyNumDate(last);
    if (formEnd && formEnd < todayIso) continue;
    const text = `${board} ${postCell} ${link}`;
    if (SHORT_TERM.test(text) || /retired/i.test(qual)) continue;

    const posts = postCell.match(/(\d[\d,]*)\s*Posts?\b/i);
    const postName = postCell.replace(/\s*[–-]\s*\d[\d,]*\s*Posts?\s*$/i, "").trim();
    const allIndia = ALL_INDIA_SECTIONS.has(section);
    const ruleCat = (CATEGORY_RULES.find(([r]) => r.test(text)) || [])[1];
    const category = FJA_SECTION[section] && FJA_SECTION[section] !== "Central Govt"
      ? FJA_SECTION[section] : ruleCat || (allIndia ? "Central Govt" : "State Govt");
    const addedOn = anyNumDate(posted);

    out.set(id, {
      id, draft: true, via: "FreeJobAlert",
      title: `${board} – ${postName}`,
      org: board,
      category,
      location: allIndia ? "All India" : section || "Check notification",
      vacancies: posts ? +posts[1].replace(/,/g, "") : null,
      addedOn: addedOn ? addedOn + "T06:00:00.000Z" : new Date().toISOString(),
      lastSeen: new Date().toISOString(),
      formStart: null,
      formEnd,
      examDate: null,
      examDateText: "Not added yet",
      examLevels: [],
      salary: "Not added yet",
      minQualification: qualLevel(qual),
      ageMin: null,
      ageMax: null,
      eligibility: qual && qual !== "–" ? `Qualification: ${qual}.` : "Not added yet. Read the official notification.",
      description: `${postName} at ${board}.`,
      officialLink: link,
      newsQuery: board,
      syllabus: [], materials: [], updates: [], sources: [],
      detailsFetched: false,
    });
  }
  return [...out.values()];
}

// Reads the first "label | value" table of a job page (FreeJobAlert, IndGovtJobs, GovtJobsAlert, ...).
function parseDetailPage(html) {
  const body = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "");
  const rows = {};
  for (const t of (body.match(/<table[\s\S]*?<\/table>/gi) || []).slice(0, 2)) {
    for (const r of t.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
      const c = [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((x) => clean(x[1]));
      if (c.length >= 2 && c[0] && c[1] && c[0].length < 50 && !(c[0].toLowerCase() in rows)) rows[c[0].toLowerCase()] = c[1];
    }
  }
  const get = (re) => { const k = Object.keys(rows).find((x) => re.test(x)); return k ? rows[k] : ""; };
  const text = clean(body);
  const d = {};

  let salary = get(/^(pay|salary|pay scale|stipend|remuneration|emoluments?|pay level)/);
  if (!salary) {
    const faq = text.match(/what is the (?:salary|pay)[^?]*\?\s*(.{5,220}?)(?=\s(?:what|who|how|when|where|is there|can|does|will)\b|$)/i);
    const any = text.match(/(?:salary|pay scale|pay matrix|pay level|stipend|remuneration|emoluments?)[^.]{0,100}?(?:rs\.?|₹|inr)\s?[\d,]{4,}[^.]{0,60}/i);
    salary = faq ? faq[1] : any ? any[0] : "";
  }
  if (salary) d.salary = salary.slice(0, 200);

  const age = get(/^age/);
  if (age) Object.assign(d, parseAges(age), { ageText: age.slice(0, 160) });
  const qual = get(/^(qualification|minimum qualification|educational qualification|who can apply|eligibility)/);
  if (qual) { d.qualText = qual.slice(0, 220); d.minQualification = qualLevel(qual); }
  const start = anyNumDate(get(/start date|starting date|opening date|apply.*from/));
  if (start) d.formStart = start;
  const end = anyNumDate(get(/^last date|closing date|end date/));
  if (end) d.formEnd = end;
  const exam = anyNumDate(get(/exam date|date of exam|written (?:test|exam)/));
  if (exam) d.examDate = exam;
  const sel = get(/^selection/);
  if (sel && sel.length < 160) d.examLevels = sel.split(/\s*(?:,|\+|→|;|\band\b|\/)\s*/).filter((x) => x && x.length < 50).slice(0, 6);
  const fee = get(/application fee|^fee/);
  if (fee) d.fee = fee.slice(0, 120);
  const site = get(/official website/);
  if (/^https?:\/\//.test(site)) d.officialSite = site.split(" ")[0];

  const h1 = body.search(/<\/h1>/i);
  const article = h1 >= 0 ? body.slice(h1) : body;
  const intro = [...article.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((p) => clean(p[1]))
    .find((p) => p.length > 80 && !/\b(home|latest jobs|admit card)\b.*\b(results|syllabus)\b/i.test(p) &&
      !/whatsapp|telegram|instagram|facebook|\bfollow\b|\bshare\b|copy link|subscribe|google news/i.test(p) &&
      /recruit|notification|post|vacanc|invit|applica/i.test(p));
  if (intro) d.intro = intro.slice(0, 320);
  d.extra = parseSections(article);
  Object.assign(d, parseExperience(get(/experience/), d.extra, qual));
  return d;
}

// ---------- experience needed ----------
const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15 };
const YEARS_RE = /\b(\d{1,2}(?:\.\d)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen)\s*(?:\(\s*\d+\s*\)\s*)?(?:\+\s*)?[\s-]*(?:years?|yrs?)\b/i;
const NO_EXP_RE = /\b(no (?:prior |previous |work )?experience (?:is )?(?:required|needed|necessary)|experience\s*[:\-–]?\s*(?:nil|not required|none|not applicable|n\/?a)\b|freshers? (?:can|may|are eligible)|fresh(?:ers)? graduates)/i;

function toYears(m) {
  const v = m[1].toLowerCase();
  return NUM_WORDS[v] != null ? NUM_WORDS[v] : parseFloat(v);
}

// Returns { experience: "short text", expYears: number | 0 } or {} when the page says nothing.
function parseExperience(tableValue, extra, qualText) {
  const candidates = [];
  if (tableValue) candidates.push(tableValue);
  for (const s of (extra && extra.sections) || []) {
    if (!["eligibility", "vacancies", "notes", "cannot", "rounds"].includes(s.kind)) continue;
    for (const it of s.items) if (/experience|freshers?/i.test(it)) candidates.push(it);
    for (const t of s.tables) {
      const head = t[0] || [];
      const col = head.findIndex((h) => /experience/i.test(h));
      if (col >= 0) for (const r of t.slice(1, 6)) if (r[col]) candidates.push(`${r[0]}: ${r[col]}`);
      for (const r of t) if (/^experience/i.test(r[0] || "") && r[1]) candidates.push(r[1]);
    }
  }
  if (qualText && /experience/i.test(qualText)) candidates.push(qualText);

  for (const c of candidates) if (NO_EXP_RE.test(c)) return { experience: "Not required, freshers can apply", expYears: 0 };

  const withYears = candidates
    .map((c) => {
      // Look at the part of the text around the word "experience".
      const i = c.search(/experience/i);
      const near = i >= 0 ? c.slice(Math.max(0, i - 90), i + 120) : c;
      const m = near.match(YEARS_RE) || (/^experience|years?/i.test(c) ? c.match(YEARS_RE) : null);
      return m ? { text: c, years: toYears(m) } : null;
    })
    .filter((x) => x && x.years > 0 && x.years <= 35);
  if (withYears.length) {
    const years = Math.min(...withYears.map((x) => x.years));
    const best = withYears.find((x) => x.years === years);
    const varies = new Set(withYears.map((x) => x.years)).size > 1;
    const preferred = /prefer|desirable|added advantage/i.test(best.text) && !/essential|must|mandatory|minimum|at least/i.test(best.text);
    return { experience: best.text.replace(/\s+/g, " ").slice(0, 220), expYears: years, expVaries: varies, expPreferred: preferred };
  }
  // Mentioned but no number, e.g. "Relevant experience preferred".
  const vague = candidates.find((c) => /experience/i.test(c) && c.length < 220);
  return vague ? { experience: vague.replace(/\s+/g, " "), expYears: null } : {};
}

// ---------- long-form sections for the "Maybe" page (stored in data/details/<id>.json) ----------
const SECTION_KINDS = [
  ["rounds", /select|shortlist|how will .* select|interview/i],
  ["pattern", /exam pattern|scheme of (?:exam|examination)|pattern of|cbt|written (?:test|exam)/i],
  ["syllabus", /syllabus/i],
  ["vacancies", /vacanc|post[- ]wise|posts? details|department[- ]wise|category[- ]wise/i],
  ["eligibility", /who can apply|eligib|qualification|experience/i],
  ["cannot", /who cannot apply|not eligible/i],
  ["age", /age limit|age relaxation/i],
  ["pay", /pay|salary|stipend|remuneration|emolument/i],
  ["fee", /application fee|\bfee\b/i],
  ["dates", /important dates/i],
  ["apply", /how to apply|apply online|application process|where and how/i],
  ["documents", /documents?|enclos/i],
  ["notes", /important (?:instructions|conditions)|other points|terms|service bond|instructions/i],
];
const SKIP_SECTION = /faq|important links|official source|about |overview|quick summary|key points|at a glance|notification pdf|related|latest|telegram|whatsapp/i;

function tableRows(html) {
  return (html.match(/<tr[\s\S]*?<\/tr>/gi) || []).slice(0, 25)
    .map((r) => [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => clean(c[1]).slice(0, 140)))
    .filter((r) => r.some(Boolean) && !r.some((c) => /whatsapp|telegram|download app/i.test(c)));
}

function parseSections(article) {
  const out = { sections: [], links: [] };
  const end = article.search(/<h2[^>]*>[^<]*(?:faq|related (?:posts|jobs))/i);
  const main = end > 0 ? article.slice(0, end) : article;

  // Useful links from the "Important Links" table.
  const linksAt = article.search(/<h2[^>]*>[^<]*important links/i);
  if (linksAt >= 0) {
    const t = (article.slice(linksAt).match(/<table[\s\S]*?<\/table>/i) || [""])[0];
    for (const r of t.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
      const label = clean((r.match(/<td[^>]*>([\s\S]*?)<\/td>/i) || [])[1] || "");
      const href = (r.match(/href="(https?:[^"]+)"/i) || [])[1];
      if (href && label && !/whatsapp|telegram|app|instagram|youtube|freejobalert/i.test(label + href))
        out.links.push({ label: label.slice(0, 60), url: href });
    }
  }

  const parts = main.split(/<h2[^>]*>/i).slice(1);
  for (const part of parts) {
    const close = part.search(/<\/h2>/i);
    if (close < 0) continue;
    const heading = clean(part.slice(0, close)).replace(/&ndash;/g, "–");
    if (!heading || SKIP_SECTION.test(heading)) continue;
    const kind = (SECTION_KINDS.find(([, re]) => re.test(heading)) || [])[0];
    if (!kind) continue;
    const body = part.slice(close).replace(/<div class="fja-h2-ad[\s\S]*?<\/div><\/div>/gi, "");
    const sec = { kind, heading: heading.slice(0, 90), items: [], tables: [], subs: [] };
    // Sub-headings (h3) are kept as labels, e.g. "CBT Exam Pattern" or a post name.
    for (const m of body.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/gi)) sec.subs.push(clean(m[1]).slice(0, 90));
    for (const m of body.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
      const t = clean(m[1]);
      if (t && t.length < 400) sec.items.push(t);
    }
    if (!sec.items.length) {
      for (const m of body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
        const t = clean(m[1]);
        if (t.length > 20 && !/whatsapp|telegram|follow/i.test(t)) sec.items.push(t.slice(0, 500));
      }
    }
    for (const t of (body.match(/<table[\s\S]*?<\/table>/gi) || []).slice(0, 3)) {
      const rows = tableRows(t);
      if (rows.length > 1) sec.tables.push(rows);
    }
    sec.items = sec.items.slice(0, 14);
    if (sec.items.length || sec.tables.length) out.sections.push(sec);
  }
  return out;
}

// Bump when the page parser changes, so every job page is read again once.
const DETAILS_VERSION = 3;
const DETAILS_DIR = path.join(root, "data", "details");
const pendingExtra = new Map();

function applyDetails(job, d) {
  const j = { ...job, detailsFetched: true, detailsV: DETAILS_VERSION };
  if (d.extra && (d.extra.sections.length || d.extra.links.length)) {
    pendingExtra.set(job.id, d.extra);
    j.hasExtra = true;
    const rounds = d.extra.sections.find((s) => s.kind === "rounds");
    if ((!j.examLevels || !j.examLevels.length) && rounds && rounds.items.length && rounds.items.length <= 8)
      j.examLevels = rounds.items.filter((x) => x.length <= 60).slice(0, 6);
  }
  if (d.salary) j.salary = d.salary;
  if (d.formStart) j.formStart = d.formStart;
  if (d.formEnd && !j.formEnd) j.formEnd = d.formEnd;
  if (d.examDate) { j.examDate = d.examDate; j.examDateText = null; }
  if (d.examLevels && d.examLevels.length) j.examLevels = d.examLevels;
  if (d.minQualification) j.minQualification = d.minQualification;
  if (d.ageMin != null) j.ageMin = d.ageMin;
  if (d.ageMax != null) j.ageMax = d.ageMax;
  const parts = [];
  if (d.qualText) parts.push(`Qualification: ${d.qualText}`);
  else if (/^Qualification:/.test(job.eligibility)) parts.push(job.eligibility.replace(/\.$/, ""));
  if (d.ageText) parts.push(`Age: ${d.ageText}`);
  if (d.fee) parts.push(`Fee: ${d.fee}`);
  if (parts.length) j.eligibility = parts.join(". ").replace(/\.\./g, ".") + ".";
  if (d.intro) j.description = d.intro;
  if (d.officialSite) j.officialSite = d.officialSite;
  j.experience = d.experience || null;
  j.expYears = d.expYears === undefined ? null : d.expYears;
  j.expVaries = !!d.expVaries;
  j.expPreferred = !!d.expPreferred;
  return j;
}

const DETAIL_FIELDS = ["salary", "formStart", "formEnd", "examDate", "examDateText", "examLevels", "minQualification",
  "ageMin", "ageMax", "eligibility", "description", "officialSite", "detailsFetched", "detailsV", "hasExtra",
  "experience", "expYears", "expVaries", "expPreferred"];

// Fill details for jobs that don't have them yet, newest first, up to DETAIL_LIMIT pages per run.
async function fillDetails(jobs, previousById, errors) {
  for (const [i, j] of jobs.entries()) {
    const p = previousById.get(j.id);
    // Keep the old details even when they're due for a re-read, so nothing goes blank meanwhile.
    if (p && p.detailsFetched) {
      const keepEnd = j.formEnd;
      for (const f of DETAIL_FIELDS) if (p[f] !== undefined) j[f] = p[f];
      if (keepEnd) j.formEnd = keepEnd;            // the list's last date is the most current
      jobs[i] = j;
    }
  }
  const todo = jobs
    .map((j, i) => ({ j, i }))
    .filter(({ j }) => (!j.detailsFetched || j.detailsV !== DETAILS_VERSION) &&
      /^https?:\/\//.test(j.officialLink) && !/news\.google\.com/.test(j.officialLink))
    // Never-read jobs first, then the newest.
    .sort((a, b) => (a.j.detailsFetched ? 1 : 0) - (b.j.detailsFetched ? 1 : 0) || Date.parse(b.j.addedOn) - Date.parse(a.j.addedOn))
    .slice(0, DETAIL_LIMIT);
  let done = 0, failed = 0;
  async function worker() {
    while (todo.length) {
      const { j, i } = todo.shift();
      try {
        jobs[i] = applyDetails(j, parseDetailPage(await fetchText(j.officialLink)));
        done++;
      } catch (e) { failed++; }
      await pause(300);
    }
  }
  await Promise.all(Array.from({ length: DETAIL_WORKERS }, worker));
  if (failed) errors.push(`detail pages: ${failed} failed`);
  return done;
}

const wordSet = (s) => new Set(String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean));

// Is this headline about a job already in the full list? (same organisation + same post count or post name)
function makeFullListMatcher(fullJobs) {
  const prepared = fullJobs.map((j) => ({
    org: nameWords(j.org).filter((w) => w.length > 1),
    posts: j.vacancies ? String(j.vacancies) : null,
    postWords: nameWords(j.title.split(" – ")[1] || "").filter((w) => w.length > 3),
  })).filter((p) => p.org.length);
  return (title) => {
    const set = wordSet(title.replace(/(\d),(\d)/g, "$1$2"));
    const t = title.toLowerCase();
    return prepared.some((p) => {
      if (!p.org.every((w) => set.has(w))) return false;
      if (p.posts && set.has(p.posts)) return true;
      return p.postWords.length === 0 || p.postWords.some((w) => t.includes(w));
    });
  };
}

async function main() {
  const jobs = await loadJobs();
  const previous = await loadPreviousFeed();
  const errors = [];
  const sourceStats = [];

  // Everything fetched in this run, used for headlines, drafts and matching updates.
  let pool = [];
  async function collect(label, fn) {
    try {
      const items = await fn();
      pool.push(...items);
      sourceStats.push({ name: label, items: items.length, ok: true });
    } catch (e) {
      errors.push(`${label}: ${e.message}`);
      sourceStats.push({ name: label, items: 0, ok: false });
    }
  }

  await Promise.all(SITE_FEEDS.map((f) => collect(f.name, () => fetchFeed(f.url, f.name))));
  for (const site of GOOGLE_SITES) {
    await collect(site, () => fetchRss(`site:${site} ${SITE_QUERY} when:${HEADLINE_DAYS}d`));
    await pause(700);
  }
  for (const q of TOPIC_QUERIES) {
    await collect(`Google News: ${q}`, () => fetchRss(`${q} when:${HEADLINE_DAYS}d`));
    await pause(700);
  }

  pool = dedupe(recent(pool, JOB_NEWS_DAYS)).sort(byDateDesc);
  const raw = recent(pool, HEADLINE_DAYS);
  const headlines = raw.filter((h) => IS_NOTIFICATION.test(h.title) && !NOT_NOTIFICATION.test(h.title))
    .slice(0, MAX_HEADLINES);

  // 1. Full list of open notifications (has last date + qualification for every job).
  const prevDrafts = previous.drafts || [];
  let fullJobs;
  try {
    fullJobs = parseFjaList(await fetchText(FJA_LIST_URL));
    sourceStats.unshift({ name: "FreeJobAlert full list", items: fullJobs.length, ok: true });
  } catch (e) {
    errors.push(`FreeJobAlert full list: ${e.message}`);
    sourceStats.unshift({ name: "FreeJobAlert full list", items: 0, ok: false });
    const todayIso = new Date().toISOString().slice(0, 10);
    fullJobs = prevDrafts.filter((d) => d.id.startsWith("fja-") && (!d.formEnd || d.formEnd >= todayIso));
  }

  // 2. Jobs only seen in headlines (other sites), skipping ones already in the full list or the checked list.
  const isListed = makeFullListMatcher(fullJobs);
  const headlineOnly = raw.length
    ? buildDrafts(raw.filter((h) => !isListed(h.title)), prevDrafts.filter((d) => !d.id.startsWith("fja-")), jobs)
    : prevDrafts.filter((d) => !d.id.startsWith("fja-"));
  // Covered by the checked list? Drop from the full list too.
  const fullClean = fullJobs.filter((j) => !coveredByCurated(`${j.org} ${j.title}`, jobs));

  const drafts = [...fullClean, ...headlineOnly.filter((d) => !isListed(d.sources[0]?.title || d.title))];

  // 3. Read job pages for salary, age, selection process, exam date.
  const prevById = new Map(prevDrafts.map((d) => [d.id, d]));
  const filledNow = await fillDetails(drafts, prevById, errors);

  // Long-form details (selection rounds, exam pattern, syllabus...) go in one small file per job,
  // loaded only when someone opens that job on the "Maybe" page.
  await mkdir(DETAILS_DIR, { recursive: true });
  for (const [id, extra] of pendingExtra) {
    await writeFile(path.join(DETAILS_DIR, `${id}.json`), JSON.stringify(extra));
  }
  const keepIds = new Set(drafts.filter((d) => d.hasExtra).map((d) => `${d.id}.json`));
  for (const f of await readdir(DETAILS_DIR)) {
    if (f.endsWith(".json") && !keepIds.has(f)) await unlink(path.join(DETAILS_DIR, f));
  }
  drafts.sort((a, b) => Date.parse(b.addedOn) - Date.parse(a.addedOn));
  drafts.splice(MAX_DRAFTS);

  const jobNews = {};
  // Auto-added jobs: match updates from what we already fetched (no extra requests).
  const UPDATE_RE = /admit card|hall ticket|call letter|result|answer key|exam date|city slip|last date|extended|cut ?off|merit list|schedule/i;
  const updatePool = pool.filter((i) => UPDATE_RE.test(i.title)).map((i) => ({ i, set: wordSet(i.title) }));
  for (const d of drafts) {
    const words = nameWords(d.org).filter((w) => !/^\d+$/.test(w) && w.length > 1);
    if (!words.length) continue;
    const own = new Set((d.sources || []).map((s) => s.title));
    const found = updatePool.filter(({ i, set }) => !own.has(i.title) && words.every((w) => set.has(w)))
      .slice(0, 5).map(({ i }) => i);
    if (found.length) jobNews[d.id] = found;
  }

  // Checked jobs: one targeted Google News search each.
  for (const job of jobs) {
    if (!job.newsQuery) continue;
    await pause(700);
    try {
      const items = await fetchRss(`${job.newsQuery} ${UPDATE_WORDS}`);
      // Keep only headlines that mention every word of newsQuery (years and numbers ignored).
      const mustHave = job.newsQuery.toLowerCase().split(/\s+/).filter((w) => w.length > 1 && !/^\d+(\/\d+)?$/.test(w));
      const relevant = items.filter((i) => mustHave.every((w) => i.title.toLowerCase().includes(w)));
      jobNews[job.id] = dedupe(recent(relevant, JOB_NEWS_DAYS)).sort(byDateDesc).slice(0, 6);
    } catch (e) {
      errors.push(`${job.id}: ${e.message}`);
    }
  }

  const feed = { fetchedAt: new Date().toISOString(), sourceStats, headlines, drafts, jobNews };
  await writeFile(
    FEED_FILE,
    "// Generated by `npm run fetch`. Do not edit by hand.\nwindow.FEED_DATA = " +
      JSON.stringify(feed) + ";\n"
  );

  const newsCount = Object.values(jobNews).reduce((n, a) => n + a.length, 0);
  const okSources = sourceStats.filter((s) => s.ok).length;
  console.log(`Read ${pool.length} items from ${okSources}/${sourceStats.length} sources.`);
  const withDetails = drafts.filter((d) => d.detailsFetched).length;
  const withSalary = drafts.filter((d) => d.salary && d.salary !== "Not added yet").length;
  const withEnd = drafts.filter((d) => d.formEnd).length;
  console.log(`Read ${filledNow} job pages this run. Auto-added jobs: ${drafts.length}, ` +
    `with last date ${withEnd}, with salary ${withSalary}, details read ${withDetails}.`);
  console.log(`Saved ${headlines.length} headlines, ${drafts.length} auto-added jobs and ${newsCount} exam updates to data/feed.js`);
  if (errors.length) console.warn("Some requests failed:\n  " + errors.join("\n  "));
}

main().catch((e) => { console.error(e); process.exit(1); });
