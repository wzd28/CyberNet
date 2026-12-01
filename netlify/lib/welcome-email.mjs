// Welcome email for every NEW CyberNet AI account (website and iPhone app).
//
// No database migration: the "already welcomed" flag lives in the account's
// app_metadata (cn_welcome: { at, v: 1 }), which only the service key can
// write, so a user cannot clear it to get the email again.
//
// The welcome-email scheduled function runs this every 15 minutes:
//   1. list every sign-in account through the Supabase Auth admin API;
//   2. keep the ones created after the launch cutoff (so the accounts made
//      before this feature shipped are never emailed), with a confirmed email,
//      signed up or confirmed in the last 72 hours, not yet marked, and not
//      staff, App Review or test accounts;
//   3. for each (at most MAX_SENDS_PER_RUN per run, one at a time): write the
//      mark FIRST, and only if that worked, send the email through Resend.
//      What happens when something fails:
//      - Resend refused ONE address (400/422): nothing went out. The mark is
//        removed (with cn_welcome_refused_at, which moves that person to the
//        back of later queues) and the run carries on, so one bad address
//        never blocks the people behind it. Once another email in the same
//        run has gone out (proof that the key and the sender work), the
//        refused person is flagged failed: true and not tried again. Two
//        refusals in a row with no success in between look like a sender
//        problem, so the run stops and nobody is flagged.
//      - Resend refused for a reason that is not about one address (401, 403,
//        429, other 4xx): the mark is removed and the run stops; a later run
//        tries again.
//      - An unclear failure (5xx, timeout, 409): it may have gone out, so it is
//        never retried (the mark stays, flagged failed: true) and the run stops,
//        so an outage costs at most one person per run.
//      - The mark write for one account is refused (400/404/422, e.g. the
//        account was just deleted): that person is skipped and the run carries
//        on. Any other mark failure stops the run.
//      Problems are logged per person and reported to support@ once per run.
//      Resend's Idempotency-Key (cn-welcome-<user id>) also covers two runs
//      overlapping (the schedule and the manual trigger at the same moment).
//
// Settings (Netlify environment variables, all optional):
//   WELCOME_EMAILS=off           kill switch: nothing is marked or sent.
//   WELCOME_EMAIL_DRY_RUN=1      lists who WOULD be emailed; no writes, no mail.
//   WELCOME_EMAIL_CUTOFF=<ISO>   accounts created before this are never emailed
//                                (default DEFAULT_CUTOFF; an unreadable value
//                                falls back to the default, never to "none").
//   WELCOME_EMAIL_EXCLUDE=a@b.com,@domain.com   extra addresses / domains to skip.
// Staff are skipped through ADMIN_EMAILS (the existing admin allowlist) and the
// company domains below, the App Review demo account through
// REVIEW_ACCOUNT_EMAILS (the list app-tier.mjs already reads). Logs carry user ids and counts only, never addresses.

import { serviceFetch } from "./supabase.mjs";
import { hasAppleIdentity } from "./apple-siwa.mjs";
import { reportError } from "./report-error.mjs";
import { RETRY_TIGHT } from "./supabase-retry.mjs";

export const DEFAULT_CUTOFF = "2026-12-01T10:00:00Z";
export const WINDOW_HOURS = 72;
export const MAX_SENDS_PER_RUN = 15;
export const WELCOME_VERSION = 1;
export const WELCOME_FROM = "CyberNet AI <notifications@cybernetai.app>";
export const WELCOME_REPLY_TO = "support@cybernetai.app";
export const CTA_URL = "https://cybernetai.app/?try=1&utm_source=welcome_email&utm_medium=email&utm_campaign=welcome";
const RECOVERY_URL = "https://cybernetai.app/recovery";
const PRIVACY_URL = "https://cybernetai.app/privacy.html";
const SUPPORT = "support@cybernetai.app";
const RELAY_DOMAIN = "privaterelay.appleid.com";
const STAFF_DOMAINS = ["cybernetai.app", "markableuae.com"];
// Reserved test domains (RFC 2606 / 6761): mail there never reaches a person.
const TEST_DOMAINS = ["example.com", "example.org", "example.net"];
const TEST_TLDS = ["test", "invalid", "localhost", "example", "local"];
// Answers that are about one person, not the key, the sender or an outage.
const ADDRESS_REFUSALS = new Set([400, 422]);
const ACCOUNT_REFUSALS = new Set([400, 404, 422]);
const AUTH_PAGE_SIZE = 200;
const MAX_PAGES = 50;
const RETRY = { ...RETRY_TIGHT, label: "welcome-email" };

