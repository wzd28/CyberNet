// Builds the iPhone app's web bundle into a temporary folder and checks what the gate does not:
// the app's structure (first screen, Account page, script order, CSP), the legal pages, and that the
// engine and supabase-js are exactly the website's files.
//
//   node mobile/tests/run-bundle.mjs
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.resolve(here, "..");
const root = path.resolve(mobile, "..");
let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else { fail++; console.log(`FAIL ${name}${detail ? `: ${String(detail).slice(0, 300)}` : ""}`); } };

// The main checks run on a bundle built WITHOUT in-app purchases (CN_NO_IAP=1: build 10 and the fallback build keep 1.0's
// "no purchases" app); the in-app purchase build's differences are checked at the end on a second bundle.
const out = await mkdtemp(path.join(os.tmpdir(), "cn-ios-bundle-"));
const outIap = await mkdtemp(path.join(os.tmpdir(), "cn-ios-bundle-iap-"));
try {
  const r = spawnSync(process.execPath, [path.join(mobile, "scripts", "build-web.mjs"), `--out=${out}`], { cwd: root, encoding: "utf8", env: { ...process.env, CN_NO_IAP: "1" } });
  check("build-web.mjs builds and the gate passes", r.status === 0, (r.stderr || r.stdout).trim().split("\n").slice(-8).join("\n"));
  if (r.status === 0) {
    const read = rel => readFile(path.join(out, ...rel.split("/")), "utf8");
    const html = await read("index.html");
    const pub = rel => readFile(path.join(root, "public", rel));

    // first screen and pages
    check("Check (Quick Scan) is the first screen", /<section id="cybernet" class="page active-page"/.test(html));
    // Home (the website's home page) is the first tab since 10 Nov 2026; the app still opens on Check. Plans, prices and purchases are nowhere in it.
    check("Home is in the page but Check (Quick Scan) is the page that is open; no Pricing or About page", /<section id="home" class="page"/.test(html) && !/<section id="home"[^>]*active-page/.test(html) && /<section id="cybernet" class="page active-page"/.test(html) && !/id="pricing"|id="about"/.test(html));
    {
      const homeHtml = html.slice(html.indexOf('<section id="home"'), html.indexOf('<section id="cybernet"'));
      const homeText = homeHtml.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
      check("Home: the website's hero, tools, example scan, flow and threats are there (the paste box, the three tools, the demo, the reel)", /id="cnScanInput"/.test(homeHtml) && /class="cn-demo"/.test(homeHtml) && /class="cn-flow"/.test(homeHtml) && /class="cn-threats"/.test(homeHtml) && /id="cnCore"/.test(homeHtml) && /Is it a scam\?/.test(homeText), homeText.slice(0, 200));
      const homeWords = homeText.replace(/\b(recovery|step-by-step) plan\b/gi, " ").replace(/\ba plan, step by step\b/gi, " ").replace(/\bBusiness team\b/g, "Team");
      check("Home: no price, plan name, purchase or upgrade wording, and no link to the website's pricing", !/\bPro\b|\bBusiness\b|\bFree\b|\bplans?\b|pricing|upgrade|subscri|checkout|\bbuy\b|purchase|per month|\/month|billing|stripe|\$9|\$40/i.test(homeWords) && !/data-page="(pricing|about)"|href="[^"]*pricing/.test(homeHtml), homeWords.match(/.{30}(\bPro\b|Business|\bFree\b|\bplans?\b|pricing|upgrade|\bbuy\b).{30}/i)?.[0]);
      check("Home: no globe script, GSAP or Lenis, no how-to video buttons, no live-statistics section, no link out of the app", !/data-video=|gsap|lenis|cnLiveTitle|liveScansCount|public-stats/i.test(homeHtml) && !/<a[^>]*href="https?:/i.test(homeHtml), (homeHtml.match(/<a[^>]*href="https?:[^>]*>/i) || [""])[0]);
      check("Home: no protection claim in its copy (Let's help you spot a scam)", /Let\W?s help you spot a scam/.test(homeText) && !/protect you/i.test(homeText));
    }
    check("the Account page is in the page", /<section id="account" class="page cn-ios-account"/.test(html));
    // The website's sign-in gate (its stage, its head snippet) is not in the app's page. Since 30 Oct 2026 the app has its own gate: a sign-in card that ios.js builds (tested below).
    check("the website's sign-in gate (cnGateStage, html.cn-gate) is not in the page; the app's own card is built by ios.js", !/cnGateStage|cn-gate-stage|html\.cn-gate|classList\.add\("cn-gate"\)/.test(html));
    check("no Google sign-in markup", !/googleAuth/.test(html));
    check("no build markers left", !/data-web-only|@ios|@end-ios|\/\*@web/.test(html));
    check("no HTML comments", !/<!--/.test(html));

    // head: Capacitor and the boot script before anything else runs; CSP; title
    const scripts = [...html.matchAll(/<script(?: [^>]*)?src="([^"]+)"/g)].map(m => m[1]);
    check("Capacitor runtime and boot script come first", scripts[0] === "vendor/capacitor.js" && scripts[1] === "ios/cn-ios-boot.js", scripts.join(", "));
    check("ios.js after script.js and the privacy controls", scripts.indexOf("ios/ios.js") > scripts.indexOf("script.js") && scripts.indexOf("ios/ios.js") > scripts.indexOf("cybernet-privacy-controls.js"), scripts.join(", "));
    check("analytics module is the last script", scripts[scripts.length - 1] === "ios/cn-analytics.js", scripts.join(", "));
    check("no remote script tags", scripts.every(s => !/^(https?:)?\/\//.test(s)), scripts.join(", "));
    check("web-only scripts are not loaded", !scripts.some(s => /consent|business-team|account-api-upgrade|onboarding|legal-upgrade|final-ui-fix|admin-feedback/.test(s)), scripts.join(", "));
    // 1.1 bug 1: the how-to walkthroughs ship (the Home pill opens them), with no plan, price or Business wording
    check("How-to guide (bug 1): cybernet-howto.js and .css are loaded, the modal is in the page with its close button (ios.js turns it into the User Guide's X) and three tabs, and the Home pill opens it (no data-page)", scripts.includes("cybernet-howto.js") && /href="cybernet-howto\.css"/.test(html) && /id="howtoVideoModal"/.test(html) && /id="closeHowtoVideo" type="button">Done</.test(html) && (html.match(/data-video="(protect|cybernetai|recovery)"/g) || []).length === 3 && /id="heroLearnFeaturesBtn"/.test(html) && !/id="heroLearnFeaturesBtn"[^>]*data-page/.test(html) && !/coming soon|videoPlayerControls/i.test(html));
    { const howto = await read("cybernet-howto.js"); check("How-to guide (bug 1): the app copy names no plan, Business or Pro, and says Analysis AI and Recovery need an account", !/Business|\bPro\b|Free plan|upgrade/i.test(howto) && /Analysis AI and Recovery need a CyberNet AI account/.test(howto), howto.match(/.{40}(Business|\bPro\b|Free plan).{40}/i)?.[0]); }
    check("CSP meta present", /<meta http-equiv="Content-Security-Policy" content="default-src 'self' capacitor:\/\/localhost;/.test(html));
    check("title is CyberNet AI", /<title>CyberNet AI<\/title>/.test(html));
    check("no SEO / manifest / preconnect tags", !/og:|twitter:|rel="manifest"|rel="preconnect"|ld\+json|canonical/.test(html));

    // the same engine and the same supabase-js as the website
    check("engine is byte-identical to public/cybernet-engine.js", Buffer.compare(await readFile(path.join(out, "cybernet-engine.js")), await pub("cybernet-engine.js")) === 0);
    const sri = /@supabase\/supabase-js@[\d.]+\/dist\/umd\/supabase\.js"[^>]*integrity="([^"]+)"/.exec(await readFile(path.join(root, "public", "index.html"), "utf8"))?.[1];
    const sha = "sha384-" + createHash("sha384").update(await readFile(path.join(out, "vendor", "supabase.js"))).digest("base64");
    check("vendored supabase-js matches the website's SRI hash", sri && sri === sha, `${sri} vs ${sha}`);

    // iOS behaviour compiled in
    const script = await read("script.js");
    check("planTier is the App tier", /function planTier\(\)\{const plan=appState\.profile\?\.plan;return plan\?"app":"app"\}/.test(script), script.match(/function planTier\(\)\{[^}]*\}/)?.[0]);
    check("Quick Scan has no server quota", /async function checkQuickScanQuota\(\)\{return\{allowed:true\}\}/.test(script));
    check("sessions live in the Keychain adapter", /storage:window\.CNSecureStorage\|\|void 0/.test(script) || /storage:window\.CNSecureStorage\|\|undefined/.test(script));
    check("email links land on the app pages", script.includes("https://cybernetai.app/app/confirmed.html") && script.includes("https://cybernetai.app/app/reset.html"));
    check("jsQR comes from the bundle", script.includes('"vendor/jsQR.js"') && !script.includes("cdn.jsdelivr"));
    check("the app opens on Check", /else\{switchPage\("cybernet",\{skipUrlUpdate:true\}\)\}/.test(script));

    // Behaviour of the compiled app code, run in isolation: each function is cut out of www/script.js with
    // acorn and called with stubs (no DOM, no network).
    const acorn = createRequire(path.join(mobile, "package.json"))("acorn");
    const ast = acorn.parse(script, { ecmaVersion: "latest", sourceType: "script" });
    const find = (test, node = ast) => {
      if (!node || typeof node.type !== "string") return null;
      if (test(node)) return node;
      for (const value of Object.values(node)) {
        for (const child of Array.isArray(value) ? value : [value]) {
          const hit = child && typeof child === "object" ? find(test, child) : null;
          if (hit) return hit;
        }
      }
      return null;
    };
    const src = node => (node ? script.slice(node.start, node.end) : "");
    const fnNamed = name => find(n => n.type === "FunctionDeclaration" && n.id?.name === name);
    const constNamed = name => find(n => n.type === "VariableDeclaration" && n.declarations.some(d => d.id?.name === name));

    // Owner, 30 Oct 2026: first and last name are required at email sign-up in the app, as on the
    // website (Sign in with Apple takes the name Apple shares and never asks again).
    let fieldProblem = null;
    try { fieldProblem = new Function("newPasswordEl", [constNamed("EMAIL_PATTERN"), constNamed("MIN_PASSWORD"), constNamed("FIELD_RULES"), fnNamed("fieldProblem")].map(src).join(";\n") + ";\nreturn fieldProblem;")(null); } catch (error) { check("sign-up validator can be run", false, error.message); }
    if (fieldProblem) {
      check("sign-up: an empty first or last name is refused", fieldProblem({ id: "signupFirstName", value: "" }) !== "" && fieldProblem({ id: "signupLastName", value: "" }) !== "" && fieldProblem({ id: "signupFirstName", value: "Ana" }) === "");
      check("sign-up: email and password are still checked", fieldProblem({ id: "signupEmail", value: "" }) !== "" && fieldProblem({ id: "signupPassword", value: "short" }) !== "" && fieldProblem({ id: "signupPassword", value: "long enough" }) === "");
    }
    const metadata = find(n => n.type === "Property" && n.key?.name === "data" && n.value?.type === "ObjectExpression" && /full_name/.test(src(n.value)));
    let names = null;
    try { names = new Function("fullName", "first", "last", `${src(fnNamed("signupSource"))};
return (${src(metadata?.value)});`); } catch (error) { check("sign-up metadata can be run", false, error.message); }
    if (names) {
      // Dec 2026: and the app's sign-up source (signupSource() is the app's own, never the website's cn-src one)
      check("sign-up sends the name and the ios_app source", JSON.stringify(names("Ana Lima", "Ana", "Lima")) === JSON.stringify({ full_name: "Ana Lima", first_name: "Ana", last_name: "Lima", signup_source: { s: "ios_app", m: "", c: "", k: "", r: "", d: new Date().toISOString().slice(0, 10) } }), names("Ana Lima", "Ana", "Lima"));
    }
    const nameInputs = [...html.matchAll(/<input [^>]*id="signup(First|Last)Name"[^>]*>/g)].map(m => m[0]);
    check("sign-up name inputs are in the app and required", nameInputs.length === 2 && nameInputs.every(i => /\brequired\b/.test(i)) && /<label for="signupFirstName">First name<\/label>/.test(html) && /<label for="signupLastName">Last name<\/label>/.test(html), nameInputs);

    // Quick Scan, Scan QR and Share stay on the iPhone, also for team members; AI results still go to the
    // team owner's log (owner answer 8).
    let sent = [];
    let reportTeamActivity = null;
    try { reportTeamActivity = new Function("isSignedIn", "isLoggedTeamMember", "authHeaders", "fetch", `${src(fnNamed("reportTeamActivity"))}\nreturn reportTeamActivity;`)(() => true, () => true, h => h, (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return Promise.resolve(); }); } catch (error) { check("reportTeamActivity can be run", false, error.message); }
    if (reportTeamActivity) {
      reportTeamActivity({ kind: "quick_scan", scanType: "text", content: "parcel-redeliver-help.invalid/pay" });
      reportTeamActivity({ kind: "quick_scan", scanType: "image", content: "" });
      check("team member: Quick Scan is never sent to /api/team-activity", sent.length === 0, sent);
      reportTeamActivity({ kind: "analysis_shown", logId: "log-1" });
      check("team member: the AI result is still reported (owner answer 8)", sent.length === 1 && sent[0].url === "/api/team-activity" && sent[0].body.kind === "analysis_shown", sent);
    }

    // Risk D2: a low score is never presented as a certainty in the app.
    let getDanger = null;
    try { getDanger = new Function("window", `${src(fnNamed("getDanger"))}\nreturn getDanger;`)({ CyberNetEngine: { linkNeedsCaution: () => false } }); } catch (error) { check("getDanger can be run", false, error.message); }
    if (getDanger) check("a low-scoring text reads LOW RISK", getDanger(4, { kind: "text" }).headline === "LOW RISK" && getDanger(40, { kind: "text" }).headline === "SCAM");
    const iosJs = await read("ios/ios.js");
    check("no NOT A SCAM headline anywhere in the app", !/NOT A SCAM|Not A Scam/.test(script + iosJs + html));

    // Owner, 21 Nov 2026: the Home pill opens a User Guide that covers every feature with numbered steps (ios.js GUIDE),
    // and every surface closes with a round X at its top right (sheets, the legal sheet, the guide, a Quick Scan verdict).
    {
      const ast = acorn.parse(iosJs, { ecmaVersion: "latest", sourceType: "script" });
      const decl = find(n => n.type === "VariableDeclaration" && n.declarations.some(d => d.id?.name === "GUIDE"), ast);
      let guide = null;
      try { guide = new Function(`${iosJs.slice(decl.start, decl.end)}\nreturn GUIDE;`)(); } catch (error) { check("User Guide: GUIDE can be run", false, error?.message); }
      const topics = (guide || []).flatMap(g => g.topics);
      const ids = topics.map(t => t.id);
      const words = JSON.stringify(guide || []);
      check("User Guide: a topic for every feature (message, link, picture, QR, Share, Analysis AI, Recovery, Learn, Account), each with at least 3 numbered steps and a button that opens it", ["text", "link", "image", "qr", "share", "ai", "recovery", "learn", "account"].every(id => ids.includes(id)) && topics.every(t => t.steps.length >= 3 && t.title && t.lead && t.go?.label && (t.go.page || t.go.action)), ids.join(","));
      const sold = /\bPro\b|Business|\bFree\b|\bplans?\b|price|upgrade|subscri|purchase|\bbuy\b|NOT A SCAM|100% safe/i;
      const plain = words.replace(/\b(a )?step-by-step plan\b|\bthe plan\b|\ba calm plan\b|\brecovery plan\b/gi, " "); // Recovery's own plan is not a price plan
      check("User Guide: no plan name, price, purchase or website-only wording; it says Analysis AI and Recovery need an account; app verdict words only", !sold.test(plain) && /Analysis AI and Recovery need a CyberNet AI account/.test(words), plain.match(new RegExp(`.{30}(${sold.source}).{30}`, "i"))?.[0]);
      check("User Guide: built in the how-to sheet, its Close becomes the X (aria-label Close), opened by the Home pill", /close\.className\s*=\s*"cn-ios-sheet-x cn-ios-head-x"/.test(iosJs) && /close\.setAttribute\("aria-label",\s*"Close"\)/.test(iosJs) && /#heroLearnFeaturesBtn, \[data-video\]/.test(iosJs) && /buildGuide\(\);/.test(iosJs));
      check("Close X: every sheet that can be dismissed (a guest's sign-in card too) and the legal sheet have a round X labelled Close (a Quick Scan verdict has the same round X on its own row); the legal sheet has no Done", /class="cn-ios-sheet-x" data-sheet-dismiss aria-label="Close"/.test(iosJs) && /class="cn-ios-sheet-x cn-ios-head-x" data-legal-close aria-label="Close"/.test(iosJs) && /cn-ios-sheet-x cn-ios-result-x/.test(iosJs) && !/New check<\/span>/.test(iosJs) && /class="cn-ios-sheet-x" data-gate="cancel" aria-label="Close"/.test(iosJs) && !/data-legal-close>Done</.test(iosJs));
    }

    // Owner, TestFlight build 1: the Check tab offers both Quick Scan and Analysis AI. A segmented control
    // (ios.js section 2) switches the two pages. The markup is cut out of ios.js with acorn and rendered
    // with its own data, then parsed, so this checks what the app really builds.
    {
      const iosAst = acorn.parse(iosJs, { ecmaVersion: "latest", sourceType: "script" });
      const iosSrc = node => (node ? iosJs.slice(node.start, node.end) : "");
      const modesDecl = find(n => n.type === "VariableDeclaration" && n.declarations.some(d => d.id?.name === "CHECK_MODES"), iosAst);
      const tabMap = find(n => n.type === "VariableDeclaration" && n.declarations.some(d => d.id?.name === "PAGE_TAB"), iosAst);
      const markup = find(n => n.type === "TemplateLiteral" && /cn-ios-seg-wrap/.test(iosSrc(n)), iosAst);
      const esc = v => String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      let modes = null, pageTab = null, built = "";
      try { modes = new Function(`${iosSrc(modesDecl)}\nreturn CHECK_MODES;`)(); } catch (error) { check("Check switch: CHECK_MODES can be run", false, error.message); }
      try { pageTab = new Function(`${iosSrc(tabMap)}\nreturn PAGE_TAB;`)(); } catch (error) { check("Check switch: PAGE_TAB can be run", false, error.message); }
      try { built = new Function("CHECK_MODES", "esc", `return ${iosSrc(markup)};`)(modes, esc); } catch (error) { check("Check switch: the markup can be rendered", false, error.message); }
      const P5 = await import(pathToFileURL(createRequire(path.join(mobile, "package.json")).resolve("parse5")).href);
      const frag = P5.parseFragment(built);
      const all = [];
      (function walk(n) { for (const c of n.childNodes || []) { if (c.tagName) all.push(c); walk(c); } })(frag);
      const attr = (n, name) => n.attrs.find(a => a.name === name)?.value;
      const textOf = n => (n.childNodes || []).map(c => c.value ?? textOf(c)).join("");
      const tablist = all.filter(n => attr(n, "role") === "tablist");
      const tabs = all.filter(n => attr(n, "role") === "tab");
      check("Check switch: one tablist with a label for VoiceOver", tablist.length === 1 && !!attr(tablist[0], "aria-label"), built.slice(0, 200));
      check("Check switch: both segments are there, in order: Quick Scan, Analysis AI", tabs.map(textOf).join("|") === "Quick Scan|Analysis AI" && tabs.every(t => t.tagName === "button" && attr(t, "type") === "button"), tabs.map(textOf));
      check("Check switch: segments carry aria-selected and a roving tabindex", tabs.every(t => attr(t, "aria-selected") !== undefined && attr(t, "tabindex") !== undefined));
      check("Check switch: segments point at the Quick Scan and Analysis AI pages", tabs.map(t => attr(t, "aria-controls")).join("|") === "cybernet|cybernetai" && tabs.map(t => attr(t, "data-seg-page")).join("|") === "cybernet|cybernetai");
      check("Check switch: both pages exist in the app's page", /<section id="cybernet" class="page/.test(html) && /<section id="cybernetai" class="page/.test(html));
      check("Check switch: both pages belong to the Check tab", pageTab?.cybernet === "check" && pageTab?.cybernetai === "check", pageTab);
      const hints = Object.fromEntries(all.filter(n => attr(n, "data-seg-hint")).map(n => [attr(n, "data-seg-hint"), { id: attr(n, "id"), text: textOf(n) }]));
      check("Check switch: one short hint per segment, and each segment is described by its own (the markup starts from the signed-in text; the guest text is tested below)", tabs.every(t => attr(t, "aria-describedby") === hints[attr(t, "data-seg-page")]?.id) && hints.cybernet?.text === "Checks on your iPhone. No account, no AI." && hints.cybernetai?.text === "AI explains it in detail.", hints);
      // The hint says Analysis AI needs an account: sending a message asks for sign-in first.
      check("Analysis AI: sending really requires sign-in (the guest hint, Sign in to use Analysis AI., is true)", /function sendChatMessage\(\)\{if\(!isSignedIn\(\)\)\{openAuthModal\("signup"\);return\}/.test(script));
      // Wiring: tabs call navigate(); syncTabs() repaints the switch after any navigation; arrow keys work.
      // (The bundle's ios.js and ios.css are minified, so these compare without whitespace.)
      const squash = text => String(text).replace(/\s+/g, "");
      const fnBody = name => squash(iosSrc(find(n => n.type === "FunctionDeclaration" && n.id?.name === name, iosAst)));
      check("Check switch: a tap navigates with navigate()", /navigate\(page\)/.test(fnBody("openCheckPage")) && /openCheckPage\(page,0\)/.test(fnBody("pickCheckMode")));
      check("Check switch: syncTabs() repaints it, so every navigation is reflected", /syncCheckSwitch\(page\)/.test(fnBody("syncTabs")) && /paintCheckSwitch\(/.test(fnBody("syncCheckSwitch")));
      check("Check switch: it is built at start, before the pages are watched", /buildCheckSwitch\(\);watchPages\(\)/.test(squash(iosJs)));
      check("Check switch: arrow, Home and End keys move the selection", ["ArrowLeft", "ArrowRight", "Home", "End"].every(k => fnBody("buildCheckSwitch").includes(k)));
      check("Check switch: the haptic tick is guarded when the plugin is missing", /functiontick\(\)\{try\{P\("Haptics"\)\?\.impact\(/.test(squash(iosJs)));
      // Styles: pill track, sliding thumb, 44 pt segments, no motion when reduced, no duplicate web link.
      const iosCss = squash(await read("ios/ios.css"));
      const rule = sel => (iosCss.match(new RegExp(`(?:^|[};])${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\{([^}]*)\\}`)) || [])[1] || "";
      check("Check switch CSS: pill track and a thumb that slides", /border-radius:999px/.test(rule(".cn-ios-seg")) && /transition:transform/.test(rule(".cn-ios-seg-thumb")) && /\.cn-ios-seg\[data-active=["']?cybernetai["']?\]\.cn-ios-seg-thumb\{transform:translateX?\(100%\)/.test(iosCss), rule(".cn-ios-seg-thumb"));
      check("Check switch CSS: segments are at least 44 pt tall", /min-height:44px/.test(rule(".cn-ios-seg-btn")), rule(".cn-ios-seg-btn"));
      check("Check switch CSS: no transition under reduced motion", /@media\(prefers-reduced-motion:reduce\)\{[^}]*\.cn-ios-seg-thumb[^}]*transition:none/.test(iosCss));
      check("Check switch CSS: the website's 'try the other tool' link is hidden in the app", /:is\(#cybernet,#cybernetai\)>\.feature-page-header>\.feature-crosslink\{display:none!important\}/.test(iosCss));
      // Analysis AI's header gives the switch's room back, so its message box stays on the first screen (390 x 844:
      // box bottom at y 754, the native tab bar starts near 761).
      const aiRule = tail => (iosCss.match(new RegExp(`\\.cn-ios-seg-wrap:not\\(\\[hidden\\]\\)~#cnMain>#cybernetai${tail.replace(/\s+/g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\{([^}]*)\\}`)) || [])[1] || "";
      check("Check switch CSS: Analysis AI's page padding and header spacing are tightened under the switch", /padding-block-start:(\d|1[0-2])px/.test(aiRule("")) && /margin-bottom:(\d|1[0-4])px/.test(aiRule(".feature-page-header")) && /margin-bottom:(\d|1[0-2])px/.test(aiRule(".cn-edrow")) && /margin-bottom:\d{1,2}px/.test(aiRule(".feature-page-header h1")) && /margin-top:(\d|1[0-6])px/.test(aiRule(".usage-meter-card")), [aiRule(""), aiRule(".feature-page-header"), aiRule(".cn-edrow"), aiRule(".usage-meter-card")]);
      // The Check tab behaves like a native tab: tapping it again keeps the open page (and scrolls to the top);
      // coming from another tab returns to the Check page that was open last. goTab() is run with stubs.
      {
        const decl = find(n => n.type === "VariableDeclaration" && n.declarations.some(d => d.id?.name === "lastCheckPage"), iosAst);
        let gt = null;
        try {
          gt = new Function("TABS", "navigate", "openScan", "activePage", "isCheckPage", "scrollToTop", "PAGE_TAB", "rememberScroll", `let tabReturn = null;\n${iosSrc(decl)}\n${iosSrc(find(n => n.type === "FunctionDeclaration" && n.id?.name === "goTab", iosAst))}\nreturn { goTab, remember: page => { lastCheckPage = page; }, pending: () => tabReturn };`);
        } catch (error) { check("goTab can be run", false, error.message); }
        if (gt) {
          const tabs = [{ id: "check", page: "cybernet" }, { id: "scan", page: null }, { id: "recovery", page: "recovery" }, { id: "learn", page: "learn" }];
          const run = (current, last, tab) => {
            const log = [];
            const PAGE_TAB = { home: "home", cybernet: "check", cybernetai: "check", recovery: "recovery", learn: "learn", account: "account" };
            const { goTab, remember, pending } = gt(tabs, p => log.push(`navigate:${p}`), () => log.push("qr"), () => current, p => p === "cybernet" || p === "cybernetai", () => log.push("top"), PAGE_TAB, () => log.push("remember"));
            if (last) remember(last);
            goTab(tab);
            run.pending = pending();
            return log.filter(x => x !== "remember").join(",") + (log.includes("remember") ? "+remember" : "");
          };
          // 1.1 design item 3: every tab keeps its scroll position (remembered on the way out, restored on the way back) and
          // tapping the open tab again scrolls it to the top
          check("Tabs (1.1): leaving a tab remembers its scroll position and asks for the new tab's to be restored; the open tab again scrolls to the top", run("learn", null, "recovery") === "navigate:recovery+remember" && run.pending?.tab === "recovery" && run("learn", null, "learn") === "top" && run("recovery", null, "recovery") === "top");
          check("Check tab: tapped again on Analysis AI it stays there and scrolls to the top (it does not jump to Quick Scan)", run("cybernetai", null, "check") === "top" && run("cybernet", null, "check") === "top");
          check("Check tab: from another tab it returns to the Check page that was open last (Quick Scan by default)", run("learn", "cybernetai", "check") === "navigate:cybernetai+remember" && run("account", null, "check") === "navigate:cybernet+remember" && run("recovery", "cybernet", "check") === "navigate:cybernet+remember");
          check("Check tab: the other tabs and Scan QR work as before", run("cybernetai", null, "recovery") === "navigate:recovery+remember" && run("cybernet", null, "learn") === "navigate:learn+remember" && run("cybernet", null, "scan") === "qr");
        }
        check("Check tab: the open Check page is remembered whenever the tabs are synced, and the scroll respects reduced motion", /if\(isCheckPage\(page\)\)lastCheckPage=page/.test(fnBody("syncTabs")) && /w\.scrollTo\(\{top:0,behavior:motionOff\(\)\?"auto":"smooth"\}\)/.test(fnBody("scrollToTop")), fnBody("scrollToTop"));
      }
    }

    // Owner, TestFlight build 1: "just need a onboarding motion screen like the website". ios.js section 7a puts up
    // a stage on every launch (owner, 1 Nov 2026: the launch screen's open padlock snaps shut, the wordmark and the two lines rise)
    // Its markup and its pure functions are cut out of the built ios.js with acorn and run with their own data.
    {
      const iosAst = acorn.parse(iosJs, { ecmaVersion: "latest", sourceType: "script" });
      const iosSrc = node => (node ? iosJs.slice(node.start, node.end) : "");
      const squash = text => String(text).replace(/\s+/g, "");
      const declOf = name => find(n => n.type === "VariableDeclaration" && n.declarations.some(d => d.id?.name === name), iosAst);
      const fnOf = name => find(n => n.type === "FunctionDeclaration" && n.id?.name === name, iosAst);
      const fnText = name => squash(iosSrc(fnOf(name)));
      const esc = v => String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      let ix = null;
      try {
        ix = new Function("esc", [declOf("IX_MARK"), declOf("IX_PITCH"), declOf("IX"), fnOf("introStageHtml")].map(iosSrc).join(";\n") + ";\nreturn { IX_MARK, IX_PITCH, IX, introStageHtml };")(esc);
      } catch (error) { check("Intro stage: its markup and timing can be run", false, error.message); }
      const iosCssRaw = await read("ios/ios.css");
      const cssSpaced = iosCssRaw.replace(/\s+/g, " ");
      const css = squash(iosCssRaw);
      const rule = sel => (css.match(new RegExp(`(?:^|[};])${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\{([^}]*)\\}`)) || [])[1] || "";
      if (ix) {
        const P5 = await import(pathToFileURL(createRequire(path.join(mobile, "package.json")).resolve("parse5")).href);
        const frag = P5.parseFragment(ix.introStageHtml());
        const all = [];
        (function walk(n) { for (const c of n.childNodes || []) { if (c.tagName) all.push(c); walk(c); } })(frag);
        const attr = (n, name) => n.attrs.find(a => a.name === name)?.value;
        const hasClass = (n, c) => (attr(n, "class") || "").split(/\s+/).includes(c);
        const byClass = c => all.filter(n => hasClass(n, c));
        const textOf = n => (n.childNodes || []).map(c => c.value ?? textOf(c)).join("");
        const stage = all.find(n => attr(n, "id") === "cnIntroStage");
        const mountRaw = iosSrc(fnOf("mountStage"));
        const mount = squash(mountRaw);

        // the stage: a labelled dialog; the drawn parts are decorative; VoiceOver gets the pitch once
        check("Intro stage: one modal dialog named Welcome to CyberNet AI", stage && attr(stage, "role") === "dialog" && attr(stage, "aria-modal") === "true" && attr(stage, "aria-label") === "Welcome to CyberNet AI", stage?.attrs);
        check("Intro stage: the drawn parts are hidden from VoiceOver, which reads one line (no kicker)", byClass("cn-gate-stage").every(n => attr(n, "aria-hidden") === "true") && byClass("cn-ix-bg").concat(byClass("cn-ix-sweep")).every(n => attr(n, "aria-hidden") === "true") && textOf(byClass("cn-ix-sr")[0] || stage) === "CyberNet AI. Stay protected. All in one place.", textOf(byClass("cn-ix-sr")[0] || stage));
        // Skip: a real button, visible text, and the stage itself is the tap target
        const skip = byClass("cn-ix-skip");
        check("Intro stage: no Skip intro button (owner, 11 Nov 2026); a tap anywhere still finishes it", skip.length === 0, skip.map(textOf));
        check("Intro stage: a tap anywhere, Escape, Return and Space skip it (the tap is not passed on to the steps)", /node\.addEventListener\("click",\(\) ?=> ?end\(true\)\)/.test(mountRaw) && mountRaw.replace(/ /g, "").includes('e.key==="Escape"||e.key==="Enter"||e.key===""') && /stopImmediatePropagation\(\)/.test(mountRaw), mount.slice(0, 200));
        // a skip takes .is-run away, so every part shows its rest value (the end frame: lock shut, words said) and the mark is up
        check("Intro stage: skipping finishes every move at once (no .is-run: the end frame, the mark glided up) and goes straight to the steps", /node\.classList\.remove\("is-run","is-leaving"\);if\(skipped\)node\.classList\.add\("is-end","is-said",\.\.\.\(?open\?\[\]:\["is-glide"\]\)?\);elseif\(!open\)node\.classList\.add\("is-glide"\);go\(\)/.test(mount) && /\.cn-ix\.is-end \.cn-gate-brand\{transition:none\}/.test(cssSpaced), mount.slice(0, 300));

        // THE WEBSITE'S STAGE (owner, 10 Nov 2026): the same markup as public/index.html #cnGateStage, word for word
        const siteHtml = await readFile(path.join(root, "public", "index.html"), "utf8");
        const siteStage = /<div data-web-only class="cn-gate-stage" id="cnGateStage" aria-hidden="true">\s*(<div class="cn-gate-brand">[\s\S]*?<\/div>)\s*<p class="cn-gate-quote">([\s\S]*?)<\/p>/.exec(siteHtml);
        const tight = s => String(s).replace(/>\s+</g, "><").trim();
        const mine = ix.introStageHtml();
        const mineBrand = /<div class="cn-gate-brand">[\s\S]*?<\/div>/.exec(mine)?.[0];
        const mineQuote = /<p class="cn-gate-quote">([\s\S]*?)<\/p>/.exec(mine)?.[1];
        check("Intro stage: the mark, the wordmark (letter by letter) and the quote (word by word) are the website's markup, byte for byte", !!siteStage && tight(siteStage[1]) === tight(mineBrand) && tight(siteStage[2]) === tight(mineQuote), [siteStage?.[1]?.slice(0, 80), mineBrand?.slice(0, 80)]);
        check("Intro stage: the shield is drawn from the bottom point and the padlock is the website's (shackle shut at rest)", /pathLength="1" d="M12 24 L4 15 L3 6 L12 2 L21 6 L20 15 Z"/.test(mine) && /class="cn-gate-shackle" d="M9\.6 12\.5v-2\.3a2\.4 2\.4 0 0 1 4\.8 0v2\.3"/.test(mine) && /class="cn-gate-body"/.test(mine) && byClass("cn-gate-scan").length === 1);
        check("Intro stage: the wordmark is CyberNet AI and the quote is Stay protected. All in one place. (no kicker line, no rule)", textOf(byClass("cn-gate-word")[0]) === "CyberNetAI" && byClass("cn-gate-qw").map(textOf).join(" ") === "Stay protected. All in one place." && byClass("cn-gate-qw").length === 6 && !/kicker|Check, scan and recover|cn-ix-rule/i.test(mine) && !/Check, scan and recover/.test(iosJs));
        check("Intro stage: no protection claim on its first screen beyond the owner's slogan (words App Review flags)", ix.IX_PITCH.lines.join(" ") === "Stay protected. All in one place." && !/protect|antivirus|real-?time|\bblocks?\b|monitor|accurate|100%|99%/i.test(textOf(byClass("cn-ix-sr")[0] || stage).replace("Stay protected.", "")), ix.IX_PITCH);
        // the website's rules, copied: every keyframe of the gate's stage is the same text, and the animation lines carry the same numbers
        const siteCss = await readFile(path.join(root, "ui-src", "css", "63-gate.css"), "utf8");
        const appCssSource = await readFile(path.join(mobile, "web-ios", "ios.css"), "utf8");
        const frameText = (source, name) => {
          const start = source.indexOf("@keyframes " + name + " {");
          if (start < 0) return "";
          let depth = 0, i = source.indexOf("{", start);
          for (; i < source.length; i++) { if (source[i] === "{") depth++; else if (source[i] === "}" && --depth === 0) break; }
          return source.slice(start, i + 1).replace(/\s+/g, " ");
        };
        const GATE_FRAMES = ["cn-gate-sweep", "cn-gate-glow", "cn-gate-draw", "cn-gate-lock", "cn-gate-shut", "cn-gate-click", "cn-gate-flash", "cn-gate-ring", "cn-gate-scan", "cn-gate-letter"];
        check("Intro stage CSS: the website gate's keyframes are in the app word for word (sweep, glow, draw, lock, shut, click, flash, ring, scan, letter)", GATE_FRAMES.every(n => frameText(siteCss, n) && frameText(siteCss, n) === frameText(appCssSource, n)), GATE_FRAMES.filter(n => frameText(siteCss, n) !== frameText(appCssSource, n)));
        const siteSpaced = siteCss.replace(/\s+/g, " ");
        const appSpaced = appCssSource.replace(/\s+/g, " ");
        const CLOCK = ["cn-gate-glow 2.2s var(--cn-gate-arrive) .1s both, cn-gate-flash 1.1s var(--cn-gate-arrive) 2.38s", "cn-gate-draw 1.5s var(--cn-gate-ease) .2s forwards", "cn-gate-lock .9s var(--cn-gate-arrive) 1s backwards", "cn-gate-shut .5s linear 1.95s backwards", "cn-gate-click .36s var(--cn-gate-arrive) 2.33s", "cn-gate-ring 1.6s var(--cn-gate-arrive) 2.4s", "cn-gate-scan 1.4s var(--cn-gate-ease) .15s", "cn-gate-letter .95s var(--cn-gate-arrive) calc(1.25s + var(--i) * 55ms) backwards", "cn-gate-letter .9s var(--cn-gate-arrive) calc(var(--w) * 95ms + var(--ql, 0ms)) backwards", "cn-gate-sweep 3.2s var(--cn-gate-ease) .3s backwards"];
        check("Intro stage CSS: the website's clock, to the millisecond (shield 0.2-1.7 s, lock 1.0 s, letters from 1.25 s every 55 ms, shackle 1.95-2.45 s, words from 2.65 s every 95 ms)", CLOCK.every(c => siteSpaced.includes(c) && appSpaced.includes(c)), CLOCK.filter(c => !(siteSpaced.includes(c) && appSpaced.includes(c))));
        const SIZES = ["--cn-gm: clamp(76px, 6vw + 48px, 116px)", "--cn-gw: clamp(34px, 2.6vw + 24px, 60px)", "--cn-gm: clamp(40px, 1.4vw + 34px, 52px)", "--cn-gw: clamp(22px, .6vw + 19px, 28px)", "font-size: clamp(21px, 1.5vw + 15px, 34px)", "--cn-gate-glide: 1.2s", "--cn-gate-ease: cubic-bezier(.65, 0, .35, 1)", "--cn-gate-arrive: cubic-bezier(.22, 1, .36, 1)", "margin: 26px 0 0", "max-width: 30ch"];
        check("Intro stage CSS: the website's sizes and eases (mark 76-116 px, wordmark 34-60 px, quote 21-34 px, glide 1.2 s)", SIZES.every(c => siteSpaced.includes(c) && appSpaced.includes(c)), SIZES.filter(c => !(siteSpaced.includes(c) && appSpaced.includes(c))));
        check("Intro stage CSS: the layer is the website's glow and dot grid over the launch screen's plain ground", /radial-gradient\(ellipse 62% 44% at 50% 30%, rgba\(34, 211, 238, \.085\), transparent 70%\)/.test(appSpaced) && /radial-gradient\(rgba\(148, 163, 184, \.10\) 1px, transparent 1\.3px\) 0 0 \/ 24px 24px/.test(appSpaced) && /background:#060a14/.test(rule(".cn-ix")));
        check("Intro stage CSS: the animations run only under .is-run (a skip, reduced motion, the short gate and the stage that opens onto the app show the rest value, the end frame)", !/(^|\})\.cn-ix(?!\.is-run)[^{}]*\.cn-gate-(shield|lock|shackle|body|scan|word span|qw)[^{}]*\{[^}]*animation:cn-gate/.test(css.replace(/\.cn-ix\.is-run/g, "")) && /\.cn-ix\.is-run \.cn-gate-shackle\{animation:cn-gate-shut \.5s linear 1\.95s backwards\}/.test(cssSpaced.replace(/\s*([{};])\s*/g, "$1")), "");

        // the launch screen is the website's first frame: plain ground, no mark (the stage's own first frame is the same)
        const splash = await readFile(path.join(mobile, "native", "brand", "splash.svg"), "utf8");
        check("Launch screen: splash.svg is the plain #060a14 ground, a 2732 square, with no mark, no gradient and no text (the website's first frame has no mark)", /width="2732" height="2732"/.test(splash) && /<rect width="2732" height="2732" fill="#060a14"\/>/.test(splash) && !/<path|<circle|<g[ >]|linearGradient|<text/.test(splash), splash.slice(0, 200));
        check("Intro stage CSS: the first frame is the launch screen (no entry fade on a first launch, only on a replay)", /\.cn-ix\.is-fade\{animation:cn-ix-in/.test(css) && !/\.cn-ix\{[^}]*animation:/.test(css) && /node\.classList\.add\("is-fade"\)/.test(mount) && /fadeIn/.test(mount) && /mountStage\(true\)/.test(fnText("showIntro")) && /mountStage\(false\)/.test(fnText("prepareIntro")));

        // timing: the website controller's numbers. Its pacing: 2650 said, 2100 read, 650 leaving, GLIDE 1200, the card at GLIDE - 350.
        const T = ix.IX;
        const ctrl = (siteHtml.match(/<script data-web-only>\s*\/\* Sign-in gate controller[\s\S]*?<\/script>/) || [""])[0];
        check("Launch timing: the website controller's numbers (said 2650 ms, read 2100 ms, leaving 650 ms, glide 1200 ms, the card 350 ms before the glide ends)", T.said === 2650 && T.read === 2100 && T.leaving === 650 && T.glide === 1200 && T.steps === 2650 + 2100 + 650 + 1200 - 350 && /\}, 2650\)/.test(ctrl) && /compact, 2100\)/.test(ctrl.replace("later(compact, 2100)", "compact, 2100)")) && /var GLIDE = 1200/.test(ctrl) && /GLIDE - 350/.test(ctrl) && /\}, 650\)/.test(ctrl), T);
        check("Launch timing: the haptic is the moment the shackle shuts (the shackle seats at 2.45 s, the body gives at 2.33 s, the flash is at 2.38 s)", T.click >= 2330 && T.click <= 2450, T.click);
        check("Launch timing: the beats come in order", T.click < T.said && T.said < T.said + T.read && T.said + T.read < T.said + T.read + T.leaving && T.steps > T.said + T.read + T.leaving, T);
        check("Launch timing: the short gate shows the card within half a second, and the stage that opens onto the app is over within 1.6 s with its opening (never a 6 s film on every launch)", T.quick <= 500 && T.open + 650 <= 1600, T);
        check("Launch timing: reduced motion shows the end frame for 0.8 to 2 s", T.calm >= 800 && T.calm <= 2000, T.calm);

        // reduced motion and Pause motion: no drawing, typing or sliding; the same final layout, faded in
        let off = null;
        try { off = new Function("root", "w", `${iosSrc(declOf("motionOff"))};\nreturn motionOff;`); } catch (error) { check("motionOff can be run", false, error.message); }
        if (off) {
          const still = off({ classList: { contains: c => c === "cn-still" } }, {});
          const reduce = off({ classList: { contains: () => false } }, { matchMedia: q => ({ matches: /reduce/.test(q) }) });
          const normal = off({ classList: { contains: () => false } }, { matchMedia: () => ({ matches: false }) });
          const bare = off({ classList: { contains: () => false } }, {});
          check("Reduced motion: prefers-reduced-motion and the app's Pause motion both switch the motion off", still() === true && reduce() === true && normal() === false && bare() === false);
        }
        check("Reduced motion: the stage opens on its end frame (the lock shut, the words said; the mark glided up unless it opens onto the app), only the hold, then goes on", /constcalm=motionOff\(\)/.test(mount) && /if\(calm\)node\.classList\.add\("is-calm","is-said",\.\.\.\(?open\?\[\]:\["is-glide"\]\)?\)/.test(mount) && /if\(calm\)wait\(\(\)=>end\(false\),IX\.calm\);elseif\(short\)wait\(\(\)=>end\(false\),IX\.quick\);elseif\(open\)wait\(\(\)=>end\(false\),IX\.open\);else\{wait\(\(\)=>\{try\{P\("Haptics"\)/.test(mount), mount.slice(0, 300));
        check("Short gate and the stage that opens onto the app: no .is-run (no film), the mark at rest fading in", mount.includes('elseif(short)node.classList.add("is-quick","is-said","is-glide");elseif(open)node.classList.add("is-said");elsenode.classList.add("is-run")') && /\.cn-ix:is\(\.is-quick,\.is-app\)\.cn-gate-brand\{animation:cn-ix-in/.test(css), mount.slice(0, 400));
        check("Reduced motion CSS: every entry animation and transition is off, in the media query and under Pause motion", /@media\(prefers-reduced-motion:reduce\)\{\.cn-ix\*,\.cn-ix\*:before,\.cn-ix\*:after\{animation:none!important;transition:none!important\}/.test(css) && /html\.cn-still\.cn-ix\*,html\.cn-still\.cn-ix\*:before,html\.cn-still\.cn-ix\*:after\{animation:none!important;transition:none!important\}/.test(css));
        check("Reduced motion CSS: the end frame fades in (a cover of the stage's own colour fades out) and the layout is the final one (the mark up at the top, the quote gone)", /\.cn-ix\.is-calm:after\{[^}]*animation:cn-ix-uncover/.test(css) && /@keyframescn-ix-uncover\{to\{opacity:0\}\}/.test(css) && /\.cn-ix\.is-glide \.cn-gate-stage\{justify-content:flex-start\}/.test(cssSpaced) && /\.cn-ix\.is-glide\.cn-gate-quote,\.cn-ix\.is-app\.cn-gate-quote\{display:none\}/.test(css));

        // smooth on an iPhone: only transform, opacity, the shield's dash and the letters' one-off blur move (the website's own set)
        const frames = [...css.matchAll(/@keyframes(cn-(?:ix|gate)-[\w-]+)\{((?:[^{}]|\{[^{}]*\})*)\}/g)];
        const animated = new Set();
        for (const f of frames) for (const decl of f[2].matchAll(/(?:^|[{;])([\w-]+):/g)) if (decl[1] !== "animation-timing-function") animated.add(decl[1]);
        check("Intro stage CSS: it has its keyframes (the website gate's ten and the app's three)", frames.length >= 13, frames.map(f => f[1]));
        check("Intro stage CSS: only transform, opacity, the shield's dash and the one-off letter blur are animated", [...animated].every(p => ["transform", "opacity", "stroke-dashoffset", "stroke-dasharray", "filter"].includes(p)), [...animated]);
        check("Intro stage CSS: the blur is the letters' and words' alone (cn-gate-letter), nowhere else", frames.filter(f => /filter:/.test(f[2])).map(f => f[1]).join() === "cn-gate-letter");
        const stageRules = [...css.matchAll(/(?:^|[};])([^{}@]*\.cn-ix[^{}]*)\{([^}]*)\}/g)];
        check("Intro stage CSS: no filter and no backdrop blur in its rules (only the keyframe above)", stageRules.length > 20 && stageRules.every(r => !/(^|[;{])(-webkit-)?(backdrop-)?filter:|blur\(/.test(r[2])), stageRules.length);
        check("Intro stage CSS: transitions only move transform and opacity (and the Skip tap colour)", stageRules.every(r => [...r[2].matchAll(/(?:^|;)transition:([^;]*)/g)].every(m => m[1].split(",").every(part => /^(none|transform|opacity|background-color)/.test(part)))), stageRules.map(r => r[2].match(/transition:[^;]*/)?.[0]).filter(Boolean));
        const zOf = sel => Number(/z-index:(\d+)/.exec(rule(sel))?.[1]);
        check("Intro stage CSS: the stage sits above the tab bar and the page but under the steps (z-index)", zOf(".cn-ix") > 900 && zOf(".cn-ix") < zOf(".cn-ios-sheet-backdrop"), [zOf(".cn-ix"), zOf(".cn-ios-sheet-backdrop")]);
        check("Intro stage CSS: the status bar is cleared (the mark rests at env(safe-area-inset-top) + 22px) and the mark glides by a FLIP like the website's", /--ix-top:calc\(env\(safe-area-inset-top,0px\)\+22px\)/.test(rule(".cn-ix")) && /padding:var\(--ix-top\)16pxmax\(28px,env\(safe-area-inset-bottom,0px\)\)/.test(rule(".cn-gate-stage") || css.replace(/\s/g, "").match(/\.cn-ix \.cn-gate-stage\{[^}]*\}/)?.[0] || "") || /padding:var\(--ix-top\)/.test(cssSpaced.replace(/ /g, "")), "");
        check("Intro stage: the glide is the website's FLIP (measure, change the layout, measure, glide from the old box)", /^functionflip\(node,mutate\)\{consta=node\.getBoundingClientRect\(\);mutate\(\);constb=node\.getBoundingClientRect\(\)/.test(fnText("flip")) && /wait\(\(\)=>flip\(brand,\(\)=>\{node\.classList\.add\("is-glide"\);node\.classList\.remove\("is-leaving"\)\}\),IX\.said\+IX\.read\+IX\.leaving\)/.test(mount) && /wait\(\(\)=>end\(false\),IX\.steps\)/.test(mount));
        check("Intro stage: the haptic is retimed to the shackle (IX.click) and happens once, only in the full run", /else\{wait\(\(\)=>\{try\{P\("Haptics"\)\?\.impact\(\{style:"MEDIUM"\}\)/.test(mount) && /IX\.click\)/.test(mount) && (mount.match(/Haptics/g) || []).length === 1);
        check("Intro stage CSS: the steps rise slowly over the bright stage", /\.cn-ios-sheet-backdrop\.cn-ix-over\.is-open\{background:(rgba\(2,6,14,0\)|#02060e00|#0000)\}/.test(css) && /\.cn-ios-sheet-backdrop\.cn-ix-over\.is-open \.cn-ios-sheet\{transition-duration:\.6s/.test(cssSpaced) && /overStage\)riseOverStage\(panel\)/.test(fnText("introSheet")) && /^functionriseOverStage\(panel\)\{panel\.parentNode\.classList\.add\("cn-ix-over"\)\}/.test(fnText("riseOverStage")));

        // first launch, returning users, links and shared items
        const lt = new Function("P", `${iosSrc(fnOf("launchTarget"))};\nreturn launchTarget;`);
        const hours = h => new Date(Date.now() - h * 3600e3).toISOString();
        const plug = o => name => o[name] || null;
        const never = () => new Promise(() => {});
        const timeout = (promise, ms = 200) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve("timeout"), ms))]);
        check("Launch: a link that opened the app skips the motion", (await lt(plug({ App: { getLaunchUrl: async () => ({ url: "https://cybernetai.app/x" }) } }))()) === true);
        check("Launch: a fresh shared item skips the motion, a day-old one does not", (await lt(plug({ SharedInbox: { read: async () => ({ items: [{ createdAt: hours(1) }] }) } }))()) === true && (await lt(plug({ SharedInbox: { read: async () => ({ items: [{ createdAt: hours(30) }] }) } }))()) === false);
        check("Launch: nothing opened the app, or no plugins at all (a desktop preview): the motion plays", (await lt(plug({ App: { getLaunchUrl: async () => undefined }, SharedInbox: { read: async () => ({ items: [] }) } }))()) === false && (await lt(plug({}))()) === false && (await lt(plug({ App: { getLaunchUrl: async () => { throw new Error("no"); } } }))()) === false);
        check("Launch: a plugin that never answers hides nothing (a shared item still counts) and the wait is capped at 450 ms", (await timeout(lt(plug({ App: { getLaunchUrl: never }, SharedInbox: { read: async () => ({ items: [{ createdAt: hours(1) }] }) } }))())) === true && (await timeout(lt(plug({ App: { getLaunchUrl: never } }))(), 80)) === "timeout" && /Promise\.race\(\[launchTarget\(\),newPromise\(resolve=>setTimeout\(\(\)=>resolve\(false\),450\)\)\]\)/.test(fnText("prepareIntro")));
        const startText = fnText("start");
        // Changed 30 Oct 2026: a returning user's launch screen now waits for the session check (prepareGate, section 7d), because a signed-out person gets the short gate and nothing may flash first. The wait is the Keychain read: milliseconds, 1.2 s at most.
        check("Launch: a returning user's launch screen hides as soon as the session check has answered (1.2 s at most, usually milliseconds); the link check is asked at the same time", /^asyncfunctionprepareGate\(\)\{constguest=guestRemembered\(\);const\[session,direct\]=awaitPromise\.all\(\[guest\?null:sessionKnown\(\),Promise\.race\(\[launchTarget\(\),newPromise\(resolve=>setTimeout\(\(\)=>resolve\(false\),450\)\)\]\)\]\);/.test(fnText("prepareGate")) && /constprepared=\(first\?prepareIntro\(\):prepareGate\(\)\)/.test(startText) && /prepared\.then\(hideSplash\)/.test(startText) && /requestAnimationFrame\(\(\)=>requestAnimationFrame\(\(\)=>P\("SplashScreen"\)/.test(startText) && /later\(\(\)=>P\("SplashScreen"\)\?\.hide\(\)\.catch\(\(\)=>\{\}\),3e3\)/.test(startText) && /^asyncfunctionprepareIntro\(\)\{if\(store\.get\(INTRO_KEY\)\)return;/.test(fnText("prepareIntro")), startText.slice(0, 300));
        check("Launch: with a link or a shared item the steps come as a plain sheet, and a replay always gets the motion", /if\(target\)\{introPlain=true;return\}/.test(fnText("prepareIntro")) && /if\(force\|\|!introPlain\)/.test(fnText("showIntro")) && /introSheet\(!!stage\)/.test(fnText("showIntro")));
        check("Launch: after the intro (or the short gate) the app goes on as before (tracking prompt, then the shared-item sheet), and a step that fails no longer skips them (30 Oct 2026, below)", squash(iosJs).includes('awaitprepared;if(first)awaitshowIntro();elseawaitshowGate()}catch(error){report(error,"launch")}finally{try{awaitstartTracking(true)}catch(error){report(error,"tracking")}'));
        check("Launch: the intro key is unchanged", /INTRO_KEY\s*=\s*"cn-ios-intro-1"/.test(iosJs));
        let steps = null;
        try { steps = new Function(`${iosSrc(declOf("INTRO"))};\nreturn INTRO;`)(); } catch (error) { check("INTRO can be run", false, error.message); }
        // 1.1 onboarding (owner, 21 Nov 2026): the same three feature pages, each now with numbered steps that name the real controls
        check("Launch: the feature pages keep their titles, each has three numbered steps, and the steps name the app's real controls (Start the analysis, Scan QR, More)", steps?.map(s => s.title).join("|") === "Check a text or link|Scan a QR code before you open it|Share to CyberNet AI" && steps.every(s => Array.isArray(s.steps) && s.steps.length === 3) && /Start the analysis/.test(steps[0].steps.join(" ")) && /Scan QR/.test(steps[1].steps.join(" ")) && /More/.test(steps[2].steps.join(" ")), steps?.map(s => s.title));
        check("Launch: the key is stored once the steps are closed and the stage has left", /\.then\(value=>\{store\.set\(INTRO_KEY,String\(Date\.now\(\)\)\);returnvalue\}\)/.test(fnText("showIntro")) && /finally\{if\(stage\)awaitstage\.leave\(\);later\(\(\)=>focusBack\(null\),60\)\}/.test(fnText("showIntro")));
        check("Launch: Show the welcome tips again replays it (showIntro(true))", /data-ios-action="intro"/.test(await read("index.html")) && /action==="intro"\)showIntro\(true\)/.test(squash(iosJs)));
        check("Native tab bar: hidden under the stage, given back when it has left (also if the steps never came)", /if\(nativeTabs\)\{tabsHidden=true;nativeTabs\.setHidden\(\{hidden:true\}\)/.test(mount) && /showTabs=\(\)=>\{if\(tabsHidden\)\{tabsHidden=false;nativeTabs\?\.setHidden\(\{hidden:false\}\)/.test(mount) && /leave\(\)\{end\(true\);returnnewPromise\(resolve=>\{constopening=open&&!calm;if\(opening\)\{root\.classList\.add\("cn-ix-opening"\);later\(showTabs,300\)\}node\.classList\.add\("is-out"\);later\(\(\)=>\{node\.remove\(\);showTabs\(\);refocus\(\);root\.classList\.remove\("cn-ix-opening"\);resolve\(\)\}/.test(mount));
        // Focus: the sheet can only hand focus back to the stage's own Skip (which is gone by then), so the stage
        // remembers what had focus before it (the Account row on a replay) and gives it back when it leaves.
        check("Intro stage: what had focus before it gets focus back when it leaves (a replay returns to the Account row)", mount.indexOf("constback=d.activeElement") > -1 && mount.indexOf("constback=d.activeElement") < mount.indexOf("node.focus({preventScroll:true})") && /constrefocus=\(\)=>\{try\{if\(back\?\.isConnected&&back!==d\.body\)back\.focus\(\{preventScroll:true\}\)\}catch/.test(mount), mount.slice(0, 400));
        check("Intro stage: it is inert and hidden from VoiceOver when the steps (the dialog now) take over", /toSteps\(\)\{node\.classList\.add\("is-steps"\);node\.setAttribute\("aria-hidden","true"\);node\.inert=true/.test(mount));
        check("Intro stage: no inline script and no remote file in its markup (the gate checks the rest)", !/<script/.test(ix.introStageHtml()) && !/https?:\/\//.test(ix.introStageHtml()));
      }
    }

    // Owner, 30 Oct 2026: "the app must open like the website: motion intro, then a sign-in card". Apple guideline 5.1.1(v) forbids
    // forcing a sign-in for features that are not account-based, so the card has a small "Continue without an account" that
    // unlocks Quick Scan, QR, Share results and Learn; Analysis AI and Recovery need an account. The card's markup and the pure
    // functions are cut out of the built ios.js with acorn and run with their own data; the flows are run with stubs.
    {
      const iosAst = acorn.parse(iosJs, { ecmaVersion: "latest", sourceType: "script" });
      const iosSrc = node => (node ? iosJs.slice(node.start, node.end) : "");
      const squash = text => String(text).replace(/\s+/g, "");
      const declOf = name => find(n => n.type === "VariableDeclaration" && n.declarations.some(d => d.id?.name === name), iosAst);
      const fnOf = name => find(n => n.type === "FunctionDeclaration" && n.id?.name === name, iosAst);
      const fnText = name => squash(iosSrc(fnOf(name)));
      const esc = v => String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      // run(["names of declarations or functions"], ["stub parameters"], "expression to return", ...stubs)
      const run = (names, params, ret, ...stubs) => new Function(...params, `${names.map(n => iosSrc(declOf(n) || fnOf(n))).join(";\n")};\nreturn ${ret};`)(...stubs);
      const never = () => new Promise(() => {});
      const P5 = await import(pathToFileURL(createRequire(path.join(mobile, "package.json")).resolve("parse5")).href);
      const parse = markup => { const all = []; (function walk(n) { for (const c of n.childNodes || []) { if (c.tagName) all.push(c); walk(c); } })(P5.parseFragment(markup)); return all; };
      const attr = (n, name) => n.attrs.find(a => a.name === name)?.value;
      const textOf = n => (n.childNodes || []).map(c => c.value ?? textOf(c)).join("");
      const css = squash(await read("ios/ios.css"));
      const rule = sel => (css.match(new RegExp(`(?:^|[};])${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\{([^}]*)\\}`)) || [])[1] || "";
      const claimWords = /protect|antivirus|real-?time|\bblocks?\b|monitor|accurate|100%|99%/i; // REJECTION-RISKS B2 (guideline 2.3.1(a))
      const { wordHits } = await import(pathToFileURL(path.join(mobile, "scripts", "check-bundle.mjs")).href);

      // ---- the card: Sign in with Apple first and as large as the others, then Google (30 Oct 2026), email and Create account, then the guest link
      let card = null;
      try { card = run(["CLOSE_X", "GATE_LEAD", "GUEST_LABEL", "GUEST_NOTE", "ACCOUNT_LEADS", "APPLE_LOGO", "GOOGLE_LOGO", "SIGNIN_MSG", "signInChoicesHtml", "signInCardHtml"], ["esc"], "{ GATE_LEAD, GUEST_LABEL, GUEST_NOTE, ACCOUNT_LEADS, signInChoicesHtml, signInCardHtml }", esc); } catch (error) { check("Sign-in card: its markup can be run", false, error.message); }
      let pages = null;
      try { pages = run(["ACCOUNT_PAGES"], [], "ACCOUNT_PAGES"); } catch (error) { check("ACCOUNT_PAGES can be run", false, error.message); }
      if (card) {
        const launch = parse(card.signInCardHtml({ title: "Sign in to CyberNet AI", launch: true, lead: card.GATE_LEAD }));
        const guest = parse(card.signInCardHtml({ title: "Sign in to use Analysis AI", launch: false, lead: card.ACCOUNT_LEADS.cybernetai }));
        const buttons = all => all.filter(n => n.tagName === "button");
        const choices = all => all.filter(n => attr(n, "data-signin"));
        const apple = choices(launch)[0];
        check("Sign-in card: Sign in with Apple is the first button, first in focus order and the card's autofocus", choices(launch).map(n => attr(n, "data-signin")).join("|") === "apple|google|email|create" && buttons(launch)[0] === apple && attr(apple, "id") === "cnGateApple" && attr(apple, "data-autofocus") !== undefined && textOf(apple).trim() === "Sign in with Apple", buttons(launch).map(textOf));
        check("Sign-in card: Sign in with Google, Sign in with email and Create account follow, all real buttons", choices(launch).map(n => textOf(n).trim()).join("|") === "Sign in with Apple|Sign in with Google|Sign in with email|Create account" && choices(launch).every(n => n.tagName === "button" && attr(n, "type") === "button"));
        check("Sign-in card: the heading and the approved sign-in line", launch.find(n => n.tagName === "h2" && attr(n, "id") === "cnSignInTitle") && textOf(launch.find(n => n.tagName === "h2")) === "Sign in to CyberNet AI" && textOf(launch.find(n => /gate-lead/.test(attr(n, "class") || ""))) === card.GATE_LEAD && html.includes(`<p id="authModalIntro">${card.GATE_LEAD}`), card.GATE_LEAD);
        const guestLink = launch.find(n => attr(n, "data-gate") === "guest");
        const note = launch.find(n => /gate-note/.test(attr(n, "class") || ""));
        check("Sign-in card: under it a small text link Continue without an account, and the one-line note", guestLink?.tagName === "button" && /\bcn-ios-link-btn\b/.test(attr(guestLink, "class")) && textOf(guestLink) === "Continue without an account" && textOf(note) === "Quick Scan, QR, Share and Learn work without one." && buttons(launch).indexOf(guestLink) > buttons(launch).indexOf(choices(launch)[3]), [textOf(guestLink || {}), textOf(note || {})]);
        check("Sign-in card: a guest's card (Analysis AI, Recovery) has Not now instead, and no guest link", !guest.some(n => attr(n, "data-gate") === "guest") && textOf(guest.find(n => attr(n, "data-gate") === "cancel" && /\bcn-ios-link-btn\b/.test(attr(n, "class") || ""))) === "Not now" && textOf(guest.find(n => n.tagName === "h2")) === "Sign in to use Analysis AI");
        check("Sign-in card: a guest's card also has the sheets' Close X (it cancels, like Not now); the launch card has no X, only its choices and the guest link", guest.some(n => n.tagName === "button" && /\bcn-ios-sheet-x\b/.test(attr(n, "class") || "") && attr(n, "data-gate") === "cancel" && attr(n, "aria-label") === "Close") && !launch.some(n => /\bcn-ios-sheet-x\b/.test(attr(n, "class") || "")));
        check("Sign-in card: the page names are Analysis AI and Recovery, and the card is titled with them", pages && Object.keys(pages).join("|") === "cybernetai|recovery" && pages.cybernetai === "Analysis AI" && pages.recovery === "Recovery" && /Signintouse\$\{ACCOUNT_PAGES\[page\]\}/.test(fnText("signInCard")), pages);
        check("Sign-in card: a new Apple or Google account agrees to the Terms and Privacy Policy through the note under the buttons", launch.filter(n => /^(terms|privacy)$/.test(attr(n, "data-open-legal") || "")).length === 2 && /By continuing with Apple or Google you agree to the/.test(textOf(launch.find(n => /apple-note/.test(attr(n, "class") || "")))));
        check("Sign-in card: a message line (role alert, hidden until used) for errors and the offline note", launch.some(n => attr(n, "data-signin-msg") !== undefined && attr(n, "role") === "alert" && attr(n, "hidden") !== undefined));
        // 30 Oct 2026 (review): the card sits on the screen's bottom edge and grows upward, so a message line under the buttons pushed them up under the finger that had just tapped one. On the card the line is above the buttons (only the heading moves); on the Account tab, where the page grows downward, it stays under them.
        const order = nodes => nodes.filter(n => attr(n, "data-signin-msg") !== undefined || attr(n, "data-signin") === "apple").map(n => (attr(n, "data-signin-msg") !== undefined ? "msg" : "apple")).join("|");
        const acct = parse(card.signInChoicesHtml("cnAcct"));
        check("Sign-in card: the message line is above the buttons on the card (so they stay where the finger is) and under them on the Account tab; one line each", order(launch) === "msg|apple" && order(guest) === "msg|apple" && order(acct) === "apple|msg", [order(launch), order(guest), order(acct)]);
        const leads = pages ? Object.keys(pages).map(k => card.ACCOUNT_LEADS[k]) : [];
        check("Sign-in card: a guest's card says what its page does instead of repeating its heading; the launch card keeps the approved line", leads.length === 2 && leads.every(l => l && !/^Sign in/i.test(l)) && textOf(guest.find(n => /gate-lead/.test(attr(n, "class") || ""))) === card.ACCOUNT_LEADS.cybernetai && /constlead=deleted\?DELETED_LEAD:(?:askLead\|\|)?\(?page&&ACCOUNT_LEADS\[page\]\)?\|\|GATE_LEAD/.test(fnText("signInCard")), leads);
        check("Sign-in card: no inline script and no remote file in the markup", !launch.some(n => n.tagName === "script" || /^https?:/.test(attr(n, "src") || attr(n, "href") || "")));
        // wording: App Review 2.3.1(a) (REJECTION-RISKS B2); the gate's own word list runs over every string the card and the hints show
        const strings = [card.GATE_LEAD, card.GUEST_LABEL, card.GUEST_NOTE, "Sign in to CyberNet AI", "Sign in to use Analysis AI", "Sign in to use Recovery", "Not now", ...launch.concat(guest).map(n => n.childNodes.filter(c => c.nodeName === "#text").map(c => c.value).join(" ")),
          ...Object.values(card.ACCOUNT_LEADS), ...run(["INTRO"], [], "INTRO.flatMap(s => [s.text, s.guest || '', s.tip || '', ...(s.steps || [])])"), ...run(["INTRO_WELCOME", "INTRO_ACCOUNT"], [], "[...Object.values(INTRO_WELCOME), ...Object.values(INTRO_ACCOUNT)]"), ...run(["INTRO_ICON", "INTRO_ART"], [], "Object.values(INTRO_ART).map(h => h.replace(/<[^>]+>/g, ' '))"),
          ...run(["OFFLINE_GATE", "OFFLINE_SIGNIN"], [], "[OFFLINE_GATE, OFFLINE_SIGNIN]"), ...run(["AI_GREETING"], [], "[AI_GREETING]"), ...run(["CHECK_MODES"], [], "CHECK_MODES.flatMap(m => [m.hint, m.guestHint || ''])")].filter(Boolean);
        check("Sign-in card: no protection claim and no word the gate refuses, in the card, the hints, the offline notes or the Analysis AI greeting", strings.every(s => !claimWords.test(s) && wordHits(s, { file: "ios/ios.js" }).length === 0), strings.filter(s => claimWords.test(s) || wordHits(s, { file: "ios/ios.js" }).length)); // worded as ios.js is gated: Sign in with Google is the one Google term allowed, and only in this file
      }
      check("Sign in with Apple: the native call exists once (scopes email, fullName); the sign-in dialog, the card and the Account block all go through signInWithApple()", (squash(iosJs).match(/apple\.signIn\(\{scopes:\["email","fullName"\]/g) || []).length === 1 && /signInWithApple\(b,\{view:"login",say\}\)/.test(fnText("wireSignIn")) && squash(iosJs).includes('signInWithApple($("#cnAppleBtn"))') && /asyncfunctionsignInWithApple\(button,\{view=\$\("#authModal"\)\?\.dataset\.authView\|\|"login",say=authMessage\}=\{\}\)/.test(fnText("signInWithApple")));
      check("Sign in with Apple: the card and the Account block say \"login\", so a leftover Create Account view in the dialog never blocks them", /view:"login"/.test(fnText("wireSignIn")) && !/legalError\(\)/.test(fnText("wireSignIn")));

      // ---- who sees what at launch
      const gate = run(["launchGate"], [], "launchGate");
      check("Launch: signed out on a first launch gets the card after the motion; on a later launch the short gate", gate(true, false, false) === "first" && gate(false, false, false) === "short");
      check("Launch: signed in, or no answer from the session check in time: no gate, on either launch", gate(true, true, false) === "none" && gate(false, true, false) === "none" && gate(true, null, false) === "none" && gate(false, null, false) === "none");
      check("Launch: opened by a link or a shared item: no gate, so the shared item is handled and a guest may use it", gate(true, false, true) === "none" && gate(false, false, true) === "none");
      check("Launch: sign out (the page reloads) and a deleted account (storage cleared, page reloads) come back as a later launch, signed out: the short gate", gate(false, false, false) === "short");
      const pcJs = await read("cybernet-privacy-controls.js");
      check("Launch: sign out reloads the app, and neither it nor the account clean-up forgets the intro (so it is the short gate, never the first-launch motion again)", /w\.location\.replace\("index\.html"\)/.test(fnText("signOut")) && !/INTRO_KEY/.test(fnText("signOut") + fnText("nativeCleanupAfterDeletion")) && !/store\.del\(INTRO_KEY\)/.test(squash(iosJs)) && /if\(\/\^cybernet\/i\.test\(key\)\)/.test(pcJs) && /INTRO_KEY\s*=\s*"cn-ios-intro-1"/.test(iosJs));
      // Security audit Nov 2026 (APP-6, APP-9, APP-3, APP-4): run the real functions with stubs.
      {
        const signOutRun = async (logoutError) => {
          const log = [];
          const sb = { auth: { signOut: async (opts) => { log.push(`signOut:${opts?.scope || "global"}`); return opts?.scope ? {} : { error: logoutError } ; } } };
          const plugins = { SecureSession: { clear: async () => log.push("keychain") }, SharedInbox: { clear: async () => log.push("inbox") }, Preferences: { clear: async () => log.push("prefs") } };
          const w = { location: { replace: (to) => log.push(`go:${to}`) } };
          const store = { del: (k) => log.push(`del:${k}`) };
          await run(["signOut"], ["cancelReminders", "supabase", "report", "P", "w", "store", "ACCEPTANCE_KEY"], "signOut()",
            async () => log.push("reminders"), () => sb, () => {}, (n) => plugins[n], w, store, "acc");
          return log;
        };
        const offline = await signOutRun(new Error("Failed to fetch"));
        check("APP-6 sign out offline: the local session is ended too, and the Keychain copy and shared inbox are cleared before the reload", offline.join(",") === "reminders,signOut:global,signOut:local,keychain,inbox,prefs,del:acc,go:index.html", offline);
        const online = await signOutRun(null);
        check("APP-6 twin: a normal sign out makes one logout call and the same clean-up", online.join(",") === "reminders,signOut:global,keychain,inbox,prefs,del:acc,go:index.html", online);

        const files = [];
        const fsStub = { writeFile: async ({ path: p }) => { files.push(`write:${p}`); return { uri: `file:///cache/${p}` }; }, deleteFile: async ({ path: p }) => files.push(`delete:${p}`) };
        const shareRun = async (shareFn, name) => {
          files.length = 0;
          await run(["safeFileName", "shareFile"], ["P", "toast", "report", "FileReader"], "shareFile(Promise.resolve('blob'), " + JSON.stringify(name) + ")",
            (n) => (n === "Filesystem" ? fsStub : { share: shareFn }), () => {}, () => {},
            class { readAsDataURL() { this.result = "data:x;base64,QQ=="; this.onload(); } });
          return files.slice();
        };
        const shared = await shareRun(async () => {}, "cybernet-data.json");
        check("APP-9 the exported file is deleted after the share sheet closes", shared.join(",") === "write:cybernet-data.json,delete:cybernet-data.json", shared);
        const cancelled = await shareRun(async () => { throw new Error("Share canceled"); }, "../../Documents/x.json");
        check("APP-9 a cancelled share is cleaned up too, and a path in the name cannot leave Caches", cancelled.join(",") === "write:x.json,delete:x.json", cancelled);

        const opened = [];
        const openRun = (url) => run(["EXTERNAL_SCHEMES", "externalAllowed", "openExternal"], ["P", "report", "w"], `openExternal(${JSON.stringify(url)})`,
          () => ({ openUrl: async ({ url: u }) => opened.push(u) }), () => {}, { open: () => {} });
        for (const u of ["https://cybernetai.app/help", "mailto:support@cybernetai.app", "tel:+97100000000", "sms:+97100000000", "app-settings:"]) await openRun(u);
        for (const u of ["shortcuts://run-shortcut?name=x", "itms-services://?action=download-manifest", "whatsapp://send", "javascript:alert(1)"]) await openRun(u);
        check("APP-3 openExternal: web, mail, phone, SMS and Settings open; other schemes are refused", opened.join(",") === "https://cybernetai.app/help,mailto:support@cybernetai.app,tel:+97100000000,sms:+97100000000,app-settings:", opened);

        const cspSrc = await readFile(path.join(mobile, "scripts", "build-web.mjs"), "utf8");
        check("APP-1 the app CSP allows Google's gtag path only, not every Tag Manager container", cspSrc.includes('const GA_SCRIPT_ORIGIN = "https://www.googletagmanager.com/gtag/";'));
        check("APP-4 the deletion's Apple call carries a nonce, like sign-in", /apple\.signIn\(\{scopes:\[\],nonce:awaitsha256Hex\(randomNonce\(\)\)\}\)/.test(fnText("withAppleCode")));
      }

      const accountReady = run(["accountReady"], ["account"], "accountReady", (() => { const t0 = Date.now(); return () => (Date.now() - t0 > 40 ? {} : undefined); })());
      check("Launch: it waits for script.js to build the account (window.CyberNetAccount comes after this file first runs), and gives up after the time it was given", (await accountReady(1000)) === true && (await run(["accountReady"], ["account"], "accountReady", () => undefined)(60)) === false);
      const mkKnown = (stubs, ms) => run(["SESSION_WAIT", "sessionKnown"], ["accountReady", "signedIn", "supabase"], "sessionKnown", async () => true, stubs.signedIn || (() => false), () => ({ auth: stubs.auth }))(ms);
      const session = value => ({ getSession: async () => ({ data: { session: value } }) });
      check("Launch: the session check says true for a saved session (the client's own check, which reads the Keychain), false for none, and null when it cannot tell", (await mkKnown({ signedIn: () => true })) === true && (await mkKnown({ auth: session({ access_token: "t" }) })) === true && (await mkKnown({ auth: session(null) })) === false && (await mkKnown({ auth: { getSession: async () => { throw new Error("no"); } } })) === null && (await mkKnown({ auth: undefined })) === null);
      check("Launch: a session check that never answers is capped (1.2 s by default) and counts as no answer: the app opens, the gate is not a wall", (await mkKnown({ auth: { getSession: never } }, 60)) === null && /constSESSION_WAIT=1200/.test(squash(iosJs)));

      const realGate = gate;
      const mkPrepare = ({ session: s, target, mount, guest = false }) => {
        const calls = { mounted: [], reported: [], asked: 0 };
        const stage = { stage: true };
        const api = run(["gateStage", "gateWanted", "openStage", "prepareGate"], ["sessionKnown", "launchTarget", "launchGate", "mountStage", "report", "guestRemembered"], "{ prepareGate, state: () => ({ gateStage, gateWanted, openStage }) }",
          async () => { calls.asked++; return s; }, target, realGate, (...a) => { calls.mounted.push(a); if (mount === "throw") throw new Error("no stage"); return stage; }, (e, where) => calls.reported.push(where), () => guest);
        return { api, calls, stage };
      };
      {
        const out = {};
        for (const [name, args] of Object.entries({ signedIn: { session: true, target: async () => false }, unknown: { session: null, target: async () => false }, guest: { session: false, guest: true, target: async () => false }, brokenOpen: { session: true, target: async () => false, mount: "throw" }, link: { session: false, target: async () => true }, plain: { session: false, target: async () => false }, broken: { session: false, target: async () => false, mount: "throw" } })) {
          const t = mkPrepare(args);
          await t.api.prepareGate();
          out[name] = { mounted: t.calls.mounted, reported: t.calls.reported, asked: t.calls.asked, ...t.api.state() };
        }
        const opens = o => o.mounted.length === 1 && o.mounted[0][0] === false && o.mounted[0][1]?.open === true && !o.gateWanted && o.openStage?.stage === true;
        check("Launch stage: signed in, a session check that did not answer, or a guest's choice in the last 7 days: the stage that opens onto the app goes up under the launch screen (no fade-in, open: true), no gate (owner, 1 Nov 2026)", opens(out.signedIn) && opens(out.unknown) && opens(out.guest) && out.guest.asked === 0, out);
        check("Launch stage: if it cannot be built the app simply opens and the error is reported", out.brokenOpen.openStage === null && !out.brokenOpen.gateWanted && out.brokenOpen.reported.join() === "launch stage", out.brokenOpen);
        check("Short gate: nothing is put up when a link or a shared item opened the app", out.link.mounted.length === 0 && !out.link.gateWanted && out.link.openStage === null, out.link);
        check("Short gate: signed out and nothing else opened the app: the short stage goes up under the launch screen (no fade-in, short: true)", out.plain.mounted.length === 1 && out.plain.mounted[0][0] === false && out.plain.mounted[0][1]?.short === true && out.plain.gateWanted && out.plain.gateStage?.stage === true && out.plain.openStage === null, out.plain);
        check("Short gate: if the stage cannot be built the card still comes (over the app) and the error is reported", out.broken.gateWanted && out.broken.gateStage === null && out.broken.reported.join() === "gate stage", out.broken);
        const slow = mkPrepare({ session: false, target: never });
        const started = Date.now();
        await slow.api.prepareGate();
        check("Short gate: a link or shared-item check that never answers holds the launch for 450 ms at most, then the gate goes up", Date.now() - started >= 400 && Date.now() - started < 900 && slow.api.state().gateWanted, Date.now() - started);
      }
      {
        const log = [];
        const stage = { ready: Promise.resolve(), toSteps: () => log.push("toSteps"), leave: () => { log.push("leave"); return Promise.resolve(); } };
        const opening = { ready: Promise.resolve(), toSteps: () => log.push("open toSteps"), leave: () => { log.push("open leave"); return Promise.resolve(); } };
        const mk = () => run(["gateStage", "gateWanted", "openStage", "showGate"], ["signInCard"], "{ showGate, set: (w, s, o = null) => { gateWanted = w; gateStage = s; openStage = o; } }", async opts => { log.push(`card ${JSON.stringify(opts)}`); return "guest"; });
        const a = mk();
        await a.showGate();
        a.set(true, stage);
        await a.showGate();
        a.set(true, null);
        await a.showGate();
        a.set(false, null, opening);
        await a.showGate();
        check("Short gate: the card rises over the stage once its beats are over (steps aside, card, stage leaves); with no stage the card comes over the app; with no gate nothing happens; the stage that opens onto the app plays out and leaves, with no card", log.join(" | ") === 'toSteps | card {"launch":true,"overStage":true} | leave | card {"launch":true,"overStage":false} | open leave', log);
      }
      check("Short gate: it is the first thing a later launch does (before the launch screen hides) and the launch goes on to the tracking prompt and the shared item as before", /constfirst=!store\.get\(INTRO_KEY\);constprepared=\(first\?prepareIntro\(\):prepareGate\(\)\)\.catch\(/.test(fnText("start")) && /prepared\.then\(hideSplash\)/.test(fnText("start")) && /awaitprepared;if\(first\)awaitshowIntro\(\);elseawaitshowGate\(\)\}catch\(error\)\{report\(error,"launch"\)\}finally\{try\{awaitstartTracking\(true\)\}catch\(error\)\{report\(error,"tracking"\)\}try\{if\(appleLeft\)awaitshowAppleLeftover\(\)\}catch\(error\)\{report\(error,"appleleftover"\)\}checkInbox\(\)\}/.test(fnText("start")));
      {
        const mount = fnText("mountStage");
        check("Short gate and the stage that opens onto the app: mountStage(fade, { short, open }) has no Skip button (the stage itself takes focus); the open stage ends with the opening instead of the glide", /functionmountStage\(fadeIn,\{short=false,open=false\}=\{\}\)/.test(mount) && /if\(short\|\|open\)node\.classList\.add\("is-short"\)/.test(mount) && /if\(open\)node\.classList\.add\("is-app"\)/.test(mount) && /elseif\(open\)wait\(\(\)=>end\(false\),IX\.open\)/.test(mount) && /elseif\(short\)wait\(\(\)=>end\(false\),IX\.quick\)/.test(mount) && /node\.focus\(\{preventScroll:true\}\)/.test(mount), mount.slice(0, 200));
        check("Short gate CSS: no Skip button (a tap anywhere still finishes it)", /\.cn-ix\.is-short\.cn-ix-skip\{display:none\}/.test(css));
        check("Opening onto the app CSS: the lockup comes forward as the stage fades and the page comes up under it; reduced motion and Pause motion still the page", /\.cn-ix\.is-app:not\(\.is-calm\)\.is-out\.cn-gate-brand\{transform:scale\(1\.07\)\}/.test(css) && !/\.cn-ix\.is-app\.is-out\{/.test(css) && /html\.cn-ix-opening:is\(#cnMain,\.navbar\)\{animation:cn-ix-in/.test(css) && /html\.cn-still\.cn-ix-opening:is\(#cnMain,\.navbar\)\{animation:none\}/.test(css) && /@media\(prefers-reduced-motion:reduce\)\{[^@]*html\.cn-ix-opening:is\(#cnMain,\.navbar\)\{animation:none\}/.test(css));
        check("Opening onto the app: the tab bar comes back during the opening, and the page's class goes when the stage has gone", /constopening=open&&!calm;if\(opening\)\{root\.classList\.add\("cn-ix-opening"\);later\(showTabs,300\)\}/.test(mount) && /root\.classList\.remove\("cn-ix-opening"\)/.test(mount));
        check("Short gate CSS: it adds no keyframes and no filter or blur (only the stage's own moves), and reduced motion and Pause motion still still every part of it", !/@keyframes[^{]*short/.test(css) && !/\.is-short[^{]*\{[^}]*(filter|blur)/.test(css) && /@media\(prefers-reduced-motion:reduce\)\{\.cn-ix\*,\.cn-ix\*:before,\.cn-ix\*:after\{animation:none!important;transition:none!important\}/.test(css) && /html\.cn-still\.cn-ix\*,html\.cn-still\.cn-ix\*:before,html\.cn-still\.cn-ix\*:after\{animation:none!important;transition:none!important\}/.test(css));
      }
      const showIntroText = fnText("showIntro");
      check("First launch: after the motion the card comes (the stage steps aside first), then, whichever way it was answered, the three steps; the intro key is stored after both", showIntroText.indexOf("stage?.toSteps()") > 0 && showIntroText.indexOf("stage?.toSteps()") < showIntroText.indexOf('awaitgate==="first")awaitsignInCard({launch:true,overStage:!!stage})') && showIntroText.indexOf('awaitgate==="first")') < showIntroText.indexOf("returnawaitintroSheet(!!stage)") && /\.then\(value=>\{store\.set\(INTRO_KEY,String\(Date\.now\(\)\)\);returnvalue\}\)/.test(showIntroText), showIntroText.slice(0, 300));
      check("First launch: the answer is asked for at once (the motion lasts 6.7 s), a replay of the welcome tips never meets the card, and a link or shared item (introPlain) skips it", /constgate=force\?Promise\.resolve\("none"\):sessionKnown\(\)\.then\(session=>launchGate\(true,session,introPlain\)\)/.test(showIntroText) && /if\(target\)\{introPlain=true;return\}/.test(fnText("prepareIntro")));
      check("Share and links: the shared-item sheet waits while the launch card is open (the launch ends with checkInbox), so the two never stack", /if\(!inbox\|\|inboxBusy\|\|gateOpen\|\|\$\("#cnInboxSheet"\)\)return/.test(fnText("checkInbox")) && /gateOpen=launch/.test(fnText("signInCard")) && /gateOpen=false/.test(fnText("signInCard")));

      // ---- guest mode: Analysis AI and Recovery ask for an account first, before anything is typed
      {
        const needs = signed => run(["ACCOUNT_PAGES", "needsAccount"], ["signedIn"], "needsAccount", () => signed);
        const g = needs(false), m = needs(true);
        check("Guest: Analysis AI and Recovery need an account; Check, Learn, Account and the QR scanner do not; nobody signed in is asked (and prototype names are not pages)", g("cybernetai") && g("recovery") && !g("cybernet") && !g("learn") && !g("account") && !g("scan") && !g("constructor") && !g("toString") && !m("cybernetai") && !m("recovery"));
        check("Guest: the Analysis AI segment asks before the thumb or the focus moves, and a cancelled card leaves the switch on Quick Scan", (() => { const t = fnText("pickCheckMode"); return t.indexOf("if(needsAccount(page)){requireAccount(page);return}") > 0 && t.indexOf("if(needsAccount(page))") < t.indexOf(".focus(") && t.indexOf("if(needsAccount(page))") < t.indexOf("paintCheckSwitch(") && t.indexOf("if(needsAccount(page))") < t.indexOf("tick()"); })());
        check("Guest: navigate() asks too (the Recovery tab, the native tab bar, a reminder, a shared item), before it clears or starts anything", /^functionnavigate\(page\)\{if\(needsAccount\(page\)\)\{requireAccount\(page\);return\}modeWanted=null;/.test(fnText("navigate")));
        check("Guest: the website's own in-page buttons (they switch pages directly) are caught when the page changes: the card, and Cancel goes back to where they came from", /if\(needsAccount\(now\)\)requireAccount\(now,null,needsAccount\(from\)\?"cybernet":from\)/.test(fnText("watchPages")) && /constfrom=last;last=now;syncTabs\(\)/.test(fnText("watchPages")));
        check("Guest: a session that ends while a page that needs an account is open (an expired refresh) gets the card, then Check", /elseif\(needsAccount\(activePage\(\)\)\)requireAccount\(activePage\(\),null,"cybernet"\)/.test(squash(iosJs)));
        check("Guest: Get an AI explanation (QR result, shared item) asks for the account first and puts the item in once they are in; the old pending-item listener is gone", /if\(requireAccount\("cybernetai",\(\)=>askAi\(text,file\)\)\)return/.test(fnText("askAi")) && !/pendingAi/.test(iosJs) && !/Sign in to get an AI explanation/.test(iosJs));
        // requireAccount() and arrive(), run with stubs
        const mkAsk = (signed, answer) => {
          const log = [];
          const api = run(["cardOpen", "requireAccount", "arrive"], ["signedIn", "syncTabs", "signInCard", "navigate", "pickCheckMode", "later", "$", "report"], "{ requireAccount, arrive, hold: v => { cardOpen = v; } }",
            () => signed, () => log.push("syncTabs"), opts => { log.push(`card ${opts.page}`); return Promise.resolve(answer); }, p => log.push(`navigate ${p}`), p => log.push(`pick ${p}`), fn => fn(), () => ({ focus: () => log.push("focus chatInput") }), () => {});
          return { api, log };
        };
        const flush = () => new Promise(resolve => setTimeout(resolve, 10));
        const inn = mkAsk(true, "signed-in");
        const r1 = inn.api.requireAccount("cybernetai");
        const guest = mkAsk(false, "signed-in");
        const r2 = guest.api.requireAccount("cybernetai");
        await flush();
        const cancelled = mkAsk(false, "cancel");
        const r3 = cancelled.api.requireAccount("recovery");
        await flush();
        const back = mkAsk(false, "cancel");
        back.api.requireAccount("recovery", null, "cybernet");
        await flush();
        const item = mkAsk(false, "signed-in"), items = [];
        item.api.requireAccount("cybernetai", () => items.push("then"));
        await flush();
        const twice = mkAsk(false, "signed-in");
        twice.api.hold(Promise.resolve());
        const r4 = twice.api.requireAccount("cybernetai");
        const recov = mkAsk(false, "signed-in");
        recov.api.requireAccount("recovery");
        await flush();
        check("Guest: a signed-in person is never asked (requireAccount returns false and opens nothing)", r1 === false && inn.log.length === 0);
        check("Guest: a guest tapping Analysis AI gets the card at once (the tab highlight is put back first), and signing in opens Analysis AI with its message box focused", r2 === true && guest.log.join(" | ") === "syncTabs | card cybernetai | pick cybernetai | focus chatInput", guest.log);
        check("Guest: signing in from the Recovery tab's card opens Recovery", recov.log.join(" | ") === "syncTabs | card recovery | navigate recovery", recov.log);
        check("Guest: cancelling the card leaves them where they were (nothing navigates); from the safety net it goes back", r3 === true && cancelled.log.join(" | ") === "syncTabs | card recovery" && back.log.join(" | ") === "syncTabs | card recovery | navigate cybernet", [cancelled.log, back.log]);
        check("Guest: what they asked for after sign-in can be something else (the shared item); and a second tap while the card is open opens nothing more", items.join() === "then" && !item.log.some(l => /^(pick|navigate)/.test(l)) && r4 === true && twice.log.length === 0, [item.log, twice.log]);
      }

      // ---- the switch's hints
      {
        const modes = run(["CHECK_MODES"], [], "CHECK_MODES");
        const hintOf = run(["hintOf"], [], "hintOf");
        check("Switch hint: Quick Scan keeps its hint; Analysis AI reads \"AI explains it in detail.\" for a signed-in person and \"Sign in to use Analysis AI.\" for a guest (no \"Sign in required\" anywhere)", hintOf(modes[0], false) === "Checks on your iPhone. No account, no AI." && hintOf(modes[0], true) === "Checks on your iPhone. No account, no AI." && hintOf(modes[1], true) === "AI explains it in detail." && hintOf(modes[1], false) === "Sign in to use Analysis AI." && !/Sign in required/.test(iosJs), modes);
        const node = attrs => ({ attrs, hidden: true, textContent: "", getAttribute: k => attrs[k], setAttribute: (k, v) => { attrs[k] = v; }, tabIndex: 0 });
        const paint = (member, page) => {
          const buttons = [node({ "data-seg-page": "cybernet" }), node({ "data-seg-page": "cybernetai" })];
          const spans = [node({ "data-seg-hint": "cybernet" }), node({ "data-seg-hint": "cybernetai" })];
          const seg = { dataset: {}, parentNode: {} };
          run(["CHECK_MODES", "hintOf", "paintCheckSwitch"], ["$", "$$", "signedIn"], "paintCheckSwitch", () => seg, (sel, scope) => (scope === seg ? buttons : spans), () => member)(page);
          return spans.map(s => `${s.hidden ? "hidden" : "shown"}:${s.textContent}`).join(" / ");
        };
        check("Switch hint: a guest on Quick Scan reads both on one line (which part needs an account); a signed-in person only the open page's; the text follows the account", paint(false, "cybernet") === "shown:Checks on your iPhone. No account, no AI. / shown:Sign in to use Analysis AI." && paint(true, "cybernet") === "shown:Checks on your iPhone. No account, no AI. / hidden:AI explains it in detail." && paint(true, "cybernetai") === "hidden:Checks on your iPhone. No account, no AI. / shown:AI explains it in detail.", [paint(false, "cybernet"), paint(true, "cybernet"), paint(true, "cybernetai")]);
        check("Switch hint: the hint follows the account (the session event and Supabase's own sign-in event repaint the switch)", /syncCheckSwitch\(activePage\(\)\)/.test(fnText("bindAccount")) && /syncCheckSwitch\(activePage\(\)\);if\(session\?\.access_token\)signedInNow\(\)/.test(fnText("watchSignIn")));
      }

      // ---- Analysis AI for a signed-in person: no sign-in prompt anywhere on the page
      {
        const tidy = (texts) => {
          const nodes = { bubble: { textContent: texts[0] }, status: { textContent: texts[1] }, saved: { textContent: texts[2] } };
          run(["AI_GREETING", "tidyAnalysisAi"], ["$"], "tidyAnalysisAi", sel => (/chat-bubble-inner/.test(sel) ? nodes.bubble : /aiApiStatus/.test(sel) ? nodes.status : /proHistoryList/.test(sel) ? nodes.saved : null))();
          return Object.values(nodes).map(n => n.textContent);
        };
        const before = ["Sign in, then paste or drop anything suspicious below: a message, a link or a screenshot.", "Sign in to use Analysis AI.", "Sign in to see your saved explanations."];
        const after = tidy(before);
        check("Analysis AI (signed in): the page's own sign-in lines (greeting, status, saved list) are rewritten at start, so none asks for a sign-in; text script.js already wrote is left alone", after.every(t => !/sign in/i.test(t)) && after[0].startsWith("Paste anything suspicious below") && tidy(["Hello", "4 of 5 left", "Nothing yet"]).join("|") === "Hello|4 of 5 left|Nothing yet" && before.every(t => /^Sign in/.test(t)) && /<div class="chat-bubble-inner">Sign in, then paste or drop/.test(html), after);
        check("Analysis AI (signed in): the AI consent sheet is unchanged: the fetch layer still asks before the first send, the notice version is the same, and Not now still sends nothing", /AI_ENDPOINT\.test\(url\)/.test(iosJs) && /if\(!awaitconsent\.ensure\(\)\)returnconsentDeclined\(\)/.test(squash(iosJs)) && /AI_CONSENT_VERSION="2026-11-ios-1"/.test(squash(iosJs)) && /code:"AI_CONSENT_REQUIRED"/.test(squash(iosJs)));
        check("Analysis AI (signed in): sending a message from the page itself still needs an account (the guest hint is true; the card comes first so a guest never types into it)", /function sendChatMessage\(\)\{if\(!isSignedIn\(\)\)\{openAuthModal\("signup"\);return\}/.test(script));
      }

      // ---- the card as a modal: focus, Escape, inert background, native tab bar, the email forms above it
      {
        const t = fnText("signInCard");
        check("Card modal: it is a sheet (role dialog, aria-modal, named after its title), sticky: only its own choices, Escape or a sign-in close it", /label:title/.test(t) && /sticky:true/.test(t) && /sheet\(\{id:"cnSignIn"/.test(t) && /finish\(value\)|constfinish=value=>/.test(t));
        check("Card modal: Escape never traps: the launch card's guest way out, a guest's card Cancel; it waits while the email form or a legal page is open above, and for the Escape that just closed the form", /finish\(launch\?"guest":"cancel"\)/.test(t) && /\$\("#authModal\.show"\)\|\|\$\("#cnLegalSheet"\)\|\|performance\.now\(\)-authClosedAt<150/.test(t) && /e\.stopImmediatePropagation\(\)/.test(t) && /watchAuthModal\(\);/.test(fnText("start")));
        check("Card modal: the page behind is inert while it is up and handed back before the sheet returns focus; the native tab bar steps aside and returns", t.indexOf("inertBehind(true)") > 0 && t.indexOf("inertBehind(false)") > 0 && t.indexOf("inertBehind(false)") < t.indexOf("done(value)") && t.indexOf("holdBar(true)") > 0 && t.indexOf("holdBar(false)") < t.indexOf("done(value)"));
        const behind = run(["BEHIND"], [], "BEHIND");
        check("Card modal: the inert list covers the page, the header, the Check switch, the web tab bar and the skip link (the email form and the toast are not in it)", ["#cnMain", ".navbar", "#cnIosSegWrap", "#cnIosTabbar", ".cn-skip"].every(s => behind.includes(s)) && !behind.includes("#authModal"), behind);
        check("Card modal: the keyboard coming down never gives the native tab bar back over the card or the stage", /setHidden\(\{hidden:barByCard\|\|!!\$\("#cnIntroStage"\)\}\)/.test(squash(iosJs)));
        const z = sel => Number(new RegExp(`${sel.replace(/[.]/g, "\\.")}\\{[^}]*z-index:(\\d+)`).exec(css)?.[1]);
        const authZ = Number(/html\.cn-ios\.cn-ios-gated#authModal\{z-index:(\d+)/.exec(css)?.[1]);
        check("Card CSS: the email form (#authModal, the website's rule is an id at 1600) opens above the card (2000) and below the in-app legal pages (2100)", authZ > z(".cn-ios-sheet-backdrop") && authZ < z(".cn-ios-legal-sheet"), [authZ, z(".cn-ios-sheet-backdrop"), z(".cn-ios-legal-sheet")]);
        const choicesRule = (css.match(/\.cn-signin-choices>:is\(\.cn-ios-apple-btn,\.cn-ios-google-btn,\.primary-btn,\.secondary-btn\)\{([^}]*)\}/) || [])[1] || "";
        check("Card CSS: the four choices share one rule: full width and at least 48 pt tall, Apple's button included (so it is never smaller than the others)", /width:100%/.test(choicesRule) && /min-height:50px/.test(choicesRule), choicesRule);
        check("Card CSS: the legal links get a 44 pt touch area (a pseudo-element reaching 14 px above and below a 17 px line, so the sentence keeps its line gap) and the guest link keeps the 44 pt link button", /\.cn-legal-link-btn:after\{[^}]*content:""[^}]*inset:-14px-6px/.test(css) && /\.cn-ios-link-btn\{[^}]*min-height:44px/.test(css), css.match(/cn-legal-link-btn:after\{[^}]*\}/)?.[0]);
        check("Card CSS: Pause motion stills the sheets as reduced motion does", /html\.cn-still\.cn-ios-sheet,html\.cn-still\.cn-ios-sheet-backdrop,html\.cn-still\.cn-ios-legal-sheet\{transition:none!important\}/.test(css));
      }

      // ---- the four choices: Apple, Google, email, Create account; offline; errors
      {
        const mkWire = ({ offline, appleOk = true, googleOk = true }) => {
          const log = [];
          const line = { hidden: true, textContent: "", dataset: {} };
          let handler = null;
          const scope = { addEventListener: (type, fn) => { if (type === "click") handler = fn; }, contains: () => true };
          run(["OFFLINE_GATE", "OFFLINE_SIGNIN", "wireSignIn"], ["$", "offline", "account", "signInWithApple", "signInWithGoogle", "signedInNow", "report"], "wireSignIn",
            () => line, offline, () => ({ openAuthModal: mode => log.push(`modal ${mode}`) }), async (b, o) => { log.push(`apple ${o.view}`); return appleOk; }, async () => { log.push("google"); return googleOk; }, () => log.push("signedInNow"), () => {})(scope, { launch: true });
          const tap = async what => { await handler({ target: { closest: () => ({ getAttribute: () => what }) } }); };
          return { log, line, tap };
        };
        const on = mkWire({ offline: false });
        await on.tap("apple");
        await on.tap("google");
        await on.tap("email");
        await on.tap("create");
        const off = mkWire({ offline: true });
        const shownAtOpen = off.line.textContent;
        await off.tap("apple");
        const afterApple = off.line.textContent;
        await off.tap("google");
        const afterGoogle = off.line.textContent;
        await off.tap("email");
        const failed = mkWire({ offline: false, appleOk: false });
        await failed.tap("apple");
        const failedGoogle = mkWire({ offline: false, googleOk: false });
        await failedGoogle.tap("google");
        // Changed 30 Oct 2026: Sign in with Google joined the card (Apple, Google, email, Create account), wired the same way as Apple
        check("Choices: Apple and Google each run their one sign-in and, once it succeeds, tell the card; email and Create account open the existing email forms (login and signup)", on.log.join(" | ") === "apple login | signedInNow | google | signedInNow | modal login | modal signup", on.log);
        check("Choices: offline, the card says so when it opens and when Apple or Google is tapped (their sheets are not opened), the email forms still open with their own messages, and a failed Apple or Google sign-in does not tell the card", shownAtOpen === run(["OFFLINE_GATE"], [], "OFFLINE_GATE") && afterApple === shownAtOpen && afterGoogle === shownAtOpen && off.log.join(" | ") === "modal login" && failed.log.join(" | ") === "apple login" && failedGoogle.log.join(" | ") === "google", [shownAtOpen, afterApple, afterGoogle, off.log, failed.log, failedGoogle.log]);
        const gateText = run(["OFFLINE_GATE", "OFFLINE_SIGNIN"], [], "[OFFLINE_GATE, OFFLINE_SIGNIN]");
        // 30 Oct 2026 (review): the launch card's link "Continue without an account" is right under the note, so the note no longer repeats it
        check("Choices: the offline notes: the launch card's note is short (its guest link sits right under it), the other cards name what still works", gateText[0] === "You're offline. Connect to the internet to sign in." && !/continue without/i.test(gateText[0]) && gateText[1] === "You're offline. Connect to the internet to sign in. Quick Scan, QR and Learn still work.");
        check("Offline: Continue without an account needs no network (the card's handler only resolves the card), and only the Apple and Google sign-ins check the connection", !/offline|fetch|navigator\.onLine/.test(fnText("signInCard")) && (fnText("wireSignIn").match(/if\(offline\)\{say\(offlineText,"info"\);return\}/g) || []).length === 2);
        check("Choices: nothing is a dead end: an unexpected problem shows \"Something went wrong\" on the card's own message line", /catch\(error\)\{report\(error,`signin\$\{what\}`\);say\("Somethingwentwrong\.Pleasetryagain\."\)\}/.test(fnText("wireSignIn")));
        check("Choices: a failed Apple sign-in says so, with the email way out, on the line it came from (the existing words); a cancelled one says nothing", squash(iosJs).includes(squash(`say("Sign in with Apple didn't finish. Please try again, or use your email and password.")`)) && /if\(error\?\.code==="CANCELED"\|\|\/cancel\|1001\/i\.test\(text\)\)say\("",""\);?elseif\(error\?\.code==="IN_PROGRESS"\)\{\}/.test(fnText("signInWithApple")));
        {
          // 10 Nov 2026: Apple's "unknown" error after the sheet was shown is a cancel (AppleSignInPlugin.swift), and a real failure is reported with Apple's own code
          const swift = await readFile(path.join(mobile, "native", "App", "Plugins", "AppleSignInPlugin.swift"), "utf8");
          const sq = swift.replace(/\s+/g, " ");
          check("Sign in with Apple (native): canceled, or unknown after the sheet was presented, is CANCELED; the sheet counts as shown once iOS asks for a window; every error carries Apple's domain and code",
            /private var sheetWasShown = false/.test(swift) && /func presentationAnchor\(for controller: ASAuthorizationController\) -> ASPresentationAnchor \{ sheetWasShown = true/.test(sq) && /authError\.code == \.canceled \|\| \(authError\.code == \.unknown && sheetWasShown\)/.test(swift) && /"CANCELED", error, details\)/.test(swift) && /"FAILED", error, details\)/.test(swift) && /"nativeDomain": native\.domain, "nativeCode": native\.code/.test(swift));
          const run2 = async err => {
            const log = { said: [], reported: [] };
            const fn = new Function("P", "supabase", "legalAccepted", "legalError", "storeAcceptance", "rememberLoginAcceptance", "authMessage", "$", "randomNonce", "sha256Hex", "report", "toast", `${iosSrc(declOf("appleSignInBusy"))};\n${iosSrc(fnOf("signInWithApple"))};\nreturn signInWithApple;`)(
              () => ({ signIn: async () => { throw err; } }), () => ({ auth: {} }), () => true, () => {}, () => {}, () => {}, () => {}, () => null, () => "n", async () => "h", (e, where) => log.reported.push([e, where]), () => {});
            await fn({ disabled: false }, { view: "login", say: (a, b) => log.said.push(a) });
            return log;
          };
          const cancelled = await run2(Object.assign(new Error("Sign in with Apple was cancelled."), { code: "CANCELED", data: { nativeDomain: "com.apple.AuthenticationServices.AuthorizationError", nativeCode: 1000 } }));
          const failed = await run2(Object.assign(new Error("Sign in with Apple did not finish. Please try again."), { code: "FAILED", data: { nativeDomain: "com.apple.AuthenticationServices.AuthorizationError", nativeCode: 1004 } }));
          const plain = await run2(new Error("boom"));
          check("Sign in with Apple (JavaScript): CANCELED shows nothing and reports nothing (also with a native code 1000); FAILED reports with Apple's code and says it did not finish; an error with no native code is reported as it is",
            cancelled.said.at(-1) === "" && cancelled.reported.length === 0 && /didn't finish/.test(failed.said.at(-1)) && failed.reported.length === 1 && /\(com\.apple\.AuthenticationServices\.AuthorizationError 1004\)/.test(failed.reported[0][0].message) && failed.reported[0][1] === "apple sign-in" && plain.reported.length === 1 && plain.reported[0][0].message === "boom", [cancelled, failed, plain]);
          // app 1.1.1: a double tap starts one sign-in; the plugin's IN_PROGRESS is quiet
          const busy = await run2(Object.assign(new Error("Sign in with Apple is already open."), { code: "IN_PROGRESS" }));
          check("Sign in with Apple (JavaScript): the plugin's IN_PROGRESS shows no message and reports nothing; CANCELED stays quiet too", busy.reported.length === 0 && busy.said.every(t => t === "") && cancelled.said.every(t => t === ""), busy);
          {
            const log = { native: 0, said: [], reported: [], signedIn: 0 };
            const waiting = [];
            const finishApple = value => waiting.splice(0).forEach(resolve => resolve(value));
            const fn = new Function("P", "supabase", "legalAccepted", "legalError", "storeAcceptance", "rememberLoginAcceptance", "authMessage", "$", "randomNonce", "sha256Hex", "report", "toast", "refreshAccountName", `${iosSrc(declOf("appleSignInBusy"))};\n${iosSrc(fnOf("signInWithApple"))};\nreturn signInWithApple;`)(
              () => ({ signIn: () => { log.native++; return new Promise(r => { waiting.push(r); }); } }),
              () => ({ auth: { signInWithIdToken: async () => { log.signedIn++; return { error: null }; } } }),
              () => true, () => {}, () => {}, () => {}, () => {}, () => null, () => "n", async () => "h", (e, where) => log.reported.push(where), () => {}, async () => {});
            const b1 = { disabled: false }, b2 = { disabled: false };
            const say = t => log.said.push(t);
            const first = fn(b1, { view: "login", say });
            await new Promise(r => setTimeout(r, 0));
            const second = await Promise.race([fn(b2, { view: "login", say }), new Promise(r => setTimeout(() => r("still waiting"), 100))]);
            const saidBefore = log.said.length;
            const midway = { native: log.native, b1: b1.disabled, b2: b2.disabled };
            finishApple({ idToken: "token" });
            const firstResult = await first;
            const thirdRun = fn(b2, { view: "login", say });
            await new Promise(r => setTimeout(r, 0));
            finishApple({ idToken: "token" });
            const third = await thirdRun;
            check("Sign in with Apple (JavaScript): a second tap while one sign-in runs returns false at once, opens no second Apple sheet and leaves its button and the message line alone; the first finishes and the next tap works",
              second === false && midway.native === 1 && midway.b1 === true && midway.b2 === false && saidBefore === 1 && firstResult === true && b1.disabled === false && log.signedIn === 2 && third === true && log.native === 2 && log.reported.length === 0, [second, midway, firstResult, third, log]);
          }
        }
        {
          // QR result sheet (10 Nov 2026): Wi-Fi, contact and payment codes show the engine's own reasons and advice, not the generic lines
          const vm2 = await import("node:vm");
          const ctx2 = vm2.createContext({ console, URL, URLSearchParams, TextEncoder, TextDecoder, Intl });
          ctx2.window = ctx2;
          vm2.runInContext(await readFile(path.join(root, "public", "cybernet-engine.js"), "utf8"), ctx2);
          const Eng = ctx2.CyberNetEngine || ctx2.window.CyberNetEngine;
          const qrSummary = run(["QR_OWN_WORDS", "qrSummary"], [], "qrSummary");
          const sum = value => { const a = Eng.analyzeQr(value); const plain = Eng.plainSummary(a.result, { fallbackText: "" }); return { a, plain, own: qrSummary(a.kind, a.result, plain) }; };
          const wifi = sum("WIFI:T:WPA;S:Cafe Net;P:secret;;"), openWifi = sum("WIFI:T:nopass;S:Cafe Net;;"), card = sum("BEGIN:VCARD\nVERSION:3.0\nFN:Sam Lee\nTEL:+15550100\nEND:VCARD"), pay = sum("bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=1"), site = sum("https://example.org/page"), txt = sum("Hello there, see you at five");
          check("QR sheet: a Wi-Fi code shows the engine's own reasons (the network and what joining means) and its own advice, not 'We didn't find the usual signs of a scam'", wifi.a.kind === "wifi" && JSON.stringify(wifi.own.points) === JSON.stringify(wifi.a.result.reasons.slice(0, 3)) && wifi.own.action === wifi.a.result.advice.slice(0, 2).join(" ") && wifi.own.lead === wifi.a.result.scamType && /Cafe Net/.test(wifi.own.points[0]) && !/usual signs of a scam/.test(JSON.stringify(wifi.own)) && /usual signs of a scam/.test(JSON.stringify(wifi.plain)), [wifi.own, wifi.plain]);
          check("QR sheet: an open Wi-Fi network adds the engine's open-network reason; a contact card shows its own two lines of advice", openWifi.own.points.length === 3 && /Open networks/.test(openWifi.own.points[2]) && card.a.kind === "contact" && card.own.points[0] === card.a.result.reasons[0] && card.own.action === card.a.result.advice.slice(0, 2).join(" ") && card.own.lead === "Contact card", [openWifi.own, card.own]);
          check("QR sheet: a payment code shows the engine's reasons and advice instead of 'It matches patterns CyberNet AI sees in scams'", pay.a.kind === "payment" && /payment destination/.test(pay.own.points[0]) && /Only pay a QR code you received directly/.test(pay.own.action) && /matches patterns/.test(JSON.stringify(pay.plain)) && !/matches patterns/.test(JSON.stringify(pay.own)), [pay.own, pay.plain]);
          check("QR sheet: a web address and plain text keep the plain summary exactly as before, and a result with no reasons falls back to it", JSON.stringify(site.own) === JSON.stringify(site.plain) && JSON.stringify(txt.own) === JSON.stringify(txt.plain) && JSON.stringify(qrSummary("wifi", { reasons: [] }, { x: 1 })) === '{"x":1}' && JSON.stringify(qrSummary("wifi", null, { x: 1 })) === '{"x":1}', [site.kind, txt.a.kind]);
        }
      }

      // ---- App Store ratings prompt (app 1.1.1, owner 1 Dec 2026: "1 week after downloading, not more and not less"): asked once, at
      // the first calm moment on or after day 7 since the install, never after Recovery, never again automatically. The install date and
      // asking functions are cut out of the built ios.js and run with a fake store, clock and plugin.
      {
        const kv = new Map();
        const fakeStore = { get: k => (kv.has(k) ? kv.get(k) : null), set: (k, v) => kv.set(k, String(v)), del: k => kv.delete(k) };
        const asked = [], opened = [], reported = [];
        let plugin = { requestReview: async () => { asked.push(1); } };
        let page = "cybernet";
        const stack = [];
        let rv = null;
        try {
          rv = run(["INTRO_KEY", "INSTALL_KEY", "REVIEW_KEY", "REVIEW_WAIT_MS", "REVIEW_AFTER_RECOVERY_MS", "REVIEW_CALM_PAGES", "APP_REVIEW_URL", "reviewMoment", "noteInstall", "installedAt", "reviewRead", "reviewDue", "maybeAskReview", "rateApp"],
            ["store", "P", "activePage", "sheetStack", "cardOpen", "$", "offline", "report", "openExternal"],
            "{ INTRO_KEY, INSTALL_KEY, REVIEW_KEY, REVIEW_WAIT_MS, REVIEW_CALM_PAGES, APP_REVIEW_URL, reviewMoment, noteInstall, installedAt, reviewRead, maybeAskReview, rateApp, set(k, v) { if (k === 'cardOpen') cardOpen = v; if (k === 'offline') offline = v; } }",
            fakeStore, name => (name === "CNReview" ? plugin : null), () => page, stack, null, () => null, false, (e, where) => reported.push(where), url => opened.push(url));
        } catch (error) { check("Ratings prompt: its functions can be run", false, error.message); }
        if (rv) {
          const DAY = 24 * 60 * 60 * 1000, HOUR = 60 * 60 * 1000, t0 = Date.parse("2026-12-01T10:00:00Z");
          check("Ratings prompt: the wait is exactly 7 days; the install and review keys are not Preferences or cybernet* keys (sign-out and Clear data keep them)", rv.REVIEW_WAIT_MS === 7 * DAY && rv.INSTALL_KEY === "cn-install-1" && rv.REVIEW_KEY === "cn-review-1" && !/^cybernet/i.test(rv.INSTALL_KEY + rv.REVIEW_KEY));
          // a new install: the first launch stamps now, and a later launch never moves it
          const first = rv.noteInstall(t0), again = rv.noteInstall(t0 + 3 * DAY);
          check("Ratings prompt: a new install stamps its install time once (a later launch keeps the first stamp)", first === t0 && again === t0 && rv.installedAt() === t0 && kv.get("cn-install-1") === String(t0), [first, again]);
          page = "home";
          const day0 = rv.maybeAskReview("home", t0 + HOUR), day6 = rv.maybeAskReview("home", t0 + 7 * DAY - 1);
          check("Ratings prompt: never before 7 full days since the install, however much the app is used", day0 === false && day6 === false && asked.length === 0, [day0, day6]);
          const day7 = rv.maybeAskReview("home", t0 + 7 * DAY);
          check("Ratings prompt: asks at the first calm moment on day 7 and writes the asked stamp", day7 === true && asked.length === 1 && rv.reviewRead().askedAt === t0 + 7 * DAY, [day7, rv.reviewRead()]);
          const day8 = rv.maybeAskReview("home", t0 + 8 * DAY), day400 = rv.maybeAskReview("learn", t0 + 400 * DAY);
          check("Ratings prompt: once only; it never asks again by itself (not after 60 days, not after a year)", day8 === false && day400 === false && asked.length === 1, [day8, day400]);
          // the calm-moment guards, on day 9 of a fresh install
          kv.clear();
          rv.noteInstall(t0);
          const t1 = t0 + 9 * DAY;
          page = "recovery"; const onRecovery = rv.maybeAskReview("close", t1); page = "home";
          rv.reviewMoment.recoveryAt = t1 - 60 * 1000; const justLeft = rv.maybeAskReview("home", t1);
          stack.push({}); rv.reviewMoment.recoveryAt = 0; const overSheet = rv.maybeAskReview("home", t1); stack.pop();
          rv.set("cardOpen", Promise.resolve()); const overCard = rv.maybeAskReview("home", t1); rv.set("cardOpen", null);
          rv.set("offline", true); const off = rv.maybeAskReview("home", t1); rv.set("offline", false);
          const saved = plugin; plugin = null; const noPlugin = rv.maybeAskReview("home", t1); plugin = saved;
          check("Ratings prompt: never on Recovery or within 10 minutes of leaving it, never over a sheet or the sign-in card, never offline or without the plugin (and it stays due for later)", [onRecovery, justLeft, overSheet, overCard, off, noPlugin].every(x => x === false) && asked.length === 1 && rv.reviewRead().askedAt === 0, [onRecovery, justLeft, overSheet, overCard, off, noPlugin]);
          rv.reviewMoment.recoveryAt = t1 - 11 * 60 * 1000;
          const later11 = rv.maybeAskReview("home", t1);
          check("Ratings prompt: 10 minutes after Recovery, the next calm moment asks", later11 === true && asked.length === 2);
          rv.reviewMoment.recoveryAt = 0;
          // someone updating from 1.1.0 (or 1.0): the intro's own stamp (cn-ios-intro-1, the time the welcome finished) is their first use
          kv.clear(); kv.set(rv.INTRO_KEY, String(t0 - 30 * DAY));
          const old = rv.noteInstall(t0);
          const oldAsk = rv.maybeAskReview("home", t0 + HOUR);
          check("Ratings prompt: updating from 1.1.0 after more than a week of use, the install date is the intro's stamp, so the next calm moment asks", old === t0 - 30 * DAY && oldAsk === true && asked.length === 3, [old, oldAsk]);
          kv.clear(); kv.set(rv.INTRO_KEY, String(t0 - 2 * DAY));
          const recent = rv.noteInstall(t0);
          const recentEarly = rv.maybeAskReview("home", t0 + 4 * DAY), recentDue = rv.maybeAskReview("home", t0 + 5 * DAY);
          check("Ratings prompt: updating from 1.1.0 two days after installing, it still waits for day 7 since that first use (not 7 days after the update)", recent === t0 - 2 * DAY && recentEarly === false && recentDue === true && asked.length === 4, [recent, recentEarly, recentDue]);
          kv.clear(); kv.set(rv.INTRO_KEY, "yes");
          const odd = rv.noteInstall(t0);
          kv.clear(); kv.set(rv.INTRO_KEY, String(t0 + 50 * DAY));
          const future = rv.noteInstall(t0);
          kv.clear(); kv.set("cn-ios-tracking", "denied");
          const trackedOnly = rv.noteInstall(t0);
          check("Ratings prompt: an earlier app whose stamp can't be read (or is in the future), or that left only its tracking answer, counts as installed 7 days ago", odd === t0 - 7 * DAY && future === t0 - 7 * DAY && trackedOnly === t0 - 7 * DAY, [odd, future, trackedOnly]);
          kv.clear(); kv.set(rv.REVIEW_KEY, JSON.stringify({ checks: 2, askedAt: t0 - 3 * DAY })); kv.set(rv.INTRO_KEY, String(t0 - 90 * DAY));
          rv.noteInstall(t0);
          check("Ratings prompt: a TestFlight tester already asked by the earlier 1.1.1 rule is not asked again", rv.maybeAskReview("home", t0) === false && asked.length === 4);
          kv.clear();
          check("Ratings prompt: with no install stamp at all it never asks (a stamp is always written at launch first)", rv.installedAt() === 0 && rv.maybeAskReview("home", t0 + 100 * DAY) === false && asked.length === 4);
          rv.noteInstall(t0);
          plugin = { requestReview: async () => { throw new Error("no scene"); } };
          const failing = rv.maybeAskReview("account", t0 + 7 * DAY);
          await new Promise(r => setTimeout(r, 0));
          check("Ratings prompt: a plugin that fails is reported and still counts as asked (no second try)", failing === true && reported.includes("review account") && rv.reviewRead().askedAt === t0 + 7 * DAY && rv.maybeAskReview("account", t0 + 70 * DAY) === false, reported);
          kv.set(rv.REVIEW_KEY, "not json"); kv.set(rv.INSTALL_KEY, "soon");
          check("Ratings prompt: damaged stored values read as not asked and no install date", JSON.stringify(rv.reviewRead()) === '{"askedAt":0}' && rv.installedAt() === 0);
          rv.rateApp();
          check("Ratings prompt: Account > Rate CyberNet AI opens CyberNet AI's own write-a-review page through openExternal", opened.length === 1 && opened[0] === "https://apps.apple.com/app/id6828596086?action=write-review" && rv.APP_REVIEW_URL === opened[0]);
          check("Ratings prompt: the calm pages are Home, Learn and Account (never Recovery or a Check page)", rv.REVIEW_CALM_PAGES.join("|") === "home|learn|account");
        }
        // where it is wired: the install stamp at launch before the intro decides anything; asking only at the calm moments; no usage counting left
        const deco = fnText("decorateResults"), qr = fnText("showQrVerdict"), pagesFn = fnText("watchPages"), closeX = fnText("addNewCheckX"), startFn = fnText("start");
        check("Ratings prompt: the install time is stamped at every launch, before the first-launch check reads the intro stamp", startFn.indexOf("noteInstall()") > 0 && startFn.indexOf("noteInstall()") < startFn.indexOf("constfirst=!store.get(INTRO_KEY)"));
        check("Ratings prompt: no usage counting is left (the old 'after three checks' rule is gone)", !/noteFinishedCheck|REVIEW_AFTER\b|REVIEW_GAP_MS/.test(iosJs) && /if\(area\.kind!=="recovery"\)haptic\(tone\)/.test(deco) && !/noteFinishedCheck/.test(qr));
        check("Ratings prompt: asked only when a LOW RISK QR verdict is closed (not Open in Safari, Scan another or the AI), when a LOW RISK Quick Scan result is closed with its X, or on arriving at a calm page; Recovery stamps the time instead", /\.then\((\w+)=>\{syncTabs\(\);if\(\1===null&&v\.tone==="safe"\)later\(\(\)=>maybeAskReview\("qr"\),400\);?\}\);?\}$/.test(qr) && /constcalm=!\/result-has-danger\|verdict-headline-danger\|uncertain\//.test(closeX) && /if\(calm\)later\(\(\)=>maybeAskReview\("close"\),400\)/.test(closeX) && /if\(now==="recovery"\|\|from==="recovery"\)reviewMoment\.recoveryAt=Date\.now\(\);elseif\(REVIEW_CALM_PAGES\.includes\(now\)\)later\(\(\)=>maybeAskReview\(now\),700\)/.test(pagesFn) && (squash(iosJs).match(/maybeAskReview\(/g) || []).length === 4, [qr.slice(-300)]);
        check("Ratings prompt: the stamp is stored before the native call, and the native call is the only CNReview use", /store\.set\(REVIEW_KEY,JSON\.stringify\(\{askedAt:now\}\)\);try\{Promise\.resolve\(review\.requestReview\(\)\)/.test(fnText("maybeAskReview")) && (iosJs.match(/CNReview/g) || []).length === 1);
        const rateRow = parse(html.slice(html.indexOf('<section id="account"'), html.indexOf("</section>", html.indexOf('<section id="account"')))).find(n => attr(n, "data-ios-action") === "rate");
        check("Ratings prompt: Account > Help has a Rate CyberNet AI row (for everyone, signed in or not) and bindAccount opens it", rateRow && textOf(rateRow).trim() === "Rate CyberNet AI" && rateRow.tagName === "button" && /elseif\(action==="rate"\)rateApp\(\)/.test(fnText("bindAccount")), rateRow && textOf(rateRow));
        const reviewSwift = await readFile(path.join(mobile, "native", "App", "Plugins", "ReviewPromptPlugin.swift"), "utf8");
        const mainSwift = await readFile(path.join(mobile, "native", "App", "MainViewController.swift"), "utf8");
        check("Ratings prompt (native): ReviewPromptPlugin is CNReview.requestReview(), calls AppStore.requestReview(in:) on the main thread with the web view's window scene, always answers, and is registered once outside the // @iap block",
          /jsName = "CNReview"/.test(reviewSwift) && /CAPPluginMethod\(name: "requestReview", returnType: CAPPluginReturnPromise\)/.test(reviewSwift) && /Task \{ @MainActor in/.test(reviewSwift) && /AppStore\.requestReview\(in: scene\)\s*call\.resolve\(\)/.test(reviewSwift) && /bridge\?\.webView\?\.window\?\.windowScene/.test(reviewSwift) && !/SKStoreReviewController\.requestReview/.test(reviewSwift)
          && (mainSwift.match(/registerPluginInstance\(ReviewPromptPlugin\(\)\)/g) || []).length === 1 && mainSwift.indexOf("ReviewPromptPlugin()") < mainSwift.indexOf("// @iap"));
      }

      // ---- Version 1.1.1: the app, its bundle and the App Store "What's New" text agree
      {
        const mobilePkg = JSON.parse(await readFile(path.join(mobile, "package.json"), "utf8"));
        const lock = JSON.parse(await readFile(path.join(mobile, "package-lock.json"), "utf8"));
        const boot = await read("ios/cn-ios-boot.js");
        const pbx = await readFile(path.join(mobile, "ios", "App", "App.xcodeproj", "project.pbxproj"), "utf8");
        const versions = [...pbx.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map(m => m[1]);
        check("Version: mobile/package.json and its lock say 1.1.1; the bundle's boot script sends it; every MARKETING_VERSION (app and Share Extension) is 1.1.1",
          mobilePkg.version === "1.1.1" && lock.version === "1.1.1" && lock.packages[""].version === "1.1.1" && boot.includes('var VERSION="1.1.1"') && versions.length === 4 && versions.every(v => v === "1.1.1"), [mobilePkg.version, lock.version, versions]);
        const notes = await readFile(path.join(mobile, "RELEASE-NOTES-1.1.1.md"), "utf8").catch(() => "");
        const whatsNew = (notes.split("```")[1] || "").trim();
        // 1.1.1 is the first in-app purchase release (e344bb4), so its What's New may name Pro and subscribing in the app;
        // it still carries no price, no Business plan, no website or link out and no other way to pay.
        check("Version: RELEASE-NOTES-1.1.1.md has a What's New text under 4,000 characters with no price, Business plan, website or link out",
          whatsNew.length > 100 && whatsNew.length < 4000 && !/\$|\d+\.\d\d|price|business|enterprise|website|https?:|www\.|\.app\b|\.com\b|checkout|stripe|pricing/i.test(whatsNew), [whatsNew.length]);
      }

      // ---- Account name (app 1.1.1): a Sign in with Apple account showed the email's first part (the profile is made before the app
      // has Apple's name). The Account tab shows the account's own name instead, refreshes after saving it, and offers "Add your name".
      {
        let an = null;
        try { an = run(["accountName"], [], "accountName"); } catch (error) { check("Account name: accountName can be run", false, error.message); }
        if (an) {
          const u = (email, meta) => ({ email, user_metadata: meta });
          check("Account name: the saved fallback (the email's first part, a Hide My Email code, 'User' or empty) gives way to the account's own name",
            an("walid.test", u("walid.test@example.com", { full_name: "Walid Example" })) === "Walid Example" && an("x7k2abc9", u("x7k2abc9@privaterelay.appleid.com", { first_name: "Sam", last_name: "Lee" })) === "Sam Lee" && an("User", u(null, { full_name: "Sam Lee" })) === "Sam Lee" && an("", u("sam@example.com", { name: "Sam  Lee " })) === "Sam Lee" && an("SAM", u("sam@example.com", { full_name: "Sam Lee" })) === "Sam Lee");
          check("Account name: a name the person set is shown as it is; no real name anywhere gives '' (so the Add your name row shows)",
            an("Samantha Lee", u("sam@example.com", { full_name: "Sam Lee" })) === "Samantha Lee" && an("sam", u("sam@example.com", {})) === "" && an("sam", u("sam@example.com", { full_name: "sam" })) === "" && an("", u("sam@example.com", { full_name: "   " })) === "" && an("", null) === "" && an("x7k2abc9", u("x7k2abc9@privaterelay.appleid.com", {})) === "");
          const server = await import(pathToFileURL(path.join(root, "netlify", "lib", "supabase.mjs")).href).catch(() => null);
          const cases = [["walid.test", u("walid.test@example.com", { full_name: "Walid Example" })], ["Samantha", u("sam@example.com", { full_name: "Sam Lee" })], ["sam", u("sam@example.com", {})], ["", u("sam@example.com", { first_name: "Sam" })], ["User", u(null, { name: "Sam Lee" })]];
          check("Account name: the app shows what the server will save (netlify/lib/supabase.mjs betterProfileName, same rules)", server?.betterProfileName && cases.every(([saved, user]) => an(saved, user) === (server.betterProfileName(saved, user) || (an(saved, user) === saved ? saved : ""))), cases.map(([a, b]) => [an(a, b), server?.betterProfileName?.(a, b)]));
        }
        {
          const calls = [];
          const st = { user: { id: "u1", user_metadata: {} } };
          let resolveFirst;
          const acct = { refreshAccountStatus: () => { calls.push(Date.now()); return calls.length === 1 ? new Promise(r => { resolveFirst = r; }) : Promise.resolve(); } };
          let drawn = 0;
          const ran = run(["refreshAccountName"], ["state", "account", "report", "renderAccount"], "refreshAccountName", () => st, () => acct, () => {}, () => { drawn++; });
          const p = ran({ id: "u1", user_metadata: { full_name: "Sam Lee" } });
          await new Promise(r => setTimeout(r, 0));
          const beforeFirst = calls.length;
          resolveFirst();
          await p;
          check("Account name: after a name is saved, the account-status call in flight is awaited and a fresh one follows, then the Account tab is drawn with the new name", beforeFirst === 1 && calls.length === 2 && drawn === 1 && st.user.user_metadata.full_name === "Sam Lee");
          await ran({ id: "someone-else", user_metadata: { full_name: "X" } });
          check("Account name: a user from another session never replaces the signed-in one", st.user.id === "u1" && st.user.user_metadata.full_name === "Sam Lee");
        }
        {
          // the Add your name sheet, run with a fake sheet and panel
          const make = (updateUser, isOffline = false) => {
            const log = { html: "", done: [], toasts: [], refreshed: [], reported: [], updates: [] };
            const fields = { "#cnNameFirst": { value: "" }, "#cnNameLast": { value: "" } };
            const errorEl = { textContent: "", hidden: true };
            const btn = { disabled: false };
            let handler = null;
            const panel = { querySelector: sel => (sel === ".cn-ios-sheet-error" ? errorEl : fields[sel]), addEventListener: (t, fn) => { handler = fn; } };
            const fn = run(["NAME_MAX", "showNameSheet"], ["sheet", "supabase", "offline", "toast", "report", "refreshAccountName"], "showNameSheet",
              ({ html, onOpen }) => { log.html = html; onOpen(panel, v => log.done.push(v)); return Promise.resolve(); },
              () => ({ auth: { updateUser: async arg => { log.updates.push(arg); return updateUser(arg); } } }), isOffline, t => log.toasts.push(t), (e, w2) => log.reported.push(w2), async user => { log.refreshed.push(user); });
            fn();
            return { log, fields, errorEl, btn, save: () => handler({ target: { closest: () => btn } }) };
          };
          const ok = make(async () => ({ data: { user: { id: "u1" } }, error: null }));
          await ok.save();
          const emptyMsg = ok.errorEl.textContent;
          ok.fields["#cnNameFirst"].value = "  Sam "; ok.fields["#cnNameLast"].value = " Lee";
          await ok.save();
          await new Promise(r => setTimeout(r, 0));
          check("Add your name: both fields empty says what to do and saves nothing; a name is saved to the account (full, first and last), the sheet closes, a toast confirms and the account is refreshed",
            /first name/.test(emptyMsg) && ok.log.updates.length === 1 && JSON.stringify(ok.log.updates[0]) === JSON.stringify({ data: { full_name: "Sam Lee", first_name: "Sam", last_name: "Lee" } }) && ok.log.done.join() === "saved" && ok.log.toasts[0] === "Your name is saved." && ok.log.refreshed.length === 1 && ok.log.refreshed[0]?.id === "u1", [emptyMsg, ok.log]);
          const bad = make(async () => ({ data: null, error: new Error("rate limited") }));
          bad.fields["#cnNameFirst"].value = "Sam";
          await bad.save();
          const off = make(async () => ({ data: null, error: null }), true);
          off.fields["#cnNameFirst"].value = "Sam";
          await off.save();
          check("Add your name: a failed save is reported, says so on the sheet and lets the person try again; offline it says so and sends nothing",
            bad.log.done.length === 0 && bad.log.reported.includes("save name") && /couldn't be saved/.test(bad.errorEl.textContent) && bad.errorEl.hidden === false && bad.btn.disabled === false && off.log.updates.length === 0 && /offline/.test(off.errorEl.textContent), [bad.errorEl, off.errorEl]);
          const nodes = parse(ok.log.html);
          const inputs = nodes.filter(n => n.tagName === "input");
          check("Add your name: two labelled text fields (given-name, family-name), a Save button and Cancel; no word the gate refuses",
            inputs.length === 2 && inputs.every(i => attr(i, "type") === "text" && nodes.some(l => l.tagName === "label" && attr(l, "for") === attr(i, "id"))) && attr(inputs[0], "autocomplete") === "given-name" && attr(inputs[1], "autocomplete") === "family-name" && nodes.some(n => n.tagName === "button" && textOf(n).trim() === "Save") && nodes.some(n => n.tagName === "button" && textOf(n).trim() === "Cancel") && wordHits(ok.log.html.replace(/<[^>]+>/g, " "), { file: "ios/ios.js" }).length === 0);
        }
        const accountHtml = html.slice(html.indexOf('<section id="account"'), html.indexOf("</section>", html.indexOf('<section id="account"')));
        const addRow = parse(accountHtml).find(n => attr(n, "id") === "cnAcctAddName");
        check("Add your name: the row is in the signed-in account group, hidden until renderAccount finds no name (and the account has answered); bindAccount opens the sheet",
          addRow && addRow.tagName === "button" && attr(addRow, "data-ios-action") === "add-name" && attr(addRow, "hidden") !== undefined && textOf(addRow).trim() === "Add your name" && accountHtml.indexOf('id="cnAcctAddName"') > accountHtml.indexOf('id="cnAcctName"') && accountHtml.indexOf('id="cnAcctAddName"') < accountHtml.indexOf('id="cnAcctAi"')
          && /constname=accountName\(s\?\.profile\?\.fullName,user\)/.test(fnText("renderAccount")) && /addName\.hidden=!!name\|\|!s\?\.accountReady/.test(fnText("renderAccount")) && /elseif\(action==="add-name"\)showNameSheet\(\)/.test(fnText("bindAccount")));
        check("Sign in with Apple: after Apple's name is saved to the account, the account is refreshed so the repaired name appears (in the background)",
          /constnamed=awaitsb\.auth\.updateUser\(\{data:\{full_name:`\$\{given\}\$\{family\}`\.trim\(\),first_name:given,last_name:family\}\}\)\.catch\(\(\)=>null\);if\(named&&!named\.error\)refreshAccountName\(named\.data\?\.user\)\.catch\(/.test(fnText("signInWithApple").replace(/\$\{given\} \$\{family\}/, "${given}${family}")));
      }

      // ---- Sign in with Google (owner, 30 Oct 2026): the system's secure sign-in sheet (CNWebAuth), PKCE, a quiet cancel.
      // signInWithGoogle() is cut out of the built ios.js and run against the REAL vendored supabase-js (the bundle's
      // vendor/supabase.js) with a fake network and a fake sheet, so the sign-in address, the PKCE exchange and the
      // hand-over to the app's own client are the library's own behaviour, not a guess. (The real Google flow, and the
      // Swift plugin's compile, can only be tried on a device or in CI.)
      {
        const vmMod = await import("node:vm");
        const supaCode = await read("vendor/supabase.js");
        const HOST = "https://ndtcxippbufqzwcxkyjd.supabase.co";
        const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
        const exp = Math.floor(Date.now() / 1000) + 3600;
        const granted = { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "u1", exp })}.sig`, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "refresh-1", user: { id: "u1", aud: "authenticated", email: "ana@example.com", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };
        const reply = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
        const CODE = "fake-auth-code"; // stands in for the sign-in code: it must never reach an error report
        const quiet = { log() {}, warn() {}, error() {}, debug() {}, info() {} };
        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
        const challengeOf = verifier => createHash("sha256").update(verifier).digest("base64url");
        const GOOGLE_NAMES = ["GOOGLE_CALLBACK", "GOOGLE_SCHEME", "GOOGLE_UNAVAILABLE", "GOOGLE_FAILED", "googleReturn", "googleBusy", "googleClient", "signInWithGoogle"];
        const [FAILED, UNAVAILABLE] = run(["GOOGLE_FAILED", "GOOGLE_UNAVAILABLE"], [], "[GOOGLE_FAILED, GOOGLE_UNAVAILABLE]");
        const attempt = async ({ back, sheet, network = reply(200, granted), config, withPlugin = true, withMain = true, twice = false, again = false }) => {
          const requests = [], said = [], sets = [], toasts = [], reports = [], starts = [], warns = [];
          let created = 0;
          const listened = []; // what the library asks the page to listen to (a browser has a window and a document; supabase-js behaves differently without them)
          const ctx = vmMod.createContext({ window: { addEventListener: type => listened.push(type), removeEventListener() {} }, document: { visibilityState: "visible" }, console: { ...quiet, warn: text => warns.push(String(text)) }, URL, URLSearchParams, TextEncoder, TextDecoder, crypto: globalThis.crypto, setTimeout, clearTimeout, setInterval, clearInterval, atob, btoa, AbortController, Headers, Request, Response, queueMicrotask, WebSocket: class {},
            fetch: async (url, init) => { requests.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null }); return network(); } });
          vmMod.runInContext(supaCode, ctx);
          const web = withPlugin ? { start: async opts => { starts.push(opts); return sheet ? sheet(opts) : { url: back }; } } : null;
          const main = withMain ? { auth: { setSession: async s => { sets.push(s); return { data: {}, error: null }; } } } : null;
          const fn = run(GOOGLE_NAMES, ["P", "supabase", "w", "authMessage", "rememberLoginAcceptance", "report", "$", "toast"], "signInWithGoogle",
            n => (n === "CNWebAuth" ? web : null), () => main, { CYBERNET_CONFIG: config || { SUPABASE_URL: HOST, SUPABASE_ANON_KEY: "publishable-key-for-the-harness" }, supabase: { createClient: (...args) => { created++; return ctx.supabase.createClient(...args); } } },
            () => {}, () => {}, (error, where) => reports.push({ error, where }), () => null, text => toasts.push(text));
          const button = { value: false, history: [], set disabled(v) { this.value = v; this.history.push(v); }, get disabled() { return this.value; } };
          const say = (text, tone) => said.push([text, tone]);
          const results = again ? [await fn(button, { say }), await fn(button, { say })] : await Promise.all(Array.from({ length: twice ? 2 : 1 }, () => fn(button, { say })));
          return { results, requests, said, sets, toasts, reports, starts, button, created, warns, listened };
        };
        const exchanges = r => r.requests.filter(q => /\/auth\/v1\/token\?grant_type=pkce$/.test(q.url));
        const quietEnd = r => r.results[0] === false && r.said.every(([text]) => text === "") && r.sets.length === 0 && r.reports.length === 0 && r.toasts.length === 0 && r.button.history.join() === "true,false";
        const failedEnd = r => r.results[0] === false && r.said.at(-1)?.[0] === FAILED && r.sets.length === 0 && r.button.history.join() === "true,false";
        const callback = "app.cybernetai://auth-callback";

        // a code comes back: PKCE
        const good = await attempt({ back: `${callback}?code=${CODE}` });
        const u = good.starts[0] && new URL(good.starts[0].url);
        check("Google: the sheet gets this project's sign-in address for Google with the exact return address app.cybernetai://auth-callback and a PKCE S256 challenge, and only the scheme app.cybernetai",
          good.starts.length === 1 && u.protocol === "https:" && u.host === "ndtcxippbufqzwcxkyjd.supabase.co" && u.pathname === "/auth/v1/authorize" && u.searchParams.get("provider") === "google" && u.searchParams.get("redirect_to") === callback && u.searchParams.get("code_challenge_method") === "s256" && !!u.searchParams.get("code_challenge") && !u.searchParams.has("skip_http_redirect") && good.starts[0].callbackScheme === "app.cybernetai", good.starts);
        const ex = exchanges(good)[0];
        check("Google: the code is traded once, at /token?grant_type=pkce, with the verifier whose S256 is the challenge that went out; the app's own client then takes the session (both tokens); nothing else is called (no sign-out)",
          exchanges(good).length === 1 && ex.body.auth_code === CODE && ex.body.code_verifier?.length >= 43 && challengeOf(ex.body.code_verifier) === u.searchParams.get("code_challenge") && good.requests.length === 1 && good.sets.length === 1 && good.sets[0].access_token === granted.access_token && good.sets[0].refresh_token === "refresh-1", [good.requests, good.sets]);
        check("Google: success is like Apple's: true, \"You're signed in.\" on the line, the toast, the button back", good.results[0] === true && good.said.at(-1)?.join("|") === "You're signed in.|success" && good.toasts.join() === "You're signed in with Google." && good.button.history.join() === "true,false", [good.said, good.toasts, good.button.history]);

        // a second sign-in in the same page (after a cancel or a sign-out): the one extra client is reused. supabase-js never
        // lets go of a client (a visibilitychange listener stays on the page) and warns about a second one under the same storage key
        const second = await attempt({ back: `${callback}?code=${CODE}`, again: true });
        const secondEx = exchanges(second), secondChallenges = second.starts.map(s => new URL(s.url).searchParams.get("code_challenge"));
        check("Google: a second sign-in in the same page reuses the one extra client (made once, no 'Multiple GoTrueClient instances' warning), and each trade uses the verifier of its own sheet",
          second.created === 1 && second.warns.length === 0 && good.listened.includes("visibilitychange") && second.listened.length === good.listened.length && second.results.join() === "true,true" && second.starts.length === 2 && secondEx.length === 2 && second.sets.length === 2 && secondChallenges[0] !== secondChallenges[1] && secondEx.every((q, i) => challengeOf(q.body.code_verifier) === secondChallenges[i]), [second.created, second.warns, second.listened, second.results]);
        check("Google: one sign-in makes exactly one extra client", good.created === 1 && good.warns.length === 0, [good.created, good.warns]);

        // cancel, refusal and errors
        const cancelled = await attempt({ sheet: async () => { throw Object.assign(new Error("Sign in was cancelled."), { code: "CANCELED" }); } });
        check("Google: closing the sheet (CANCELED) is quiet: nothing is shown, reported or called, and the button comes back", quietEnd(cancelled) && cancelled.requests.length === 0, [cancelled.said, cancelled.reports]);
        const denied = await attempt({ back: `${callback}?error=access_denied&error_code=access_denied&error_description=${encodeURIComponent("Access denied")}` });
        check("Google: saying no on Google's page (access_denied) is quiet too, and nothing is traded", quietEnd(denied) && denied.requests.length === 0, [denied.said, denied.reports]);
        const refusedByServer = await attempt({ back: `${callback}?error=server_error&error_description=${encodeURIComponent(`Unable to exchange external code: ${CODE}`)}` });
        check("Google: any other error in the return says it did not finish (with the email way out), is reported without its text, and signs nobody in", failedEnd(refusedByServer) && refusedByServer.requests.length === 0 && refusedByServer.reports.length === 1 && !String(refusedByServer.reports[0].error.message).includes(CODE), [refusedByServer.said, refusedByServer.reports.map(r => r.error.message)]);
        const refusedExchange = await attempt({ back: `${callback}?code=${CODE}`, network: reply(400, { code: 400, error_code: "validation_failed", msg: `bad code ${CODE}` }) });
        check("Google: a code Supabase refuses says it did not finish, is reported by name only (the provider's text can carry the code), and signs nobody in", failedEnd(refusedExchange) && exchanges(refusedExchange).length === 1 && refusedExchange.reports.length === 1 && !String(refusedExchange.reports[0].error.message).includes(CODE), [refusedExchange.said, refusedExchange.reports.map(r => r.error.message)]);
        const tokens = await attempt({ back: `${callback}#access_token=AT&refresh_token=RT&token_type=bearer` });
        check("Google: tokens in the return address (the implicit form) are refused, no session set (APP-5, login CSRF)", tokens.results[0] === false && exchanges(tokens).length === 0 && tokens.sets.length === 0, tokens.sets);
        const wrong = await Promise.all([`https://evil.example/auth-callback?code=${CODE}`, `app.cybernetai://elsewhere?code=${CODE}`, callback, "not a url"].map(back => attempt({ back })));
        check("Google: a return to any other address, or with neither a code nor tokens, signs nobody in and trades nothing", wrong.every(r => failedEnd(r) && exchanges(r).length === 0), wrong.map(r => r.said));
        const doubled = await attempt({ back: `${callback}?code=${CODE}`, sheet: async () => { await sleep(40); return { url: `${callback}?code=${CODE}` }; }, twice: true });
        check("Google: a double tap opens one sheet and signs in once", doubled.starts.length === 1 && doubled.sets.length === 1 && doubled.results.slice().sort().join() === "false,true", [doubled.starts.length, doubled.results]);
        const missing = await Promise.all([attempt({ back: callback, withPlugin: false }), attempt({ back: callback, withMain: false }), attempt({ back: callback, config: { SUPABASE_URL: HOST } })]);
        check("Google: without the plugin (a desktop preview), the app's Supabase client or the public config it says so and does nothing else", missing.every(r => r.results[0] === false && r.said.at(-1)?.[0] === UNAVAILABLE && r.starts.length === 0 && r.requests.length === 0), missing.map(r => r.said));

        // the source: the plugin's name, the two clients, no secret
        const googleText = fnText("signInWithGoogle");
        check("Google: the sheet is the CNWebAuth plugin; the extra client is PKCE and in memory only and never signs out; the app's own client keeps the default flow (the password-reset page reads tokens, never a PKCE code)",
          squash(iosJs).includes('P("CNWebAuth")') && /web\.start\(\{url:signInUrl\.toString\(\),callbackScheme:GOOGLE_SCHEME\}\)/.test(googleText) && /flowType:"pkce",persistSession:false,autoRefreshToken:false,detectSessionInUrl:false/.test(googleText) && /oauth\.auth\.signInWithOAuth\(\{provider:"google",options:\{redirectTo:GOOGLE_CALLBACK,skipBrowserRedirect:true\}\}\)/.test(googleText) && !/signOut/.test(googleText) && !/flowType/.test(script) && /flowType: "implicit"/.test(await readFile(path.join(root, "public", "app", "reset.js"), "utf8")));
        const [cbValue, schemeValue] = run(["GOOGLE_CALLBACK", "GOOGLE_SCHEME"], [], "[GOOGLE_CALLBACK, GOOGLE_SCHEME]");
        check("Google: the return address is exactly app.cybernetai://auth-callback, with the scheme app.cybernetai (what Supabase's redirect list must contain)", cbValue === "app.cybernetai://auth-callback" && schemeValue === "app.cybernetai" && cbValue.startsWith(`${schemeValue}://`));
        check("Google: no key or secret in ios.js (the public config is read at run time), and no Google address", !/sb_(?:publishable|secret)_|eyJ[\w-]{10,}|service_role|accounts\.google|googleapis/i.test(iosJs) && /w\.CYBERNET_CONFIG/.test(googleText));
        check("Google: a new Google account agrees through the same note as Apple, kept by one shared helper (Apple's behaviour is unchanged)", /rememberLoginAcceptance\(\)/.test(googleText) && /elserememberLoginAcceptance\(\)/.test(fnText("signInWithApple")));
        const remember = existing => { const stored = []; run(["rememberLoginAcceptance"], ["readAcceptance", "LEGAL", "ACCEPTANCE_MAX_AGE", "storeAcceptance"], "rememberLoginAcceptance", () => existing, { version: "v1", privacy: "p1" }, 30 * 24 * 3600e3, email => stored.push(email))(); return stored.length; };
        const current = { version: "v1", privacyVersion: "p1", acceptedAt: new Date().toISOString(), attempts: 0 };
        check("Google and Apple: the acceptance record is kept while an unsent current one exists, and renewed when there is none, it was sent, it is stale or it is for an older text", remember(null) === 1 && remember(current) === 0 && remember({ ...current, serverRecorded: true }) === 1 && remember({ ...current, version: "v0" }) === 1 && remember({ ...current, attempts: 3 }) === 1 && remember({ ...current, acceptedAt: new Date(Date.now() - 40 * 24 * 3600e3).toISOString() }) === 1);

        // the buttons: the Account block, Google's mark and colours, Apple stays the stronger button
        const launchNodes = card ? parse(card.signInCardHtml({ title: "Sign in to CyberNet AI", launch: true, lead: card.GATE_LEAD })) : [];
        const acctChoices = card ? parse(card.signInChoicesHtml("cnAcct")).filter(n => attr(n, "data-signin")) : [];
        check("Account (guest): the same four choices in the same order as the card (Apple, Google, email, Create account)", acctChoices.map(n => attr(n, "data-signin")).join("|") === "apple|google|email|create" && attr(acctChoices[1], "id") === "cnAcctGoogle" && acctChoices.every(n => n.tagName === "button" && attr(n, "type") === "button"));
        const googleButton = launchNodes.find(n => attr(n, "data-signin") === "google");
        const markPaths = (function paths(node, out = []) { for (const c of node?.childNodes || []) { if (c.tagName === "path") out.push(attr(c, "fill")); paths(c, out); } return out; })(googleButton);
        check("Google button: Google's four-colour G as an inline SVG (hidden from VoiceOver, no remote file) and the words Sign in with Google; only Apple's button takes the card's focus",
          markPaths.join("|") === "#EA4335|#4285F4|#FBBC05|#34A853" && googleButton.childNodes.some(c => c.tagName === "svg" && attr(c, "aria-hidden") === "true") && textOf(googleButton).trim() === "Sign in with Google" && launchNodes.filter(n => attr(n, "data-autofocus") !== undefined).length === 1, markPaths);
        const googleRule = rule(".cn-ios-google-btn"), appleRule = rule(".cn-ios-apple-btn");
        check("Google button CSS: Google's dark-theme button (#131314, 1 px #8e918f outline, #e3e3e3 text, pill shape like Apple's), while Apple's stays the solid white one (guideline 4.8: Apple is never the weaker choice)",
          /background:#131314/.test(googleRule) && /border:1pxsolid#8e918f/.test(googleRule) && /color:#e3e3e3/.test(googleRule) && /border-radius:999px/.test(googleRule) && /background:#fff/.test(appleRule) && /color:#000/.test(appleRule), [googleRule, appleRule]);
        check("Sign-in card CSS: the four choices are 8 px apart and 14 px under the lead, so the card stays under 500 px on a 390 x 844 iPhone and the first launch's pitch keeps its two lines (measured 464 px plus the 34 px home-indicator area; see fitPitch)", /\.cn-signin-choices\{display:grid;gap:8px;margin:14px00\}/.test(css), rule(".cn-signin-choices"));
        const privacyPage = await read("legal/privacy.html");
        check("Privacy (iPhone section): it describes Sign in with Google and no longer says the app has no Google sign-in", /<h3>Sign in with Google<\/h3>/.test(privacyPage) && !/no Google sign-in/i.test(privacyPage));

        // native side (Swift cannot be compiled here; CI builds it): one plugin, registered, locked to the project's host and the app's scheme, no Info.plist URL type, no entitlement
        const pluginsDir = path.join(mobile, "native", "App", "Plugins");
        const swiftFiles = (await import("node:fs")).readdirSync(pluginsDir).filter(n => n.endsWith(".swift"));
        const swift = Object.fromEntries(await Promise.all(swiftFiles.map(async n => [n, await readFile(path.join(pluginsDir, n), "utf8")])));
        const mainController = await readFile(path.join(mobile, "native", "App", "MainViewController.swift"), "utf8");
        {
          // six tabs, Home first (owner, 10 Nov 2026): the native bar and the web fallback bar list the same ids in the same order, and the bar fits
          const swiftIds = [...mainController.slice(mainController.indexOf("static let tabs"), mainController.indexOf("barContentHeight")).matchAll(/Tab\(id: "(\w+)"/g)].map(m => m[1]);
          const jsIds = [...(/const TABS=\[([\s\S]*?)\];const PAGE_TAB/.exec(iosJs)?.[1] || "").matchAll(/\{id:"(\w+)"/g)].map(m => m[1]);
          check("Tab bar: the native bar (MainViewController.swift) and TABS in ios.js are the same six ids in the same order, Home first", swiftIds.join() === "home,check,scan,recovery,learn,account" && jsIds.join() === swiftIds.join(), [swiftIds, jsIds]);
          check("Tab bar: Home opens the Home page and the Check tab is still the one that is selected at launch (the app opens on Check)", /\{id:"home",page:"home"/.test(iosJs) && /PAGE_TAB=\{home:"home",cybernet:"check"/.test(iosJs) && /first\(where: \{ \$0\.accessibilityIdentifier == "tab-check" \}\)/.test(mainController));
          check("Tab bar: the classic bar stays (UIDesignRequiresCompatibility), six equal columns in the web fallback, a smaller label on an SE-width screen", /UIDesignRequiresCompatibility/.test(await readFile(path.join(mobile, "scripts", "add-share-extension.cjs"), "utf8")) && /\.cn-ios-tabbar\{[^}]*grid-template-columns:repeat\(6,1fr\)/.test(css) && /@media\(max-width:340px\)\{\.cn-ios-tab\{font-size:10px\}\}/.test(css));
        }
        const web = swift["WebAuthPlugin.swift"] || "";
        const classes = Object.values(swift).map(t => /@objc\((\w+)\)\s*public final class (\w+): CAPPlugin, CAPBridgedPlugin/.exec(t));
        check("Native plugins: every plugin file declares its class once under its own name and is registered in MainViewController, and the JS names are unique", classes.every((m, i) => m && m[1] === m[2] && new RegExp(`identifier = "${m[2]}"`).test(Object.values(swift)[i]) && mainController.includes(`bridge?.registerPluginInstance(${m[2]}())`)) && new Set(Object.values(swift).map(t => /jsName = "(\w+)"/.exec(t)?.[1])).size === swiftFiles.length, swiftFiles);
        const configHost = new URL(/SUPABASE_URL:\s*"([^"]+)"/.exec(await readFile(path.join(root, "public", "config.js"), "utf8"))?.[1] || "https://invalid.invalid").host;
        check("WebAuthPlugin: JS name CNWebAuth with start(), the system sheet shared with Safari (not ephemeral), CANCELED for a closed sheet, and only https on the project's Supabase host with the scheme app.cybernetai",
          /jsName = "CNWebAuth"/.test(web) && /CAPPluginMethod\(name: "start", returnType: CAPPluginReturnPromise\)/.test(web) && /ASWebAuthenticationSession\(url: url, callbackURLScheme: callbackScheme\)/.test(web) && /prefersEphemeralWebBrowserSession = false/.test(web) && /\.canceledLogin/.test(web) && /"CANCELED"/.test(web) && web.includes(`allowedHost = "${configHost}"`) && /allowedScheme = "app\.cybernetai"/.test(web) && /scheme\?\.lowercased\(\) == "https"/.test(web) && schemeValue === "app.cybernetai", configHost);
        const infoPlist = await readFile(path.join(mobile, "ios", "App", "App", "Info.plist"), "utf8");
        check("Native: no Info.plist URL type, no associated domains, no push and no new permission text for the sheet (the Codemagic release check allows only the camera and tracking texts)", !/CFBundleURLTypes/.test(infoPlist) && !/associated-domains|aps-environment/.test(await readFile(path.join(mobile, "native", "App", "App.entitlements"), "utf8")) && [...infoPlist.matchAll(/NS\w+UsageDescription/g)].map(m => m[0]).sort().join() === "NSCameraUsageDescription,NSUserTrackingUsageDescription");
        check("WebAuthPlugin: no key or secret", !/sb_(?:publishable|secret)_|eyJ[\w-]{10,}|service_role|apikey/i.test(web));
      }

      // ---- review of 30 Oct 2026: the sticky pitch, the message line, the legal links, a reminder at cold start, the Account tab, the tips, the demo runs
      {
        // the old pitch (two lines, a rule, a kicker) that stayed above the sheet is gone: the website's quote fades once it is read and the mark rests at the top
        check("Stage: the card and the steps both rise through riseOverStage, and nothing measures a pitch any more (no fitPitch, no kicker)", /overStage\)riseOverStage\(panel\)/.test(fnText("signInCard")) && /overStage\)riseOverStage\(panel\)/.test(fnText("introSheet")) && !/fitPitch|has-lines|has-room|PITCH_GAP|cn-ix-pitch/.test(iosJs));

        // the legal links' touch areas stop at their neighbours
        check("Sign-in card CSS: the legal links' 44 pt touch areas reach 14 px past the text, and the note's margins above and below are 14 px, so they never take a tap from Create account or the guest link", /\.cn-signin-choices\+\.cn-ios-apple-note\{margin:14px00\}/.test(css) && /\.cn-ios-apple-note\.cn-legal-link-btn:after\{content:"";position:absolute;inset:-14px-6px\}/.test(css) && /\.cn-ios-gate-foot\{[^}]*margin-top:14px\}/.test(css), rule(".cn-ios-gate-foot"));

        // a Recovery reminder that starts the app waits for the session before it can show the card
        const mkReminder = async ({ needs, known, signedAfter }) => {
          const log = [];
          let polls = 0;
          const open = run(["openRecoveryFromReminder"], ["needsAccount", "sessionKnown", "signedIn", "navigate"], "openRecoveryFromReminder",
            () => needs, async ms => { log.push(`known ${ms}`); return known; }, () => ++polls > signedAfter, p => log.push(`navigate ${p} after ${polls} polls`));
          await open();
          return log.join(" | ");
        };
        const cold = await mkReminder({ needs: true, known: true, signedAfter: 2 });
        const coldGuest = await mkReminder({ needs: true, known: false, signedAfter: 99 });
        const coldIn = await mkReminder({ needs: false, known: true, signedAfter: 0 });
        check("Reminder at cold start: a saved session is waited for (the card never flashes for someone signed in); a guest goes straight to the card; someone already signed in goes straight to Recovery", cold === "known 600 | navigate recovery after 3 polls" && coldGuest === "known 600 | navigate recovery after 0 polls" && coldIn === "navigate recovery after 0 polls", [cold, coldGuest, coldIn]);
        check("Reminder at cold start: the notification listener uses it (not navigate() at once), and the wait is 1.5 s at most", /addListener\("localNotificationActionPerformed",ev=>\{if\(ev\?\.notification\?\.extra\?\.open==="recovery"\)openRecoveryFromReminder\(\)/.test(fnText("start")) && !/open==="recovery"\)navigate\("recovery"\)/.test(squash(iosJs)) && /i<30&&!signedIn\(\)/.test(fnText("openRecoveryFromReminder")) && /setTimeout\(resolve,50\)/.test(fnText("openRecoveryFromReminder")));

        // the Account tab: Recovery reminders belong to Recovery, so a guest does not see them
        const reminders = /<h2 class="cn-ios-group-title"([^>]*)>Notifications<\/h2>\s*<div class="cn-ios-group"([^>]*)>\s*<div class="cn-ios-row cn-ios-switch-row">\s*<label for="cnReminderSwitch">/.exec(html);
        check("Account (guest): the Notifications group (Recovery reminders and the test reminder) is for a signed-in person only, heading and group both", !!reminders && /data-ios-signed-in/.test(reminders[1]) && /hidden/.test(reminders[1]) && /data-ios-signed-in/.test(reminders[2]) && /hidden/.test(reminders[2]), reminders?.slice(1));

        // the steps: 'No account needed.' is for a guest
        const intro = run(["INTRO"], [], "INTRO");
        check("Steps: \"No account needed.\" is said only to someone who is not signed in (after the sign-in card it would read oddly); the other steps are the same for everyone", intro[0].guest === " No account needed." && !/No account needed/.test(intro[0].text) && intro.slice(1).every(s => !s.guest) && /text:p\.text\+\(member\?"":p\.guest\|\|""\)/.test(fnText("introPages")) && /constpages=introPages\(signedIn\(\)\)/.test(fnText("introSheet")), intro[0]);
        check("Launch: the welcome pages open with the app's mark and end with what an account adds, worded for a guest or a member; no price, plan or purchase", /introPages\(signedIn\(\)\)/.test(fnText("introSheet")) && /\{id:"welcome",title:INTRO_WELCOME\.title/.test(fnText("introPages")) && /tip:member\?INTRO_ACCOUNT\.member:INTRO_ACCOUNT\.guest/.test(fnText("introPages")) && /class="cn-onb-icon"/.test(iosJs) && !/\$|price|\bplans?\b|\bPro\b|subscri|\bbuy\b|purchase|website/i.test(JSON.stringify(run(["INTRO", "INTRO_WELCOME", "INTRO_ACCOUNT"], [], "[INTRO, INTRO_WELCOME, INTRO_ACCOUNT]")).replace(/\ba plan, step by step\b/g, " ")));
        check("Launch: the welcome pages are swiped (scroll snap) or stepped with Back / Next; only the page in view is reachable (inert, aria-hidden) and a polite line names it; Escape is Skip on a keyboard; the pictures are aria-hidden", /page\.inert=!here/.test(fnText("introSheet")) && /toggleAttribute\("aria-hidden",!here\)/.test(fnText("introSheet")) && /aria-live="polite"data-onb-say/.test(fnText("introSheet")) && /e\.key==="Escape"\|\|e\.key==="Esc"\)\{e\.preventDefault\(\);finish\("skip"\)/.test(fnText("introSheet")) && /d\.addEventListener\("keydown",onKeys,true\)/.test(fnText("introSheet")) && /data-sheet-value="skip"/.test(fnText("introSheet")) && /scroll-snap-type:xmandatory/.test(css) && run(["INTRO_ICON", "INTRO_ART"], [], "Object.values(INTRO_ART)").every(h => /^<div class="cn-onb-art/.test(h)) && /\.cn-onb-art\{[^}]*pointer-events:none/.test(css) && /role="group"aria-label="\$\{i\+1\}of\$\{count\}:/.test(fnText("introPageHtml")));

        // the Debug bundle and its demo runs (the CI's screenshots): a fresh simulator is signed out, so the app opens with the card
        const buildSrc = await readFile(path.join(mobile, "scripts", "build-web.mjs"), "utf8");
        check("Demo runs: build-web puts debug.js ahead of ios.js in a debug bundle (ios.js starts when it runs, so debug.js must have set the first-run key by then)", /const tail = \[\.\.\.\(DEBUG \? \["ios\/debug\.js"\] : \[\]\), \.\.\.IOS_TAIL_SCRIPTS\]/.test(buildSrc));
        const dbgOut = await mkdtemp(path.join(os.tmpdir(), "cn-ios-debug-"));
        try {
          const rd = spawnSync(process.execPath, [path.join(mobile, "scripts", "build-web.mjs"), "--debug", `--out=${dbgOut}`], { cwd: root, encoding: "utf8" });
          const dbgHtml = rd.status === 0 ? await readFile(path.join(dbgOut, "index.html"), "utf8") : "";
          const dbgScripts = [...dbgHtml.matchAll(/<script(?: [^>]*)?src="([^"]+)"/g)].map(m => m[1]);
          check("Demo runs: in the built debug bundle the order is the boot script, script.js, debug.js, ios.js; a release bundle has no debug.js", rd.status === 0 && dbgScripts[1] === "ios/cn-ios-boot.js" && dbgScripts.indexOf("ios/debug.js") > dbgScripts.indexOf("script.js") && dbgScripts.indexOf("ios/debug.js") < dbgScripts.indexOf("ios/ios.js") && !scripts.includes("ios/debug.js"), [rd.status, dbgScripts.join(", ")]);
        } finally { await rm(dbgOut, { recursive: true, force: true }); }

        const dbgSrc = await readFile(path.join(mobile, "web-ios", "debug.js"), "utf8");
        // debug.js is run with a fake page and a virtual clock (timers and animation frames are queued and fired in order).
        //   stuck      the sign-in card does not close
        //   framesAt   ms at which the web view starts drawing (animation frames tick); Infinity = never (CI build #5: not for seconds)
        //   native     the page runs in the app: it must have the status bar's safe area (the probe reads 0 until insetAt)
        //   flipBackAt ms after the screen is filled at which the page goes back to Quick Scan (something navigates away after READY)
        const demoRun = async (demo, { stuck = false, probeFetch = false, framesAt = 0, native = false, insetAt = 0, flipBackAt = 0, resultAfter = 0, sheetAfter = 40, scrolled = false } = {}) => {
          const log = [], lines = [], times = [], realCalls = [];
          let now = 0, cardUp = true, nextId = 0;
          const queue = [];
          const setT = (fn, ms) => { const id = ++nextId; queue.push({ at: now + ms, fn, id }); return id; };
          const clearT = id => { const q = queue.find(e => e.id === id); if (q) q.dead = true; };
          // what the page shows
          const page = { active: "cybernet", leaving: false, input: "", result: null, qr: false, consent: false, backFlip: false };
          const account = { appState: {}, updateAccountUI: () => log.push("updateAccountUI"), isSignedIn: () => !!account.appState.session };
          const guestBtn = { click: () => { log.push("guest link"); if (!stuck) cardUp = false; } };
          const card = { querySelector: s => (/data-gate="guest"/.test(s) ? guestBtn : null) };
          const drawing = () => now >= framesAt;
          const sheet = (id, open, inner) => ({ id, classList: { contains: c => c === "is-open" && open() }, querySelector: () => inner });
          const qrSheet = sheet("cnQrVerdict", () => page.qr === "open", { innerText: "SCAM" });
          const consentSheet = sheet("cnConsentSheet", () => page.consent === "open", null);
          const textBox = { get value() { return page.input; }, set value(v) { page.input = v; }, dispatchEvent: () => true };
          const textBtn = { disabled: false, click: () => { log.push("check clicked"); textBtn.disabled = true; setT(() => { page.result = "ok"; textBtn.disabled = false; }, 400 + resultAfter); } };
          const resultBox = { classList: { contains: c => c === "result-has-danger" }, get innerText() { return page.result ? "SCAM This has the signs of a scam. ".repeat(5) : ""; } };
          const el = {
            cnSignIn: () => (cardUp ? card : null),
            cnIosSegWrap: () => ({ hidden: false }),
            cnIosSeg: () => ({ getAttribute: () => page.active }),
            cyberTextInput: () => textBox, cyberTextBtn: () => textBtn,
            cyberTextResult: () => (page.result ? Object.assign(resultBox, { getBoundingClientRect: () => ({ top: 941 }) }) : null),
            cnQrVerdict: () => (page.qr ? qrSheet : null), cnConsentSheet: () => (page.consent ? consentSheet : null),
            chatInput: () => ({}), recovery: () => ({ innerText: "CyberNet AI turns what happened into a clear recovery plan" })
          };
          const win = {
            CN_DEMO_SCREEN: demo, CyberNetAccount: account, CNNative: {}, CN_reportError: () => {}, localStorage: { setItem: (k, v) => log.push(`storage ${k}=${v}`) },
            CNIos: {
              navigate: p => {
                log.push(`navigate ${p}`);
                if (p === page.active) return;
                page.leaving = true;
                setT(() => { page.active = p; page.leaving = false; if (flipBackAt) setT(() => { page.active = "cybernet"; }, flipBackAt); }, 300);
              },
              askConsent: () => { log.push("askConsent"); page.consent = "added"; setT(() => { page.consent = "open"; }, sheetAfter); },
              showQrVerdict: () => { log.push("qr verdict"); page.qr = "added"; setT(() => { page.qr = "open"; }, sheetAfter); } // opens on an animation frame, like ios.js's sheet()
            },
            CNPlugin: name => (name === "SplashScreen" ? { hide: () => { log.push("splash hide"); return Promise.resolve(); } } : null),
            CNIsNative: () => native,
            getComputedStyle: () => ({ paddingTop: now >= insetAt ? "62px" : "0px" }),
            requestAnimationFrame: cb => (framesAt === Infinity ? 0 : setT(() => cb(now), Math.max(16, framesAt - now))),
            scrollTo: (x, y) => log.push(`scroll ${y}`), get pageYOffset() { return scrolled ? 300 : 0; },
            addEventListener: () => {}, fetch: async (...a) => { realCalls.push(a[0]); return { real: true }; },
            dispatchEvent: e => { log.push(`event ${e.type} ${e.detail?.userId}`); if (e.detail?.userId) cardUp = false; return true; }
          };
          const doc = {
            readyState: "complete", body: { appendChild: () => {} }, documentElement: { style: {} }, addEventListener: () => {},
            createElement: () => ({ setAttribute: () => {} }),
            getElementById: id => (el[id] ? el[id]() : null),
            querySelector: s => {
              if (s === ".page.active-page") return { id: page.active };
              if (s === ".page.leaving") return page.leaving ? {} : null;
              if (s === "#account [data-ios-signed-out]") return { hidden: false };
              return null;
            },
            querySelectorAll: s => (s === ".cn-ios-sheet-backdrop" ? [page.qr && qrSheet, page.consent && consentSheet].filter(Boolean) : s === "#learn .rm-node" ? new Array(33).fill({}) : [])
          };
          const FakeDate = function () { return { toISOString: () => "2026-10-30T12:00:00.000Z" }; };
          FakeDate.now = () => now;
          class FakeEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
          const fakeConsole = { log: (...a) => { lines.push(a.join(" ")); times.push(now); } };
          new Function("window", "document", "console", "setTimeout", "clearTimeout", "navigator", "location", "Date", "CustomEvent", "Event", "Response", dbgSrc)(win, doc, fakeConsole, setT, clearT, {}, { search: "" }, FakeDate, FakeEvent, FakeEvent, Response);
          for (let guard = 0; guard < 4000; guard++) {
            await new Promise(resolve => setImmediate(resolve)); // the page's promise continuations run between the timers
            const live = queue.filter(e => !e.dead);
            if (!live.length) break;
            live.sort((a, b) => a.at - b.at);
            const next = live[0];
            queue.splice(queue.indexOf(next), 1);
            now = Math.max(now, next.at);
            next.fn();
          }
          let probe = null;
          if (probeFetch) {
            const own = await win.fetch("/api/recovery-case", { headers: { Authorization: "Bearer cn-demo-session" } });
            const other = await win.fetch("/api/something", { headers: { Authorization: "Bearer another" } });
            probe = { ownStatus: own.status, ownBody: await own.json(), otherReal: other.real === true, realCalls: realCalls.slice() };
          }
          return { log, lines, times, session: account.appState.session, user: account.appState.user, probe };
        };
        const dCheck = await demoRun("check");
        const dRec = await demoRun("recovery", { probeFetch: true });
        const dConsent = await demoRun("consent");
        const dStuck = await demoRun("check", { stuck: true });
        check("Demo runs: a screen that works without an account taps Continue without an account, then fills the screen and reports ready; nobody is signed in", dCheck.log.includes("guest link") && dCheck.log.indexOf("guest link") < dCheck.log.indexOf("navigate cybernet") && !dCheck.session && dCheck.lines.join("|") === "CN_DEMO_READY check", [dCheck.log, dCheck.lines]);
        check("Demo runs: the screens that need an account (Recovery, consent) plant a fictional signed-in person (an .invalid address); the card closes on the session event before the screen is filled", dRec.session?.access_token === "cn-demo-session" && /@[a-z.]*\.invalid$/.test(dRec.user?.email || "") && !dRec.log.includes("guest link") && dRec.log.indexOf("event cybernet:session demo-user") > -1 && dRec.log.indexOf("event cybernet:session demo-user") < dRec.log.indexOf("navigate recovery") && dRec.lines.join("|") === "CN_DEMO_READY recovery" && dConsent.log.includes("navigate cybernetai") && dConsent.log.includes("askConsent") && dConsent.session?.access_token === "cn-demo-session", [dRec.log, dRec.lines, dConsent.log]);
        check("Demo runs: the fictional person's requests are answered on the device (an empty case list) and never reach the network; every other request goes on as before", dRec.probe?.ownStatus === 200 && Array.isArray(dRec.probe.ownBody.cases) && dRec.probe.ownBody.cases.length === 0 && dRec.probe.otherReal && dRec.probe.realCalls.join() === "/api/something", dRec.probe);
        check("Demo runs: a sign-in card that will not close is reported as CN_DEMO_FAILED after 8 s, never as CN_DEMO_READY", dStuck.lines.length === 1 && /^CN_DEMO_FAILED check the sign-in card is still open$/.test(dStuck.lines[0]) && dStuck.log.includes("navigate cybernet"), [dStuck.lines, dStuck.log]);
        check("Demo runs: the first-run key is set before any demo (a later launch), and the tracking prompt is answered", /setItem\("cn-ios-intro-1", "demo"\)/.test(dbgSrc) && dCheck.log.includes("storage cn-ios-intro-1=demo"));
        // CI build #5 (iPhone 17 Pro Max): the web view of a fresh install draws nothing for seconds (no animation frames, the safe area
        // not applied yet), so a sheet that opens on a frame stayed closed, a scan never finished, the launch shield was still up, and the
        // timers had already printed READY. READY now needs a drawing page and the finished, unchanged screen.
        const dFrames = await demoRun("check-verdict", { framesAt: 5000, native: true, insetAt: 7000 });
        const dSheet = await demoRun("scan-verdict", { sheetAfter: 3000 });
        const dLate = await demoRun("check-verdict", { resultAfter: 3000 });
        const dBlank = await demoRun("learn", { framesAt: Infinity });
        const dNoInset = await demoRun("account", { native: true, insetAt: Infinity });
        const dFlip = await demoRun("learn", { flipBackAt: 700 });
        const dScrolled = await demoRun("learn", { scrolled: true });
        const dPlain = await demoRun("check-verdict");
        const dLearn = await demoRun("learn");
        const lastScroll = r => Number((r.log.filter(l => /^scroll /.test(l)).pop() || "").slice(7));
        const readyAt = r => (r.lines.length === 1 && /^CN_DEMO_READY /.test(r.lines[0]) ? r.times[0] : -1);
        check("Demo runs: READY is not printed while the web view is not drawing: the splash is hidden first, the screen is filled after the first frames and the safe area, and READY comes after both", dFrames.lines.join("|") === "CN_DEMO_READY check-verdict" && readyAt(dFrames) >= 7000 && dFrames.log.indexOf("splash hide") > -1 && dFrames.log.indexOf("splash hide") < dFrames.log.indexOf("check clicked"), [dFrames.lines, dFrames.times, dFrames.log]);
        check("Demo runs: a QR sheet that is not open yet, or a verdict that has not arrived yet, is waited for (READY only after it, plus 1.5 s of being left alone)", readyAt(dSheet) >= 1500 + 3000 + 1500 && readyAt(dLate) >= 1500 + 3000 + 1500, [readyAt(dSheet), readyAt(dLate)]);
        check("Demo runs: a web view that never draws is CN_DEMO_FAILED (not READY), and nothing is filled", dBlank.lines.join("|") === "CN_DEMO_FAILED learn the page is not drawing frames" && !dBlank.log.includes("navigate learn"), [dBlank.lines, dBlank.log]);
        check("Demo runs: an app page that never gets the status bar's safe area (header under the clock) is CN_DEMO_FAILED", /^CN_DEMO_FAILED account .*safe area 0/.test(dNoInset.lines.join("|")) && dNoInset.lines.length === 1, dNoInset.lines);
        check("Demo runs: a screen that changes after it was filled (the page goes back to Quick Scan) is CN_DEMO_FAILED with the reason, not READY", dFlip.lines.join("|") === "CN_DEMO_FAILED learn the cybernet page is open, not learn", dFlip.lines);
        check("Demo runs: a page that is still scrolled away from the top at the end (the header would sit under the status bar) is CN_DEMO_FAILED", dScrolled.lines.join("|") === "CN_DEMO_FAILED learn the page is scrolled (300 px) instead of at the top", dScrolled.lines);
        check("Demo runs: the page is scrolled to the top before READY; check-verdict brings the verdict card to the top, just under the status bar", lastScroll(dLearn) === 0 && lastScroll(dPlain) === 941 - 16 && lastScroll(dFrames) === 941 - 62 - 16, [lastScroll(dLearn), lastScroll(dPlain), lastScroll(dFrames)]);
        check("Demo runs: no error panel over a demo screenshot (errors go to the console as CN_DEMO_ERROR)", /if \(demoRun\) \{ console\.log\("CN_DEMO_ERROR "/.test(dbgSrc));
      }

      // ---- the Account tab for a guest matches the card
      check("Account (guest): the same three ways in as the card (Apple first), under the same lead, wired by the same function; the old two buttons are gone", /<div class="cn-ios-group" data-ios-signed-out(?:="")?>\s*<p class="cn-ios-group-lead">Sign in to get AI explanations, keep your saved explanations and use Recovery\./.test(html) && /<div id="cnAcctSignIn"><\/div>/.test(html) && !/data-ios-action="(sign-in|create)"/.test(html + iosJs) && /entry\.innerHTML=signInChoicesHtml\("cnAcct"\);wireSignIn\(entry\)/.test(fnText("bindAccount")));
    }


    // Copy rules on app screens: no protection claim on the sign-in sheet, no website plan names in the
    // deletion dialog, and the Recovery disclaimer (risk D3).
    // (ios.js is scanned too: the first-run intro once carried the phrase on the app's very first screen.)
    check("sign-in sheet: no protection claim", !/designed for protection/i.test(script + html + iosJs) && /<p id="authModalIntro">Sign in to get AI explanations and Recovery plans\./.test(html));
    const privacyControls = await read("cybernet-privacy-controls.js");
    check("deletion dialog names no website plan", !/\bBusiness\b/.test(privacyControls), (privacyControls.match(/[^.]*\bBusiness\b[^.]*/) || [])[0]);
    check("Recovery shows the guidance / emergency line", /id="cnRecoveryNote">CyberNet AI gives guidance, not legal or financial advice\. If you feel unsafe, contact your local emergency services\./.test(html));
    check("consent sheet tells team members about the owner's log", /You are a member of a team:<\/strong> your AI explanations and Recovery activity also appear in your team owner/.test(iosJs));
    check("Account team note does not mention Quick Scan", /id="cnAcctTeam"[^>]*>[^<]*AI explanations and Recovery activity/.test(html) && !/id="cnAcctTeam"[^>]*>[^<]*Quick Scan/.test(html));

    // The Share Extension's engine bridge (engine.html) gives the same headline as the app for every engine
    // test case (CI's parity run covers the app's WebKit only; this covers the extension's label rules).
    {
      const vm = await import("node:vm");
      const fixtures = JSON.parse(await readFile(path.join(mobile, "tests", "engine-fixtures.json"), "utf8"));
      const bridgeHtml = await readFile(path.join(mobile, "native", "ShareExtension", "engine.html"), "utf8");
      const bridge = [...bridgeHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join("\n");
      // The extension runs the engine in WebKit, which has WHATWG URL like Node; the vm gets Node's.
      const ctx = vm.createContext({ console, URL, URLSearchParams, TextEncoder, TextDecoder, Intl });
      ctx.window = ctx;
      vm.runInContext(await readFile(path.join(root, "public", "cybernet-engine.js"), "utf8"), ctx);
      vm.runInContext(bridge, ctx);
      const bands = { SCAM: "scam", "CAN'T CONFIRM": "unverified", "LOW RISK": "safe" };
      const diffs = [];
      for (const c of fixtures.cases) {
        const out = JSON.parse(ctx.cnRun(c.type === "link" ? "url" : "text", c.type === "link" ? { url: c.input } : { text: c.input }));
        if (out.headline !== c.headline || out.band !== bands[c.headline]) diffs.push(`${c.id}: extension ${out.band}/${out.headline}, app ${c.headline}`);
      }
      check(`Share Extension labels match the app for all ${fixtures.cases.length} engine cases`, fixtures.cases.length > 500 && diffs.length === 0, diffs.slice(0, 5).join("; "));
      const qr = JSON.parse(ctx.cnRun("image", { qr: "https://parcel-redeliver-help.invalid/pay" }));
      check("Share Extension: the review QR sample reads SCAM", qr.headline === "SCAM", qr);
    }

    // ---------------------------------------------------------------------------------------------------------------------------------
    // 30 Oct 2026, the App Review audit: (1) no malware or protection claim on Check, (2) one Sign in with Apple title and the real logo at
    // Apple's size, (3) a guest is remembered for 7 days, (6) polish, (7) the web subscriber's notice. The functions are cut out of the
    // built ios.js with acorn and run with stubs, as above; the legal pages (4, 5) are checked at the end.
    {
      const iosAst = acorn.parse(iosJs, { ecmaVersion: "latest", sourceType: "script" });
      const iosSrc = node => (node ? iosJs.slice(node.start, node.end) : "");
      const squash = text => String(text).replace(/\s+/g, "");
      const declOf = name => find(n => n.type === "VariableDeclaration" && n.declarations.some(d => d.id?.name === name), iosAst);
      const fnOf = name => find(n => n.type === "FunctionDeclaration" && n.id?.name === name, iosAst);
      const fnText = name => squash(iosSrc(fnOf(name)));
      const run = (names, params, ret, ...stubs) => new Function(...params, `${names.map(n => iosSrc(declOf(n) || fnOf(n))).join(";\n")};\nreturn ${ret};`)(...stubs);
      const esc = v => String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      const P5 = await import(pathToFileURL(createRequire(path.join(mobile, "package.json")).resolve("parse5")).href);
      const parse = markup => { const all = []; (function walk(n) { for (const c of n.childNodes || []) { if (c.tagName) all.push(c); walk(c); } })(P5.parseFragment(markup)); return all; };
      const attr = (n, name) => n.attrs.find(a => a.name === name)?.value;
      const textOf = n => (n.childNodes || []).map(c => c.value ?? textOf(c)).join("");
      const cssRaw = await read("ios/ios.css");
      const css = squash(cssRaw);
      const rawRule = sel => (cssRaw.match(new RegExp(`(?:^|[};])${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\{([^}]*)\\}`)) || [])[1] || "";
      const gateMod = await import(pathToFileURL(path.join(mobile, "scripts", "check-bundle.mjs")).href);
      const pubIndex = await readFile(path.join(root, "public", "index.html"), "utf8");
      const pubScript = await readFile(path.join(root, "public", "script.js"), "utf8");
      const attrI = (n, name) => n.attrs.find(a => a.name.toLowerCase() === name.toLowerCase())?.value;
      const realGate = run(["launchGate"], [], "launchGate");
      const mkPrepare = ({ session: s, target, guest = false }) => {
        const calls = { mounted: [], asked: 0 };
        const api = run(["gateStage", "gateWanted", "prepareGate"], ["sessionKnown", "launchTarget", "launchGate", "mountStage", "report", "guestRemembered"], "{ prepareGate, state: () => ({ gateStage, gateWanted }) }",
          async () => { calls.asked++; return s; }, target, realGate, (...a) => { calls.mounted.push(a); return { stage: true }; }, () => {}, () => guest);
        return { api, calls };
      };

      // ---- 1. the Check screen makes no malware-detection or protection claim (guideline 2.3.1(a))
      check("Check screen: calm wording in the app (links: scam and phishing warning signs; Download and unsafe-link clues; Picture and QR checks; Check on your iPhone complete)",
        html.includes("<p>Check links for scam and phishing warning signs.</p>") && html.includes("<h4>Download and unsafe-link clues</h4>") && html.includes("<span>Picture and QR checks</span>") &&
        script.includes("Check on your iPhone complete. Use Analysis AI for a deeper, AI-assisted check."));
      check("Check screen: the old claims are not in the app at all (Malware clues, File checks, malicious activity, protection scan, QR and file checks)",
        !/Malware clues|File checks|malicious activity|malicious-download|protection scan|QR and file checks/i.test(html + script + iosJs));
      check("Check screen: the website keeps its own words (data-web-only and /*@web*/ variants in the sources)",
        pubIndex.includes('<p data-web-only>Check URLs for phishing, malware, and other malicious activity.</p>') && /<div class="wwc-item glass" data-web-only>\s*<span class="wwc-icon" aria-hidden="true">🦠<\/span>\s*<div>\s*<h4>Malware clues<\/h4>/.test(pubIndex) && /<div class="wwc-item-sm" data-web-only>[\s\S]*?<span>File checks<\/span>/.test(pubIndex) &&
        pubScript.includes('/*@web*/"Local protection scan complete. Use Analysis AI for a deeper, AI-assisted check."/*@end-web*/') && pubScript.includes('/*@web*/"Local QR and file checks complete. Use Analysis AI for a deeper, AI-assisted check."/*@end-web*/'));
      check("Check screen: the gate refuses the old claims, and passes the new wording",
        ["Malware clues", "File checks", "Check URLs for phishing, malware, and other malicious activity.", "Detect malicious-download and unsafe-link indicators.", "Local protection scan complete.", "Local QR and file checks complete."].every(t => gateMod.wordHits(t, { file: "script.js" }).length > 0) &&
        ["Check links for scam and phishing warning signs.", "Download and unsafe-link clues", "Spot warning signs in download links and unsafe-looking addresses.", "Picture and QR checks", "Check on your iPhone complete. Use Analysis AI for a deeper, AI-assisted check."].every(t => gateMod.wordHits(t, { file: "script.js" }).length === 0));

      // ---- 2. Sign in with Apple: one title, the Apple logo, a title at 43% of the button's height (HIG)
      const wrapTemplate = find(n => n.type === "TemplateLiteral" && /cnAppleWrap/.test(iosSrc(n)), iosAst);
      const APPLE_LOGO = run(["APPLE_LOGO"], [], "APPLE_LOGO");
      const dialogMarkup = new Function("APPLE_LOGO", `return ${iosSrc(wrapTemplate)};`)(APPLE_LOGO);
      const dialogApple = parse(dialogMarkup).find(n => attr(n, "id") === "cnAppleBtn");
      const choiceNodes = parse(run(["APPLE_LOGO", "GOOGLE_LOGO", "SIGNIN_MSG", "signInChoicesHtml"], ["esc"], "signInChoicesHtml('cnAcct')", esc));
      const cardApple = choiceNodes.find(n => attr(n, "data-signin") === "apple"), cardGoogle = choiceNodes.find(n => attr(n, "data-signin") === "google");
      check("Sign in with Apple: one title everywhere (the card, the Account block and the email dialog say Sign in with Apple; Continue with Apple is gone)",
        textOf(dialogApple).trim() === "Sign in with Apple" && textOf(cardApple).trim() === "Sign in with Apple" && !/Continue with Apple/.test(iosJs + html + script), [textOf(dialogApple), textOf(cardApple)]);
      const logo = parse(APPLE_LOGO)[0];
      const [, , vbW, vbH] = String(attrI(logo, "viewBox")).split(/\s+/).map(Number);
      const logoPath = parse(APPLE_LOGO).find(n => n.tagName === "path");
      const drawn = Number(attr(logo, "width")) / Number(attr(logo, "height"));
      check("Apple logo: the standard Apple logo path (the apple with its bite, and the leaf), cropped to the glyph (19.6 x 24 units) and drawn at the same proportions (18 x 22 px), hidden from VoiceOver",
        logo.tagName === "svg" && /^M12\.152 6\.896c/.test(attr(logoPath, "d")) && (attr(logoPath, "d").match(/M/g) || []).length === 2 && Math.abs(vbW / vbH - 19.6 / 24) < 0.005 && Math.abs(vbW / vbH - drawn) / (vbW / vbH) < 0.02 && attr(logo, "aria-hidden") === "true" && attr(logoPath, "fill") === undefined && attr(logo, "fill") === "currentColor", [attrI(logo, "viewBox"), attr(logo, "width"), attr(logo, "height")]);
      const sizes = sel => ({ font: Number(/font:\s*\d+\s+(\d+(?:\.\d+)?)px/.exec(rawRule(sel))?.[1]), height: Number(/min-height:\s*(\d+)px/.exec(rawRule(sel))?.[1]) });
      const appleSize = sizes(".cn-ios-apple-btn"), googleSize = sizes(".cn-ios-google-btn");
      const cardHeight = Number(/min-height:\s*(\d+)px/.exec((cssRaw.match(/\.cn-signin-choices>:is\([^)]*\)\{([^}]*)\}/) || [])[1] || "")?.[1]);
      check("Apple button: the title is 43% of the button's height (21 px on the 50 pt button, 0.40 to 0.45), also in the email dialog (50 pt there too), and Google's title and height match Apple's",
        appleSize.height === 50 && appleSize.font === 21 && appleSize.font / appleSize.height >= 0.40 && appleSize.font / appleSize.height <= 0.45 && cardHeight === 50 && googleSize.font === appleSize.font && googleSize.height === appleSize.height, [appleSize, googleSize, cardHeight]);
      check("Apple button: Apple stays first and is solid white (never weaker than Google's dark outlined one)", choiceNodes.filter(n => attr(n, "data-signin")).map(n => attr(n, "data-signin")).join("|") === "apple|google|email|create" && /background:#fff/.test(rawRule(".cn-ios-apple-btn").replace(/\s+/g, "")) && /background:#131314/.test(rawRule(".cn-ios-google-btn").replace(/\s+/g, "")) && cardGoogle);

      // ---- 3. the guest choice is remembered for 7 days (guideline 5.1.1(v))
      const T = Date.parse("2026-11-02T10:00:00Z"), DAY = 24 * 3600e3;
      const remembered = (stored) => run(["GUEST_KEY", "GUEST_MEMORY", "guestRemembered"], ["store", "Date"], "guestRemembered", { get: () => stored }, { now: () => T })();
      check("Guest memory: 7 days exactly", run(["GUEST_MEMORY"], [], "GUEST_MEMORY") === 7 * DAY && run(["GUEST_KEY"], [], "GUEST_KEY") === "cn-ios-guest-1");
      check("Guest memory: a choice made now, or 6 days ago, is remembered; 7 days and later is not; no choice, a bad value, or a time in the future (a clock set back) is not",
        remembered(String(T)) === true && remembered(String(T - 6 * DAY)) === true && remembered(String(T - 7 * DAY + 1000)) === true && remembered(String(T - 7 * DAY)) === false && remembered(String(T - 8 * DAY)) === false &&
        remembered(null) === false && remembered("") === false && remembered("abc") === false && remembered(String(T + 3600e3)) === false);
      {
        const t = mkPrepare({ session: false, target: async () => false, guest: true });
        await t.api.prepareGate();
        const normal = mkPrepare({ session: false, target: async () => false, guest: false });
        await normal.api.prepareGate();
        check("Guest memory: a later launch within 7 days of the choice puts up no short gate (the session is not even asked), only the stage that opens onto the app (1 Nov 2026); after that the gate comes back", t.calls.mounted.length === 1 && t.calls.mounted[0][1]?.open === true && t.calls.asked === 0 && !t.api.state().gateWanted && normal.calls.mounted.length === 1 && normal.calls.mounted[0][1]?.short === true && normal.api.state().gateWanted);
      }
      {
        // the launch card, run with stubs: the guest link stores the time; a sign-in, Not now and the other choices do not
        const mkCard = async (launch, how) => {
          const stored = {}, handlers = [];
          const waiters = [];
          const panel = { parentNode: { addEventListener() {} }, addEventListener: (type, fn) => handlers.push(fn) };
          const api = run(["GUEST_KEY", "ACCOUNT_PAGES", "GATE_LEAD", "DELETED_LEAD", "ACCOUNT_LEADS", "cardOpen", "gateOpen", "authClosedAt", "signInCard"],
            ["sheet", "signInCardHtml", "d", "root", "inertBehind", "holdBar", "riseOverStage", "wireSignIn", "whenSignedIn", "store", "$", "performance", "w"], "signInCard",
            opts => new Promise(resolve => opts.onOpen(panel, resolve)), () => "", { addEventListener() {}, removeEventListener() {} }, { classList: { add() {}, remove() {}, contains: () => false } },
            () => {}, () => {}, () => {}, () => {}, fn => { waiters.push(fn); return () => {}; }, { set: (k, v) => { stored[k] = v; } }, () => null, performance, {});
          const done = api({ launch });
          if (how === "signed-in") waiters[0]();
          else handlers[0]({ target: { closest: () => ({ getAttribute: () => how }) } });
          return { value: await done, stored };
        };
        const guest = await mkCard(true, "guest"), signed = await mkCard(true, "signed-in"), notNow = await mkCard(false, "cancel");
        check("Guest memory: tapping Continue without an account stores the time (once, as milliseconds) and the card answers guest; a sign-in on the card, or Not now on a guest's card, stores nothing",
          guest.value === "guest" && Math.abs(Number(guest.stored["cn-ios-guest-1"]) - Date.now()) < 5000 && signed.value === "signed-in" && !("cn-ios-guest-1" in signed.stored) && notNow.value === "cancel" && !("cn-ios-guest-1" in notNow.stored), [guest, signed, notNow]);
      }
      check("Guest memory: any sign-in forgets it (so a later sign-out meets the short gate again), and Analysis AI and Recovery still ask first, Account still offers the sign-in choices",
        /if\(user\)store\.del\(GUEST_KEY\)/.test(fnText("bindAccount")) && /function needsAccount|const needsAccount/.test(iosJs) && /id="cnAcctSignIn"/.test(html) && /entry\.innerHTML=signInChoicesHtml\("cnAcct"\)/.test(fnText("bindAccount")));

      // ---- 6a. the QR scanner closing puts the tab bar's highlight back
      {
        const mkScan = (scanBarcode, hasScanner = true, mac = false) => {
          const log = [];
          const go = run(["startQrScan"], ["P", "showCameraHelp", "showQrVerdict", "syncTabs", "report", "pointerOnly"], "startQrScan",
            () => (hasScanner ? { scanBarcode } : null), (...a) => log.push(`help:${a[0].slice(0, 22)}${a[1] ? ":settings" : ""}`), (...a) => log.push(`verdict:${a.join(",")}`), () => log.push("sync"), (e, where) => log.push(`report:${where}`), () => mac);
          return { go, log };
        };
        const cancel = mkScan(async () => { throw Object.assign(new Error("scan cancelled"), { code: "OS-PLUG-BARC-0006" }); });
        await cancel.go();
        const empty = mkScan(async () => ({ ScanResult: " " }));
        await empty.go();
        const scanned = mkScan(async () => ({ ScanResult: "https://parcel-redeliver-help.invalid/pay" }));
        await scanned.go();
        const denied = mkScan(async () => { throw Object.assign(new Error("camera access denied"), { code: "OS-PLUG-BARC-0007" }); });
        await denied.go();
        const broken = mkScan(async () => { throw new Error("boom"); });
        await broken.go();
        const none = mkScan(null, false);
        await none.go();
        // on a Mac (no touch screen, a fine pointer) the photo picker comes first: the scanner is never started and nothing is reported
        let macStarted = false;
        const mac = mkScan(async () => { macStarted = true; return { ScanResult: "" }; }, true, true);
        await mac.go();
        check("QR scanner on a Mac: no camera is started and no error is reported; the photo picker help opens", !macStarted && mac.log.join("|").startsWith("help:Choose a photo or a s") && !mac.log.some(l => l.startsWith("report")), mac.log);
        check("QR scanner on a Mac: it is a Mac only with no touch points and a fine pointer that hovers", fnText("pointerOnly").includes('navigator.maxTouchPoints===0&&w.matchMedia("(hover:hover)and(pointer:fine)").matches'), fnText("pointerOnly"));
        check("QR scanner closed: cancelled and an empty result sync the tab bar at once; a result, a refusal and an error open a sheet (which syncs when it is closed)",
          cancel.log.join("|") === "sync" && empty.log.join("|") === "sync" && scanned.log.join("|") === "verdict:https://parcel-redeliver-help.invalid/pay,qr" && denied.log.join("|").startsWith("help:CyberNet AI doesn't ha") && !denied.log.includes("sync") && broken.log.join("|").startsWith("report:qr scan|help:The camera isn't avail") && none.log.join("|").startsWith("help:The camera scanner is"), [cancel.log, empty.log, scanned.log, denied.log, broken.log, none.log]);
        check("QR scanner closed: the result sheet and the camera help sheet sync the tab bar when they close, and a code that cannot be checked syncs too",
          /\}\)\.then\(\w+=>\{syncTabs\(\);/.test(fnText("showQrVerdict")) && /\.then\(choice=>\{if\(choice==="camera"\)\{later\(startQrScan,\d+\);return;?\}syncTabs\(\);/.test(fnText("showCameraHelp")) && /Thiscodecouldnotbechecked\."\);syncTabs\(\);return/.test(fnText("showQrVerdict")) && /couldnotload\.Pleaserestarttheapp\."\);syncTabs\(\);return/.test(fnText("showQrVerdict")));
        // ---- Accessibility 1.1.1: the Scan QR sheet always offers the photo next to the camera
        {
          const mkOpen = (hasScanner, mac) => {
            const shown = [];
            const api = run(["SCAN_HINT", "openScan", "showCameraHelp"], ["P", "pointerOnly", "startQrScan", "sheet", "esc", "syncTabs", "openExternal", "later", "pickQrPhoto"], "openScan",
              () => (hasScanner ? {} : null), () => mac, () => shown.push("camera-now"), o => { shown.push(o.html); return new Promise(() => {}); }, esc, () => {}, () => {}, () => {}, () => {});
            api();
            return shown;
          };
          const phone = mkOpen(true, false), noCam = mkOpen(false, false), macOpen = mkOpen(true, true);
          const btns = parse(phone[0] || "").filter(n => n.tagName === "button");
          const cam = btns.find(b => attr(b, "data-sheet-value") === "camera"), photo = btns.find(b => attr(b, "data-sheet-value") === "photo");
          check("Scan QR (VoiceOver): the Scan tab opens a sheet with Scan with the camera and Choose a photo of a QR code side by side; the camera button carries the hint", !!cam && !!photo && textOf(cam) === "Scan with the camera" && textOf(photo) === "Choose a photo of a QR code" && attr(cam, "aria-describedby") === "cnScanHint" && /id="cnScanHint">Point the camera at a QR code\. Or choose a photo instead\.</.test(phone[0]), phone);
          check("Scan QR (VoiceOver): without a camera scanner, or on a Mac, startQrScan's photo help comes at once (no camera button)", noCam.join() === "camera-now" && macOpen.join() === "camera-now");
          check("Scan QR (VoiceOver): the tab bar and the guide open the Scan QR sheet; the photo picker opens inside the tap; Scan another still goes straight to the camera", /if\(id==="scan"\)\{openScan\(\);return;?\}/.test(fnText("goTab")) && /g\.action==="scan"\)\{openScan\(\);return;?\}/.test(fnText("guideGo")) && /\[data-sheet-value="photo"\]'\)\?\.addEventListener\("click",\(\)=>pickQrPhoto\(\),true\)/.test(fnText("showCameraHelp")) && /later\(startQrScan,250\)/.test(fnText("showQrVerdict")));
          check("Scan QR (VoiceOver): a camera result sheet opens on its verdict (a heading, focused first, named in the dialog's label); a photo's result is announced and focused", /role="heading"aria-level="2"tabindex="-1"data-autofocus/.test(fnText("showQrVerdict")) && !/data-qr="ai"data-autofocus/.test(fnText("showQrVerdict")) && /label:`QRcoderesult:\$\{v\.headline\}`/.test(fnText("showQrVerdict")) && /resultFocusWanted=\{box:"#cyberImageResult"/.test(fnText("pickQrPhoto")) && /announce\(line\)/.test(fnText("watchAnnouncements")) && /watchAnnouncements\(\);/.test(fnText("start")));
          const rl = run(["textIn", "resultLine"], [], "resultLine");
          const fake = html => {
            const nodes = parse(html);
            const top = nodes.filter(n => !nodes.some(p => p !== n && (p.childNodes || []).includes(n)));
            return {
              querySelector: sel => {
                const cls = sel.split(",").map(x => x.trim().replace(/^\./, ""));
                const hit = nodes.find(n => cls.some(c => (attr(n, "class") || "").split(/\s+/).includes(c)));
                return hit ? { textContent: textOf(hit) } : null;
              },
              textContent: top.length ? top.map(textOf).join("") : html
            };
          };
          check("Results are read out (VoiceOver): the verdict and its first line, a warning as it is, nothing while it is still working or empty",
            rl(fake('<div class="scan-report"><div class="verdict-headline"><span class="verdict-headline-text">SCAM</span></div><p class="plain-lead">This asks for a payment.</p></div>')) === "Result: SCAM. This asks for a payment." &&
            rl(fake('<span class="warning">The image must be smaller than 10 MB.</span>')) === "The image must be smaller than 10 MB." &&
            rl(fake('<div class="scanning-placeholder"><span>Inspecting</span></div>')) === "" && rl(fake("Your image scam result will appear here.")) === "");
        }
        // ---- Accessibility 1.1.1: the page behind a sheet is inert, sheets under the top one too, and all of it comes back
        {
          const reg = {};
          let holds = 0;
          const mkNode = () => {
            const attrs = {};
            const panel = { setAttribute() {}, removeAttribute() {}, querySelector: () => null, focus() {} };
            return { attrs, inert: false, firstElementChild: panel, classList: { add() {}, remove() {} }, addEventListener() {}, setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }, remove() { if (reg[this.id] === this) delete reg[this.id]; } };
          };
          const doc = { activeElement: null, addEventListener() {}, removeEventListener() {}, body: { appendChild(n) { reg[n.id] = n; } } };
          const voCalls = [];
          const fakeTabs = { setAccessibilityHidden: o => { voCalls.push(o.hidden); return Promise.resolve(); } };
          const sheetFn = run(["sheetStack", "CLOSE_X", "tabsVoHidden", "syncSheets", "sheet"], ["$", "$$", "el", "d", "esc", "later", "requestAnimationFrame", "inertBehind", "nativeTabs"], "sheet",
            sel => reg[sel.slice(1)] || null, () => [], html => { const n = mkNode(); n.id = html.match(/id="([^"]+)"/)[1]; return n; }, doc, esc, () => {}, () => {}, on => { holds = Math.max(0, holds + (on ? 1 : -1)); }, fakeTabs);
          const open = id => { let close; const p = sheetFn({ id, label: id, html: "", onOpen: (panel, done) => { close = done; } }); return { p, close: v => close(v), node: reg[id] }; };
          const a = open("cnA");
          const afterA = holds;
          const b = open("cnB");
          const nested = holds === 2 && a.node.inert === true && a.node.attrs["aria-hidden"] === "true" && !b.node.inert && !("aria-hidden" in b.node.attrs);
          b.close("x"); b.close("again"); // a second close must not hand back the hold of the sheet underneath
          const afterB = holds === 1 && !a.node.inert && !("aria-hidden" in a.node.attrs);
          const a2 = open("cnA"); // the same sheet again: the old one is resolved and its hold handed back
          const reopened = holds === 1 && (await a.p) === null;
          a2.close(null);
          check("Sheets (VoiceOver): one hold on the page behind per open sheet; a sheet under the top one is inert and hidden; closing (once only) hands it back; the same sheet again closes the old one properly",
            afterA === 1 && nested && afterB && reopened && holds === 0 && (await b.p) === "x", { afterA, nested, afterB, reopened, holds });
          check("Sheets (VoiceOver): the native tab bar is hidden from VoiceOver (not from sight) while any sheet is open and given back when the last one closes, one call per change",
            voCalls[0] === true && voCalls[voCalls.length - 1] === false && voCalls.every((v, i) => i === 0 || v !== voCalls[i - 1]), voCalls);
          check("Sheets (VoiceOver): the page behind is the page, the bar, the Check switch, the tab bar and the skip link; aria-hidden is set and removed only where inertBehind set it",
            /constBEHIND=\["#cnMain","\.navbar","#cnIosSegWrap","#cnIosTabbar","\.cn-skip"\]/.test(iosJs.replace(/\s+/g, "")) && /if\(held&&!n\.hasAttribute\("aria-hidden"\)\)\{n\.setAttribute\("aria-hidden","true"\);n\.dataset\.cnHid="1";?\}elseif\(!held&&n\.dataset\.cnHid\)\{n\.removeAttribute\("aria-hidden"\);deleten\.dataset\.cnHid;?\}/.test(fnText("inertBehind")) && /syncSheets\(\);inertBehind\(false\);/.test(fnText("sheet")));
        }
        // ---- Accessibility 1.1.1 (Larger Text): the root follows Dynamic Type up to the accessibility sizes (no 22 px cap)
        {
          const chat = { placeholder: "Paste a message, link, or describe what happened...", dataset: {} };
          const layout = px => {
            const classes = new Set();
            const rootEl = { style: {}, classList: { toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); } } };
            run(["CHAT_XL_PLACEHOLDER", "dynamicType"], ["el", "d", "getComputedStyle", "root", "$"], "dynamicType", () => ({ remove() {} }), { body: { appendChild() {} } }, () => ({ fontSize: `${px}px` }), rootEl, sel => (sel === "#chatInput" ? chat : null))();
            return { size: rootEl.style.fontSize, xl: classes.has("cn-ios-text-xl"), placeholder: chat.placeholder };
          };
          const sizeFor = px => layout(px).size;
          check("Larger Text: the root font size follows the iPhone's text size from 16 px up to 40 px (AX sizes), not capped at 22 px, and is read again when the app comes back",
            sizeFor(17) === "16px" && sizeFor(14) === "16px" && sizeFor(23) === `${23 * 16 / 17}px` && sizeFor(40) === `${40 * 16 / 17}px` && sizeFor(53) === "40px" && !/Math\.min\(22/.test(fnText("dynamicType")) && /isActive\)\{[^}]*dynamicType\(\);?\}/.test(iosJs.replace(/\s+/g, "")), [sizeFor(17), sizeFor(23), sizeFor(53)]);
          // Accessibility review minor (Analysis AI composer at the largest sizes: placeholder cut, Send squeezed beside it)
          const normal = layout(17), big = layout(28), back = layout(19);
          check("Larger Text: from an accessibility size (root 22 px and up) the root gets cn-ios-text-xl and the Analysis AI box a short placeholder; back at a normal size both are undone",
            !normal.xl && normal.placeholder === "Paste a message, link, or describe what happened..." && big.xl && big.placeholder === "Message or link" && !back.xl && back.placeholder === "Paste a message, link, or describe what happened...", [normal, big, back]);
          const xlRule = sel => ((cssRaw.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`)) || [])[1] || "").replace(/\s+/g, " ");
          const xlInput = xlRule("html.cn-ios.cn-ios-text-xl #cybernetai #chatInput"), xlSend = xlRule("html.cn-ios.cn-ios-text-xl #cybernetai #chatSendBtn.send-btn");
          check("Larger Text: at those sizes the Analysis AI box takes a full row and its height follows the text size (no fixed 44 px height), and Send keeps its size at the end of the next row",
            /flex:1 1 100%/.test(xlInput) && /height:auto/.test(xlInput) && /min-height:44px/.test(xlInput) && /order:-1/.test(xlInput) && /margin-left:auto/.test(xlSend) && /flex:none/.test(xlSend), [xlInput, xlSend]);
        }
        check("Tab bar: a page view is counted when the page changes, not each time the highlight is put back", /page!==lastPageViewed\)\{lastPageViewed=page;w\.CNAnalytics\.page\(/.test(fnText("syncTabs")));
      }

      // ---- 6b. hidden Apple relay addresses
      {
        const label = run(["APPLE_RELAY", "userEmailLabel"], [], "userEmailLabel");
        check("Account: privaterelay.appleid.com and private.icloud.com addresses are shown as hidden; other addresses (also icloud.com and look-alikes) are shown as they are",
          label({ email: "abc123@privaterelay.appleid.com" }) === "Apple ID (hidden email)" && label({ email: "abc123@private.icloud.com" }) === "Apple ID (hidden email)" && label({ email: " Abc@PrivateRelay.AppleID.com " }) === "Apple ID (hidden email)" &&
          label({ email: "me@icloud.com" }) === "me@icloud.com" && label({ email: "me@mail.private.icloud.com" }) === "me@mail.private.icloud.com" && label({ email: "me@privaterelay.appleid.com.example.org" }) === "me@privaterelay.appleid.com.example.org" && label({}) === "Signed in");
      }

      // ---- 6c. the launch sequence: a failing step is reported and tracking and the shared item still run
      {
        const arrow = find(n => n.type === "CallExpression" && n.callee?.name === "later" && n.arguments?.[1]?.value === 600 && n.arguments[0]?.type === "ArrowFunctionExpression", iosAst);
        const launch = async ({ first, intro, gate, tracking, left, apple }) => {
          const log = [];
          const step = (name, how) => async (...a) => { log.push(name + (a.length ? `(${a.join()})` : "")); if (how === "reject") throw new Error(name); };
          const fn = new Function("prepared", "first", "showIntro", "showGate", "startTracking", "appleLeft", "showAppleLeftover", "checkInbox", "report",
            `return (${iosSrc(arrow.arguments[0])});`)(Promise.resolve(), first, step("intro", intro), step("gate", gate), step("tracking", tracking), left, step("apple", apple), () => log.push("inbox"), (e, where) => log.push(`report:${where}`));
          await fn();
          return log.join(" ");
        };
        check("Launch (first): the intro, then tracking, then the shared item", (await launch({ first: true })) === "intro tracking(true) inbox");
        check("Launch (later): the gate, then tracking, then the shared item", (await launch({ first: false })) === "gate tracking(true) inbox");
        check("Launch: an intro or a gate that rejects is reported, and the tracking question and the shared item still come", (await launch({ first: true, intro: "reject" })) === "intro report:launch tracking(true) inbox" && (await launch({ first: false, gate: "reject" })) === "gate report:launch tracking(true) inbox");
        check("Launch: a tracking question that fails is reported and the shared item still comes", (await launch({ first: true, tracking: "reject" })) === "intro tracking(true) report:tracking inbox");
        check("Launch: after a deletion Apple could not finish, its notice comes after the tracking question and before the shared item; if it fails the shared item still comes", (await launch({ first: false, left: true })) === "gate tracking(true) apple inbox" && (await launch({ first: false, left: true, apple: "reject" })) === "gate tracking(true) apple report:apple leftover inbox");
      }

      // ---- 6d. Account > Help: Turn on Share to CyberNet AI (guests too)
      {
        const doc = P5.parse(html);
        let btn = null;
        (function walk(n) { if (n.tagName === "button" && attr(n, "data-ios-action") === "share-help") btn = n; (n.childNodes || []).forEach(walk); })(doc);
        let hiddenForGuests = false;
        for (let n = btn; n; n = n.parentNode) if (n.attrs && n.attrs.some(a => a.name === "data-ios-signed-in")) hiddenForGuests = true;
        const group = btn?.parentNode;
        const rows = group ? group.childNodes.filter(c => c.tagName === "button").map(c => textOf(c)) : [];
        check("Account > Help: a row Turn on Share to CyberNet AI, in the Help group with Contact support, visible to guests too (not in a signed-in group)", btn && textOf(btn) === "Turn on Share to CyberNet AI" && !hiddenForGuests && rows[0] === "Contact support" && rows.includes("Show the welcome tips again"), rows);
        let captured = null;
        run(["showShareHelp"], ["sheet"], "showShareHelp", opts => { captured = opts; return Promise.resolve(); })();
        const nodes = captured ? parse(captured.html) : [];
        const items = nodes.filter(n => n.tagName === "li").map(textOf);
        check("Share help: a short sheet with the three steps (Share, scroll the app row to More, turn on CyberNet AI), the text-message tip, and Done", captured?.label === "Turn on Share to CyberNet AI" && nodes.filter(n => n.tagName === "ol").length === 1 && items.length === 3 && /tap Share\./.test(items[0]) && /Scroll the row of apps to the end and tap More\./.test(items[1]) && items[2] === "Turn on CyberNet AI." &&
          nodes.some(n => n.tagName === "p" && textOf(n) === "For a text message, copy it and paste it into Check.") && nodes.some(n => n.tagName === "button" && textOf(n) === "Done" && attr(n, "data-autofocus") !== undefined) && !nodes.some(n => n.tagName === "a"), items);
        check("Share help: the row opens it", /action==="share-help"\)showShareHelp\(\)/.test(squash(iosJs)));
      }

      // ---- 6e. after a deletion Apple could not finish: one calm notice
      {
        const mkLeft = () => {
          const kept = {};
          const store = { get: k => kept[k] ?? null, set: (k, v) => { kept[k] = v; }, del: k => { delete kept[k]; } };
          const api = run(["APPLE_LEFT_KEY", "APPLE_LEFT_TEXT", "noteAppleLeftover", "appleLeftoverDue", "showAppleLeftover"], ["store", "w", "sheet", "esc"], "{ noteAppleLeftover, appleLeftoverDue, showAppleLeftover, text: APPLE_LEFT_TEXT, key: APPLE_LEFT_KEY }", store, { CN_ACCOUNT_DELETED: true }, opts => { kept.__sheet = opts; return Promise.resolve("ok"); }, esc);
          return { kept, api };
        };
        const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
        const body = action => ({ method: "POST", body: JSON.stringify({ action }) });
        const cases = {};
        for (const [name, init, res] of [["revoke refused", body("delete-account"), reply({ deleted: true, appleTokensRevoked: false })], ["revoked", body("delete-account"), reply({ deleted: true, appleTokensRevoked: true })], ["not an Apple account", body("delete-account"), reply({ deleted: true, appleTokensRevoked: null })], ["other action", body("export"), reply({ appleTokensRevoked: false })], ["failed request", body("delete-account"), reply({ appleTokensRevoked: false }, 500)], ["no body", { method: "POST" }, reply({ appleTokensRevoked: false })]]) {
          const t = mkLeft();
          await t.api.noteAppleLeftover(init, res);
          cases[name] = t.api.key in t.kept;
        }
        check("Apple deletion: the mark is set only when a Sign in with Apple deletion came back with appleTokensRevoked false (not for revoked, null, another action, a failed request)", JSON.stringify(cases) === JSON.stringify({ "revoke refused": true, revoked: false, "not an Apple account": false, "other action": false, "failed request": false, "no body": false }), cases);
        const due = (age, deleted = true) => { const t = mkLeft(); if (age !== null) t.kept[t.api.key] = String(Date.now() - age); const w = { CN_ACCOUNT_DELETED: deleted }; return { t, w }; };
        const dueRun = (age, deleted) => { const x = due(age, deleted); const fn = run(["APPLE_LEFT_KEY", "appleLeftoverDue"], ["store", "w"], "appleLeftoverDue", { get: k => x.t.kept[k] ?? null, del: k => { delete x.t.kept[k]; } }, x.w); return { value: fn(), left: x.t.api.key in x.t.kept }; };
        const fresh = dueRun(5000), stale = dueRun(11 * 60e3), noMark = dueRun(null), notDeleted = dueRun(5000, false);
        check("Apple deletion: after the reload the notice is due once (for 10 minutes, and only after a deletion); the mark never outlives the launch", fresh.value === true && !fresh.left && stale.value === false && !stale.left && noMark.value === false && notDeleted.value === false && !notDeleted.left, [fresh, stale, noMark, notDeleted]);
        const t = mkLeft();
        await t.api.showAppleLeftover();
        const sheetNodes = parse(t.kept.__sheet.html);
        check("Apple deletion: the notice says exactly: To finish, open Settings, tap your name, then Sign in with Apple. Choose CyberNet AI and tap Delete (on older iOS: Stop Using Apple Account). (one OK button, no link)", t.api.text === "To finish, open Settings, tap your name, then Sign in with Apple. Choose CyberNet AI and tap Delete (on older iOS: Stop Using Apple Account)." && sheetNodes.some(n => n.tagName === "p" && textOf(n) === t.api.text) && sheetNodes.filter(n => n.tagName === "button").length === 1 && !sheetNodes.some(n => n.tagName === "a"), t.kept.__sheet?.html);
      }

      // ---- 7. no plans in the app (owner, 11 Nov 2026, option A): a website plan does not change the app
      {
        check("No plans: the app shows no plan line, plan sheet or plan names, and keeps no plan state", !/cnAcctPlan|data-ios-action="plans"/.test(html) && !/PLAN_LABEL|appPlan|showPlans|renderPlanLine|cn-ios-plan|Plans and daily limits/.test(iosJs));
        check("No plans: requests do not ask the server for the website plan (no X-CyberNet-Plans header)", !/X-CyberNet-Plans/i.test(await read("ios/cn-ios-boot.js")));
      }
    }

    // legal pages
    for (const page of ["terms", "privacy", "acceptable-use"]) check(`legal/${page}.html exists`, existsSync(path.join(out, "legal", `${page}.html`)));
    const terms = await read("legal/terms.html");
    const privacy = await read("legal/privacy.html");
    check("Terms: plans/pricing/payments/cancellation/refunds replaced", !/id="(subscriptions|payments|cancellation|refunds)"/.test(terms) && /no paid plans and no purchases/.test(terms));
    check("Terms and Privacy carry the iPhone app section", /id="iphone-app"/.test(terms) && /id="iphone-app"/.test(privacy));
    check("Privacy names the operator", /Marks Events FZ LLE/.test(privacy) && /support@cybernetai\.app/.test(privacy));
    // the sign-in card links here: the Terms and the Privacy Policy must not say the app has Sign in with Apple only (30 Oct 2026)
    check("Terms: the sign-in clause names Sign in with Google in the iPhone app and what Google shares, and no longer says Google is on the website only", /Sign in with Google/.test(terms) && /Google confirms who you are and shares your name, email address, and profile picture/.test(terms) && !/Continue with Google on the website, or with Sign in with Apple in the iPhone app\./.test(terms));
    check("Privacy: the iPhone section and the list of other companies name Sign in with Google next to Apple's", /<p><strong>Sign in with Google\.<\/strong>/.test(privacy) && /Sign in with Google in the iPhone app;/.test(privacy));
    check("Privacy explains analytics only after Allow", /App Tracking Transparency/.test(privacy) && /Google Analytics/.test(privacy));
    check("legal pages have the Back bar and no site header", /cn-ios-legal-bar/.test(terms) && !/cn-legal-page-top/.test(terms));
    check("no cookie-settings button in the app", !/data-cn-consent-open/.test(privacy + html));

    // 30 Oct 2026 (App Review audit, 3.1.1 / 3.1.3(b) / 2.3.1): the iPhone copies of the legal pages describe only what the free app does:
    // no BYOK, no Pro or Business plan wording, no link previews or their two providers, no "buying the seats", no other platform.
    {
      const acceptable = await read("legal/acceptable-use.html");
      const gate = await import(pathToFileURL(path.join(mobile, "scripts", "check-bundle.mjs")).href);
      const plain = markup => markup.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&rsquo;/g, "’").replace(/\s+/g, " ");
      const pages = { terms: plain(terms), privacy: plain(privacy), "acceptable-use": plain(acceptable) };
      const offenders = (re) => Object.entries(pages).filter(([, text]) => re.test(text)).map(([name]) => name);
      check("iPhone legal pages: no BYOK, no own OpenAI key, no connected API keys offered", offenders(/\bBYOK\b|bring your own|your own OpenAI|user-provided OpenAI|connect an API key,|connected API key|connecting an API key|Forget Key|API-key/i).length === 0, offenders(/\bBYOK\b|bring your own|your own OpenAI|user-provided OpenAI|connect an API key,|connected API key|connecting an API key|Forget Key|API-key/i));
      check("iPhone legal pages: no Pro or Business plan wording (Pro, Free and Pro, Business team, plan or subscription, seats, seat tiers)", offenders(/\bPro\b|Free and Pro|Business (?:team|plan|subscription|account|seat|allowance)|\bseat/i).length === 0, offenders(/\bPro\b|Free and Pro|Business (?:team|plan|subscription|account|seat|allowance)|\bseat/i));
      check("iPhone legal pages: the picture of a page is described as on request only, with its two providers (owner, 11 Nov 2026)", /Link and QR-code previews/.test(pages.privacy) && /only if you tap Show a picture of this page/.test(pages.privacy) && /GetScreenshot/.test(pages.privacy) && /Microlink/.test(pages.privacy) && !/On Pro and Business accounts/.test(pages.privacy) && !/no link previews/.test(pages.privacy));
      check("iPhone legal pages: no 'buying the seats', no price, no Chrome, Android or Play Store", offenders(/buying the seats|\$|per month|per year|Chrome|Android|Play Store/i).length === 0, offenders(/buying the seats|\$|per month|per year|Chrome|Android|Play Store/i));
      check("iPhone legal pages: the sections that were about the website's keys and plans say so plainly and stay in place (Terms 8, Acceptable Use 5: same numbers, short text)", /<h2>8\. API keys<\/h2>\s*<p>The iPhone app does not let you connect an API key of your own\./.test(terms) && /<h2>5\. Accounts and credentials<\/h2>\s*<p>The iPhone app does not accept API keys\./.test(acceptable) && /<h2>10–14\. No purchases in the app<\/h2>/.test(terms) && /One person, one account\./.test(acceptable) && /Payments on the website<\/h3>\s*<p>The app has no purchases\./.test(privacy));
      check("iPhone legal pages: the headings and contents entries no longer name plans, billing or a user-provided key feature (Terms 8 and 10-14, Acceptable Use 5); the numbers and the #byok, #plans and #api anchors stay", ["User-provided API keys", "Plans, payments and billing", "API keys and third-party accounts", "Free, Pro, and Business"].every(w => !terms.includes(w) && !acceptable.includes(w)) && [[terms, "byok", "8. API keys"], [terms, "plans", "10–14. No purchases in the app"], [acceptable, "api", "5. Accounts and credentials"]].every(([page, id, label]) => page.includes(`<a href="#${id}">${label}</a>`) && page.includes(`id="${id}"`)), [terms.includes("User-provided API keys"), terms.includes("Plans, payments and billing"), acceptable.includes("API keys and third-party accounts")]);
      check("iPhone Privacy 12: deleting an account names no Refund and Cancellation Policy and no billing period (that policy is not in the app)", !/Refund and Cancellation|billing period/.test(privacy) && /no refund is given for the unused part of the paid period unless applicable law provides otherwise/.test(privacy));
      check("iPhone legal pages: the team disclosure stays (the owner's log), without the plan name; Stripe stays named because deleting an account cancels a website plan with it", /If you join a CyberNet AI team, the team owner can see what you do on that team\./.test(pages.privacy) && /<li><strong>Stripe:<\/strong> payments for a plan bought on the website, and cancelling that plan when an account is deleted;<\/li>/.test(privacy));
      check("Gate: android, chrome and play store are refused in the legal pages", ["android", "chrome", "play store"].every(w => gate.LEGAL_WORDS.includes(w)) && gate.wordHits("for example, Chrome 141 on Android", { legal: true }).join() === "android,chrome" && gate.wordHits("the Google Play Store", { legal: true }).includes("play store") && gate.wordHits("for example, Safari 26 on iOS", { legal: true }).length === 0);

      // the website pages (they deploy to the live site too) and the Legal Center copy inside cybernet-legal-upgrade.js say the same
      const pubTerms = await readFile(path.join(root, "public", "terms.html"), "utf8");
      const pubPrivacy = await readFile(path.join(root, "public", "privacy.html"), "utf8");
      const upgradeJs = await readFile(path.join(root, "public", "cybernet-legal-upgrade.js"), "utf8");
      const embedded = JSON.parse((upgradeJs.split("\n").find(l => l.startsWith("  const LEGAL_CONTENT = Object.freeze(")) || "").slice("  const LEGAL_CONTENT = Object.freeze(".length, -2));
      const OPENAI = "OpenAI processes submissions under its API terms, does not use them to train its models, and may keep them for up to 30 days to monitor for abuse (longer where the law requires, or where reasonably necessary to protect against harm)";
      const GOOGLE_APP = "Google confirms who you are and shares your name, email address, and profile picture with CyberNet; CyberNet does not receive your Google password.";
      const GOOGLE_PARA = "<p><strong>Sign in with Google.</strong> If you choose it, Google confirms who you are and shares with CyberNet your name, email address, and profile picture. CyberNet does not receive your Google password.</p>";
      const both = (text, needle) => text.includes(needle);
      check("Website Terms 3: Sign in with Google is available in the iPhone app too, with what Google shares and no Google password (page and Legal Center copy)", [pubTerms, embedded.terms].every(t => both(t, "or with Sign in with Apple or Sign in with Google in the iPhone app.") && both(t, GOOGLE_APP)));
      check("Website Privacy, The CyberNet AI iPhone app: a Sign in with Google paragraph after Sign in with Apple, and the list of companies says the iPhone app too (page and Legal Center copy)", [pubPrivacy, embedded.privacy].every(t => both(t, GOOGLE_PARA) && t.indexOf(GOOGLE_PARA) > t.indexOf("<strong>Sign in with Apple.</strong>") && both(t, "only if you choose Continue with Google on the website or Sign in with Google in the iPhone app;")));
      check("Website Privacy 6: the OpenAI line says submissions are processed under OpenAI's API terms, not used to train its models, and kept up to 30 days for abuse monitoring (page, Legal Center copy, and the iPhone copy)", [pubPrivacy, embedded.privacy].every(t => both(t, OPENAI)) && both(privacy, OPENAI));
      check("Website Privacy: the diagnostics example is Safari 26 on iOS, not Chrome on Android (page, Legal Center copy)", [pubPrivacy, embedded.privacy].every(t => both(t, "(for example, Safari 26 on iOS)") && !/Chrome 141|on Android/.test(t)));
      check("iPhone Terms and Privacy: Google's sentences appear exactly once each, so the existing overrides for them did not add a second copy", terms.split(GOOGLE_APP.slice(0, 80)).length === 2 && privacy.split("<p><strong>Sign in with Google.</strong>").length === 2 && privacy.split("only if you choose Continue with Google on the website or Sign in with Google in the iPhone app;").length === 2);
      const rules = JSON.parse(await readFile(path.join(mobile, "web-ios", "legal", "text-overrides.json"), "utf8"));
      check("Legal overrides: every rule has min and max (the new ones exactly 1..1, so a changed website sentence fails the build); the old Google rules stay at 0..1", Object.entries(rules).filter(([k]) => k !== "_").every(([, list]) => list.every(r => Number.isInteger(r.min) && (Number.isInteger(r.max)) && r.min >= 0 && r.max <= 1 && r.why)) && Object.values(rules).filter(Array.isArray).flat().filter(r => r.min === 1).length >= 40, Object.values(rules).filter(Array.isArray).flat().filter(r => r.min !== 1 || r.max !== 1).map(r => r.find || r.pattern));
    }
  }

  // ---- the in-app purchase build (the default) against the no-IAP one (1.1 plan critic #5, bugs 12 and 13)
  {
    const env = { ...process.env }; delete env.CN_NO_IAP;
    const r2 = spawnSync(process.execPath, [path.join(mobile, "scripts", "build-web.mjs"), `--out=${outIap}`], { cwd: root, encoding: "utf8", env });
    check("IAP build: build-web.mjs builds the default (in-app purchase) bundle and the gate passes", r2.status === 0, (r2.stderr || r2.stdout).trim().split("\n").slice(-8).join("\n"));
    if (r2.status === 0) {
      const readIn = (dir, rel) => readFile(path.join(dir, ...rel.split("/")), "utf8");
      const gate = await import(pathToFileURL(path.join(mobile, "scripts", "check-bundle.mjs")).href);
      const [noTerms, noPrivacy, noIndex, noPc, iapTerms, iapPrivacy, iapIndex, iapPc] = await Promise.all([
        readIn(out, "legal/terms.html"), readIn(out, "legal/privacy.html"), readIn(out, "index.html"), readIn(out, "cybernet-privacy-controls.js"),
        readIn(outIap, "legal/terms.html"), readIn(outIap, "legal/privacy.html"), readIn(outIap, "index.html"), readIn(outIap, "cybernet-privacy-controls.js")]);
      check("Build mode: each bundle names its mode (cn-build meta) and the gate reads it", gate.bundleMode(noIndex) === "no-iap" && gate.bundleMode(iapIndex) === "iap");
      const r3 = await gate.checkBundle({ dir: out, iap: true });
      check("Build mode: the gate refuses a no-IAP bundle checked as an IAP one (and the other way round)", r3.hits.some(h => h.rule === "build-mode") && (await gate.checkBundle({ dir: outIap, iap: false })).hits.some(h => h.rule === "build-mode"));
      check("No-IAP build: Terms keep 'No purchases in the app' (10-14 and the iPhone section), and no App Store subscription wording anywhere in the legal pages", /<h2>10–14\. No purchases in the app<\/h2>/.test(noTerms) && /No purchases in the app\.<\/strong>/.test(noTerms) && !/Subscriptions in the app|App Store subscription|Billed by Apple/i.test(noTerms + noPrivacy));
      check("IAP build: Terms 10-14 become 'Subscriptions in the app' with auto-renewal (24 hours), Settings > Subscriptions, Apple refunds, one account, and deletion does not cancel it (R2-R4)", /<h2>10–14\. Subscriptions in the app<\/h2>/.test(iapTerms) && /<a href="#plans">10–14\. Subscriptions in the app<\/a>/.test(iapTerms) && /at least 24 hours before the current period ends/.test(iapTerms) && /tap your name, then Subscriptions/.test(iapTerms) && /Refunds for App Store purchases are handled by Apple/.test(iapTerms) && /Deleting your CyberNet AI account does not cancel an App Store subscription/.test(iapTerms) && !/No purchases in the app|no paid plans and no purchases/.test(iapTerms));
      check("IAP build: no price, no link out and no web-purchase pointer in the subscription section", !/\$|per month|per year|9\.99|95\.9|pricing|checkout|cybernetai\.app\/(pricing|account)/i.test(iapTerms.slice(iapTerms.indexOf('id="plans"'), iapTerms.indexOf('id="plans"') + 4000)));
      check("IAP build: Privacy names the App Store purchase data and drops 'The app has no purchases'", /a subscription is bought through the App Store, and Apple processes the payment/.test(iapPrivacy) && /Subscriptions and advertising\./.test(iapPrivacy) && !/has no purchases/.test(iapPrivacy) && /has no purchases/.test(noPrivacy));
      check("Delete dialog (bug 13): the IAP build says deleting the account does not cancel an App Store subscription; the no-IAP build does not mention it", /Deleting your account does not cancel an App Store subscription/.test(iapPc) && !/App Store subscription/.test(noPc));
      check("Gate: purchase markers and StoreKit names are refused in a no-IAP bundle", gate.NO_IAP_NEEDLES.includes("CNStore") && gate.NO_IAP_NEEDLES.includes("X-CyberNet-IAP") && !/@iap|@end-iap|@no-iap/.test(iapIndex + iapTerms + noIndex + noTerms));
      // ---- 1.1 paywall and StoreKit (ios/store.js, StoreKitPlugin.swift)
      {
        const exists = (dir, rel) => existsSync(path.join(dir, ...rel.split("/")));
        const scriptsOf = h => [...h.matchAll(/<script(?: [^>]*)?src="([^"]+)"/g)].map(m => m[1]);
        const iapScripts = scriptsOf(iapIndex), noScripts = scriptsOf(noIndex);
        check("Paywall: ios/store.js ships in the IAP bundle only, after ios.js and before the analytics module (still last)", exists(outIap, "ios/store.js") && !exists(out, "ios/store.js") && iapScripts.indexOf("ios/store.js") > iapScripts.indexOf("ios/ios.js") && iapScripts[iapScripts.length - 1] === "ios/cn-analytics.js" && !noScripts.includes("ios/store.js"), iapScripts.join(", "));
        const [iapBoot, noBoot, iapIos, noIos, storeOut] = await Promise.all([readIn(outIap, "ios/cn-ios-boot.js"), readIn(out, "ios/cn-ios-boot.js"), readIn(outIap, "ios/ios.js"), readIn(out, "ios/ios.js"), readIn(outIap, "ios/store.js")]);
        check("Paywall: the IAP build sends X-CyberNet-Plans and X-CyberNet-IAP; the no-IAP build sends neither (1.0's one App tier)", /X-CyberNet-Plans/.test(iapBoot) && /X-CyberNet-IAP/.test(iapBoot) && !/X-CyberNet-Plans|X-CyberNet-IAP/.test(noBoot));
        check("Paywall: ios.js copies the billing facts (cnBilling) in the IAP build only, and names no StoreKit plugin in either", /cnBilling/.test(iapIos) && !/cnBilling/.test(noIos) && !/CNStore|StoreKit/.test(iapIos + noIos));
        check("Paywall: the Account Pro slot is in the IAP page only", /id="cnAcctPro"/.test(iapIndex) && !/cnAcctPro/.test(noIndex));
        check("Promo codes (1.1.1): the no-purchase build has no Redeem wording", !/redeem/i.test(noIndex + noIos));
        const swift = await readFile(path.join(mobile, "native", "App", "Plugins", "StoreKitPlugin.swift"), "utf8");
        const server = await import(pathToFileURL(path.join(root, "netlify", "lib", "apple-products.mjs")).href);
        const idsIn = text => [...new Set([...text.matchAll(/"(app\.cybernetai\.[\w.]+)"/g)].map(m => m[1]))].sort();
        const storeSrc = await readFile(path.join(mobile, "web-ios", "store.js"), "utf8");
        check("Paywall: the product ids are the same two Pro ids in StoreKitPlugin.swift, store.js and netlify/lib/apple-products.mjs", JSON.stringify(idsIn(swift)) === JSON.stringify([...server.PRO_PRODUCT_IDS].sort()) && JSON.stringify(idsIn(storeSrc)) === JSON.stringify([...server.PRO_PRODUCT_IDS].sort()) && server.PRO_PRODUCT_IDS.length === 2, `${idsIn(swift)} | ${idsIn(storeSrc)}`);
        const plans = await import(pathToFileURL(path.join(root, "netlify", "lib", "plans.mjs")).href);
        const lim = /const LIMITS = Object\.freeze\(\{ free: \{ ai: (\d+), cases: (\d+) \}, pro: \{ ai: (\d+), cases: (\d+), waitHours: (\d+) \} \}\)/.exec(storeSrc);
        const L = plans.PLAN_LIMITS;
        check("Paywall: the benefit numbers equal netlify/lib/plans.mjs (Free 3 / 1, Pro 15 / 3, updates 2 hours apart)", lim && +lim[1] === L.free.analysesPerDay && +lim[2] === L.free.recoveryCasesPerDay && +lim[3] === L.pro.analysesPerDay && +lim[4] === L.pro.recoveryCasesPerDay && +lim[5] * 3600 === L.pro.recoveryUpdateCooldownSeconds, lim?.[0]);
        check("Paywall (3.1.2): Apple's standard EULA, the Privacy Policy, Restore Purchases, the auto-renewal terms (24 hours, Settings > Subscriptions) and the sign-in reason are in the shipped file", storeOut.includes("https://www.apple.com/legal/internet-services/itunes/dev/stdeula/") && /Terms of Use/.test(storeOut) && /Privacy Policy/.test(storeOut) && /Restore Purchases/.test(storeOut) && /at least 24 hours before the current period ends/.test(storeOut) && /tap your name, then Subscriptions/.test(storeOut) && /so it also works on the website/.test(storeOut));
        check("Paywall: no typed price, no trial, no Business and no link to buy or manage anywhere else in store.js", !/\$\s?\d|\d[.,]\d\d\b|free trial|\bbusiness\b|stripe|checkout|pricing|cybernetai\.app\/(account|pricing)|apps\.apple\.com|manage on the website/i.test(storeSrc.replace(/https:\/\/www\.apple\.com\/legal\/internet-services\/itunes\/dev\/stdeula\//, "")), storeSrc.match(/.{30}(\$\s?\d|free trial|\bbusiness\b|stripe|checkout|pricing).{30}/i)?.[0]);
        check("Paywall: finish only on the server's finish:true, matched by the result's index; success read from the entitlement", /r\?\.finish !== true/.test(storeSrc) && /items\[Number\(r\?\.index\)\]/.test(storeSrc) && /entitlement\?\.apple\?\.active/.test(storeSrc) && !/status === "applied"/.test(storeSrc));
        {
          const swiftIos = await readFile(path.join(mobile, "ios", "App", "App", "Plugins", "StoreKitPlugin.swift"), "utf8");
          check("Promo codes (1.1.1): Redeem a code opens Apple's own offer code sheet (redeemCode in both StoreKitPlugin.swift copies), in the IAP store.js only", /presentOfferCodeRedeemSheet/.test(swift) && swift === swiftIos && /name: "redeemCode"/.test(swift) && /data-pro-row="redeem"/.test(storeSrc) && /Redeem a code/.test(storeOut) && /CNStore\.redeemCode\(\)/.test(storeSrc));
        }
        check("Paywall: never opened at launch (only Get Pro, the meters' entry and window.CNPro.open)", (storeSrc.match(/openPaywall\(/g) || []).length === 2 && /if \(what === "open"\) openPaywall\(\)/.test(storeSrc));
        {
          const buySrc = storeSrc.slice(storeSrc.indexOf("async function buy()"), storeSrc.indexOf("/* ================================================================ restoring"));
          const at = k => buySrc.indexOf(k);
          check("Paywall: before Apple's sheet, a status reply from after the tap is required and the Apple Account's own Pro is verified (awaited), in that order (critics #2, #10)", at("const tappedAt = Date.now()") > 0 && at("cnBilling?.at) >= tappedAt") > at("refreshAccountStatus") && at("await CNStore.currentEntitlements()") > at(">= tappedAt") && at("await exclusive(() => verify(held") > at("await CNStore.currentEntitlements()") && at("CNStore.purchase(") > at("verify(held") && /if \(held\.length\)/.test(buySrc));
        }
        check("Paywall: the silent sync makes no server call when Apple holds nothing (critic #2)", /if \(!found\.length\) \{ if \(due\)/.test(storeSrc));
        check("StoreKit (Swift): iOS 17's purchase(confirmIn:) only behind #available, Ask to Buy is pending, updates kept until the page listens, never auto-finished", /#available\(iOS 17\.0, \*\)/.test(swift) && /case \.pending:\s*call\.resolve\(\["status": "pending"\]\)/.test(swift) && /retainUntilConsumed: true/.test(swift) && /override public func load\(\)[\s\S]*Transaction\.updates/.test(swift) && !/finish\(\)[\s\S]{0,80}received/.test(swift) && /CAPPluginMethod\(name: "refundRequest"/.test(swift) && /CAPPluginMethod\(name: "canMakePayments"/.test(swift));
        const main = await readFile(path.join(mobile, "native", "App", "MainViewController.swift"), "utf8");
        check("StoreKit (Swift): CNStore is registered inside the // @iap block only", /\/\/ @iap[\s\S]*registerPluginInstance\(StoreKitPlugin\(\)\)[\s\S]*\/\/ @end-iap/.test(main) && (main.match(/StoreKitPlugin\(\)/g) || []).length === 1);
        const pi = await readFile(path.join(mobile, "native", "App", "PrivacyInfo.xcprivacy"), "utf8");
        check("Privacy manifest: Purchase History is collected, linked, not tracking, for App Functionality", /NSPrivacyCollectedDataTypePurchaseHistory<\/string>\s*<key>NSPrivacyCollectedDataTypeLinked<\/key>\s*<true\/>\s*<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<false\/>/.test(pi));
        // ---- 1.1.1: the daily limit sheet (ios.js limitSheet; the Free offer is store.js limitOffer)
        {
          const iosSrc = await readFile(path.join(mobile, "web-ios", "ios.js"), "utf8");
          const sheetSrc = iosSrc.slice(iosSrc.indexOf("1.1.1: the daily limit sheet"), iosSrc.indexOf("w.CNIos = Object.freeze({"));
          const offerSrc = storeSrc.slice(storeSrc.indexOf("function limitOffer()"), storeSrc.indexOf("function watchMeters()"));
          check("Limit sheet: ships in both bundles, opened from the 429 replies (daily_limit_reached, cooldown_active) and the AI pre-check bubble", /You've used today's AI explanations/.test(noIos) && /You've used today's AI explanations/.test(iapIos) && /cooldown_active/.test(noIos) && /daily_limit_reached/.test(noIos) && /noteLimitReply\(url, res, trigger\)/.test(iosSrc) && /chat-bubble-ai/.test(sheetSrc));
          check("Limit sheet: the no-IAP bundle has no offer at all (no CNPro, no limitOffer, no Pro word) and the IAP bundle asks store.js for it", !/limitOffer|CNPro|\bPro\b|Get Pro/.test(noIos) && /CNPro\?\.limitOffer\?\.\(kind\)/.test(iapIos));
          check("Limit sheet (3.1.1 / 3.1.3): ios.js copy names no plan, no Business, no website and no link", !/\bPro\b|business|website|https?:|price|upgrade|subscri/i.test(sheetSrc.replace(/CNPro\?\.limitOffer/g, "")), sheetSrc.match(/.{20}(\bPro\b|business|website|https?:|price|upgrade).{20}/i)?.[0]);
          check("Limit sheet: the offer is Free-only on the meters' terms, opens the paywall, names no price, Business or website, and is exported on CNPro", /standing\(f\) !== "free" \|\| !canBuy\(f\) \|\| linkedElsewhere\(\)/.test(offerSrc) && /open: openPaywall/.test(offerSrc) && /label: "Get Pro"/.test(offerSrc) && !/\$\s?\d|price|business|website|unlimited AI/i.test(offerSrc) && /limitOffer,\s?ids:/.test(storeOut) && /Pro raises your daily limits/.test(storeOut));
          check("Limit sheet: close by X / Esc / backdrop (sheet()), a live countdown that never goes negative, server reset times with 00:00 UTC and 08:00 UTC fallbacks", /aria-labelledby", "cnLimitTitle"/.test(sheetSrc) && /setInterval\(\(\) => paintWait\(panel\), 30000\)/.test(sheetSrc) && /if \(left <= 0\)/.test(sheetSrc) && /nextUtc\(kind === "ai" \? 0 : 8, now\)/.test(sheetSrc) && /cooldownSecondsRemaining/.test(sheetSrc));
          // the reset math, run for real
          const fn = new Function(`${sheetSrc.slice(sheetSrc.indexOf("function nextUtc("), sheetSrc.indexOf("function clockText("))}; return { nextUtc, limitDeadline, waitText };`)();
          const now = Date.UTC(2026, 10, 25, 9, 30);
          check("Limit sheet: AI resets at the next 00:00 UTC, Recovery at the next 08:00 UTC, a cooldown from its seconds; a stale server time is ignored", fn.limitDeadline("ai", {}, now) === Date.UTC(2026, 10, 26, 0) && fn.limitDeadline("cases", { resetAt: "2026-11-20T08:00:00Z" }, now) === Date.UTC(2026, 10, 26, 8) && fn.limitDeadline("cases", { resetAt: "2026-11-26T08:00:00.000Z" }, now) === Date.UTC(2026, 10, 26, 8) && fn.limitDeadline("cooldown", { cooldownSecondsRemaining: 6720 }, now) === now + 6720e3 && fn.waitText(6720e3) === "1h 52m" && fn.waitText(3600e3) === "1h" && fn.waitText(1000) === "1m");
        }
      }
    }
  }
} finally {
  await rm(out, { recursive: true, force: true });
  await rm(outIap, { recursive: true, force: true });
}
console.log(`ios bundle: ${pass}/${pass + fail} checks passed`);
if (fail) process.exit(1);
