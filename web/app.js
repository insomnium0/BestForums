const storageKey = 'bestforums-web-v1';
const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
const state = { serverUrl: saved.serverUrl || '', token: saved.token || '', me: saved.me || null, page: 'home', users: [], posts: [], lobby: [], dms: {}, selectedDm: null, socket: null, connected: false, notice: '', noticeType: '', commentPostId: null, replyTo: null };
const app = document.querySelector('#app');
const dialog = document.querySelector('#media-dialog');
const largeMedia = document.querySelector('#large-media');
const qrDialog = document.querySelector('#qr-dialog');
const qrVideo = document.querySelector('#qr-video');
const $ = (selector, root = document) => root.querySelector(selector);
const escape = (value = '') => String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
const id = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const httpUrl = url => url.trim().replace(/^ws:/, 'http:').replace(/^wss:/, 'https:').replace(/\/$/, '');
const wsUrl = url => url.trim().replace(/^http/, 'ws').replace(/\/$/, '');
const groupId = (a, b) => `dm:${[a, b].sort().join(':')}`;
const stamp = date => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(date));
const remember = () => localStorage.setItem(storageKey, JSON.stringify({ serverUrl: state.serverUrl, token: state.token, me: state.me }));
const notice = (message, type = '') => { state.notice = message; state.noticeType = type; };
const avatar = (person, size = '') => person?.avatar?.startsWith('data:image/') ? `<img class="avatar ${size}" src="${person.avatar}" alt="${escape(person.username || person.name)} profile picture">` : `<span class="avatar fallback ${size}" aria-label="Default profile picture">●</span>`;

