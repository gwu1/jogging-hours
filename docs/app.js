const STATUS = {
  open: "可跑",
  lanes: "只開部分線道",
  shared: "可跑，場內有其他活動",
  closed: "關閉",
};

const REGION_ORDER = ["港島區", "九龍區", "新界區"];

const data = await fetch("hours.json", { cache: "no-store" }).then((res) => res.json());
const dateInput = document.querySelector("#date");
const timeInput = document.querySelector("#time");
const districtInput = document.querySelector("#district");
const fullOnly = document.querySelector("#fullOnly");
const whenView = document.querySelector("#whenView");
const calendarView = document.querySelector("#calendarView");

let mode = "when";
let month = data.months[0];
let pickedDate = "";

const districts = [];
for (const venue of data.venues) {
  if (!districts.some((item) => item.id === venue.districtId)) {
    districts.push({ id: venue.districtId, name: venue.district, region: venue.region });
  }
}
districts.sort((a, b) => REGION_ORDER.indexOf(a.region) - REGION_ORDER.indexOf(b.region) || a.name.localeCompare(b.name, "zh-Hant"));
for (const district of districts) {
  const option = document.createElement("option");
  option.value = district.id;
  option.textContent = `${district.region} · ${district.name}`;
  districtInput.append(option);
}

const [startMonth, endMonth] = data.months;
const fetched = data.fetchedAt ? new Date(data.fetchedAt).toLocaleString("zh-HK", { hour12: false }) : "";
document.querySelector("#coverage").textContent = `${startMonth.replace("-", "年")}月至${endMonth.slice(5)}月 · ${data.venues.length} 個場地${fetched ? ` · 資料更新於 ${fetched}` : ""}`;

function pad(n) { return String(n).padStart(2, "0"); }
function minutes(hhmm) { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; }
function inRange(date) { return date >= `${startMonth}-01` && date <= `${endMonth}-31`; }

function selectedVenues() {
  return data.venues.filter((venue) => !districtInput.value || venue.districtId === districtInput.value);
}

function slotsFor(venue, date) {
  return (venue.days[date] || []).filter((slot) => !fullOnly.checked || slot.status === "open");
}

function slotAt(slots, time) {
  const now = minutes(time);
  return slots.find((slot) => now >= minutes(slot.start) && now < minutes(slot.end));
}

function chip(slot) {
  const title = slot.label || "";
  return `<span class="chip ${slot.status}" title="${escapeHtml(title)}">${slot.start}–${slot.end} ${STATUS[slot.status] || slot.status}</span>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function venueCard(venue, body) {
  const closure = /暫停|關閉/.test(venue.intro) ? `<p class="note">${escapeHtml(venue.intro)}</p>` : "";
  const where = [venue.address, venue.phone && `電話 ${venue.phone}`].filter(Boolean).join(" · ");
  return `<article class="card">
    <h3>${escapeHtml(venue.name)}</h3>
    <p class="meta">${escapeHtml(venue.region)} · ${escapeHtml(venue.district)}${venue.maintenanceDay ? ` · 保養日 ${escapeHtml(venue.maintenanceDay)}` : ""}</p>
    ${where ? `<p class="meta">${escapeHtml(where)}</p>` : ""}
    ${closure}
    <div class="slots">${body}</div>
    <p class="meta"><a href="${venue.pageUrl}" target="_blank" rel="noreferrer">場地頁面</a></p>
  </article>`;
}

function closureNotes(date) {
  const notes = selectedVenues().filter((venue) => /暫停|重鋪|關閉至/.test(venue.intro) && !slotAt(slotsFor(venue, date), timeInput.value || "07:00"));
  if (!notes.length) return "";
  return `<div class="panel empty">${notes.map((venue) => `<p><strong>${escapeHtml(venue.name)}</strong> ${escapeHtml(venue.intro)}</p>`).join("")}</div>`;
}

function renderWhen() {
  const date = dateInput.value;
  const time = timeInput.value || "07:00";
  if (!inRange(date)) {
    whenView.innerHTML = `<div class="panel empty">時間表只覆蓋 ${startMonth} 至 ${endMonth}。</div>`;
    return;
  }
  const groups = new Map();
  for (const venue of selectedVenues()) {
    const slot = slotAt(slotsFor(venue, date), time);
    if (!slot) continue;
    const key = `${venue.region}|${venue.district}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ venue, slot });
  }
  if (!groups.size) {
    whenView.innerHTML = `<div class="panel empty">${date} ${time} 沒有符合條件的緩步跑時段。</div>${closureNotes(date)}`;
    return;
  }
  const html = [`<p class="summary">${date} ${time}，${[...groups.values()].reduce((sum, items) => sum + items.length, 0)} 個場地可跑。</p>`, closureNotes(date)];
  for (const region of REGION_ORDER) {
    const keys = [...groups.keys()].filter((key) => key.startsWith(`${region}|`));
    if (!keys.length) continue;
    html.push(`<h2 class="region">${region}</h2><div class="grid">`);
    for (const key of keys) {
      for (const { venue, slot } of groups.get(key)) html.push(venueCard(venue, chip(slot)));
    }
    html.push("</div>");
  }
  whenView.innerHTML = html.join("");
}

