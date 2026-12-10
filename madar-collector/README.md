# Madar Collector

A separate read-only MTProto process for collecting new text messages from public Telegram supergroups that the Madar user account has already joined.

## What it does

- Uses the separate Telegram account **Madar**.
- Discovers public supergroups already present in the account's Telegram dialogs (up to 500 per sync).
- Adds discovered public supergroups to `public.sources` without duplicating existing source rows.
- Does not join groups, send messages, or reply.
- Ignores private chats, direct messages, and broadcast channels.
- Stores incoming text messages from enabled sources in `public.incoming_messages` with `classification = 'pending'` and `processing_status = 'received'`.
- Uses the existing unique key `(telegram_chat_id, telegram_message_id)` to ignore duplicates.
- Keeps the Supabase service-role key server-side only.

## Important current limitation

This process is the collection stage only. It does **not yet** classify a message as a confirmed trip, create a row in `trips`, match captains, or deliver a notification through the Mashwar Plus bot. Those are separate downstream steps and must be implemented and tested before the product can be described as fully automated.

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

Never commit `.env` or `.session`, and never put the Supabase service-role key in a browser or public client.
