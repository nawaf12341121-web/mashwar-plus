import { readFileSync } from "node:fs";

function loadLocalEnv() {
  const content = readFileSync(".env", "utf8");
  for (const line of content.split(/\\r?\\n/)) {
    const match = line.match(/^\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(.*)\\s*$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    else value = value.replace(/\\s+#.*$/, "");
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadLocalEnv();
\nimport { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { readFile, writeFile, chmod } from "node:fs/promises";
import { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions";

const apiId = Number(process.env.TG_API_ID);
const apiHash = process.env.TG_API_HASH;
if (!Number.isSafeInteger(apiId) || apiId <= 0 || !apiHash) {
  throw new Error("Set TG_API_ID and TG_API_HASH in your local .env file first.");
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

  // Keep the session local and ignored by Git; never print it.
  await writeFile(".session", session + "\n", { encoding: "utf8", mode: 0o600 });
  await chmod(".session", 0o600);

  // Also update the local ignored .env so the normal start command can use it.
  let env = await readFile(".env", "utf8");
  if (/^TG_SESSION=.*$/m.test(env)) {
    env = env.replace(/^TG_SESSION=.*$/m, () => "TG_SESSION=" + session);
  } else {
    env = env.replace(/\s*$/, "") + "\nTG_SESSION=" + session + "\n";
  }
  await writeFile(".env", env, { encoding: "utf8", mode: 0o600 });
  await chmod(".env", 0o600);

  console.log("Telegram session saved locally to .session and .env. Do not share or commit either file.");
} finally {
  rl.close();
  await client.disconnect().catch(() => {});
}