function renderCalendar() {
  const [year, monthNum] = month.split("-").map(Number);
  const first = new Date(year, monthNum - 1, 1);
  const days = new Date(year, monthNum, 0).getDate();
  const lead = first.getDay();
  const venues = selectedVenues();
  const cells = [];
  for (let i = 0; i < lead; i += 1) cells.push(`<button class="day is-out" tabindex="-1"></button>`);
  for (let day = 1; day <= days; day += 1) {
    const date = `${month}-${pad(day)}`;
    let openVenues = 0;
    const lines = [];
    for (const venue of venues) {
      const slots = slotsFor(venue, date);
      if (!slots.length) continue;
      openVenues += 1;
      if (venues.length <= 3) lines.push(`${venue.name.replace("運動場", "")} ${slots.map((slot) => slot.start.slice(0, 5)).join(" / ")}`);
    }
    const detail = venues.length <= 3
      ? lines.slice(0, 3).map((line) => `<small>${escapeHtml(line)}</small>`).join("")
      : `<small>${openVenues} 個場地有得跑</small>`;
    const count = openVenues ? `<span class="day-count">${openVenues}</span>` : "";
    cells.push(`<button type="button" class="day ${date === pickedDate ? "is-picked" : ""} ${openVenues ? "" : "is-empty"}" data-date="${date}"><strong>${day}</strong><span class="day-desktop"><em>${openVenues ? "有得跑" : "沒有"}</em>${detail}</span>${count}</button>`);
  }
  const picked = pickedDate && pickedDate.startsWith(month) ? renderDay(pickedDate, venues) : "";
  calendarView.innerHTML = `
    <div class="cal-head">
      ${data.months.map((item) => `<button type="button" class="month ${item === month ? "is-on" : ""}" data-month="${item}">${item.replace("-", "年")}月</button>`).join(" ")}
    </div>
    <div class="week">${"日一二三四五六".split("").map((d) => `<span>${d}</span>`).join("")}</div>
    <div class="days">${cells.join("")}</div>
    ${picked}`;
}

function renderDay(date, venues) {
  const cards = venues.map((venue) => {
    const slots = slotsFor(venue, date);
    if (!venue.months.length) return venueCard(venue, `<span class="chip closed">未有上載時間表</span>`);
    if (!slots.length) return venueCard(venue, `<span class="chip closed">這日沒有開放時段</span>`);
    return venueCard(venue, slots.map(chip).join(""));
  });
  return `<div class="detail"><h2>${date}</h2><div class="grid">${cards.join("")}</div></div>`;
}

function render() {
  const showCalendar = mode === "calendar";
  whenView.hidden = showCalendar;
  calendarView.hidden = !showCalendar;
  if (showCalendar) renderCalendar();
  else renderWhen();
}

document.querySelectorAll(".mode").forEach((button) => {
  button.addEventListener("click", () => {
    mode = button.dataset.mode;
    document.querySelectorAll(".mode").forEach((item) => item.classList.toggle("is-on", item === button));
    if (mode === "calendar") pickedDate = dateInput.value;
    render();
  });
});
calendarView.addEventListener("click", (event) => {
  const monthButton = event.target.closest("[data-month]");
  const dayButton = event.target.closest("[data-date]");
  if (monthButton) month = monthButton.dataset.month;
  if (dayButton) {
    pickedDate = dayButton.dataset.date;
    dateInput.value = pickedDate;
  }
  render();
  if (dayButton && window.matchMedia("(max-width: 720px)").matches) {
    calendarView.querySelector(".detail")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
});
for (const input of [dateInput, timeInput, districtInput, fullOnly]) input.addEventListener("input", render);
document.querySelector("#now").addEventListener("click", () => {
  const now = new Date();
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  dateInput.value = inRange(date) ? date : `${startMonth}-01`;
  timeInput.value = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  month = dateInput.value.slice(0, 7);
  pickedDate = dateInput.value;
  render();
});

const refreshButton = document.querySelector("#refresh");
const refreshStatus = document.querySelector("#refreshStatus");
const progress = document.querySelector("#progress");
const progressBar = document.querySelector("#progressBar");

function paintProgress(state) {
  progress.hidden = false;
  progressBar.style.width = `${state.percent || 0}%`;
  refreshStatus.textContent = state.error
    ? `更新失敗：${state.error}`
    : `${state.label || "更新中"}（${state.percent || 0}%）`;
}

async function watchRefresh() {
  const state = await fetch("/api/refresh").then((res) => res.json());
  paintProgress(state);
  if (state.running) {
    setTimeout(watchRefresh, 400);
    return;
  }
  if (state.error) {
    refreshButton.disabled = false;
    return;
  }
  if (state.percent === 100) location.reload();
}

refreshButton.addEventListener("click", async () => {
  refreshButton.disabled = true;
  paintProgress({ percent: 0, label: "開始更新" });
  try {
    const res = await fetch("/api/refresh", { method: "POST" });
    if (!res.ok) throw new Error((await res.text()) || res.statusText);
    watchRefresh();
  } catch (err) {
    refreshStatus.textContent = `更新失敗：${err.message}`;
    refreshButton.disabled = false;
  }
});

fetch("/api/refresh").then(async (res) => {
  if (!res.ok) {
    refreshButton.hidden = true;
    return;
  }
  const state = await res.json();
  if (state.running) {
    refreshButton.disabled = true;
    watchRefresh();
  }
}).catch(() => {
  refreshButton.hidden = true;
});

const today = new Date();
const todayText = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
dateInput.value = inRange(todayText) ? todayText : "2026-12-30";
timeInput.value = `${pad(today.getHours())}:${pad(today.getMinutes())}`;
month = dateInput.value.slice(0, 7);
pickedDate = dateInput.value;
render();
