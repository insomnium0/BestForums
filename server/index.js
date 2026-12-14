const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const qr = require('qrcode-terminal');
const QRCode = require('qrcode-terminal/vendor/QRCode');
const QRErrorCorrectLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');
const { backup, DatabaseSync } = require('node:sqlite');
const { WebSocketServer, WebSocket } = require('ws');

const port = Number(process.env.PORT || 3000);
const host = process.env.BESTFORUMS_HOST || '0.0.0.0';
const dataFile = process.env.BESTFORUMS_DATA_FILE || path.join(__dirname, 'data.json');
const databaseFile = process.env.BESTFORUMS_DB_FILE || path.join(__dirname, 'bestforums.sqlite');
const archiveDir = process.env.BESTFORUMS_ARCHIVE_DIR || path.join(__dirname, 'archives');
const clientPostLimit = Number(process.env.BESTFORUMS_CLIENT_POST_LIMIT || 80);
const clientMessageLimit = Number(process.env.BESTFORUMS_CLIENT_MESSAGE_LIMIT || 150);
const publicOrigin = process.env.BESTFORUMS_PUBLIC_URL?.replace(/\/$/, '');

fs.mkdirSync(path.dirname(databaseFile), { recursive: true });
fs.mkdirSync(archiveDir, { recursive: true });

