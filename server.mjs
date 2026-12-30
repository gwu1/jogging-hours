import { spawn } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = fileURLToPath(new URL("./", import.meta.url));
const root = fileURLToPath(new URL("./public/", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function run(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { cwd: appRoot });
    let out = "";
    let err = "";
    const take = (buffer, chunk, isErr) => {
      buffer.value += chunk.toString();
      const lines = buffer.value.split(/\r?\n/);
      buffer.value = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("PROGRESS ")) {
          try { applyProgress(JSON.parse(line.slice(9))); } catch { /* ignore a broken progress line */ }
        } else if (isErr && line.trim()) err += `${line}\n`;
      }
    };
    const outBuf = { value: "" };
    const errBuf = { value: "" };
    child.stdout.on("data", (chunk) => { out += chunk; take(outBuf, chunk, false); });
    child.stderr.on("data", (chunk) => take(errBuf, chunk, true));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error((err || out).trim() || `${script} exited ${code}`))));
  });
}

const bands = { list: [0, 5], districts: [5, 40], files: [40, 90], build: [90, 100] };
let status = { running: false, percent: 0, label: "", error: "" };

function applyProgress(payload) {
  const ratio = payload.total ? payload.done / payload.total : 0;
  const [from, to] = bands[payload.phase] || [0, 100];
  status.percent = Math.min(100, Math.round(from + ratio * (to - from)));
  status.label = payload.label || "";
}

let refreshing = null;
function refreshSchedules() {
  if (!refreshing) {
    status = { running: true, percent: 0, label: "開始更新", error: "" };
    refreshing = run("scripts/refresh.mjs")
      .then(() => run("scripts/build-hours.mjs"))
      .then(() => { status = { running: false, percent: 100, label: "完成", error: "" }; })
      .catch((err) => { status = { running: false, percent: status.percent, label: status.label, error: err.message || "refresh failed" }; })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

function sendJson(res, code, body) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

const port = Number(process.env.PORT || 4173);
createServer((req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  if (url.pathname === "/api/refresh" && req.method === "GET") {
    sendJson(res, 200, status);
    return;
  }
  if (url.pathname === "/api/refresh" && req.method === "POST") {
    refreshSchedules();
    sendJson(res, 202, status);
    return;
  }
  const requested = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const path = normalize(join(root, requested));
  if (!path.startsWith(normalize(root)) || !existsSync(path) || !statSync(path).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "Content-Type": types[extname(path)] || "application/octet-stream", "Cache-Control": "no-cache" });
  createReadStream(path).pipe(res);
}).listen(port, () => {
  console.log(`http://localhost:${port}`);
});
