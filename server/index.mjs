// Thin local server: runs the downloader script and serves its output.
// No dependencies — Node's built-in http module only.
import http from "node:http";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PHOTOS_DIR = path.join(__dirname, "..", "photos");
const DEFAULT_EXPORTS_DIR = path.join(__dirname, "..", "exports");
const DEFAULT_STATIC_DIR = path.join(__dirname, "..", "dist");
const DEFAULT_SCRIPT = path.join(__dirname, "..", "scripts", "yandex_image_downloader.py");
const PYTHON = process.env.PYTHON || "python3";

/** Mirror of the script's safe_folder_name (Unicode-preserving). */
export function safeFolderName(name) {
  let cleaned = String(name || "").replace(/\//g, "-").replace(/\\/g, "-");
  cleaned = cleaned.replace(/[<>:"|?*,\x00-\x1f]/g, "");
  cleaned = cleaned.replace(/\s+/g, "-").trim();
  cleaned = cleaned.replace(/-+/g, "-").replace(/^[.\-_]+|[.\-_]+$/g, "");
  return (cleaned || "photo-search").slice(0, 120);
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Content-Length": Buffer.byteLength(data),
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) reject(new Error("body too large"));
    });
    req.on("end", () => resolve(raw));
    req.on("error", reject);
  });
}

const MIME = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/**
 * @param {{photosDir?: string, scriptPath?: string, python?: string}} [options]
 */