// Mutable on purpose so the tests can pin the clock and shorten timeouts.
// Netlify stops a scheduled function after 30 s: listing must end within
// listBudgetMs, a new person is only started before startGateMs, and each
// request (retry included) gives up after requestTimeoutMs. The slowest person
// makes three requests (mark, send, then a clear or a flag write: 3 x 3.5 s),
// so the last one started before 10 s ends by about 20.5 s, and the single
// error report after the loop (about 5.5 s) still ends well inside 30 s.
export const clock = { now: () => Date.now() };
export const limits = { listBudgetMs: 8000, startGateMs: 10000, requestTimeoutMs: 3500 };

function env(name) {
  try {
    return String(globalThis.Netlify?.env?.get?.(name) || process.env[name] || "").trim();
  } catch {
    try { return String(process.env[name] || "").trim(); } catch { return ""; }
  }
}

function log(event, fields = {}) {
  console.log(JSON.stringify({ tag: "cn_welcome", event, ...fields }));
}

function logError(event, fields = {}) {
  console.error(JSON.stringify({ tag: "cn_welcome", event, ...fields }));
}

/* ---------- who gets it ---------- */

export function welcomeCutoffMs() {
  const raw = env("WELCOME_EMAIL_CUTOFF");
  const parsed = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : Date.parse(DEFAULT_CUTOFF);
}

function domainOf(email) {
  const at = email.lastIndexOf("@");
  return at > 0 ? email.slice(at + 1) : "";
}

function inDomain(domain, base) {
  return domain === base || domain.endsWith(`.${base}`);
}

function excludeLists() {
  const listOf = (name) => env(name).split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
  const extra = listOf("WELCOME_EMAIL_EXCLUDE");
  return {
    addresses: new Set([...listOf("ADMIN_EMAILS"), ...listOf("REVIEW_ACCOUNT_EMAILS"), ...extra.filter((v) => !v.startsWith("@"))]),
    domains: [...STAFF_DOMAINS, ...extra.filter((v) => v.startsWith("@")).map((v) => v.slice(1)).filter(Boolean)]
  };
}

// null = send the welcome email; otherwise the reason it is skipped.
export function skipReason(user, { now = clock.now(), cutoffMs = welcomeCutoffMs(), lists = excludeLists() } = {}) {
  const email = String(user?.email || "").trim().toLowerCase();
  if (!email || !email.includes("@")) return "no_email";
  if (user.is_anonymous) return "anonymous";
  if (user.deleted_at) return "deleted";
  const bannedUntil = Date.parse(user.banned_until || "");
  if (Number.isFinite(bannedUntil) && bannedUntil > now) return "banned";
  const created = Date.parse(user.created_at || "");
  if (!Number.isFinite(created) || created < cutoffMs) return "before_cutoff";
  if (!user.email_confirmed_at) return "unconfirmed";
  // The window runs from the later of sign-up and confirmation, so someone who
  // confirms a few days after signing up is still welcomed.
  const confirmed = Date.parse(user.email_confirmed_at);
  const since = Math.max(created, Number.isFinite(confirmed) ? confirmed : created);
  if (now - since > WINDOW_HOURS * 3600e3) return "too_old";
  if (user.app_metadata?.cn_welcome) return "already_sent";
  const domain = domainOf(email);
  if (lists.addresses.has(email) || lists.domains.some((d) => inDomain(domain, d))) return "staff";
  if (TEST_DOMAINS.some((d) => inDomain(domain, d)) || TEST_TLDS.includes(domain.split(".").pop())) return "test_address";
  return null;
}

// Signed up with Apple (the iPhone app's sign-in) or through Apple's private relay.
export function isAppSignup(user) {
  const domain = domainOf(String(user?.email || "").toLowerCase());
  return hasAppleIdentity(user) || inDomain(domain, RELAY_DOMAIN);
}

