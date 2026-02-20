const STORAGE_KEY = "ponto_feliz_entries";
const SUMMARY_KEY = "ponto_feliz_summaries";
const SOUND_CELEBRATION_KEY = "ponto_feliz_celebrated_day";
const VERSION_CACHE_KEY = "ponto_feliz_app_version";
const API_STATE_ENDPOINT = "/api/state";
const API_VERSION_ENDPOINT = "/api/version";
const START_DATE = new Date(2026, 1, 10, 0, 0, 0, 0);

const els = {
  liveClock: document.getElementById("liveClock"),
  appVersion: document.getElementById("appVersion"),
  statusBadge: document.getElementById("statusBadge"),
  hintText: document.getElementById("hintText"),
  btnCheckIn: document.getElementById("btnCheckIn"),
  btnPause: document.getElementById("btnPause"),
  btnPauseIconUse: document.getElementById("btnPauseIconUse"),
  btnPauseLabel: document.getElementById("btnPauseLabel"),
  btnCheckOut: document.getElementById("btnCheckOut"),
  todayTotal: document.getElementById("todayTotal"),
  weekTotal: document.getElementById("weekTotal"),
  monthlyGoal: document.getElementById("monthlyGoal"),
  historyList: document.getElementById("historyList"),
  historyItemTemplate: document.getElementById("historyItemTemplate"),
  dailyTotalsCalendar: document.getElementById("dailyTotalsCalendar"),
  dailyTotalsMonthLabel: document.getElementById("dailyTotalsMonthLabel"),
  btnPrevMonth: document.getElementById("btnPrevMonth"),
  btnNextMonth: document.getElementById("btnNextMonth"),
  btnExport: document.getElementById("btnExport"),
  notesSection: document.querySelector(".notes"),
  summarySelectedDate: document.getElementById("summarySelectedDate"),
  btnSummaryToday: document.getElementById("btnSummaryToday"),
  dailySummary: document.getElementById("dailySummary"),
  btnSaveSummary: document.getElementById("btnSaveSummary"),
  summarySavedAt: document.getElementById("summarySavedAt"),
  manualDate: document.getElementById("manualDate"),
  manualCheckIn: document.getElementById("manualCheckIn"),
  manualCheckOut: document.getElementById("manualCheckOut"),
  manualBreakStart: document.getElementById("manualBreakStart"),
  manualBreakEnd: document.getElementById("manualBreakEnd"),
  btnAddManual: document.getElementById("btnAddManual"),
  manualFeedback: document.getElementById("manualFeedback"),
  manualTimeInputs: [
    document.getElementById("manualCheckIn"),
    document.getElementById("manualCheckOut"),
    document.getElementById("manualBreakStart"),
    document.getElementById("manualBreakEnd"),
  ],
  manualDateInput: document.getElementById("manualDate"),
  manualInteractiveInputs: [
    document.getElementById("manualDate"),
    document.getElementById("manualCheckIn"),
    document.getElementById("manualCheckOut"),
    document.getElementById("manualBreakStart"),
    document.getElementById("manualBreakEnd"),
  ],
};

