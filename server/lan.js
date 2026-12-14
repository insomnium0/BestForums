const net = require('net');
const { spawn } = require('child_process');

const requestedServerPort = Number(process.env.PORT || 3000);
const children = [];
let stopping = false;

function portIsOpen(port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    socket.setTimeout(800);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(false));
  });
}

async function isBestForumsServer(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(900) });
    const result = await response.json();
    return response.ok && result.ok === true && result.auth === '/auth/login';
  } catch { return false; }
}

async function nextAvailablePort(port) {
  let candidate = port;
  while (await portIsOpen(candidate)) candidate += 1;
  return candidate;
}

function start(script, env = process.env) {
  const child = spawn(process.execPath, [script], { env, stdio: 'inherit' });
  children.push(child);
  child.once('error', error => {
    console.error(`Could not start ${script}: ${error.message}`);
    stop(1);
  });
  child.once('exit', (code, signal) => {
    if (stopping) return;
    if (code !== 0) console.error(`${script} stopped${signal ? ` (${signal})` : ` with exit code ${code}`}.`);
    stop(code || 0);
  });
  return child;
}

function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGINT');
  process.exitCode = exitCode;
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

async function main() {
  let selectedServerPort = requestedServerPort;
  while (await portIsOpen(selectedServerPort)) {
    if (await isBestForumsServer(selectedServerPort)) {
      console.log(`Reusing the BestForums server already listening on port ${selectedServerPort}.`);
      const webPort = await nextAvailablePort(Number(process.env.BESTFORUMS_WEB_PORT || 5173));
      console.log(`Starting a fresh browser client on port ${webPort} so it serves the current web files and local API-key config.`);
      start('web/server.js', {
        ...process.env,
        BESTFORUMS_SERVER_PORT: String(selectedServerPort),
        BESTFORUMS_WEB_PORT: String(webPort),
      });
      return;
    }
    selectedServerPort += 1;
    if (selectedServerPort - requestedServerPort > 100) throw new Error('No available BestForums server port was found in the next 100 ports.');
  }
  if (selectedServerPort !== requestedServerPort) console.log(`Port ${requestedServerPort} belongs to another service; starting BestForums on port ${selectedServerPort}.`);
  const serverEnv = { ...process.env, PORT: String(selectedServerPort) };
  if (!serverEnv.BESTFORUMS_LAN_URL && serverEnv.BESTFORUMS_WEB_URL) {
    const webOrigin = new URL(serverEnv.BESTFORUMS_WEB_URL);
    serverEnv.BESTFORUMS_LAN_URL = `${webOrigin.protocol === 'https:' ? 'wss:' : 'ws:'}//${webOrigin.hostname}:${selectedServerPort}`;
  }
  start('server/index.js', serverEnv);
}

main().catch(error => {
  console.error(`Could not start BestForums LAN services: ${error.message}`);
  stop(1);
});
