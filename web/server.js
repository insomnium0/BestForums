const http = require('http');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const qr = require('qrcode-terminal');
const QRCode = require('qrcode-terminal/vendor/QRCode');
const QRErrorCorrectLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');

const root = __dirname;
const types = { '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const port = Number(process.env.BESTFORUMS_WEB_PORT || 5173);
const serverPort = Number(process.env.BESTFORUMS_SERVER_PORT || 3000);
const lanAddress = () => {
  try {
    const candidates = Object.entries(os.networkInterfaces()).flatMap(([name, entries]) => (entries || []).map(address => ({ ...address, name })))
      .filter(address => address.family === 'IPv4' && !address.internal && !/docker|veth|virbr|br-|^lo|^tun|^tap|^wg|tailscale|zerotier/i.test(address.name));
    return (candidates.find(address => /wi-?fi|wlan|wireless|ethernet|^en|^eth/i.test(address.name)) || candidates[0])?.address;
  } catch { return null; }
};
const ip = lanAddress();
const webOrigin = process.env.BESTFORUMS_WEB_URL?.trim().replace(/\/$/, '') || (ip ? `http://${ip}:${port}` : `http://localhost:${port}`);
const serverUrl = webOrigin.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');
function browserLink() {
  const link = new URL('/', webOrigin);
  link.searchParams.set('server', serverUrl);
  return link.toString();
}
function browserQrSvg(value) {
  const code = new QRCode(-1, QRErrorCorrectLevel.M);
  code.addData(value);
  code.make();
  const margin = 4;
  const size = code.getModuleCount() + margin * 2;
  let pathData = '';
  for (let row = 0; row < code.getModuleCount(); row += 1) {
    for (let column = 0; column < code.getModuleCount(); column += 1) {
      if (code.isDark(row, column)) pathData += `M${column + margin},${row + margin}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="BestForums browser QR code"><rect width="100%" height="100%" fill="#fff"/><path d="${pathData}" fill="#000" shape-rendering="crispEdges"/></svg>`;
}
function sendBrowserQr(response, asImage) {
  const link = browserLink();
  if (asImage) {
    response.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store' });
    return response.end(browserQrSvg(link));
  }
  const safeLink = link.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Scan BestForums</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#eee;color:#111;font:16px system-ui,sans-serif;text-align:center}main{padding:24px;max-width:720px}.network-warning{margin:20px 0;padding:22px 18px;border:4px solid #8b0000;border-radius:10px;background:#ffe66d;color:#700;font-size:clamp(24px,5vw,42px);font-weight:900;line-height:1.15;box-shadow:0 5px 0 #8b0000}.network-warning span{display:block;margin-top:10px;font-size:clamp(15px,2.5vw,20px);font-weight:700;color:#222}img{display:block;width:min(82vw,420px);height:auto;margin:20px auto;background:white}a{color:#0645ad;overflow-wrap:anywhere}</style><main><h1>Open BestForums on your phone</h1><div class="network-warning" role="alert"><strong>MAKE SURE YOU ARE CONNECTED TO PERUNANET!</strong><span>Your phone must be on PerunaNet to open BestForums.</span></div><p>Then scan this QR code with your phone camera.</p><img src="/browser-qr.svg" alt="BestForums browser QR code"><p>If scanning does not work, open this address on your phone:</p><a href="${safeLink}">${safeLink}</a></main></html>`);
}

const server = http.createServer((request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (request.method === 'GET' && pathname === '/browser-qr') return sendBrowserQr(response, false);
  if (request.method === 'GET' && pathname === '/browser-qr.svg') return sendBrowserQr(response, true);
  const filePath = pathname === '/' ? '/index.html' : pathname;
  const file = path.resolve(root, `.${filePath}`);
  const isWebPage = (pathname === '/' || pathname === '/index.html') && request.headers.accept?.includes('text/html');
  const isWebAsset = pathname === '/app.js' || pathname === '/style.css' || pathname === '/config.local.js';
  if ((isWebPage || isWebAsset) && file.startsWith(root) && fs.existsSync(file) && !fs.statSync(file).isDirectory()) {
    response.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(response);
    return;
  }

  const upstream = http.request({ hostname: '127.0.0.1', port: serverPort, path: request.url, method: request.method, headers: { ...request.headers, host: `127.0.0.1:${serverPort}` } }, upstreamResponse => {
    response.writeHead(upstreamResponse.statusCode || 502, upstreamResponse.statusMessage, upstreamResponse.headers);
    upstreamResponse.pipe(response);
  });
  upstream.on('error', error => {
    if (response.headersSent) return response.destroy(error);
    response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ error: `BestForums server at 127.0.0.1:${serverPort} is unavailable. Start npm run lan-server and try again.` }));
  });
  request.pipe(upstream);
});

server.on('upgrade', (request, socket, head) => {
  const upstream = net.createConnection({ host: '127.0.0.1', port: serverPort });
  upstream.once('connect', () => {
    const headers = Object.entries(request.headers).map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : value}`).join('\r\n');
    upstream.write(`${request.method} ${request.url} HTTP/${request.httpVersion}\r\n${headers}\r\n\r\n`);
    if (head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
  socket.on('close', () => upstream.destroy());
});

server.listen(port, '0.0.0.0', () => {
  const link = browserLink();
  console.log(`BestForums browser client: ${webOrigin}`);
  console.log(`Proxying API and WebSocket traffic to localhost:${serverPort}.`);
  console.log(`For a large scannable QR page, open ${webOrigin}/browser-qr on this computer.`);
  console.log('Scan this QR with the phone camera to open the browser version (Expo is not required):');
  qr.generate(link, { small: true });
});
