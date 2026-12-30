import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(root, "public"), { recursive: true });

function unzip(buf) {
  const files = new Map();
  let offset = 0;
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const flags = buf.readUInt16LE(offset + 6);
    const method = buf.readUInt16LE(offset + 8);
    let compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.slice(offset + 30, offset + 30 + nameLen).toString("utf8");
    let dataStart = offset + 30 + nameLen + extraLen;
    if (flags & 0x8 && compSize === 0) {
      const mark = buf.indexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08]), dataStart);
      if (mark < 0) break;
      compSize = mark - dataStart;
    }
    const comp = buf.slice(dataStart, dataStart + compSize);
    files.set(name, method === 8 ? inflateRawSync(comp) : comp);
    offset = dataStart + compSize + (flags & 0x8 ? 16 : 0);
  }
  return files;
}

function decodeXml(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

function sharedStrings(xml) {
  if (!xml) return [];
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((item) =>
    [...item[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join("").replace(/\s+/g, " ").trim(),
  );
}

function colIndex(letters) {
  let col = 0;
  for (const ch of letters) col = col * 26 + (ch.charCodeAt(0) - 64);
  return col - 1;
}

function readRows(xml, shared) {
  const rows = new Map();
  const re = /<c\b([^>]*?)\/>|<c\b([^>]*)>([\s\S]*?)<\/c>/g;
  let match;
  while ((match = re.exec(xml))) {
    const attrs = match[1] || match[2];
    const body = match[3] || "";
    const ref = /r="([A-Z]+)(\d+)"/.exec(attrs);
    if (!ref) continue;
    const type = /t="([^"]+)"/.exec(attrs)?.[1] || "";
    let value = "";
    if (type === "s") value = shared[Number(/<v>(\d+)<\/v>/.exec(body)?.[1] ?? -1)] ?? "";
    else if (type === "inlineStr") value = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join("");
    else value = decodeXml(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "");
    value = value.replace(/\s+/g, " ").trim();
    if (!value) continue;
    const row = Number(ref[2]);
    const col = colIndex(ref[1]);
    if (!rows.has(row)) rows.set(row, new Map());
    rows.get(row).set(col, value);
  }
  return rows;
}

function workbook(buf) {
  const files = unzip(buf);
  const shared = sharedStrings(files.get("xl/sharedStrings.xml")?.toString("utf8"));
  const book = files.get("xl/workbook.xml")?.toString("utf8") || "";
  const rels = files.get("xl/_rels/workbook.xml.rels")?.toString("utf8") || "";
  const relMap = new Map(
    [...rels.matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map((m) => {
      const target = m[2].replace(/^\//, "");
      return [m[1], target.startsWith("xl/") ? target : `xl/${target}`];
    }),
  );
  return [...book.matchAll(/<sheet\b[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)].map((m) => ({
    name: decodeXml(m[1]),
    rows: readRows(files.get(relMap.get(m[2]))?.toString("utf8") || "", shared),
  }));
}

function classify(label) {
  if (/暫停|關閉|closed/i.test(label)) return "closed";
  if (/外圍|outer|局部|保養|maintenance|草地球場已被|grass pitch/i.test(label)) return "lanes";
  if (/同時/.test(label)) return "shared";
  if (/開放|opening|緩步跑/i.test(label)) return "open";
  if (/已被團體預訂|block booking/i.test(label)) return "closed";
  return "other";
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function asDay(value, year, month) {
  if (/^\d{4,5}$/.test(value)) {
    const utc = Date.UTC(1899, 11, 30) + Number(value) * 86400000;
    const date = new Date(utc);
    if (date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month) return date.getUTCDate();
    return 0;
  }
  const text = /^(\d{1,2})(?:\s|週|$)/.exec(value);
  if (!text) return 0;
  const day = Number(text[1]);
  return day >= 1 && day <= 31 ? day : 0;
}

function minutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function parseSheet(rows, yyyymm) {
  const year = Number(yyyymm.slice(0, 4));
  const month = Number(yyyymm.slice(4, 6));
  const rowNums = [...rows.keys()].sort((a, b) => a - b);
  let dateRow = 0;
  let dateCols = [];
  for (const row of rowNums) {
    const found = [];
    for (const [col, value] of rows.get(row)) {
      const day = asDay(value, year, month);
      if (day) found.push({ col, day });
    }
    if (found.length >= 20) {
      dateRow = row;
      dateCols = found.sort((a, b) => a.col - b.col);
      break;
    }
  }
  if (!dateRow) return null;

  const legend = [];
  const seen = new Set();
  for (const row of rowNums) {
    if (row >= dateRow) break;
    const cells = [...rows.get(row).entries()].sort((a, b) => a[0] - b[0]);
    const codeCells = cells.filter(([, value]) => /^[A-Z]$/.test(value));
    if (!codeCells.length) continue;
    const labelCell = cells
      .filter(([col, value]) => !codeCells.some(([codeCol]) => codeCol === col) && value.length > 8)
      .sort((a, b) => b[1].length - a[1].length)[0];
    if (!labelCell) continue;
    for (const [, code] of codeCells) {
      if (seen.has(code)) continue;
      seen.add(code);
      legend.push({ code, label: labelCell[1], status: classify(labelCell[1]) });
    }
  }
  const byCode = new Map(legend.map((item) => [item.code, item]));

  const firstDateCol = dateCols[0].col;
  const byDay = new Map();
  for (const row of rowNums) {
    if (row <= dateRow) continue;
    let timeCell = null;
    for (const [col, value] of rows.get(row)) {
      if (col < firstDateCol && /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.test(value)) timeCell = value;
    }
    if (!timeCell) continue;
    const [, sh, sm, eh, em] = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(timeCell);
    const start = `${pad(sh)}:${sm}`;
    const end = `${pad(eh)}:${em}`;
    for (const { col, day } of dateCols) {
      const code = rows.get(row).get(col) || "";
      if (!/^[A-Z]$/.test(code)) continue;
      const meaning = byCode.get(code) || { code, label: code, status: "other" };
      if (meaning.status !== "open" && meaning.status !== "lanes" && meaning.status !== "shared") continue;
      const date = `${year}-${pad(month)}-${pad(day)}`;
      if (!byDay.has(date)) byDay.set(date, []);
      byDay.get(date).push({ start, end, status: meaning.status, code, label: meaning.label });
    }
  }

  const days = {};
  for (const [date, slots] of byDay) {
    slots.sort((a, b) => minutes(a.start) - minutes(b.start));
    const merged = [];
    for (const slot of slots) {
      const last = merged.at(-1);
      if (last && last.end === slot.start && last.status === slot.status && last.code === slot.code) last.end = slot.end;
      else merged.push({ ...slot });
    }
    days[date] = merged;
  }
  return { legend, days };
}

function contactBits(contact) {
  const flat = contact.replace(/\s+/g, " ").trim();
  const address = /郵寄地址\s+(.+?)\s+電話/.exec(flat)?.[1]?.trim() || "";
  const phone = /電話\s+([0-9][0-9 /]+)/.exec(flat)?.[1]?.trim() || "";
  return { address, phone };
}

const raw = JSON.parse(readFileSync(join(root, "data", "catalog.json"), "utf8"));
const summary = [];
let built = 0;
const venues = raw.venues.flatMap((venue) => {
  built += 1;
  console.log(`PROGRESS ${JSON.stringify({ phase: "build", done: built, total: raw.venues.length, label: `整理 ${venue.name}` })}`);
  const { address, phone } = venue.address || venue.phone ? { address: venue.address || "", phone: venue.phone || "" } : contactBits(venue.contact || "");
  const months = [];
  const extra = new Map();
  for (const file of venue.files || []) {
    const buf = readFileSync(join(root, "data", "files", `${file.facilityId}_${file.yyyymm}.xlsx`));
    const sheets = workbook(buf);
    const parsedSheets = sheets
      .map((sheet) => ({ sheet: sheet.name, parsed: parseSheet(sheet.rows, file.yyyymm) }))
      .filter((item) => item.parsed);
    if (parsedSheets.length === 0) {
      const sample = sheets.map((sheet) => {
        const lines = [...sheet.rows.entries()].sort((a, b) => a[0] - b[0]).slice(0, 10)
          .map(([row, cols]) => `${row}:${[...cols.values()].slice(0, 8).join(" | ")}`);
        return `${sheet.name}\n${lines.join("\n")}`;
      }).join("\n");
      summary.push(`UNPARSED ${venue.name} ${file.yyyymm}\n${sample}\n`);
    }
    months.push({
      month: `${file.yyyymm.slice(0, 4)}-${file.yyyymm.slice(4)}`,
      url: file.url,
      parsed: parsedSheets.length > 0,
      sheetNames: sheets.map((sheet) => sheet.name),
    });
    for (const item of parsedSheets) {
      const tag = parsedSheets.length > 1 ? item.sheet.replace(/\s*(Timetable|時間表).*/, "").trim() : "";
      const key = tag || "default";
      if (!extra.has(key)) extra.set(key, { tag, legend: [], days: {} });
      const bucket = extra.get(key);
      for (const legendItem of item.parsed.legend) {
        if (!bucket.legend.some((have) => have.code === legendItem.code)) bucket.legend.push(legendItem);
      }
      Object.assign(bucket.days, item.parsed.days);
    }
  }
  const buckets = extra.size ? [...extra.values()] : [{ tag: "", legend: [], days: {} }];
  const dayCount = buckets.reduce((sum, bucket) => sum + Object.keys(bucket.days).length, 0);
  summary.push(`${venue.district} ${venue.name}: files=${(venue.files || []).length} days=${dayCount} ${buckets.map((bucket) => `${bucket.tag || "all"}[${bucket.legend.map((item) => item.code + ":" + item.status).join(",")}]`).join(" ")}`);
  return buckets.map((bucket) => ({
    id: bucket.tag ? `${venue.facilityId}-${bucket.tag}` : venue.facilityId,
    name: bucket.tag ? `${venue.name}（${bucket.tag}）` : venue.name,
    districtId: venue.districtId,
    district: venue.district,
    region: venue.region,
    address,
    phone,
    maintenanceDay: (venue.maintenanceDay || "").replace(/\s+/g, " ").trim(),
    intro: (venue.intro || "").replace(/\s+/g, " ").trim(),
    pageUrl: venue.pageUrl,
    months,
    legend: bucket.legend,
    days: bucket.days,
  }));
});

const hours = {
  fetchedAt: raw.fetchedAt,
  source: "https://www.lcsd.gov.hk/clpss/tc/webApp/Facility/District.do?ftid=38",
  months: ["2026-12", "2027-01"],
  venues,
};
writeFileSync(join(root, "data", "catalog.json"), JSON.stringify({
  fetchedAt: raw.fetchedAt,
  venues: raw.venues.map(({ sheets, contact, ...venue }) => ({
    ...venue,
    ...(venue.address || venue.phone ? { address: venue.address || "", phone: venue.phone || "" } : contactBits(contact || "")),
  })),
}, null, 2));
writeFileSync(join(root, "public", "hours.json"), JSON.stringify(hours));
writeFileSync(join(root, "data", "build-summary.txt"), summary.join("\n"), "utf8");
console.log(summary.join("\n"));
