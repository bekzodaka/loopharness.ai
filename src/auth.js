import fs from "node:fs";
import readline from "node:readline/promises";
import { spawnSync, execSync } from "node:child_process";
import Anthropic from "@anthropic-ai/sdk";
import { HOME, CREDENTIALS_FILE, ensureDirs } from "./store.js";

const CONSOLE_KEYS_URL = "https://console.anthropic.com/settings/keys";

export function storedApiKey() {
  try {
    const creds = JSON.parse(fs.readFileSync(CREDENTIALS_FILE, "utf8"));
    return creds.apiKey || null;
  } catch {
    return null;
  }
}

export function buildClient() {
  const stored = storedApiKey();
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN && stored) {
    return new Anthropic({ apiKey: stored });
  }
  // Zero-config client: resolves ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN,
  // or an `ant auth login` OAuth profile automatically.
  return new Anthropic();
}

async function credentialsWork(client) {
  try {
    await client.models.list();
    return true;
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return false;
    if (err instanceof Anthropic.APIConnectionError) {
      throw new Error("Could not reach the Anthropic API — check your network connection.");
    }
    // Any other API response means the credential was accepted.
    return true;
  }
}

function hasAntCli() {
  const which = spawnSync("which", ["ant"], { encoding: "utf8" });
  return which.status === 0;
}

function openInBrowser(url) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    execSync(`${opener} ${JSON.stringify(url)}`, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export async function login() {
  ensureDirs();

  if (hasAntCli()) {
    console.log("Opening the Anthropic login page in your browser (via `ant auth login`)...");
    const result = spawnSync("ant", ["auth", "login"], { stdio: "inherit" });
    if (result.status === 0) {
      console.log("✓ Logged in. loopharness will use your Anthropic profile automatically.");
      return buildClient();
    }
    console.log("`ant auth login` did not complete — falling back to API-key login.\n");
  }

  console.log("Opening the Anthropic Console so you can create an API key...");
  if (!openInBrowser(CONSOLE_KEYS_URL)) {
    console.log(`Visit: ${CONSOLE_KEYS_URL}`);
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const apiKey = (await rl.question("Paste your Anthropic API key: ")).trim();
  rl.close();
  if (!apiKey) throw new Error("No API key provided.");

  fs.writeFileSync(CREDENTIALS_FILE, JSON.stringify({ apiKey }, null, 2) + "\n", { mode: 0o600 });
  console.log(`✓ Saved to ${CREDENTIALS_FILE}`);
  return buildClient();
}

/**
 * Returns an authenticated Anthropic client, running the interactive
 * login flow on first use if no working credential is found.
 */
export async function ensureAuth({ interactive = true } = {}) {
  const client = buildClient();
  if (await credentialsWork(client)) return client;

  if (!interactive) {
    throw new Error(
      "No working Anthropic credentials. Run `loopharness login`, set ANTHROPIC_API_KEY, or use `ant auth login`."
    );
  }
  console.log("No Anthropic credentials found — let's get you signed in.\n");
  const authed = await login();
  if (!(await credentialsWork(authed))) {
    throw new Error("The provided credentials were rejected by the Anthropic API.");
  }
  return authed;
}

export function authStatus() {
  if (process.env.ANTHROPIC_API_KEY) return "environment variable ANTHROPIC_API_KEY";
  if (process.env.ANTHROPIC_AUTH_TOKEN) return "environment variable ANTHROPIC_AUTH_TOKEN";
  if (storedApiKey()) return `stored API key (${CREDENTIALS_FILE})`;
  if (hasAntCli()) return "Anthropic CLI profile (if logged in via `ant auth login`)";
  return `none — run \`loopharness login\` (config dir: ${HOME})`;
}