/* ---------- the email ---------- */

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// No personal data goes into the email (names are user-editable), and there
// are no images, so there is nothing that can track an open.
export function buildWelcomeEmail({ app = false } = {}) {
  const subject = "Welcome to CyberNet AI: your first check takes 10 seconds";
  const preheader = "Paste a message, a link or a QR code and see if it is safe before you act.";
  const intro = "Thanks for joining CyberNet AI. Whenever something feels off, like a strange text, an email asking you to \"verify\" your account, or a link from someone you don't know, CyberNet checks it and tells you in plain words how risky it looks and what to do next.";
  const appLine = "On your phone? You can run the same checks right in the CyberNet AI iPhone app.";
  const tips = [
    ["Paste a text", "Copy a suspicious SMS, WhatsApp message or email and paste it in."],
    ["Check a link", "Paste the link before you open it. No need to click it first."],
    ["Scan a QR code", "Add a photo or screenshot of a QR code to see where it really leads."]
  ];
  const recoveryAsk = "Already clicked a link or shared your details?";
  const recoveryLink = "Open Recovery mode";
  const recoveryRest = "for step-by-step help with what to do next.";
  const help = `Questions? Just reply to this email or write to ${SUPPORT}.`;
  const why = "You are getting this one-time email because you created a CyberNet AI account.";
  const company = "CyberNet AI is operated by Marks Events FZ LLE.";

  const text = [
    "Welcome to CyberNet AI",
    "",
    intro,
    "",
    `Run your first check: ${CTA_URL}`,
    ...(app ? ["", appLine] : []),
    "",
    "3 quick tips",
    ...tips.map(([t, d], i) => `${i + 1}. ${t}: ${d}`),
    "",
    `${recoveryAsk} ${recoveryLink} ${recoveryRest}`,
    RECOVERY_URL,
    "",
    help,
    "",
    "The CyberNet AI team",
    "",
    "--",
    why,
    company,
    `Privacy policy: ${PRIVACY_URL}`
  ].join("\n");

  const p = "margin:0 0 16px 0;font-size:16px;line-height:1.6;color:#0f172a;";
  const small = "margin:0 0 6px 0;font-size:13px;line-height:1.6;color:#475569;";
  const link = "color:#0e7490;text-decoration:underline;";
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;">
  <tr><td style="padding:24px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
      <tr><td style="padding:32px 28px;">
        <p style="margin:0 0 8px 0;font-size:13px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#0e7490;">CyberNet AI</p>
        <h1 style="margin:0 0 16px 0;font-size:24px;line-height:1.3;color:#0f172a;">Welcome to CyberNet AI</h1>
        <p style="${p}">${escapeHtml(intro)}</p>
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px 0;">
          <tr><td style="border-radius:10px;background:#0e7490;">
            <a data-cta="primary" href="${escapeHtml(CTA_URL)}" style="display:inline-block;padding:14px 28px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">Run your first check</a>
          </td></tr>
        </table>
        ${app ? `<p style="${p}">${escapeHtml(appLine)}</p>` : ""}
        <h2 style="margin:8px 0 12px 0;font-size:18px;line-height:1.4;color:#0f172a;">3 quick tips</h2>
        <ol style="margin:0 0 20px 0;padding:0 0 0 22px;">
          ${tips.map(([t, d]) => `<li style="margin:0 0 10px 0;font-size:16px;line-height:1.6;color:#0f172a;"><strong>${escapeHtml(t)}:</strong> ${escapeHtml(d)}</li>`).join("\n          ")}
        </ol>
        <p style="${p}">${escapeHtml(recoveryAsk)} <a href="${RECOVERY_URL}" style="${link}">${escapeHtml(recoveryLink)}</a> ${escapeHtml(recoveryRest)}</p>
        <p style="${p}">Questions? Just reply to this email or write to <a href="mailto:${SUPPORT}" style="${link}">${SUPPORT}</a>.</p>
        <p style="margin:0;font-size:16px;line-height:1.6;color:#0f172a;">The CyberNet AI team</p>
      </td></tr>
      <tr><td style="padding:20px 28px;border-top:1px solid #e2e8f0;">
        <p style="${small}">${escapeHtml(why)}</p>
        <p style="${small}">${escapeHtml(company)} <a href="${PRIVACY_URL}" style="color:#475569;text-decoration:underline;">Privacy policy</a></p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
  return { subject, text, html };
}

/* ---------- Supabase Auth admin API ---------- */

