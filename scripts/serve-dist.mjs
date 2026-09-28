/**
 * Local production-shaped static server (verification aid, dev-only).
 *
 * Serves ./dist with the SAME security headers and SPA rewrite that
 * vercel.json applies in production, so CSP, the service worker, and
 * the hashed-asset layout can be reproduced locally without deploying.
 *
 * Usage: node scripts/serve-dist.mjs [port]
 *   DEFAULT_ROLLBACK=1 -> skip the SPA fallback (simulates a static host
 *                          serving only files, to compare SW behaviour)
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "dist");
const PORT = Number(process.argv[2] || 4173);

const cfg = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "vercel.json"), "utf8"));
const headerRules = cfg.headers?.[0]?.headers ?? [];
const rewriteRe = cfg.rewrites?.[0]
  ? new RegExp("^" + cfg.rewrites[0].source.replace(/^\//, "/").replace(/\(\?!\//, "(?!/") + "$")
  : null;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  let pathname = decodeURIComponent(url.pathname);
  let filePath = path.join(ROOT, pathname);
  // Prevent path traversal out of dist/.
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403).end("forbidden");
    return;
  }

  let body = null;
  let status = 200;
  let ext = path.extname(filePath);

  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, "index.html");
    ext = ".html";
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    const fallsBack =
      !process.env.DEFAULT_ROLLBACK &&
      rewriteRe &&
      rewriteRe.test(pathname) &&
      !pathname.startsWith("/assets/");
    if (fallsBack) {
      filePath = path.join(ROOT, "index.html");
      ext = ".html";
    } else {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not Found");
      return;
    }
  }

  body = fs.readFileSync(filePath);
  const headers = { "content-type": TYPES[ext] || "application/octet-stream" };
  for (const h of headerRules) headers[h.key.toLowerCase()] = h.value;
  // LOCAL VERIFICATION ONLY. The production CSP deliberately has no
  // localhost entry, which is correct for prod but makes the local Supabase
  // stack unreachable when the prod headers are replayed here. Append the
  // loopback origins to connect-src for this throwaway server so the repro
  // harness can sign in. vercel.json is NEVER modified.
  if (process.env.LOCAL_CSP_RELAX) {
    const csp = headers["content-security-policy"];
    if (csp) {
      headers["content-security-policy"] = csp.replace(
        "connect-src ",
        "connect-src http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:* ",
      );
    }
  }
  // Vercel marks hashed /assets/* immutable and the HTML must revalidate.
  if (pathname.startsWith("/assets/")) headers["cache-control"] = "public, max-age=31536000, immutable";
  else if (ext === ".html") headers["cache-control"] = "public, max-age=0, must-revalidate";
  // Service worker must never be served from a stale HTTP cache.
  if (pathname === "/sw.js") headers["cache-control"] = "no-cache, no-store, must-revalidate";

  res.writeHead(status, headers);
  res.end(body);
});

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`dist served with vercel.json headers on http://127.0.0.1:${PORT}`);
});
