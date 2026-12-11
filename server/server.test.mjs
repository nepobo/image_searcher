import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createServer, safeFolderName } from "./index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(__dirname, "test", "fake_download.py");

let server;
let baseUrl;
let photosDir;
let exportsDir;
let staticDir;

function request(method, pathname, body) {
  return fetch(baseUrl + pathname, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}

beforeAll(async () => {
  photosDir = await fs.mkdtemp(path.join(os.tmpdir(), "imagesearcher-test-"));
  exportsDir = await fs.mkdtemp(path.join(os.tmpdir(), "imagesearcher-exports-"));
  staticDir = await fs.mkdtemp(path.join(os.tmpdir(), "imagesearcher-dist-"));
  await fs.mkdir(path.join(staticDir, "assets"), { recursive: true });
  await fs.writeFile(
    path.join(staticDir, "index.html"),
    "<!doctype html><html><body><div id=root>SPA</div></body></html>",
  );
  await fs.writeFile(path.join(staticDir, "assets", "app.js"), "console.log('app');");
  server = createServer({
    photosDir,
    exportsDir,
    staticDir,
    scriptPath: FIXTURE,
    python: process.env.PYTHON || "python3",
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  server.close();
  await fs.rm(photosDir, { recursive: true, force: true });
  await fs.rm(exportsDir, { recursive: true, force: true });
  await fs.rm(staticDir, { recursive: true, force: true });
});

it("rejects a download without prompts", async () => {
  const res = await request("POST", "/api/download", { query: "Покхара", prompts: [] });
  expect(res.status).toBe(400);
});

it("runs the script and returns the used folder", async () => {
  const res = await request("POST", "/api/download", {
    query: "Покхара",
    folder: "Покхара",
    prompts: ["Вид издалека", "Панорама"],
    perType: 3,
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.ok).toBe(true);
  expect(body.folder).toBe("Покхара");
  expect(body.log).toContain("FIXTURE");
}, 30000);

it("serves the manifest for the downloaded folder", async () => {
  const res = await request("GET", "/api/photos?folder=" + encodeURIComponent("Покхара"));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.manifest.categories.map((c) => c.label)).toEqual([
    "Вид издалека",
    "Панорама",
  ]);
});

it("serves the image file itself", async () => {
  const res = await request("GET", "/photos/" + encodeURIComponent("Покхара") + "/fixture-prompt-01.jpg");
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/jpeg");
  const bytes = Buffer.from(await res.arrayBuffer());
  expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
});

it("404s an unknown manifest", async () => {
  const res = await request("GET", "/api/photos?folder=nope");
  expect(res.status).toBe(404);
});

it("blocks path traversal outside the served dirs", async () => {
  // Literal ".." segments are collapsed by URL parsing before the server
  // sees them; %2f keeps them alive until the handler decodes — the
  // traversal guard must catch that case in both handlers.
  const photos = await request("GET", "/photos/x%2f..%2f..%2fsecret.txt");
  expect([403, 404]).toContain(photos.status);

  const stat = await request("GET", "/x%2f..%2f..%2fsecret.txt");
  expect([403, 404]).toContain(stat.status);
});

it("safeFolderName mirrors the script rules", () => {
  expect(safeFolderName("Покхара, Непал")).toBe("Покхара-Непал");
  expect(safeFolderName("../etc")).toBe("etc");
  expect(safeFolderName("")).toBe("photo-search");
});

it("GET /api/health reports server status and script availability", async () => {
  const res = await request("GET", "/api/health");
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.ok).toBe(true);
  expect(body.server).toBe("imagesearcher");
  expect(body.script).toBe(true); // fixture script exists
  expect(body.static).toBe(true); // fixture index.html exists
  expect(typeof body.photosDir).toBe("string");
});

it("serves the built frontend: index, asset and SPA fallback", async () => {
  const index = await request("GET", "/");
  expect(index.status).toBe(200);
  expect(index.headers.get("content-type")).toContain("text/html");
  expect(await index.text()).toContain("<div id=root>");

  const asset = await request("GET", "/assets/app.js");
  expect(asset.status).toBe(200);
  expect(asset.headers.get("content-type")).toContain("javascript");
  expect(await asset.text()).toContain("console.log");

  // unknown client route falls back to index.html (SPA routing)
  const spa = await request("GET", "/some/client/route");
  expect(spa.status).toBe(200);
  expect(await spa.text()).toContain("<div id=root>");

  // HEAD is what probes (curl -I, health checks) use
  const head = await request("HEAD", "/");
  expect(head.status).toBe(200);
  expect(head.headers.get("content-type")).toContain("text/html");
  expect(head.headers.get("content-length")).toBe(String(Buffer.byteLength(
    "<!doctype html><html><body><div id=root>SPA</div></body></html>",
  )));
});

it("POST /api/export copies the selected files into the export folder", async () => {
  const res = await request("POST", "/api/export", {
    folder: "Покхара",
    files: ["fixture-prompt-01.jpg"],
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.ok).toBe(true);
  expect(body.count).toBe(1);
  const copied = await fs.readFile(path.join(exportsDir, "Покхара", "fixture-prompt-01.jpg"));
  expect(copied.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
});

it("POST /api/export rejects empty lists and path traversal", async () => {
  let res = await request("POST", "/api/export", { folder: "Покхара", files: [] });
  expect(res.status).toBe(400);

  res = await request("POST", "/api/export", {
    folder: "Покхара",
    files: ["../secret.txt"],
  });
  expect(res.status).toBe(400);

  res = await request("POST", "/api/export", {
    folder: "Покхара",
    files: ["sub/dir.jpg"],
  });
  expect(res.status).toBe(400);
});
