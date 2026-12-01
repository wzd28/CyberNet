// Welcome email for new sign-ups (netlify/lib/welcome-email.mjs, the
// welcome-email scheduled function and the welcome-email-now trigger).
// No network: fetch and Netlify.env are stubbed; nothing reaches Supabase or Resend.
//
//   node tests/run-welcome-email.mjs
let failures = 0;
let checks = 0;
function check(id, actual, expected) {
  checks++;
  const ok = typeof expected === "function" ? expected(actual) : JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failures++;
    process.stdout.write(`[${id}] FAIL got ${JSON.stringify(actual)?.slice(0, 600)}${typeof expected === "function" ? "" : ` expected ${JSON.stringify(expected)?.slice(0, 300)}`}\n`);
  }
}

const SUPABASE = "https://stub-project.supabase.test";
const BASE_ENV = {
  SUPABASE_URL: SUPABASE,
  SUPABASE_ANON_KEY: "stub-anon",
  SUPABASE_SERVICE_ROLE_KEY: "stub-service",
  RESEND_API_KEY: "stub-resend",
  ADMIN_EMAILS: "Owner@Example.org, boss@gmail.test",
  ERROR_ALERTS: "off"
};
let ENV = { ...BASE_ENV };
globalThis.Netlify = { env: { get: (name) => ENV[name] } };
const logs = [];
console.error = (...a) => logs.push(a.join(" "));
console.warn = (...a) => logs.push(a.join(" "));
console.log = (...a) => logs.push(a.join(" "));

// A fixed "now" well after the default cutoff.
const NOW = Date.parse("2026-12-02T12:00:00Z");
const hoursAgo = (h) => new Date(NOW - h * 3600e3).toISOString();
let seq = 0;
function user(over = {}) {
  seq++;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    email: `person${seq}@mail.test-inbox.com`,
    created_at: hoursAgo(1),
    email_confirmed_at: hoursAgo(1),
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: {},
    identities: [],
    ...over
  };
}

// Stub state
let users = [];
let mails = [];
let puts = [];
let order = [];
let listDown = false;
let putDown = false;
let mailDown = false;
let mailStatus = 500; // the status Resend answers with while mailDown
let pageCap = Infinity; // Supabase may cap per_page below what was asked
let mailFailFor = new Map(); // address -> status Resend refuses that one address with
let putFailFor = new Map(); // user id -> status Supabase refuses that one account's write with
const PER_PAGE_SEEN = [];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  const method = (init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers || {});
  if (url.hostname === "api.resend.com") {
    const body = JSON.parse(init.body);
    order.push(`mail:${body.to[0]}`);
    if (mailDown) return json({ message: "resend down" }, mailStatus);
    if (mailFailFor.has(body.to[0])) return json({ message: "refused" }, mailFailFor.get(body.to[0]));
    mails.push({ body, idem: headers.get("idempotency-key"), auth: headers.get("authorization") });
    return json({ id: `mail-${mails.length}` });
  }
  if (url.origin !== SUPABASE) throw new Error(`unexpected fetch ${url}`);
  if (headers.get("authorization") !== "Bearer stub-service") return json({ message: "no service key" }, 401);
  if (url.pathname === "/rest/v1/rpc/consume_api_quota") return json({ allowed: true });
  if (url.pathname === "/auth/v1/admin/users" && method === "GET") {
    if (listDown) return json({ message: "down" }, 500);
    const page = Number(url.searchParams.get("page") || 1);
    const per = Math.min(pageCap, Number(url.searchParams.get("per_page") || 50));
    PER_PAGE_SEEN.push(per);
    return json({ users: users.slice((page - 1) * per, page * per), aud: "authenticated" });
  }
  const m = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(url.pathname);
  if (m && method === "PUT") {
    const id = decodeURIComponent(m[1]);
    const body = JSON.parse(init.body);
    order.push(`mark:${id}`);
    if (putDown) return json({ message: "down" }, 500);
    if (putFailFor.has(id)) return json({ message: "refused" }, putFailFor.get(id));
    puts.push({ id, body });
    const u = users.find((x) => x.id === id);
    if (u && body.app_metadata) u.app_metadata = body.app_metadata;
    return json(u || {});
  }
  throw new Error(`unexpected ${method} ${url}`);
};

