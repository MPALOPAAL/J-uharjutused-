"use strict";

(function () {
  const PLAN = globalThis.PLAN;
  if (!PLAN) {
    document.body.insertAdjacentHTML("beforeend", "<p>Kava andmeid ei leitud.</p>");
    return;
  }

  const CHECKS_KEY = "juharjutused-checks-v1";
  const PREFS_KEY = "juharjutused-prefs-v1";

  const state = {
    week: 0,
    track: "gym",
    session: "A",
    checks: {},
    prefs: { warningOpen: true },
  };

  let resetTimer = 0;

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const value = JSON.parse(raw);
      return value && typeof value === "object" ? value : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      /* privaatrežiim võib salvestuse keelata */
    }
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));
  }

  function parseLead(lead) {
    const t = String(lead || "").trim();
    if (!t) return { kind: "none" };
    let match = t.match(/^(\d+)\s+ringi?$/i);
    if (match) return { kind: "rounds", n: Number(match[1]), raw: t };
    match = t.match(/^(\d+)\s*×\s*(.+)$/);
    if (match) {
      const reps = match[2].trim();
      let side = null;
      if (/jalga kohta|\/\s*jalg\b/i.test(reps)) side = "jalg";
      else if (/\/\s*pool\b/i.test(reps)) side = "pool";
      return { kind: "sets", n: Number(match[1]), reps, side, raw: t };
    }
    match = t.match(/^(\d+\s*s)\s*\/\s*(pool|jalg)$/i);
    if (match) return { kind: "sets", n: 1, reps: match[1], side: match[2].toLowerCase(), raw: t };
    match = t.match(/^(\d+\s*(?:min|s))$/i);
    if (match) return { kind: "once", raw: t };
    if (/^\d+$/.test(t)) return { kind: "contacts", n: Number(t), raw: t };
    return { kind: "text", raw: t };
  }

  function parseDetail(detail) {
    const parts = String(detail || "").split(/\s*·\s*/).map((s) => s.trim()).filter(Boolean);
    let rest = "";
    let rpe = "";
    const notes = [];
    parts.forEach((part) => {
      if (/^puhkus\b/i.test(part)) rest = part;
      else if (/^RPE\b/i.test(part)) rpe = part;
      else notes.push(part);
    });
    return { rest, rpe, notes };
  }

  function parsePlyo(detail) {
    const parts = String(detail || "").split(/\s*·\s*/).map((s) => s.trim()).filter(Boolean);
    const segments = [];
    const notes = [];
    let rest = "";
    parts.forEach((part) => {
      if (/^puhkus\b/i.test(part)) {
        rest = part;
        return;
      }
      if (part.includes("×")) {
        part.split(/\s+\+\s+/).forEach((bit) => {
          const bits = bit.split(/,\s*/);
          if (bits[0].trim()) segments.push(bits[0].trim());
          if (bits.length > 1) notes.push(bits.slice(1).join(", "));
        });
      } else if (part) notes.push(part);
    });
    if (!segments.length && detail && !rest && !notes.length) notes.push(detail);
    return { segments, notes, rest };
  }

  function splitPlus(text) {
    return String(text || "").split(/\s+\+\s+/).map((s) => s.trim()).filter(Boolean);
  }

  function expandExercise(ex) {
    if (!ex.lead || !ex.lead.includes("+")) return [ex];
    const leads = splitPlus(ex.lead);
    const homes = splitPlus(ex.home);
    const gyms = splitPlus(ex.gym);
    if (leads.length > 1 && homes.length === leads.length && gyms.length === leads.length) {
      return leads.map((lead, i) => ({ lead, home: homes[i], gym: gyms[i], detail: ex.detail }));
    }
    return [ex];
  }

  function box(key, label) {
    const on = state.checks[key] ? " checked" : "";
    return `<label class="set"><input class="setbox" type="checkbox" data-key="${esc(key)}"${on}><span>${esc(label)}</span></label>`;
  }

  function setRow(key, n, labelFn) {
    let html = '<div class="sets" role="group" aria-label="Seeriad">';
    for (let i = 0; i < n; i += 1) html += box(`${key}-s${i}`, labelFn(i));
    return `${html}</div>`;
  }

  function sideRows(key, n, side) {
    const pair = side === "pool" ? ["Vasak pool", "Parem pool"] : ["Vasak", "Parem"];
    const label = side === "pool" ? "Seeriad poole kohta" : "Seeriad jala kohta";
    let html = `<div class="side-sets" role="group" aria-label="${label}">`;
    for (let i = 0; i < n; i += 1) {
      html += `<div class="side-row"><span class="side-n">${i + 1}</span>${box(`${key}-s${i}L`, pair[0])}${box(`${key}-s${i}R`, pair[1])}</div>`;
    }
    return `${html}</div>`;
  }

  function checksHTML(key, lead) {
    const parsed = parseLead(lead);
    if (parsed.kind === "rounds") return setRow(key, parsed.n, (i) => `Ring ${i + 1}`);
    if (parsed.kind === "sets" && parsed.side) return sideRows(key, parsed.n, parsed.side);
    if (parsed.kind === "sets") return setRow(key, parsed.n, (i) => String(i + 1));
    if (parsed.kind === "once" || parsed.kind === "contacts" || parsed.kind === "text") {
      return setRow(key, 1, () => "Tehtud");
    }
    return "";
  }

  function badgeHTML(meta) {
    const bits = [];
    if (meta.rest) bits.push(`<li class="badge rest">${esc(meta.rest)}</li>`);
    if (meta.rpe) bits.push(`<li class="badge rpe">${esc(meta.rpe)}</li>`);
    if (!bits.length) return "";
    return `<ul class="badges">${bits.join("")}</ul>`;
  }

  function notesHTML(notes) {
    return notes.map((note) => `<p class="fine">${esc(note)}</p>`).join("");
  }

  function videoBlock(name) {
    const vids = (globalThis.videoMatches ? globalThis.videoMatches(name) : []);
    if (!vids.length) return "";
    const buttons = vids.map((video) => `<button type="button" class="video-btn" data-video="${esc(video.id)}" data-vtitle="${esc(video.title)}" data-vauthor="${esc(video.author)}"><span>Vaata videot</span><span class="video-src">${esc(video.author)}</span></button>`).join("");
    return `<div class="video-block">${buttons}<div class="video-slot" hidden></div></div>`;
  }

  function exerciseCard(ex, track, key, kicker) {
    const name = track === "gym" ? ex.gym : ex.home;
    const meta = parseDetail(ex.detail);
    return `<article class="card" data-card="${esc(key)}">
      ${kicker ? `<p class="kicker">${esc(kicker)}</p>` : ""}
      ${ex.lead ? `<p class="rx">${esc(ex.lead)}</p>` : ""}
      <h3 class="ex-name">${esc(name)}</h3>
      ${badgeHTML(meta)}
      ${notesHTML(meta.notes)}
      ${videoBlock(name)}
      ${ex.lead ? checksHTML(key, ex.lead) : ""}
    </article>`;
  }

  function liftsHTML(ex, track, key, kicker) {
    return expandExercise(ex).map((part, idx) => exerciseCard(part, track, `${key}-${idx}`, kicker)).join("");
  }

  function plyoCard(plyo, key) {
    const parsed = parsePlyo(plyo.detail);
    const title = plyo.title.startsWith("Hüpped") ? plyo.title : `${PLAN.plyoPrefix}${plyo.title}`;
    const segs = parsed.segments.map((seg, i) => `<div class="subrx"><p class="rx rx-sub">${esc(seg)}</p>${checksHTML(`${key}-p${i}`, seg)}</div>`).join("");
    return `<article class="card plyo" data-card="${esc(key)}">
      <p class="rx"><span class="num">${esc(plyo.lead)}</span> <span class="unit">kontakti</span></p>
      <h3 class="ex-name">${esc(title)}</h3>
      ${videoBlock(plyo.title)}
      ${segs}
      ${badgeHTML({ rest: parsed.rest, rpe: "" })}
      ${notesHTML(parsed.notes)}
      ${parsed.segments.length ? "" : checksHTML(key, plyo.lead)}
    </article>`;
  }

  function circuitHTML(items, track, key) {
    const notes = [];
    items.forEach((ex) => {
      parseDetail(ex.detail).notes.forEach((note) => {
        if (!notes.includes(note)) notes.push(note);
      });
    });
    const list = items.map((ex) => {
      const name = track === "gym" ? ex.gym : ex.home;
      return `<li><span class="circuit-name">${esc(name)}</span>${videoBlock(name)}</li>`;
    }).join("");
    const lead = items[0] && items[0].lead ? items[0].lead : "";
    return `<article class="card circuit" data-card="${esc(key)}">
      ${lead ? `<p class="rx">${esc(lead)}</p>` : ""}
      <ol class="circuit-list">${list}</ol>
      ${notesHTML(notes)}
      ${lead ? checksHTML(key, lead) : ""}
    </article>`;
  }

  function warmupSessionHTML(base) {
    const note = PLAN.warmup.find((row) => !row.lead && !row.title.includes("·"));
    const drills = PLAN.warmup.filter((row) => row !== note);
    const roundLead = drills.find((row) => parseLead(row.lead).kind === "rounds");
    const rounds = roundLead ? parseLead(roundLead.lead).n : 2;
    let inRounds = false;
    const html = drills.map((row, idx) => {
      const parsed = parseLead(row.lead);
      if (parsed.kind === "rounds") inRounds = true;
      if (inRounds) {
        return `<article class="card" data-card="${esc(`${base}-${idx}`)}">
          ${parsed.kind === "rounds" ? `<p class="rx">${esc(row.lead)}</p>` : ""}
          <h3 class="ex-name">${esc(row.title)}</h3>
          ${videoBlock(row.title)}
          ${setRow(`${base}-${idx}`, rounds, (i) => `Ring ${i + 1}`)}
        </article>`;
      }
      return exerciseCard({ lead: row.lead, home: row.title, gym: row.title, detail: "" }, "home", `${base}-${idx}`);
    }).join("");
    return html + (note ? `<p class="after">${esc(note.title)}</p>` : "");
  }

  function blockWrap(id, ord, title, body) {
    return `<details class="block" data-block="${esc(id)}" open>
      <summary>
        <span class="ord" aria-hidden="true">${esc(ord)}</span>
        <span class="sum-title">${esc(title)}</span>
        <span class="count"></span>
        <span class="chev" aria-hidden="true"></span>
      </summary>
      <div class="block-body">${body}</div>
    </details>`;
  }

  function phaseIndex(week) {
    if (week < 4) return 0;
    if (week < 8) return 1;
    return 2;
  }

  function contextHTML() {
    const i = state.week;
    const phase = PLAN.phases[phaseIndex(i)];
    const light = i === 3 || i === 7 || i === 11;
    return `<div class="context${light ? " is-light" : ""}">
      <p class="eyebrow">${esc(PLAN.weekByWeekHeading)}</p>
      <h2 class="week-title">${esc(PLAN.weekTitles[i])}</h2>
      <p class="phase">${esc(phase.name)}</p>
      <p class="week-note">${esc(PLAN.weekNotes[i])}</p>
    </div>`;
  }

  function workoutHTML() {
    const i = state.week;
    const track = state.track;
    const session = state.session;
    const base = `w${i}-${track}-${session}`;
    const isA = session === "A";
    const kickers = isA
      ? ["Põhiharjutus", "Teine harjutus", "Säär"]
      : ["Põhiharjutus", "Sammule astumine", "Soleus + reie tagakülg"];
    const doneKey = `${base}-done`;
    return `<section class="session" aria-labelledby="session-heading">
      <div class="session-head">
        <h2 id="session-heading">${esc(isA ? PLAN.sessionAHeading : PLAN.sessionBHeading)}</h2>
        <p id="progress" class="progress" aria-live="polite"></p>
      </div>
      <div class="bar" aria-hidden="true"><span id="bar-fill"></span></div>
      <div class="flow">
        ${blockWrap("wu", "1", PLAN.warmupHeading, warmupSessionHTML(`${base}-wu`))}
        ${blockWrap("plyo", "2", "Hüpped", plyoCard(isA ? PLAN.plyoA[i] : PLAN.plyoB[i], `${base}-plyo`))}
        ${blockWrap("lift", "3", "Jõuharjutused",
          liftsHTML(isA ? PLAN.aMain[i] : PLAN.bMain[i], track, `${base}-main`, kickers[0])
          + liftsHTML(isA ? PLAN.aSecond[i] : PLAN.bSecond[i], track, `${base}-second`, kickers[1])
          + liftsHTML(isA ? PLAN.aCalf[i] : PLAN.bCalf[i], track, `${base}-calf`, kickers[2]))}
        ${blockWrap("block", "4", (isA ? PLAN.blockAPrefix : PLAN.blockBPrefix).replace(/:\s*$/, ""), circuitHTML(isA ? PLAN.aBlock[i] : PLAN.bBlock[i], track, `${base}-block`))}
      </div>
      <p id="all-done-hint" class="fine all-done-hint" hidden>Kõik seeriad on märgitud.</p>
      <label class="session-done">
        <input class="donebox" type="checkbox" data-key="${esc(doneKey)}"${state.checks[doneKey] ? " checked" : ""}>
        <span>${isA ? "Trenni A tehtud" : "Trenni B tehtud"}</span>
      </label>
      <div class="reset-row">
        <button type="button" class="text-btn" id="reset" data-armed="0">Tühjenda nädala märgid</button>
        <p class="fine">Märgid jäävad sellesse seadmesse.</p>
      </div>
    </section>`;
  }

  function detailHTML(detail) {
    const parts = detail.split(" · ");
    if (parts.length >= 4) {
      const html = parts.map((part, i) => `${i ? '<span class="sep"> · </span>' : ""}<span>${esc(part)}</span>`).join("");
      return `<p class="detail days">${html}</p>`;
    }
    return `<p class="detail">${esc(detail)}</p>`;
  }

  function refList(rows) {
    return `<ul class="ref-list">${rows.map((row) => `<li>
      ${row.lead ? `<span class="lead">${esc(row.lead)}</span>` : ""}
      <div>
        <p class="ref-title">${esc(row.title)}</p>
        ${row.detail ? detailHTML(row.detail) : ""}
        ${videoBlock(row.title)}
      </div>
    </li>`).join("")}</ul>`;
  }

  function refSection(id, title, body) {
    return `<details class="ref" data-section="${esc(id)}">
      <summary>
        <h2 class="sum-title">${esc(title)}</h2>
        <span class="count"></span>
        <span class="chev" aria-hidden="true"></span>
      </summary>
      <div class="ref-body">${body}</div>
    </details>`;
  }

  function interactiveRows(rows, keyPrefix) {
    return rows.map((row, idx) => {
      if (/^\d+$/.test(row.lead || "") && (row.detail || "").includes("×")) {
        return plyoCard({ lead: row.lead, title: row.title, detail: row.detail }, `${keyPrefix}-${idx}`);
      }
      return exerciseCard({
        lead: row.lead,
        home: row.title,
        gym: row.title,
        detail: row.detail || "",
      }, "home", `${keyPrefix}-${idx}`);
    }).join("");
  }

  function overviewHTML() {
    const phases = PLAN.phases.map((phase) => `<article class="card">
      <p class="kicker">${esc(phase.weeks)}</p>
      <h3 class="ex-name">${esc(phase.name)}</h3>
      <p class="fine">${esc(phase.goal)}</p>
    </article>`).join("");
    return `<p class="prose">${esc(PLAN.overview)}</p><div class="phases">${phases}</div><p class="prose">${esc(PLAN.after12)}</p>`;
  }

  function volumeTable() {
    const head = PLAN.volumeColumns.map((col) => `<th scope="col">${esc(col)}</th>`).join("");
    const body = PLAN.volumeRows.map((row, idx) => {
      const cells = row.map((cell, j) => (j === 0 ? `<th scope="row">${esc(cell)}</th>` : `<td>${esc(cell)}</td>`)).join("");
      return `<tr${idx === state.week ? ' class="is-now"' : ""}>${cells}</tr>`;
    }).join("");
    return `<div class="table-wrap"><table class="vol"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div><p class="prose">${esc(PLAN.volumeNote)}</p>`;
  }

  function gearTable() {
    const head = PLAN.gearColumns.map((col) => `<th scope="col">${esc(col)}</th>`).join("");
    const body = PLAN.gearRows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("");
    return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function principlesHTML() {
    const cards = PLAN.principles.map((item) => `<article class="card principle">
      <p class="kicker">${esc(item.lead)}</p>
      <h3 class="ex-name">${esc(item.title)}</h3>
      <p class="prose">${esc(item.detail)}</p>
    </article>`).join("");
    const links = PLAN.links.map((link) => `<li><a class="link-card" href="${esc(link.href)}" target="_blank" rel="noopener noreferrer">
      <span class="site">${esc(link.site)}</span>
      <span class="link-title">${esc(link.title)}</span>
      <span class="vh"> (avaneb uues aknas)</span>
    </a></li>`).join("");
    return `${cards}<ul class="links">${links}</ul>`;
  }

  function indexHTML() {
    return `<ul class="index">${PLAN.indexItems.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`;
  }

  function referenceHTML() {
    const week = state.week;
    return `<div id="reference" class="reference">
      ${refSection("overview", PLAN.overviewHeading, overviewHTML())}
      ${refSection("structure", PLAN.weekStructureHeading, refList(PLAN.weekStructure))}
      ${refSection("schedule", PLAN.scheduleHeading, refList(PLAN.schedule))}
      ${refSection("warmup-ref", PLAN.warmupHeading, refList(PLAN.warmup))}
      ${refSection("plyolist", PLAN.plyoListHeading, refList(PLAN.plyoList))}
      ${refSection("volume", PLAN.volumeHeading, volumeTable())}
      ${refSection("rpe", PLAN.rpeHeading, refList(PLAN.rpe))}
      ${refSection("hip", PLAN.hipHeading, interactiveRows(PLAN.hip, `w${week}-hip`))}
      ${refSection("yoga", PLAN.yogaHeading, interactiveRows(PLAN.yoga, `w${week}-yoga`))}
      ${refSection("gear", PLAN.gearHeading, gearTable())}
      ${refSection("maint", PLAN.maintHeading, `<p class="prose">${esc(PLAN.maintIntro)}</p>${interactiveRows(PLAN.maintenance, `w${week}-maint`)}`)}
      ${refSection("principles", PLAN.principlesHeading, principlesHTML())}
      ${refSection("index", PLAN.indexHeading, indexHTML())}
    </div>`;
  }

  function dynamicHTML() {
    return `<div class="wrap">${contextHTML()}<div id="trenn">${workoutHTML()}</div>${referenceHTML()}</div>`;
  }

  function weekButtons() {
    return PLAN.weekTitles.map((title, i) => {
      const easy = i === 3 || i === 7 || i === 11 ? " is-easy" : "";
      return `<button type="button" class="week-btn${easy}" data-phase="${phaseIndex(i)}" data-week="${i}" role="tab" aria-controls="trenn" aria-selected="false" aria-label="${esc(title)}">${i + 1}</button>`;
    }).join("");
  }

  function shellHTML() {
    return `<header class="site-header">
      <div class="site-header-inner">
        <div class="title-row">
          <div>
            <h1 data-enter>${esc(PLAN.pageTitle)}</h1>
            <p class="meta">${esc(PLAN.pageMeta)}</p>
          </div>
        </div>
        <details class="callout" data-section="warning" open>
          <summary>
            <span class="sum-title">${esc(PLAN.warningLead)}</span>
            <span class="chev" aria-hidden="true"></span>
          </summary>
          <p>${esc(PLAN.warning)}</p>
        </details>
      </div>
    </header>
    <div class="sticky">
      <div class="sticky-inner">
        <div class="sticky-head">
          <div class="plan-ring" id="plan-ring" role="img" aria-label="0 trenni 24-st tehtud">
            <svg viewBox="0 0 64 64" aria-hidden="true">
              <circle class="ring-track" cx="32" cy="32" r="26"></circle>
              <circle class="ring-value" id="ring-value" cx="32" cy="32" r="26"></circle>
            </svg>
            <span class="ring-num" id="ring-num">0</span>
          </div>
          <div class="sticky-meta">
            <p class="field-label" id="week-label">${esc(PLAN.selectLabel)}</p>
            <p class="ring-caption" id="ring-caption">0 / 24 trenni</p>
          </div>
        </div>
        <div class="week-scroller" role="tablist" aria-labelledby="week-label" aria-orientation="horizontal">${weekButtons()}</div>
        <div class="toggle" role="group" aria-label="${esc(PLAN.trackHome)} või ${esc(PLAN.trackGym)}">
          <button type="button" data-track="home" aria-pressed="false">${esc(PLAN.trackHome)}</button>
          <button type="button" data-track="gym" aria-pressed="false">${esc(PLAN.trackGym)}</button>
        </div>
        <div class="toggle session-toggle" role="group" aria-label="Trenni valik">
          <button type="button" data-session="A" aria-pressed="false">Trenni A</button>
          <button type="button" data-session="B" aria-pressed="false">Trenni B</button>
        </div>
      </div>
    </div>
    <main id="dynamic"></main>
    <footer><div class="footer-inner"><p>${esc(PLAN.footnote)}</p></div></footer>`;
  }

  function captureOpen() {
    const open = new Set();
    document.querySelectorAll("#dynamic details[data-section]").forEach((el) => {
      if (el.open) open.add(el.dataset.section);
    });
    return open;
  }

  function restoreOpen(open) {
    if (!open) return;
    document.querySelectorAll("#dynamic details[data-section]").forEach((el) => {
      el.open = open.has(el.dataset.section);
    });
  }

  function captureBlocks() {
    const map = {};
    document.querySelectorAll("#workout details.block, #trenn details.block").forEach((el) => {
      map[el.dataset.block] = el.open;
    });
    return map;
  }

  function restoreBlocks(map) {
    if (!map) return;
    document.querySelectorAll("#trenn details.block").forEach((el) => {
      if (el.dataset.block in map) el.open = map[el.dataset.block];
    });
  }

  function planSessions() {
    let done = 0;
    for (let i = 0; i < 12; i += 1) {
      if (state.checks[`w${i}-${state.track}-A-done`]) done += 1;
      if (state.checks[`w${i}-${state.track}-B-done`]) done += 1;
    }
    return { done, total: 24 };
  }

  function updatePlanRing() {
    const { done, total } = planSessions();
    const ring = document.getElementById("ring-value");
    const num = document.getElementById("ring-num");
    const cap = document.getElementById("ring-caption");
    const wrap = document.getElementById("plan-ring");
    const length = 2 * Math.PI * 26;
    if (ring) {
      ring.style.strokeDasharray = String(length);
      ring.style.strokeDashoffset = String(length * (1 - done / total));
    }
    if (num) num.textContent = String(done);
    if (cap) cap.textContent = `${done} / ${total} trenni`;
    if (wrap) wrap.setAttribute("aria-label", `${done} trenni ${total}-st tehtud`);
  }

  function refreshProgress() {
    updatePlanRing();
    document.querySelectorAll("details").forEach((details) => {
      const boxes = [...details.querySelectorAll(".setbox")];
      const done = boxes.filter((boxEl) => boxEl.checked).length;
      const count = details.querySelector(".count");
      if (count) count.textContent = boxes.length ? `${done}/${boxes.length}` : "";
      details.classList.toggle("all-done", boxes.length > 0 && done === boxes.length);
    });
    document.querySelectorAll(".card").forEach((card) => {
      const boxes = [...card.querySelectorAll(".setbox")].filter((boxEl) => boxEl.closest(".card") === card);
      card.classList.toggle("is-done", boxes.length > 0 && boxes.every((boxEl) => boxEl.checked));
    });
    const workout = document.getElementById("trenn");
    if (!workout) return;
    const all = [...workout.querySelectorAll(".setbox")];
    const done = all.filter((boxEl) => boxEl.checked).length;
    const progress = document.getElementById("progress");
    if (progress) progress.textContent = all.length ? `Seeriad ${done}/${all.length}` : "";
    const bar = document.getElementById("bar-fill");
    if (bar) bar.style.width = all.length ? `${Math.round((done / all.length) * 100)}%` : "0%";
    const hint = document.getElementById("all-done-hint");
    if (hint) hint.hidden = !(all.length && done === all.length);
  }

  function syncControls() {
    document.querySelectorAll(".week-btn").forEach((btn) => {
      const i = Number(btn.dataset.week);
      const selected = i === state.week;
      btn.setAttribute("aria-selected", selected ? "true" : "false");
      btn.tabIndex = selected ? 0 : -1;
      const both = state.checks[`w${i}-${state.track}-A-done`] && state.checks[`w${i}-${state.track}-B-done`];
      btn.classList.toggle("is-complete", Boolean(both));
    });
    document.querySelectorAll("[data-track]").forEach((btn) => {
      btn.setAttribute("aria-pressed", btn.dataset.track === state.track ? "true" : "false");
    });
    document.querySelectorAll("[data-session]").forEach((btn) => {
      btn.setAttribute("aria-pressed", btn.dataset.session === state.session ? "true" : "false");
    });
  }

  function renderDynamic(opts) {
    const options = opts || {};
    const open = options.keepOpen ? captureOpen() : null;
    const blocks = options.keepBlocks ? captureBlocks() : null;
    const y = window.scrollY;
    document.getElementById("dynamic").innerHTML = dynamicHTML();
    restoreOpen(open);
    restoreBlocks(blocks);
    refreshProgress();
    syncControls();
    if (options.keepScroll) window.scrollTo(0, y);
  }

  function persist() {
    saveJSON(PREFS_KEY, {
      week: state.week,
      track: state.track,
      session: state.session,
      warningOpen: state.prefs.warningOpen,
    });
    const track = state.track === "gym" ? "jousaal" : "kodu";
    const hash = `#n${state.week + 1}-${track}-${state.session.toLowerCase()}`;
    if (location.hash !== hash) history.replaceState(null, "", hash);
  }

  function centerWeek() {
    const btn = document.querySelector(`.week-btn[data-week="${state.week}"]`);
    const scroller = document.querySelector(".week-scroller");
    if (!btn || !scroller) return;
    const left = btn.offsetLeft - (scroller.clientWidth - btn.clientWidth) / 2;
    scroller.scrollTo({ left: Math.max(0, left), behavior: "auto" });
  }

  function measureSticky() {
    const sticky = document.querySelector(".sticky");
    if (!sticky) return;
    document.documentElement.style.setProperty("--sticky-h", `${sticky.offsetHeight}px`);
  }

  function disarmReset(btn) {
    if (!btn) return;
    btn.dataset.armed = "0";
    btn.textContent = "Tühjenda nädala märgid";
    clearTimeout(resetTimer);
  }

  function onReset(btn) {
    if (btn.dataset.armed !== "1") {
      btn.dataset.armed = "1";
      btn.textContent = "Kinnita tühjendus";
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => disarmReset(btn), 4000);
      return;
    }
    const prefix = `w${state.week}-`;
    Object.keys(state.checks).forEach((key) => {
      if (key.startsWith(prefix)) delete state.checks[key];
    });
    saveJSON(CHECKS_KEY, state.checks);
    renderDynamic({ keepOpen: true, keepBlocks: true, keepScroll: true });
    syncControls();
  }

  function setWeek(week) {
    if (week === state.week || week < 0 || week > 11) return;
    state.week = week;
    persist();
    renderDynamic({ keepOpen: true, keepScroll: true });
    centerWeek();
  }

  function playerHTML(id, title) {
    const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?rel=0`;
    const watch = `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
    return `<div class="video-frame"><iframe src="${src}" title="${esc(title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div><a class="video-fallback" href="${watch}" target="_blank" rel="noopener noreferrer">Ava YouTube'is</a><button type="button" class="video-close">Sulge</button>`;
  }

  function togglePlayer(btn) {
    const block = btn.closest(".video-block");
    if (!block) return;
    const slot = block.querySelector(".video-slot");
    const id = btn.dataset.video;
    const open = slot.dataset.open === id && !slot.hidden;
    document.querySelectorAll(".video-slot").forEach((other) => {
      other.hidden = true;
      other.dataset.open = "";
      other.innerHTML = "";
    });
    if (open) return;
    slot.innerHTML = playerHTML(id, btn.dataset.vtitle || "Video");
    slot.dataset.open = id;
    slot.hidden = false;
  }

  function onClick(event) {
    const videoBtn = event.target.closest(".video-btn");
    if (videoBtn) {
      togglePlayer(videoBtn);
      return;
    }
    const videoClose = event.target.closest(".video-close");
    if (videoClose) {
      const slot = videoClose.closest(".video-slot");
      if (slot) {
        slot.hidden = true;
        slot.dataset.open = "";
        slot.innerHTML = "";
      }
      return;
    }
    const weekBtn = event.target.closest(".week-btn");
    if (weekBtn) {
      setWeek(Number(weekBtn.dataset.week));
      return;
    }
    const trackBtn = event.target.closest("[data-track]");
    if (trackBtn) {
      if (trackBtn.dataset.track !== state.track) {
        state.track = trackBtn.dataset.track;
        persist();
        renderDynamic({ keepOpen: true, keepBlocks: true, keepScroll: true });
      }
      return;
    }
    const sessionBtn = event.target.closest("[data-session]");
    if (sessionBtn) {
      if (sessionBtn.dataset.session !== state.session) {
        state.session = sessionBtn.dataset.session;
        persist();
        renderDynamic({ keepOpen: true, keepBlocks: true, keepScroll: true });
      }
      return;
    }
    const reset = event.target.closest("#reset");
    if (reset) {
      onReset(reset);
      return;
    }
    const armed = document.getElementById("reset");
    if (armed && armed.dataset.armed === "1") disarmReset(armed);
  }

  function onChange(event) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.dataset.key) return;
    if (input.checked) state.checks[input.dataset.key] = true;
    else delete state.checks[input.dataset.key];
    saveJSON(CHECKS_KEY, state.checks);
    refreshProgress();
    syncControls();
  }

  function onWeekKey(event) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const next = state.week + (event.key === "ArrowRight" ? 1 : -1);
    if (next < 0 || next > 11) return;
    event.preventDefault();
    setWeek(next);
    const btn = document.querySelector(`.week-btn[data-week="${state.week}"]`);
    if (btn) btn.focus();
  }

  function applyHash() {
    const match = location.hash.match(/^#n(\d+)-(kodu|jousaal)-(a|b)$/);
    if (!match) return false;
    const week = Number(match[1]) - 1;
    if (week < 0 || week > 11) return false;
    state.week = week;
    state.track = match[2] === "jousaal" ? "gym" : "home";
    state.session = match[3] === "a" ? "A" : "B";
    return true;
  }

  function loadState() {
    state.checks = loadJSON(CHECKS_KEY, {});
    const prefs = loadJSON(PREFS_KEY, {});
    if (Number.isInteger(prefs.week) && prefs.week >= 0 && prefs.week < 12) state.week = prefs.week;
    if (prefs.track === "home" || prefs.track === "gym") state.track = prefs.track;
    if (prefs.session === "A" || prefs.session === "B") state.session = prefs.session;
    state.prefs.warningOpen = prefs.warningOpen !== false;
    applyHash();
  }

  function init() {
    loadState();
    document.title = PLAN.pageTitle;
    document.getElementById("app").innerHTML = shellHTML();
    const app = document.getElementById("app");
    app.addEventListener("click", onClick);
    app.addEventListener("change", onChange);
    const scroller = document.querySelector(".week-scroller");
    scroller.addEventListener("keydown", onWeekKey);
    const warning = document.querySelector('details[data-section="warning"]');
    if (state.prefs.warningOpen === false) warning.open = false;
    warning.addEventListener("toggle", () => {
      state.prefs.warningOpen = warning.open;
      persist();
    });
    renderDynamic();
    persist();
    centerWeek();
    measureSticky();
    window.addEventListener("resize", measureSticky);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(measureSticky);
  }

  init();
}());
