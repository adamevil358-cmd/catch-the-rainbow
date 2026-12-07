# Catch the Rainbow

Anonymous group chat where pseudonyms trade places after every message.

## Folder map
| Path | What it does |
|---|---|
| `server.js` | Starts Express and Socket.IO, security headers, pages |
| `db/schema.sql` | Tables, plus the locked `join_room` and `accept_message` functions |
| `src/chat.js` | Real-time events and the 30-second grace period |
| `src/routes.js` | Room creation, uploads, protected media |
| `src/admin.js` | Admin login and dashboard API |
| `src/storage.js` | Backblaze B2 (or `./uploads` on your computer) |
| `public/` | HTML, CSS and browser JavaScript |

## Run it on your computer
1. Install Node.js 22.9 or newer.
2. Create a free project at neon.tech and copy its connection string.
3. Copy `.env.example` to `.env` and paste the string into `DATABASE_URL`.
4. `npm install`
5. `npm run hash-password`, then paste the result into `ADMIN_PASSWORD_HASH`.
6. `npm start`, then open http://localhost:3000 (admin: `/admin`).

Tables are created automatically. To test with two people, use a normal window and a private window
(two tabs in the same window count as one person). `npm test` runs the unit tests.

## Backblaze B2
1. Create a **private** bucket.
2. Create an application key limited to that bucket, with read and write access.
3. Fill in the five `B2_*` values. The endpoint looks like `https://s3.REGION.backblazeb2.com`.

## Deploy on Render
1. Put this folder in a GitHub repository (`.env` is already ignored).
2. In Render choose **New > Blueprint** and select the repository.
3. Enter the secret values when asked. Use a separate Neon database from your test one if you can.
4. `APP_URL` is only needed for a custom domain (for example `https://chat.example.com`);
   otherwise Render's address is used automatically.

## How identities work
- Each browser gets a random ID in an HttpOnly cookie. Only its hash is stored.
- When a message is accepted, the database locks the room, saves the message with the sender's
  current name, then shuffles names so nobody keeps their own. This is one transaction.
- Browsers receive only their own name, a sorted list of names in the room, and a "mine" flag on
  their own messages.
- A disconnected person keeps a seat for 30 seconds. "Leave room" frees it immediately.
- History starts at a person's first join (the latest 200 messages are loaded).

## Limits of the anonymity
- With two people, each can work out who the other is. Small groups give weak anonymity.
- Someone who watches the name list while a person joins or leaves can learn something.
- The server owner can read the database, including who sent what.
- Photos are re-encoded to remove location data. **Videos are not**, so their hidden metadata stays.
- Clearing cookies creates a new participant.

## Other notes
- Run only **one** server instance: presence and rate limits are kept in memory.
- Render's free plan sleeps when idle, so the first visit can be slow.