function reset(list, env = {}) {
  users = list;
  mails = [];
  puts = [];
  order = [];
  logs.length = 0;
  listDown = putDown = mailDown = false;
  mailStatus = 500;
  pageCap = Infinity;
  mailFailFor = new Map();
  putFailFor = new Map();
  ENV = { ...BASE_ENV, ...env };
}

const lib = await import("../netlify/lib/welcome-email.mjs");
const { runWelcomeEmails, buildWelcomeEmail, skipReason, welcomeCutoffMs, isAppSignup, DEFAULT_CUTOFF } = lib;

/* ---------- cutoff ---------- */
check("default cutoff constant", DEFAULT_CUTOFF, "2026-12-01T10:00:00Z");
reset([]);
check("cutoff default", welcomeCutoffMs(), Date.parse("2026-12-01T10:00:00Z"));
reset([], { WELCOME_EMAIL_CUTOFF: "2026-12-03T00:00:00Z" });
check("cutoff env override", welcomeCutoffMs(), Date.parse("2026-12-03T00:00:00Z"));
reset([], { WELCOME_EMAIL_CUTOFF: "garbage" });
check("cutoff garbage falls back to the constant", welcomeCutoffMs(), Date.parse("2026-12-01T10:00:00Z"));
reset([], { WELCOME_EMAIL_CUTOFF: "" });
check("cutoff empty falls back", welcomeCutoffMs(), Date.parse("2026-12-01T10:00:00Z"));