const db = new DatabaseSync(databaseFile, { timeout: 5000 });
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = FULL;
  PRAGMA foreign_keys = ON;
  PRAGMA max_page_count = 2147483646;
  CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;
  CREATE INDEX IF NOT EXISTS posts_created_at ON posts(created_at DESC);
  CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, payload TEXT NOT NULL, received_at INTEGER NOT NULL) STRICT;
  CREATE INDEX IF NOT EXISTS messages_received_at ON messages(received_at ASC);
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, avatar TEXT NOT NULL DEFAULT '🙂', nickname TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', bio_media TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL) STRICT;
  CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS password_reset_requests (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, requested_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending') STRICT;
`);
// Migrate servers created before profile avatars existed.
if (!db.prepare('PRAGMA table_info(users)').all().some((column) => column.name === 'avatar')) db.exec('ALTER TABLE users ADD COLUMN avatar TEXT');
if (!db.prepare('PRAGMA table_info(users)').all().some((column) => column.name === 'nickname')) db.exec("ALTER TABLE users ADD COLUMN nickname TEXT NOT NULL DEFAULT ''");
if (!db.prepare('PRAGMA table_info(users)').all().some((column) => column.name === 'bio')) db.exec("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''");
if (!db.prepare('PRAGMA table_info(users)').all().some((column) => column.name === 'bio_media')) db.exec("ALTER TABLE users ADD COLUMN bio_media TEXT NOT NULL DEFAULT ''");
db.exec("UPDATE users SET avatar = '🙂' WHERE avatar IS NULL OR avatar = ''");

const postCount = db.prepare('SELECT COUNT(*) AS count FROM posts');
const insertPost = db.prepare('INSERT OR IGNORE INTO posts (id, payload, created_at) VALUES (?, ?, ?)');
const deletePost = db.prepare('DELETE FROM posts WHERE id = ?');
const updatePost = db.prepare('UPDATE posts SET payload = ? WHERE id = ?');
const recentPosts = db.prepare('SELECT payload FROM posts ORDER BY created_at DESC LIMIT ?');
const allPosts = db.prepare('SELECT payload FROM posts ORDER BY created_at DESC');
const insertMessage = db.prepare('INSERT OR IGNORE INTO messages (id, group_id, payload, received_at) VALUES (?, ?, ?, ?)');
const recentMessages = db.prepare('SELECT payload FROM messages WHERE group_id = ? ORDER BY received_at DESC LIMIT ?');
const recentDirectMessages = db.prepare("SELECT group_id, payload FROM messages WHERE group_id LIKE 'dm:%' ORDER BY received_at DESC LIMIT ?");
const archivedMessages = db.prepare('SELECT group_id, payload, received_at FROM messages ORDER BY received_at ASC');
const findUserByName = db.prepare('SELECT id, username, password_salt, password_hash, avatar, nickname, bio, bio_media FROM users WHERE username = ?');
const insertUser = db.prepare('INSERT INTO users (id, username, password_salt, password_hash, avatar, nickname, bio, bio_media, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
const listUsers = db.prepare('SELECT id, username, avatar, nickname, bio, bio_media FROM users ORDER BY username COLLATE NOCASE');
const updateUserAvatar = db.prepare('UPDATE users SET avatar = ? WHERE id = ?');
const updateUserNickname = db.prepare('UPDATE users SET nickname = ? WHERE id = ?');
const updateUserBio = db.prepare('UPDATE users SET bio = ? WHERE id = ?');
const updateUserBioMedia = db.prepare('UPDATE users SET bio_media = ? WHERE id = ?');
const insertSession = db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)');
const findSession = db.prepare('SELECT users.id, users.username, users.avatar, users.nickname, users.bio, users.bio_media FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?');
const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
const deleteExpiredSessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
const insertPasswordResetRequest = db.prepare('INSERT INTO password_reset_requests (id, user_id, requested_at) VALUES (?, ?, ?)');

const SESSION_DAYS = Number(process.env.BESTFORUMS_SESSION_DAYS || 30);
const tokenHash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const passwordHash = (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex');
const validUsername = (username) => /^[a-zA-Z0-9_.-]{2,32}$/.test(username);
const lanAddress = () => {
  try {
    const addresses = Object.entries(os.networkInterfaces()).flatMap(([name, entries]) => (entries || []).map((address) => ({ name, ...address })))
      .filter((address) => address.family === 'IPv4' && !address.internal && !/docker|veth|virbr|br-|^lo|^tun|^tap|^wg|tailscale|zerotier/i.test(address.name));
    return addresses.find((address) => /wi-?fi|wlan|wireless|ethernet|^en|^eth/i.test(address.name))?.address || addresses[0]?.address;
  } catch (error) {
    console.error(`Could not detect a LAN address: ${error.message}`);
    return null;
  }
};
const moderatorUsername = (process.env.BESTFORUMS_MODERATOR_USER || 'insomnium').trim().toLowerCase();
const moderatorId = findUserByName.get(moderatorUsername)?.id || null;
const isModerator = (user) => Boolean(moderatorId && user?.id === moderatorId);
if (!moderatorId) console.warn(`Moderator tools are disabled: create the ${moderatorUsername} account, then restart the server.`);
const publicUser = (user) => ({ id: user.id, username: user.username, nickname: user.nickname || '', avatar: user.avatar || null, bio: user.bio || '', bioMedia: user.bio_media || '', isModerator: isModerator(user) });
const publicChatRooms = [{ id: 'lobby', name: 'Lobby' }, { id: 'homework', name: 'Homework' }, { id: 'study', name: 'Study Hall' }];
const publicChatRoomIds = new Set(publicChatRooms.map((room) => room.id));
function createSession(user) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = now + SESSION_DAYS * 24 * 60 * 60 * 1000;
  deleteExpiredSessions.run(now);
  insertSession.run(tokenHash(token), user.id, expiresAt, now);
  return { token, user: publicUser(user), expiresAt };
}
function sessionForToken(token) { return typeof token === 'string' ? findSession.get(tokenHash(token), Date.now()) : null; }
async function readJson(request, maxBytes = 16 * 1024) {
  const chunks = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > maxBytes) throw new Error('Request body is too large.'); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new Error('Invalid JSON.'); }
}
const authToken = (request) => request.headers.authorization?.replace(/^Bearer\s+/i, '');
const asTime = (value) => {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : Date.now();
};
const parseRows = (rows) => rows.map((row) => JSON.parse(row.payload));
const addPost = (post) => { if (post?.id) insertPost.run(post.id, JSON.stringify(post), asTime(post.createdAt)); };
const addMessage = (groupId, message) => {
  if (!message?.id) return;
  const receivedAt = Date.now();
  const savedMessage = { ...message, createdAt: message.createdAt || new Date(receivedAt).toISOString() };
  insertMessage.run(savedMessage.id, groupId || 'lobby', JSON.stringify(savedMessage), receivedAt);
};

// Preserve forums made with the earlier JSON-only LAN server on first upgrade.
if (postCount.get().count === 0 && fs.existsSync(dataFile)) {
  try {
    const legacy = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    db.exec('BEGIN');
    (legacy.posts || []).forEach(addPost);
    (legacy.groups || []).forEach((group) => (group.messages || []).forEach((message) => addMessage(group.id, message)));
    db.exec('COMMIT');
    console.log(`Imported ${legacy.posts?.length || 0} legacy posts from ${dataFile}`);
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    console.error(`Could not import legacy data.json: ${error.message}`);
  }
}

const getPost = (postId) => {
  const row = db.prepare('SELECT payload FROM posts WHERE id = ?').get(postId);
  return row ? JSON.parse(row.payload) : null;
};
const directGroupIdsFor = (userId) => {
  const groups = new Map();
  for (const row of recentDirectMessages.all(clientMessageLimit * 10)) {
    const [, first, second] = row.group_id.split(':');
    if (first !== userId && second !== userId) continue;
    const messages = groups.get(row.group_id) || [];
    if (messages.length < clientMessageLimit) messages.push(JSON.parse(row.payload));
    groups.set(row.group_id, messages);
  }
  return [...groups].map(([groupId, messages]) => ({ id: groupId, name: 'Direct message', messages: messages.reverse() }));
};
const clientState = (user) => ({
  posts: parseRows(recentPosts.all(clientPostLimit)).map((post) => post.anonymous && post.authorId !== user.id ? { ...post, authorId: null } : post),
  groups: [...publicChatRooms.map((room) => ({ ...room, messages: parseRows(recentMessages.all(room.id, clientMessageLimit)).reverse() })), ...directGroupIdsFor(user.id)],
});
const safeStamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const archiveBaseName = (reason) => `bestforums-${safeStamp()}-${reason.replace(/[^a-z0-9-]/gi, '-')}`;
async function createArchive(reason = 'manual') {
  const baseName = archiveBaseName(reason);
  const databasePath = path.join(archiveDir, `${baseName}.sqlite`);
  const chatPath = path.join(archiveDir, `${baseName}.chat.json`);
  await backup(db, databasePath, { rate: 100 });
  const conversations = archivedMessages.all().reduce((groups, row) => {
    const messages = groups[row.group_id] || (groups[row.group_id] = []);
    messages.push({ ...JSON.parse(row.payload), receivedAt: new Date(row.received_at).toISOString() });
    return groups;
  }, {});
  await fs.promises.writeFile(chatPath, `${JSON.stringify({ format: 'bestforums-chat-archive/v1', createdAt: new Date().toISOString(), conversations }, null, 2)}\n`, 'utf8');
  return { databasePath, chatPath };
}
const archiveList = () => fs.readdirSync(archiveDir)
  .filter((name) => name.endsWith('.sqlite'))
  .map((name) => ({ name, bytes: fs.statSync(path.join(archiveDir, name)).size, createdAt: fs.statSync(path.join(archiveDir, name)).mtime.toISOString() }))
  .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
const sendJson = (response, status, data) => {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
  response.end(JSON.stringify(data));
};
const webFiles = new Map([
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/config.local.js', ['config.local.js', 'text/javascript; charset=utf-8']],
]);
function sendWebFile(response, pathname) {
  const file = webFiles.get(pathname);
  if (!file) return false;
  const [name, contentType] = file;
  const filePath = path.join(__dirname, '..', 'web', name);
  if (name === 'config.local.js' && !fs.existsSync(filePath)) {
    response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
    response.end('window.BESTFORUMS_KLIPY_APP_KEY = "";');
    return true;
  }
  response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
  fs.createReadStream(filePath).pipe(response);
  return true;
}

function browserLink() {
  const address = lanAddress();
  const serverUrl = process.env.BESTFORUMS_LAN_URL?.trim().replace(/\/$/, '') || (address ? `ws://${address}:${port}` : `ws://YOUR_COMPUTER_IP:${port}`);
  const webOrigin = process.env.BESTFORUMS_WEB_URL?.trim().replace(/\/$/, '') || publicOrigin || (address ? `http://${address}:${port}` : `http://YOUR_COMPUTER_IP:${port}`);
  const browserServerUrl = publicOrigin || process.env.BESTFORUMS_WEB_URL ? webOrigin.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:') : serverUrl;
  const link = new URL('/', webOrigin);
  link.searchParams.set('server', browserServerUrl);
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

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (request.method === 'GET' && url.pathname === '/browser-qr') return sendBrowserQr(response, false);
  if (request.method === 'GET' && url.pathname === '/browser-qr.svg') return sendBrowserQr(response, true);
  if (request.method === 'OPTIONS') return sendJson(response, 204, {});
  if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html') && request.headers.accept?.includes('text/html')) return sendWebFile(response, '/index.html');
  if (request.method === 'GET' && sendWebFile(response, url.pathname)) return;
  if (request.method === 'POST' && url.pathname === '/auth/register') {
    try {
      const { username, password } = await readJson(request);
      const cleanName = String(username || '').trim();
      if (!validUsername(cleanName)) return sendJson(response, 400, { error: 'Username must be 2–32 characters: letters, numbers, dot, underscore, or hyphen.' });
      if (typeof password !== 'string' || password.length < 8) return sendJson(response, 400, { error: 'Password must contain at least 8 characters.' });
      if (findUserByName.get(cleanName)) return sendJson(response, 409, { error: 'That username is already taken.' });
      const user = { id: crypto.randomUUID(), username: cleanName, avatar: '', nickname: '', bio: '', bio_media: '' };
      const salt = crypto.randomBytes(16).toString('hex');
      insertUser.run(user.id, user.username, salt, passwordHash(password, salt), user.avatar, user.nickname, user.bio, user.bio_media, Date.now());
      return sendJson(response, 201, createSession(user));
    } catch (error) { return sendJson(response, 400, { error: error.message || 'Could not create account.' }); }
  }
  if (request.method === 'POST' && url.pathname === '/auth/login') {
    try {
      const { username, password } = await readJson(request);
      const user = findUserByName.get(String(username || '').trim());
      if (!user) return sendJson(response, 404, { error: 'No account exists with that username. Create an account first.' });
      const submitted = typeof password === 'string' && user ? Buffer.from(passwordHash(password, user.password_salt), 'hex') : null;
      const stored = user ? Buffer.from(user.password_hash, 'hex') : null;
      if (!submitted || !stored || submitted.length !== stored.length || !crypto.timingSafeEqual(submitted, stored)) return sendJson(response, 401, { error: 'Incorrect username or password.' });
      return sendJson(response, 200, createSession(user));
    } catch (error) { return sendJson(response, 400, { error: error.message || 'Could not sign in.' }); }
  }
  if (request.method === 'POST' && url.pathname === '/auth/password-reset-request') {
    try {
      const { username } = await readJson(request);
      const user = findUserByName.get(String(username || '').trim());
      if (user) insertPasswordResetRequest.run(crypto.randomUUID(), user.id, Date.now());
      return sendJson(response, 202, { message: 'If that account exists, its reset request is now waiting for the Insomnium moderator. A username alone cannot reset a password.' });
    } catch (error) { return sendJson(response, 400, { error: error.message || 'Could not submit the reset request.' }); }
  }
  if (request.method === 'POST' && url.pathname === '/auth/logout') {
    const token = authToken(request); if (token) deleteSession.run(tokenHash(token)); return sendJson(response, 204, {});
  }
  if (request.method === 'GET' && url.pathname === '/auth/me') {
    const user = sessionForToken(authToken(request)); return user ? sendJson(response, 200, { user: publicUser(user) }) : sendJson(response, 401, { error: 'Sign in required.' });
  }
  if (request.method === 'GET' && url.pathname === '/admin/password-reset-requests') {
    const moderator = sessionForToken(authToken(request));
    if (!moderator || !isModerator(moderator)) return sendJson(response, 403, { error: 'Insomnium moderator access is required.' });
    return sendJson(response, 200, { requests: db.prepare("SELECT password_reset_requests.id, users.username, users.nickname, password_reset_requests.requested_at AS requestedAt FROM password_reset_requests JOIN users ON users.id = password_reset_requests.user_id WHERE password_reset_requests.status = 'pending' ORDER BY password_reset_requests.requested_at ASC").all() });
  }
  if (request.method === 'POST' && url.pathname === '/admin/password-reset') {
    const moderator = sessionForToken(authToken(request));
    if (!moderator || !isModerator(moderator)) return sendJson(response, 403, { error: 'Insomnium moderator access is required.' });
    try {
      const { requestId, newPassword } = await readJson(request);
      if (typeof newPassword !== 'string' || newPassword.length < 8) return sendJson(response, 400, { error: 'The new password must contain at least 8 characters.' });
      const resetRequest = db.prepare("SELECT id, user_id FROM password_reset_requests WHERE id = ? AND status = 'pending'").get(String(requestId || ''));
      if (!resetRequest) return sendJson(response, 404, { error: 'That password reset request is no longer pending.' });
      const salt = crypto.randomBytes(16).toString('hex');
      db.prepare('UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?').run(salt, passwordHash(newPassword, salt), resetRequest.user_id);
      db.prepare("UPDATE password_reset_requests SET status = 'completed' WHERE id = ?").run(resetRequest.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(resetRequest.user_id);
      return sendJson(response, 200, { ok: true });
    } catch (error) { return sendJson(response, 400, { error: error.message || 'Could not reset that password.' }); }
  }
  if (request.method === 'POST' && url.pathname === '/auth/profile') {
    const user = sessionForToken(authToken(request));
    if (!user) return sendJson(response, 401, { error: 'Sign in required.' });
    try {
      const body = await readJson(request, 700 * 1024);
      if (Object.hasOwn(body, 'avatar')) {
        const cleanAvatar = String(body.avatar || '').trim();
        if (!/^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(cleanAvatar) || cleanAvatar.length > 680000) return sendJson(response, 400, { error: 'Choose a JPG, PNG, or WebP profile picture under 500 KB.' });
        updateUserAvatar.run(cleanAvatar, user.id);
        user.avatar = cleanAvatar;
      }
      if (Object.hasOwn(body, 'nickname')) {
        const nickname = String(body.nickname || '').trim();
        if (nickname.length > 32 || /[\r\n\t]/.test(nickname)) return sendJson(response, 400, { error: 'Display nicknames must be 32 characters or fewer and fit on one line.' });
        updateUserNickname.run(nickname, user.id);
        user.nickname = nickname;
      }
      if (Object.hasOwn(body, 'bio')) {
        const bio = String(body.bio || '').trim();
        if (bio.length > 500) return sendJson(response, 400, { error: 'Bios must be 500 characters or fewer.' });
        updateUserBio.run(bio, user.id);
        user.bio = bio;
      }
      if (Object.hasOwn(body, 'bioMedia')) {
        const bioMedia = String(body.bioMedia || '').trim();
        const embeddedImage = /^data:image\/(jpeg|png|webp|gif);base64,[a-z0-9+/=]+$/i.test(bioMedia) && bioMedia.length <= 680000;
        let remoteImage = false;
        try { remoteImage = new URL(bioMedia).protocol === 'https:' && bioMedia.length <= 2048; } catch {}
        if (bioMedia && !embeddedImage && !remoteImage) return sendJson(response, 400, { error: 'Choose a JPG, PNG, WebP, or GIF under 500 KB, or a secure HTTPS image URL.' });
        updateUserBioMedia.run(bioMedia, user.id);
        user.bio_media = bioMedia;
      }
      if (!Object.hasOwn(body, 'avatar') && !Object.hasOwn(body, 'nickname') && !Object.hasOwn(body, 'bio') && !Object.hasOwn(body, 'bioMedia')) return sendJson(response, 400, { error: 'Provide at least one profile field to update.' });
      wss.clients.forEach((client) => { if (client.user?.id === user.id) client.user = { ...client.user, avatar: user.avatar, nickname: user.nickname, bio: user.bio, bio_media: user.bio_media }; });
      broadcastUsers();
      return sendJson(response, 200, { user: publicUser(user) });
    } catch (error) { return sendJson(response, 400, { error: error.message || 'Could not update profile.' }); }
  }
  if (request.method === 'GET' && url.pathname === '/users') {
    const user = sessionForToken(authToken(request));
    if (!user) return sendJson(response, 401, { error: 'Sign in required.' });
    return sendJson(response, 200, { users: listUsers.all().filter((person) => person.id !== user.id).map(publicUser) });
  }
  const userPostsMatch = request.method === 'GET' && url.pathname.match(/^\/users\/([^/]+)\/posts$/);
  if (userPostsMatch) {
    const viewer = sessionForToken(authToken(request));
    if (!viewer) return sendJson(response, 401, { error: 'Sign in required.' });
    const authorId = decodeURIComponent(userPostsMatch[1]);
    if (!db.prepare('SELECT id FROM users WHERE id = ?').get(authorId)) return sendJson(response, 404, { error: 'User not found.' });
    const posts = allPosts.all().map((row) => JSON.parse(row.payload))
      .filter((post) => post.authorId === authorId && (!post.anonymous || viewer.id === authorId));
    return sendJson(response, 200, { posts });
  }
  if (request.method === 'GET' && url.pathname === '/') return sendJson(response, 200, { ok: true, clients: [...wss.clients].filter((client) => client.user).length, totalPosts: postCount.get().count, auth: '/auth/login', archives: '/archives' });
  if (request.method === 'GET' && url.pathname === '/archives') { if (!sessionForToken(authToken(request))) return sendJson(response, 401, { error: 'Sign in required.' }); return sendJson(response, 200, { archives: archiveList() }); }
  if (request.method === 'POST' && url.pathname === '/archives') {
    if (!sessionForToken(authToken(request))) return sendJson(response, 401, { error: 'Sign in required.' });
    try {
      const archive = await createArchive('manual');
      const databaseName = path.basename(archive.databasePath);
      const chatName = path.basename(archive.chatPath);
      const origin = publicOrigin || url.origin;
      return sendJson(response, 201, { database: { name: databaseName, downloadUrl: `${origin}/archives/${encodeURIComponent(databaseName)}` }, chat: { name: chatName, downloadUrl: `${origin}/archives/${encodeURIComponent(chatName)}` } });
    } catch (error) { return sendJson(response, 500, { error: `Archive failed: ${error.message}` }); }
  }
  if (request.method === 'GET' && url.pathname.startsWith('/archives/')) {
    if (!sessionForToken(authToken(request))) return sendJson(response, 401, { error: 'Sign in required.' });
    const name = path.basename(decodeURIComponent(url.pathname.slice('/archives/'.length)));
    const file = path.join(archiveDir, name);
    const isDatabase = name.endsWith('.sqlite');
    const isChatTranscript = name.endsWith('.chat.json');
    if (name !== path.basename(name) || (!isDatabase && !isChatTranscript) || !fs.existsSync(file)) return sendJson(response, 404, { error: 'Archive not found' });
    response.writeHead(200, { 'Content-Type': isDatabase ? 'application/vnd.sqlite3' : 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Content-Length': fs.statSync(file).size });
    return fs.createReadStream(file).pipe(response);
  }
  return sendJson(response, 404, { error: 'Not found' });
});

const wss = new WebSocketServer({ server });
const stateMessage = (socket) => JSON.stringify({ type: 'state', state: clientState(socket.user), clients: [...wss.clients].filter((client) => client.user).length, totalPosts: postCount.get().count, clientPostLimit, clientMessageLimit });
const broadcast = () => {
  wss.clients.forEach((client) => { if (client.user && client.readyState === WebSocket.OPEN) client.send(stateMessage(client)); });
};
function broadcastUsers() {
  wss.clients.forEach((client) => {
    if (!client.user || client.readyState !== WebSocket.OPEN) return;
    const users = listUsers.all().filter((person) => person.id !== client.user.id).map(publicUser);
    client.send(JSON.stringify({ type: 'users', users }));
  });
}

wss.on('connection', (socket) => {
  socket.user = null;
  socket.send(JSON.stringify({ type: 'auth-required' }));
  socket.on('message', async (raw) => {
    let message; try { message = JSON.parse(raw); } catch { return; }
    try {
      if (message.type === 'auth') {
        const user = sessionForToken(message.token);
        if (!user) { socket.send(JSON.stringify({ type: 'auth-error', message: 'Your session has expired. Sign in again.' })); return; }
        socket.user = user;
        socket.send(JSON.stringify({ type: 'auth', user: publicUser(user) }));
        socket.send(stateMessage(socket));
        broadcast();
        return;
      }
      if (!socket.user) { socket.send(JSON.stringify({ type: 'auth-error', message: 'Sign in before using the forum.' })); return; }
      if (message.type === 'import' && postCount.get().count === 0) {
        db.exec('BEGIN');
        (message.posts || []).forEach(addPost);
        db.exec('COMMIT');
      }
      if (message.type === 'post' && message.post) { const anonymous = Boolean(message.post.anonymous); addPost({ ...message.post, isPinned: false, author: anonymous ? 'Anonymous' : socket.user.nickname || socket.user.username, authorUsername: anonymous ? null : socket.user.username, authorNickname: anonymous ? null : socket.user.nickname || '', authorId: socket.user.id, avatar: anonymous ? null : socket.user.avatar || null, anonymous }); }
      if (message.type === 'update' && message.post?.id) { const existing = getPost(message.post.id); if (existing?.authorId === socket.user.id) updatePost.run(JSON.stringify({ ...message.post, isPinned: Boolean(existing.isPinned), author: existing.author, authorId: existing.authorId }), message.post.id); }
      if (message.type === 'pin' && message.id) { const existing = getPost(message.id); if (existing && (existing.authorId === socket.user.id || isModerator(socket.user))) updatePost.run(JSON.stringify({ ...existing, isPinned: Boolean(message.isPinned) }), existing.id); }
      if (message.type === 'comment' && message.postId && message.comment?.id) { const post = getPost(message.postId); if (post) { const comment = { ...message.comment, author: socket.user.nickname || socket.user.username, authorUsername: socket.user.username, authorNickname: socket.user.nickname || '', authorId: socket.user.id, avatar: socket.user.avatar || null, createdAt: message.comment.createdAt || new Date().toISOString() }; updatePost.run(JSON.stringify({ ...post, comments: [...(post.comments || []), comment] }), post.id); } }
      if (message.type === 'delete' && message.id) { const existing = getPost(message.id); if (existing && (existing.authorId === socket.user.id || isModerator(socket.user))) deletePost.run(message.id); }
      if (message.type === 'reaction' && message.id && ['up', 'down'].includes(message.reaction)) {
        const post = getPost(message.id);
        if (post) {
          const votes = { up: [...(post.votes?.up || [])], down: [...(post.votes?.down || [])] };
          for (const type of ['up', 'down']) votes[type] = votes[type].filter((userId) => userId !== socket.user.id);
          if (!post.votes?.[message.reaction]?.includes(socket.user.id)) votes[message.reaction].push(socket.user.id);
          updatePost.run(JSON.stringify({ ...post, votes }), post.id);
        }
      }
      if (message.type === 'delete-vote' && message.id) {
        const post = getPost(message.id);
        if (post && post.authorId !== socket.user.id) {
          const deleteVotes = [...new Set(post.deleteVotes || [])];
          if (!deleteVotes.includes(socket.user.id)) deleteVotes.push(socket.user.id);
          if (deleteVotes.length >= 4) deletePost.run(post.id);
          else updatePost.run(JSON.stringify({ ...post, deleteVotes }), post.id);
        }
      }
      if (message.type === 'vote' && message.id && Array.isArray(message.voters)) {
        const post = getPost(message.id);
        if (post) updatePost.run(JSON.stringify({ ...post, voters: message.voters }), post.id);
      }
      if (message.type === 'chat' && message.message) {
        const groupId = String(message.groupId || 'lobby');
        const directParts = groupId.split(':');
        const isDirectMessage = directParts.length === 3 && directParts[0] === 'dm' && directParts.includes(socket.user.id) && directParts[1] !== directParts[2];
        if (publicChatRoomIds.has(groupId) || isDirectMessage) addMessage(groupId, { ...message.message, author: socket.user.nickname || socket.user.username, authorUsername: socket.user.username, authorNickname: socket.user.nickname || '', authorId: socket.user.id, avatar: socket.user.avatar || null });
      }
      broadcast();
    } catch (error) {
      console.error(`LAN message failed: ${error.message}`);
      try { socket.send(JSON.stringify({ type: 'error', message: 'The server could not save that change.' })); } catch {}
    }
  });
  socket.on('close', broadcast);
});

server.listen(port, host, async () => {
  const localAddress = lanAddress();
  const serverUrl = process.env.BESTFORUMS_LAN_URL?.trim().replace(/\/$/, '') || (localAddress ? `ws://${localAddress}:${port}` : `ws://YOUR_COMPUTER_IP:${port}`);
  const browserUrl = browserLink();
  console.log(`BestForums server: ${serverUrl} (LAN) or place a TLS proxy in front for wss:// Internet access`);
  console.log(`BROWSER VERSION — scan this QR with your phone camera: ${browserUrl}`);
  qr.generate(browserUrl, { small: true });
  console.log(`For a large on-screen QR, open http://localhost:${port}/browser-qr on this computer.`);
  console.log('MOBILE APP — scan this QR inside BestForums to add the server:');
  qr.generate(`bestforums://connect?server=${encodeURIComponent(serverUrl)}`, { small: true });
  console.log(`Database: ${databaseFile}`);
  console.log(`Archives: http://YOUR_COMPUTER_IP:${port}/archives`);
  try { await createArchive('startup'); } catch (error) { console.error(`Startup archive failed: ${error.message}`); }
});

const dailyArchive = setInterval(() => { createArchive('daily').catch((error) => console.error(`Daily archive failed: ${error.message}`)); }, 24 * 60 * 60 * 1000);
dailyArchive.unref();
let closing = false;
async function closeServer() {
  if (closing) return;
  closing = true;
  try { await createArchive('shutdown'); } catch (error) { console.error(`Shutdown archive failed: ${error.message}`); }
  db.close();
  server.close(() => process.exit(0));
}
process.on('SIGINT', closeServer);
process.on('SIGTERM', closeServer);
