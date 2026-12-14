# BestForums Web

This is the standalone browser client. Users open it in a normal browser and do
not need Expo Go or the BestForums mobile app. It uses the same Node server,
SQLite database, accounts, posts, replies, direct messages, Lobby chat, and
profile pictures as the mobile client.

## Run on a local Wi-Fi network

From the repository root, start both services with one command:

```bash
npm install
npm run lan-server
```

The command starts the API on port 3000 and the browser client on port 5173. It
reuses an existing BestForums server. If port 3000 belongs to another service,
it selects the next free API port. Scan the browser QR printed in the terminal
with the phone camera to open BestForums Web and prefill the proxied server
address. Create an account or sign in; Expo is not required.

You can open the standalone browser client using the URL printed at startup.
Allow the selected API and browser ports through the computer's private-network
firewall so other devices on the same Wi-Fi can reach them.

## What is included

- Persistent server accounts and sessions
- Home forum posts, pictures, location coordinates, comments, replies, edit,
  and delete for a user's own posts
- Direct Messages and LAN Lobby WebSocket chat
- Profile-picture upload
- Responsive Windows-98-inspired monochrome layout

For Internet use, configure the HTTPS reverse proxy described in
`../docs/INTERNET_HOSTING.md` and start the server with
`BESTFORUMS_PUBLIC_URL=https://YOUR_DOMAIN npm run lan-server`. The browser QR
will then open the HTTPS site and use its matching `wss://` server address.
Do not expose port 3000 directly to the public Internet.

For Internet hosting, use the integrated client through Caddy as described in
`../docs/INTERNET_HOSTING.md`; the standalone preview server is for local
development and LAN use.

## KLIPY GIF search

The post and reply composers include a KLIPY GIF search panel. Copy
`config.local.example.js` to `config.local.js` and put your KLIPY app key in
that local file. `config.local.js` is git-ignored. KLIPY requires API calls to
come directly from the browser, so the app key is visible to web users; restrict
it in the KLIPY Partner Dashboard and do not put a private server credential in
this file. GIF media is loaded directly from KLIPY, and the search panel shows
the required “Search KLIPY” placeholder and provider attribution.
