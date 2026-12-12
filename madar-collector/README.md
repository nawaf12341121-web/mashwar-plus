# Madar Collector

A separate read-only MTProto process for collecting customer trip and delivery requests from Telegram groups that the Madar account has joined.

## What it does

- Uses the separate Telegram account **Madar**.
- Discovers public supergroups already present in the account's Telegram dialogs (up to 500 per sync).
- Adds discovered public supergroups to `public.sources` without duplicating existing source rows.
- Does not join groups, send messages, or reply.
- Ignores private chats, direct messages, and broadcast channels.
- Applies a conservative Arabic keyword filter locally before storage; only messages with both trip/delivery terms and a clear customer-need phrase are stored.
- Verifies the sender from Telegram's structured `fromId` peer, resolves it to a Telegram `User`, and confirms the resolved user ID matches the peer ID before storing.
- Rejects messages with missing, mismatched, anonymous, channel-based, or unresolved sender identity; stores the verified sender ID and username when available.
- Skips clear driver/service advertisements and messages without a clear request phrase.
- Stores accepted messages in `public.incoming_messages` with `classification = 'trip_request'` and `processing_status = 'received'`.
- Uses the existing unique key `(telegram_chat_id, telegram_message_id)` to ignore duplicates.
- Keeps the Supabase service-role key server-side only.

## Filtering notes

The filter is rule-based and runs locally; it does not call an AI service or add usage costs. It is intentionally conservative: a genuine request written without a recognizable request phrase may be skipped, and wording in group messages can vary. Review test messages and adjust the keyword rules based on real examples before relying on it as a complete classifier.

The collector only filters and stores incoming requests. It does **not yet** create rows in `trips`, match captains, or deliver notifications through the Mashwar Plus bot. Those are separate downstream steps and must be implemented and tested before the product can be described as fully automated.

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