let entries = readJSON(STORAGE_KEY, []).map(normalizeEntry);
let summaries = readJSON(SUMMARY_KEY, {});
let selectedSummaryKey = getTodayKey();
let dailyTotalsCursor = new Date();
dailyTotalsCursor = new Date(dailyTotalsCursor.getFullYear(), dailyTotalsCursor.getMonth(), 1);
let syncTimer = null;
let syncInFlight = false;
const remoteSyncEnabled = window.location.protocol === "http:" || window.location.protocol === "https:";
let manualFeedbackMessage = "Sem alterações manuais ainda.";
let manualFeedbackTimer = null;
let audioCtx = null;
let isFirstTotalsPass = true;
let previousTodayMs = 0;
let lastHoverSoundAt = 0;
let celebratedDayKey = localStorage.getItem(SOUND_CELEBRATION_KEY) || "";
const timeFormatter = new Intl.DateTimeFormat("pt-PT", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const dateTimeFormatter = new Intl.DateTimeFormat("pt-PT", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const dateFormatter = new Intl.DateTimeFormat("pt-PT", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

function ensureAudioContext() {
  if (!audioCtx) {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return null;
    audioCtx = new AudioContextCtor();
  }

  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }

  return audioCtx;
}

function playTone({
  frequency = 440,
  duration = 0.08,
  type = "sine",
  gain = 0.03,
  startAt = 0,
  glideTo = null,
} = {}) {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  const startTime = ctx.currentTime + startAt;
  const endTime = startTime + duration;

  osc.type = type;
  osc.frequency.setValueAtTime(frequency, startTime);
  if (glideTo) {
    osc.frequency.exponentialRampToValueAtTime(glideTo, endTime);
  }

  amp.gain.setValueAtTime(0.0001, startTime);
  amp.gain.exponentialRampToValueAtTime(gain, startTime + Math.min(0.02, duration / 2));
  amp.gain.exponentialRampToValueAtTime(0.0001, endTime);

  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(endTime + 0.01);
}

function playHoverSound() {
  const now = Date.now();
  if (now - lastHoverSoundAt < 90) return;
  lastHoverSoundAt = now;
  playTone({ frequency: 240, glideTo: 320, duration: 0.07, type: "triangle", gain: 0.015 });
}

function playClickSound() {
  playTone({ frequency: 180, glideTo: 120, duration: 0.09, type: "triangle", gain: 0.03 });
}

function playCheckSound() {
  playTone({ frequency: 520, duration: 0.08, type: "sine", gain: 0.03, startAt: 0 });
  playTone({ frequency: 780, duration: 0.12, type: "sine", gain: 0.035, startAt: 0.07 });
}

function playCelebrationSound() {
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((note, idx) => {
    playTone({
      frequency: note,
      duration: 0.13,
      type: "sine",
      gain: 0.04,
      startAt: idx * 0.08,
    });
  });
}

function normalizeEntry(entry) {
  return {
    id: entry.id || crypto.randomUUID(),
    checkIn: entry.checkIn,
    checkOut: entry.checkOut || null,
    breaks: Array.isArray(entry.breaks)
      ? entry.breaks
          .filter((b) => b && b.start)
          .map((b) => ({ start: b.start, end: b.end || null }))
      : [],
  };
}

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveLocalState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  localStorage.setItem(SUMMARY_KEY, JSON.stringify(summaries));
}

function saveEntries() {
  saveLocalState();
  scheduleRemoteSync();
}

function setManualFeedback(message, autoClearMs = 0) {
  if (manualFeedbackTimer) {
    clearTimeout(manualFeedbackTimer);
    manualFeedbackTimer = null;
  }

  manualFeedbackMessage = message;
  if (els.manualFeedback) {
    els.manualFeedback.textContent = message;
  }

  if (autoClearMs > 0) {
    manualFeedbackTimer = setTimeout(() => {
      manualFeedbackMessage = "Sem alterações manuais ainda.";
      renderManualFeedback();
      manualFeedbackTimer = null;
    }, autoClearMs);
  }
}

function saveSummaries() {
  saveLocalState();
  scheduleRemoteSync();
}

function scheduleRemoteSync() {
  if (!remoteSyncEnabled) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    syncRemoteState();
  }, 350);
}

async function syncRemoteState() {
  if (!remoteSyncEnabled || syncInFlight) return;
  syncInFlight = true;
  try {
    await fetch(API_STATE_ENDPOINT, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries, summaries }),
    });
  } catch {
    // Fallback local continua ativo quando backend não estiver disponível.
  } finally {
    syncInFlight = false;
  }
}

async function loadRemoteState() {
  if (!remoteSyncEnabled) return;
  try {
    const response = await fetch(API_STATE_ENDPOINT, { method: "GET" });
    if (!response.ok) return;

    const payload = await response.json();
    if (Array.isArray(payload?.entries)) {
      entries = payload.entries.map(normalizeEntry);
    }
    if (payload?.summaries && typeof payload.summaries === "object") {
      summaries = payload.summaries;
    }
    saveLocalState();
  } catch {
    // Sem backend: mantém dados locais.
  }
}

async function loadAppVersion() {
  if (!els.appVersion) return;

  const cachedVersion = localStorage.getItem(VERSION_CACHE_KEY) || "";

  if (!remoteSyncEnabled) {
    els.appVersion.textContent = cachedVersion ? `Versão v${cachedVersion}` : "Versão local";
    return;
  }

  try {
    const response = await fetch(API_VERSION_ENDPOINT, { method: "GET" });
    if (!response.ok) throw new Error("version endpoint error");
    const payload = await response.json();
    const version = typeof payload?.version === "string" ? payload.version.trim() : "";
    if (version) {
      localStorage.setItem(VERSION_CACHE_KEY, version);
    }
    els.appVersion.textContent = version
      ? `Versão v${version}`
      : (cachedVersion ? `Versão v${cachedVersion}` : "Versão local");
  } catch {
    els.appVersion.textContent = cachedVersion ? `Versão v${cachedVersion}` : "Versão local";
  }
}

function nowISO() {
  return new Date().toISOString();
}

function getTodayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDateTime(iso) {
  return dateTimeFormatter.format(new Date(iso));
}

function formatTime(isoOrDate) {
  return timeFormatter.format(new Date(isoOrDate));
}

