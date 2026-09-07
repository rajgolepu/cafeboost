#!/usr/bin/env node
// Local-only docs site server (sprint task #8).
// The site itself is docs/devsite/index.html; this serves the repo root
// so the page can fetch docs/*.md with correct relative paths.
// Zero dependencies — plain node http. NOT for hosting: it binds 127.0.0.1
// on purpose and is meant for `npm run docs` while developing.
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", ".."); // repo root
const PORT = Number(process.env.DOCS_PORT || 8090);
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split("?")[0]);
  // Serve the site AT the root (clean URLs) but keep relative paths
  // working: root-relative doc/md requests map onto docs/, and the page
  // itself is served from /.
  const candidates = [];
  if (urlPath === "/") {
    candidates.push("docs/devsite/index.html");
  } else if (urlPath.startsWith("/docs/")) {
    candidates.push(urlPath.slice(1));            // literal path (e.g. /docs/PRODUCT_MAP.md)
  } else {
    candidates.push("docs" + urlPath);            // page-relative fetch("docs/…")
    candidates.push("docs/devsite" + urlPath);    // <script src="marked.min.js">
    candidates.push(urlPath.slice(1));            // literal repo path
  }
  for (const rel of candidates) {
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT)) continue;
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
      return fs.createReadStream(file).pipe(res);
    }
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("404 — docs server; browse http://127.0.0.1:" + PORT + "/");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`CafeBoost dev docs → http://127.0.0.1:${PORT}`);
  console.log("Local-only by design (binds 127.0.0.1). Ctrl+C to stop.");
});
