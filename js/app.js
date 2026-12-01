(function () {
  "use strict";

  const CURATED = (window.JOBS_DATA && window.JOBS_DATA.jobs) || [];
  const FEED = window.FEED_DATA || { headlines: [], jobNews: {} };
  const DRAFTS = FEED.drafts || [];
  const STORE_KEY = "govt-job-tracker:v1";
  const QUAL_RANK = { "10th": 1, "12th": 2, "Diploma": 3, "Graduate": 4, "Post Graduate": 5 };
  const DAY = 86400000;
  const ADMIT_RE = /admit card|hall ticket|call letter/i;
  const ADMIT_OUT_RE = /(admit card|hall ticket|call letter|city slip|exam city|city intimation)[^?]{0,60}\b(out|released|issued|available|download|link active|जारी)\b|\b(out|released|issued)\b[^?]{0,30}(admit card|hall ticket|call letter)/i;
  const RESULT_RE = /\bresult|merit list|final selection|selected candidates/i;

  // ---------- storage ----------
  const state = Object.assign(
    { filled: [], removed: [], saved: [], filledOn: {}, notes: {}, profile: {}, filters: {}, lastVisit: null, savedDrafts: {} },
    safeParse(localStorage.getItem(STORE_KEY))
  );
  ["filled", "removed", "saved"].forEach((k) => { if (!Array.isArray(state[k])) state[k] = []; });

  // Auto-added jobs leave the feed after a while. Keep copies of saved / filled ones so they don't vanish.
  const liveIds = new Set([...CURATED, ...DRAFTS].map((j) => j.id));
  const JOBS = [
    ...CURATED,
    ...DRAFTS,
    ...Object.values(state.savedDrafts).filter((d) => !liveIds.has(d.id) &&
      (state.filled.includes(d.id) || state.saved.includes(d.id))),
  ];
  const BY_ID = new Map(JOBS.map((j) => [j.id, j]));

  // Engineering / branch tags from the post name and qualification.
  const FIELDS = window.JOB_FIELDS || { classify: () => ({ engg: false, branches: [], anyGrad: false }), BRANCH_NAMES: [] };
  for (const j of JOBS) {
    const post = j.via ? (j.title.split(" – ")[1] || j.title) : j.title;
    j._f = FIELDS.classify([post, j.eligibility, j.draft && !j.via ? j.description : "",
      (j.examLevels || []).join(" ")].join(" "));
  }

  const F = Object.assign({ field: "engg", branches: [], anyGrad: false, unspecified: true,
    eligible: false, week: false, onlyNew: false, fresher: false }, state.filters);

  // Anything newer than the previous visit is "New". First visit: last 3 days.
  const prevVisit = state.lastVisit ? Date.parse(state.lastVisit) : Date.now() - 3 * DAY;
  state.lastVisit = new Date().toISOString();
  save();

  function safeParse(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  const isFilled = (id) => state.filled.includes(id);
  const isRemoved = (id) => state.removed.includes(id);
  const isSaved = (id) => state.saved.includes(id);
  function toggleIn(list, id) {
    const i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1); else list.push(id);
  }
  function keepCopy(id) {
    const job = BY_ID.get(id);
    if (!job || !job.draft) return;
    if (isFilled(id) || isSaved(id)) { const { _f, ...copy } = job; state.savedDrafts[id] = copy; }
    else delete state.savedDrafts[id];
  }

  // ---------- helpers ----------
  const dummy = () => { const el = document.createElement("div"); el.checked = true; el.value = ""; return el; };
  const $ = (id) => document.getElementById(id) || dummy();
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u || "") ? esc(u) : "#"; }
  function today() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
  function parseDay(s) {
    if (!s) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s);
  }
  function fmt(d, opts) {
    d = typeof d === "string" ? parseDay(d) : d;
    return d ? d.toLocaleDateString("en-IN", opts || { day: "numeric", month: "short", year: "numeric" }) : "TBA";
  }
  const fmtShort = (d) => fmt(d, { day: "numeric", month: "short" });
  function daysUntil(s) {
    const d = parseDay(s);
    if (!d) return null;
    const day = new Date(d); day.setHours(0, 0, 0, 0);
    return Math.round((day - today()) / DAY);
  }
  function relDays(n) {
    if (n === 0) return "today";
    if (n === 1) return "tomorrow";
    if (n === -1) return "yesterday";
    return n > 0 ? `in ${n} days` : `${-n} days ago`;
  }
  const isNew = (dateStr) => dateStr && parseDay(dateStr) > prevVisit;
  const fmtNum = (n) => Number(n).toLocaleString("en-IN");

  function initials(name) {
    const words = String(name || "?").replace(/[()]/g, " ").split(/[\s,–-]+/).filter(Boolean);
    const caps = words[0] && /^[A-Z0-9&]{2,5}$/.test(words[0]) ? words[0] : words.map((w) => w[0]).join("");
    return caps.replace(/[^A-Za-z0-9&]/g, "").slice(0, 3).toUpperCase() || "?";
  }
  function hue(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
  const avatar = (job) => `<div class="avatar" style="--h:${hue(job.org)}">${esc(initials(job.org))}</div>`;

  // ---------- status & eligibility ----------
  function formStatus(job) {
    const start = daysUntil(job.formStart);
    const end = daysUntil(job.formEnd);
    if (start != null && start > 0) return { key: "upcoming", cls: "open", text: `Opens ${relDays(start)}`, end };
    if (end == null) return { key: "open", cls: "none", text: job.draft ? "Check last date" : "Form open", end };
    if (end < 0) return { key: "closed", cls: "none", text: "Closed", end };
    if (end === 0) return { key: "open", cls: "urgent", text: "Last day today", end };
    if (end <= 2) return { key: "open", cls: "urgent", text: `${end} day${end > 1 ? "s" : ""} left`, end };
    if (end <= 7) return { key: "open", cls: "soon", text: `${end} days left`, end };
    return { key: "open", cls: "open", text: `${end} days left`, end };
  }

  // How much of the application window has passed (0–100).
  function windowProgress(job) {
    const end = parseDay(job.formEnd);
    if (!end) return 0;
    const start = parseDay(job.formStart) || parseDay((job.addedOn || "").slice(0, 10)) || new Date(end - 30 * DAY);
    const total = Math.max(end - start, DAY);
    return Math.max(4, Math.min(100, Math.round(((Date.now() - start) / total) * 100)));
  }

  function userAge() {
    const dob = parseDay(state.profile.dob);
    if (!dob) return null;
    const t = today();
    let age = t.getFullYear() - dob.getFullYear();
    if (t < new Date(t.getFullYear(), dob.getMonth(), dob.getDate())) age--;
    return age;
  }

  function eligibility(job) {
    const reasons = [];
    const age = userAge();
    const relax = +state.profile.relax || 0;
    const qual = QUAL_RANK[state.profile.qual];
    if (job.restricted) reasons.push(job.restricted);
    if (qual && job.minQualification && qual < QUAL_RANK[job.minQualification]) reasons.push(`Needs ${job.minQualification}`);
    if (age != null && job.ageMin != null && age < job.ageMin) reasons.push(`Min age ${job.ageMin}`);
    if (age != null && job.ageMax != null && age > job.ageMax + relax)
      reasons.push(`Max age ${job.ageMax}${relax ? ` (+${relax} relaxation)` : ""}`);
    if (reasons.length) return { ok: false, reasons };
    return { ok: qual && age != null ? true : null, reasons };
  }

  function shortSalary(s) {
    if (!s || s === "Not added yet" || s === "See notification") return null;
    return s.replace(/\s+/g, " ").replace(/^(Rs\.?|INR)\s*/i, "₹").slice(0, 60);
  }
  // Short experience label, or null when the job page wasn't read.
  function expLabel(job) {
    if (job.expYears === 0) return "No experience needed";
    if (job.expYears > 0) {
      const y = job.expYears;
      return `${y}+ yr${y > 1 ? "s" : ""} experience${job.expPreferred ? " (preferred)" : ""}${job.expVaries ? ", varies by post" : ""}`;
    }
    if (job.experience) return "Experience: see details";
    if (job.detailsV >= 3) return "Experience not mentioned";
    return null;
  }
  const needsExp = (job) => job.expYears > 0 && !job.expPreferred;

  function examText(job) { return job.examDateText || (job.examDate ? fmt(job.examDate) : "TBA"); }

  // ---------- job cards ----------
  const BOOKMARK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="bm" d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg>`;

  function bookmarkBtn(job) {
    const on = isSaved(job.id);
    return `<button class="icon-btn ${on ? "on" : ""}" data-act="save" data-id="${esc(job.id)}"
      aria-label="${on ? "Remove from Maybe" : "Add to Maybe"}" title="${on ? "In Maybe" : "Not sure? Add to Maybe"}">${BOOKMARK}</button>`;
  }

  function jobCard(job, i = 0, { removedView = false } = {}) {
    const st = formStatus(job);
    const el = eligibility(job);
    const filled = isFilled(job.id);
    const f = job._f || { branches: [] };
    const salary = shortSalary(job.salary);
    const posts = job.vacancies ? `${fmtNum(job.vacancies)} post${job.vacancies === 1 ? "" : "s"}` : "";
    const loc = job.location && job.location !== "Check notification" ? job.location : "";
    const tags = [
      isNew(job.addedOn) ? `<span class="chip new">New</span>` : "",
      ...f.branches.map((b) => `<span class="chip branch">${esc(b)}</span>`),
      f.engg && !f.branches.length ? `<span class="chip branch">Engineering</span>` : "",
      `<span class="chip grey">${esc(job.category)}</span>`,
      filled ? `<span class="chip" style="background:var(--green-bg);color:var(--green)">✓ Filled</span>` : "",
    ].join("");
    return `
      <article class="card" data-open="${esc(job.id)}" style="--i:${Math.min(i, 12)}">
        <div class="card-row">
          ${avatar(job)}
          <div class="card-main">
            <h3>${esc(job.title)}</h3>
            <div class="org">${esc([job.org, loc, posts].filter(Boolean).join(" · "))}</div>
          </div>
          ${removedView ? "" : bookmarkBtn(job)}
        </div>
        <div class="deadline">
          <div class="deadline-top">
            <b class="${st.cls}">${esc(st.text)}</b>
            <span class="muted">${job.formEnd ? `Last date ${fmtShort(job.formEnd)}` : ""}</span>
          </div>
          <div class="bar"><i class="${st.cls}" style="width:${st.key === "closed" ? 100 : windowProgress(job)}%"></i></div>
        </div>
        <div class="meta">
          <span class="${salary ? "sal" : "missing"}">💰 ${esc(salary || "Salary not added")}</span>
          ${job.minQualification ? `<span>🎓 ${esc(job.minQualification)}+</span>` : ""}
          ${expLabel(job) ? `<span class="${needsExp(job) ? "exp-need" : job.expYears === 0 ? "exp-none" : "missing"}">🧑‍💼 ${esc(expLabel(job))}</span>` : ""}
        </div>
        <div class="chips">${tags}</div>
        ${el.ok === false ? `<div class="warn small" style="margin-top:6px">⚠ May not be eligible: ${esc(el.reasons.join("; "))}</div>` : ""}
        <div class="actions">
          ${removedView
            ? `<button class="btn" data-act="restore" data-id="${esc(job.id)}">Restore</button>`
            : `<button class="btn primary ${filled ? "on" : ""}" data-act="fill" data-id="${esc(job.id)}">${filled ? "✓ Filled" : "Mark as filled"}</button>
               <button class="btn ghost" data-act="remove" data-id="${esc(job.id)}">✕ Not for me</button>
               <button class="btn soft push" data-open="${esc(job.id)}">Details</button>`}
        </div>
      </article>`;
  }

  // ---------- filtering ----------
  function baseList() {
    const showClosed = $("f-closed").checked;
    const showDrafts = $("f-drafts").checked;
    return JOBS.filter((j) => !isRemoved(j.id) && !isSaved(j.id) &&
      (showDrafts || !j.draft || isFilled(j.id)) &&
      (showClosed || formStatus(j).key !== "closed"));
  }
  function matchesField(j) {
    if (F.field !== "engg") return true;
    const f = j._f;
    if (!f.engg) return F.anyGrad && f.anyGrad;
    if (!F.branches.length) return true;
    if (!f.branches.length) return F.unspecified;
    return f.branches.some((b) => F.branches.includes(b));
  }
  function inWeek(j) { const e = daysUntil(j.formEnd); return e != null && e >= 0 && e <= 7; }
  function matchesRest(j, q) {
    if ($("f-category").value && j.category !== $("f-category").value) return false;
    if (F.eligible && eligibility(j).ok === false) return false;
    if (F.week && !inWeek(j)) return false;
    if (F.onlyNew && !isNew(j.addedOn)) return false;
    if (F.fresher && needsExp(j)) return false;
    if (q && ![j.title, j.org, j.location, j.category, j.description, j.eligibility, j.salary,
      ...(j._f ? j._f.branches : [])].join(" ").toLowerCase().includes(q)) return false;
    return true;
  }
  function sortList(list) {
    const sort = $("f-sort").value;
    const order = { open: 0, upcoming: 1, closed: 2 };
    return list.sort((a, b) => {
      if (sort === "newest") return (b.addedOn || "").localeCompare(a.addedOn || "");
      if (sort === "posts") return (b.vacancies || 0) - (a.vacancies || 0);
      const sa = formStatus(a).key, sb = formStatus(b).key;
      if (sa !== sb) return order[sa] - order[sb];
      return (a.formEnd || "9999").localeCompare(b.formEnd || "9999");
    });
  }
  function groupOf(j) {
    const st = formStatus(j);
    if (st.key === "closed") return ["closed", "Closed", ""];
    if (st.key === "upcoming") return ["upcoming", "Opening soon", "open"];
    if (st.end == null) return ["nodate", "Last date not given", ""];
    if (st.end <= 3) return ["d3", "Closing in 3 days", "urgent"];
    if (st.end <= 7) return ["d7", "Closing this week", "soon"];
    if (st.end <= 30) return ["d30", "This month", "open"];
    return ["later", "Later", "open"];
  }

  // ---------- JOBS view ----------
  const PAGE = 40;
  let pageSize = PAGE;

  function chipBtn(label, n, on, data, cls = "") {
    return `<button class="fchip ${cls} ${on ? "on" : ""}" ${data}>${esc(label)}${n != null ? `<span class="n">${fmtNum(n)}</span>` : ""}</button>`;
  }

  function renderChips(base, q) {
    const rest = base.filter((j) => matchesRest(j, q));
    const engg = rest.filter((j) => j._f.engg);
    let html = chipBtn("🛠 Engineering", engg.length, F.field === "engg", `data-field="engg"`) +
      chipBtn("All jobs", rest.length, F.field === "all", `data-field="all"`);
    if (F.field === "engg") {
      html += `<span class="chip-sep"></span>` + chipBtn("All branches", null, !F.branches.length, `data-branch=""`, "sub");
      for (const b of FIELDS.BRANCH_NAMES) {
        html += chipBtn(b, engg.filter((j) => j._f.branches.includes(b)).length, F.branches.includes(b), `data-branch="${esc(b)}"`, "sub");
      }
      html += `<span class="chip-sep"></span>`;
      if (F.branches.length)
        html += chipBtn("Branch not stated", engg.filter((j) => !j._f.branches.length).length, F.unspecified, `data-toggle="unspecified"`, "sub");
      html += chipBtn("+ Any-graduate jobs", rest.filter((j) => !j._f.engg && j._f.anyGrad).length, F.anyGrad, `data-toggle="anyGrad"`, "sub");
    }
    $("field-chips").innerHTML = html;
    $("quick-chips").innerHTML =
      chipBtn("✅ Eligible for me", null, F.eligible, `data-toggle="eligible"`, "sub") +
      chipBtn("⏰ Closing this week", null, F.week, `data-toggle="week"`, "sub") +
      chipBtn("✨ New since last visit", null, F.onlyNew, `data-toggle="onlyNew"`, "sub") +
      chipBtn("🧑‍🎓 No experience needed", null, F.fresher, `data-toggle="fresher"`, "sub");
  }

  function greeting() {
    const h = new Date().getHours();
    return h < 5 ? "Burning the midnight oil" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  }

  function renderHero(scope) {
    const open = scope.filter((j) => formStatus(j).key !== "closed");
    const week = open.filter(inWeek).length;
    const fresh = open.filter((j) => isNew(j.addedOn)).length;
    const field = F.field === "engg" ? (F.branches.length ? F.branches.join(" / ") + " engineering" : "engineering") : "government";
    $("hero").innerHTML = `
      <h2>${greeting()} 👋</h2>
      <p><b>${fmtNum(open.length)}</b> ${esc(field)} jobs are open right now.</p>
      <div class="tiles">
        <button class="tile ${F.week ? "on" : ""}" data-toggle="week"><b>${fmtNum(week)}</b><span>Closing this week</span></button>
        <button class="tile ${F.onlyNew ? "on" : ""}" data-toggle="onlyNew"><b>${fmtNum(fresh)}</b><span>New since last visit</span></button>
        <a class="tile" href="#saved" style="text-decoration:none"><b>${state.saved.length}</b><span>In Maybe</span></a>
        <a class="tile" href="#mine" style="text-decoration:none"><b>${state.filled.length}</b><span>Forms filled</span></a>
      </div>`;
  }

  function renderCarousel(scope) {
    const soon = scope.filter((j) => { const e = daysUntil(j.formEnd); return e != null && e >= 0 && e <= 3 && !isFilled(j.id); })
      .sort((a, b) => a.formEnd.localeCompare(b.formEnd)).slice(0, 10);
    const show = soon.length >= 2 && !F.week && !($("f-search").value || "").trim();
    $("soon-wrap").hidden = !show;
    if (!show) return;
    $("soon").innerHTML = soon.map((j) => {
      const e = daysUntil(j.formEnd);
      const pct = Math.round(((3 - e) / 3) * 75 + 25);
      return `<button class="mini" data-open="${esc(j.id)}">
        <div class="ring" style="--p:${pct}"><b>${e === 0 ? "!" : e + "d"}</b></div>
        <h4>${esc(j.title)}</h4>
        <small>${e === 0 ? "Last day today" : `Closes ${relDays(e)}`}${j.vacancies ? ` · ${fmtNum(j.vacancies)} post${j.vacancies === 1 ? "" : "s"}` : ""}</small>
      </button>`;
    }).join("");
  }

  function renderAll() {
    const q = ($("f-search").value || "").trim().toLowerCase();
    const base = baseList();
    renderChips(base, q);
    const scope = base.filter((j) => matchesField(j));
    renderHero(scope);
    renderCarousel(scope);

    const list = sortList(scope.filter((j) => matchesRest(j, q)));
    let hint = "";
    if (F.eligible && !state.profile.qual && !state.profile.dob)
      hint = `<p class="muted small">Add your date of birth and qualification under "More filters &amp; my details" so "Eligible for me" can work.</p>`;

    const shown = list.slice(0, pageSize);
    const more = list.length - shown.length;
    const grouped = $("f-sort").value === "closing";
    let html = hint, lastGroup = null;
    shown.forEach((j, i) => {
      if (grouped) {
        const [key, label, cls] = groupOf(j);
        if (key !== lastGroup) {
          const n = list.filter((x) => groupOf(x)[0] === key).length;
          html += `<div class="group-head ${cls}"><span class="dot"></span>${esc(label)} <small>${fmtNum(n)}</small></div>`;
          lastGroup = key;
        }
      }
      html += jobCard(j, i);
    });
    if (!list.length) {
      html += `<div class="empty"><span class="big-emoji">🔎</span><b>No jobs match</b>Try another branch or clear the filters.<br><br>
        <button class="btn soft" id="clear-filters">Clear filters</button></div>`;
    } else {
      html = `<p class="muted small" style="margin:10px 4px 0">Showing ${fmtNum(shown.length)} of ${fmtNum(list.length)} jobs</p>` + html;
    }
    if (more > 0) html += `<button class="btn wide soft" id="show-more">Show ${Math.min(more, PAGE)} more · ${fmtNum(more)} left</button>`;
    $("job-list").innerHTML = html;

    const removed = JOBS.filter((j) => isRemoved(j.id));
    const btn = $("toggle-removed");
    btn.hidden = removed.length === 0;
    const openRemoved = !$("removed-list").hidden;
    btn.textContent = openRemoved ? "Hide removed jobs" : `Show ${removed.length} hidden job${removed.length > 1 ? "s" : ""}`;
    $("removed-list").innerHTML = openRemoved
      ? `<div class="removed">${removed.map((j, i) => jobCard(j, i, { removedView: true })).join("")}</div>` : "";
    if (!removed.length) $("removed-list").hidden = true;

    const extra = [$("f-category").value, $("f-sort").value !== "closing" ? "sorted" : "",
      $("f-closed").checked ? "incl. closed" : "", !$("f-drafts").checked ? "no auto-added" : ""].filter(Boolean);
    const prof = [userAge() != null ? `age ${userAge()}` : "", state.profile.qual || ""].filter(Boolean);
    $("more-summary").textContent = [...extra, ...prof].length ? `(${[...extra, ...prof].join(", ")})` : "";
  }

  // ---------- news ----------
  function renderHeadlines() {
    const items = FEED.headlines || [];
    const newCount = items.filter((h) => isNew(h.date)).length;
    $("headlines-meta").textContent = `(${items.length}${newCount ? `, ${newCount} new` : ""})`;
    $("headlines").innerHTML = items.length ? items.map(newsItem).join("")
      : `<li class="muted">No headlines yet. Run <code>npm run fetch</code>.</li>`;
  }
  function newsItem(n) {
    return `<li>
      <a href="${safeUrl(n.url)}" target="_blank" rel="noopener">${esc(n.title || n.text)}</a>
      ${isNew(n.date) ? `<span class="badge new">New</span>` : ""}
      ${ADMIT_RE.test(n.title || n.text) ? `<span class="badge admit">Admit card</span>` : ""}
      <div class="meta-line">${n.date ? fmt(new Date(n.date)) : ""}${n.source ? " · " + esc(n.source) : ""}</div>
    </li>`;
  }
  function updatesFor(job) {
    const manual = (job.updates || []).map((u) => ({
      text: u.text, url: u.url, date: u.date, source: "Saved note", sortDate: parseDay(u.date) || new Date(0),
    }));
    const seen = new Set();
    const auto = [...((FEED.jobNews || {})[job.id] || []), ...(job.sources || [])]
      .filter((n) => !seen.has(n.title) && seen.add(n.title))
      .map((n) => ({ title: n.title, url: n.url, date: n.date, source: n.source, sortDate: new Date(n.date) }));
    return manual.concat(auto).sort((a, b) => b.sortDate - a.sortDate);
  }

  // ---------- details sheet ----------
  let sheetId = null;
  function openSheet(id) {
    const job = BY_ID.get(id);
    if (!job) return;
    sheetId = id;
    const st = formStatus(job);
    const el = eligibility(job);
    const filled = isFilled(id), saved = isSaved(id);
    const f = job._f || { branches: [] };
    const ups = updatesFor(job).slice(0, 6);
    const examVal = job.examDate ? fmt(job.examDate) : job.draft ? "Not added yet" : examText(job);
    const official = job.draft ? job.officialSite : job.officialLink;
    $("sheet-body").innerHTML = `
      <div class="card-row" style="margin-top:6px">${avatar(job)}
        <div class="card-main"><h2 id="sheet-title">${esc(job.title)}</h2>
          <div class="org" style="white-space:normal">${esc([job.org, job.location, job.category].filter(Boolean).join(" · "))}</div></div>
      </div>
      <div class="chips" style="margin-top:10px">
        ${f.branches.map((b) => `<span class="chip branch">${esc(b)}</span>`).join("")}
        ${(job.examLevels || []).filter((x) => x.length <= 40).map((x) => `<span class="chip">${esc(x)}</span>`).join("")}
      </div>
      <div class="stats">
        <div class="stat"><span>Last date</span><b class="${st.cls === "urgent" ? "warn" : ""}">${job.formEnd ? fmt(job.formEnd) : "Not added yet"}</b></div>
        <div class="stat"><span>Status</span><b>${esc(st.text)}</b></div>
        <div class="stat"><span>Posts</span><b>${job.vacancies ? fmtNum(job.vacancies) : "—"}</b></div>
        <div class="stat"><span>Form start</span><b>${job.formStart ? fmt(job.formStart) : "Open now"}</b></div>
        <div class="stat"><span>Exam</span><b>${esc(examVal)}</b></div>
        <div class="stat"><span>Qualification</span><b>${esc(job.minQualification ? job.minQualification + "+" : "See below")}</b></div>
        <div class="stat wide"><span>Experience</span><b>${esc(expLabel(job) || "Not added yet")}</b></div>
      </div>
      ${el.ok === false ? `<p class="warn small">⚠ You may not be eligible: ${esc(el.reasons.join("; "))}</p>` : ""}
      <dl class="facts">
        <dt>💰 Salary</dt><dd>${esc(job.salary)}</dd>
        <dt>🎓 Eligibility</dt><dd>${esc(job.eligibility)}</dd>
        <dt>🧑‍💼 Experience</dt><dd>${esc(job.experience || expLabel(job) || "Not added yet")}</dd>
        <dt>🧰 ${job.draft && !job.via ? "Headline" : "Work"}</dt><dd>${esc(job.description)}</dd>
      </dl>
      ${ups.length ? `<h3 style="margin:16px 0 4px;font-size:14px">📣 Latest updates</h3><ul class="news">${ups.map(newsItem).join("")}</ul>` : ""}
      ${job.draft ? `<div class="note">${job.via ? `Collected automatically from ${esc(job.via)}.` : "Read from a news headline."} Confirm on the official notification before applying.</div>` : ""}
      <div class="sheet-actions">
        <button class="btn primary ${filled ? "on" : ""}" data-act="fill" data-id="${esc(id)}">${filled ? "✓ Filled" : "Mark as filled"}</button>
        <button class="btn ${saved ? "soft" : ""}" data-act="save" data-id="${esc(id)}">${saved ? "🤔 In Maybe" : "🤔 Maybe"}</button>${saved ? `<a class="btn soft" href="#saved" data-goto-maybe="${esc(id)}">Compare &amp; decide →</a>` : ""}
        ${official ? `<a class="btn" href="${safeUrl(official)}" target="_blank" rel="noopener">Official site ↗</a>` : ""}
        ${job.draft ? `<a class="btn" href="${safeUrl(job.officialLink)}" target="_blank" rel="noopener">${job.via ? "Full details ↗" : "Read news ↗"}</a>` : ""}
      </div>`;
    $("sheet").hidden = false;
    $("sheet-backdrop").hidden = false;
    document.body.classList.add("sheet-open");
    $("sheet-body").scrollTop = 0;
  }
  function closeSheet() {
    sheetId = null;
    $("sheet").hidden = true;
    $("sheet-backdrop").hidden = true;
    document.body.classList.remove("sheet-open");
  }

  // ---------- MAYBE view (jobs you're deciding on; stored in state.saved) ----------
  const extraCache = new Map();   // id -> Promise of the long-form details
  function loadExtra(job) {
    if (!job.hasExtra) return Promise.resolve(null);
    if (!extraCache.has(job.id)) {
      extraCache.set(job.id, fetch(`data/details/${encodeURIComponent(job.id)}.json?v=${encodeURIComponent(FEED.fetchedAt || "")}`)
        .then((r) => (r.ok ? r.json() : null)).catch(() => null));
    }
    return extraCache.get(job.id);
  }

  const SECTION_META = {
    rounds: ["🪜", "Selection rounds"], pattern: ["🧮", "Exam pattern"], syllabus: ["📚", "Syllabus"],
    vacancies: ["👥", "Vacancies"], eligibility: ["🎓", "Who can apply"], cannot: ["🚫", "Who cannot apply"],
    age: ["🎂", "Age limit"], pay: ["💰", "Pay"], fee: ["💳", "Application fee"], dates: ["📅", "Important dates"],
    apply: ["📝", "How to apply"], documents: ["📎", "Documents needed"], notes: ["⚠️", "Things to note"],
  };
  const SECTION_ORDER = ["rounds", "pattern", "syllabus", "eligibility", "cannot", "age", "vacancies", "pay", "fee", "dates", "documents", "apply", "notes"];

  function tableHtml(rows) {
    const [head, ...body] = rows;
    return `<div class="tbl-wrap"><table class="tbl"><thead><tr>${head.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
      <tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  // Sections from the job page, plus anything hand-entered in data/jobs.js.
  function buildSections(job, extra) {
    const map = {};
    for (const s of (extra && extra.sections) || []) (map[s.kind] = map[s.kind] || []).push(s);
    if ((job.syllabus || []).length && !map.syllabus)
      map.syllabus = [{ items: job.syllabus.map((s) => `${s.stage}: ${s.topics.join(", ")}`), tables: [], subs: [] }];
    if ((job.examLevels || []).length && !map.rounds)
      map.rounds = [{ items: job.examLevels, tables: [], subs: [] }];
    if ((job.materials || []).length)
      map.materials = [{ links: job.materials, items: [], tables: [], subs: [] }];
    return map;
  }

  function sectionHtml(kind, list, open) {
    const [icon, label] = kind === "materials" ? ["📖", "Study material"] : SECTION_META[kind];
    const body = list.map((s) => `
      ${s.subs && s.subs.length && s.subs.length <= 4 ? `<p class="muted small">${s.subs.map(esc).join(" · ")}</p>` : ""}
      ${s.items.length ? `<ul class="syllabus">${s.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      ${(s.tables || []).map(tableHtml).join("")}
      ${(s.links || []).map((m) => `<p><a href="${safeUrl(m.url)}" target="_blank" rel="noopener">${esc(m.label)} ↗</a></p>`).join("")}`).join("");
    return `<details class="acc" ${open ? "open" : ""}><summary>${icon} ${esc(label)}</summary>${body}</details>`;
  }

  // Round names for the visual stepper, from the "Selection rounds" section or the job's stages.
  function roundNames(job, map) {
    const src = (map.rounds && map.rounds[0] && map.rounds[0].items) || job.examLevels || [];
    const short = src.filter((x) => x.length <= 70 && !/^(the|candidates|selection will|all candidates|merit)/i.test(x));
    return (short.length ? short : src.length === 1 ? src : []).slice(0, 6)
      .map((x) => x.replace(/\s*\(.*?\)\s*/g, " ").replace(/[.;]$/, "").trim().slice(0, 40));
  }

  function checkRow(ok, text) {
    const icon = ok === true ? "✅" : ok === false ? "❌" : "❔";
    return `<li class="${ok === false ? "bad" : ok === true ? "good" : ""}"><span>${icon}</span><div>${text}</div></li>`;
  }

  function decisionHtml(job, extra) {
    const st = formStatus(job);
    const el = eligibility(job);
    const map = buildSections(job, extra);
    const rounds = roundNames(job, map);
    const feeSec = map.fee && map.fee[0];
    const feeTxt = (/Fee: ([^.]+)/.exec(job.eligibility || "") || [])[1] ||
      (feeSec && feeSec.tables[0] && feeSec.tables[0].slice(1, 3).map((r) => `${r[0]}: ${r[r.length - 1]}`).join(" · ")) ||
      (feeSec && feeSec.items[0] && feeSec.items[0].length < 120 ? feeSec.items[0] : "");
    const feeOk = feeTxt && /\d|nil|no fee|free|exempt/i.test(feeTxt) ? feeTxt : "";
    const links = ((extra && extra.links) || []).slice(0, 4);
    const profileSet = state.profile.qual || state.profile.dob;
    const eligText = el.ok === false ? `May not be eligible: ${esc(el.reasons.join("; "))}`
      : el.ok === true ? "Looks like you're eligible (age &amp; qualification)"
      : profileSet ? "Couldn't fully check eligibility. Read “Who can apply”."
      : `Add your age &amp; qualification under Jobs → More filters to check eligibility`;
    const days = st.end;
    const checks = [
      checkRow(el.ok, eligText),
      checkRow(days == null ? null : days >= 3, days == null ? "Last date not given" : days < 0 ? "Form has closed" :
        `${days === 0 ? "Last day today" : `${days} day${days === 1 ? "" : "s"} left`} to apply (${fmt(job.formEnd)})`),
      checkRow(shortSalary(job.salary) ? true : null, `Salary: ${esc(shortSalary(job.salary) || "not given")}`),
      checkRow(job.expYears === 0 ? true : needsExp(job) && !job.expVaries ? false : null,
        `${esc(expLabel(job) || "Experience not added yet")}${job.experience && job.expYears !== 0 ? `<small class="exp-detail">${esc(job.experience)}</small>` : ""}`),
      checkRow(job.vacancies ? true : null, job.vacancies ? `${fmtNum(job.vacancies)} post${job.vacancies === 1 ? "" : "s"}` : "Number of posts not given"),
      feeOk ? checkRow(null, `Fee: ${esc(feeOk.slice(0, 120))}`) : "",
      checkRow(rounds.length || map.rounds ? true : null, rounds.length ? `${rounds.length} selection round${rounds.length === 1 ? "" : "s"}`
        : map.rounds ? "Selection process explained below" : "Selection rounds not given"),
    ].join("");
    const stepper = rounds.length ? `<div class="rounds">${rounds.map((r, i) =>
      `<div class="round"><b>${i + 1}</b><span>${esc(r)}</span></div>`).join(`<i class="arrow">→</i>`)}</div>` : "";
    const order = [...SECTION_ORDER, "materials"].filter((k) => map[k]);
    const sections = order.map((k, i) => sectionHtml(k, map[k], i < 2 && (k === "rounds" || k === "pattern"))).join("");
    return `
      <ul class="checklist">${checks}</ul>
      ${stepper}
      ${sections || `<p class="muted small">${job.hasExtra === undefined && job.draft
        ? "Detailed sections for this job will appear after the next data refresh."
        : "No detailed sections found for this job. Check the official notification."}</p>`}
      <div class="link-row">
        ${links.map((l) => `<a class="btn soft" href="${safeUrl(l.url)}" target="_blank" rel="noopener">${esc(/pdf|notification|advertisement/i.test(l.label) ? "📄 Notification PDF" : /apply/i.test(l.label) ? "📝 Apply online" : /website/i.test(l.label) ? "🌐 Official website" : l.label)} ↗</a>`).join("")}
        ${!map.syllabus ? `<a class="btn" href="https://www.google.com/search?q=${encodeURIComponent(`${job.title.replace(/\s*\(.*?\)/g, "")} syllabus exam pattern ${new Date().getFullYear()}`)}" target="_blank" rel="noopener">🔎 Find syllabus ↗</a>` : ""}
        ${job.draft && job.via ? `<a class="btn" href="${safeUrl(job.officialLink)}" target="_blank" rel="noopener">Full article ↗</a>` : ""}
      </div>
      ${!map.syllabus ? `<p class="muted small" style="margin-top:8px">The syllabus isn't on the job page. It's usually inside the notification PDF.</p>` : ""}`;
  }

  function maybeCard(job, i) {
    const st = formStatus(job);
    const note = (state.notes || {})[job.id] || "";
    return `
      <article class="card maybe-card" id="maybe-${esc(job.id)}" style="--i:${Math.min(i, 12)}">
        <div class="card-row">
          ${avatar(job)}
          <div class="card-main">
            <h3>${esc(job.title)}</h3>
            <div class="org">${esc([job.org, job.location, job.category].filter(Boolean).join(" · "))}</div>
          </div>
          <span class="pill ${st.cls}">${esc(st.text)}</span>
        </div>
        <div class="decision" data-decision="${esc(job.id)}">
          ${job.hasExtra ? `<div class="skeleton"></div><div class="skeleton short"></div>` : decisionHtml(job, null)}
        </div>
        <label class="note-box">✍️ My notes
          <textarea data-note="${esc(job.id)}" rows="2" placeholder="e.g. Ask Rahul if he's applying · Need to check domicile rule">${esc(note)}</textarea>
        </label>
        <div class="decide">
          <span class="muted small">Decided?</span>
          <button class="btn primary" data-act="fill" data-id="${esc(job.id)}">✓ I filled it</button>
          <button class="btn ghost" data-act="remove" data-id="${esc(job.id)}">✕ Not for me</button>
          <button class="btn ghost push" data-act="save" data-id="${esc(job.id)}">Remove from Maybe</button>
        </div>
      </article>`;
  }

  let maybeSort = "closing";
  function renderSaved() {
    let list = JOBS.filter((j) => isSaved(j.id));
    if (maybeSort === "added") list.reverse(); else list = sortList(list);
    document.querySelectorAll("[data-msort]").forEach((b) => b.classList.toggle("on", b.dataset.msort === maybeSort));
    $("maybe-sort").hidden = list.length < 2;
    $("saved-list").innerHTML = list.length
      ? list.map(maybeCard).join("")
      : `<div class="empty"><span class="big-emoji">🤔</span><b>Nothing in Maybe yet</b>
          Not sure about a job? Tap the bookmark on it. It'll show up here with the selection rounds, exam pattern,
          syllabus, fee and who can apply, so you can decide.<br><br><a class="btn soft" href="#all">Browse jobs</a></div>`;
    for (const job of list) {
      if (!job.hasExtra) continue;
      loadExtra(job).then((extra) => {
        const box = document.querySelector(`[data-decision="${CSS.escape(job.id)}"]`);
        if (box) box.innerHTML = decisionHtml(job, extra);
      });
    }
  }

  // ---------- MY FORMS view ----------
  function timeline(job, ups) {
    const real = ups.filter((u) => !/^expected/i.test(u.text || ""));
    const exam = daysUntil(job.examDate);
    const admit = real.find((u) => ADMIT_OUT_RE.test(u.title || u.text) && !/\?|kab|when will|expected|soon/i.test(u.title || u.text) && u.sortDate > Date.now() - 90 * DAY);
    const examDone = exam != null && exam < 0;
    const result = real.find((u) => RESULT_RE.test(u.title || u.text) && !ADMIT_RE.test(u.title || u.text) &&
      (!job.examDate || u.sortDate > parseDay(job.examDate)));
    const steps = [
      { label: "Form filled", done: true, sub: state.filledOn[job.id] ? fmtShort(state.filledOn[job.id]) : "" },
      { label: "Admit card", done: !!admit || (exam != null && exam <= 0), sub: admit ? fmtShort(admit.sortDate) : "" },
      { label: "Exam", done: examDone, sub: job.examDate ? fmtShort(job.examDate) : "TBA" },
      { label: "Result", done: !!result, sub: result ? fmtShort(result.sortDate) : "" },
    ];
    const current = steps.findIndex((s) => !s.done);
    let next;
    if (current === 1) next = exam != null && exam <= 14 ? "⏳ Admit card is due soon. Keep an eye on the official site." : "⏳ Waiting for the admit card. We'll show it here when news comes out.";
    else if (current === 2) next = exam === 0 ? "🍀 Exam is today. All the best!" : `📚 Admit card is out. Exam ${exam != null ? relDays(exam) : "date to be announced"}. Time to revise!`;
    else if (current === 3) next = "🤞 Exam done. Waiting for the result.";
    else next = "🎉 Result is out. Check the official site.";
    const html = `<div class="timeline">${steps.map((s, i) => `
      <div class="step ${s.done ? "done" : i === current ? "current" : ""}">
        <div class="bubble">${s.done ? "✓" : i + 1}</div>${esc(s.label)}<small>${esc(s.sub)}</small>
      </div>`).join("")}</div><div class="next-step">${esc(next)}</div>`;
    return { html, admitOut: !!admit && !examDone };
  }

  function formCard(job, i) {
    const d = daysUntil(job.examDate);
    const ups = updatesFor(job);
    const tl = timeline(job, ups);
    const newUps = ups.filter((u) => isNew(u.date)).length;
    const count = d == null
      ? `<div class="exam-count tba"><b>TBA</b><span>exam date</span></div>`
      : d < 0 ? `<div class="exam-count past"><b>✓</b><span>exam done</span></div>`
      : d === 0 ? `<div class="exam-count"><b>Today</b><span>exam day</span></div>`
      : `<div class="exam-count"><b>${d}</b><span>${d === 1 ? "day" : "days"} to exam</span></div>`;
    const syllabus = (job.syllabus || []).length
      ? `<ul class="syllabus">${job.syllabus.map((s) => `<li><b>${esc(s.stage)}:</b> ${s.topics.map(esc).join(", ")}</li>`).join("")}</ul>`
      : `<p class="muted small">Not added yet. See the official notification.</p>`;
    const materials = (job.materials || []).length
      ? `<ul class="syllabus">${job.materials.map((m) => `<li><a href="${safeUrl(m.url)}" target="_blank" rel="noopener">${esc(m.label)}</a></li>`).join("")}</ul>`
      : `<p class="muted small">No study material links yet.</p>`;
    return `
      <article class="card form-card" style="--i:${Math.min(i, 12)}">
        <div class="card-row">
          ${avatar(job)}
          <div class="card-main">
            <h3>${esc(job.title)}</h3>
            <div class="org">${esc(job.org)}</div>
          </div>
          ${count}
        </div>
        <div class="chips">${tl.admitOut ? `<span class="chip" style="background:var(--amber-bg);color:var(--amber)">🎫 Admit card out</span>` : ""}
              ${(job.examLevels || []).filter((x) => x.length <= 32).slice(0, 3).map((x) => `<span class="chip">${esc(x)}</span>`).join("")}</div>
        ${tl.html}
        <details class="acc"><summary>📚 Syllabus</summary>${syllabus}</details>
        <details class="acc"><summary>📖 Study material</summary>${materials}</details>
        <details class="acc" ${newUps ? "open" : ""}><summary><span>📣 Updates (${ups.length})${newUps ? `<span class="dotnew"></span>` : ""}</span></summary>
          ${ups.length ? `<ul class="news">${ups.map(newsItem).join("")}</ul>` : `<p class="muted small">No updates yet.</p>`}</details>
        <div class="actions">
          <button class="btn ghost" data-act="fill" data-id="${esc(job.id)}">Unmark as filled</button>
          <button class="btn soft push" data-open="${esc(job.id)}">Job details</button>
        </div>
      </article>`;
  }

  function renderMine() {
    const list = JOBS.filter((j) => isFilled(j.id));
    const group = (j) => { const d = daysUntil(j.examDate); return d == null ? 1 : d >= 0 ? 0 : 2; };
    list.sort((a, b) => {
      const ga = group(a), gb = group(b);
      if (ga !== gb) return ga - gb;
      if (ga === 0) return a.examDate.localeCompare(b.examDate);
      if (ga === 2) return b.examDate.localeCompare(a.examDate);
      return 0;
    });
    const next = list.find((j) => group(j) === 0);
    const upcoming = list.filter((j) => group(j) === 0).length;
    $("mine-hero").innerHTML = !list.length ? "" : next
      ? `<div class="mine-hero"><div class="big"><div>${daysUntil(next.examDate) === 0 ? "<b style='font-size:20px'>Today</b><span>exam day</span>" : `<b>${daysUntil(next.examDate)}</b><span>day${daysUntil(next.examDate) === 1 ? "" : "s"} to go</span>`}</div></div>
          <div><h2>Next exam: ${esc(next.title)}</h2>
          <p>${esc(fmt(next.examDate))} · ${upcoming} upcoming exam${upcoming === 1 ? "" : "s"} · ${list.length} form${list.length === 1 ? "" : "s"} filled</p></div></div>`
      : `<div class="mine-hero"><div class="big"><div><b>${list.length}</b><span>filled</span></div></div>
          <div><h2>No exam dates yet</h2><p>We'll count down here as soon as dates are announced.</p></div></div>`;
    $("mine-list").innerHTML = list.length ? list.map(formCard).join("")
      : `<div class="empty"><span class="big-emoji">📝</span><b>No forms yet</b>
          When you apply for a job, tap <b style="display:inline">Mark as filled</b>. You'll get an exam countdown, syllabus and admit card updates here.
          <br><br><a class="btn soft" href="#all">Find jobs</a></div>`;
  }

  // ---------- toast & confetti ----------
  let toastTimer;
  function toast(msg, undo) {
    const t = $("toast");
    t.innerHTML = `<span>${esc(msg)}</span>${undo ? `<button id="toast-undo">Undo</button>` : ""}`;
    t.hidden = false;
    t.style.animation = "none"; void t.offsetWidth; t.style.animation = "";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
    if (undo) $("toast-undo").onclick = () => { t.hidden = true; undo(); };
  }
  function confetti(x, y) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const colors = ["#3b6fe0", "#12805a", "#f0a020", "#ff5a5f", "#7c5cff"];
    for (let i = 0; i < 18; i++) {
      const c = document.createElement("i");
      c.className = "confetti";
      const a = (Math.PI * 2 * i) / 18, r = 60 + Math.random() * 60;
      c.style.cssText = `left:${x}px;top:${y}px;background:${colors[i % 5]};--x:${Math.cos(a) * r}px;--y:${Math.sin(a) * r - 40}px;--r:${Math.random() * 720}deg`;
      document.body.appendChild(c);
      setTimeout(() => c.remove(), 950);
    }
  }

  // ---------- routing ----------
  function currentView() { return ({ "#saved": "saved", "#mine": "mine" })[location.hash] || "all"; }
  function updateCounts() {
    document.querySelectorAll('[data-count="saved"]').forEach((e) => { e.textContent = state.saved.length || ""; });
    document.querySelectorAll('[data-count="mine"]').forEach((e) => { e.textContent = state.filled.length || ""; });
  }
  function route() {
    const v = currentView();
    ["all", "saved", "mine"].forEach((x) => { $("view-" + x).hidden = x !== v; });
    document.querySelectorAll("[data-view]").forEach((a) => a.classList.toggle("active", a.dataset.view === v));
    if (v === "all") renderAll();
    if (v === "saved") renderSaved();
    if (v === "mine") renderMine();
    updateCounts();
    if (sheetId) openSheet(sheetId);
  }
  function rerenderKeepScroll() { const y = window.scrollY; route(); window.scrollTo(0, y); }

  function saveFilters() {
    state.filters = Object.assign({}, F, { closed: $("f-closed").checked, drafts: $("f-drafts").checked, sort: $("f-sort").value });
    save();
  }

  // ---------- actions ----------
  function act(kind, id, btn) {
    const job = BY_ID.get(id);
    const name = job ? job.title.slice(0, 40) : "Job";
    if (kind === "save") {
      const card = currentView() === "all" && !isSaved(id) ? btn.closest(".card") : null;
      if (card && !card.classList.contains("leaving")) {
        card.classList.add("leaving");
        setTimeout(() => act("save-now", id, btn), 260);
        return;
      }
      kind = "save-now";
    }
    if (kind === "save-now") {
      toggleIn(state.saved, id); keepCopy(id); save();
      const on = isSaved(id);
      toast(on ? "🤔 Moved to Maybe" : "Removed from Maybe, back in Jobs", () => { toggleIn(state.saved, id); keepCopy(id); save(); rerenderKeepScroll(); });
      rerenderKeepScroll();
      const fresh = document.querySelector(`.icon-btn[data-id="${CSS.escape(id)}"]`);
      if (fresh && on) fresh.classList.add("pop");
    }
    if (kind === "fill") {
      toggleIn(state.filled, id);
      if (isFilled(id)) {
        state.filledOn[id] = new Date().toISOString().slice(0, 10);
        state.saved = state.saved.filter((x) => x !== id);
        const r = btn.getBoundingClientRect();
        confetti(r.left + r.width / 2, r.top + r.height / 2);
        toast("🎉 Added to My forms", () => { toggleIn(state.filled, id); delete state.filledOn[id]; keepCopy(id); save(); rerenderKeepScroll(); });
      } else {
        delete state.filledOn[id];
        toast("Removed from My forms");
      }
      keepCopy(id); save(); rerenderKeepScroll();
    }
    if (kind === "remove") {
      const card = btn.closest(".card");
      const doIt = () => {
        toggleIn(state.removed, id);
        state.filled = state.filled.filter((x) => x !== id);
        state.saved = state.saved.filter((x) => x !== id);
        keepCopy(id); save(); rerenderKeepScroll();
        toast(`Hidden: ${name}`, () => { toggleIn(state.removed, id); save(); rerenderKeepScroll(); });
      };
      if (card) { card.classList.add("leaving"); setTimeout(doIt, 260); } else doIt();
    }
    if (kind === "restore") { toggleIn(state.removed, id); save(); rerenderKeepScroll(); }
  }

  function init() {
    [...new Set(JOBS.map((j) => j.category))].sort().forEach((c) => {
      const o = document.createElement("option"); o.value = o.textContent = c; $("f-category").appendChild(o);
    });
    $("p-dob").value = state.profile.dob || "";
    $("p-qual").value = state.profile.qual || "";
    $("p-relax").value = state.profile.relax || "0";
    $("f-closed").checked = !!state.filters.closed;
    $("f-sort").value = state.filters.sort || "closing";
    $("f-drafts").checked = state.filters.drafts !== false;

    const rerender = () => { pageSize = PAGE; renderAll(); };
    ["p-dob", "p-qual", "p-relax"].forEach((id) => $(id).addEventListener("change", () => {
      state.profile = { dob: $("p-dob").value, qual: $("p-qual").value, relax: $("p-relax").value };
      save(); rerender();
    }));
    ["f-closed", "f-drafts", "f-sort", "f-category"].forEach((id) =>
      $(id).addEventListener("change", () => { saveFilters(); rerender(); }));
    let t;
    $("f-search").addEventListener("input", () => { clearTimeout(t); t = setTimeout(rerender, 150); });

    document.addEventListener("click", (e) => {
      const target = e.target;
      const actBtn = target.closest("button[data-act]");
      if (actBtn) { e.stopPropagation(); act(actBtn.dataset.act, actBtn.dataset.id, actBtn); return; }

      const chip = target.closest(".fchip, .tile[data-toggle]");
      if (chip) {
        if (chip.dataset.field) { F.field = chip.dataset.field; if (F.field !== "engg") F.branches = []; }
        if (chip.dataset.branch !== undefined) {
          const b = chip.dataset.branch;
          F.branches = !b ? [] : F.branches.includes(b) ? F.branches.filter((x) => x !== b) : [...F.branches, b];
        }
        if (chip.dataset.toggle) {
          F[chip.dataset.toggle] = !F[chip.dataset.toggle];
          if (chip.dataset.toggle === "eligible" && F.eligible && !state.profile.qual && !state.profile.dob) $("more-filters").open = true;
        }
        saveFilters(); rerender();
        if (chip.classList.contains("tile")) $("toolbar").scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      if (target.dataset.msort) { maybeSort = target.dataset.msort; renderSaved(); return; }
      const goto = target.closest("[data-goto-maybe]");
      if (goto) {
        e.preventDefault();
        const id = goto.dataset.gotoMaybe;
        closeSheet();
        if (location.hash !== "#saved") location.hash = "#saved";
        setTimeout(() => { const el = document.getElementById("maybe-" + id); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 120);
        return;
      }
      if (target.id === "show-more") { pageSize += PAGE; renderAll(); return; }
      if (target.id === "clear-filters") {
        Object.assign(F, { branches: [], anyGrad: false, unspecified: true, eligible: false, week: false, onlyNew: false, fresher: false });
        $("f-search").value = ""; $("f-category").value = "";
        saveFilters(); rerender(); return;
      }
      if (target.id === "toggle-removed") { $("removed-list").hidden = !$("removed-list").hidden; renderAll(); return; }
      if (target.id === "sheet-close" || target.id === "sheet-backdrop") { closeSheet(); return; }
      if (target.closest("a, details, summary, input, select, label")) return;
      const opener = target.closest("[data-open]");
      if (opener) openSheet(opener.dataset.open);
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheetId) closeSheet(); });
    // Notes on Maybe jobs, saved as you type.
    let noteTimer;
    document.addEventListener("input", (e) => {
      const id = e.target.dataset && e.target.dataset.note;
      if (!id) return;
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => {
        state.notes = state.notes || {};
        if (e.target.value.trim()) state.notes[id] = e.target.value.slice(0, 1000); else delete state.notes[id];
        save();
      }, 300);
    });
    window.addEventListener("hashchange", () => { closeSheet(); route(); window.scrollTo(0, 0); });
    window.addEventListener("scroll", () => { $("to-top").hidden = window.scrollY < 900; }, { passive: true });
    $("to-top").addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));

    // Swipe the sheet down to close it (phones).
    let startY = null;
    $("sheet").addEventListener("touchstart", (e) => { if ($("sheet-body").scrollTop <= 0) startY = e.touches[0].clientY; }, { passive: true });
    $("sheet").addEventListener("touchmove", (e) => {
      if (startY == null) return;
      const dy = e.touches[0].clientY - startY;
      if (dy > 0) $("sheet").style.transform = `translate(-50%, ${dy}px)`;
    }, { passive: true });
    $("sheet").addEventListener("touchend", (e) => {
      if (startY == null) return;
      const dy = e.changedTouches[0].clientY - startY;
      $("sheet").style.transform = "";
      startY = null;
      if (dy > 90) closeSheet();
    });

    const fetched = FEED.fetchedAt ? new Date(FEED.fetchedAt) : null;
    const stale = fetched && Date.now() - fetched > 2 * DAY;
    if (fetched) {
      const hrs = Math.round((Date.now() - fetched) / 3600000);
      $("updated").textContent = `Updated ${hrs < 1 ? "just now" : hrs < 48 ? `${hrs}h ago` : fmt(fetched)}`;
    }
    $("data-info").innerHTML =
      `${CURATED.length} hand-checked jobs · ${fmtNum(DRAFTS.length)} auto-added` +
      ` · Data fetched ${fetched ? esc(fetched.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })) : "never"}` +
      (stale ? ` <span class="warn">(old, run npm run fetch)</span>` : "");

    renderHeadlines();
    route();
  }

  try {
    init();
  } catch (e) {
    console.error(e);
    const list = document.getElementById("job-list");
    if (list) list.innerHTML = `<div class="empty">Something went wrong loading the jobs. Try refreshing the page.
      <div class="small">${esc(e.message)}</div></div>`;
  }
})();
