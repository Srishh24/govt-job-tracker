(function () {
  "use strict";

  const CURATED = (window.JOBS_DATA && window.JOBS_DATA.jobs) || [];
  const FEED = window.FEED_DATA || { headlines: [], jobNews: {} };
  const DRAFTS = FEED.drafts || [];
  const STORE_KEY = "govt-job-tracker:v1";
  const QUAL_RANK = { "10th": 1, "12th": 2, "Diploma": 3, "Graduate": 4, "Post Graduate": 5 };
  const DAY = 86400000;

  // ---------- storage ----------
  const state = Object.assign(
    { filled: [], removed: [], profile: {}, filters: {}, lastVisit: null, savedDrafts: {} },
    safeParse(localStorage.getItem(STORE_KEY))
  );

  // Auto-added jobs disappear from the feed after a while. Keep a saved copy of the ones you filled
  // so they stay on "My forms".
  const liveIds = new Set([...CURATED, ...DRAFTS].map((j) => j.id));
  const JOBS = [
    ...CURATED,
    ...DRAFTS,
    ...Object.values(state.savedDrafts).filter((d) => !liveIds.has(d.id) && state.filled.includes(d.id)),
  ];
  // Engineering / branch tags, worked out once per job from its title, eligibility and description.
  const FIELDS = window.JOB_FIELDS || { classify: () => ({ engg: false, branches: [], anyGrad: false }), BRANCH_NAMES: [] };
  for (const j of JOBS) {
    // Post name + qualification only. The work description often talks about the employer, not the post.
    const post = j.via ? (j.title.split(" – ")[1] || j.title) : j.title;
    j._f = FIELDS.classify([post, j.eligibility, j.draft && !j.via ? j.description : "",
      (j.examLevels || []).join(" ")].join(" "));
  }

  // Filters: field defaults to Engineering.
  const F = Object.assign({ field: "engg", branches: [], anyGrad: false, unspecified: true,
    eligible: false, week: false, onlyNew: false }, state.filters);

  // Anything newer than the previous visit is marked "New". First visit: last 3 days.
  const prevVisit = state.lastVisit ? Date.parse(state.lastVisit) : Date.now() - 3 * DAY;
  state.lastVisit = new Date().toISOString();
  save();

  function safeParse(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  const isFilled = (id) => state.filled.includes(id);
  const isRemoved = (id) => state.removed.includes(id);
  function toggleIn(list, id) {
    const i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1); else list.push(id);
  }

  // ---------- helpers ----------
  // A missing element (e.g. an old cached index.html) must not stop the whole page from rendering.
  const dummy = () => {
    const el = document.createElement("div");
    el.checked = true; el.value = "";
    return el;
  };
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
  function fmt(d) {
    d = typeof d === "string" ? parseDay(d) : d;
    return d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "TBA";
  }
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

  // ---------- form status & eligibility ----------
  function formStatus(job) {
    const start = daysUntil(job.formStart);
    const end = daysUntil(job.formEnd);
    if (start != null && start > 0) return { key: "upcoming", cls: "", text: `Opens ${relDays(start)}`, end };
    if (end == null && job.draft) return { key: "open", cls: "", text: "Check dates", end };
    if (end == null) return { key: "open", cls: "open", text: "Form open", end };
    if (end < 0) return { key: "closed", cls: "closed", text: "Closed", end };
    if (end === 0) return { key: "open", cls: "urgent", text: "Last day today", end };
    if (end <= 2) return { key: "open", cls: "urgent", text: `${end} day${end > 1 ? "s" : ""} left`, end };
    if (end <= 7) return { key: "open", cls: "soon", text: `${end} days left`, end };
    return { key: "open", cls: "open", text: `${end} days left`, end };
  }

  function userAge() {
    const dob = parseDay(state.profile.dob);
    if (!dob) return null;
    const t = today();
    let age = t.getFullYear() - dob.getFullYear();
    if (t < new Date(t.getFullYear(), dob.getMonth(), dob.getDate())) age--;
    return age;
  }

  // Returns { ok: true | false | null, reasons: [] }. null = not enough profile info.
  function eligibility(job) {
    const reasons = [];
    const age = userAge();
    const relax = +state.profile.relax || 0;
    const qual = QUAL_RANK[state.profile.qual];
    if (job.restricted) reasons.push(job.restricted);
    if (qual && job.minQualification && qual < QUAL_RANK[job.minQualification])
      reasons.push(`Needs ${job.minQualification}`);
    if (age != null && job.ageMin != null && age < job.ageMin) reasons.push(`Min age ${job.ageMin}`);
    if (age != null && job.ageMax != null && age > job.ageMax + relax)
      reasons.push(`Max age ${job.ageMax}${relax ? ` (+${relax} relaxation)` : ""}`);
    if (reasons.length) return { ok: false, reasons };
    return { ok: qual && age != null ? true : null, reasons };
  }

  // ---------- rendering: shared bits ----------
  function examText(job) {
    return job.examDateText || (job.examDate ? fmt(job.examDate) : "TBA");
  }
  function siteLink(job) {
    if (!job.draft) return `<a href="${safeUrl(job.officialLink)}" target="_blank" rel="noopener">Official site ↗</a>`;
    const label = job.via ? `Full details (${esc(job.via)}) ↗` : "Read news ↗";
    const official = job.officialSite
      ? `<a href="${safeUrl(job.officialSite)}" target="_blank" rel="noopener">Official site ↗</a>` : "";
    return `<span class="links">${official}<a href="${safeUrl(job.officialLink)}" target="_blank" rel="noopener">${label}</a></span>`;
  }
  function chips(list) {
    return list && list.length
      ? `<div class="chips">${list.map((x) => `<span class="chip">${esc(x)}</span>`).join("")}</div>` : "";
  }

  // ---------- ALL JOBS ----------
  const PAGE = 40;
  let pageSize = PAGE;

  function shortSalary(s) {
    if (!s || s === "Not added yet") return null;
    return s.replace(/\s+/g, " ").replace(/^(Rs\.?|INR)\s*/i, "₹").slice(0, 70);
  }

  function jobCard(job, { removedView = false } = {}) {
    const st = formStatus(job);
    const el = eligibility(job);
    const filled = isFilled(job.id);
    const f = job._f || { branches: [] };
    const salary = shortSalary(job.salary);
    const posts = job.vacancies ? `${Number(job.vacancies).toLocaleString("en-IN")} post${job.vacancies === 1 ? "" : "s"}` : null;
    const qual = job.minQualification ? `${job.minQualification}+` : null;
    const accent = filled ? "filled" : st.cls === "urgent" ? "urgent" : st.cls === "soon" ? "soon" : "";

    const tags = [
      `<span class="chip grey">${esc(job.category)}</span>`,
      job.location && job.location !== "Check notification" ? `<span class="chip grey">${esc(job.location)}</span>` : "",
      ...f.branches.map((b) => `<span class="chip branch">${esc(b)}</span>`),
      f.engg && !f.branches.length ? `<span class="chip branch">Engineering</span>` : "",
      ...(job.examLevels || []).filter((x) => x.length <= 32).slice(0, 4).map((x) => `<span class="chip">${esc(x)}</span>`),
    ].join("");

    const examVal = job.examDate ? fmt(job.examDate) : job.draft ? "Not added yet" : examText(job);
    return `
      <article class="card ${accent} ${job.draft ? "draft" : ""}">
        <div class="card-head">
          <div>
            <h2>${esc(job.title)}${isNew(job.addedOn) ? `<span class="badge new">New</span>` : ""}</h2>
            <div class="org">${esc(job.org)}${posts ? ` · ${posts}` : ""}</div>
          </div>
          <span class="badge ${st.cls}">${esc(st.text)}</span>
        </div>

        <div class="keyfacts">
          <div class="kf ${job.formEnd ? "" : "missing"}"><span>Last date</span>
            <b>${job.formEnd ? fmt(job.formEnd) : "Not added yet"}</b></div>
          <div class="kf salary ${salary ? "" : "missing"}"><span>Salary</span>
            <b title="${esc(job.salary)}">${esc(salary || "Not added yet")}</b></div>
          <div class="kf ${qual ? "" : "missing"}"><span>Qualification</span><b>${esc(qual || "See details")}</b></div>
        </div>

        <div class="chips">${tags}</div>
        ${el.ok === false ? `<div class="warn small">You may not be eligible: ${esc(el.reasons.join("; "))}</div>` : ""}

        <details class="details">
          <summary>Eligibility, work &amp; dates</summary>
          <dl class="facts">
            <dt>Salary</dt><dd>${esc(job.salary)}</dd>
            <dt>Eligibility</dt><dd>${esc(job.eligibility)}</dd>
            <dt>${job.draft && !job.via ? "Headline" : "Work"}</dt><dd>${esc(job.description)}</dd>
            <dt>Form start</dt><dd>${job.formStart ? fmt(job.formStart) : job.draft && !job.via ? "Not added yet" : "Open now"}</dd>
            <dt>Exam</dt><dd>${esc(examVal)}</dd>
          </dl>
          ${job.draft ? `<div class="note">${job.via
            ? `Collected automatically from ${esc(job.via)}. Confirm on the official notification.`
            : "Read from a news headline. Check the news or official notification."}</div>` : ""}
        </details>

        <div class="actions">
          ${removedView
            ? `<button class="btn" data-act="restore" data-id="${esc(job.id)}">Restore</button>`
            : `<button class="btn primary ${filled ? "on" : ""}" data-act="fill" data-id="${esc(job.id)}">${filled ? "✓ Filled" : "Mark as filled"}</button>
               <button class="btn ghost" data-act="remove" data-id="${esc(job.id)}" title="Hide this job">✕ Not for me</button>`}
          ${siteLink(job)}
        </div>
      </article>`;
  }

  // ---------- filtering ----------
  function baseList() {
    const showClosed = $("f-closed").checked;
    const showDrafts = $("f-drafts").checked;
    return JOBS.filter((j) => !isRemoved(j.id) &&
      (showDrafts || !j.draft || isFilled(j.id)) &&
      (showClosed || formStatus(j).key !== "closed"));
  }

  function matchesField(j, branches = F.branches) {
    if (F.field !== "engg") return true;
    const f = j._f;
    if (!f.engg) return F.anyGrad && f.anyGrad;
    if (!branches.length) return true;
    if (!f.branches.length) return F.unspecified;
    return f.branches.some((b) => branches.includes(b));
  }

  function matchesRest(j, q) {
    if ($("f-category").value && j.category !== $("f-category").value) return false;
    if (F.eligible && eligibility(j).ok === false) return false;
    if (F.week) { const e = daysUntil(j.formEnd); if (e == null || e < 0 || e > 7) return false; }
    if (F.onlyNew && !isNew(j.addedOn)) return false;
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

  function chipBtn(label, n, on, data, cls = "") {
    return `<button class="fchip ${cls} ${on ? "on" : ""}" ${data}>${esc(label)}${n != null ? `<span class="n">${n.toLocaleString("en-IN")}</span>` : ""}</button>`;
  }

  function renderChips(base, q) {
    const rest = base.filter((j) => matchesRest(j, q));
    const engg = rest.filter((j) => j._f.engg);
    let html = chipBtn("Engineering", engg.length, F.field === "engg", `data-field="engg"`) +
      chipBtn("All jobs", rest.length, F.field === "all", `data-field="all"`);
    if (F.field === "engg") {
      html += `<span class="chip-sep"></span>` +
        chipBtn("All branches", null, !F.branches.length, `data-branch=""`, "sub");
      for (const b of FIELDS.BRANCH_NAMES) {
        const n = engg.filter((j) => j._f.branches.includes(b)).length;
        html += chipBtn(b, n, F.branches.includes(b), `data-branch="${esc(b)}"`, "sub");
      }
      html += `<span class="chip-sep"></span>`;
      if (F.branches.length)
        html += chipBtn("Branch not stated", engg.filter((j) => !j._f.branches.length).length, F.unspecified, `data-toggle="unspecified"`, "sub");
      html += chipBtn("+ Any-graduate jobs", rest.filter((j) => !j._f.engg && j._f.anyGrad).length, F.anyGrad, `data-toggle="anyGrad"`, "sub");
    }
    $("field-chips").innerHTML = html;

    const inField = rest.filter((j) => matchesField(j));
    const scope = base.filter((j) => matchesField(j) && matchesRest(j, q));
    const weekN = scope.filter((j) => { const e = daysUntil(j.formEnd); return e != null && e >= 0 && e <= 7; }).length;
    const newN = scope.filter((j) => isNew(j.addedOn)).length;
    $("quick-chips").innerHTML =
      chipBtn("Eligible for me", null, F.eligible, `data-toggle="eligible"`, "sub") +
      chipBtn("Closing this week", F.week ? null : weekN, F.week, `data-toggle="week"`, "sub") +
      chipBtn("New since last visit", F.onlyNew ? null : newN, F.onlyNew, `data-toggle="onlyNew"`, "sub");
    return inField;
  }

  function renderAll() {
    const q = ($("f-search").value || "").trim().toLowerCase();
    const base = baseList();
    const list = sortList(renderChips(base, q));

    const weekN = list.filter((j) => { const e = daysUntil(j.formEnd); return e != null && e >= 0 && e <= 7; }).length;
    const newN = list.filter((j) => isNew(j.addedOn)).length;
    $("summary").innerHTML = list.length
      ? `<span><b>${list.length.toLocaleString("en-IN")}</b> jobs</span>` +
        (weekN ? `<span><b>${weekN}</b> closing this week</span>` : "") +
        (newN ? `<span><b>${newN}</b> new</span>` : "")
      : "";

    let hint = "";
    if (F.eligible && !state.profile.qual && !state.profile.dob)
      hint = `<p class="muted small">Add your date of birth and qualification under "More filters &amp; my details" so "Eligible for me" can work.</p>`;

    const shown = list.slice(0, pageSize);
    const more = list.length - shown.length;
    $("job-list").innerHTML = hint + (list.length
      ? shown.map((j) => jobCard(j)).join("") +
        (more > 0 ? `<button class="btn more-btn" id="show-more">Show ${Math.min(more, PAGE)} more · ${more.toLocaleString("en-IN")} left</button>` : "")
      : `<div class="empty">No jobs match these filters.<br><button class="link" id="clear-filters">Clear filters</button></div>`);

    const removed = JOBS.filter((j) => isRemoved(j.id));
    const btn = $("toggle-removed");
    btn.hidden = removed.length === 0;
    const open = !$("removed-list").hidden;
    btn.textContent = open ? "Hide removed jobs" : `Show ${removed.length} hidden job${removed.length > 1 ? "s" : ""}`;
    $("removed-list").innerHTML = open
      ? `<div class="removed">${removed.map((j) => jobCard(j, { removedView: true })).join("")}</div>` : "";
    if (!removed.length) $("removed-list").hidden = true;

    $("count-all").textContent = list.length.toLocaleString("en-IN");
    $("count-mine").textContent = state.filled.length || "";

    const extra = [$("f-category").value, $("f-sort").value !== "closing" ? "sorted" : "",
      $("f-closed").checked ? "incl. closed" : "", !$("f-drafts").checked ? "no auto-added" : ""].filter(Boolean);
    const prof = [userAge() != null ? `age ${userAge()}` : "", state.profile.qual || ""].filter(Boolean);
    $("more-summary").textContent = [...extra, ...prof].length ? `(${[...extra, ...prof].join(", ")})` : "";
  }

  function renderHeadlines() {
    const items = FEED.headlines || [];
    const newCount = items.filter((h) => isNew(h.date)).length;
    $("headlines-meta").textContent = `(${items.length}${newCount ? `, ${newCount} new` : ""})`;
    $("headlines").innerHTML = items.length
      ? items.map(newsItem).join("")
      : `<li class="muted">No headlines yet. Run <code>npm run fetch</code>.</li>`;
  }

  function newsItem(n) {
    return `<li>
      <a href="${safeUrl(n.url)}" target="_blank" rel="noopener">${esc(n.title || n.text)}</a>
      ${isNew(n.date) ? `<span class="badge new">New</span>` : ""}
      ${/admit card|hall ticket|call letter/i.test(n.title || n.text) ? `<span class="badge admit">Admit card</span>` : ""}
      <div class="meta">${n.date ? fmt(new Date(n.date)) : ""}${n.source ? " · " + esc(n.source) : ""}</div>
    </li>`;
  }

  // ---------- MY FORMS ----------
  function updatesFor(job) {
    const manual = (job.updates || []).map((u) => ({
      text: u.text, url: u.url, date: u.date, source: "Saved note",
      sortDate: parseDay(u.date) || new Date(0),
    }));
    const seen = new Set();
    const auto = [...((FEED.jobNews || {})[job.id] || []), ...(job.sources || [])]
      .filter((n) => !seen.has(n.title) && seen.add(n.title))
      .map((n) => ({ title: n.title, url: n.url, date: n.date, source: n.source, sortDate: new Date(n.date) }));
    return manual.concat(auto).sort((a, b) => b.sortDate - a.sortDate);
  }

  function mineCard(job) {
    const d = daysUntil(job.examDate);
    const ups = updatesFor(job);
    const admitRecent = ups.some((u) =>
      /admit card|hall ticket|call letter/i.test(u.title || u.text) && !/^expected/i.test(u.text || "") &&
      u.sortDate > Date.now() - 14 * DAY);
    const syllabus = (job.syllabus || []).length
      ? `<ul class="syllabus">${job.syllabus.map((s) =>
          `<li><b>${esc(s.stage)}:</b> ${s.topics.map(esc).join(", ")}</li>`).join("")}</ul>`
      : `<p class="muted small">Not added yet. See the official notification.</p>`;
    const materials = (job.materials || []).length
      ? `<ul class="syllabus">${job.materials.map((m) =>
          `<li><a href="${safeUrl(m.url)}" target="_blank" rel="noopener">${esc(m.label)}</a></li>`).join("")}</ul>`
      : "";
    return `
      <article class="card filled">
        <div class="card-head">
          <div>
            <h2>${esc(job.title)}</h2>
            <div class="org">${esc(job.org)}</div>
            ${admitRecent ? `<span class="badge admit">Admit card news</span>` : ""}
          </div>
          <div class="exam-big">
            <b>${job.examDate ? fmt(job.examDate) : "Exam TBA"}</b>
            <span>${d != null ? relDays(d) : ""}</span>
          </div>
        </div>
        <p class="small muted">${esc(examText(job))}</p>
        ${chips(job.examLevels)}
        <h3>Syllabus</h3>${syllabus}
        ${materials ? `<h3>Study material</h3>${materials}` : ""}
        <h3>Updates</h3>
        ${ups.length ? `<ul class="news">${ups.map(newsItem).join("")}</ul>`
                     : `<p class="muted small">No updates yet.</p>`}
        <div class="actions">
          <button class="btn" data-act="fill" data-id="${esc(job.id)}">Unmark as filled</button>
          ${siteLink(job)}
        </div>
      </article>`;
  }

  function renderMine() {
    const list = JOBS.filter((j) => isFilled(j.id));
    // Upcoming exams soonest first, then exams without a date, then past exams (most recent first).
    const group = (j) => { const d = daysUntil(j.examDate); return d == null ? 1 : d >= 0 ? 0 : 2; };
    list.sort((a, b) => {
      const ga = group(a), gb = group(b);
      if (ga !== gb) return ga - gb;
      if (ga === 0) return a.examDate.localeCompare(b.examDate);
      if (ga === 2) return b.examDate.localeCompare(a.examDate);
      return 0;
    });
    $("mine-list").innerHTML = list.length
      ? list.map(mineCard).join("")
      : `<div class="empty">No forms marked yet. On "All jobs", tap <b>Mark as filled</b> on the forms you've applied for.</div>`;
  }

  // ---------- routing & events ----------
  function route() {
    const mine = location.hash === "#mine";
    $("view-all").hidden = mine;
    $("view-mine").hidden = !mine;
    $("tab-all").classList.toggle("active", !mine);
    $("tab-mine").classList.toggle("active", mine);
    renderAll();
    if (mine) renderMine();
  }


  function saveFilters() {
    state.filters = Object.assign({}, F, {
      closed: $("f-closed").checked, drafts: $("f-drafts").checked, sort: $("f-sort").value,
    });
    save();
  }

  function init() {
    // Category options
    [...new Set(JOBS.map((j) => j.category))].sort().forEach((c) => {
      const o = document.createElement("option"); o.value = o.textContent = c; $("f-category").appendChild(o);
    });

    // Restore profile & filters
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
      const chip = e.target.closest(".fchip");
      if (chip) {
        if (chip.dataset.field) { F.field = chip.dataset.field; if (F.field !== "engg") F.branches = []; }
        if (chip.dataset.branch !== undefined) {
          const b = chip.dataset.branch;
          if (!b) F.branches = [];
          else F.branches = F.branches.includes(b) ? F.branches.filter((x) => x !== b) : [...F.branches, b];
        }
        if (chip.dataset.toggle) {
          F[chip.dataset.toggle] = !F[chip.dataset.toggle];
          if (chip.dataset.toggle === "eligible" && F.eligible && !state.profile.qual && !state.profile.dob)
            $("more-filters").open = true;
        }
        saveFilters(); rerender();
        return;
      }
      if (e.target.id === "show-more") { pageSize += PAGE; renderAll(); return; }
      if (e.target.id === "clear-filters") {
        Object.assign(F, { branches: [], anyGrad: false, unspecified: true, eligible: false, week: false, onlyNew: false });
        $("f-search").value = ""; $("f-category").value = "";
        saveFilters(); rerender();
        return;
      }
      if (e.target.id === "toggle-removed") { $("removed-list").hidden = !$("removed-list").hidden; renderAll(); return; }

      const b = e.target.closest("button[data-act]");
      if (!b) return;
      const id = b.dataset.id;
      if (b.dataset.act === "fill") {
        toggleIn(state.filled, id);
        const job = JOBS.find((j) => j.id === id);
        if (job && job.draft && isFilled(id)) { const { _f, ...copy } = job; state.savedDrafts[id] = copy; }
        if (!isFilled(id)) delete state.savedDrafts[id];
      }
      if (b.dataset.act === "remove") { toggleIn(state.removed, id); state.filled = state.filled.filter((x) => x !== id); }
      if (b.dataset.act === "restore") toggleIn(state.removed, id);
      save();
      // Re-render but keep the scroll position and the number of jobs shown.
      const y = window.scrollY;
      route();
      window.scrollTo(0, y);
    });

    window.addEventListener("hashchange", () => { route(); window.scrollTo(0, 0); });

    // Header + footer info
    const fetched = FEED.fetchedAt ? new Date(FEED.fetchedAt) : null;
    const stale = fetched && Date.now() - fetched > 2 * DAY;
    if (fetched) {
      const hrs = Math.round((Date.now() - fetched) / 3600000);
      $("updated").textContent = `Updated ${hrs < 1 ? "just now" : hrs < 48 ? `${hrs}h ago` : fmt(fetched)}`;
    }
    $("data-info").innerHTML =
      `${CURATED.length} hand-checked jobs · ${DRAFTS.length.toLocaleString("en-IN")} auto-added` +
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
