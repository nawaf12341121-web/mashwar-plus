# Madar Collector

A separate, read-only MTProto process for collecting messages from explicitly approved Telegram groups into the existing Mashwar Plus Supabase tables.

## Safety and scope

- Uses the separate Telegram account **Madar** only.
- Never sends messages, joins groups, or replies.
- Reads only chats whose rows in `public.sources` have both `is_enabled = true` and `permission_status = 'approved'`.
- Stores text messages in `public.incoming_messages` with `classification = 'pending'`; it does not decide that a message is a real trip.
- Uses the existing unique key `(telegram_chat_id, telegram_message_id)` to ignore duplicates.
- Does not change the Cloudflare Worker or any existing database schema.
- Uses the Supabase service-role key only on the server. Never put it in a browser or Git.

## Railway setup

Set the service Root Directory to `/madar-collector`, then add these Railway Variables:

- `TG_API_ID`
- `TG_API_HASH`
- `TG_SESSION` (generated locally; treat it like a password)
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

Optional:

- `SOURCE_REFRESH_MS=60000`
- `MAX_MESSAGE_CHARS=10000`

The start command is `npm start`. The service exposes `GET /health`.

## Generate the Madar session locally

On a trusted computer with Node.js 20+:

1. Open a terminal inside this folder.
2. Set `TG_API_ID` and `TG_API_HASH` in the local shell environment.
3. Run `npm install`.
4. Run `npm run session:generate` and complete the Telegram prompts for **Madar**.
5. The script writes the session to the ignored local file `.session`; it does not print the session.
6. Copy the contents of `.session` directly into Railway's `TG_SESSION` variable. Never send it in chat or commit it.

Do not use the main Telegram account's API credentials or session.

## Enable a source

A group is collected only after its row in `public.sources` has the exact Telegram chat ID, `permission_status = 'approved'`, and `is_enabled = true`. Keep unapproved or unverified groups disabled. The collector refreshes this allowlist every minute.

The current collector stores candidate messages as pending. Classification, trip extraction, and captain matching remain separate processing stages.