/* ---------- skipReason ---------- */
const opts = { now: NOW, cutoffMs: Date.parse(DEFAULT_CUTOFF) };
reset([]);
check("eligible user", skipReason(user(), opts), null);
check("before cutoff (an existing account)", skipReason(user({ created_at: "2026-12-01T09:59:59Z", email_confirmed_at: hoursAgo(1) }), opts), "before_cutoff");
check("older than 72 hours", skipReason(user({ created_at: hoursAgo(73), email_confirmed_at: hoursAgo(73) }), { now: NOW, cutoffMs: 0 }), "too_old");
// The 72 hours run from the later of sign-up and email confirmation, so someone
// who confirms on day 4 still gets it; the cutoff stays on the sign-up time.
check("late confirmer is welcomed", skipReason(user({ created_at: hoursAgo(100), email_confirmed_at: hoursAgo(2) }), { now: NOW, cutoffMs: 0 }), null);
check("confirmed more than 72 hours ago", skipReason(user({ created_at: hoursAgo(100), email_confirmed_at: hoursAgo(75) }), { now: NOW, cutoffMs: 0 }), "too_old");
check("old unconfirmed account reads as unconfirmed", skipReason(user({ created_at: hoursAgo(100), email_confirmed_at: null }), { now: NOW, cutoffMs: 0 }), "unconfirmed");
check("account made before the cutoff that confirms now is never welcomed", skipReason(user({ created_at: "2026-11-20T10:00:00Z", email_confirmed_at: hoursAgo(1) }), opts), "before_cutoff");
check("unconfirmed email", skipReason(user({ email_confirmed_at: null }), opts), "unconfirmed");
check("unconfirmed email (missing field)", skipReason(user({ email_confirmed_at: undefined }), opts), "unconfirmed");
check("already marked", skipReason(user({ app_metadata: { provider: "email", cn_welcome: { at: hoursAgo(0.5), v: 1 } } }), opts), "already_sent");
check("no email", skipReason(user({ email: "" }), opts), "no_email");
check("anonymous", skipReason(user({ is_anonymous: true }), opts), "anonymous");
check("banned", skipReason(user({ banned_until: "2099-01-01T00:00:00Z" }), opts), "banned");
check("ban expired is fine", skipReason(user({ banned_until: "2020-01-01T00:00:00Z" }), opts), null);
check("deleted", skipReason(user({ deleted_at: hoursAgo(0.1) }), opts), "deleted");
check("bad created_at", skipReason(user({ created_at: "nope" }), opts), "before_cutoff");
check("ADMIN_EMAILS (case-insensitive)", skipReason(user({ email: "owner@EXAMPLE.org" }), opts), "staff");
check("ADMIN_EMAILS second entry", skipReason(user({ email: "Boss@gmail.test" }), opts), "staff");
check("company domain", skipReason(user({ email: "anyone@cybernetai.app" }), opts), "staff");
check("company domain upper case", skipReason(user({ email: "Anyone@CyberNetAI.app" }), opts), "staff");
check("company subdomain", skipReason(user({ email: "x@mail.cybernetai.app" }), opts), "staff");
check("second company domain", skipReason(user({ email: "team@markableuae.com" }), opts), "staff");
check("look-alike domain is NOT staff", skipReason(user({ email: "x@cybernetai.app.evil.com" }), opts), null);
check("look-alike prefix is NOT staff", skipReason(user({ email: "x@notcybernetai.app" }), opts), null);
check("reserved test domain example.com", skipReason(user({ email: "a@example.com" }), opts), "test_address");
check("reserved .test TLD", skipReason(user({ email: "a@foo.test" }), opts), "test_address");
check("reserved .invalid TLD", skipReason(user({ email: "a@foo.invalid" }), opts), "test_address");
reset([], { WELCOME_EMAIL_EXCLUDE: "qa.tester@gmail.com, @agency.test-inbox.com" });
check("extra exclude address", skipReason(user({ email: "QA.Tester@gmail.com" }), opts), "staff");
check("extra exclude domain", skipReason(user({ email: "a@agency.test-inbox.com" }), opts), "staff");
check("extra exclude leaves others", skipReason(user({ email: "b@gmail.com" }), opts), null);
reset([], { REVIEW_ACCOUNT_EMAILS: "Apple.Review@gmail.com, second.review@gmail.com" });
check("App Review demo account is skipped", skipReason(user({ email: "apple.review@GMAIL.com" }), { ...opts, lists: undefined }), "staff");
check("second App Review account is skipped", skipReason(user({ email: "second.review@gmail.com" }), { ...opts, lists: undefined }), "staff");
reset([]);
check("review list empty leaves others", skipReason(user({ email: "apple.review@gmail.com" }), { ...opts, lists: undefined }), null);
reset([]);
check("Apple private relay is eligible", skipReason(user({ email: "abc123@privaterelay.appleid.com" }), opts), null);

/* ---------- app vs web variant ---------- */
check("apple provider = app", isAppSignup(user({ app_metadata: { provider: "apple", providers: ["apple"] } })), true);
check("apple identity = app", isAppSignup(user({ identities: [{ provider: "apple" }] })), true);
check("relay domain = app", isAppSignup(user({ email: "zz@privaterelay.appleid.com" })), true);
check("email sign-up = web", isAppSignup(user()), false);
check("google = web", isAppSignup(user({ app_metadata: { provider: "google", providers: ["google"] } })), false);

