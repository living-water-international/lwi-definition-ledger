/**
 * Tiny static server for viewing the spike over HTTP (the vite dev/preview
 * servers root at site/ and won't serve docs/, so this serves the REPO ROOT).
 *
 *   node docs/explorer/spikes/serve.js
 *   → open http://localhost:8123/docs/explorer/spikes/spike-a.html
 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..", "..", "..");
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".map": "application/json",
};

http
  .createServer((req, res) => {
    const url = decodeURIComponent((req.url || "/").split("?")[0]);
    const p = path.normalize(path.join(root, url));
    if (!p.startsWith(root)) { res.writeHead(403); res.end("403"); return; }
    fs.readFile(p, (err, buf) => {
      if (err) { res.writeHead(404); res.end("404 " + url); return; }
      res.writeHead(200, { "Content-Type": types[path.extname(p).toLowerCase()] || "application/octet-stream" });
      res.end(buf);
    });
  })
  .listen(8123, () => {
    console.log("Spike server: http://localhost:8123/docs/explorer/spikes/spike-a.html");
  });
