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
    doctors: [],    // dossiers médecins
    taken: {},      // "YYYY-MM-DD|medId|HH:MM" -> ISO date de validation
    notified: {},   // clés de rappels déjà envoyés
    settings: { lang: browserLang(), bigText: false }
  });
  function browserLang() {
    const code = (navigator.language || "fr").slice(0, 2).toLowerCase();
    return LANGS.some((l) => l.code === code) ? code : "fr";
  }

  let state = load();
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultState();
      return migrate(Object.assign(defaultState(), JSON.parse(raw)));
    } catch (e) {
      return defaultState();
    }
  }
  // Relie les anciens rendez-vous à un dossier médecin
  function migrate(st) {
    for (const a of st.appts) {
      if (a.doctorId && st.doctors.some((d) => d.id === a.doctorId)) continue;
      a.doctorId = findOrCreateDoctor(st, a).id;
    }
    return st;
  }
  function normName(s) { return String(s || "").toLowerCase().replace(/^(dr\.?|docteur|dre?)\s+/i, "").replace(/\s+/g, " ").trim(); }
  function findOrCreateDoctor(st, info) {
    const key = normName(info.doctor || info.name);
    let d = st.doctors.find((x) => normName(x.name) === key);
    if (!d) {
      d = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), name: String(info.doctor || info.name || "").trim(), specialty: info.specialty || "", address: info.address || "", phone: info.phone || "", notes: "" };
      st.doctors.push(d);
    } else {
      // complète les coordonnées manquantes
      for (const k of ["specialty", "address", "phone"]) if (!d[k] && info[k]) d[k] = info[k];
    }
    return d;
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
  const langInfo = () => LANGS.find((l) => l.code === state.settings.lang) || LANGS[0];
  const locale = () => langInfo().locale;
  // langue de lecture des boîtes et ordonnances (l'arabe utilise le français, langue des notices en Suisse)
  const ocrLang = () => ({ en: "eng", it: "ita", de: "deu" }[state.settings.lang] || "fra");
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
    document.documentElement.classList.toggle("big", !!state.settings.bigText);
    $("#app-title").textContent = t("appTitle");
    document.title = t("appTitle");
    $("#lang-toggle").textContent = "🌐 " + langInfo().label;
    document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  }
  function setLang(code) {
    if (!I18N[code]) return;
    state.settings.lang = code;
    save(); applyLang(); render();
  }
  $("#lang-toggle").addEventListener("click", () => {
    openModal(`
      <div class="form">
        <h2>🌐 ${esc(t("language"))}</h2>
        <div class="lang-list">${LANGS.map((l) => `<button type="button" class="btn block ${l.code === state.settings.lang ? "primary" : ""}" data-lang="${l.code}" lang="${l.code}">${esc(l.label)}</button>`).join("")}</div>
        <div class="actions"><button type="button" class="btn ghost" data-close>${esc(t("close"))}</button></div>
      </div>`);
    $("[data-close]", modal).addEventListener("click", closeModal);
    modal.querySelectorAll("[data-lang]").forEach((b) => b.addEventListener("click", () => { closeModal(); setLang(b.dataset.lang); }));
  });

  // ---------- Navigation ----------
  let tab = "today";
  let viewDate = ymd(new Date());
  let currentDoctorId = null;
  $("#tabbar").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (!btn) return;
    tab = btn.dataset.tab;
    if (tab === "today") viewDate = ymd(new Date());
    if (tab === "docs") currentDoctorId = null;
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b === btn));
    render();
    window.scrollTo(0, 0);
  });

  function goToDoctor(id) {
    tab = "docs"; currentDoctorId = id;
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === "docs"));
    render(); window.scrollTo(0, 0);
  }

  function render() {
    const v = $("#view");
    if (tab === "today") v.innerHTML = renderToday();
    else if (tab === "meds") v.innerHTML = renderMeds();
    else if (tab === "appts") v.innerHTML = renderAppts();
    else if (tab === "docs") { v.innerHTML = currentDoctorId ? renderDoctor(currentDoctorId) : renderDoctors(); if (currentDoctorId) fillThumbs(currentDoctorId); }
    else v.innerHTML = renderSettings();
    makeAccessible(v);
  }

  // VoiceOver : les cartes cliquables sont annoncées comme des boutons
  function makeAccessible(root) {
    root.querySelectorAll("[data-act]").forEach((el) => {
      if (/^(BUTTON|A|INPUT|SELECT|TEXTAREA|LABEL)$/.test(el.tagName)) return;
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
    });
  }

  // ---------- Lecture à voix haute ----------
  const NOVELTY = /(albert|bad news|bahh|bells|boing|bubbles|cellos|wobble|zarvox|trinoids|whisper|jester|organ|superstar|good news|junior|ralph|fred|kathy|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)/i;
  function voicesForLang() {
    if (!("speechSynthesis" in window)) return [];
    const lang = state.settings.lang;
    return speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").toLowerCase().startsWith(lang) && !NOVELTY.test(v.name) && !/siri/i.test(v.name + v.voiceURI));
  }
  function voiceScore(v) {
    const id = (v.name + " " + v.voiceURI).toLowerCase();
    return (/premium/.test(id) ? 4 : 0) + (/enhanced|améliorée|amelioree|verbessert|migliorata/.test(id) ? 3 : 0) +
      (v.localService ? 1 : 0) + (v.lang.toLowerCase().replace("_", "-") === locale().toLowerCase() ? 1 : 0);
  }
  function bestVoice() {
    const list = voicesForLang();
    const chosen = state.settings.voices && state.settings.voices[state.settings.lang];
    return list.find((v) => v.voiceURI === chosen) || list.sort((a, b) => voiceScore(b) - voiceScore(a))[0] || null;
  }
  if ("speechSynthesis" in window) {
    speechSynthesis.getVoices();
    speechSynthesis.addEventListener && speechSynthesis.addEventListener("voiceschanged", () => { if (tab === "settings" && !modal.open) render(); });
  }
  // Sur iPhone, une voix listée mais non utilisable reste muette : on réessaie alors avec la voix par défaut
  // Sur iPhone, la voix suit le bouton silencieux et ne sort que dans les écouteurs.
  // En jouant un court son muet au moment du toucher, l'iPhone passe en mode « lecture »
  // et la voix sort aussi par le haut-parleur.
  let silentAudio = null;
  function silentWavUrl() {
    const rate = 8000, n = rate / 2, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const str = (o, x) => { for (let i = 0; i < x.length; i++) v.setUint8(o + i, x.charCodeAt(i)); };
    str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true);
    return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  }
  function unlockSpeaker() {
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) { /* ancien iOS */ }
    try {
      if (!silentAudio) { silentAudio = new Audio(silentWavUrl()); silentAudio.setAttribute("playsinline", ""); }
      silentAudio.currentTime = 0;
      const pr = silentAudio.play();
      if (pr && pr.catch) pr.catch(() => {});
    } catch (e) { /* rien */ }
  }
  function speak(text, noVoice) {
    if (!("speechSynthesis" in window)) { alert(t("noSpeech")); return; }
    if (!noVoice) unlockSpeaker();
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = noVoice ? null : bestVoice();
    if (v) u.voice = v;
    u.lang = v ? v.lang : locale();
    u.rate = 0.92;
    let started = false;
    u.onstart = () => { started = true; };
    u.onerror = () => { if (!started && v) speak(text, true); };
    setTimeout(() => speechSynthesis.speak(u), 60);
    if (v) setTimeout(() => { if (!started && !speechSynthesis.speaking) speak(text, true); }, 1800);
  }
  // Heure dite naturellement : « 10 heures 30 », « 10 Uhr 30 »…
  function spokenTime(hhmm) {
    const [h, m] = hhmm.split(":").map(Number);
    switch (state.settings.lang) {
      case "de": return m ? `${h} Uhr ${m}` : `${h} Uhr`;
      case "it": return m ? `alle ${h} e ${m}` : `alle ${h}`;
      case "en": return m ? `${h}:${pad(m)}` : `${h} o'clock`;
      case "ar": return m ? `الساعة ${h} و${m} دقيقة` : `الساعة ${h}`;
      default: return m ? `${h} heure${h > 1 ? "s" : ""} ${m}` : `${h} heure${h > 1 ? "s" : ""}`;
    }
  }
  function apptSpeech(a) {
    const d = a.datetime.slice(0, 10);
    const label = dayLabel(d);
    return t("apptSay", { doctor: a.doctor, date: label || fmtDate(d), time: spokenTime(a.datetime.slice(11, 16)) });
  }
  function daySpeech() {
    const now = new Date();
    const list = intakesFor(viewDate);
    const parts = [(dayLabel(viewDate) || fmtDate(viewDate)) + "."];
    if (!list.length) parts.push(t("noIntakes"));
    for (const i of list) {
      const status = i.takenAt ? t("taken") : atTime(i.dateStr, i.time) < now ? t("late") : t("notTaken");
      parts.push(t("medSay", { time: spokenTime(i.time), name: i.med.name, status: status.toLowerCase() }));
    }
    const next = apptsThisWeek()[0];
    if (next) parts.push(t("nextAppt") + " : " + apptSpeech(next));
    return parts.join(" ");
  }
  // Rendez-vous des 7 prochains jours seulement
  function apptsThisWeek() {
    const now = new Date(), limit = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
    return state.appts.filter((a) => { const d = new Date(a.datetime); return d >= now && d <= limit; })
      .sort((a, b) => a.datetime.localeCompare(b.datetime));
  }
  function apptsSpeech() {
    const up = apptsThisWeek();
    if (!up.length) return t("noApptsWeek");
    return up.map(apptSpeech).join(" ");
  }
  const listenBtn = (act, key) => `<div class="listen-row"><button class="btn listen" data-act="${act}">${esc(t(key))}</button><button class="btn listen-stop" data-act="speak-stop" aria-label="${esc(t("stopSpeak"))}">⏹</button></div>`;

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
      </div>` + listenBtn("speak-day", "listenDay");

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
            ? `<button class="btn small ghost" data-act="untake" data-key="${esc(i.key)}" aria-label="${esc(t("undo") + " : " + i.med.name + ", " + i.time)}">${esc(t("undo"))}</button>`
            : `<button class="btn take" data-act="take" data-key="${esc(i.key)}" aria-label="${esc(t("markTaken") + " : " + i.med.name + ", " + i.time)}">${esc(t("markTaken"))}</button>`}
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
          ${a.doctorId && tab !== "docs" ? `<button class="btn small" data-act="open-doctor" data-id="${esc(a.doctorId)}">🗂️ ${esc(t("folder"))}</button>` : ""}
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
          ${doctorName(m.doctorId) ? `<div class="muted" dir="auto">🩺 ${esc(doctorName(m.doctorId))}</div>` : ""}
        </article>`;
    }).join("");
    return html;
  }

  // ---------- Vue Rendez-vous ----------
  function renderAppts() {
    let html = `<button class="btn primary block" data-act="add-appt">＋ ${esc(t("addAppt"))}</button>` + listenBtn("speak-appts", "listenAppts");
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
        <div class="seg lang-seg">
          ${LANGS.map((l) => `<button class="${state.settings.lang === l.code ? "on" : ""}" data-act="lang" data-lang="${l.code}" lang="${l.code}">${esc(l.label)}</button>`).join("")}
        </div>
      </section>
      <section class="card">
        <h2>👁️ ${esc(t("a11yTitle"))}</h2>
        <p>${esc(t("a11yExplain"))}</p>
        <button class="btn block ${state.settings.bigText ? "primary" : ""}" data-act="big-text" role="switch" aria-checked="${state.settings.bigText ? "true" : "false"}">${state.settings.bigText ? "✓ " : ""}${esc(t("a11yToggle"))}</button>
        <p class="muted small">${esc(t("a11yVoiceOver"))}</p>
      </section>
      <section class="card">
        <h2>🔊 ${esc(t("voiceLabel"))}</h2>
        ${voicesForLang().length ? `<label class="field"><select data-act="voice">
          <option value="">${esc(t("voiceAuto"))}${bestVoice() ? " (" + esc(bestVoice().name) + ")" : ""}</option>
          ${voicesForLang().sort((x, y) => voiceScore(y) - voiceScore(x)).map((v) => `<option value="${esc(v.voiceURI)}" ${state.settings.voices && state.settings.voices[state.settings.lang] === v.voiceURI ? "selected" : ""}>${esc(v.name)}</option>`).join("")}
        </select></label>` : ""}
        <button class="btn block" data-act="voice-test">${esc(t("voiceTest"))}</button>
        <p class="muted small">${esc(t("voiceHelp"))}</p>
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
      case "speak-day": speak(daySpeech()); break;
      case "speak-appts": speak(apptsSpeech()); break;
      case "voice-test": speak(t("voiceSample")); break;
      case "speak-stop": if ("speechSynthesis" in window) speechSynthesis.cancel(); break;
      case "big-text": state.settings.bigText = !state.settings.bigText; save(); applyLang(); render(); break;
      case "day": viewDate = addDays(viewDate, Number(el.dataset.n)); render(); break;
      case "take": state.taken[el.dataset.key] = new Date().toISOString(); save(); render(); break;
      case "untake": delete state.taken[el.dataset.key]; save(); render(); break;
      case "add-med": openMedForm(null, el.dataset.doctor ? { doctorId: el.dataset.doctor } : null); break;
      case "open-doctor": goToDoctor(el.dataset.id); break;
      case "doctors-back": currentDoctorId = null; render(); window.scrollTo(0, 0); break;
      case "add-doctor": openDoctorForm(); break;
      case "edit-doctor": openDoctorForm(state.doctors.find((d) => d.id === el.dataset.id)); break;
      case "add-doc": openDocForm(el.dataset.id, el.dataset.type); break;
      case "view-doc": openDocViewer(el.dataset.id); break;
      case "edit-med": openMedForm(state.meds.find((m) => m.id === el.dataset.id)); break;
      case "add-appt": openApptForm(null, el.dataset.doctor); break;
      case "edit-appt": openApptForm(state.appts.find((a) => a.id === el.dataset.id)); break;
      case "lang": setLang(el.dataset.lang); break;
      case "enable-notif":
        if (!("Notification" in window)) { alert(t("notifNeedInstall")); break; }
        await enableNotifications(); render(); break;
      case "test-notif": notify(t("appTitle"), t("notifOn"), "test"); break;
      case "ics-meds": exportIcs("meds"); break;
      case "ics-appts": exportIcs("appts"); break;
      case "export-data": exportData(); break;
    }
  });
  $("#view").addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.getAttribute("role") === "button") { e.preventDefault(); e.target.click(); }
  });
  $("#view").addEventListener("change", (e) => {
    if (e.target.dataset.act === "voice") {
      state.settings.voices = Object.assign({}, state.settings.voices, { [state.settings.lang]: e.target.value });
      save(); speak(t("voiceSample")); return;
    }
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
  function doctorOptions(selected, withNew) {
    const docs = state.doctors.slice().sort((a, b) => a.name.localeCompare(b.name));
    return `<option value="">${esc(withNew ? t("newDoctor") : "—")}</option>` +
      docs.map((d) => `<option value="${esc(d.id)}" ${d.id === selected ? "selected" : ""}>${esc(d.name)}</option>`).join("");
  }
  const doctorName = (id) => { const d = state.doctors.find((x) => x.id === id); return d ? d.name : ""; };

  function openMedForm(med, prefill) {
    const m = Object.assign({ name: "", dose: "", times: ["08:00"], start: ymd(new Date()), end: "", notes: "", doctorId: "" }, med || prefill || {});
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
        ${state.doctors.length ? `<label class="field"><span>${esc(t("prescribedBy"))}</span><select name="doctorId">${doctorOptions(m.doctorId, false)}</select></label>` : ""}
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
        notes: String(fd.get("notes") || "").trim(),
        doctorId: fd.get("doctorId") || ""
      };
      if (med) state.meds = state.meds.map((x) => (x.id === med.id ? data : x)); else state.meds.push(data);
      save(); closeModal(); render();
    });
  }

  // Formulaire rendez-vous
  function openApptForm(appt, doctorId) {
    const tomorrow = addDays(ymd(new Date()), 1);
    const pre = state.doctors.find((d) => d.id === doctorId);
    const a = appt || { doctor: pre ? pre.name : "", specialty: pre ? pre.specialty : "", address: pre ? pre.address : "", phone: pre ? pre.phone : "", datetime: `${tomorrow}T09:00`, notes: "", doctorId: pre ? pre.id : "" };
    openModal(`
      <form method="dialog" class="form" id="appt-form">
        <h2>${esc(appt ? t("editAppt") : t("addAppt"))}</h2>
        ${state.doctors.length ? `<label class="field"><span>${esc(t("chooseDoctor"))}</span><select name="doctorId">${doctorOptions(a.doctorId, true)}</select></label>` : ""}
        <div id="doctor-summary" class="card doctor-summary" hidden></div>
        <div id="doctor-fields">
          <label class="field"><span>${esc(t("doctor"))}</span><input name="doctor" value="${esc(a.doctor)}"></label>
          <label class="field"><span>${esc(t("specialty"))}</span><input name="specialty" value="${esc(a.specialty)}"></label>
          <label class="field"><span>${esc(t("address"))}</span><textarea name="address" rows="2">${esc(a.address)}</textarea></label>
          <label class="field"><span>${esc(t("phone"))}</span><input type="text" name="phone" value="${esc(a.phone)}" dir="ltr" autocomplete="tel" placeholder="${esc(t("phoneHint"))}"></label>
        </div>
        <div class="grid2">
          <label class="field"><span>${esc(t("date"))}</span><input type="date" name="date" value="${esc(a.datetime.slice(0, 10))}" required></label>
          <label class="field"><span>${esc(t("time"))}</span><input type="time" name="time" value="${esc(a.datetime.slice(11, 16))}" required></label>
        </div>
        <label class="field"><span>${esc(t("notes"))}</span><textarea name="notes" rows="2">${esc(a.notes)}</textarea></label>
        <div class="actions">
          ${appt ? `<button type="button" class="btn danger" data-del>${esc(t("delete"))}</button>` : ""}
          <button type="button" class="btn ghost" data-close>${esc(t("cancel"))}</button>
          <button type="submit" class="btn primary">${esc(t("save"))}</button>
        </div>
      </form>`);
    const form = $("#appt-form");
    $("[data-close]", form).addEventListener("click", closeModal);
    const sel = form.elements.doctorId;
    // Médecin existant : on affiche ses coordonnées sans les redemander
    const syncDoctor = (fill) => {
      const d = sel && state.doctors.find((x) => x.id === sel.value);
      $("#doctor-fields", form).hidden = !!d;
      const sum = $("#doctor-summary", form);
      sum.hidden = !d;
      sum.innerHTML = d ? `<div class="card-title" dir="auto">🩺 ${esc(d.name)}</div>
        ${d.specialty ? `<div class="muted" dir="auto">${esc(d.specialty)}</div>` : ""}
        ${d.address ? `<div dir="auto">📍 ${esc(d.address)}</div>` : ""}
        ${d.phone ? `<div dir="ltr" class="phone">📞 ${esc(d.phone)}</div>` : ""}
        <p class="muted small">${esc(t("editInFolder"))}</p>` : "";
      if (fill) for (const f of ["doctor", "specialty", "address", "phone"]) form.elements[f].value = "";
    };
    if (sel) { sel.addEventListener("change", () => syncDoctor(true)); syncDoctor(false); }
    const del = $("[data-del]", form);
    if (del) del.addEventListener("click", () => {
      if (!confirm(t("confirmDelete", { name: a.doctor }))) return;
      state.appts = state.appts.filter((x) => x.id !== a.id);
      save(); closeModal(); render();
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      let d = state.doctors.find((x) => x.id === fd.get("doctorId"));
      const data = {
        id: appt ? appt.id : uid(),
        datetime: `${fd.get("date")}T${fd.get("time")}`, notes: String(fd.get("notes") || "").trim()
      };
      if (d) {
        Object.assign(data, { doctor: d.name, specialty: d.specialty || "", address: d.address || "", phone: d.phone || "" });
      } else {
        const doctor = String(fd.get("doctor") || "").trim();
        if (!doctor) { alert(t("required", { field: t("doctor") })); return; }
        Object.assign(data, { doctor, specialty: String(fd.get("specialty") || "").trim(),
          address: String(fd.get("address") || "").trim(), phone: normPhone(fd.get("phone")) });
        d = findOrCreateDoctor(state, data);
      }
      data.doctorId = d.id;
      if (appt) state.appts = state.appts.map((x) => (x.id === appt.id ? data : x)); else state.appts.push(data);
      save(); closeModal(); render();
    });
  }

  // ---------- Suivi médical : dossiers par médecin ----------
  const DOC_TYPES = ["prescription", "analysis", "other"];
  const DOC_ICON = { prescription: "📝", analysis: "🧪", other: "📄" };

  // Stockage des documents (photos) dans IndexedDB, sur l'appareil uniquement
  let dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open("mes-soins-docs", 1);
        req.onupgradeneeded = () => {
          const store = req.result.createObjectStore("docs", { keyPath: "id" });
          store.createIndex("doctorId", "doctorId");
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { dbPromise = null; reject(req.error); };
      });
    }
    return dbPromise;
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tr = d.transaction("docs", mode);
      const store = tr.objectStore("docs");
      let result;
      const r = fn(store);
      if (r) r.onsuccess = () => (result = r.result);
      tr.oncomplete = () => resolve(result);
      tr.onerror = () => reject(tr.error);
      tr.onabort = () => reject(tr.error);
    });
  }
  const docsPut = (doc) => tx("readwrite", (s) => s.put(doc));
  const docsGet = (id) => tx("readonly", (s) => s.get(id));
  const docsDelete = (id) => tx("readwrite", (s) => s.delete(id));
  const docsClear = () => tx("readwrite", (s) => s.clear());
  const docsAll = () => tx("readonly", (s) => s.getAll());
  const docsForDoctor = (doctorId) => tx("readonly", (s) => s.index("doctorId").getAll(doctorId));

  const blobToDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
  const dataUrlToBlob = async (u) => (await fetch(u)).blob();
  async function docToJson(d) {
    return Object.assign({}, d, { pages: await Promise.all(d.pages.map(blobToDataUrl)), thumb: d.thumb ? await blobToDataUrl(d.thumb) : null });
  }
  async function docFromJson(j) {
    return Object.assign({}, j, { pages: await Promise.all((j.pages || []).map(dataUrlToBlob)), thumb: j.thumb ? await dataUrlToBlob(j.thumb) : null });
  }

  // Réduit une photo (JPEG) pour ne pas remplir le téléphone
  function compressImage(file, max, quality) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/jpeg", quality);
      };
      img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    });
  }

  function doctorStats(id) {
    const now = new Date();
    const appts = state.appts.filter((a) => a.doctorId === id).sort((a, b) => a.datetime.localeCompare(b.datetime));
    return {
      appts,
      next: appts.find((a) => new Date(a.datetime) >= now),
      last: appts.filter((a) => new Date(a.datetime) < now).pop(),
      meds: state.meds.filter((m) => m.doctorId === id)
    };
  }

  function renderDoctors() {
    let html = `<p class="intro">${esc(t("foldersIntro"))}</p>
      <button class="btn primary block" data-act="add-doctor">＋ ${esc(t("addDoctor"))}</button>`;
    if (!state.doctors.length) return html + `<p class="empty">${esc(t("noDoctors"))}</p>`;
    html += state.doctors.slice().sort((a, b) => a.name.localeCompare(b.name)).map((d) => {
      const st = doctorStats(d.id);
      return `
        <article class="card folder" data-act="open-doctor" data-id="${esc(d.id)}">
          <div class="folder-icon">🗂️</div>
          <div class="folder-body">
            <div class="card-title" dir="auto">${esc(d.name)}</div>
            ${d.specialty ? `<div class="muted" dir="auto">${esc(d.specialty)}</div>` : ""}
            <div class="small-info">${st.next ? `📅 ${esc(fmtDateTime(new Date(st.next.datetime)))}` : esc(t("noNextAppt"))}</div>
            ${st.meds.length ? `<div class="small-info">💊 ${esc(t("medsCount", { n: st.meds.length }))}</div>` : ""}
          </div>
          <div class="chev">›</div>
        </article>`;
    }).join("");
    return html;
  }

  function renderDoctor(id) {
    const d = state.doctors.find((x) => x.id === id);
    if (!d) { currentDoctorId = null; return renderDoctors(); }
    const st = doctorStats(id);
    const tel = (d.phone || "").replace(/[^\d+]/g, "");
    const now = new Date();
    const upcoming = st.appts.filter((a) => new Date(a.datetime) >= now);
    const past = st.appts.filter((a) => new Date(a.datetime) < now).reverse();
    return `
      <button class="back-btn" data-act="doctors-back">${state.settings.lang === "ar" ? "›" : "‹"} ${esc(t("allFolders"))}</button>
      <section class="card doctor-head" data-act="edit-doctor" data-id="${esc(d.id)}">
        <div class="card-title big" dir="auto">🩺 ${esc(d.name)}</div>
        ${d.specialty ? `<div class="muted" dir="auto">${esc(d.specialty)}</div>` : ""}
        ${d.address ? `<div dir="auto">📍 ${esc(d.address)}</div>` : ""}
        ${d.phone ? `<div dir="ltr" class="phone">📞 ${esc(d.phone)}</div>` : ""}
        ${d.notes ? `<div class="muted" dir="auto">${esc(d.notes)}</div>` : ""}
        <div class="row">
          ${tel ? `<a class="btn small" href="tel:${esc(tel)}" data-stop>${esc(t("call"))}</a>` : ""}
          ${d.address ? `<a class="btn small" href="https://maps.apple.com/?q=${encodeURIComponent(d.address)}" target="_blank" rel="noopener" data-stop>${esc(t("map"))}</a>` : ""}
          <span class="btn small ghost">✏️ ${esc(t("edit"))}</span>
        </div>
      </section>

      <h2 class="section">📅 ${esc(t("followUp"))}</h2>
      ${upcoming.length ? upcoming.map(apptCard).join("") : `<p class="muted pad">${esc(t("noNextAppt"))}</p>`}
      <button class="btn block" data-act="add-appt" data-doctor="${esc(d.id)}">＋ ${esc(t("addAppt"))}</button>
      ${past.length ? `<details class="past"><summary>${esc(t("past"))} (${past.length})</summary>${past.map(apptCard).join("")}</details>` : ""}

      <h2 class="section">📝 ${esc(t("prescriptionTitle"))}</h2>
      ${st.meds.length ? st.meds.map((m) => `
        <article class="card med-line" data-act="edit-med" data-id="${esc(m.id)}">
          <div class="card-title" dir="auto">💊 ${esc(m.name)}</div>
          <div class="muted">${m.dose ? esc(m.dose) + " · " : ""}${esc(m.times.join(" · "))}</div>
        </article>`).join("") : `<p class="muted pad">${esc(t("noPrescribedMeds"))}</p>`}
      <div class="grid2">
        <button class="btn" data-act="add-doc" data-id="${esc(d.id)}" data-type="prescription">📷 ${esc(t("scanPrescription"))}</button>
        <button class="btn" data-act="add-med" data-doctor="${esc(d.id)}">＋ ${esc(t("addMed"))}</button>
      </div>
      <div class="thumbs" data-thumbs="prescription"></div>

      <h2 class="section">🧪 ${esc(t("analysesTitle"))}</h2>
      <button class="btn block" data-act="add-doc" data-id="${esc(d.id)}" data-type="analysis">📷 ${esc(t("scanAnalysis"))}</button>
      <div class="thumbs" data-thumbs="analysis"></div>

      <h2 class="section">📄 ${esc(t("otherDocs"))}</h2>
      <button class="btn block" data-act="add-doc" data-id="${esc(d.id)}" data-type="other">📷 ${esc(t("addDocument"))}</button>
      <div class="thumbs" data-thumbs="other"></div>
    `;
  }

  const thumbUrls = [];
  async function fillThumbs(doctorId) {
    while (thumbUrls.length) URL.revokeObjectURL(thumbUrls.pop());
    let docs = [];
    try { docs = await docsForDoctor(doctorId); } catch (e) { console.error(e); return; }
    if (tab !== "docs" || currentDoctorId !== doctorId) return;
    docs.sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.createdAt - a.createdAt);
    for (const type of DOC_TYPES) {
      const box = document.querySelector(`[data-thumbs="${type}"]`);
      if (!box) continue;
      const list = docs.filter((x) => x.type === type);
      box.innerHTML = list.length ? list.map((x) => {
        const url = URL.createObjectURL(x.thumb || x.pages[0]);
        thumbUrls.push(url);
        return `<button class="thumb" data-act="view-doc" data-id="${esc(x.id)}">
          <img src="${url}" alt="">
          <span dir="auto">${esc(x.title || t("docType_" + x.type))}</span>
          <small>${esc(x.date ? fmtDate(x.date, { day: "numeric", month: "short", year: "numeric" }) : "")}${x.pages.length > 1 ? " · " + esc(t("pagesCount", { n: x.pages.length })) : ""}</small>
        </button>`;
      }).join("") : `<p class="muted pad">${esc(t("noDocs"))}</p>`;
    }
  }

  // Numéro dicté : « plus 41 22… » → « +41 22… »
  function normPhone(v) {
    const raw = String(v || "").trim();
    const clean = raw.replace(/^(plus|più|\+)\s*/i, "+").replace(/\(0\)/g, "").replace(/[^\d+ ]/g, " ").replace(/\s+/g, " ").trim();
    return (clean.match(/\d/g) || []).length >= 6 ? clean : raw;
  }
  function openDoctorForm(doc) {
    const d = doc || { name: "", specialty: "", address: "", phone: "", notes: "" };
    openModal(`
      <form method="dialog" class="form" id="doctor-form">
        <h2>${esc(doc ? t("editDoctor") : t("addDoctor"))}</h2>
        <label class="field"><span>${esc(t("doctor"))}</span><input name="name" value="${esc(d.name)}" required></label>
        <label class="field"><span>${esc(t("specialty"))}</span><input name="specialty" value="${esc(d.specialty)}"></label>
        <label class="field"><span>${esc(t("address"))}</span><textarea name="address" rows="2">${esc(d.address)}</textarea></label>
        <label class="field"><span>${esc(t("phone"))}</span><input type="text" name="phone" value="${esc(d.phone)}" dir="ltr" autocomplete="tel" placeholder="${esc(t("phoneHint"))}"></label>
        <label class="field"><span>${esc(t("notes"))}</span><textarea name="notes" rows="2">${esc(d.notes)}</textarea></label>
        <div class="actions">
          ${doc ? `<button type="button" class="btn danger" data-del>${esc(t("delete"))}</button>` : ""}
          <button type="button" class="btn ghost" data-close>${esc(t("cancel"))}</button>
          <button type="submit" class="btn primary">${esc(t("save"))}</button>
        </div>
      </form>`);
    const form = $("#doctor-form");
    $("[data-close]", form).addEventListener("click", closeModal);
    const del = $("[data-del]", form);
    if (del) del.addEventListener("click", async () => {
      if (!confirm(t("confirmDeleteDoctor", { name: d.name }))) return;
      try { for (const x of await docsForDoctor(d.id)) await docsDelete(x.id); } catch (e) { console.error(e); }
      state.doctors = state.doctors.filter((x) => x.id !== d.id);
      state.appts.forEach((a) => { if (a.doctorId === d.id) a.doctorId = ""; });
      state.meds.forEach((m) => { if (m.doctorId === d.id) m.doctorId = ""; });
      currentDoctorId = null;
      save(); closeModal(); render();
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const name = String(fd.get("name") || "").trim();
      if (!name) { alert(t("required", { field: t("doctor") })); return; }
      const data = { id: doc ? doc.id : uid(), name };
      for (const k of ["specialty", "address", "phone", "notes"]) data[k] = String(fd.get(k) || "").trim();
      data.phone = normPhone(data.phone);
      if (doc) {
        state.doctors = state.doctors.map((x) => (x.id === doc.id ? data : x));
        // garde les rendez-vous à jour
        state.appts.forEach((a) => { if (a.doctorId === doc.id) Object.assign(a, { doctor: data.name, specialty: data.specialty, address: data.address, phone: data.phone }); });
      } else state.doctors.push(data);
      save(); closeModal();
      if (!doc) goToDoctor(data.id); else render();
    });
  }

  function openDocForm(doctorId, type) {
    openModal(`
      <form method="dialog" class="form" id="doc-form">
        <h2>${DOC_ICON[type] || "📄"} ${esc(t("newDoc_" + type))}</h2>
        <p class="muted">${esc(t("docPhotoHelp"))}</p>
        <label class="btn primary block file-btn">📷 ${esc(t("choosePhotos"))}
          <input type="file" name="photos" accept="image/*" multiple hidden></label>
        <div class="preview" id="doc-preview"></div>
        <label class="field"><span>${esc(t("docTitle"))}</span><input name="title" placeholder="${esc(t("docType_" + type))}" dir="auto"></label>
        <label class="field"><span>${esc(t("date"))}</span><input type="date" name="date" value="${ymd(new Date())}"></label>
        <div class="actions">
          <button type="button" class="btn ghost" data-close>${esc(t("cancel"))}</button>
          <button type="submit" class="btn primary">${esc(t("save"))}</button>
        </div>
      </form>`);
    const form = $("#doc-form");
    let files = [];
    $("[data-close]", form).addEventListener("click", closeModal);
    form.elements.photos.addEventListener("change", (e) => {
      files = files.concat([...e.target.files]);
      e.target.value = "";
      $("#doc-preview").innerHTML = files.map((f) => `<img src="${URL.createObjectURL(f)}" alt="">`).join("") +
        `<p class="muted">${esc(t("pagesCount", { n: files.length }))}</p>`;
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!files.length) { alert(t("needPhoto")); return; }
      const btn = $("button[type=submit]", form);
      btn.disabled = true; btn.textContent = "⏳";
      try {
        const pages = [];
        for (const f of files) pages.push(await compressImage(f, 2000, 0.82));
        const thumb = await compressImage(files[0], 360, 0.7);
        const fd = new FormData(form);
        const doc = { id: uid(), doctorId, type, title: String(fd.get("title") || "").trim(), date: fd.get("date") || ymd(new Date()), pages, thumb, createdAt: Date.now() };
        await docsPut(doc);
        closeModal(); render();
        if (type === "prescription") openDocViewer(doc.id, true);
      } catch (err) {
        console.error(err);
        alert(t("saveDocError"));
        btn.disabled = false; btn.textContent = t("save");
      }
    });
  }

  async function openDocViewer(id, autoRead) {
    const doc = await docsGet(id);
    if (!doc) return;
    const urls = doc.pages.map((b) => URL.createObjectURL(b));
    const files = doc.pages.map((b, i) => new File([b], `${(doc.title || t("docType_" + doc.type)).replace(/[^\w\-À-ÿ ]+/g, "")}-${i + 1}.jpg`, { type: "image/jpeg" }));
    const canShare = !!(navigator.canShare && navigator.canShare({ files }));
    openModal(`
      <div class="form viewer">
        <h2 dir="auto">${DOC_ICON[doc.type] || "📄"} ${esc(doc.title || t("docType_" + doc.type))}</h2>
        <p class="muted">${esc(doctorName(doc.doctorId))}${doc.date ? " · " + esc(fmtDate(doc.date, { day: "numeric", month: "long", year: "numeric" })) : ""}</p>
        ${doc.type === "prescription" ? `<button type="button" class="btn primary block" data-read>🔎 ${esc(t("readPrescription"))}</button><div id="rx-result"></div>` : ""}
        <div class="pages">${urls.map((u) => `<img src="${u}" alt="">`).join("")}</div>
        <div class="actions">
          <button type="button" class="btn danger" data-del>${esc(t("delete"))}</button>
          ${canShare ? `<button type="button" class="btn" data-share>${esc(t("share"))}</button>` : ""}
          <button type="button" class="btn ghost" data-close>${esc(t("close"))}</button>
        </div>
      </div>`);
    const cleanup = () => urls.forEach((u) => URL.revokeObjectURL(u));
    $("[data-close]", modal).addEventListener("click", () => { cleanup(); closeModal(); });
    $("[data-del]", modal).addEventListener("click", async () => {
      if (!confirm(t("confirmDeleteDoc"))) return;
      await docsDelete(doc.id); cleanup(); closeModal(); render();
    });
    const sh = $("[data-share]", modal);
    if (sh) sh.addEventListener("click", () => navigator.share({ files }).catch(() => {}));
    const rd = $("[data-read]", modal);
    if (rd) {
      rd.addEventListener("click", () => readPrescription(doc));
      if (autoRead) readPrescription(doc);
    }
  }

  // Lit l'ordonnance et propose d'ajouter les médicaments trouvés
  const rxCache = {};
  async function readPrescription(doc) {
    const out = $("#rx-result");
    if (!out) return;
    out.innerHTML = `<p class="loading">⏳ ${esc(t("readingPrescription"))}</p>`;
    try {
      let lines = rxCache[doc.id] || [];
      if (!rxCache[doc.id]) await loadTesseract();
      if (!rxCache[doc.id]) for (const page of doc.pages) {
        const img = await downscale(page, 2000);
        const { data } = await window.Tesseract.recognize(img, ocrLang());
        lines = lines.concat(prescriptionLines(data));
      }
      if (!$("#rx-result")) return; // fenêtre fermée
      const seen = new Set();
      lines = lines.filter((l) => { const k = l.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 14);
      rxCache[doc.id] = lines;
      if (!lines.length) { out.innerHTML = `<p class="warn">${esc(t("noText"))}</p>`; return; }
      out.innerHTML = `<p>${esc(t("pickMedFromRx"))}</p><div class="chips">${lines.map((c) => `<button type="button" class="chip" dir="ltr">${esc(c)}</button>`).join("")}</div>`;
      out.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => {
        const text = b.textContent;
        const dose = text.match(/\d+[.,]?\d*\s?(mg|g|µg|mcg|ml|ui)\b/i);
        const name = text.replace(/\s*[-–:,].*$/, "").trim() || text;
        // horaires devinés : matin / midi / soir, ou « 2x par jour »
        let times = [];
        if (/matin|morgens|morning|mattin/i.test(text)) times.push("08:00");
        if (/midi|mittags|noon|lunch|mezzogiorno|pranzo/i.test(text)) times.push("13:00");
        if (/soir|coucher|abends|evening|night|bedtime|sera|nachts/i.test(text)) times.push("20:00");
        const n = (text.match(/\b([123])\s?(x|fois|mal|volte|times)\b/i) || [])[1];
        if (!times.length && n) times = { 1: ["08:00"], 2: ["08:00", "20:00"], 3: ["08:00", "13:00", "20:00"] }[n];
        if (!times.length) times = ["08:00"];
        closeModal();
        openMedForm(null, { name, dose: dose ? dose[0] : "", times, doctorId: doc.doctorId, notes: text !== name ? text : "" });
      }));
    } catch (err) {
      console.error(err);
      if ($("#rx-result")) out.innerHTML = `<p class="warn">${esc(t("scanError"))}</p>`;
    }
  }

  // Sur une ordonnance, on garde les lignes qui ressemblent à un médicament
  function prescriptionLines(data) {
    const skip = /(docteur|\bdr\.?\s|\bdre?\b|m[ée]decin|t[ée]l|fax|e-?mail|@|www|rue|avenue|chemin|route|case postale|\b\d{4}\b\s+[A-ZÀ-Ÿ][a-zà-ÿ]+$|ordonnance|patient|né[e]? le|date|signature|avs|gln|rcc|ean|page|rezept|ricetta|prescription|arzt|medico|doctor|praxis|studio|strasse|via |geb\.|nato|signatur|firma)/i;
    const medLike = /(\d+\s?(mg|g|µg|mcg|ml|ui|%)|cp|comprim|g[ée]l|caps|sachet|sirop|gouttes|amp|inj|cr[èe]me|pommade|spray|patch|fois|matin|soir|midi|tabl|tbl|kps|kapsel|tropfen|compress|gocce|bustin|tablet|drops|morgens|abends|mittags|mattin|sera|morning|evening|mal |volte|times|\bx\s?\d|\d\s?x\b|\b\d-\d-\d\b)/i;
    return (data.lines || [])
      .map((l) => ({ text: l.text.replace(/[|_~*«»"“”®™©]/g, " ").replace(/\s+/g, " ").trim(), conf: l.confidence || 0 }))
      .filter((l) => l.conf > 45 && l.text.length >= 4 && /[A-Za-zÀ-ÿ]{3,}/.test(l.text) && !skip.test(l.text))
      .sort((a, b) => (medLike.test(b.text) ? 1 : 0) - (medLike.test(a.text) ? 1 : 0))
      .map((l) => l.text);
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
        const { data } = await window.Tesseract.recognize(img, ocrLang());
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
    if (state.settings.bigText && tag !== "test-silent") speak(`${title}. ${body}`);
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

  function b64utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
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
        ${standalone ? `<a class="btn primary block" target="_blank" rel="noopener" href="calendrier.html?lang=${state.settings.lang}#${encodeURIComponent(b64utf8(text))}">${esc(t("icsOpen"))}</a>
          <p class="muted">${esc(t("icsOpenHelp"))}</p>` : `<button type="button" class="btn primary block" data-open>${esc(t("icsOpen"))}</button>`}
        ${canShare ? `<button type="button" class="btn block" data-share>${esc(t("icsShare"))}</button>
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
  async function exportData() {
    let documents = [];
    try { documents = await Promise.all((await docsAll()).map(docToJson)); } catch (e) { console.error(e); }
    const blob = new Blob([JSON.stringify({ app: "mes-soins", version: 2, exportedAt: new Date().toISOString(), meds: state.meds, appts: state.appts, doctors: state.doctors, taken: state.taken, settings: state.settings, documents })], { type: "application/json" });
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
      state = migrate(Object.assign(defaultState(), { meds: data.meds, appts: data.appts, doctors: data.doctors || [], taken: data.taken || {}, settings: Object.assign({ lang: "fr" }, data.settings) }));
      if (Array.isArray(data.documents)) {
        await docsClear();
        for (const j of data.documents) await docsPut(await docFromJson(j));
      }
      currentDoctorId = null;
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