async function listAllUsers(deadline) {
  const users = [];
  const seen = new Set();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    if (Date.now() > deadline) throw new Error("Listing the accounts took too long.");
    const response = await serviceFetch(`/auth/v1/admin/users?page=${page}&per_page=${AUTH_PAGE_SIZE}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(limits.requestTimeoutMs)
    }, RETRY);
    if (!response.ok) throw new Error(`Supabase Auth refused to list the accounts (HTTP ${response.status}).`);
    const body = await response.json().catch(() => null);
    const list = Array.isArray(body) ? body : Array.isArray(body?.users) ? body.users : null;
    if (!list) throw new Error("Supabase Auth sent an unexpected answer when listing the accounts.");
    // Stop on an empty page (or once the reported total is reached), never on
    // a short one: Supabase may hand out fewer per page than asked for.
    if (!list.length) return users;
    for (const user of list) {
      if (user?.id && !seen.has(user.id)) {
        seen.add(user.id);
        users.push(user);
      }
    }
    const total = Number(response.headers.get("x-total-count"));
    if (response.headers.get("x-total-count") && Number.isFinite(total) && users.length >= total) return users;
  }
  throw new Error(`Listing the accounts did not finish after ${MAX_PAGES} pages.`);
}

// Writes the whole app_metadata back (existing keys kept) with cn_welcome set.
// mark = null removes it (Supabase deletes a key sent as null). extra adds
// other keys (cn_welcome_refused_at).
async function writeMark(user, mark, extra = {}) {
  try {
    const response = await serviceFetch(`/auth/v1/admin/users/${encodeURIComponent(user.id)}`, {
      method: "PUT",
      body: JSON.stringify({ app_metadata: { ...(user.app_metadata || {}), ...extra, cn_welcome: mark } }),
      signal: AbortSignal.timeout(limits.requestTimeoutMs)
    }, RETRY);
    return { ok: response.ok, status: response.status };
  } catch (error) {
    return { ok: false, status: 0, detail: String(error?.message || error).slice(0, 200) };
  }
}

async function sendWelcome(user, email, apiKey) {
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `cn-welcome-${user.id}`
      },
      body: JSON.stringify({
        from: WELCOME_FROM,
        reply_to: WELCOME_REPLY_TO,
        to: [String(user.email).trim()],
        subject: email.subject,
        text: email.text,
        html: email.html
      }),
      signal: AbortSignal.timeout(limits.requestTimeoutMs)
    });
    return { ok: response.ok, status: response.status };
  } catch (error) {
    return { ok: false, status: 0, detail: String(error?.message || error).slice(0, 200) };
  }
}

/* ---------- the run ---------- */

// Never throws. Returns a summary without email addresses, except
// wouldSend[].email on a dry run (only the token-guarded trigger returns it).
export async function runWelcomeEmails({ trigger = "schedule", dryRun = false, now = clock.now() } = {}) {
  const started = Date.now();
  const dry = dryRun || /^(1|true|yes|on)$/i.test(env("WELCOME_EMAIL_DRY_RUN"));

  if (/^(off|0|false|no)$/i.test(env("WELCOME_EMAILS"))) {
    log("off", { trigger });
    return { status: "off" };
  }
  const apiKey = env("RESEND_API_KEY");
  if (!dry && !apiKey) {
    console.warn("CyberNet welcome email is off: RESEND_API_KEY is not set.");
    return { status: "skipped", reason: "RESEND_API_KEY is not set" };
  }

  let users;
  try {
    users = await listAllUsers(started + limits.listBudgetMs);
  } catch (error) {
    const message = String(error?.message || error);
    if (/environment variables are not configured/i.test(message)) {
      console.warn("CyberNet welcome email is off: the Supabase server variables are not set.");
      return { status: "skipped", reason: "Supabase is not configured" };
    }
    logError("list_failed", { trigger, detail: message.slice(0, 200) });
    await reportError(message, { fn: "welcome-email", label: "Welcome emails: could not list accounts" });
    return { status: "failed", error: message };
  }

  const cutoffMs = welcomeCutoffMs();
  const lists = excludeLists();
  const skipped = {};
  const eligible = [];
  for (const user of users) {
    const reason = skipReason(user, { now, cutoffMs, lists });
    if (reason) skipped[reason] = (skipped[reason] || 0) + 1;
    else eligible.push(user);
  }
  // People never tried go first; anyone an earlier run could not reach goes to
  // the back, oldest refusal first, so nobody can hold up the queue.
  const refusedAt = (u) => Date.parse(u.app_metadata?.cn_welcome_refused_at || "") || 0;
  eligible.sort((a, b) => refusedAt(a) - refusedAt(b));

  if (dry) {
    const wouldSend = eligible.map((u) => ({ id: u.id, email: String(u.email).trim(), variant: isAppSignup(u) ? "app" : "web", created_at: u.created_at }));
    log("dry_run", { trigger, considered: users.length, eligible: eligible.length, skipped });
    return { status: "dry_run", considered: users.length, eligible: eligible.length, skipped, wouldSend };
  }

  let sent = 0;
  let failed = 0;
  let processed = 0;
  let strikes = 0; // address refusals since the last email that went out
  let pending = []; // refused addresses waiting for proof that the sender works
  let problem = ""; // the first problem of the run, reported once at the end
  for (const user of eligible) {
    if (processed >= MAX_SENDS_PER_RUN || Date.now() - started > limits.startGateMs) break;
    processed += 1;
    const app = isAppSignup(user);
    const mark = { at: new Date(now).toISOString(), v: WELCOME_VERSION };

    const marked = await writeMark(user, mark);
    if (!marked.ok) {
      failed += 1;
      const onePerson = ACCOUNT_REFUSALS.has(marked.status);
      logError("mark_failed", { trigger, user: user.id, status: marked.status, detail: marked.detail, next: onePerson ? "skip_person" : "stop" });
      problem ||= `Could not mark an account before its welcome email (HTTP ${marked.status}); it was not sent and will be tried again next run.`;
      if (onePerson) continue;
      break;
    }
    const before = user.app_metadata || {};
    user.app_metadata = { ...before, cn_welcome: mark };

    const result = await sendWelcome(user, buildWelcomeEmail({ app }), apiKey);
    if (result.ok) {
      sent += 1;
      strikes = 0;
      log("sent", { trigger, user: user.id, variant: app ? "app" : "web" });
      // The key and the sender work, so the earlier refusals were about those
      // addresses: flag them so they are not tried again.
      for (const { user: refused, status } of pending) {
        const flag = { at: new Date(now).toISOString(), v: WELCOME_VERSION, failed: true, refused: status };
        const flagged = await writeMark(refused, flag);
        if (flagged.ok) refused.app_metadata = { ...(refused.app_metadata || {}), cn_welcome: flag };
        else logError("flag_failed", { trigger, user: refused.id, status: flagged.status, detail: flagged.detail });
      }
      pending = [];
      continue;
    }
    failed += 1;
    if (ADDRESS_REFUSALS.has(result.status)) {
      // Nothing went out. Unmark, send this person to the back of later
      // queues, and carry on, unless this is the second refusal in a row.
      strikes += 1;
      const extra = { cn_welcome_refused_at: new Date(now).toISOString() };
      user.app_metadata = { ...before, ...extra };
      const cleared = await writeMark({ ...user, app_metadata: before }, null, extra);
      if (!cleared.ok) logError("unmark_failed", { trigger, user: user.id, status: cleared.status, detail: cleared.detail });
      logError("send_failed", { trigger, user: user.id, status: result.status, detail: result.detail, next: strikes >= 2 ? "stop" : "next_person" });
      problem ||= `Resend refused a welcome email (HTTP ${result.status}). If this keeps happening for everyone, check the notifications@ sender in Resend.`;
      pending.push({ user, status: result.status });
      if (strikes >= 2) break;
      continue;
    }
    // Any other 4xx (except 409, "the same key is being sent right now") is a
    // clear refusal about the key, the sender or the rate: nothing went out,
    // so the mark is removed for a later run and the run stops.
    const refused = result.status >= 400 && result.status < 500 && result.status !== 409;
    logError("send_failed", { trigger, user: user.id, status: result.status, detail: result.detail, retry: refused });
    if (refused) {
      user.app_metadata = before;
      const cleared = await writeMark(user, null);
      if (!cleared.ok) logError("unmark_failed", { trigger, user: user.id, status: cleared.status, detail: cleared.detail });
      problem ||= `Resend refused a welcome email (HTTP ${result.status}); check RESEND_API_KEY and the notifications@ sender. It will be tried again next run.`;
    } else {
      await writeMark(user, { ...mark, failed: true });
      problem ||= `A welcome email may not have gone out (HTTP ${result.status || "timeout"}). It is not retried, so nobody gets it twice.`;
    }
    break;
  }
  if (problem) await reportError(problem, { fn: "welcome-email", label: "Welcome email not sent" });

  const summary = { status: "done", considered: users.length, eligible: eligible.length, sent, failed, remaining: eligible.length - processed, skipped };
  log("done", { trigger, ...summary, ms: Date.now() - started });
  return summary;
}
