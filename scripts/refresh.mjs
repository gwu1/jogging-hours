import { appendFileSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = join(root, "data");
const fileDir = join(dataDir, "files");
mkdirSync(fileDir, { recursive: true });

const REGIONS = {
  2: "港島區",
  11: "港島區",
  15: "港島區",
  4: "九龍區",
  6: "九龍區",
  9: "九龍區",
  16: "九龍區",
  3: "新界區",
  5: "新界區",
  7: "新界區",
  8: "新界區",
  10: "新界區",
  12: "新界區",
  13: "新界區",
  14: "新界區",
  18: "新界區",
};

const logPath = join(dataDir, "refresh.log");
writeFileSync(logPath, "");
function log(line) {
  appendFileSync(logPath, `${line}\n`);
}

const UA = "jogging-hours/1.0 (personal research; public LCSD schedules)";

process.on("uncaughtException", (err) => {
  log(err.stack || String(err));
  process.exitCode = 1;
});
process.on("unhandledRejection", (err) => {
  log(err?.stack || String(err));
  process.exitCode = 1;
});

function stripTags(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

async function getText(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

async function getBuffer(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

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
      const sig = Buffer.from([0x50, 0x4b, 0x07, 0x08]);
      const found = buf.indexOf(sig, dataStart);
      if (found < 0) throw new Error(`zip descriptor missing for ${name}`);
      compSize = found - dataStart;
    }
    const comp = buf.slice(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = comp;
    else if (method === 8) data = inflateRawSync(comp);
    else throw new Error(`unsupported zip method ${method} in ${name}`);
    files.set(name, data);
    offset = dataStart + compSize;
    if (flags & 0x8) offset += 16;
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

function readSharedStrings(xml) {
  if (!xml) return [];
  const strings = [];
  const items = xml.match(/<si[\s\S]*?<\/si>/g) || [];
  for (const item of items) {
    const parts = [...item.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1]));
    strings.push(parts.join(""));
  }
  return strings;
}

function colRow(ref) {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) - 1 };
}

function readSheet(xml, shared) {
  const rows = new Map();
  const cells = xml.match(/<c\b[^>]*r="([A-Z]+\d+)"[^>]*(?:\/>|>[\s\S]*?<\/c>)/g) || [];
  for (const cell of cells) {
    const ref = /r="([A-Z]+\d+)"/.exec(cell)?.[1];
    const pos = colRow(ref);
    if (!pos) continue;
    const type = /t="([^"]+)"/.exec(cell)?.[1] || "n";
    let value = "";
    if (type === "s") {
      const idx = Number(/<v>(\d+)<\/v>/.exec(cell)?.[1] ?? "");
      value = shared[idx] ?? "";
    } else if (type === "inlineStr") {
      value = [...cell.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join("");
    } else if (type === "b") {
      value = /<v>1<\/v>/.test(cell) ? "TRUE" : "FALSE";
    } else {
      value = decodeXml(/<v>([\s\S]*?)<\/v>/.exec(cell)?.[1] ?? "");
    }
    value = value.replace(/\s+/g, " ").trim();
    if (!value) continue;
    if (!rows.has(pos.row)) rows.set(pos.row, new Map());
    rows.get(pos.row).set(pos.col, value);
  }
  const ordered = [...rows.keys()].sort((a, b) => a - b);
  return ordered.map((rowIndex) => {
    const cols = rows.get(rowIndex);
    const max = Math.max(...cols.keys());
    const cellsOut = [];
    for (let c = 0; c <= max; c += 1) cellsOut.push(cols.get(c) ?? "");
    while (cellsOut.length && cellsOut.at(-1) === "") cellsOut.pop();
    return { row: rowIndex + 1, cells: cellsOut };
  });
}

