import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { writeFile, chmod } from "node:fs/promises";
import { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions";

const apiId = Number(process.env.TG_API_ID);
const apiHash = process.env.TG_API_HASH;
if (!Number.isSafeInteger(apiId) || apiId <= 0 || !apiHash) {
  throw new Error("Set TG_API_ID and TG_API_HASH in your local environment first.");
}

const rl = createInterface({ input: stdin, output: stdout });
const client = new TelegramClient(new StringSession(""), apiId, apiHash, { connectionRetries: 5 });

try {
  await client.start({
    phoneNumber: () => rl.question("Madar phone number (international format): "),
    phoneCode: () => rl.question("Telegram login code: "),
    password: () => rl.question("Telegram 2FA password (if enabled): "),
    onError: (error) => console.error("Telegram login error:", error.message)
  });

  const session = client.session.save();
  if (!session) throw new Error("Telegram did not return a session string.");

  await writeFile(".session", session + "\n", { encoding: "utf8", mode: 0o600 });
  await chmod(".session", 0o600);
  console.log("Session saved locally to madar-collector/.session. Do not share it or commit it.");
} finally {
  rl.close();
  await client.disconnect().catch(() => {});
}
