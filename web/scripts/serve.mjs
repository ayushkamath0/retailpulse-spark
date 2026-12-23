// Static-only loopback server for previewing the exported files.
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
const root = resolve("out");
const types = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
};
createServer((req, res) => {
  const path = req.url.split("?")[0];
  let file = resolve(root, "." + path);
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(403).end();
    return;
  }
  if (statSync(file, { throwIfNoEntry: false })?.isDirectory()) {
    if (!path.endsWith("/")) {
      res.writeHead(308, { Location: path + "/" }).end();
      return;
    }
    file = resolve(file, "index.html");
  }
  const info = statSync(file, { throwIfNoEntry: false });
  if (!info?.isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": types[extname(file)] || "application/octet-stream",
    "Content-Length": info.size,
  });
  if (req.method === "HEAD") res.end();
  else createReadStream(file).pipe(res);
}).listen(4173, "127.0.0.1", () => console.log("http://127.0.0.1:4173"));