function workbookSheets(files) {
  const workbook = files.get("xl/workbook.xml")?.toString("utf8") || "";
  const shared = readSharedStrings(files.get("xl/sharedStrings.xml")?.toString("utf8"));
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)];
  const rels = files.get("xl/_rels/workbook.xml.rels")?.toString("utf8") || "";
  const relMap = new Map(
    [...rels.matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map((m) => [m[1], m[2].replace(/^\//, "").replace(/^xl\//, "")]),
  );
  return sheets.map((m) => {
    const target = relMap.get(m[2]) || "";
    const path = target.startsWith("xl/") ? target : `xl/${target}`;
    const xml = files.get(path)?.toString("utf8");
    return {
      name: decodeXml(m[1]),
      rows: xml ? readSheet(xml, shared) : [],
    };
  });
}

function parseDistricts(html) {
  const blocks = [...html.matchAll(/<input type="hidden" value="(\d+)"\s*\/>\s*<a href="#" class="btn distLink\s*(disabled)?" title="([^"]+)">/g)];
  const regionHeads = [...html.matchAll(/<h2 class="thumblist_title">([^<]+)<\/h2>/g)].map((m) => m[1].trim());
  const chunks = html.split(/<h2 class="thumblist_title">/);
  const byId = new Map();
  chunks.slice(1).forEach((chunk, index) => {
    const region = regionHeads[index];
    for (const m of chunk.matchAll(/<input type="hidden" value="(\d+)"\s*\/>\s*<a href="#" class="btn distLink\s*(disabled)?" title="([^"]+)">/g)) {
      byId.set(m[1], { id: m[1], name: m[3], region, disabled: Boolean(m[2]) });
    }
  });
  if (byId.size === 0) {
    for (const m of blocks) byId.set(m[1], { id: m[1], name: m[3], region: REGIONS[m[1]] || "", disabled: Boolean(m[2]) });
  }
  return [...byId.values()];
}

function parseVenues(html, district) {
  const parts = html.split(/<a class="anchor" name="(\d+)"/);
  const venues = [];
  for (let i = 1; i < parts.length; i += 2) {
    const facilityId = parts[i];
    const block = parts[i + 1] || "";
    const name = /<h4 class="details_title"[^>]*>\s*([\s\S]*?)\s*<\/h4>/.exec(block)?.[1]?.replace(/<[^>]+>/g, "").trim();
    if (!facilityId || !name) continue;
    const introHtml = /<h4>\s*簡介\s*<\/h4>\s*<p>([\s\S]*?)<\/p>/.exec(block)?.[1] || "";
    const intro = stripTags(introHtml).replace(/\s+/g, " ").trim();
    const maintain = stripTags(/<h4>\s*定期保養日\s*<\/h4>\s*<div>([\s\S]*?)<\/div>/.exec(block)?.[1] || "");
    const phone = stripTags(/<h4>\s*聯絡我們\s*<\/h4>([\s\S]*?)(?:<h4>|<\/div>\s*<\/div>)/.exec(block)?.[1] || "").slice(0, 400);
    const files = [...block.matchAll(/https:\/\/www\.lcsd\.gov\.hk\/file_upload_clpss\/leisure_facilities\/lsb\/jogging\/(\d+)_(\d{6})\.(xlsx|pdf)/g)].map((m) => ({
      facilityId: m[1],
      yyyymm: m[2],
      ext: m[3],
      url: m[0],
    }));
    const xlsx = files.filter((f) => f.ext === "xlsx");
    venues.push({
      facilityId,
      name,
      districtId: district.id,
      district: district.name,
      region: district.region,
      intro,
      maintenanceDay: maintain,
      contact: phone,
      pageUrl: `https://www.lcsd.gov.hk/clpss/tc/webApp/Facility/Details.do?fid=${facilityId}&did=${district.id}`,
      files: xlsx,
    });
  }
  return venues;
}

function sheetPreview(rows, limit = 80) {
  return rows.slice(0, limit).map((r) => `${r.row}\t${r.cells.join(" | ")}`);
}

function progress(payload) {
  console.log(`PROGRESS ${JSON.stringify(payload)}`);
}

const indexHtml = await getText("https://www.lcsd.gov.hk/clpss/tc/webApp/Facility/District.do?ftid=38");
const districts = parseDistricts(indexHtml).filter((d) => !d.disabled);
progress({ phase: "list", done: 1, total: 1, label: `找到 ${districts.length} 個地區` });
console.log(`districts ${districts.length}`);
log(`districts ${districts.map((d) => d.name).join(", ")}`);

const venues = [];
for (const [index, district] of districts.entries()) {
  const url = `https://www.lcsd.gov.hk/clpss/tc/webApp/Facility/Details.do?did=${district.id}&ftid=38`;
  const html = await getText(url);
  const found = parseVenues(html, district);
  console.log(`${district.region} ${district.name}: ${found.length} venues`);
  log(`${district.region} ${district.name}: ${found.map((v) => v.name).join(" | ") || "none"}`);
  venues.push(...found);
  progress({ phase: "districts", done: index + 1, total: districts.length, label: `讀取 ${district.name}` });
}

const jobs = venues.flatMap((venue) => venue.files.map((file) => ({ venue, file })));
let saved = 0;
for (const { venue, file } of jobs) {
  try {
    const buf = await getBuffer(file.url);
    const localName = `${file.facilityId}_${file.yyyymm}.xlsx`;
    writeFileSync(join(fileDir, localName), buf);
    log(`  saved ${venue.name} ${file.yyyymm}`);
  } catch (err) {
    log(`  FAIL ${venue.name} ${file.url} ${err.stack || err}`);
  }
  saved += 1;
  progress({ phase: "files", done: saved, total: jobs.length, label: `下載 ${venue.name} ${file.yyyymm.slice(0, 4)}-${file.yyyymm.slice(4)}` });
}

writeFileSync(join(dataDir, "catalog.json"), JSON.stringify({ fetchedAt: new Date().toISOString(), venues }, null, 2), "utf8");
log(`done venues=${venues.length}`);