function formatDate(isoOrDate) {
  return dateFormatter.format(new Date(isoOrDate));
}

function formatHoursMinutes(ms) {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

function getOpenEntry() {
  return [...entries].reverse().find((entry) => !entry.checkOut) || null;
}

function parseDayKey(dayKey) {
  const match = String(dayKey).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

function isSummaryDateSelectable(dateLike) {
  const date = new Date(dateLike);
  date.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return isOnOrAfterStartDate(date) && date.getTime() <= today.getTime();
}

function openSummaryForDay(dayKey, { focusEditor = true } = {}) {
  const date = parseDayKey(dayKey);
  if (!date || !isSummaryDateSelectable(date)) return;

  selectedSummaryKey = dayKey;
  renderSummaryNote();
  renderDailyTotals();
  renderHistory();

  if (focusEditor) {
    els.notesSection?.scrollIntoView({ behavior: "smooth", block: "center" });
    els.dailySummary.focus();
  }
}

function isOnOrAfterStartDate(dateLike) {
  return new Date(dateLike).getTime() >= START_DATE.getTime();
}

function getRelevantEntries() {
  return entries.filter((entry) => isOnOrAfterStartDate(entry.checkIn));
}

function hasEntryForDate(dateLike) {
  const targetKey = getTodayKey(new Date(dateLike));
  return getRelevantEntries().some((entry) => getTodayKey(new Date(entry.checkIn)) === targetKey);
}

function getActiveBreak(entry) {
  return (entry.breaks || []).find((item) => !item.end) || null;
}

function getBreakMs(entry) {
  return (entry.breaks || []).reduce((acc, pause) => {
    const startMs = new Date(pause.start).getTime();
    const endMs = pause.end ? new Date(pause.end).getTime() : Date.now();

    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
      return acc;
    }

    return acc + (endMs - startMs);
  }, 0);
}

function buildTotalsByDay() {
  return getRelevantEntries().reduce((acc, entry) => {
    const key = getTodayKey(new Date(entry.checkIn));
    acc[key] = (acc[key] || 0) + entryDuration(entry);
    return acc;
  }, {});
}

function isSameDay(a, b) {
  const d1 = new Date(a);
  const d2 = new Date(b);
  return (
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate()
  );
}

function getStartOfWeek(date = new Date()) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = (day === 0 ? -6 : 1) - day;
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + diff);
  return d;
}

function entryDuration(entry) {
  const startMs = new Date(entry.checkIn).getTime();
  const endMs = entry.checkOut ? new Date(entry.checkOut).getTime() : Date.now();

  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return 0;
  }

  const raw = endMs - startMs;
  const worked = raw - getBreakMs(entry);
  return Math.max(0, worked);
}

function computeTotals() {
  const now = new Date();
  const todayKey = getTodayKey(now);
  const dailyTargetMs = 5 * 60 * 60 * 1000;
  const weekStart = getStartOfWeek(now).getTime();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  let todayMs = 0;
  let weekMs = 0;
  let monthMs = 0;

  getRelevantEntries().forEach((entry) => {
    const duration = Math.max(0, entryDuration(entry));
    const inMs = new Date(entry.checkIn).getTime();
    const inDate = new Date(entry.checkIn);

    if (isSameDay(entry.checkIn, now)) {
      todayMs += duration;
    }

    if (inMs >= weekStart) {
      weekMs += duration;
    }

    if (inDate.getFullYear() === currentYear && inDate.getMonth() === currentMonth) {
      monthMs += duration;
    }
  });

  const monthTargetMs = getMonthlyTargetMs(now);
  els.todayTotal.textContent = formatHoursMinutes(todayMs);
  els.weekTotal.textContent = formatHoursMinutes(weekMs);
  els.monthlyGoal.textContent = `${formatHoursMinutes(monthMs)} / ${formatHoursMinutes(monthTargetMs)}`;

  if (!isFirstTotalsPass) {
    if (todayMs >= dailyTargetMs && previousTodayMs < dailyTargetMs && celebratedDayKey !== todayKey) {
      playCelebrationSound();
      celebratedDayKey = todayKey;
      localStorage.setItem(SOUND_CELEBRATION_KEY, todayKey);
    }
  } else {
    isFirstTotalsPass = false;
  }

  previousTodayMs = todayMs;
}

