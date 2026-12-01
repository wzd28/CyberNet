// Welcome email for new sign-ups, every 15 minutes.
//
// Netlify scheduled functions run only on the published production deploy
// (never on Deploy Previews or branch deploys) and stop after 30 seconds, so
// the run lists accounts for at most 8 s, starts nobody new after 10 s (the
// last one ends by about 21 s, the error report by about 26 s) and sends at
// most 15 emails; the next run picks up the rest. They cannot be called through a URL: use "Run now" on
// this function's page in Netlify, or the optional /api/welcome-email-now
// trigger (which also has a dry run). All the work is in
// netlify/lib/welcome-email.mjs, which lists the settings.
import { runWelcomeEmails } from "../lib/welcome-email.mjs";

export default async () => {
  const result = await runWelcomeEmails({ trigger: "schedule" });
  // Never return addresses from the schedule: the dry-run list keeps ids only.
  const body = result.status === "dry_run"
    ? { ...result, wouldSend: result.wouldSend.map(({ id, variant }) => ({ id, variant })) }
    : result;
  return new Response(JSON.stringify(body), {
    status: result.status === "failed" ? 500 : 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
};

export const config = {
  schedule: "*/15 * * * *"
};
