const storageKey = 'bestforums-web-v1';
const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
const scannedServer = new URLSearchParams(location.search).get('server') || '';
const validScannedServer = /^wss?:\/\/[^\s]+$/i.test(scannedServer) ? scannedServer.replace(/\/$/, '') : '';
const serverChanged = Boolean(validScannedServer && validScannedServer !== saved.serverUrl);
const CATEGORY_TREE = {
  General: ['Discussion', 'Questions', 'Announcements', 'Help'],
  Art: ['Drawing', 'Digital Art', 'Painting', '3D Modeling', 'Computer Assisted Design', 'Photography'],
  Business: ['Entrepreneurship', 'Finance', 'Marketing', 'Careers'],
  Tech: ['Coding', 'Cybersecurity', 'Electronics', 'Creative Computation', 'AI', 'Hardware'],
  Education: ['Homework', 'Study Tips', 'Research'],
};
const savedPreferences = saved.preferences || {};
const state = { serverUrl: validScannedServer || saved.serverUrl || '', token: serverChanged ? '' : (saved.token || ''), me: serverChanged ? null : (saved.me || null), authMode: 'login', page: 'home', users: [], posts: [], lobby: [], rooms: {}, dms: {}, dmUnread: serverChanged ? {} : (saved.dmUnread || {}), dmHistoryLoaded: false, selectedDm: null, selectedRoom: 'lobby', selectedPostId: null, profileViewId: null, profilePosts: null, profileReturnPage: 'home', randomPostId: null, socket: null, connected: false, notice: '', noticeType: '', commentPostId: null, replyTo: null, postDraft: '', postTitleDraft: '', commentDraft: '', chatDraft: '', chatReplyTarget: null, postImageFile: null, postImageUrl: '', commentImageFile: null, commentImageUrl: '', postImageRemote: '', commentImageRemote: '', bioDraft: null, bioImageFile: null, bioImageUrl: '', bioImageRemote: '', bioImageRemoved: false, locationDraft: null, locationStatus: '', gifTarget: null, gifQuery: '', gifResults: [], gifLoading: false, gifError: '', gifSearched: false, postCategory: 'General', postSubcategory: 'Discussion', activeCategory: 'All', activeSubcategory: 'All', sort: 'newest', timeRange: 'all', preferences: { viewMode: 'semi', theme: 'classic', shakeRandom: false, spoilersBlurred: true, ...savedPreferences }, resetRequests: [] };
const app = document.querySelector('#app');
const dialog = document.querySelector('#media-dialog');
const largeMedia = document.querySelector('#large-media');
const qrDialog = document.querySelector('#qr-dialog');
const qrVideo = document.querySelector('#qr-video');
const $ = (selector, root = document) => root.querySelector(selector);
const escape = (value = '') => String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
const id = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const normalizeServerUrl = value => {
  const clean = String(value || '').trim().replace(/\/$/, '');
  try {
    const parsed = new URL(clean.replace(/^ws:/i, 'http:').replace(/^wss:/i, 'https:'));
    const sameHost = parsed.hostname.toLowerCase() === location.hostname.toLowerCase();
    if (sameHost && parsed.port !== location.port) {
      return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`;
    }
  } catch {}
  return clean;
};
const httpUrl = url => normalizeServerUrl(url).replace(/^ws:/, 'http:').replace(/^wss:/, 'https:').replace(/\/$/, '');
const wsUrl = url => normalizeServerUrl(url).replace(/^http/, 'ws').replace(/\/$/, '');
const groupId = (a, b) => `dm:${[a, b].sort().join(':')}`;
const stamp = date => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', ...(state.preferences.timeZone ? { timeZone: state.preferences.timeZone } : {}) }).format(new Date(date));
const remember = () => localStorage.setItem(storageKey, JSON.stringify({ serverUrl: state.serverUrl, token: state.token, me: state.me, preferences: state.preferences, dmUnread: state.dmUnread }));
const notice = (message, type = '') => { state.notice = message; state.noticeType = type; };
const avatar = (person, size = '') => person?.avatar?.startsWith('data:image/') ? `<img class="avatar ${size}" src="${person.avatar}" alt="${escape(person.nickname || person.username || person.name)} profile picture">` : `<span class="avatar fallback ${size}" aria-label="Default profile picture">●</span>`;
function authorInfo(item = {}) {
  if (item.anonymous) return { name: 'Anonymous', username: '', nickname: '' };
  const user = item.username ? item : item.authorId === state.me?.id ? state.me : state.users.find(person => person.id === item.authorId);
  const username = user?.username || item.username || item.authorUsername || '';
  const nickname = user ? user.nickname || '' : item.nickname || item.authorNickname || '';
  return { name: nickname || username || item.author || 'Unknown', username, nickname, userId: user?.id || item.authorId || '' };
}
function authorTag(item) {
  const author = authorInfo(item);
  const hover = author.nickname && author.username ? ` title="Username: ${escape(author.username)}" aria-label="${escape(author.nickname)}, username ${escape(author.username)}" tabindex="0"` : '';
  const handle = author.nickname && author.username && author.nickname !== author.username ? `<small class="account-handle">@${escape(author.username)}</small>` : '';
  const tag = author.userId ? `<button type="button" class="account-name" data-open-profile="${escape(author.userId)}"${hover}>` : '<span class="account-name">';
  return `${tag}<span class="account-display-name">${escape(author.name)}</span>${handle}${author.userId ? '</button>' : '</span>'}`;
}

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
    if (error instanceof TypeError || /failed to fetch|network request failed/i.test(error.message || '')) throw new Error(location.protocol === 'https:' ? 'This browser could not reach the server. Use the secure wss:// server address printed for Internet access, and make sure its HTTPS/TLS proxy is running.' : 'This browser cannot reach that server. Check the server address, Wi-Fi, firewall, and that npm run lan-server is running.');
    throw error;
  } finally { clearTimeout(timer); }
}

function renderNotice() { return state.notice ? `<div class="notice ${state.noticeType}">${escape(state.notice)}</div>` : ''; }
function renderAuth(values = {}) {
  const registering = state.authMode === 'register';
  const username = values.username || '';
  const password = values.password || '';
  const serverUrl = values.serverUrl || state.serverUrl;
  app.innerHTML = `<main class="auth-shell"><section class="auth"><div class="title">BESTFORUMS WEB SIGN-IN</div><h1>${registering ? 'Create your account' : 'Sign in to your account'}</h1><p class="muted">Use the same BestForums server and account as the mobile app. Your server address is saved only in this browser.</p>${renderNotice()}<form id="auth-form" class="stack"><label class="field">BESTFORUMS SERVER ADDRESS <input id="server-url" value="${escape(serverUrl)}" autocomplete="url" placeholder="ws://192.168.1.10:3000" required></label><button type="button" data-scan-qr>SCAN SERVER QR</button><button type="button" id="test-server">TEST SERVER CONNECTION</button><label class="field">USERNAME <input id="username" value="${escape(username)}" autocomplete="username" minlength="2" maxlength="32" required></label><label class="field">PASSWORD <input id="password" type="password" value="${escape(password)}" autocomplete="${registering ? 'new-password' : 'current-password'}" minlength="8" required></label><button class="primary" type="submit">${registering ? 'CREATE ACCOUNT' : 'SIGN IN'}</button>${!registering ? '<button type="button" id="forgot-password">FORGOT PASSWORD?</button><p class="hint">Enter your username first, then click Forgot Password. Insomnium must approve the request; a username alone cannot reset an account.</p>' : ''}<button type="button" id="switch-auth">${registering ? 'ALREADY HAVE AN ACCOUNT? SIGN IN' : 'CREATE A NEW ACCOUNT'}</button></form><p class="hint">If camera QR scanning is unavailable in this browser, use the browser QR printed by <code>npm run lan-server</code>.</p></section></main>`;
  $('#switch-auth').onclick = () => {
    const values = { serverUrl: $('#server-url').value.trim(), username: $('#username').value, password: $('#password').value };
    state.authMode = registering ? 'login' : 'register';
    notice('');
    renderAuth(values);
  };
  $('#test-server').onclick = async () => {
    const values = { serverUrl: $('#server-url').value.trim(), username: $('#username').value, password: $('#password').value };
    state.serverUrl = normalizeServerUrl(values.serverUrl);
    try {
      const result = await request('/', {}, 4000);
      if (!result.ok) throw new Error('This is not a BestForums server.');
      remember(); notice('Server reached successfully.', 'success');
    } catch (error) { notice(error.message, 'error'); }
    renderAuth(values);
  };
  $('#forgot-password')?.addEventListener('click', async () => {
    const enteredUsername = $('#username').value.trim();
    if (!enteredUsername) { notice('Enter your username first, then click Forgot Password.', 'error'); return renderAuth({ serverUrl: $('#server-url').value.trim() }); }
    state.serverUrl = normalizeServerUrl($('#server-url').value.trim());
    try {
      const result = await request('/auth/password-reset-request', { method: 'POST', body: JSON.stringify({ username: enteredUsername }) });
      notice(result.message, 'success');
    } catch (error) { notice(error.message, 'error'); }
    renderAuth({ serverUrl: state.serverUrl, username: enteredUsername });
  });
  $('#auth-form').onsubmit = async event => {
    event.preventDefault();
    const values = { serverUrl: $('#server-url').value.trim(), username: $('#username').value.trim(), password: $('#password').value };
    state.serverUrl = normalizeServerUrl(values.serverUrl);
    const submit = $('button[type="submit"]');
    submit.disabled = true;
    submit.textContent = registering ? 'CONTACTING SERVER…' : 'SIGNING IN…';
    try {
      const result = await request(`/auth/${registering ? 'register' : 'login'}`, { method: 'POST', body: JSON.stringify({ username: values.username, password: values.password }) });
      state.token = result.token; state.me = { ...result.user, name: result.user.username }; remember(); notice('');
      try { await loadInitial(); render(); }
      catch (error) { notice(`Signed in, but could not load the forum: ${error.message}`, 'error'); render(); }
    } catch (error) { notice(error.message, 'error'); renderAuth(values); }
  };
  $('[data-scan-qr]').onclick = startQrScanner;
}

async function loadInitial() { const data = await Promise.all([request('/users'), request('/auth/me')]); state.users = data[0].users || []; state.me = { ...data[1].user, name: data[1].user.username }; remember(); connect(); }
function connect() {
  state.socket?.close(); state.connected = false;
  try { state.socket = new WebSocket(wsUrl(state.serverUrl)); } catch { notice('The saved server address is invalid.', 'error'); render(); return; }
  state.socket.onopen = () => state.socket.send(JSON.stringify({ type: 'auth', token: state.token }));
  state.socket.onerror = () => { state.connected = false; notice('Live connection failed. Check your Wi-Fi and server.', 'error'); render(); };
  state.socket.onclose = () => { state.connected = false; render(); };
  state.socket.onmessage = event => { try { const message = JSON.parse(event.data); if (message.type === 'auth') { state.connected = true; notice(''); render(); } if (message.type === 'auth-error') { logout('Your session expired. Sign in again.'); } if (message.type === 'users') { state.users = message.users || []; render(); } if (message.type === 'state') { state.posts = message.state.posts || []; updateChatState(message.state.groups || []); render(); } if (message.type === 'error') { notice(message.message, 'error'); render(); } } catch {} };
}
function send(message) { if (state.socket?.readyState !== WebSocket.OPEN) { notice('Connect to the server first.', 'error'); render(); return false; } state.socket.send(JSON.stringify(message)); return true; }
function logout(message = '') { state.socket?.close(); Object.assign(state, { token: '', me: null, users: [], posts: [], lobby: [], dms: {}, dmUnread: {}, dmHistoryLoaded: false, selectedDm: null, connected: false }); remember(); notice(message, message ? 'error' : ''); renderAuth(); }

function updateChatState(groups) {
  const nextDms = Object.fromEntries(groups.filter(group => group.id.startsWith('dm:')).map(group => [group.id, group.messages || []]));
  if (state.dmHistoryLoaded) {
    for (const [conversationId, messages] of Object.entries(nextDms)) {
      const oldIds = new Set((state.dms[conversationId] || []).map(message => message.id));
      const incoming = messages.filter(message => !oldIds.has(message.id) && message.authorId && message.authorId !== state.me?.id);
      if (state.page === 'dms' && conversationId === groupId(state.me.id, state.selectedDm)) state.dmUnread[conversationId] = 0;
      else if (incoming.length) state.dmUnread[conversationId] = (state.dmUnread[conversationId] || 0) + incoming.length;
    }
  } else state.dmHistoryLoaded = true;
  state.rooms = Object.fromEntries(groups.filter(group => !group.id.startsWith('dm:')).map(group => [group.id, group.messages || []]));
  state.lobby = state.rooms.lobby || [];
  state.dms = nextDms;
  if (state.page === 'dms' && state.selectedDm) state.dmUnread[groupId(state.me.id, state.selectedDm)] = 0;
  remember();
}
function markDmRead(userId) {
  if (!userId || !state.me) return;
  const conversationId = groupId(state.me.id, userId);
  if (state.dmUnread[conversationId]) { state.dmUnread[conversationId] = 0; remember(); }
}

function nav() { const items = [['home', '⌂', 'Home'], ['dms', '✉', 'Direct Messages'], ['local', '⌁', 'Local Communities'], ['global', '◎', 'Global Communities'], ['profile', '●', 'Profile'], ['settings', '⚙', 'Settings']]; return `<aside class="sidebar"><div class="title">BESTFORUMS WEB</div><div class="user-card">${avatar(state.me)}<span>${authorTag(state.me)}${state.me.isModerator ? ' · MOD' : ''}</span></div><nav class="nav">${items.map(([key, icon, label]) => `<button class="${state.page === key ? 'active' : ''}" data-page="${key}"><span>${icon}</span><span>${label}</span>${key === 'dms' && unreadCount() ? `<b class="badge unread-badge" aria-label="${unreadCount()} unread messages">${unreadCount() > 99 ? '99+' : unreadCount()}</b>` : ''}</button>`).join('')}</nav></aside>`; }
function unreadCount(userId = null) { if (userId) return state.dmUnread[groupId(state.me.id, userId)] || 0; return Object.values(state.dmUnread).reduce((total, count) => total + count, 0); }
let renderDeferred = false;
function render() {
  if (!state.me) return renderAuth();
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) { renderDeferred = true; return; }
  renderDeferred = false;
  document.documentElement.dataset.theme = state.preferences.theme || 'classic';
  app.innerHTML = `<main class="app">${nav()}<section class="main">${page()}</section></main>`;
  document.querySelectorAll('[data-page]').forEach(button => button.onclick = () => { state.page = button.dataset.page; if (state.page === 'dms' && state.selectedDm) markDmRead(state.selectedDm); render(); });
  document.querySelectorAll('[data-open-profile]').forEach(button => button.onclick = event => { event.stopPropagation(); state.profileReturnPage = state.page; state.profileViewId = button.dataset.openProfile; state.profilePosts = null; state.page = 'user-profile'; render(); const profileId = state.profileViewId; request(`/users/${encodeURIComponent(profileId)}/posts`).then(result => { if (state.page === 'user-profile' && state.profileViewId === profileId) { state.profilePosts = result.posts || []; render(); } }).catch(error => { if (state.page === 'user-profile' && state.profileViewId === profileId) { state.profilePosts = []; notice(error.message || 'Could not load this user’s posts.', 'error'); render(); } }); });
  if (state.page === 'user-profile') $('#back-user-profile').onclick = () => { state.page = state.profileReturnPage || 'home'; state.profileViewId = null; render(); };
  bindPage();
}
document.addEventListener('focusout', event => {
  if (!renderDeferred || !['INPUT', 'TEXTAREA'].includes(event.target?.tagName)) return;
  if (event.relatedTarget instanceof Element && event.relatedTarget.closest('button,[type="submit"],[role="button"]')) return;
  setTimeout(() => { if (renderDeferred && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) render(); }, 0);
});
function page() { if (state.page === 'dms') return dmsPage(); if (state.page === 'local') return localPage(); if (state.page === 'global') return globalPage(); if (state.page === 'profile') return profilePage(); if (state.page === 'user-profile') return userProfilePage(); if (state.page === 'settings') return settingsPage(); if (state.selectedPostId) return postDetail(); return homePage(); }

function homePage() {
  const visiblePosts = filteredPosts();
  const categoryOptions = ['All', ...Object.keys(CATEGORY_TREE)].map(category => `<option ${state.activeCategory === category ? 'selected' : ''}>${escape(category)}</option>`).join('');
  const subcategories = state.activeCategory === 'All' ? [] : CATEGORY_TREE[state.activeCategory] || [];
  return `<div class="title">HOME · FORUM FEED</div><div class="page page-pad">${renderNotice()}<section class="card post-compose"><strong>CREATE POST</strong><input id="post-title" value="${escape(state.postTitleDraft)}" maxlength="120" placeholder="Post title"><textarea id="post-body" placeholder="Share something with the forum…">${escape(state.postDraft)}</textarea><div class="filter-row"><label class="field">CATEGORY<select id="post-category">${Object.keys(CATEGORY_TREE).map(category => `<option ${state.postCategory === category ? 'selected' : ''}>${escape(category)}</option>`).join('')}</select></label><label class="field">SUBCATEGORY<select id="post-subcategory">${(CATEGORY_TREE[state.postCategory] || []).map(item => `<option ${state.postSubcategory === item ? 'selected' : ''}>${escape(item)}</option>`).join('')}</select></label></div><button type="button" data-open-gif="post">SEARCH GIFS</button>${gifComposer("post")}<label class="field upload-field">ADD AN IMAGE<input id="post-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif"><small>JPG, PNG, WebP, or GIF. Large photos are resized automatically.</small></label><div id="post-image-choice" class="selected-file" ${state.postImageFile || state.postImageRemote ? '' : 'hidden'}><span>${escape(state.postImageRemote ? 'KLIPY GIF selected' : state.postImageFile?.name || '')}</span><button type="button" id="remove-post-image">REMOVE IMAGE</button></div><img id="post-preview" class="upload-preview" src="${escape(state.postImageUrl)}" alt="Selected image preview" ${state.postImageFile || state.postImageRemote ? '' : 'hidden'}><div class="filter-row"><label class="check-field"><input id="post-anonymous" type="checkbox"> Post anonymously</label><label class="check-field"><input id="post-spoiler" type="checkbox"> Mark image as spoiler</label></div><div class="actions"><button class="primary" id="publish-post">PUBLISH POST</button></div></section><section class="feed-tools"><label class="field">CATEGORY<select id="filter-category">${categoryOptions}</select></label><label class="field">SUBCATEGORY<select id="filter-subcategory"><option>All</option>${subcategories.map(item => `<option ${state.activeSubcategory === item ? 'selected' : ''}>${escape(item)}</option>`).join('')}</select></label><label class="field">SORT<select id="sort-posts"><option value="newest" ${state.sort === 'newest' ? 'selected' : ''}>Newest</option><option value="oldest" ${state.sort === 'oldest' ? 'selected' : ''}>Oldest</option><option value="hot" ${state.sort === 'hot' ? 'selected' : ''}>Hot</option><option value="chopped" ${state.sort === 'chopped' ? 'selected' : ''}>Chopped</option></select></label><label class="field">TIME RANGE<select id="time-range"><option value="all" ${state.timeRange === 'all' ? 'selected' : ''}>Any time</option><option value="day" ${state.timeRange === 'day' ? 'selected' : ''}>Today</option><option value="week" ${state.timeRange === 'week' ? 'selected' : ''}>This week</option><option value="month" ${state.timeRange === 'month' ? 'selected' : ''}>This month</option><option value="year" ${state.timeRange === 'year' ? 'selected' : ''}>This year</option></select></label></section><div class="feed-list ${state.preferences.viewMode}">${visiblePosts.map(postCard).join('') || '<p class="muted">No posts match these filters yet.</p>'}</div></div>`;
}
function filteredPosts() {
  const now = Date.now(); const ranges = { day: 86400000, week: 604800000, month: 30 * 86400000, year: 365 * 86400000 };
  const posts = state.posts.filter(post => (state.activeCategory === 'All' || post.category === state.activeCategory) && (state.activeSubcategory === 'All' || post.subcategory === state.activeSubcategory) && (!ranges[state.timeRange] || now - Date.parse(post.createdAt) <= ranges[state.timeRange]));
  const score = post => (post.votes?.up || []).length - (post.votes?.down || []).length;
  return posts.sort((a, b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)) || (state.sort === 'oldest' ? Date.parse(a.createdAt) - Date.parse(b.createdAt) : state.sort === 'hot' ? score(b) - score(a) || Date.parse(b.createdAt) - Date.parse(a.createdAt) : state.sort === 'chopped' ? (b.votes?.down || []).length - (a.votes?.down || []).length || Date.parse(b.createdAt) - Date.parse(a.createdAt) : Date.parse(b.createdAt) - Date.parse(a.createdAt)));
}
function postTitle(post) { return post.title || (post.body || 'Image post').split(/[.!?\n]/)[0].slice(0, 100); }
function postCategoryLabel(post) { return `${post.category || 'General'}${post.subcategory ? ` › ${post.subcategory}` : ''}`; }
function postCard(post) {
  const canDelete = post.authorId === state.me.id || state.me.isModerator;
  const canPin = post.authorId === state.me.id || state.me.isModerator;
  const snippet = (post.body || (post.media ? 'Image post' : '')).replace(/\s+/g, ' ').slice(0, 180);
  return `<article class="post-list-card ${state.preferences.viewMode}" data-open-post="${escape(post.id)}"><header><div><strong>${authorTag(post)}</strong><time>${stamp(post.createdAt)}</time></div><span class="category-signifier">${escape(postCategoryLabel(post))}</span></header>${post.isPinned ? '<div class="pin-indicator">📌 PINNED</div>' : ''}<h2>${escape(postTitle(post))}</h2><p class="post-snippet">${escape(snippet)}${snippet.length >= 180 ? '…' : ''}</p>${state.preferences.viewMode === 'semi' && post.media ? media(post.media, post.spoiler, true) : ''}<footer><span>${(post.comments || []).length} replies</span><span>▲ ${(post.votes?.up || []).length} · ▼ ${(post.votes?.down || []).length}</span><button class="link" data-open-post="${escape(post.id)}">OPEN FULL POST</button>${canPin ? `<button class="link" data-toggle-pin="${escape(post.id)}" data-pinned="${post.isPinned ? 'true' : 'false'}">${post.isPinned ? 'UNPIN POST' : 'PIN POST'}</button>` : ''}${!canDelete ? `<button class="link" data-delete-vote="${escape(post.id)}">VOTE TO REMOVE · ${(post.deleteVotes || []).length}/4</button>` : ''}${canDelete ? `<button class="link delete-link" data-delete-post="${escape(post.id)}">${state.me.isModerator && post.authorId !== state.me.id ? 'MOD DELETE' : 'DELETE'}</button>` : ''}</footer></article>`;
}
function media(url, spoiler = false, full = false) { if (!url) return ''; const image = `<img class="attachment ${full ? 'full-image' : ''}" src="${escape(url)}" data-media="${escape(url)}" alt="Attached image; select to enlarge">`; return spoiler ? `<details class="spoiler" ${state.preferences.spoilersBlurred ? '' : 'open'}><summary>Spoiler image — click to reveal</summary>${image}</details>` : image; }
function commentCard(comment) { const info = authorInfo(comment); const replyTag = comment.replyName ? authorTag({ username: comment.replyUsername, nickname: comment.replyNickname, author: comment.replyName }) : ''; return `<div class="comment ${comment.replyTo ? 'reply' : ''}"><header><strong>${authorTag(comment)}${replyTag ? ` → ${replyTag}` : ''}</strong><button class="link" data-reply-comment="${escape(comment.id)}" data-reply-name="${escape(info.name)}" data-reply-username="${escape(info.username)}" data-reply-nickname="${escape(info.nickname)}">REPLY</button></header><p>${escape(comment.text)}</p>${media(comment.media, comment.spoiler, true)}</div>`; }
function commentComposer(post) { return `<div class="comment-composer"><strong>${state.replyTo ? `Replying to ${authorTag({ username: state.replyTo.username, nickname: state.replyTo.nickname, author: state.replyTo.author })}` : 'Add a comment'}</strong><textarea id="comment-text" placeholder="Write a reply…">${escape(state.commentDraft)}</textarea><label class="field"> <input id="comment-spoiler" type="checkbox" ${state.commentSpoiler ? 'checked' : ''}> Mark image as spoiler</label><button type="button" data-open-gif="comment">SEARCH GIFS</button>${gifComposer("comment")}<label class="field upload-field">ADD AN IMAGE<input id="comment-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif"><small>JPG, PNG, WebP, or GIF. Large photos are resized automatically.</small></label><div id="comment-image-choice" class="selected-file" ${state.commentImageFile || state.commentImageRemote ? '' : 'hidden'}><span>${escape(state.commentImageRemote ? 'KLIPY GIF selected' : state.commentImageFile?.name || '')}</span><button type="button" id="remove-comment-image">REMOVE IMAGE</button></div><img id="comment-preview" class="upload-preview" src="${escape(state.commentImageUrl)}" alt="Selected image preview" ${state.commentImageFile || state.commentImageRemote ? '' : 'hidden'}><div class="actions"><button class="primary" data-save-comment="${escape(post.id)}">POST REPLY</button><button data-cancel-comment>CANCEL</button></div></div>`; }

function gifComposer(kind) {
  if (state.gifTarget !== kind) return '';
  const key = window.BESTFORUMS_KLIPY_APP_KEY || '';
  const cards = state.gifResults.map(item => {
    const file = item.file || {};
    const preview = item.preview_url || file.sm?.gif?.url || file.sm?.webp?.url || file.md?.gif?.url || file.md?.webp?.url || item.url || '';
    const full = file.hd?.gif?.url || file.md?.gif?.url || file.sm?.gif?.url || file.hd?.webp?.url || file.md?.webp?.url || preview;
    const title = item.title || item.slug || 'GIF';
    if (item.type === 'ad') return `<a class="gif-ad" href="${escape(item.url || item.ad?.url || '#')}" target="_blank" rel="noopener noreferrer">${escape(title)} · Sponsored</a>`;
    return `<button type="button" class="gif-result" data-gif-url="${escape(full)}" aria-label="Select ${escape(title)}">${preview ? `<img src="${escape(preview)}" alt="${escape(title)}" loading="lazy">` : ''}<span>${escape(title)}</span></button>`;
  }).join('');
  const resultMessage = state.gifError ? `<p class="gif-status error">${escape(state.gifError)}</p>` : state.gifLoading ? '<p class="gif-status">Searching KLIPY…</p>' : cards ? '' : state.gifSearched ? '<p class="gif-status">No GIFs found for that search.</p>' : '<p class="hint">Search for a GIF to see results.</p>';
  return `<section class="gif-search" data-gif-panel="${kind}"><form data-gif-form="${kind}"><input name="query" value="${escape(state.gifQuery)}" placeholder="Search KLIPY" aria-label="Search KLIPY GIFs" required><button class="primary" type="submit" ${state.gifLoading ? 'disabled' : ''}>${state.gifLoading ? 'SEARCHING…' : 'SEARCH'}</button><button type="button" data-close-gif>CLOSE</button></form><small>Powered by <a href="https://klipy.com" target="_blank" rel="noopener noreferrer">KLIPY</a>${key ? ' · API key loaded' : ''}</small>${!key ? '<p class="hint">Add your KLIPY key to web/config.local.js to enable GIF search.</p>' : ''}${resultMessage}<div class="gif-results">${cards}</div></section>`;
}
async function searchKlipy(query) {
  const key = window.BESTFORUMS_KLIPY_APP_KEY || '';
  if (!key) throw new Error('GIF search is not configured. Add your KLIPY app key to web/config.local.js.');
  const params = new URLSearchParams({ page: '1', per_page: '20', q: query, customer_id: state.me.id, content_filter: 'medium', format_filter: 'gif' });
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 12000);
  let response;
  try { response = await fetch(`https://api.klipy.com/api/v1/${encodeURIComponent(key)}/gifs/search?${params}`, { signal: controller.signal }); }
  catch (error) { if (error.name === 'AbortError') throw new Error('KLIPY did not respond in 12 seconds. Try the search again.'); throw error; }
  finally { clearTimeout(timer); }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.result === false) throw new Error(result.message || result.error || `KLIPY returned HTTP ${response.status}.`);
  const items = result.data?.data ?? result.data;
  if (Array.isArray(items)) return items;
  if (Array.isArray(items?.items)) return items.items;
  throw new Error('KLIPY responded, but its GIF list was missing. Check the API key and try again.');
}
function bindGifComposer() {
  document.querySelectorAll('[data-open-gif]').forEach(button => button.onclick = () => { state.gifTarget = state.gifTarget === button.dataset.openGif ? null : button.dataset.openGif; state.gifResults = []; state.gifQuery = ''; state.gifError = ''; state.gifSearched = false; render(); });
  document.querySelectorAll('[data-close-gif]').forEach(button => button.onclick = () => { state.gifTarget = null; render(); });
  document.querySelectorAll('[data-gif-form]').forEach(form => {
    const input = $('input[name="query"]', form);
    input.oninput = () => { state.gifQuery = input.value; };
    form.onsubmit = async event => {
      event.preventDefault(); state.gifQuery = input.value.trim(); if (!state.gifQuery) return;
      state.gifLoading = true; state.gifError = ''; state.gifSearched = true; render();
      try { state.gifResults = await searchKlipy(state.gifQuery); }
      catch (error) { state.gifResults = []; state.gifError = /failed to fetch|networkerror/i.test(error.message || '') ? 'Your browser could not connect to KLIPY. Check the browser console for a CORS, network, or blocked-content error.' : error.message || 'GIF search failed.'; }
      finally { state.gifLoading = false; input.blur(); render(); }
    };
  });
  document.querySelectorAll('[data-gif-url]').forEach(button => button.onclick = () => {
    const kind = state.gifTarget; const url = button.dataset.gifUrl;
    if (!url) return;
    const fileInput = $(`#${kind}-file`); if (fileInput) fileInput.value = '';
    const urlKey = `${kind}ImageUrl`; if (state[urlKey]?.startsWith('blob:')) URL.revokeObjectURL(state[urlKey]);
    state[`${kind}ImageFile`] = null; state[`${kind}ImageRemote`] = url; state[`${kind}ImageRemoved`] = false; state[urlKey] = url; state.gifTarget = null;
    render();
  });
}

function postDetail() {
  const post = state.posts.find(item => item.id === state.selectedPostId);
  if (!post) { state.selectedPostId = null; return homePage(); }
  const ownPost = post.authorId === state.me.id;
  const canPin = ownPost || state.me.isModerator;
  return `<div class="title">FORUM THREAD</div><div class="page page-pad"><button id="back-to-feed">← BACK TO FEED</button><article class="post detail-post ${state.randomPostId === post.id ? 'random-highlight' : ''}"><div class="category-signifier">${escape(postCategoryLabel(post))}</div>${post.isPinned ? '<div class="pin-indicator">📌 PINNED</div>' : ''}<header><div><strong>${authorTag(post)}</strong><time>${stamp(post.createdAt)}${post.editedAt ? ' · edited' : ''}</time></div><div class="post-actions">${canPin ? `<button class="link" data-toggle-pin="${escape(post.id)}" data-pinned="${post.isPinned ? 'true' : 'false'}">${post.isPinned ? 'UNPIN POST' : 'PIN POST'}</button>` : ''}${ownPost ? `<button class="link" data-edit-post="${escape(post.id)}">EDIT</button>` : ''}${ownPost || state.me.isModerator ? `<button class="link delete-link" data-delete-post="${escape(post.id)}">${state.me.isModerator && !ownPost ? 'MOD DELETE' : 'DELETE'}</button>` : `<button class="link" data-delete-vote="${escape(post.id)}">VOTE TO REMOVE · ${(post.deleteVotes || []).length}/4</button>`}</div></header><h1>${escape(postTitle(post))}</h1>${post.body ? `<p class="full-post-body">${escape(post.body)}</p>` : ''}${media(post.media, post.spoiler, true)}${post.location ? `<p class="hint">📍 ${escape(post.location.name || 'Attached location')}</p>` : ''}<div class="post-actions"><button class="link" data-reaction="up" data-post-id="${escape(post.id)}">▲ ${(post.votes?.up || []).length}</button><button class="link" data-reaction="down" data-post-id="${escape(post.id)}">▼ ${(post.votes?.down || []).length}</button></div><h2>REPLIES · ${(post.comments || []).length}</h2>${(post.comments || []).map(commentCard).join('')}${commentComposer(post)}</article></div>`;
}

function settingsPage() {
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['UTC'];
  return `<div class="title">SETTINGS</div><div class="page page-pad"><section class="card"><h2>POST DISPLAY</h2><label class="field">VIEW<select id="view-mode"><option value="compact" ${state.preferences.viewMode === 'compact' ? 'selected' : ''}>Compact — title and snippet, no images</option><option value="semi" ${state.preferences.viewMode === 'semi' ? 'selected' : ''}>Semi compact — title, snippet, and full image</option></select></label><label class="field">THEME<select id="theme-mode"><option value="classic" ${state.preferences.theme === 'classic' ? 'selected' : ''}>Classic</option><option value="light" ${state.preferences.theme === 'light' ? 'selected' : ''}>Light</option><option value="dark" ${state.preferences.theme === 'dark' ? 'selected' : ''}>Dark</option></select></label><label class="field">POST TIME ZONE<select id="time-zone"><option value="" ${!state.preferences.timeZone ? 'selected' : ''}>Use this device</option>${zones.map(zone => `<option value="${escape(zone)}" ${state.preferences.timeZone === zone ? 'selected' : ''}>${escape(zone.replaceAll('_', ' '))}</option>`).join('')}</select></label><label class="check-field"><input id="shake-random" type="checkbox" ${state.preferences.shakeRandom ? 'checked' : ''}> Shake phone to open a random post</label><label class="check-field"><input id="blur-spoilers" type="checkbox" ${state.preferences.spoilersBlurred ? 'checked' : ''}> Keep spoiler images hidden until clicked</label><button id="open-random">OPEN A RANDOM POST</button></section>${state.me.isModerator ? `<section class="card"><h2>MODERATOR TOOLS · INSOMNIUM</h2><p>Remove posts from any user and review password reset requests.</p><button id="load-reset-requests">LOAD RESET REQUESTS</button><div id="reset-request-list">${state.resetRequests.map(resetRequestCard).join('') || '<p class="muted">No pending requests loaded.</p>'}</div></section>` : ''}${renderNotice()}</div>`;
}
function resetRequestCard(item) { return `<div class="reset-request"><strong>${authorTag({ username: item.username, nickname: item.nickname })}</strong><time>${stamp(item.requestedAt)}</time><input type="password" data-reset-password="${escape(item.id)}" minlength="8" placeholder="New password (8+ characters)"><button data-complete-reset="${escape(item.id)}">SET PASSWORD</button></div>`; }
function randomPost() { const posts = state.posts; if (!posts.length) { notice('There are no posts to open yet.', 'error'); return render(); } state.selectedPostId = posts[Math.floor(Math.random() * posts.length)].id; state.randomPostId = state.selectedPostId; state.page = 'home'; render(); }
function bindSettings() {
  $('#view-mode').onchange = event => { state.preferences.viewMode = event.target.value; remember(); render(); };
  $('#theme-mode').onchange = event => { state.preferences.theme = event.target.value; remember(); render(); };
  $('#time-zone').onchange = event => { state.preferences.timeZone = event.target.value; remember(); render(); };
  $('#shake-random').onchange = event => { state.preferences.shakeRandom = event.target.checked; remember(); notice(event.target.checked ? 'Shake to open a random post is enabled.' : 'Shake to open a random post is disabled.', 'success'); render(); };
  $('#blur-spoilers').onchange = event => { state.preferences.spoilersBlurred = event.target.checked; remember(); render(); };
  $('#open-random').onclick = randomPost;
  $('#load-reset-requests')?.addEventListener('click', async () => { try { const result = await request('/admin/password-reset-requests'); state.resetRequests = result.requests || []; notice('Reset requests loaded.', 'success'); } catch (error) { notice(error.message, 'error'); } render(); });
  document.querySelectorAll('[data-complete-reset]').forEach(button => button.onclick = async () => { const input = $(`[data-reset-password="${button.dataset.completeReset}"]`); try { await request('/admin/password-reset', { method: 'POST', body: JSON.stringify({ requestId: button.dataset.completeReset, newPassword: input.value }) }); state.resetRequests = state.resetRequests.filter(item => item.id !== button.dataset.completeReset); notice('Password changed. The user can now sign in with the new password.', 'success'); render(); } catch (error) { notice(error.message, 'error'); } });
}

let lastShakeAt = 0;
window.addEventListener('devicemotion', event => {
  if (!state.me || !state.preferences.shakeRandom || Date.now() - lastShakeAt < 1800) return;
  const acceleration = event.accelerationIncludingGravity;
  if (acceleration && Math.hypot(acceleration.x || 0, acceleration.y || 0, acceleration.z || 0) > 24) { lastShakeAt = Date.now(); randomPost(); }
});

function localPage() { const channels = [['lobby', 'Lobby'], ['homework', 'Homework'], ['study', 'Study Hall']]; const selected = channels.find(([id]) => id === state.selectedRoom) || channels[0]; const messages = state.rooms[state.selectedRoom] || []; return `<div class="split"><section class="list-pane"><div class="title">LOCAL COMMUNITIES</div><div class="connection"><strong>${state.connected ? 'SERVER CONNECTED' : 'NOT CONNECTED'}</strong>${state.connected ? 'People on this BestForums server can use these rooms.' : 'Connect to use the live community chats.'}</div><div class="channel-list">${channels.map(([id, name]) => `<button class="channel-button ${state.selectedRoom === id ? 'active' : ''}" data-room="${id}"># ${name}</button>`).join('')}</div><div class="page-pad"><label class="field">SERVER ADDRESS <input id="local-server" value="${escape(state.serverUrl)}"></label><button data-scan-qr>SCAN SERVER QR</button><button id="save-server">SAVE / TEST SERVER</button><button class="primary" id="toggle-connection">${state.connected ? 'DISCONNECT' : 'CONNECT TO SERVER'}</button><p class="hint">Rooms are shared by everyone connected to this BestForums server.</p></div></section>${messagePane(`# ${selected[1]}`, 'Shared community chat', messages, state.selectedRoom)}</div>`; }
function dmsPage() { const selected = state.users.find(user => user.id === state.selectedDm); const messages = selected ? (state.dms[groupId(state.me.id, selected.id)] || []) : []; return `<div class="split"><section class="list-pane"><div class="title">DIRECT MESSAGES</div>${state.users.map(user => { const unread = unreadCount(user.id); return `<div class="list-item ${user.id === state.selectedDm ? 'active' : ''}" data-dm-row="${escape(user.id)}">${avatar(user)}<span><strong>${authorTag(user)}</strong><small>Private server-saved message</small><button type="button" class="link dm-open" data-dm="${escape(user.id)}">OPEN CHAT</button></span>${unread ? `<b class="badge unread-badge" aria-label="${unread} unread messages">${unread > 99 ? '99+' : unread}</b>` : ''}</div>`; }).join('') || '<p class="hint page-pad">No other registered users yet.</p>'}</section>${selected ? messagePane(displayName(selected), 'Private server-saved conversation', messages, 'dm', selected) : '<section class="active-pane"><div class="title">DIRECT MESSAGES</div><div class="page-pad"><strong>Choose a person</strong><p class="muted">Select a registered user to open a private conversation.</p></div></section>'}</div>`; }
function displayName(user) { return user?.nickname || user?.username || user?.name || 'Unknown'; }
function messagePane(title, subtitle, messages, kind, titlePerson = null) {
  const heading = titlePerson ? authorTag(titlePerson) : escape(title).toUpperCase();
  const targetAuthor = state.chatReplyTarget ? authorTag({ username: state.chatReplyTarget.username, nickname: state.chatReplyTarget.nickname, author: state.chatReplyTarget.author }) : '';
  const newestFirst = [...messages].reverse();
  return `<section class="active-pane"><div class="title">${heading}</div><p class="connection">${escape(subtitle)} · ${state.connected ? 'connected' : 'offline'}</p><div class="messages">${newestFirst.map(message => { const info = authorInfo(message); const replyTag = message.replyTo ? authorTag({ username: message.replyUsername, nickname: message.replyNickname, author: message.replyAuthor || 'message' }) : ''; return `<article class="message ${message.authorId === state.me.id ? 'own-message' : ''}" data-reply-message="${escape(message.id)}" data-reply-author="${escape(info.name)}" data-reply-username="${escape(info.username)}" data-reply-nickname="${escape(info.nickname)}" data-reply-text="${escape(message.text)}"><strong>${authorTag(message)}</strong><time>${stamp(message.createdAt)}</time>${message.replyTo ? `<blockquote>Replying to ${replyTag}: ${escape(message.replyText || '')}</blockquote>` : ''}<p>${escape(message.text)}</p><button class="link message-reply">REPLY</button></article>`; }).join('') || '<p class="muted">No messages yet.</p>'}</div>${state.chatReplyTarget ? `<div class="reply-target"><span>Replying to ${targetAuthor}: ${escape(state.chatReplyTarget.text)}</span><button type="button" id="clear-chat-reply">CANCEL</button></div>` : ''}<form class="composer" data-message-form="${escape(kind)}"><input id="chat-input" value="${escape(state.chatDraft)}" required maxlength="4000" placeholder="Write a message…"><button class="primary">SEND</button></form></section>`;
}
function globalPage() { return `<div class="title">GLOBAL COMMUNITIES</div><div class="page page-pad"><section class="card"><strong>GLOBAL SPACES</strong><p class="muted">These community shortcuts are visible separately from your LAN Lobby. Global hosting requires an Internet-reachable secure server.</p></section><div class="layout-cards">${['Makers & Builds', 'Game Night', 'Music Exchange', 'Study Hall'].map(name => `<section class="card"><strong>${name}</strong><p class="muted">Community browsing placeholder. Local forum posts are available on Home.</p><button>JOIN COMMUNITY</button></section>`).join('')}</div></div>`; }
function profilePage() {
  return `<div class="title">PROFILE SETTINGS</div><div class="page page-pad"><section class="card"><div class="profile-top">${avatar(state.me)}<strong>${authorTag(state.me)}</strong></div><p class="muted">Your username is the account name used to sign in. Other people see your display nickname with your username beside it.</p>${renderNotice()}<label class="field">ACCOUNT USERNAME<input value="${escape(state.me.username || '')}" readonly></label><section class="profile-section"><h2>DISPLAY NICKNAME</h2><form id="nickname-form"><label class="field">NICKNAME<input id="profile-nickname" value="${escape(state.me.nickname || '')}" maxlength="32" placeholder="Optional nickname"></label><p id="nickname-save-reminder" class="save-reminder hint">Remember to click SAVE NICKNAME after changing your nickname. It will not appear to others until saved.</p><button class="primary" id="save-nickname" type="submit">SAVE NICKNAME</button></form></section><section class="profile-section"><h2>BIO</h2><form id="bio-form"><label class="field">ABOUT YOU<textarea id="profile-bio" maxlength="500" placeholder="Write a short bio…">${escape(state.bioDraft ?? state.me.bio ?? '')}</textarea><small>Up to 500 characters.</small></label><button type="button" data-open-gif="bio">ADD KLIPY GIF</button>${gifComposer('bio')}<label class="field upload-field">ADD A BIO PICTURE OR GIF<input id="bio-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif"><small>Choose a picture or a small GIF, or use the KLIPY search above.</small></label><div id="bio-image-choice" class="selected-file" ${state.bioImageFile || state.bioImageRemote || (state.me.bioMedia && !state.bioImageRemoved) ? '' : 'hidden'}><span>${escape(state.bioImageRemote ? 'KLIPY GIF selected' : state.bioImageFile?.name || 'Current bio image')}</span><button type="button" id="remove-bio-image">REMOVE</button></div><img id="bio-preview" class="upload-preview" src="${escape(state.bioImageUrl || (state.bioImageRemoved ? '' : state.me.bioMedia || ''))}" alt="Bio image preview" ${state.bioImageFile || state.bioImageRemote || (state.me.bioMedia && !state.bioImageRemoved) ? '' : 'hidden'}><button class="primary" id="save-bio" type="submit">SAVE BIO</button></form></section><section class="profile-section"><h2>PROFILE PICTURE</h2><form id="avatar-form"><input id="avatar-file" type="file" accept="image/jpeg,image/png,image/webp" hidden><button type="button" id="choose-avatar">${state.me.avatar?.startsWith('data:image/') ? 'CHANGE PROFILE PICTURE' : 'CHOOSE PROFILE PICTURE'}</button><p id="avatar-filename" class="hint"></p><button class="primary" id="save-avatar" type="submit" disabled>SAVE PROFILE PICTURE</button></form></section><button type="button" id="logout">LOG OUT</button></section></div>`;
}

function userProfilePage() {
  const user = state.profileViewId === state.me.id ? state.me : state.users.find(person => person.id === state.profileViewId);
  if (!user) return `<div class="title">PROFILE</div><div class="page page-pad"><button id="back-user-profile">← BACK</button><p class="muted">This profile is not available.</p></div>`;
  const posts = (state.profilePosts || []).slice().sort((a, b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return `<div class="title">USER PROFILE</div><div class="page page-pad"><button id="back-user-profile">← BACK</button><section class="card public-profile"><div class="profile-top">${avatar(user)}<strong>${authorTag(user)}</strong></div><h2>ABOUT</h2><p class="profile-bio">${escape(user.bio || 'No bio yet.')}</p>${user.bioMedia ? media(user.bioMedia, false, true) : ''}</section><h2>POSTS · ${state.profilePosts?.length ?? '…'}</h2><div class="feed-list ${state.preferences.viewMode}">${state.profilePosts === null ? '<p class="muted">Loading posts…</p>' : posts.map(postCard).join('') || '<p class="muted">No posts to show.</p>'}</div></div>`;
}

function bindPage() {
  document.querySelectorAll('[data-media]').forEach(image => image.onclick = event => { event.stopPropagation(); largeMedia.src = image.dataset.media; dialog.showModal(); });
  $('[data-close-media]', dialog).onclick = () => dialog.close();
  document.querySelectorAll('[data-scan-qr]').forEach(button => button.onclick = startQrScanner);
  bindPostControls();
  bindGifComposer();
  if (state.page === 'home' && state.selectedPostId) bindThread();
  else if (state.page === 'home') bindHome();
  if (state.page === 'local') bindLocal();
  if (state.page === 'dms') bindDms();
  if (state.page === 'profile') bindProfile();
  if (state.page === 'settings') bindSettings();
}
function fileDataUrl(file) { return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Could not read that image.')); reader.readAsDataURL(file); }); }
async function imageValue(input, max = 1500000) {
  const file = input?.files?.[0] || (typeof input?.size === 'number' ? input : null);
  if (!file) return null;
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) throw new Error('Choose a JPG, PNG, WebP, or GIF image.');
  if (file.size <= max || file.type === 'image/gif') {
    if (file.size > max) throw new Error('GIFs must be 1.5 MB or smaller.');
    return fileDataUrl(file);
  }
  if (!window.createImageBitmap) throw new Error('This photo is too large for this browser. Choose an image under 1.5 MB.');
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('This image could not be resized. Choose a JPG, PNG, or WebP photo.'); }
  try {
    for (const maxSide of [1800, 1400, 1100, 850]) {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.82, 0.68, 0.54]) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
        if (blob && blob.size <= max) return fileDataUrl(blob);
      }
    }
  } finally { bitmap.close?.(); }
  throw new Error('This image could not be reduced enough. Choose a smaller photo.');
}
function clearImageSelection(kind) {
  const fileKey = `${kind}ImageFile`; const urlKey = `${kind}ImageUrl`; state[`${kind}ImageRemote`] = '';
  if (state[urlKey]) URL.revokeObjectURL(state[urlKey]);
  state[fileKey] = null; state[urlKey] = '';
  const input = $(`#${kind}-file`); if (input) input.value = '';
  const preview = $(`#${kind}-preview`); if (preview) { preview.removeAttribute('src'); preview.hidden = true; }
  const choice = $(`#${kind}-image-choice`); if (choice) choice.hidden = true;
}
function bindImagePreview(kind) {
  const input = $(`#${kind}-file`); const preview = $(`#${kind}-preview`); const choice = $(`#${kind}-image-choice`);
  const filename = $('span', choice);
  input.onchange = () => {
    const file = input.files?.[0];
    if (state[`${kind}ImageUrl`]) URL.revokeObjectURL(state[`${kind}ImageUrl`]);
    state[`${kind}ImageRemote`] = '';
    state[`${kind}ImageFile`] = file || null;
    state[`${kind}ImageUrl`] = file ? URL.createObjectURL(file) : '';
    preview.src = state[`${kind}ImageUrl`]; preview.hidden = !file;
    choice.hidden = !file;
    if (filename) filename.textContent = file?.name || '';
  };
  $(`#remove-${kind}-image`).onclick = () => clearImageSelection(kind);
}
function bindPostControls() {
  document.querySelectorAll('[data-open-post]').forEach(button => button.onclick = event => { event.stopPropagation(); state.selectedPostId = button.dataset.openPost; state.page = 'home'; render(); });
  document.querySelectorAll('[data-toggle-pin]').forEach(button => button.onclick = event => { event.stopPropagation(); send({ type: 'pin', id: button.dataset.togglePin, isPinned: button.dataset.pinned !== 'true' }); });
  document.querySelectorAll('[data-delete-post]').forEach(button => button.onclick = event => { event.stopPropagation(); if (confirm('Delete this post permanently?')) { send({ type: 'delete', id: button.dataset.deletePost }); state.selectedPostId = null; } });
  document.querySelectorAll('[data-reaction]').forEach(button => button.onclick = () => send({ type: 'reaction', id: button.dataset.postId, reaction: button.dataset.reaction }));
  document.querySelectorAll('[data-delete-vote]').forEach(button => button.onclick = event => { event.stopPropagation(); send({ type: 'delete-vote', id: button.dataset.deleteVote }); });
  document.querySelectorAll('[data-edit-post]').forEach(button => button.onclick = () => { const post = state.posts.find(item => item.id === button.dataset.editPost); if (!post) return; const title = prompt('Edit post title', postTitle(post)); if (title === null) return; const body = prompt('Edit post body', post.body || ''); if (body !== null) send({ type: 'update', post: { ...post, title, body, editedAt: new Date().toISOString() } }); });
}
function bindCommentComposer(postId) {
  bindImagePreview('comment');
  $('#comment-text').oninput = event => { state.commentDraft = event.target.value; };
  $('#comment-spoiler').onchange = event => { state.commentSpoiler = event.target.checked; };
  document.querySelectorAll('[data-reply-comment]').forEach(button => button.onclick = () => { state.replyTo = { commentId: button.dataset.replyComment, author: button.dataset.replyName, username: button.dataset.replyUsername, nickname: button.dataset.replyNickname }; state.commentDraft = ''; clearImageSelection('comment'); render(); });
  $('[data-cancel-comment]')?.addEventListener('click', () => { state.selectedPostId = null; state.commentDraft = ''; state.replyTo = null; clearImageSelection('comment'); render(); });
  $('[data-save-comment]')?.addEventListener('click', async () => { try { const text = state.commentDraft.trim(); const image = state.commentImageRemote || await imageValue(state.commentImageFile); if (!text && !image) return; if (!send({ type: 'comment', postId, comment: { id: id(), text, media: image, spoiler: $('#comment-spoiler').checked, createdAt: new Date().toISOString(), replyTo: state.replyTo?.commentId || null, replyName: state.replyTo?.author || null, replyUsername: state.replyTo?.username || null, replyNickname: state.replyTo?.nickname || null } })) return; state.commentDraft = ''; state.replyTo = null; state.commentSpoiler = false; clearImageSelection('comment'); render(); } catch (error) { notice(error.message, 'error'); render(); } });
}
function bindHome() {
  bindImagePreview('post');
  $('#post-title').oninput = event => { state.postTitleDraft = event.target.value; };
  $('#post-body').oninput = event => { state.postDraft = event.target.value; };
  $('#post-category').onchange = event => { state.postCategory = event.target.value; state.postSubcategory = CATEGORY_TREE[state.postCategory][0]; $('#post-subcategory').innerHTML = CATEGORY_TREE[state.postCategory].map(item => `<option>${escape(item)}</option>`).join(''); };
  $('#post-subcategory').onchange = event => { state.postSubcategory = event.target.value; };
  $('#filter-category').onchange = event => { state.activeCategory = event.target.value; state.activeSubcategory = 'All'; render(); };
  $('#filter-subcategory').onchange = event => { state.activeSubcategory = event.target.value; render(); };
  $('#sort-posts').onchange = event => { state.sort = event.target.value; render(); };
  $('#time-range').onchange = event => { state.timeRange = event.target.value; render(); };
  $('#publish-post').onclick = async () => { try { const body = state.postDraft.trim(); const title = state.postTitleDraft.trim(); const image = state.postImageRemote || await imageValue(state.postImageFile); if (!title && !body && !image) return; if (!send({ type: 'post', post: { id: id(), title, body, category: state.postCategory, subcategory: state.postSubcategory, anonymous: $('#post-anonymous').checked, spoiler: $('#post-spoiler').checked, media: image, location: state.locationDraft || null, createdAt: new Date().toISOString(), comments: [], votes: { up: [], down: [] } } })) return; state.postDraft = ''; state.postTitleDraft = ''; state.locationDraft = null; clearImageSelection('post'); render(); } catch (error) { notice(error.message, 'error'); render(); } };
  if (state.selectedPostId) bindCommentComposer(state.selectedPostId);
}
function bindThread() {
  $('#back-to-feed').onclick = () => { state.selectedPostId = null; state.commentDraft = ''; state.replyTo = null; clearImageSelection('comment'); render(); };
  bindCommentComposer(state.selectedPostId);
}
function bindLocal() { $('#save-server').onclick = async () => { state.serverUrl = normalizeServerUrl($('#local-server').value.trim()); try { const result = await request('/', {}, 4000); if (!result.ok) throw new Error('This is not a BestForums server.'); remember(); notice('Server reached successfully.', 'success'); } catch (error) { notice(error.message, 'error'); } render(); }; $('#toggle-connection').onclick = () => { if (state.connected) state.socket?.close(); else connect(); render(); }; document.querySelectorAll('[data-room]').forEach(button => button.onclick = () => { state.selectedRoom = button.dataset.room; state.chatReplyTarget = null; render(); }); document.querySelectorAll('[data-reply-message]').forEach(message => message.onclick = event => { if (event.target.closest('button')) return; state.chatReplyTarget = { id: message.dataset.replyMessage, author: message.dataset.replyAuthor, username: message.dataset.replyUsername, nickname: message.dataset.replyNickname, text: message.dataset.replyText }; render(); $('#chat-input')?.focus(); }); document.querySelectorAll('.message-reply').forEach(button => button.onclick = () => { const message = button.closest('[data-reply-message]'); state.chatReplyTarget = { id: message.dataset.replyMessage, author: message.dataset.replyAuthor, username: message.dataset.replyUsername, nickname: message.dataset.replyNickname, text: message.dataset.replyText }; render(); $('#chat-input')?.focus(); }); $('#clear-chat-reply')?.addEventListener('click', () => { state.chatReplyTarget = null; render(); }); bindMessageForm(); }
function bindDms() { document.querySelectorAll('[data-dm]').forEach(button => button.onclick = () => { state.selectedDm = button.dataset.dm; markDmRead(state.selectedDm); render(); }); bindMessageForm(); }
function bindMessageForm() { const form = $('[data-message-form]'); if (!form) return; const input = $('input', form); input.oninput = () => { state.chatDraft = input.value; }; form.onsubmit = event => { event.preventDefault(); const text = input.value.trim(); if (!text) return; const kind = form.dataset.messageForm; const target = kind === 'dm' ? state.users.find(user => user.id === state.selectedDm) : null; const message = { id: id(), text, createdAt: new Date().toISOString(), replyTo: state.chatReplyTarget?.id || null, replyAuthor: state.chatReplyTarget?.author || null, replyUsername: state.chatReplyTarget?.username || null, replyNickname: state.chatReplyTarget?.nickname || null, replyText: state.chatReplyTarget?.text || null }; const sent = send({ type: 'chat', groupId: target ? groupId(state.me.id, target.id) : kind, message }); if (sent) { state.chatDraft = ''; state.chatReplyTarget = null; input.value = ''; } }; }
function bindProfile() {
  $('#logout').onclick = () => logout();
  const nicknameForm = $('#nickname-form'); const nicknameInput = $('#profile-nickname');
  const nicknameSubmit = $('#save-nickname'); const reminder = $('#nickname-save-reminder');
  const updateReminder = () => {
    const changed = nicknameInput.value.trim() !== (state.me.nickname || '');
    reminder.classList.toggle('unsaved', changed);
    reminder.textContent = changed ? 'Unsaved nickname. Click SAVE NICKNAME to apply it.' : 'Remember to click SAVE NICKNAME after changing your nickname. It will not appear to others until saved.';
  };
  nicknameInput.oninput = updateReminder;
  nicknameForm.onsubmit = async event => {
    event.preventDefault();
    const nickname = nicknameInput.value.trim();
    if (nickname.length > 32 || /[\r\n\t]/.test(nickname)) { notice('Display nicknames must be 32 characters or fewer and fit on one line.', 'error'); return render(); }
    nicknameSubmit.disabled = true; nicknameSubmit.textContent = 'SAVING NICKNAME…';
    try {
      const result = await request('/auth/profile', { method: 'POST', body: JSON.stringify({ nickname }) });
      state.me = { ...state.me, ...result.user, name: result.user.username };
      remember();
      state.users = await request('/users').then(value => value.users || state.users).catch(() => state.users);
      notice('Nickname saved.', 'success');
      render();
    } catch (error) {
      notice(error.message || 'Could not save nickname. Try again.', 'error');
      nicknameSubmit.disabled = false; nicknameSubmit.textContent = 'SAVE NICKNAME';
      render();
    }
  };

  const bioForm = $('#bio-form'); const bioInput = $('#profile-bio'); const bioFileInput = $('#bio-file');
  const bioPreview = $('#bio-preview'); const bioImageChoice = $('#bio-image-choice');
  bioInput.oninput = () => { state.bioDraft = bioInput.value; };
  bioFileInput.onchange = () => {
    const file = bioFileInput.files?.[0];
    if (state.bioImageUrl.startsWith('blob:')) URL.revokeObjectURL(state.bioImageUrl);
    state.bioImageFile = file || null; state.bioImageRemote = ''; state.bioImageRemoved = false;
    state.bioImageUrl = file ? URL.createObjectURL(file) : '';
    bioPreview.src = state.bioImageUrl || state.me.bioMedia || '';
    bioPreview.hidden = !file && !state.me.bioMedia;
    bioImageChoice.hidden = !file && !state.me.bioMedia;
    $('span', bioImageChoice).textContent = file?.name || 'Current bio image';
  };
  $('#remove-bio-image').onclick = () => {
    if (state.bioImageUrl.startsWith('blob:')) URL.revokeObjectURL(state.bioImageUrl);
    state.bioImageFile = null; state.bioImageRemote = ''; state.bioImageUrl = ''; state.bioImageRemoved = true;
    bioFileInput.value = ''; bioPreview.removeAttribute('src'); bioPreview.hidden = true; bioImageChoice.hidden = true;
  };
  bioForm.onsubmit = async event => {
    event.preventDefault();
    const bio = bioInput.value.trim();
    if (bio.length > 500) { notice('Bios must be 500 characters or fewer.', 'error'); return render(); }
    const submit = $('#save-bio'); submit.disabled = true; submit.textContent = 'SAVING BIO…';
    try {
      const body = { bio };
      if (state.bioImageRemoved) body.bioMedia = '';
      else if (state.bioImageRemote) body.bioMedia = state.bioImageRemote;
      else if (state.bioImageFile) body.bioMedia = await imageValue(state.bioImageFile, 480000);
      const result = await request('/auth/profile', { method: 'POST', body: JSON.stringify(body) });
      state.me = { ...state.me, ...result.user, name: result.user.username };
      state.bioDraft = null; state.bioImageFile = null; state.bioImageRemote = ''; state.bioImageRemoved = false; state.bioImageUrl = '';
      remember();
      state.users = await request('/users').then(value => value.users || state.users).catch(() => state.users);
      notice('Bio saved.', 'success'); render();
    } catch (error) {
      notice(error.message || 'Could not save your bio. Try again.', 'error');
      submit.disabled = false; submit.textContent = 'SAVE BIO'; render();
    }
  };

  const avatarForm = $('#avatar-form'); const avatarInput = $('#avatar-file');
  const chooseAvatar = $('#choose-avatar'); const saveAvatar = $('#save-avatar');
  avatarForm.onsubmit = async event => {
    event.preventDefault();
    if (!avatarInput.files?.length) { notice('Choose a profile picture first.', 'error'); return render(); }
    saveAvatar.disabled = true; saveAvatar.textContent = 'SAVING PICTURE…';
    try {
      const image = await imageValue(avatarInput, 500000);
      const result = await request('/auth/profile', { method: 'POST', body: JSON.stringify({ avatar: image }) });
      state.me = { ...state.me, ...result.user, name: result.user.username };
      remember();
      state.users = await request('/users').then(value => value.users || state.users).catch(() => state.users);
      notice('Profile picture saved.', 'success');
      render();
    } catch (error) {
      notice(error.message || 'Could not save profile picture. Try again.', 'error');
      saveAvatar.disabled = false; saveAvatar.textContent = 'SAVE PROFILE PICTURE';
      render();
    }
  };
  chooseAvatar.onclick = () => avatarInput.click();
  avatarInput.onchange = () => {
    const file = avatarInput.files?.[0];
    $('#avatar-filename').textContent = file?.name || '';
    saveAvatar.disabled = !file;
    if (file) saveAvatar.textContent = 'SAVE PROFILE PICTURE';
  };
}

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

if (validScannedServer) { remember(); history.replaceState(null, '', location.pathname); }
if (state.token && state.serverUrl) loadInitial().then(render).catch(error => { state.token = ''; state.me = null; remember(); notice(error.message, 'error'); renderAuth(); }); else {
  renderAuth();
  if (validScannedServer) request('/').then(result => { if (!result.ok) throw new Error('The scanned address is not a BestForums server.'); notice('Server connected. Sign in or create an account.', 'success'); }).catch(error => notice(error.message, 'error')).finally(renderAuth);
}