function getMonthlyTargetMs(referenceDate) {
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);

  const start = new Date(firstDay);
  if (START_DATE > start) {
    start.setTime(START_DATE.getTime());
  }

  if (start > lastDay) {
    return 0;
  }

  let businessDays = 0;
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  while (cursor <= lastDay) {
    const day = cursor.getDay();
    if (day >= 1 && day <= 5) {
      businessDays += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return businessDays * 5 * 60 * 60 * 1000;
}

function renderStatus() {
  const open = getOpenEntry();

  if (open) {
    const activeBreak = getActiveBreak(open);

    if (activeBreak) {
      els.statusBadge.textContent = "Estado: em pausa";
      els.statusBadge.style.color = "#7a4f00";
      els.hintText.textContent = `Pausa iniciada às ${formatTime(activeBreak.start)}.`;
      setPauseButton(true);
    } else {
      els.statusBadge.textContent = "Estado: em turno";
      els.statusBadge.style.color = "#176f43";
      els.hintText.textContent = `Turno iniciado às ${formatTime(open.checkIn)}.`;
      setPauseButton(false);
    }

    els.btnCheckIn.disabled = true;
    els.btnPause.disabled = false;
    els.btnCheckOut.disabled = false;
    return;
  }

  els.statusBadge.textContent = "Estado: fora de turno";
  els.statusBadge.style.color = "#5f6b7a";
  els.btnCheckIn.disabled = false;
  els.btnPause.disabled = true;
  setPauseButton(false);
  els.btnCheckOut.disabled = true;
  els.hintText.textContent = "Clica em Entrada para começar o turno.";
}

function setPauseButton(isPaused) {
  els.btnPauseLabel.textContent = isPaused ? "Retomar" : "Pausa";
  els.btnPauseIconUse.setAttribute("href", isPaused ? "#icon-play" : "#icon-pause");
}

function renderHistory() {
  els.historyList.innerHTML = "";
  const relevantEntries = getRelevantEntries();

  if (!relevantEntries.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "Sem registos ainda.";
    els.historyList.append(empty);
    return;
  }

  [...relevantEntries]
    .sort((a, b) => new Date(b.checkIn).getTime() - new Date(a.checkIn).getTime())
    .forEach((entry) => {
      const node = els.historyItemTemplate.content.cloneNode(true);
      const times = node.querySelector(".entry-times");
      const duration = node.querySelector(".entry-duration");
      const editSummaryBtn = node.querySelector(".btn-edit-entry-summary");
      const deleteBtn = node.querySelector(".btn-delete-entry");

      const inText = `Entrada: ${formatDateTime(entry.checkIn)}`;
      const outText = entry.checkOut ? ` | Saída: ${formatDateTime(entry.checkOut)}` : " | Saída: em aberto";
      const summaryKey = getTodayKey(new Date(entry.checkIn));
      const summaryText = summaries[summaryKey]?.text?.trim() || "";

      times.textContent = `${inText}${outText}`;
      duration.textContent = formatHoursMinutes(entryDuration(entry));
      if (summaryText) {
        const summaryChip = document.createElement("button");
        summaryChip.type = "button";
        summaryChip.className = "summary-chip";
        summaryChip.textContent = "Previsualizar sumário";
        summaryChip.dataset.summary = summaryText;
        duration.append(" ", summaryChip);
      }
      editSummaryBtn.dataset.summaryDate = summaryKey;
      const editSummaryLabel = editSummaryBtn.querySelector("span:last-child");
      if (editSummaryLabel) {
        editSummaryLabel.textContent = summaryText ? "Editar sumário" : "Adicionar sumário";
      }
      deleteBtn.dataset.id = entry.id;
      els.historyList.append(node);
    });
}

function renderDailyTotals() {
  els.dailyTotalsCalendar.innerHTML = "";

  const totalsByDay = buildTotalsByDay();

  els.dailyTotalsMonthLabel.textContent = new Intl.DateTimeFormat("pt-PT", {
    month: "long",
    year: "numeric",
  }).format(dailyTotalsCursor);

  const year = dailyTotalsCursor.getFullYear();
  const month = dailyTotalsCursor.getMonth();
  const firstDay = new Date(year, month, 1);
  const firstWeekdayMondayBased = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayKey = getTodayKey(new Date());

  for (let i = 0; i < firstWeekdayMondayBased; i += 1) {
    const empty = document.createElement("article");
    empty.className = "calendar-day empty";
    els.dailyTotalsCalendar.append(empty);
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dayDate = new Date(year, month, day);
    const dayKey = getTodayKey(dayDate);
    const totalMs = totalsByDay[dayKey] || 0;

    const item = document.createElement("article");
    item.className = "calendar-day";
    if (totalMs > 0) item.classList.add("has-total");
    if (dayKey === todayKey) item.classList.add("today");

    const number = document.createElement("div");
    number.className = "calendar-day-number";
    number.textContent = String(day);

    const total = document.createElement("div");
    total.className = "calendar-day-total";
    total.textContent = totalMs > 0 ? formatHoursMinutes(totalMs) : "--";

    item.append(number, total);
    if (totalMs > 0) {
      const dotRow = document.createElement("div");
      dotRow.className = "calendar-dot-row";
      const dot = document.createElement("span");
      dot.className = `calendar-status-dot ${totalMs >= 5 * 60 * 60 * 1000 ? "ok" : "bad"}`;
      dotRow.append(dot);
      item.append(dotRow);
    }
    els.dailyTotalsCalendar.append(item);
  }
}

function renderSummaryNote() {
  const selectedDate = parseDayKey(selectedSummaryKey) || new Date();
  const info = summaries[selectedSummaryKey];
  els.dailySummary.value = info?.text || "";
  if (els.summarySelectedDate) {
    els.summarySelectedDate.textContent = `Dia selecionado: ${formatDate(selectedDate)}`;
  }

  if (!info?.savedAt) {
    els.summarySavedAt.textContent = "Ainda sem guardar.";
    return;
  }

  els.summarySavedAt.textContent = `Guardado em ${formatDateTime(info.savedAt)}.`;
}

function renderManualFeedback() {
  if (els.manualFeedback) {
    els.manualFeedback.textContent = manualFeedbackMessage;
  }
}

function refresh() {
  computeTotals();
  renderStatus();
  renderHistory();
  renderDailyTotals();
  renderSummaryNote();
  renderManualFeedback();
}

function tickClock() {
  const now = new Date();
  els.liveClock.textContent = formatTime(now);
  renderStatus();
  computeTotals();
  renderDailyTotals();
}

function checkIn() {
  if (getOpenEntry()) return;
  if (hasEntryForDate(new Date())) {
    els.hintText.textContent = "Já existe um registo para hoje. Apaga o atual no histórico para criar outro.";
    return;
  }

  entries.push({
    id: crypto.randomUUID(),
    checkIn: nowISO(),
    checkOut: null,
    breaks: [],
  });

  saveEntries();
  refresh();
}

function togglePause() {
  const open = getOpenEntry();
  if (!open) return;

  const activeBreak = getActiveBreak(open);
  if (activeBreak) {
    activeBreak.end = nowISO();
  } else {
    open.breaks.push({ start: nowISO(), end: null });
  }

  saveEntries();
  refresh();
}

function checkOut() {
  const open = getOpenEntry();
  if (!open) return;

  const activeBreak = getActiveBreak(open);
  if (activeBreak) {
    activeBreak.end = nowISO();
  }

  open.checkOut = nowISO();
  saveEntries();
  refresh();
}

function saveDailySummary() {
  summaries[selectedSummaryKey] = {
    text: els.dailySummary.value.trim(),
    savedAt: nowISO(),
  };

  saveSummaries();
  refresh();
}

function formatDateInput(date) {
  const d = new Date(date);
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

function parseDateInput(dateStr) {
  const match = String(dateStr).trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const d = new Date(year, month - 1, day, 0, 0, 0, 0);

  if (
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day
  ) {
    return null;
  }

  return d;
}

function setupManualDefaults() {
  const now = new Date();
  els.manualDate.value = formatDateInput(now);
  els.manualCheckIn.value = "09:00";
  els.manualCheckOut.value = "18:00";
  els.manualBreakStart.value = "";
  els.manualBreakEnd.value = "";
}

function parseLocalDateTime(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const parsedDate = parseDateInput(dateStr);
  if (!parsedDate) return null;

  const year = parsedDate.getFullYear();
  const month = parsedDate.getMonth() + 1;
  const day = parsedDate.getDate();
  const match = String(timeStr).trim().match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  if (
    !year ||
    !month ||
    !day ||
    Number.isNaN(hours) ||
    Number.isNaN(minutes)
  ) {
    return null;
  }

  return new Date(year, month - 1, day, hours, minutes, 0, 0);
}

function addManualEntry() {
  const dateValue = els.manualDate.value.trim();
  const checkInValue = els.manualCheckIn.value.trim();
  const checkOutValue = els.manualCheckOut.value.trim();
  const breakStartValue = els.manualBreakStart.value.trim();
  const breakEndValue = els.manualBreakEnd.value.trim();

  const checkInDate = parseLocalDateTime(dateValue, checkInValue);
  const checkOutDate = parseLocalDateTime(dateValue, checkOutValue);
  const breakStartDate = breakStartValue ? parseLocalDateTime(dateValue, breakStartValue) : null;
  const breakEndDate = breakEndValue ? parseLocalDateTime(dateValue, breakEndValue) : null;

  if (!checkInDate || !checkOutDate) {
    setManualFeedback("Usa data DD/MM/AAAA e hora HH:MM (24h).");
    return;
  }

  if (!isOnOrAfterStartDate(checkInDate)) {
    setManualFeedback("Só podes registar a partir de 10/02/2026.");
    return;
  }

  if (checkOutDate <= checkInDate) {
    setManualFeedback("A saída tem de ser depois da entrada.");
    return;
  }

  if (hasEntryForDate(checkInDate)) {
    setManualFeedback("Já existe um registo para esse dia. Apaga-o no histórico antes de criar outro.");
    return;
  }

  if ((breakStartValue && !breakEndValue) || (!breakStartValue && breakEndValue)) {
    setManualFeedback("Para pausa, preenche início e fim.");
    return;
  }

  if ((breakStartValue || breakEndValue) && (!breakStartDate || !breakEndDate)) {
    setManualFeedback("Pausa inválida. Usa HH:MM em 24h.");
    return;
  }

  if (breakStartDate && breakEndDate) {
    if (breakEndDate <= breakStartDate) {
      setManualFeedback("Fim da pausa tem de ser depois do início.");
      return;
    }

    if (breakStartDate < checkInDate || breakEndDate > checkOutDate) {
      setManualFeedback("A pausa deve estar entre entrada e saída.");
      return;
    }
  }

  const breaks = breakStartDate && breakEndDate
    ? [{ start: breakStartDate.toISOString(), end: breakEndDate.toISOString() }]
    : [];

  entries.push({
    id: crypto.randomUUID(),
    checkIn: checkInDate.toISOString(),
    checkOut: checkOutDate.toISOString(),
    breaks,
  });

  entries.sort((a, b) => new Date(a.checkIn).getTime() - new Date(b.checkIn).getTime());
  saveEntries();
  refresh();
  playCheckSound();
  setManualFeedback("Registo guardado.", 5000);
}

function deleteEntry(entryId) {
  const target = entries.find((entry) => entry.id === entryId);
  if (!target) return;

  const confirmDelete = confirm(`Apagar registo de ${formatDateTime(target.checkIn)}?`);
  if (!confirmDelete) return;

  entries = entries.filter((entry) => entry.id !== entryId);
  saveEntries();
  refresh();
}

function autoColonTimeInput(event) {
  const input = event.target;
  const caret = input.selectionStart ?? input.value.length;
  const digitsBeforeCaret = input.value.slice(0, caret).replace(/\D/g, "").length;
  const digits = input.value.replace(/\D/g, "").slice(0, 4);

  const formatted = digits.length <= 2
    ? digits
    : `${digits.slice(0, 2)}:${digits.slice(2, 4)}`;

  input.value = formatted;

  let nextCaret = formatted.length;
  let seenDigits = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    if (/\d/.test(formatted[i])) {
      seenDigits += 1;
    }
    if (seenDigits >= Math.min(digitsBeforeCaret, digits.length)) {
      nextCaret = i + 1;
      break;
    }
  }

  input.setSelectionRange(nextCaret, nextCaret);
}

function autoSlashDateInput(event) {
  const input = event.target;
  const caret = input.selectionStart ?? input.value.length;
  const digitsBeforeCaret = input.value.slice(0, caret).replace(/\D/g, "").length;
  const digits = input.value.replace(/\D/g, "").slice(0, 8);

  let formatted = digits;
  if (digits.length > 2 && digits.length <= 4) {
    formatted = `${digits.slice(0, 2)}/${digits.slice(2)}`;
  } else if (digits.length > 4) {
    formatted = `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4, 8)}`;
  }

  input.value = formatted;

  let nextCaret = formatted.length;
  let seenDigits = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    if (/\d/.test(formatted[i])) {
      seenDigits += 1;
    }
    if (seenDigits >= Math.min(digitsBeforeCaret, digits.length)) {
      nextCaret = i + 1;
      break;
    }
  }

  input.setSelectionRange(nextCaret, nextCaret);
}

