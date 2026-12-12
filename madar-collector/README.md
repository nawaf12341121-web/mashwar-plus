# Madar Collector

A separate read-only MTProto process for collecting customer trip and delivery requests from Telegram groups the Madar account has joined.

## Processing flow

- Uses the separate Telegram account **Madar**.
- Discovers public supergroups already present in the account's dialogs (up to 500 per sync).
- Newly discovered groups are inserted as **pending and disabled**. Discovery never grants collection approval by itself.
- Only sources already marked enabled and approved in Supabase are processed.
- Ignores private chats, direct messages, and broadcast channels.
- Applies a conservative local Arabic keyword filter. Messages that fail it are ignored and their text is not stored.
- Resolves the sender from Telegram's structured `fromId` peer, resolves it to a Telegram `User`, and verifies that both user IDs match.
- Rejects missing, mismatched, anonymous, channel-based, or unresolved sender identities.
- Requires a public Telegram username so the delivered trip can include a `https://t.me/<username>` contact link. A numeric ID alone is not treated as a verified contact link.
- Sends verified candidates to the private Mashwar Worker intake endpoint. The collector does not write candidate message text into Supabase.
- The Worker applies AI classification and stores only clear customer requests with a supported origin and destination city and a public Telegram contact link.
- Rejected, ambiguous, advertisement, unsupported-city, and contact-ineligible messages are not stored as incoming message text or trips.
- The collector never sends messages or replies in source groups.

## Railway setup

Set the service Root Directory to `/madar-collector`, start command to `npm start`, and configure:

- `TG_API_ID`
- `TG_API_HASH`
- `TG_SESSION` (generated locally; treat it like a password)
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `MASHWAR_INGEST_URL` (the Mashwar Worker `/internal/ingest-trip` endpoint)
- `MASHWAR_INGEST_SECRET` (must match the Worker secret)

Optional:

- `SOURCE_REFRESH_MS=60000`
- `MAX_MESSAGE_CHARS=10000`

The service exposes `GET /health`.

Never commit `.env` or `.session`, and never put the Supabase service-role key in a browser or public client.

## Important

This branch is staging only. Do not deploy it to Railway until the required variables are configured and the end-to-end test plan has passed. AI inference uses the Workers AI binding on the Mashwar Worker. Telegram username links open a chat/profile; Telegram privacy settings may still affect whether the recipient accepts a message.