async function request(path, options = {}, timeout = 7000) {
  if (!state.serverUrl) throw new Error('Scan or enter the BestForums server address first.');
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(`${httpUrl(state.serverUrl)}${path}`, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}), ...options.headers }, signal: controller.signal });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Server returned ${response.status}.`);
    return result;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The server did not respond. Check Wi-Fi and make sure npm run lan-server is running.');
    if (error instanceof TypeError || /failed to fetch|network request failed/i.test(error.message || '')) throw new Error('This browser cannot reach that server. Put the computer and device on the same Wi-Fi, then scan the QR from npm run lan-server.');
    throw error;
  } finally { clearTimeout(timer); }
}

function renderNotice() { return state.notice ? `<div class="notice ${state.noticeType}">${escape(state.notice)}</div>` : ''; }
function renderAuth() {
  app.innerHTML = `<main class="auth-shell"><section class="auth"><div class="title">BESTFORUMS WEB SIGN-IN</div><h1>Sign in to your account</h1><p class="muted">Use the same BestForums server and account as the mobile app. Your server address is saved only in this browser.</p>${renderNotice()}<form id="auth-form" class="stack"><label class="field">BESTFORUMS SERVER ADDRESS <input id="server-url" value="${escape(state.serverUrl)}" autocomplete="url" placeholder="ws://192.168.1.10:3000" required></label><button type="button" data-scan-qr>SCAN SERVER QR</button><button type="button" id="test-server">TEST SERVER CONNECTION</button><label class="field">USERNAME <input id="username" autocomplete="username" minlength="2" maxlength="32" required></label><label class="field">PASSWORD <input id="password" type="password" autocomplete="current-password" minlength="8" required></label><button class="primary" type="submit">SIGN IN</button><button type="button" id="switch-auth">CREATE A NEW ACCOUNT</button></form><p class="hint">If camera QR scanning is unavailable in this browser, paste the address printed above the QR.</p></section></main>`;
  let register = false;
  $('#switch-auth').onclick = () => { register = !register; $('#switch-auth').textContent = register ? 'I ALREADY HAVE AN ACCOUNT' : 'CREATE A NEW ACCOUNT'; $('button[type="submit"]').textContent = register ? 'CREATE ACCOUNT' : 'SIGN IN'; $('#password').autocomplete = register ? 'new-password' : 'current-password'; };
  $('#test-server').onclick = async () => { state.serverUrl = $('#server-url').value.trim(); try { const result = await request('/', {}, 4000); if (!result.ok) throw new Error('This is not a BestForums server.'); remember(); notice('Server reached successfully.', 'success'); } catch (error) { notice(error.message, 'error'); } renderAuth(); };
  $('#auth-form').onsubmit = async event => { event.preventDefault(); state.serverUrl = $('#server-url').value.trim(); try { const result = await request(`/auth/${register ? 'register' : 'login'}`, { method: 'POST', body: JSON.stringify({ username: $('#username').value.trim(), password: $('#password').value }) }); state.token = result.token; state.me = { ...result.user, name: result.user.username }; remember(); notice(''); await loadInitial(); render(); } catch (error) { notice(error.message, 'error'); renderAuth(); } };
  $('[data-scan-qr]').onclick = startQrScanner;
}

async function loadInitial() { const data = await Promise.all([request('/users'), request('/auth/me')]); state.users = data[0].users || []; state.me = { ...data[1].user, name: data[1].user.username }; remember(); connect(); }
function connect() {
  state.socket?.close(); state.connected = false;
  try { state.socket = new WebSocket(wsUrl(state.serverUrl)); } catch { notice('The saved server address is invalid.', 'error'); render(); return; }
  state.socket.onopen = () => state.socket.send(JSON.stringify({ type: 'auth', token: state.token }));
  state.socket.onerror = () => { state.connected = false; notice('Live connection failed. Check your Wi-Fi and server.', 'error'); render(); };
  state.socket.onclose = () => { state.connected = false; render(); };
  state.socket.onmessage = event => { try { const message = JSON.parse(event.data); if (message.type === 'auth') { state.connected = true; notice(''); render(); } if (message.type === 'auth-error') { logout('Your session expired. Sign in again.'); } if (message.type === 'state') { state.posts = message.state.posts || []; const groups = message.state.groups || []; state.lobby = groups.find(group => group.id === 'lobby')?.messages || []; state.dms = Object.fromEntries(groups.filter(group => group.id.startsWith('dm:')).map(group => [group.id, group.messages || []])); render(); } if (message.type === 'error') { notice(message.message, 'error'); render(); } } catch {} };
}
function send(message) { if (state.socket?.readyState !== WebSocket.OPEN) { notice('Connect to the server first.', 'error'); render(); return false; } state.socket.send(JSON.stringify(message)); return true; }
function logout(message = '') { state.socket?.close(); Object.assign(state, { token: '', me: null, users: [], posts: [], lobby: [], dms: {}, selectedDm: null, connected: false }); remember(); notice(message, message ? 'error' : ''); renderAuth(); }

function nav() { const items = [['home', '⌂', 'Home'], ['dms', '✉', 'Direct Messages'], ['local', '⌁', 'Local Communities'], ['global', '◎', 'Global Communities'], ['profile', '●', 'Profile']]; return `<aside class="sidebar"><div class="title">BESTFORUMS WEB</div><div class="user-card">${avatar(state.me)}<span>${escape(state.me.username || state.me.name)}</span></div><nav class="nav">${items.map(([key, icon, label]) => `<button class="${state.page === key ? 'active' : ''}" data-page="${key}"><span>${icon}</span><span>${label}</span>${key === 'dms' && unreadCount() ? `<b class="badge">${unreadCount()}</b>` : ''}</button>`).join('')}</nav></aside>`; }
function unreadCount() { return 0; }
function render() { if (!state.me) return renderAuth(); app.innerHTML = `<main class="app">${nav()}<section class="main">${page()}</section></main>`; document.querySelectorAll('[data-page]').forEach(button => button.onclick = () => { state.page = button.dataset.page; render(); }); bindPage(); }
function page() { if (state.page === 'dms') return dmsPage(); if (state.page === 'local') return localPage(); if (state.page === 'global') return globalPage(); if (state.page === 'profile') return profilePage(); return homePage(); }

function homePage() { return `<div class="title">HOME · FORUM FEED</div><div class="page page-pad"><section class="card"><strong>CREATE POST</strong><textarea id="post-body" placeholder="Share something with the forum…"></textarea><input id="post-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif"><div class="actions"><button id="post-location">ADD PRECISE LOCATION</button><button class="primary" id="publish-post">PUBLISH POST</button></div><p id="location-status" class="hint"></p></section>${state.posts.length ? state.posts.map(postCard).join('') : '<p class="muted">No posts yet. Connect to the server and publish the first one.</p>'}</div>`; }
function postCard(post) { const comments = post.comments || []; return `<article class="post" data-post="${escape(post.id)}"><header><div><strong>${escape(post.author)}</strong><time>${stamp(post.createdAt)}${post.editedAt ? ' · edited' : ''}</time></div>${post.authorId === state.me.id ? `<div class="post-actions"><button class="link" data-edit-post="${escape(post.id)}">EDIT</button><button class="link" data-delete-post="${escape(post.id)}">DELETE</button></div>` : ''}</header><p>${escape(post.body)}</p>${media(post.media)}${post.location ? `<p class="hint">📍 ${escape(post.location.name || 'Attached location')}</p>` : ''}<div class="post-actions"><strong>COMMENTS · ${comments.length}</strong><button class="link" data-reply-post="${escape(post.id)}">REPLY</button></div>${comments.map(commentCard).join('')}${state.commentPostId === post.id ? commentComposer(post) : ''}</article>`; }
function media(url) { return url ? `<img class="attachment" src="${escape(url)}" data-media="${escape(url)}" alt="Attached image; select to enlarge">` : ''; }
function commentCard(comment) { return `<div class="comment ${comment.replyTo ? 'reply' : ''}"><header><strong>${escape(comment.author)}${comment.replyName ? ` → ${escape(comment.replyName)}` : ''}</strong><button class="link" data-reply-comment="${escape(comment.id)}" data-reply-name="${escape(comment.author)}">REPLY</button></header><p>${escape(comment.text)}</p>${media(comment.media)}</div>`; }
function commentComposer(post) { return `<div class="comment-composer"><strong>${state.replyTo ? `Replying to ${escape(state.replyTo.author)}` : 'Add a comment'}</strong><textarea id="comment-text" placeholder="Write a reply…"></textarea><input id="comment-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif"><div class="actions"><button class="primary" data-save-comment="${escape(post.id)}">POST REPLY</button><button data-cancel-comment>CANCEL</button></div></div>`; }

function localPage() { return `<div class="split"><section class="list-pane"><div class="title">LOCAL COMMUNITIES</div><div class="connection"><strong>${state.connected ? 'SERVER CONNECTED' : 'NOT CONNECTED'}</strong>${state.connected ? 'People on this BestForums server can use the Lobby.' : 'Connect after signing in to use the live LAN Lobby.'}</div><div class="page-pad"><label class="field">SERVER ADDRESS <input id="local-server" value="${escape(state.serverUrl)}"></label><button data-scan-qr>SCAN SERVER QR</button><button id="save-server">SAVE / TEST SERVER</button><button class="primary" id="toggle-connection">${state.connected ? 'DISCONNECT' : 'CONNECT TO SERVER'}</button><p class="hint">The server QR from <code>npm run lan-server</code> contains this address. All users must use the same server.</p></div></section>${messagePane('# lobby', 'Live LAN chat', state.lobby, 'lobby')}</div>`; }
function dmsPage() { const selected = state.users.find(user => user.id === state.selectedDm); const messages = selected ? (state.dms[groupId(state.me.id, selected.id)] || []) : []; return `<div class="split"><section class="list-pane"><div class="title">DIRECT MESSAGES</div>${state.users.map(user => `<button class="list-item ${user.id === state.selectedDm ? 'active' : ''}" data-dm="${escape(user.id)}">${avatar(user)}<span><strong>${escape(user.username)}</strong><small>Private server-saved message</small></span></button>`).join('') || '<p class="hint page-pad">No other registered users yet.</p>'}</section>${selected ? messagePane(selected.username, 'Private direct message', messages, 'dm') : '<section class="active-pane"><div class="title">DIRECT MESSAGES</div><div class="page-pad"><strong>Choose a person</strong><p class="muted">Select a registered user to open a private conversation.</p></div></section>'}</div>`; }
function messagePane(title, subtitle, messages, kind) { return `<section class="active-pane"><div class="title">${escape(title).toUpperCase()}</div><p class="connection">${escape(subtitle)} · ${state.connected ? 'connected' : 'offline'}</p><div class="messages">${messages.map(message => `<article class="message"><strong>${escape(message.author)}</strong><time>${stamp(message.createdAt)}</time><p>${escape(message.text)}</p></article>`).join('') || '<p class="muted">No messages yet.</p>'}</div><form class="composer" data-message-form="${kind}"><input required maxlength="4000" placeholder="Write a message…"><button class="primary">SEND</button></form></section>`; }
function globalPage() { return `<div class="title">GLOBAL COMMUNITIES</div><div class="page page-pad"><section class="card"><strong>GLOBAL SPACES</strong><p class="muted">These community shortcuts are visible separately from your LAN Lobby. Global hosting requires an Internet-reachable secure server.</p></section><div class="layout-cards">${['Makers & Builds', 'Game Night', 'Music Exchange', 'Study Hall'].map(name => `<section class="card"><strong>${name}</strong><p class="muted">Community browsing placeholder. Local forum posts are available on Home.</p><button>JOIN COMMUNITY</button></section>`).join('')}</div></div>`; }
function profilePage() { return `<div class="title">PROFILE SETTINGS</div><div class="page page-pad"><section class="card"><div class="profile-top">${avatar(state.me)}<strong>${escape(state.me.username || state.me.name)}</strong></div><p class="muted">Your profile picture is stored on the BestForums server and appears beside your name.</p><input id="avatar-file" type="file" accept="image/jpeg,image/png,image/webp"><div class="actions"><button id="save-avatar">SAVE PROFILE PICTURE</button><button id="logout">LOG OUT</button></div></section></div>`; }

function bindPage() {
  document.querySelectorAll('[data-media]').forEach(image => image.onclick = () => { largeMedia.src = image.dataset.media; dialog.showModal(); });
  $('[data-close-media]', dialog).onclick = () => dialog.close();
  document.querySelectorAll('[data-scan-qr]').forEach(button => button.onclick = startQrScanner);
  if (state.page === 'home') bindHome();
  if (state.page === 'local') bindLocal();
  if (state.page === 'dms') bindDms();
  if (state.page === 'profile') bindProfile();
}
async function imageValue(input, max = 1500000) { const file = input?.files?.[0]; if (!file) return null; if (file.size > max) throw new Error('Choose a smaller image so it can be shared reliably.'); return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Could not read that image.')); reader.readAsDataURL(file); }); }
function bindHome() {
  let location = null;
  $('#post-location').onclick = () => navigator.geolocation?.getCurrentPosition(position => { location = { lat: position.coords.latitude, lng: position.coords.longitude, name: `${position.coords.latitude.toFixed(5)}, ${position.coords.longitude.toFixed(5)}` }; $('#location-status').textContent = `📍 Location added: ${location.name}`; }, () => { $('#location-status').textContent = 'Could not get location. Allow location access and try again.'; }, { enableHighAccuracy: true }) || ($('#location-status').textContent = 'This browser does not support location.');
  $('#publish-post').onclick = async () => { try { const body = $('#post-body').value.trim(); const mediaValue = await imageValue($('#post-file')); if (!body && !mediaValue) return; if (!send({ type: 'post', post: { id: id(), body, media: mediaValue, location, createdAt: new Date().toISOString(), comments: [] } })) return; $('#post-body').value = ''; } catch (error) { notice(error.message, 'error'); render(); } };
  document.querySelectorAll('[data-reply-post]').forEach(button => button.onclick = () => { state.commentPostId = button.dataset.replyPost; state.replyTo = null; render(); });
  document.querySelectorAll('[data-reply-comment]').forEach(button => button.onclick = () => { state.commentPostId = button.closest('[data-post]').dataset.post; state.replyTo = { commentId: button.dataset.replyComment, author: button.dataset.replyName }; render(); });
  document.querySelectorAll('[data-cancel-comment]').forEach(button => button.onclick = () => { state.commentPostId = null; state.replyTo = null; render(); });
  document.querySelectorAll('[data-save-comment]').forEach(button => button.onclick = async () => { try { const text = $('#comment-text').value.trim(); const mediaValue = await imageValue($('#comment-file')); if (!text && !mediaValue) return; send({ type: 'comment', postId: button.dataset.saveComment, comment: { id: id(), text, media: mediaValue, createdAt: new Date().toISOString(), replyTo: state.replyTo?.commentId || null, replyName: state.replyTo?.author || null } }); state.commentPostId = null; state.replyTo = null; } catch (error) { notice(error.message, 'error'); render(); } });
  document.querySelectorAll('[data-delete-post]').forEach(button => button.onclick = () => { if (confirm('Delete this post?')) send({ type: 'delete', id: button.dataset.deletePost }); });
  document.querySelectorAll('[data-edit-post]').forEach(button => button.onclick = () => { const post = state.posts.find(item => item.id === button.dataset.editPost); const body = prompt('Edit post', post?.body || ''); if (body !== null && post) send({ type: 'update', post: { ...post, body, editedAt: new Date().toISOString() } }); });
}
function bindLocal() { $('#save-server').onclick = async () => { state.serverUrl = $('#local-server').value.trim(); try { const result = await request('/', {}, 4000); if (!result.ok) throw new Error('This is not a BestForums server.'); remember(); notice('Server reached successfully.', 'success'); } catch (error) { notice(error.message, 'error'); } render(); }; $('#toggle-connection').onclick = () => { if (state.connected) state.socket?.close(); else connect(); render(); }; bindMessageForm(); }
function bindDms() { document.querySelectorAll('[data-dm]').forEach(button => button.onclick = () => { state.selectedDm = button.dataset.dm; render(); }); bindMessageForm(); }
function bindMessageForm() { const form = $('[data-message-form]'); if (!form) return; form.onsubmit = event => { event.preventDefault(); const text = $('input', form).value.trim(); if (!text) return; const kind = form.dataset.messageForm; const target = kind === 'dm' ? state.users.find(user => user.id === state.selectedDm) : null; const sent = send({ type: 'chat', groupId: target ? groupId(state.me.id, target.id) : 'lobby', message: { id: id(), text, createdAt: new Date().toISOString() } }); if (sent) $('input', form).value = ''; }; }
function bindProfile() { $('#logout').onclick = () => logout(); $('#save-avatar').onclick = async () => { try { const image = await imageValue($('#avatar-file'), 500000); if (!image) return; const result = await request('/auth/profile', { method: 'POST', body: JSON.stringify({ avatar: image }) }); state.me = { ...state.me, ...result.user, name: result.user.username }; remember(); notice('Profile picture saved.', 'success'); render(); } catch (error) { notice(error.message, 'error'); render(); } }; }

let qrStream = null;
async function startQrScanner() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) { notice('QR camera scanning is not supported by this browser. Paste the server address shown above the terminal QR.', 'error'); return state.me ? render() : renderAuth(); }
  try {
    qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    qrVideo.srcObject = qrStream; await qrVideo.play(); qrDialog.showModal();
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    const scan = async () => {
      if (!qrDialog.open) return;
      try { const codes = await detector.detect(qrVideo); if (codes[0]?.rawValue) return useScannedQr(codes[0].rawValue); } catch {}
      requestAnimationFrame(scan);
    };
    scan();
  } catch (error) { notice('Camera access was not available. Allow camera permission or paste the server address.', 'error'); state.me ? render() : renderAuth(); }
}
function stopQrScanner() { qrStream?.getTracks().forEach(track => track.stop()); qrStream = null; qrVideo.srcObject = null; if (qrDialog.open) qrDialog.close(); }
async function useScannedQr(value) {
  stopQrScanner(); const match = String(value).match(/(?:bestforums:\/\/connect\?server=|server=)([^\s&]+)/i); let server = '';
  try { server = (match ? decodeURIComponent(match[1]) : String(value)).trim().replace(/\/$/, ''); } catch {}
  if (!/^wss?:\/\/[^\s]+$/i.test(server)) { notice('That is not a BestForums server QR. Scan the QR printed by npm run lan-server.', 'error'); return state.me ? render() : renderAuth(); }
  state.serverUrl = server;
  try { const result = await request('/', {}, 4000); if (!result.ok) throw new Error('The scanned device is not running BestForums.'); remember(); notice('Server QR accepted and tested.', 'success'); } catch (error) { notice(error.message, 'error'); }
  state.me ? render() : renderAuth();
}
document.querySelector('[data-close-qr]').onclick = stopQrScanner;
qrDialog.addEventListener('close', stopQrScanner);

if (state.token && state.serverUrl) loadInitial().then(render).catch(error => { state.token = ''; state.me = null; remember(); notice(error.message, 'error'); renderAuth(); }); else renderAuth();
