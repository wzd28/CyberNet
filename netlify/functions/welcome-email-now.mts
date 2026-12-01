// Optional manual trigger for the welcome emails (same pattern as backup-now):
//
//   POST /api/welcome-email-now          header x-welcome-token: <WELCOME_TRIGGER_TOKEN>
//   POST /api/welcome-email-now?dry=1    lists who WOULD be emailed; sends nothing
//
// It answers 404 to everything unless WELCOME_TRIGGER_TOKEN is set (at least
// 32 characters) and the request is a POST carrying exactly that token, so
// without the variable the endpoint does not exist. Only the dry run returns
// addresses, and only to the holder of the token.
import { MIN_TRIGGER_TOKEN_LENGTH, tokenMatches } from "../lib/backup.mjs";
import { runWelcomeEmails } from "../lib/welcome-email.mjs";

function env(name) {
  try {
    return String(globalThis.Netlify?.env?.get?.(name) || process.env[name] || "").trim();
  } catch {
    return String(process.env[name] || "").trim();
  }
}

const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

function notFound() {
  return new Response(JSON.stringify({ error: "Not found." }), { status: 404, headers });
}

export default async (request) => {
  const expected = env("WELCOME_TRIGGER_TOKEN");
  if (!expected) return notFound();
  if (expected.length < MIN_TRIGGER_TOKEN_LENGTH) {
    console.warn(`CyberNet welcome-email-now is off: WELCOME_TRIGGER_TOKEN is shorter than ${MIN_TRIGGER_TOKEN_LENGTH} characters.`);
    return notFound();
  }
  if (request.method !== "POST") return notFound();
  if (!tokenMatches(request.headers.get("x-welcome-token"), expected)) return notFound();

  const dry = /^(1|true|yes)$/i.test(new URL(request.url).searchParams.get("dry") || "");
  const result = await runWelcomeEmails({ trigger: "manual", dryRun: dry });
  return new Response(JSON.stringify(result), {
    status: result.status === "failed" ? 502 : 200,
    headers
  });
};

export const config = {
  path: "/api/welcome-email-now"
};