export function createServer(options = {}) {
  const photosDir = path.resolve(options.photosDir || DEFAULT_PHOTOS_DIR);
  const scriptPath = path.resolve(options.scriptPath || DEFAULT_SCRIPT);
  const python = options.python || PYTHON;
  const exportsDir = path.resolve(options.exportsDir || DEFAULT_EXPORTS_DIR);
  const staticDir = path.resolve(options.staticDir || DEFAULT_STATIC_DIR);

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    try {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        });
        res.end();
        return;
      }

      // POST /api/download — run the downloader script and wait for it.
      if (req.method === "POST" && url.pathname === "/api/download") {
        const body = JSON.parse((await readBody(req)) || "{}");
        const query = String(body.query || "").trim();
        if (!query) {
          sendJson(res, 400, { error: "query is required" });
          return;
        }
        const prompts = Array.isArray(body.prompts)
          ? body.prompts.map(String).filter((p) => p.trim())
          : [];
        if (prompts.length === 0) {
          sendJson(res, 400, { error: "prompts must be a non-empty array" });
          return;
        }
        const perType = Number(body.perType) > 0 ? Number(body.perType) : 10;

        const promptsFile = path.join(
          photosDir,
          `.prompts-${Date.now()}-${Math.random().toString(36).slice(2)}.json`,
        );
        await fs.mkdir(photosDir, { recursive: true });
        await fs.writeFile(
          promptsFile,
          JSON.stringify(
            { attraction: query, folder: body.folder || query, per_type: perType, prompts },
            null,
            2,
          ),
          "utf-8",
        );

        const args = [
          scriptPath,
          query,
          "--out-root",
          photosDir,
          "--prompts-file",
          promptsFile,
          "--pages",
          String(Number(body.pages) > 0 ? Number(body.pages) : 1),
        ];
        const result = await new Promise((resolve) => {
          const child = spawn(python, args, { cwd: path.dirname(scriptPath) });
          let output = "";
          child.stdout.on("data", (d) => (output += d));
          child.stderr.on("data", (d) => (output += d));
          child.on("error", (err) => resolve({ code: -1, output: output + String(err) }));
          child.on("exit", (code) => resolve({ code: code ?? -1, output }));
        });
        await fs.unlink(promptsFile).catch(() => {});

        const folder = safeFolderName(body.folder || query);
        sendJson(res, result.code === 0 ? 200 : 500, {
          ok: result.code === 0,
          code: result.code,
          folder,
          log: result.output.split("\n").slice(-40).join("\n"),
        });
        return;
      }

      // GET /api/health — is the downloader server up, is the script present?
      if (req.method === "GET" && url.pathname === "/api/health") {
        const script = await fs
          .access(scriptPath)
          .then(() => true)
          .catch(() => false);
        sendJson(res, 200, {
          ok: true,
          server: "imagesearcher",
          script,
          static: await fs
            .access(path.join(staticDir, "index.html"))
            .then(() => true)
            .catch(() => false),
          photosDir,
        });
        return;
      }

      // POST /api/export — copy selected photos into the export folder.
      if (req.method === "POST" && url.pathname === "/api/export") {
        const body = JSON.parse((await readBody(req)) || "{}");
        const folder = safeFolderName(String(body.folder || body.query || ""));
        const files = Array.isArray(body.files) ? body.files.map(String) : [];
        if (files.length === 0) {
          sendJson(res, 400, { error: "files must be a non-empty array" });
          return;
        }
        // Plain file names only — no directories, no traversal.
        const bad = files.filter(
          (f) => !f || f !== path.basename(f) || f.includes("..") || f.includes("\\"),
        );
        if (bad.length > 0) {
          sendJson(res, 400, { error: `invalid file names: ${bad.slice(0, 3).join(", ")}` });
          return;
        }
        const destDir = path.join(exportsDir, folder);
        await fs.mkdir(destDir, { recursive: true });
        const copied = [];
        const missing = [];
        for (const f of files) {
          try {
            await fs.copyFile(path.join(photosDir, folder, f), path.join(destDir, f));
            copied.push(f);
          } catch {
            missing.push(f);
          }
        }
        sendJson(res, copied.length > 0 ? 200 : 404, {
          ok: copied.length > 0,
          count: copied.length,
          dest: destDir,
          missing,
        });
        return;
      }

      // GET /api/photos?folder=NAME — read sources.json for the attraction.
      if (req.method === "GET" && url.pathname === "/api/photos") {
        const folder = safeFolderName(url.searchParams.get("folder") || "");
        const manifestPath = path.join(photosDir, folder, "sources.json");
        try {
          const raw = await fs.readFile(manifestPath, "utf-8");
          sendJson(res, 200, { folder, manifest: JSON.parse(raw) });
        } catch {
          sendJson(res, 404, { error: `no manifest for folder "${folder}"` });
        }
        return;
      }

      // GET /photos/<folder>/<file> — serve downloaded images.
      if (req.method === "GET" && url.pathname.startsWith("/photos/")) {
        const rel = decodeURIComponent(url.pathname.slice("/photos/".length));
        const filePath = path.resolve(photosDir, rel);
        // Path traversal guard: resolved path must stay inside photosDir.
        if (filePath !== photosDir && !filePath.startsWith(photosDir + path.sep)) {
          sendJson(res, 403, { error: "forbidden" });
          return;
        }
        try {
          const data = await fs.readFile(filePath);
          const ext = path.extname(filePath).toLowerCase();
          res.writeHead(200, {
            "Content-Type": MIME[ext] || "application/octet-stream",
            "Content-Length": data.length,
            "Access-Control-Allow-Origin": "*",
          });
          res.end(data);
        } catch {
          sendJson(res, 404, { error: "not found" });
        }
        return;
      }

      // GET/HEAD anything else — serve the built frontend (staticDir).
      // Unknown client routes fall back to index.html (SPA routing);
      // /api/* misses stay JSON 404s.
      if ((req.method === "GET" || req.method === "HEAD") && !url.pathname.startsWith("/api/")) {
        const indexPath = path.join(staticDir, "index.html");
        let target = null;
        if (url.pathname !== "/") {
          const rel = decodeURIComponent(url.pathname.slice(1));
          const resolved = path.resolve(staticDir, rel);
          if (resolved !== staticDir && !resolved.startsWith(staticDir + path.sep)) {
            sendJson(res, 403, { error: "forbidden" });
            return;
          }
          target = resolved;
        }
        let served = null;
        for (const cand of [target, indexPath]) {
          if (!cand) continue;
          try {
            const data = await fs.readFile(cand);
            served = { data, cand };
            break;
          } catch {
            /* try the next candidate */
          }
        }
        if (!served) {
          sendJson(res, 404, { error: "frontend not built (dist/index.html missing)" });
          return;
        }
        const ext = path.extname(served.cand).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME[ext] || "application/octet-stream",
          "Content-Length": served.data.length,
          "Access-Control-Allow-Origin": "*",
        });
        res.end(req.method === "HEAD" ? undefined : served.data);
        return;
      }

      sendJson(res, 404, { error: "unknown endpoint" });
    } catch (err) {
      sendJson(res, 500, { error: String(err && err.message ? err.message : err) });
    }
  });
}

// CLI entry: node server/index.mjs [port]
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const port = Number(process.argv[2]) || Number(process.env.PORT) || 8787;
  // HOST=0.0.0.0 inside containers; loopback by default on the host.
  const host = process.env.HOST || "127.0.0.1";
  createServer().listen(port, host, () => {
    console.log(`ImageSearcher server: http://${host}:${port}/`);
  });
}