function exportPDFCalendar() {
  const selectedSummary = summaries[selectedSummaryKey]?.text || "";
  const currentEditorValue = els.dailySummary.value.trim();
  if (currentEditorValue !== selectedSummary) {
    saveDailySummary();
  }

  const relevantEntries = getRelevantEntries();
  const hasAnySummary = Object.values(summaries).some((item) => Boolean(item?.text?.trim()));
  if (!relevantEntries.length && !hasAnySummary) {
    alert("Sem registos para exportar.");
    return;
  }

  const totalsByDay = buildTotalsByDay();
  const monthNames = [
    "Janeiro",
    "Fevereiro",
    "Março",
    "Abril",
    "Maio",
    "Junho",
    "Julho",
    "Agosto",
    "Setembro",
    "Outubro",
    "Novembro",
    "Dezembro",
  ];
  const monthSeedKeys = [
    ...Object.keys(totalsByDay),
    ...Object.keys(summaries).filter((dayKey) => Boolean(summaries[dayKey]?.text?.trim())),
  ].sort();
  const first = new Date(`${monthSeedKeys[0]}T00:00:00`);
  const last = new Date(`${monthSeedKeys[monthSeedKeys.length - 1]}T00:00:00`);
  const cursor = new Date(first.getFullYear(), first.getMonth(), 1);
  const end = new Date(last.getFullYear(), last.getMonth(), 1);
  const months = [];

  while (cursor.getTime() <= end.getTime()) {
    months.push(new Date(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }

  const monthSections = months.map((monthDate) => {
    const year = monthDate.getFullYear();
    const month = monthDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const firstWeekdayMondayBased = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells = [];
    let monthRealMs = 0;
    let monthBusinessDays = 0;

    for (let i = 0; i < firstWeekdayMondayBased; i += 1) {
      cells.push('<div class="cell empty"></div>');
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const dayDate = new Date(year, month, day);
      const dayKey = getTodayKey(dayDate);
      const totalMs = totalsByDay[dayKey] || 0;
      const total = totalMs > 0 ? formatHoursMinutes(totalMs) : "--";
      const isBusinessDay = dayDate.getDay() >= 1 && dayDate.getDay() <= 5;
      const statusDot = totalMs > 0
        ? `<div class="dot-row"><span class="status-dot ${totalMs >= 5 * 60 * 60 * 1000 ? "ok" : "bad"}">●</span></div>`
        : "";

      if (isBusinessDay && isOnOrAfterStartDate(dayDate)) {
        monthBusinessDays += 1;
      }
      monthRealMs += totalMs;

      cells.push(`
        <div class="cell">
          <div class="day-row">
            <div class="day">${day}</div>
          </div>
          <div class="total">${total}</div>
          ${statusDot}
        </div>
      `);
    }

    const monthTargetMs = monthBusinessDays * 5 * 60 * 60 * 1000;

    return `
      <section class="month">
        <h2>${monthNames[month]} ${year}</h2>
        <div class="month-summary">
          <span>Total real: <strong>${formatHoursMinutes(monthRealMs)}</strong></span>
          <span>Meta 5h/dia util: <strong>${formatHoursMinutes(monthTargetMs)}</strong></span>
        </div>
        <div class="weekdays">
          <span>Seg</span><span>Ter</span><span>Qua</span><span>Qui</span><span>Sex</span><span>Sáb</span><span>Dom</span>
        </div>
        <div class="grid">${cells.join("")}</div>
      </section>
    `;
  }).join("");

  const summaryRows = [
    ...new Set([
      ...Object.keys(totalsByDay),
      ...Object.keys(summaries),
    ]),
  ]
    .filter((dayKey) => {
      const hasHours = (totalsByDay[dayKey] || 0) > 0;
      const hasSummary = Boolean(summaries[dayKey]?.text?.trim());
      return hasHours || hasSummary;
    })
    .sort()
    .map((dayKey) => {
      const total = formatHoursMinutes(totalsByDay[dayKey] || 0);
      const summaryText = String(summaries[dayKey]?.text || "").trim();
      const safeSummary = summaryText
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
      return `
        <tr>
          <td>${dayKey}</td>
          <td>${total}</td>
          <td>${safeSummary || "-"}</td>
        </tr>
      `;
    }).join("");

  const pdfHtml = `
    <!doctype html>
    <html lang="pt-PT">
      <head>
        <meta charset="UTF-8" />
        <title>Historico de Horas</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 20px; color: #222; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .month { margin-bottom: 24px; page-break-inside: avoid; }
          .month h2 { margin: 0 0 8px; text-transform: capitalize; }
          .month-summary { display: flex; gap: 18px; flex-wrap: wrap; margin: 0 0 8px; font-size: 12px; color: #444; }
          .weekdays, .grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; }
          .weekdays span { text-align: center; font-size: 12px; font-weight: 700; color: #666; }
          .cell { border: 1px solid #ddd; min-height: 70px; padding: 6px; }
          .cell.empty { border-color: transparent; }
          .day-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
          .day { font-size: 12px; font-weight: 700; }
          .total { font-size: 12px; }
          .dot-row { margin-top: 6px; line-height: 1; }
          .status-dot { display: inline-block; font-size: 14px; line-height: 1; font-weight: 700; }
          .status-dot.ok { color: #22a559; }
          .status-dot.bad { color: #d33c3c; }
          .daily-log { margin-top: 20px; page-break-inside: avoid; }
          .daily-log h2 { margin: 0 0 8px; }
          .daily-log table { width: 100%; border-collapse: collapse; font-size: 12px; }
          .daily-log th, .daily-log td { border: 1px solid #ddd; padding: 6px; text-align: left; vertical-align: top; }
          .daily-log th { background: #f6f8fb; }
          @media print { body { margin: 12mm; } }
        </style>
      </head>
      <body>
        ${monthSections}
        <section class="daily-log">
          <h2>Tabela: Data, Horas e Sumário</h2>
          <table>
            <thead>
              <tr><th>Data</th><th>Horas</th><th>Sumário</th></tr>
            </thead>
            <tbody>
              ${summaryRows}
            </tbody>
          </table>
        </section>
        <script>
          window.onload = () => { setTimeout(() => window.print(), 200); };
        <\/script>
      </body>
    </html>
  `;

  const printFrame = document.createElement("iframe");
  printFrame.style.position = "fixed";
  printFrame.style.right = "0";
  printFrame.style.bottom = "0";
  printFrame.style.width = "0";
  printFrame.style.height = "0";
  printFrame.style.border = "0";
  printFrame.setAttribute("aria-hidden", "true");
  document.body.append(printFrame);

  const frameDoc = printFrame.contentDocument || printFrame.contentWindow?.document;
  if (!frameDoc) {
    printFrame.remove();
    alert("Não foi possível preparar o PDF.");
    return;
  }

  frameDoc.open();
  frameDoc.write(pdfHtml);
  frameDoc.close();

  setTimeout(() => {
    try {
      printFrame.contentWindow?.focus();
      printFrame.contentWindow?.print();
    } finally {
      setTimeout(() => printFrame.remove(), 1200);
    }
  }, 250);
}

els.btnCheckIn.addEventListener("click", checkIn);
els.btnPause.addEventListener("click", togglePause);
els.btnCheckOut.addEventListener("click", checkOut);
els.btnExport.addEventListener("click", exportPDFCalendar);
els.btnSaveSummary.addEventListener("click", saveDailySummary);
els.btnAddManual.addEventListener("click", addManualEntry);
els.manualTimeInputs.forEach((input) => {
  input.addEventListener("input", autoColonTimeInput);
});
els.manualDateInput.addEventListener("input", autoSlashDateInput);
els.btnPrevMonth.addEventListener("click", () => {
  dailyTotalsCursor = new Date(dailyTotalsCursor.getFullYear(), dailyTotalsCursor.getMonth() - 1, 1);
  renderDailyTotals();
});
els.btnNextMonth.addEventListener("click", () => {
  dailyTotalsCursor = new Date(dailyTotalsCursor.getFullYear(), dailyTotalsCursor.getMonth() + 1, 1);
  renderDailyTotals();
});
els.btnSummaryToday.addEventListener("click", () => {
  openSummaryForDay(getTodayKey());
});
els.historyList.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;

  const editSummaryBtn = event.target.closest(".btn-edit-entry-summary");
  if (editSummaryBtn) {
    openSummaryForDay(editSummaryBtn.dataset.summaryDate);
    return;
  }

  const summaryBtn = event.target.closest(".summary-chip");
  if (summaryBtn) {
    const all = els.historyList.querySelectorAll(".summary-chip.is-open");
    all.forEach((item) => {
      if (item !== summaryBtn) item.classList.remove("is-open");
    });
    summaryBtn.classList.toggle("is-open");
    return;
  }

  const deleteBtn = event.target.closest(".btn-delete-entry");
  if (!deleteBtn) return;
  deleteEntry(deleteBtn.dataset.id);
});

