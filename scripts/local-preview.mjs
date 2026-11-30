import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, extname, join, resolve, sep } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../dist");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2" };

createServer(async (request, response) => {
  const pathname = decodeURIComponent(new URL(request.url || "/", "http://localhost").pathname);
  const path = resolve(root, `.${pathname}`);
  if (path !== root && !path.startsWith(root + sep)) { response.writeHead(403).end(); return; }
  try {
    const target = (await stat(path)).isFile() ? path : join(root, "index.html");
    response.writeHead(200, { "Content-Type": mime[extname(target)] || "application/octet-stream" }).end(await readFile(target));
  } catch {
    response.writeHead(200, { "Content-Type": "text/html" }).end(await readFile(join(root, "index.html")));
  }
}).listen(5173, "127.0.0.1", () => process.stdout.write("PLX preview: http://127.0.0.1:5173/loot/?demo=1\n"));
