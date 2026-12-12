/* Mes soins : suivi des médicaments et rendez-vous. Données stockées uniquement sur l'appareil. */
(() => {
  "use strict";

  const STORE_KEY = "mes-soins-v1";
  const REMINDERS = [10, 5]; // minutes avant
  const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";

  // ---------- Stockage ----------
  const defaultState = () => ({
    meds: [],
    appts: [],
    taken: {},      // "YYYY-MM-DD|medId|HH:MM" -> ISO date de validation
    notified: {},   // clés de rappels déjà envoyés
    settings: { lang: "fr" }
  });

  let state = load();
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultState();
      return Object.assign(defaultState(), JSON.parse(raw));
    } catch (e) {
      return defaultState();
    }
  }
  function save() {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // ---------- Utilitaires ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const parseYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const atTime = (dateStr, timeStr) => { const d = parseYmd(dateStr); const [h, m] = timeStr.split(":").map(Number); d.setHours(h, m, 0, 0); return d; };
  const addDays = (dateStr, n) => { const d = parseYmd(dateStr); d.setDate(d.getDate() + n); return ymd(d); };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function t(key, vars = {}) {
    const dict = I18N[state.settings.lang] || I18N.fr;
    let s = dict[key] ?? I18N.fr[key] ?? key;
    for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v);
    return s;
  }
  const locale = () => (state.settings.lang === "ar" ? "ar-MA" : "fr-CH");
  function fmtDate(dateStr, opts = { weekday: "long", day: "numeric", month: "long" }) {
    return parseYmd(dateStr).toLocaleDateString(locale(), opts);
  }
  function fmtDateTime(d) {
    return d.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" }) + " · " + hm(d);
  }

  // ---------- Prises du jour ----------
  function medActiveOn(med, dateStr) {
    if (med.start && dateStr < med.start) return false;
    if (med.end && dateStr > med.end) return false;
    return true;
  }
  function intakesFor(dateStr) {
    const list = [];
    for (const med of state.meds) {
      if (!medActiveOn(med, dateStr)) continue;
      for (const time of med.times) {
        const key = `${dateStr}|${med.id}|${time}`;
        list.push({ key, med, time, dateStr, takenAt: state.taken[key] || null });
      }
    }
    return list.sort((a, b) => a.time.localeCompare(b.time) || a.med.name.localeCompare(b.med.name));
  }

  // ---------- Langue ----------
  function applyLang() {
    const lang = state.settings.lang;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    $("#app-title").textContent = t("appTitle");
    document.title = t("appTitle");
    $("#lang-toggle").textContent = t("otherLang");
    document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  }
  $("#lang-toggle").addEventListener("click", () => {
    state.settings.lang = state.settings.lang === "fr" ? "ar" : "fr";
    save(); applyLang(); render();
  });

  // ---------- Navigation ----------
  let tab = "today";
  let viewDate = ymd(new Date());
  $("#tabbar").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (!btn) return;
    tab = btn.dataset.tab;
    if (tab === "today") viewDate = ymd(new Date());
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b === btn));
    render();
    window.scrollTo(0, 0);
  });

  function render() {
    const v = $("#view");
    if (tab === "today") v.innerHTML = renderToday();
    else if (tab === "meds") v.innerHTML = renderMeds();
    else if (tab === "appts") v.innerHTML = renderAppts();
    else v.innerHTML = renderSettings();
  }

  // ---------- Vue Aujourd'hui ----------
  function dayLabel(dateStr) {
    const today = ymd(new Date());
    if (dateStr === today) return t("today");
    if (dateStr === addDays(today, -1)) return t("yesterday");
    if (dateStr === addDays(today, 1)) return t("tomorrow");
    return "";
  }

  function renderToday() {
    const now = new Date();
    const list = intakesFor(viewDate);
    const done = list.filter((i) => i.takenAt).length;
    const label = dayLabel(viewDate);
    let html = `
      <div class="daynav">
        <button class="icon-btn" data-act="day" data-n="-1" aria-label="${esc(t("prevDay"))}">‹</button>
        <div class="daytitle"><strong>${esc(label || fmtDate(viewDate))}</strong>${label ? `<small>${esc(fmtDate(viewDate))}</small>` : ""}</div>
        <button class="icon-btn" data-act="day" data-n="1" aria-label="${esc(t("nextDay"))}">›</button>
      </div>`;

    // Rendez-vous du jour / prochain
    const upcoming = state.appts
      .filter((a) => new Date(a.datetime) >= new Date(now.getTime() - 60 * 60000))
      .sort((a, b) => a.datetime.localeCompare(b.datetime));
    const todays = state.appts.filter((a) => a.datetime.slice(0, 10) === viewDate);
    if (todays.length) {
      html += `<h2 class="section">${esc(t("apptToday"))}</h2>` + todays.map(apptCard).join("");
    } else if (viewDate === ymd(now) && upcoming[0]) {
      html += `<h2 class="section">${esc(t("nextAppt"))}</h2>` + apptCard(upcoming[0]);
    }

    html += `<h2 class="section">${esc(t("meds"))}</h2>`;
    if (!list.length) {
      html += `<div class="empty"><p>${esc(t("noIntakes"))}</p><button class="btn primary" data-act="add-med">${esc(t("addFirstMed"))}</button></div>`;
      return html;
    }
    const pct = Math.round((done / list.length) * 100);
    html += `<div class="progress"><div class="bar"><span style="width:${pct}%"></span></div><span>${esc(t("progress", { done, total: list.length }))}</span></div>`;

    html += list.map((i) => {
      const due = atTime(i.dateStr, i.time);
      const isLate = !i.takenAt && due < now;
      const cls = i.takenAt ? "taken" : isLate ? "late" : "pending";
      const status = i.takenAt ? t("takenAt", { time: hm(new Date(i.takenAt)) }) : isLate ? t("late") : t("notTaken");
      return `
        <article class="intake ${cls}">
          <div class="intake-time">${esc(i.time)}</div>
          <div class="intake-body">
            <div class="intake-name" dir="auto">${esc(i.med.name)}</div>
            ${i.med.dose ? `<div class="muted" dir="auto">${esc(i.med.dose)}</div>` : ""}
            <div class="status">${esc(status)}</div>
          </div>
          ${i.takenAt
            ? `<button class="btn small ghost" data-act="untake" data-key="${esc(i.key)}">${esc(t("undo"))}</button>`
            : `<button class="btn take" data-act="take" data-key="${esc(i.key)}">${esc(t("markTaken"))}</button>`}
        </article>`;
    }).join("");
    return html;
  }

  function apptCard(a) {
    const d = new Date(a.datetime);
    const tel = (a.phone || "").replace(/[^\d+]/g, "");
    return `
      <article class="card appt" data-act="edit-appt" data-id="${esc(a.id)}">
        <div class="appt-when">${esc(fmtDateTime(d))}</div>
        <div class="appt-doc" dir="auto">${esc(a.doctor)}${a.specialty ? ` <span class="muted">· ${esc(a.specialty)}</span>` : ""}</div>
        ${a.address ? `<div class="muted" dir="auto">📍 ${esc(a.address)}</div>` : ""}
        <div class="row">
          ${tel ? `<a class="btn small" href="tel:${esc(tel)}" data-stop>${esc(t("call"))}</a>` : ""}
          ${a.address ? `<a class="btn small" href="https://maps.apple.com/?q=${encodeURIComponent(a.address)}" target="_blank" rel="noopener" data-stop>${esc(t("map"))}</a>` : ""}
        </div>
      </article>`;
  }

  // ---------- Vue Médicaments ----------
  function renderMeds() {
    let html = `<button class="btn primary block" data-act="add-med">＋ ${esc(t("addMed"))}</button>`;
    if (!state.meds.length) return html + `<p class="empty">${esc(t("noMeds"))}</p>`;
    html += state.meds.slice().sort((a, b) => a.name.localeCompare(b.name)).map((m) => {
      const parts = [t("every", { times: m.times.join(" · ") })];
      if (m.start && m.start > ymd(new Date())) parts.push(t("from", { date: fmtDate(m.start, { day: "numeric", month: "short" }) }));
      if (m.end) parts.push(t("until", { date: fmtDate(m.end, { day: "numeric", month: "short", year: "numeric" }) }));
      return `
        <article class="card" data-act="edit-med" data-id="${esc(m.id)}">
          <div class="card-title" dir="auto">💊 ${esc(m.name)}</div>
          ${m.dose ? `<div class="muted">${esc(m.dose)}</div>` : ""}
          <div>${esc(parts.join(", "))}</div>
        </article>`;
    }).join("");
    return html;
  }

  // ---------- Vue Rendez-vous ----------
  function renderAppts() {
    let html = `<button class="btn primary block" data-act="add-appt">＋ ${esc(t("addAppt"))}</button>`;
    if (!state.appts.length) return html + `<p class="empty">${esc(t("noAppts"))}</p>`;
    const now = new Date();
    const sorted = state.appts.slice().sort((a, b) => a.datetime.localeCompare(b.datetime));
    const up = sorted.filter((a) => new Date(a.datetime) >= now);
    const past = sorted.filter((a) => new Date(a.datetime) < now).reverse();
    if (up.length) html += `<h2 class="section">${esc(t("upcoming"))}</h2>` + up.map(apptCard).join("");
    if (past.length) html += `<details class="past"><summary>${esc(t("past"))} (${past.length})</summary>${past.map(apptCard).join("")}</details>`;
    return html;
  }

  // ---------- Vue Réglages ----------
  function notifStatus() {
    if (!("Notification" in window)) {
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      return isIOS ? "needInstall" : "unsupported";
    }
    return Notification.permission; // default | granted | denied
  }

  function renderSettings() {
    const st = notifStatus();
    let notifHtml;
    if (st === "granted") notifHtml = `<p class="ok">${esc(t("notifOn"))}</p><button class="btn" data-act="test-notif">${esc(t("testNotif"))}</button>`;
    else if (st === "denied") notifHtml = `<p class="warn">${esc(t("notifDenied"))}</p>`;
    else if (st === "needInstall") notifHtml = `<p class="warn">${esc(t("notifNeedInstall"))}</p><p class="warn">${esc(t("notifIOS26"))}</p>`;
    else if (st === "unsupported") notifHtml = `<p class="warn">${esc(t("notifUnsupported"))}</p>`;
    else notifHtml = `<button class="btn primary block" data-act="enable-notif">${esc(t("notifEnable"))}</button>`;
    if (st !== "granted") notifHtml += `<button class="btn block" data-act="test-notif">${esc(t("testNotif"))}</button>`;
    const iosV = (navigator.userAgent.match(/OS (\d+)_(\d+)/) || []).slice(1).join(".");
    notifHtml += `<p class="muted small">${esc(isStandalone() ? t("modeApp") : t("modeBrowser"))}${iosV ? " · iOS " + esc(iosV) : ""} · ${esc(String(st))}</p>`;

    return `
      <section class="card">
        <h2>${esc(t("language"))}</h2>
        <div class="seg">
          <button class="${state.settings.lang === "fr" ? "on" : ""}" data-act="lang" data-lang="fr">Français</button>
          <button class="${state.settings.lang === "ar" ? "on" : ""}" data-act="lang" data-lang="ar">العربية</button>
        </div>
      </section>
      <section class="card">
        <h2>🔔 ${esc(t("notifications"))}</h2>
        <p>${esc(t("notifExplain"))}</p>
        ${notifHtml}
      </section>
      <section class="card">
        <h2>📆 ${esc(t("calendarTitle"))}</h2>
        <p>${esc(t("calendarExplain"))}</p>
        <button class="btn block" data-act="ics-meds">${esc(t("exportMeds"))}</button>
        <button class="btn block" data-act="ics-appts">${esc(t("exportAppts"))}</button>
      </section>
      <section class="card">
        <h2>💾 ${esc(t("backup"))}</h2>
        <p>${esc(t("backupExplain"))}</p>
        <button class="btn block" data-act="export-data">${esc(t("exportData"))}</button>
        <label class="btn block file-btn">${esc(t("importData"))}<input type="file" accept="application/json,.json" data-act="import-data" hidden></label>
      </section>
      <p class="muted center">🔒 ${esc(t("privacy"))}</p>
      ${isStandalone() ? "" : `<p class="muted center">${esc(t("installHint"))}</p>`}
    `;
  }
  const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;

  // ---------- Actions ----------
  $("#view").addEventListener("click", async (e) => {
    if (e.target.closest("[data-stop]")) return; // liens tel / plan
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const act = el.dataset.act;
    switch (act) {
      case "day": viewDate = addDays(viewDate, Number(el.dataset.n)); render(); break;
      case "take": state.taken[el.dataset.key] = new Date().toISOString(); save(); render(); break;
      case "untake": delete state.taken[el.dataset.key]; save(); render(); break;
      case "add-med": openMedForm(); break;
      case "edit-med": openMedForm(state.meds.find((m) => m.id === el.dataset.id)); break;
      case "add-appt": openApptForm(); break;
      case "edit-appt": openApptForm(state.appts.find((a) => a.id === el.dataset.id)); break;
      case "lang": state.settings.lang = el.dataset.lang; save(); applyLang(); render(); break;
      case "enable-notif":
        if (!("Notification" in window)) { alert(t("notifNeedInstall")); break; }
        await enableNotifications(); render(); break;
      case "test-notif": notify(t("appTitle"), t("notifOn"), "test"); break;
      case "ics-meds": exportIcs("meds"); break;
      case "ics-appts": exportIcs("appts"); break;
      case "export-data": exportData(); break;
    }
  });
  $("#view").addEventListener("change", (e) => {
    if (e.target.dataset.act === "import-data" && e.target.files[0]) importData(e.target.files[0]);
  });

  // ---------- Modale ----------
  const modal = $("#modal");
  function openModal(html) {
    modal.innerHTML = html;
    if (typeof modal.showModal === "function") modal.showModal(); else modal.setAttribute("open", "");
  }
  function closeModal() {
    if (typeof modal.close === "function") modal.close(); else modal.removeAttribute("open");
    modal.innerHTML = "";
  }

  // Formulaire médicament
  function openMedForm(med) {
    const m = med || { name: "", dose: "", times: ["08:00"], start: ymd(new Date()), end: "", notes: "" };
    const defaults = { 1: ["08:00"], 2: ["08:00", "20:00"], 3: ["08:00", "13:00", "20:00"] };
    let count = m.times.length;
    const timeInputs = (n, current) => Array.from({ length: n }, (_, i) => `
        <label class="field inline"><span>${esc(t("intake", { n: i + 1 }))}</span>
          <input type="time" name="time${i}" value="${esc(current[i] || defaults[n][i])}" required></label>`).join("");

    openModal(`
      <form method="dialog" class="form" id="med-form">
        <h2>${esc(med ? t("editMed") : t("addMed"))}</h2>
        <button type="button" class="btn block scan" data-scan>${esc(t("scan"))}</button>
        <div id="scan-area"></div>
        <label class="field"><span>${esc(t("medName"))}</span><input name="name" value="${esc(m.name)}" autocomplete="off" required></label>
        <label class="field"><span>${esc(t("dose"))}</span><input name="dose" value="${esc(m.dose)}" autocomplete="off"></label>
        <div class="field"><span>${esc(t("timesPerDay"))}</span>
          <div class="seg" id="count-seg">
            ${[1, 2, 3].map((n) => `<button type="button" data-count="${n}" class="${n === count ? "on" : ""}">${esc(t(["once", "twice", "thrice"][n - 1]))}</button>`).join("")}
          </div>
        </div>
        <div id="times">${timeInputs(count, m.times)}</div>
        <div class="grid2">
          <label class="field"><span>${esc(t("startDate"))}</span><input type="date" name="start" value="${esc(m.start)}"></label>
          <label class="field"><span>${esc(t("endDate"))}</span><input type="date" name="end" value="${esc(m.end)}"></label>
        </div>
        <label class="field"><span>${esc(t("notes"))}</span><textarea name="notes" rows="2">${esc(m.notes)}</textarea></label>
        <div class="actions">
          ${med ? `<button type="button" class="btn danger" data-del>${esc(t("delete"))}</button>` : ""}
          <button type="button" class="btn ghost" data-close>${esc(t("cancel"))}</button>
          <button type="submit" class="btn primary">${esc(t("save"))}</button>
        </div>
      </form>`);

    const form = $("#med-form");
    $("#count-seg", form).addEventListener("click", (e) => {
      const b = e.target.closest("[data-count]");
      if (!b) return;
      const current = [...form.querySelectorAll("#times input")].map((i) => i.value);
      count = Number(b.dataset.count);
      form.querySelectorAll("#count-seg button").forEach((x) => x.classList.toggle("on", x === b));
      $("#times", form).innerHTML = timeInputs(count, current.length >= count ? current : [...current, ...defaults[count].slice(current.length)]);
    });
    $("[data-close]", form).addEventListener("click", closeModal);
    $("[data-scan]", form).addEventListener("click", () => startScan(form));
    const del = $("[data-del]", form);
    if (del) del.addEventListener("click", () => {
      if (!confirm(t("confirmDelete", { name: m.name }))) return;
      state.meds = state.meds.filter((x) => x.id !== m.id);
      save(); closeModal(); render();
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const name = String(fd.get("name") || "").trim();
      if (!name) { alert(t("required", { field: t("medName") })); return; }
      const times = [...new Set(Array.from({ length: count }, (_, i) => fd.get(`time${i}`)).filter(Boolean))].sort();
      const data = {
        id: med ? med.id : uid(),
        name, dose: String(fd.get("dose") || "").trim(), times,
        start: fd.get("start") || ymd(new Date()), end: fd.get("end") || "",
        notes: String(fd.get("notes") || "").trim()
      };
      if (med) state.meds = state.meds.map((x) => (x.id === med.id ? data : x)); else state.meds.push(data);
      save(); closeModal(); render();
    });
  }

  // Formulaire rendez-vous
  function openApptForm(appt) {
    const tomorrow = addDays(ymd(new Date()), 1);
    const a = appt || { doctor: "", specialty: "", address: "", phone: "", datetime: `${tomorrow}T09:00`, notes: "" };
    openModal(`
      <form method="dialog" class="form" id="appt-form">
        <h2>${esc(appt ? t("editAppt") : t("addAppt"))}</h2>
        <label class="field"><span>${esc(t("doctor"))}</span><input name="doctor" value="${esc(a.doctor)}" required></label>
        <label class="field"><span>${esc(t("specialty"))}</span><input name="specialty" value="${esc(a.specialty)}"></label>
        <div class="grid2">
          <label class="field"><span>${esc(t("date"))}</span><input type="date" name="date" value="${esc(a.datetime.slice(0, 10))}" required></label>
          <label class="field"><span>${esc(t("time"))}</span><input type="time" name="time" value="${esc(a.datetime.slice(11, 16))}" required></label>
        </div>
        <label class="field"><span>${esc(t("address"))}</span><textarea name="address" rows="2">${esc(a.address)}</textarea></label>
        <label class="field"><span>${esc(t("phone"))}</span><input type="tel" name="phone" value="${esc(a.phone)}" dir="ltr"></label>
        <label class="field"><span>${esc(t("notes"))}</span><textarea name="notes" rows="2">${esc(a.notes)}</textarea></label>
        <div class="actions">
          ${appt ? `<button type="button" class="btn danger" data-del>${esc(t("delete"))}</button>` : ""}
          <button type="button" class="btn ghost" data-close>${esc(t("cancel"))}</button>
          <button type="submit" class="btn primary">${esc(t("save"))}</button>
        </div>
      </form>`);
    const form = $("#appt-form");
    $("[data-close]", form).addEventListener("click", closeModal);
    const del = $("[data-del]", form);
    if (del) del.addEventListener("click", () => {
      if (!confirm(t("confirmDelete", { name: a.doctor }))) return;
      state.appts = state.appts.filter((x) => x.id !== a.id);
      save(); closeModal(); render();
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const doctor = String(fd.get("doctor") || "").trim();
      if (!doctor) { alert(t("required", { field: t("doctor") })); return; }
      const data = {
        id: appt ? appt.id : uid(),
        doctor, specialty: String(fd.get("specialty") || "").trim(),
        address: String(fd.get("address") || "").trim(), phone: String(fd.get("phone") || "").trim(),
        datetime: `${fd.get("date")}T${fd.get("time")}`, notes: String(fd.get("notes") || "").trim()
      };
      if (appt) state.appts = state.appts.map((x) => (x.id === appt.id ? data : x)); else state.appts.push(data);
      save(); closeModal(); render();
    });
  }

  // ---------- Scan (OCR) ----------
  let tesseractLoading = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve();
    if (!tesseractLoading) {
      tesseractLoading = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = TESSERACT_URL; s.onload = resolve; s.onerror = () => { tesseractLoading = null; reject(new Error("load")); };
        document.head.appendChild(s);
      });
    }
    return tesseractLoading;
  }

  function startScan(form) {
    const area = $("#scan-area", form);
    area.innerHTML = `
      <div class="scan-box">
        <p>${esc(t("scanHelp"))}</p>
        <label class="btn primary block file-btn">📷 ${esc(t("takePhoto"))}
          <input type="file" accept="image/*" capture="environment" hidden></label>
        <div class="scan-result"></div>
      </div>`;
    loadTesseract().catch(() => {}); // préchargement
    $("input[type=file]", area).addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const out = $(".scan-result", area);
      out.innerHTML = `<p class="loading">⏳ ${esc(t("reading"))}</p>`;
      try {
        const img = await downscale(file, 1600);
        await loadTesseract();
        const { data } = await window.Tesseract.recognize(img, "fra");
        const candidates = extractNames(data);
        if (!candidates.length) { out.innerHTML = `<p class="warn">${esc(t("noText"))}</p>`; return; }
        out.innerHTML = `<p>${esc(t("pickName"))}</p><div class="chips">${candidates.map((c) => `<button type="button" class="chip" dir="ltr">${esc(c)}</button>`).join("")}</div>`;
        out.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => {
          form.elements.name.value = b.textContent;
          const dose = b.textContent.match(/\d+[.,]?\d*\s?(mg|g|µg|mcg|ml|ui)\b/i);
          if (dose && !form.elements.dose.value) form.elements.dose.value = dose[0];
          area.innerHTML = "";
          form.elements.dose.focus();
        }));
      } catch (err) {
        console.error(err);
        out.innerHTML = `<p class="warn">${esc(t("scanError"))}</p>`;
      }
    });
  }

  function extractNames(data) {
    const lines = (data.lines || []).map((l) => ({ text: l.text.replace(/[|_~*«»"“”®™©]/g, " ").replace(/\s+/g, " ").trim(), conf: l.confidence || 0, h: l.bbox ? l.bbox.y1 - l.bbox.y0 : 0 }));
    const seen = new Set();
    return lines
      .filter((l) => l.text.length >= 3 && /[A-Za-zÀ-ÿ]{3,}/.test(l.text) && l.conf > 40)
      .sort((a, b) => b.h - a.h || b.conf - a.conf) // les plus gros caractères d'abord (souvent le nom)
      .map((l) => l.text)
      .filter((s) => { const k = s.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 8);
  }

  function downscale(file, max) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        const ctx = c.getContext("2d");
        ctx.filter = "grayscale(1) contrast(1.3)";
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c);
      };
      img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    });
  }

  // ---------- Notifications ----------
  let swReg = null;
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").then((r) => (swReg = r)).catch(() => {});
  }

  async function enableNotifications() {
    if (!("Notification" in window)) return;
    try { await Notification.requestPermission(); } catch (e) { /* ancien Safari */ }
  }

  async function notify(title, body, tag) {
    showBanner(`🔔 ${title} — ${body}`);
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const opts = { body, tag, icon: "icons/icon-192.png", badge: "icons/icon-192.png", renotify: true };
    try {
      const reg = swReg || (await navigator.serviceWorker.ready);
      await reg.showNotification(title, opts);
    } catch (e) {
      try { new Notification(title, opts); } catch (_) { /* rien */ }
    }
  }

  let bannerTimer;
  function showBanner(text) {
    const b = $("#banner");
    b.textContent = text; b.hidden = false;
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => (b.hidden = true), 60000);
  }
  $("#banner").addEventListener("click", () => ($("#banner").hidden = true));

  function checkReminders() {
    const now = new Date();
    const today = ymd(now);
    let changed = false;
    const fire = (key, title, body) => {
      if (state.notified[key]) return;
      state.notified[key] = 1; changed = true;
      notify(title, body, key);
    };

    for (const i of intakesFor(today)) {
      if (i.takenAt) continue;
      const mins = (atTime(today, i.time) - now) / 60000;
      const title = t("takeMed", { name: i.med.name }) + (i.med.dose ? ` (${i.med.dose})` : "");
      for (const r of REMINDERS) {
        if (mins <= r && mins > r - 5 && mins > 0) fire(`${i.key}|${r}`, title, `${t("reminderIn", { min: Math.max(1, Math.ceil(mins)) })} · ${i.time}`);
      }
      if (mins <= 0 && mins > -15) fire(`${i.key}|0`, title, `${t("reminderNow")} · ${i.time}`);
    }
    for (const a of state.appts) {
      const mins = (new Date(a.datetime) - now) / 60000;
      for (const r of REMINDERS) {
        if (mins <= r && mins > r - 5 && mins > 0) fire(`appt|${a.id}|${a.datetime}|${r}`, t("apptWith", { doctor: a.doctor }), `${t("reminderIn", { min: Math.max(1, Math.ceil(mins)) })} · ${a.datetime.slice(11, 16)}${a.address ? " · " + a.address : ""}`);
      }
    }
    // Nettoyage des anciennes clés (> 3 jours)
    const cutoff = addDays(today, -3);
    for (const k of Object.keys(state.notified)) {
      const d = k.startsWith("appt|") ? k.split("|")[2].slice(0, 10) : k.slice(0, 10);
      if (d < cutoff) { delete state.notified[k]; changed = true; }
    }
    if (changed) save();
    if (tab === "today" && !modal.open) render(); // met à jour les statuts « en retard »
  }

  // ---------- Export Calendrier (.ics) ----------
  const icsEsc = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
  const icsDate = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  function fold(line) {
    // lignes ICS de 75 octets max
    const out = []; let cur = ""; let bytes = 0;
    for (const ch of line) {
      const b = new TextEncoder().encode(ch).length;
      if (bytes + b > 73) { out.push(cur); cur = " "; bytes = 1; }
      cur += ch; bytes += b;
    }
    out.push(cur);
    return out.join("\r\n");
  }
  function alarms(desc) {
    return REMINDERS.flatMap((r) => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsEsc(desc)}`, `TRIGGER:-PT${r}M`, "END:VALARM"]);
  }

  function buildIcs(kind) {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mes soins//FR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
    let n = 0;
    if (kind === "meds") {
      for (const m of state.meds) {
        const start = m.start && m.start > ymd(new Date()) ? m.start : ymd(new Date());
        if (m.end && m.end < start) continue;
        for (const time of m.times) {
          const s = atTime(start, time);
          const e = new Date(s.getTime() + 5 * 60000);
          const summary = `💊 ${m.name}${m.dose ? " – " + m.dose : ""}`;
          lines.push("BEGIN:VEVENT", `UID:med-${m.id}-${time.replace(":", "")}@mes-soins`, `DTSTAMP:${stamp}`,
            `DTSTART:${icsDate(s)}`, `DTEND:${icsDate(e)}`,
            `RRULE:FREQ=DAILY${m.end ? ";UNTIL=" + m.end.replace(/-/g, "") + "T235959" : ""}`,
            `SUMMARY:${icsEsc(summary)}`, ...(m.notes ? [`DESCRIPTION:${icsEsc(m.notes)}`] : []), ...alarms(summary), "END:VEVENT");
          n++;
        }
      }
    } else {
      for (const a of state.appts) {
        const s = new Date(a.datetime);
        if (s < new Date()) continue;
        const e = new Date(s.getTime() + 60 * 60000);
        const summary = `🩺 ${a.doctor}${a.specialty ? " (" + a.specialty + ")" : ""}`;
        const desc = [a.phone && `Tél: ${a.phone}`, a.notes].filter(Boolean).join("\n");
        lines.push("BEGIN:VEVENT", `UID:appt-${a.id}@mes-soins`, `DTSTAMP:${stamp}`, `DTSTART:${icsDate(s)}`, `DTEND:${icsDate(e)}`,
          `SUMMARY:${icsEsc(summary)}`, ...(a.address ? [`LOCATION:${icsEsc(a.address)}`] : []), ...(desc ? [`DESCRIPTION:${icsEsc(desc)}`] : []),
          ...alarms(summary), "END:VEVENT");
        n++;
      }
    }
    lines.push("END:VCALENDAR");
    return { text: lines.map(fold).join("\r\n") + "\r\n", count: n };
  }

  function exportIcs(kind) {
    const { text, count } = buildIcs(kind);
    if (!count) { alert(t("nothingToExport")); return; }
    const name = kind === "meds" ? "medicaments.ics" : "rendez-vous.ics";
    const file = new File([text], name, { type: "text/calendar" });
    const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
    const standalone = isStandalone();
    const title = t(kind === "meds" ? "exportMeds" : "exportAppts");
    openModal(`
      <div class="form">
        <h2>📆 ${esc(title)}</h2>
        ${standalone ? "" : `<button type="button" class="btn primary block" data-open>${esc(t("icsOpen"))}</button>`}
        ${canShare ? `<button type="button" class="btn ${standalone ? "primary " : ""}block" data-share>${esc(t("icsShare"))}</button>
          <p class="muted">${esc(t("icsShareHelp"))}</p>` : ""}
        ${!canShare && standalone ? `<p class="warn">${esc(t("icsNoShare"))}</p>` : ""}
        <div class="actions"><button type="button" class="btn ghost" data-close>${esc(t("close"))}</button></div>
      </div>`);
    $("[data-close]", modal).addEventListener("click", closeModal);
    const op = $("[data-open]", modal);
    if (op) op.addEventListener("click", () => {
      const url = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
      window.location.href = url; // Safari affiche « Ajouter tout au calendrier »
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
    const sh = $("[data-share]", modal);
    if (sh) sh.addEventListener("click", () => navigator.share({ files: [file], title: name }).catch(() => {}));
  }

  // ---------- Sauvegarde ----------
  function exportData() {
    const blob = new Blob([JSON.stringify({ app: "mes-soins", version: 1, exportedAt: new Date().toISOString(), meds: state.meds, appts: state.appts, taken: state.taken, settings: state.settings }, null, 2)], { type: "application/json" });
    const name = `mes-soins-sauvegarde-${ymd(new Date())}.json`;
    const file = new File([blob], name, { type: "application/json" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).catch(() => {});
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function importData(file) {
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== "mes-soins" || !Array.isArray(data.meds) || !Array.isArray(data.appts)) throw new Error("format");
      if (!confirm(t("confirmImport"))) return;
      state = Object.assign(defaultState(), { meds: data.meds, appts: data.appts, taken: data.taken || {}, settings: Object.assign({ lang: "fr" }, data.settings) });
      save(); applyLang(); render(); alert(t("importDone"));
    } catch (e) {
      alert(t("importError"));
    }
  }

  // ---------- Démarrage ----------
  applyLang();
  render();
  checkReminders();
  setInterval(checkReminders, 20000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      if (tab === "today" && viewDate !== ymd(new Date()) && dayLabel(viewDate) === t("yesterday")) viewDate = ymd(new Date());
      checkReminders();
    }
  });
})();