document.addEventListener(
  "pointerdown",
  () => {
    ensureAudioContext();
  },
  { once: true }
);

document.addEventListener("mouseover", (event) => {
  if (!(event.target instanceof Element)) return;
  const targetBtn = event.target.closest(".btn");
  if (!targetBtn) return;

  const fromBtn = event.relatedTarget instanceof Element
    ? event.relatedTarget.closest(".btn")
    : null;
  if (fromBtn === targetBtn) return;
  playHoverSound();
});

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  if (!event.target.closest(".btn")) return;
  playClickSound();
});

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  if (event.target.closest(".summary-chip")) return;
  els.historyList.querySelectorAll(".summary-chip.is-open").forEach((item) => {
    item.classList.remove("is-open");
  });
});

els.manualInteractiveInputs.forEach((input) => {
  if (!input) return;
  input.addEventListener("focus", playHoverSound);
  input.addEventListener("click", playHoverSound);
});

async function initApp() {
  await loadAppVersion();
  await loadRemoteState();
  const selectedDate = parseDayKey(selectedSummaryKey);
  if (!selectedDate || !isSummaryDateSelectable(selectedDate)) {
    selectedSummaryKey = getTodayKey();
  }
  setupManualDefaults();
  tickClock();
  refresh();
  setInterval(tickClock, 1000);
}

initApp();
