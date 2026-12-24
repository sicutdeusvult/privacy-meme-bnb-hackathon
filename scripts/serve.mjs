// Judge preview only. Bind to loopback and serve only regular files in dist.
// The public sale index supplies discovery. No wallet credentials pass through this server.
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const files = new Map();
for (const f of await readdir(root, {recursive:true,withFileTypes:true})) {
  if (!f.isFile()) continue;
  const path = join(f.parentPath, f.name);
  files.set('/' + relative(root, path).replaceAll('\\', '/'), path);
}
const origin = 'http://127.0.0.1:4175';
const mime = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.json':'application/json',
  '.txt':'text/plain', '.svg':'image/svg+xml', '.png':'image/png', '.ttf':'font/ttf', '.wasm':'application/wasm' };
createServer(async (req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Frame-Options','DENY');
  if (req.headers.host !== '127.0.0.1:4175') return res.writeHead(403).end();
  if (req.method !== 'GET') return res.writeHead(405).end();
  try {
    const p = new URL(req.url, origin).pathname;
    if (/^\/api\/confidential\/sales(?:\/0x[0-9a-fA-F]{40})?$/.test(p)) {
      const response = await fetch('https://privacy.meme' + p, { signal: AbortSignal.timeout(24000), redirect:'error' });
      if (!response.ok) return res.writeHead(response.status).end();
      const data = await response.json();
      return res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(data));
    }
    const file = files.get(p==='/'?'/index.html':p);
    if (!file) return res.writeHead(404).end();
    const data = await readFile(file);
    res.writeHead(200, {'Content-Type':mime[extname(file)] || 'application/octet-stream'}).end(data);
  } catch { res.writeHead(502).end(); }
}).listen(4175, '127.0.0.1', ()=>console.log(origin + '/?tab=verify&sale=0xa19e6E089841C2EDE96A235A0D96A710eD535c05'));