/* ---------- copy ---------- */
const CTA = "https://cybernetai.app/?try=1&utm_source=welcome_email&utm_medium=email&utm_campaign=welcome";
const FORBIDDEN = /\$|€|£|\bAED\b|\bUSD\b|\bprice|\bpricing|\bplans?\b|\bpro\b|premium|subscri|upgrade|\bbuy|purchase|\btrial|\bfree\b|\bpay\b|payment|discount|offer/i;
for (const app of [false, true]) {
  const v = app ? "app" : "web";
  const email = buildWelcomeEmail({ app });
  check(`${v}: subject`, email.subject, "Welcome to CyberNet AI: your first check takes 10 seconds");
  check(`${v}: html has CTA link`, email.html.includes(`href="${CTA.replace(/&/g, "&amp;")}"`), true);
  check(`${v}: text has CTA link`, email.text.includes(CTA), true);
  check(`${v}: one button only`, (email.html.match(/data-cta="primary"/g) || []).length, 1);
  check(`${v}: CTA label`, email.html.includes("Run your first check") && email.text.includes("Run your first check"), true);
  for (const tip of ["Paste a text", "Check a link", "Scan a QR code"]) {
    check(`${v}: tip ${tip} (html)`, email.html.includes(tip), true);
    check(`${v}: tip ${tip} (text)`, email.text.includes(tip), true);
  }
  check(`${v}: recovery mode mentioned`, /Recovery mode/.test(email.html) && /Recovery mode/.test(email.text), true);
  check(`${v}: support email`, email.html.includes("support@cybernetai.app") && email.text.includes("support@cybernetai.app"), true);
  check(`${v}: company footer`, email.html.includes("Marks Events FZ LLE") && email.text.includes("Marks Events FZ LLE"), true);
  check(`${v}: why you got it`, email.html.includes("you created a CyberNet AI account") && email.text.includes("you created a CyberNet AI account"), true);
  check(`${v}: no price or plan words (html)`, FORBIDDEN.exec(email.html.replace(/<[^>]+>/g, " "))?.[0] ?? null, null);
  check(`${v}: no price or plan words (text)`, FORBIDDEN.exec(email.text)?.[0] ?? null, null);
  check(`${v}: no price or plan words (subject)`, FORBIDDEN.exec(email.subject)?.[0] ?? null, null);
  check(`${v}: no remote images or pixels`, /<img\b|url\(|background-image/i.test(email.html), false);
  check(`${v}: html lang + title`, /<html lang="en"/.test(email.html) && /<title>/.test(email.html), true);
  check(`${v}: dark text on light background`, email.html.includes("#ffffff") && email.html.includes("#0f172a"), true);
  check(`${v}: every link is https or mailto`, [...email.html.matchAll(/href="([^"]+)"/g)].every(([, h]) => /^(https:\/\/cybernetai\.app\/|mailto:support@cybernetai\.app$)/.test(h)), true);
  const mentionsIphone = /iPhone app/.test(email.text) && /iPhone app/.test(email.html);
  check(`${v}: iPhone app line only for app sign-ups`, mentionsIphone, app);
}
check("variants differ", buildWelcomeEmail({ app: true }).text !== buildWelcomeEmail({ app: false }).text, true);

/* ---------- the run ---------- */
// Mixed population.
seq = 100;
const eligibleWeb = user({ email: "new.web@gmail.test-inbox.com" });
const eligibleApple = user({ email: "abc@privaterelay.appleid.com", app_metadata: { provider: "apple", providers: ["apple"] } });
const existing = user({ created_at: "2026-11-20T10:00:00Z", email_confirmed_at: "2026-11-20T10:00:00Z" });
const unconfirmed = user({ email_confirmed_at: null });
const marked = user({ app_metadata: { provider: "email", cn_welcome: { at: hoursAgo(1), v: 1 } } });
const staff = user({ email: "dev@cybernetai.app" });
const population = () => [eligibleWeb, eligibleApple, existing, unconfirmed, marked, staff].map((u) => structuredClone(u));

reset(population());
let result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("run status", result.status, "done");
check("run sent count", result.sent, 2);
check("run failed count", result.failed, 0);
check("run skipped counts", result.skipped, { before_cutoff: 1, unconfirmed: 1, already_sent: 1, staff: 1 });
check("mails to the two eligible", mails.map((m) => m.body.to[0]).sort(), [eligibleApple.email, eligibleWeb.email].sort());
check("mark happens before each send", order, [`mark:${eligibleWeb.id}`, `mail:${eligibleWeb.email}`, `mark:${eligibleApple.id}`, `mail:${eligibleApple.email}`]);
check("mark keeps provider fields", puts[0].body.app_metadata.provider === "email" && Array.isArray(puts[0].body.app_metadata.providers), true);
check("mark shape", Object.keys(puts[0].body.app_metadata.cn_welcome).sort(), ["at", "v"]);
check("mark version", puts[0].body.app_metadata.cn_welcome.v, 1);
check("mark only touches app_metadata", Object.keys(puts[0].body), ["app_metadata"]);
check("sender", mails[0].body.from, "CyberNet AI <notifications@cybernetai.app>");
check("reply-to", mails[0].body.reply_to, "support@cybernetai.app");
check("has text and html", typeof mails[0].body.text === "string" && typeof mails[0].body.html === "string", true);
check("idempotency key per user", mails.map((m) => m.idem), [`cn-welcome-${eligibleWeb.id}`, `cn-welcome-${eligibleApple.id}`]);
check("apple sign-up gets the app variant", /iPhone app/.test(mails.find((m) => m.body.to[0] === eligibleApple.email).body.text), true);
check("web sign-up gets the web variant", /iPhone app/.test(mails.find((m) => m.body.to[0] === eligibleWeb.email).body.text), false);
check("no raw emails in logs", logs.some((l) => /@(gmail|privaterelay|cybernetai|mail\.)/i.test(l)), false);

// Running again sends nothing: everyone is marked now.
const after = users;
mails = []; puts = []; order = [];
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("second run sends nothing", [result.sent, mails.length], [0, 0]);
check("second run sees them as already sent", result.skipped.already_sent, 3);
check("state carried", after === users, true);

// Dry run: lists who would get it; no marks, no mails.
reset(population());
result = await runWelcomeEmails({ now: NOW, trigger: "test", dryRun: true });
check("dry run status", result.status, "dry_run");
check("dry run lists the two", result.wouldSend.map((w) => w.id).sort(), [eligibleWeb.id, eligibleApple.id].sort());
check("dry run gives variant", result.wouldSend.find((w) => w.id === eligibleApple.id).variant, "app");
check("dry run: zero writes", [puts.length, mails.length], [0, 0]);
reset(population(), { WELCOME_EMAIL_DRY_RUN: "1" });
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("env dry run", [result.status, puts.length, mails.length], ["dry_run", 0, 0]);

// Kill switch and missing key: never mark without being able to send.
reset(population(), { WELCOME_EMAILS: "off" });
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("kill switch", [result.status, puts.length, mails.length], ["off", 0, 0]);
reset(population(), { RESEND_API_KEY: "" });
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("no Resend key: skipped, zero marks", [result.status, puts.length, mails.length], ["skipped", 0, 0]);
reset(population(), { SUPABASE_SERVICE_ROLE_KEY: "" });
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("no Supabase key: skipped", [result.status, puts.length, mails.length], ["skipped", 0, 0]);

// Mark fails: no send, and the run stops (the rest wait for the next run).
reset(population());
putDown = true;
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("mark failure: nothing sent, run stops", [mails.length, result.sent, result.failed, result.remaining], [0, 0, 1, 1]);
putDown = false;
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("mark failure: both sent on the next run", [result.sent, mails.length], [2, 2]);
check("mark failure logged", logs.some((l) => /cn_welcome/.test(l) && /mark_failed/.test(l)), true);

// Send fails with an unclear answer (5xx / timeout) after the mark: it may have
// gone out, so it is never retried (no double send), reported, flagged failed,
// and the run stops so an outage costs at most one person per run.
reset(population());
mailDown = true;
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("send failure counted, run stops", [result.sent, result.failed, result.remaining], [0, 1, 1]);
check("send failure logged", logs.some((l) => /cn_welcome/.test(l) && /send_failed/.test(l)), true);
check("send failure leaves the mark (no double-send)", users.filter((u) => u.app_metadata?.cn_welcome).length, 2);
check("send failure flagged on the mark", users.find((u) => u.id === eligibleWeb.id).app_metadata.cn_welcome.failed, true);
check("send failure keeps provider fields", users.find((u) => u.id === eligibleWeb.id).app_metadata.provider, "email");
mailDown = false;
mails = [];
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("failed user is not retried; the other one is sent", mails.map((m) => m.body.to[0]), [eligibleApple.email]);

// Resend clearly refused for a reason that is not about one address (bad key,
// unverified sender, rate limit): nothing went out, so the mark is removed,
// the run stops, and the person gets it once the fix is in.
for (const status of [401, 403, 429]) {
  reset(population());
  mailDown = true;
  mailStatus = status;
  result = await runWelcomeEmails({ now: NOW, trigger: "test" });
  const u = users.find((x) => x.id === eligibleWeb.id);
  check(`refused ${status}: mark cleared, run stops`, [result.failed, result.remaining, u.app_metadata.cn_welcome ?? null, u.app_metadata.provider], [1, 1, null, "email"]);
  mailDown = false;
  mails = [];
  result = await runWelcomeEmails({ now: NOW, trigger: "test" });
  check(`refused ${status}: sent once fixed`, mails.map((m) => m.body.to[0]).sort(), [eligibleApple.email, eligibleWeb.email].sort());
}

// One address refused (400/422) must not block everyone behind it: the run
// moves on, and once another send has worked in the same run (proof that the
// key and the sender are fine) the refused person is flagged and not retried.
for (const status of [400, 422]) {
  reset(population());
  mailFailFor.set(eligibleWeb.email, status);
  result = await runWelcomeEmails({ now: NOW, trigger: "test" });
  const u = users.find((x) => x.id === eligibleWeb.id);
  check(`one address refused ${status}: the next person is still sent`, mails.map((m) => m.body.to[0]), [eligibleApple.email]);
  check(`one address refused ${status}: counts`, [result.sent, result.failed, result.remaining], [1, 1, 0]);
  check(`one address refused ${status}: flagged, not retried`, [u.app_metadata.cn_welcome?.failed, u.app_metadata.cn_welcome?.refused, u.app_metadata.provider], [true, status, "email"]);
  mails = [];
  result = await runWelcomeEmails({ now: NOW, trigger: "test" });
  check(`one address refused ${status}: next run sends nothing more`, [mails.length, result.skipped.already_sent], [0, 3]);
}

// Every send refused with 422 (a sender problem Resend reports as 422): nobody
// may be flagged for good. The run stops at the second refusal, and everyone
// is sent once it is fixed.
reset(population());
mailDown = true;
mailStatus = 422;
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("all refused 422: nobody flagged", users.filter((u) => u.app_metadata?.cn_welcome).length, 1);
check("all refused 422: both tried, run stops", [result.sent, result.failed], [0, 2]);
mailDown = false;
mails = [];
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("all refused 422: both sent once fixed", mails.map((m) => m.body.to[0]).sort(), [eligibleApple.email, eligibleWeb.email].sort());

// With more people waiting, the run stops at the second refusal in a row
// instead of trying (and unmarking) everyone.
seq = 400;
reset([user(), user(), user(), user()]);
mailDown = true;
mailStatus = 422;
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("all refused 422: stops after two in a row", [order.filter((o) => o.startsWith("mail:")).length, result.remaining], [2, 2]);

// A refused address that is the only one left is not flagged (nothing proved
// the sender works) and is tried again later, behind people never tried.
seq = 300;
const lonely = user({ email: "lonely@gmail.test-inbox.com" });
reset([structuredClone(lonely)]);
mailFailFor.set(lonely.email, 422);
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("lonely refused: not flagged", users[0].app_metadata.cn_welcome ?? null, null);
const fresh = user({ email: "fresh@gmail.test-inbox.com" });
users.push(structuredClone(fresh));
mailFailFor = new Map();
mails = [];
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("refused earlier goes to the back of the queue", mails.map((m) => m.body.to[0]), [fresh.email, lonely.email]);

// One account's mark write refused (400/404/422, e.g. deleted in between):
// skip that person and carry on with the rest.
for (const status of [400, 404, 422]) {
  reset(population());
  putFailFor.set(eligibleWeb.id, status);
  result = await runWelcomeEmails({ now: NOW, trigger: "test" });
  check(`mark refused ${status} for one account: the next is sent`, [mails.map((m) => m.body.to[0]), result.sent, result.failed], [[eligibleApple.email], 1, 1]);
}

// At most one error report per run, however many people failed (report-error
// then also limits the emails to support@ to one per error every 6 hours).
reset(population());
mailFailFor.set(eligibleWeb.email, 422);
putFailFor.set(eligibleApple.id, 404);
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("one error report per run", [result.failed, logs.filter((l) => /"tag":"cn_error"/.test(l)).length], [2, 1]);

// Listing fails: failed status, no writes.
reset(population());
listDown = true;
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("list failure", [result.status, puts.length, mails.length], ["failed", 0, 0]);

// Per-run cap: the rest are picked up by the next run.
seq = 500;
reset(Array.from({ length: 30 }, () => user()));
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("per-run cap", result.sent, lib.MAX_SENDS_PER_RUN);
check("cap leaves the rest for later", result.remaining, 30 - lib.MAX_SENDS_PER_RUN);
mails = [];
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("next run continues", result.sent, Math.min(lib.MAX_SENDS_PER_RUN, 30 - lib.MAX_SENDS_PER_RUN));

// Paging: more users than one page.
seq = 1000;
const many = Array.from({ length: 450 }, () => user({ created_at: "2026-11-01T00:00:00Z", email_confirmed_at: "2026-11-01T00:00:00Z" }));
const lateOne = user({ email: "late@gmail.test-inbox.com" });
reset([...many, lateOne]);
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("pages through every user", [result.considered, result.sent, mails[0]?.body.to[0]], [451, 1, "late@gmail.test-inbox.com"]);
reset([...many, user({ email: "late2@gmail.test-inbox.com" })]);
pageCap = 50; // Supabase gives fewer per page than asked
result = await runWelcomeEmails({ now: NOW, trigger: "test" });
check("pages through every user when pages are capped", [result.considered, result.sent], [451, 1]);

/* ---------- functions ---------- */
const scheduled = await import("../netlify/functions/welcome-email.mts");
check("schedule every 15 minutes", scheduled.config?.schedule, "*/15 * * * *");
const trigger = (await import("../netlify/functions/welcome-email-now.mts"));
check("trigger path", trigger.config?.path, "/api/welcome-email-now");
lib.clock.now = () => NOW; // the trigger uses the lib clock
const TOKEN = "t".repeat(40);
async function call(env, { method = "POST", token, query = "" } = {}) {
  reset(population(), env);
  const req = new Request(`https://cybernetai.app/api/welcome-email-now${query}`, { method, headers: token ? { "x-welcome-token": token } : {} });
  const res = await trigger.default(req);
  return { status: res.status, body: await res.json().catch(() => null) };
}
check("trigger off without token env", (await call({}, { token: TOKEN })).status, 404);
check("trigger off with short token env", (await call({ WELCOME_TRIGGER_TOKEN: "short" }, { token: "short" })).status, 404);
check("trigger wrong token", (await call({ WELCOME_TRIGGER_TOKEN: TOKEN }, { token: "x".repeat(40) })).status, 404);
check("trigger GET refused", (await call({ WELCOME_TRIGGER_TOKEN: TOKEN }, { method: "GET", token: TOKEN })).status, 404);
let r = await call({ WELCOME_TRIGGER_TOKEN: TOKEN }, { token: TOKEN, query: "?dry=1" });
check("trigger dry run", [r.status, r.body?.status, r.body?.wouldSend?.length, mails.length, puts.length], [200, "dry_run", 2, 0, 0]);
check("trigger dry run lists addresses for the owner", r.body?.wouldSend?.some((w) => w.email === eligibleWeb.email), true);
r = await call({ WELCOME_TRIGGER_TOKEN: TOKEN }, { token: TOKEN });
check("trigger real run (stubbed)", [r.status, r.body?.status, r.body?.sent], [200, "done", 2]);

process.stdout.write(`welcome email: ${checks - failures}/${checks} checks passed\n`);
if (failures) process.exit(1);
