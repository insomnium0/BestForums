# BestForums Web

This is a separate browser version of BestForums. It uses the existing
`../server/index.js` server, SQLite database, accounts, posts, replies, direct
messages, Lobby chat, and profile pictures—there is no second database.

## Run locally

From the repository root, use two terminals:

```bash
npm run lan-server
npm run web
```

Open `http://localhost:5173` in a browser. To open it from a different device
on the same Wi-Fi, replace `localhost` with this computer's Wi-Fi IP address,
for example `http://192.168.1.10:5173`.

On the sign-in page, enter the BestForums server address shown when you start
the LAN server (for example `ws://192.168.1.10:3000`). This address is stored
only in that browser. You can change and test it later from **Local
Communities**.

## What is included

- Persistent server accounts and sessions
- Home forum posts, pictures, location coordinates, comments, replies, edit,
  and delete for a user's own posts
- Direct Messages and LAN Lobby WebSocket chat
- Profile-picture upload
- Responsive Windows-98-inspired monochrome layout

The browser version needs a secure `https://` page and `wss://` server before
it can connect across the public Internet. On one LAN, `http://` and `ws://`
work when the computer firewall permits ports 5173 and 3000.
