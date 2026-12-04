/* ─── Adaptive Particle Network (mobile-aware) ─── */
(function initParticleNetwork(){
  const canvas=document.getElementById("particleCanvas");
  if(!canvas)return;
  const reduceMotion=window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const coarsePointer=window.matchMedia?.("(pointer: coarse)").matches;
  const connection=navigator.connection||navigator.mozConnection||navigator.webkitConnection;
  const saveData=Boolean(connection?.saveData);
  if(reduceMotion||saveData){canvas.style.display="none";return}
  // The redesigned UI layer has its own background, so the old particle network stays off.
  if(document.documentElement.classList.contains("v2")||document.documentElement.classList.contains("cn")){canvas.style.display="none";return}

  const ctx=canvas.getContext("2d",{alpha:true,desynchronized:true});
  if(!ctx)return;
  const lowPower=(navigator.deviceMemory&&navigator.deviceMemory<=4)||(navigator.hardwareConcurrency&&navigator.hardwareConcurrency<=4);
  const mobile=coarsePointer||window.innerWidth<760;
  if(mobile||lowPower){canvas.style.display="none";return}
  const COUNT=48;
  const MAX_DIST=135;
  const MAX_DIST_SQ=MAX_DIST*MAX_DIST;
  const TARGET_FPS=40;
  const FRAME_MS=1000/TARGET_FPS;
  let particles=[];
  let running=true;
  let lastFrame=0;
  let resizeTimer=0;
  let rafId=0;

  function resize(){
    const dpr=Math.min(window.devicePixelRatio||1,1.6);
    const width=Math.max(1,window.innerWidth);
    const height=Math.max(1,window.innerHeight);
    canvas.width=Math.round(width*dpr);
    canvas.height=Math.round(height*dpr);
    canvas.style.width=width+"px";
    canvas.style.height=height+"px";
    ctx.setTransform(dpr,0,0,dpr,0,0);
  }
  function seed(){
    particles=Array.from({length:COUNT},()=>({
      x:Math.random()*window.innerWidth,
      y:Math.random()*window.innerHeight,
      r:Math.random()*1.25+.45,
      dx:(Math.random()-.5)*.28,
      dy:(Math.random()-.5)*.28,
      o:Math.random()*.28+.07
    }));
  }
  function draw(timestamp){
    if(!running)return;
    rafId=requestAnimationFrame(draw);
    if(timestamp-lastFrame<FRAME_MS)return;
    lastFrame=timestamp;
    const width=window.innerWidth,height=window.innerHeight;
    ctx.clearRect(0,0,width,height);
    for(let i=0;i<particles.length;i++){
      const a=particles[i];
      for(let j=i+1;j<particles.length;j++){
        const b=particles[j],dx=a.x-b.x,dy=a.y-b.y,distSq=dx*dx+dy*dy;
        if(distSq<MAX_DIST_SQ){
          const alpha=.045*(1-distSq/MAX_DIST_SQ);
          ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);
          ctx.strokeStyle=`rgba(34,211,238,${alpha})`;ctx.lineWidth=.55;ctx.stroke();
        }
      }
      ctx.beginPath();ctx.arc(a.x,a.y,a.r,0,Math.PI*2);
      ctx.fillStyle=`rgba(34,211,238,${a.o})`;ctx.fill();
      a.x+=a.dx;a.y+=a.dy;
      if(a.x<-8)a.x=width+8;else if(a.x>width+8)a.x=-8;
      if(a.y<-8)a.y=height+8;else if(a.y>height+8)a.y=-8;
    }
  }
  resize();seed();rafId=requestAnimationFrame(draw);
  window.addEventListener("resize",()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{resize();seed()},160)},{passive:true});
  document.addEventListener("visibilitychange",()=>{
    running=!document.hidden;
    if(running){lastFrame=0;cancelAnimationFrame(rafId);rafId=requestAnimationFrame(draw)}
  });
})();

/* ─── Links back from Supabase (email confirmation, password reset, Google sign-in) ───
   Read once, as soon as this file runs: the Supabase client reads the same URL when it starts
   and clears the #hash. Only the kind of return is kept, never a token:
   - type: "signup", "recovery", "email_change", ... (the #hash of a link that worked)
   - error / error_code / error_description: an expired or used link, a cancelled Google sign-in
     (Supabase puts these in the #hash or the ?query)
   - reset: ?reset=1, which the password-reset email link carries. */
const CYBERNET_AUTH_RETURN=(function readAuthReturn(){
  const empty={type:"",hasSession:false,error:"",errorCode:"",errorDescription:"",reset:false};
  try{
    const query=new URLSearchParams(window.location.search);
    const hash=new URLSearchParams(String(window.location.hash||"").replace(/^#/,""));
    const pick=key=>String(hash.get(key)||query.get(key)||"").slice(0,300);
    return Object.freeze({
      type:String(hash.get("type")||"").toLowerCase().slice(0,40),
      hasSession:hash.has("access_token"),
      error:pick("error"),
      errorCode:pick("error_code"),
      errorDescription:pick("error_description"),
      reset:query.get("reset")==="1"
    });
  }catch{return Object.freeze(empty)}
})();

document.addEventListener("DOMContentLoaded",()=>{

  /* ─── Core ─── */
  const navButtons=document.querySelectorAll("[data-page]");
  const pages=document.querySelectorAll(".page");
  const mobileMenu=document.getElementById("mobileMenu");
  const navbar=document.querySelector(".navbar");
  let currentPageId="home";

  /* ─── Reveal ─── */
  function runRevealAnimation(){const items=document.querySelectorAll(".active-page .reveal");items.forEach((item,i)=>{item.classList.remove("show");setTimeout(()=>item.classList.add("show"),100+i*80)})}

  /* ─── Sliding nav indicator ─── */
  const navIndicator=document.getElementById("navIndicator");
  const navTabsEl=document.querySelector(".nav-tabs");
  function moveNavIndicator(pageName){
    if(!navIndicator||!navTabsEl)return;
    const btn=navTabsEl.querySelector(`.nav-link[data-page="${pageName}"]`);
    if(!btn)return;
    const tabsRect=navTabsEl.getBoundingClientRect();
    const btnRect=btn.getBoundingClientRect();
    navIndicator.style.width=btnRect.width+"px";
    navIndicator.style.transform=`translateX(${btnRect.left-tabsRect.left}px)`;
    navTabsEl.classList.add("indicator-ready");
  }
  window.addEventListener("load",()=>moveNavIndicator(currentPageId));
  window.addEventListener("resize",()=>moveNavIndicator(currentPageId));

  /* ─── Page switching (smooth crossfade, no loader flash after first visit) ─── */
  const DEFAULT_TITLE=document.title;
  const DEFAULT_DESCRIPTION=document.querySelector('meta[name="description"]')?.content||"";
  const PAGE_META={
    home:{
      title:"Free Scam Checker for Texts, Links & QR Codes | CyberNet AI",
      description:"Paste a text, email, link or QR code and see the scam warning signs in seconds, with the reasons. Free to try. Already clicked? Get a step-by-step recovery plan."
    },
    cybernet:{
      title:"Quick Scan | CyberNet AI",
      description:"Scan suspicious text messages, links, and screenshots for phishing, scams, and impersonation with instant risk explanations."
    },
    cybernetai:{
      title:"Analysis AI | CyberNet AI",
      description:/*@web*/"Paste a message, link, or screenshot and get an automatic, expert-level cybersecurity analysis powered by CyberNet's managed AI or your own API key."/*@end-web*//*@ios "Paste a message, link, or screenshot and get a plain-language AI explanation of the risk." @end-ios*/
    },
    learn:{
      title:"Learn Cybersecurity | CyberNet AI",
      description:"Free, interactive cybersecurity lessons covering phishing, malware, passwords, authentication, safe browsing, and privacy — with real examples and warning signs."
    },
/*@web*/    pricing:{
      title:"Pricing | CyberNet AI",
      description:"Compare CyberNet AI Free, Pro, and Business plans: daily AI analysis limits, saved history, downloadable reports, team seats, and Recovery features."
    },
    about:{
      title:"About | CyberNet AI",
      description:"CyberNet AI's mission is to protect people before threats become real damage, by making cybersecurity understandable and accessible."
    },/*@end-web*/
    recovery:{
      title:"Recovery Mode | CyberNet AI",
      description:"Got scammed or hacked? Describe what happened and CyberNet AI builds a step-by-step recovery plan to secure your accounts, money and devices."
    }
  };
  function updatePageMeta(pageName){
    const meta=PAGE_META[pageName];
    document.title=meta?meta.title:DEFAULT_TITLE;
    const descTag=document.querySelector('meta[name="description"]');
    if(descTag)descTag.setAttribute("content",meta?meta.description:DEFAULT_DESCRIPTION);
  }

  /* ─── Real, shareable URLs per page (e.g. cybernetai.app/quick-scan) ─── */
  const PAGE_PATHS={
    home:"/",
    cybernet:"/quick-scan",
    cybernetai:"/analysis-ai",
    recovery:"/recovery",
    learn:"/learn"/*@web*/,
    pricing:"/pricing",
    about:"/about"/*@end-web*/
  };
  const PATH_TO_PAGE=Object.fromEntries(Object.entries(PAGE_PATHS).map(([page,path])=>[path,page]));
  function pageForCurrentPath(){
    const path=window.location.pathname.replace(/\/$/,"")||"/";
    return PATH_TO_PAGE[path]||null;
  }

  function switchPage(pageName,options={}){
    const target=document.getElementById(pageName);if(!target)return;
    const current=document.querySelector(".page.active-page");
    if(current&&current.id===pageName){if(navbar)navbar.classList.remove("open");runRevealAnimation();return}
    currentPageId=pageName;
    updatePageMeta(pageName);
/*@web*/    if(pageName==="cybernetai")cnFunnel("ai_open");/*@end-web*/
    if(!options.skipUrlUpdate&&PAGE_PATHS[pageName]!==undefined){
      const targetPath=PAGE_PATHS[pageName];
      if(window.location.pathname!==targetPath){
        history.pushState({page:pageName},"",targetPath+window.location.hash);
      }
    }
    moveNavIndicator(pageName);
    document.querySelectorAll(".nav-tabs .nav-link").forEach(btn=>{btn.classList.toggle("active",btn.dataset.page===pageName)});
    if(navbar)navbar.classList.remove("open");
    /* Smoothness pass (18 Nov 2026):
       - The swap waits for the leaving page's exit only (cn-page-out, 140 ms in 80-perf.css); it used to
         wait 300 ms behind a 200 ms exit, so every navigation showed the new page later than it had to.
       - No exit plays under reduced motion or Pause motion, and none on the first route of a visit
         (options.instant: a deep link or the try-first landing, where Home was never shown), so
         those swap at once instead of waiting behind a page nobody sees.
       - scrollTo forces a full layout of the new page; it only runs when the page is scrolled. On
         the first route it never runs: index.html's head already shows the routed page, and a
         visitor who started reading must not be thrown back to the top. */
    let calm=false;
    try{calm=document.documentElement.classList.contains("cn-still")||matchMedia("(prefers-reduced-motion: reduce)").matches}catch{}
    const finish=()=>{
      pages.forEach(p=>p.classList.remove("active-page","leaving"));
      target.classList.add("active-page");
      if(!options.instant&&(window.pageYOffset||document.documentElement.scrollTop||0)>0)window.scrollTo({top:0,behavior:"auto"});
      setTimeout(runRevealAnimation,60);
      if(pageName==="home")setTimeout(animateWowCounters,450);
      if(pageName==="home")setTimeout(()=>animateHeroStats("#home"),300);
      if(pageName==="about")setTimeout(()=>animateHeroStats("#about"),300);
    };
    if(current&&!options.instant&&!calm){
      /* 19 Nov 2026: the swap (and its layout of the new page) waits until the leaving frame has been
         painted, so a slow CPU shows the reaction to the tap at once instead of freezing on the old
         page; the 140 ms still counts from the tap. The 400 ms timer covers a tab with no frames. */
      current.classList.add("leaving");
      const t0=Date.now();
      let done=false;
      const go=()=>{if(done)return;done=true;finish()};
      requestAnimationFrame(()=>{setTimeout(go,Math.max(0,140-(Date.now()-t0)))});
      setTimeout(go,400);
    }else{
      finish();
    }
  }
  navButtons.forEach(btn=>{btn.addEventListener("click",e=>{e.preventDefault();if(btn.dataset.page)switchPage(btn.dataset.page)})});
/*@web*/  /* "For individuals" in the nav (and any [data-cn-anchor]): Home, then the section (#for-you), 18 Nov 2026 */
  document.querySelectorAll("[data-cn-anchor]").forEach(btn=>btn.addEventListener("click",e=>{
    e.preventDefault();
    const id=btn.dataset.cnAnchor,onHome=document.getElementById("home")?.classList.contains("active-page");
    if(navbar)navbar.classList.remove("open");
    const go=()=>{const el=document.getElementById(id);if(!el)return;el.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"});try{history.replaceState(history.state,"","/#"+id)}catch{}};
    if(onHome)go();else{switchPage("home");setTimeout(go,520)}
  }));/*@end-web*/
  if(mobileMenu&&navbar)mobileMenu.addEventListener("click",()=>navbar.classList.toggle("open"));

  /* ─── Route to the right page based on the URL when the site first loads ─── */
  const initialRoutePage=pageForCurrentPath();
  if(initialRoutePage&&initialRoutePage!=="home"){
    switchPage(initialRoutePage,{skipUrlUpdate:true,instant:true});
  }/*@web*/else if(window.CN_tryLand){tryFirstLanding()}/*@end-web*//*@ios else{switchPage("cybernet",{skipUrlUpdate:true})} @end-ios*/
/*@web*/  /* Try-first landing (owner, 17 Nov 2026): the head snippet in index.html sets window.CN_tryLand when a
     signed-out visitor with free guest scans left arrives on / from an ad or a ?try=1 link. It has already
     set cn-guest=1, so the sign-in gate stays down; here they land on Quick Scan, as if they had tapped
     "Or try 3 free Quick Scans first", with the paste box ready (focused only where there is a mouse, so a
     phone keyboard does not cover the page). The address becomes /quick-scan, query and hash kept. */
  function tryFirstLanding(){
    switchPage("cybernet",{skipUrlUpdate:true,instant:true});
    try{history.replaceState({page:"cybernet"},"",PAGE_PATHS.cybernet+window.location.search+window.location.hash)}catch{}
    const box=document.getElementById("cyberTextInput");
    try{if(box&&matchMedia("(pointer: fine)").matches)setTimeout(()=>{try{box.focus({preventScroll:true})}catch{}},400)}catch{}
  }/*@end-web*/

  /* ─── Support the browser's back/forward buttons ─── */
  window.addEventListener("popstate",()=>{
    const page=pageForCurrentPath()||"home";
    switchPage(page,{skipUrlUpdate:true});
  });

  /* ─── Secure account, plan, and entitlement state ─── */
  const authModal=document.getElementById("authModal");
  const openAuth=document.getElementById("openAuth");
  const closeAuth=document.getElementById("closeAuth");
  const authTabs=document.querySelectorAll(".auth-tab");
/*@web*/  const googleAuthWrap=document.getElementById("googleAuthWrap");/*@end-web*//*@ios const googleAuthWrap=null; @end-ios*/
  const loginForm=document.getElementById("authLoginForm");
  const signupForm=document.getElementById("authSignupForm");
  const loginBtn=document.getElementById("loginBtn");
  const resendConfirmBtn=document.getElementById("resendConfirmBtn");
  const signupBtn=document.getElementById("signupBtn");
  const forgotPasswordBtn=document.getElementById("forgotPasswordBtn");
  const switchToSignupBtn=document.getElementById("switchToSignupBtn");
  const switchToLoginBtn=document.getElementById("switchToLoginBtn");
  const logoutBtn=document.getElementById("logoutBtn");
  const navGreeting=document.getElementById("navGreeting");
  const accountSummary=document.getElementById("accountSummary");
  const navPlanBadge=document.getElementById("navPlanBadge");
  const authMessage=document.getElementById("authMessage");
/*@web*/  const freePlanBtn=document.getElementById("freePlanBtn");
  const proPlanBtn=document.getElementById("proPlanBtn");
  const businessPlanBtn=document.getElementById("businessPlanBtn");
  const pricingNotice=document.getElementById("pricingNotice");
  const aiUpgradeBtn=document.getElementById("aiUpgradeBtn");
  const manageBillingBtn=document.getElementById("manageBillingBtn");/*@end-web*//*@ios const freePlanBtn=null,proPlanBtn=null,businessPlanBtn=null,aiUpgradeBtn=null,manageBillingBtn=null; @end-ios*/
  const resetForm=document.getElementById("authResetForm");
  const newPasswordForm=document.getElementById("authNewPasswordForm");
  const sendResetBtn=document.getElementById("sendResetBtn");
  const resetBackBtn=document.getElementById("resetBackBtn");
  const updatePasswordBtn=document.getElementById("updatePasswordBtn");
  const signupResendBtn=document.getElementById("signupResendBtn");
  const authNotice=document.getElementById("authNotice");
  const authMessageActions=document.getElementById("authMessageActions");
  const authTitleEl=document.getElementById("authModalTitle");
  const authIntroEl=document.getElementById("authModalIntro");
  const authTabsEl=authModal?.querySelector(".auth-tabs")||null;
  const loginEmailEl=document.getElementById("loginEmail");
  const loginPasswordEl=document.getElementById("loginPassword");
  const resetEmailEl=document.getElementById("resetEmail");
  const newPasswordEl=document.getElementById("authNewPassword");
  const newPasswordConfirmEl=document.getElementById("authNewPasswordConfirm");

  const appState={
    supabase:null,
    session:null,
    user:null,
    profile:{plan:"guest",fullName:"",subscriptionStatus:"inactive",billingInterval:""},
    usage:{used:0,limit:0,remaining:0,resetDate:""},
    quickScanUsage:{used:0,limit:0,plan:"free"},
    recoveryUsage:{used:0,limit:0},
    history:[],
    accountReady:false,
    recoveryMode:false
  };

  const publicConfig=window.CYBERNET_CONFIG||{};
  const supabaseConfigured=Boolean(
    window.supabase?.createClient&&
    /^https:\/\//.test(String(publicConfig.SUPABASE_URL||""))&&
    String(publicConfig.SUPABASE_ANON_KEY||"").length>20&&
    !String(publicConfig.SUPABASE_URL).includes("YOUR_")&&
    !String(publicConfig.SUPABASE_ANON_KEY).includes("YOUR_")
  );

  /* ─── Sign-in dialog: the message under the form, with optional next steps as buttons ─── */
  let authMessageText="";
  function renderAuthMessageActions(actions=[]){
    if(!authMessageActions)return;
    authMessageActions.replaceChildren(...actions.map(action=>{
      const button=document.createElement("button");
      button.type="button";
      button.className="auth-text-btn cn-auth-action";
      button.textContent=action.label;
      button.addEventListener("click",action.run);
      return button;
    }));
    authMessageActions.hidden=!actions.length;
  }
  /* The message sits under the whole form (on Create Account, under the long terms box), often below the
     visible part of the dialog. It is scrolled into view; when it says what happens next (a success or a
     warning) focus moves to it too, or to its first next-step button, so a filled form and a working
     button do not look as if nothing happened. */
  function revealAuthMessage(moveFocus){
    if(!authMessage)return;
    requestAnimationFrame(()=>{
      if(!authModal?.classList.contains("show")||!authMessage.textContent)return;
      const actionsShown=authMessageActions&&!authMessageActions.hidden;
      const still=window.matchMedia?.("(prefers-reduced-motion: reduce)").matches||document.documentElement.classList.contains("cn-still");
      try{(actionsShown?authMessageActions:authMessage).scrollIntoView({block:"nearest",behavior:still?"auto":"smooth"})}catch{}
      if(!moveFocus)return;
      const first=actionsShown?authMessageActions.querySelector("button"):null;
      if(first){first.focus({preventScroll:true});return}
      authMessage.setAttribute("tabindex","-1");
      authMessage.focus({preventScroll:true});
    });
  }
  /* actions: [{label,run}], e.g. "Sign in instead" after a sign-up for an address that already has an account. */
  function setAuthMessage(message="",tone="",actions=[]){
    if(!authMessage)return;
    authMessageText=message;
    authMessage.textContent=message;
    authMessage.className=`auth-message ${tone}`.trim();
    renderAuthMessageActions(actions);
    // Errors keep focus where it was (the button or field to try again), so Enter never runs a next step by surprise.
    if(message)revealAuthMessage(tone==="success"||tone==="warning");
  }
  /* The legal module writes its own messages here; next steps that belonged to an older message go with it. */
  if(authMessage&&"MutationObserver" in window)new MutationObserver(()=>{if(authMessage.textContent!==authMessageText)renderAuthMessageActions([])}).observe(authMessage,{childList:true,characterData:true,subtree:true});

  /* A notice at the top of the dialog about the link the visitor came back from (tone: info | warn | success).
     #authNotice is a status region that stays in the page; CSS hides it while it is empty. */
  function setAuthNotice(title="",text="",tone="info"){
    if(!authNotice)return;
    if(!title&&!text){authNotice.replaceChildren();authNotice.removeAttribute("data-tone");return}
    authNotice.setAttribute("data-tone",tone);
    const icon=document.createElement("span");
    icon.className="cn-auth-notice-icon";
    icon.setAttribute("aria-hidden","true");
    const body=document.createElement("div");
    if(title){const strong=document.createElement("strong");strong.textContent=title;body.appendChild(strong)}
    if(text){const line=document.createElement("p");line.textContent=text;body.appendChild(line)}
    authNotice.replaceChildren(icon,body);
  }
  function clearAuthNotice(){setAuthNotice("")}

  function authSetupMessage(){
    if(!window.supabase?.createClient)return "The Supabase browser library did not load. Refresh the page and check your internet connection.";
    if(!publicConfig.SUPABASE_URL||!publicConfig.SUPABASE_ANON_KEY)return "Account configuration is missing. Confirm config.js is deployed beside index.html.";
    if(!/^https:\/\/.+\.supabase\.co$/i.test(String(publicConfig.SUPABASE_URL)))return "The Supabase project URL in config.js is not valid.";
    return "The account service could not start. Open /config.js on the live site, confirm the values appear, then hard-refresh.";
  }

  /* ─── Plain-language errors ─── */
  const SUPPORT_CONTACT="support@cybernetai.app";
  /* A request that never got an answer (offline, blocked, timed out) or a server that is down. Returns ""
     for anything else, so a caller falls back to the server's own message:
     friendlyNetworkError(error)||error.message||"…". */
  function friendlyNetworkError(error){
    if(!error)return "";
    const name=String(error.name||"");
    const message=String(error.message||"").toLowerCase();
    const status=Number(error.status)||0;
    if(name==="AbortError"||name==="TimeoutError"||message.includes("signal is aborted")||message.includes("the operation was aborted"))
      return "This is taking longer than usual, so we stopped waiting. Check your connection, then try again in a moment.";
    if(/failed to fetch|load failed|networkerror|network request failed|network error|fetch failed|err_internet_disconnected|err_network/.test(message)||(name==="AuthRetryableFetchError"&&!status)){
      if(typeof navigator!=="undefined"&&navigator.onLine===false)return "You're offline. Check your internet connection, then try again.";
      return "We couldn't reach CyberNet AI. Check your internet connection, then try again.";
    }
    if((status>=500&&status<600&&/^Auth/.test(name))||/\breturned 5\d\d\b/.test(message))
      return "Our service is having a problem right now. Please try again in a minute.";
    return "";
  }

  function authErrorCode(error){return String(error?.code||"").toLowerCase()}
  /* Supabase: "For security purposes, you can only request this after 52 seconds." */
  function authWaitSeconds(error){const match=String(error?.message||"").match(/after (\d+) seconds?/i);return match?Math.min(3600,Number(match[1])||0):0}
  function isUnconfirmedEmailError(error){return authErrorCode(error)==="email_not_confirmed"||/email not confirmed/i.test(String(error?.message||""))}
  const AUTH_FALLBACK={
    login:"We couldn't sign you in just now. Please try again in a moment.",
    signup:"We couldn't create your account just now. Please try again in a moment.",
    reset:"We couldn't send the reset email just now. Please try again in a minute.",
    resend:"We couldn't send the email just now. Please try again in a minute.",
    recovery:"We couldn't save your new password just now. Please try again in a moment.",
/*@web*/    google:"Google sign-in isn't available right now. Please try again, or sign in with your email and password."/*@end-web*/
  };
  /* Supabase Auth errors in plain words, each with a next step. mode: login | signup | reset | resend | recovery | google.
     Unknown errors get a calm message for the mode; the raw text goes to the console only. */
  function friendlyAuthError(error,mode="login"){
    const raw=String(error?.message||"").trim();
    const message=raw.toLowerCase();
    const code=authErrorCode(error);
    const status=Number(error?.status)||0;
    const wait=authWaitSeconds(error);
    if(code==="invalid_credentials"||message.includes("invalid login credentials"))
      return /*@web*/"That email and password don't match an account. Check them and try again. If you used Continue with Google before, choose it again. New to CyberNet AI? Choose Create Account."/*@end-web*//*@ios "That email and password don't match an account. Check them and try again. New to CyberNet AI? Choose Create Account." @end-ios*/;
    if(isUnconfirmedEmailError(error))
      return "Your email isn't confirmed yet. Open the link we emailed you, or choose Resend confirmation email below.";
    if(code==="user_already_exists"||code==="email_exists"||message.includes("user already registered")||message.includes("already been registered"))
      return "An account already exists for this email. Sign in instead, or choose Forgot your password? to reset it.";
    if(code==="same_password"||message.includes("different from the old password"))
      return "That's the password you use now. Choose a different one.";
    if(message.includes("longer than 72"))return "Use 72 characters or fewer.";
    if(code==="weak_password"||message.includes("password should")||message.includes("weak password")||message.includes("known to be weak")||message.includes("pwned")){
      if(/known to be weak|pwned|leak|easy to guess/.test(message))return "That password has shown up in data leaks, so it's easy to guess. Choose a different one.";
      if(message.includes("at least one character"))return "Use a mix of letters, numbers and symbols in your password.";
      return "Use a stronger password with at least 10 characters.";
    }
    if(wait)return `For your security, please wait ${wait} second${wait===1?"":"s"} before asking for another email.`;
    if(code==="over_email_send_rate_limit"||message.includes("email rate limit"))
      return "We've sent several emails in a short time. Please wait a few minutes, then try again.";
    if(code==="over_request_rate_limit"||message.includes("rate limit")||status===429)
      return "Too many attempts in a short time. Wait a few minutes, then try again.";
    if(code==="email_address_invalid"||message.includes("unable to validate email")||message.includes("invalid format")||/email address .* is invalid/.test(message))
      return "That email address doesn't look right. Check it for typos and try again.";
    if(code==="email_address_not_authorized")
      return `We can't send email to that address right now. Use a different email, or contact ${SUPPORT_CONTACT}.`;
    if(code==="provider_disabled"||message.includes("provider is not enabled")||message.includes("unsupported provider"))
      return /*@web*/"Google sign-in is turned off right now. Please sign in with your email and password instead."/*@end-web*//*@ios "This sign-in option is turned off right now. Please sign in with your email and password instead." @end-ios*/;
    if(code==="email_provider_disabled"||message.includes("email logins are disabled"))
      return /*@web*/"Signing in with email is turned off right now. Try Continue with Google, or try again later."/*@end-web*//*@ios "Signing in with email is turned off right now. Please try again later." @end-ios*/;
    if(code==="signup_disabled"||message.includes("signups not allowed"))
      return "New accounts can't be created right now. Please try again later.";
    if(code==="session_not_found"||code==="session_expired"||message.includes("auth session missing")||message.includes("session from session_id"))
      return mode==="recovery"?"Your reset link has timed out. Close this window, choose Forgot your password? and we'll send a new one.":"Your session has ended. Please sign in again.";
    if(code==="otp_expired"||message.includes("token has expired")||message.includes("invalid or has expired"))
      return "This link has expired or was already used. Ask for a new one and try again.";
    if(code==="reauthentication_needed")return "For your security, please sign in again before changing your password.";
    const network=friendlyNetworkError(error);
    if(network)return network;
    if(code==="unexpected_failure"||message.includes("database error")||status>=500)
      return `Our account service had a problem. Please try again in a minute. If it keeps happening, email ${SUPPORT_CONTACT}.`;
    if(raw)console.warn("CyberNet auth error",code||status||"",raw);
    return AUTH_FALLBACK[mode]||AUTH_FALLBACK.login;
  }

  /* ─── Busy and wait states on buttons ─── */
  const buttonLabels=new WeakMap();
  const buttonCooldowns=new WeakMap();
  function rememberLabel(button){if(!buttonLabels.has(button))buttonLabels.set(button,button.innerHTML);return buttonLabels.get(button)}
  function isBusy(button){return button?.getAttribute("aria-busy")==="true"}
  function coolingDown(button){return buttonCooldowns.has(button)}
  /* Disables the button, marks it aria-busy and shows a spinner with `text`. Returns the function that puts
     the button back (call it in finally). A cooldown started meanwhile keeps the button waiting. */
  function setBusy(button,text){
    if(!button)return()=>{};
    rememberLabel(button);
    const hadFocus=document.activeElement===button;
    button.disabled=true;
    button.setAttribute("aria-busy","true");
    button.innerHTML=`<span class="btn-spinner" aria-hidden="true"></span><span>${escapeHTML(text)}</span>`;
    let restored=false;
    return function restore(){
      if(restored)return;
      restored=true;
      button.removeAttribute("aria-busy");
      if(coolingDown(button))return;
      button.innerHTML=buttonLabels.get(button);
      button.disabled=false;
      // A disabled button drops keyboard focus; give it back if nothing else took it.
      if(hadFocus&&(!document.activeElement||document.activeElement===document.body))button.focus({preventScroll:true});
    };
  }
  /* After an email is sent the button waits (Supabase allows about one email a minute) and counts down. */
  function startCooldown(button,seconds,label=left=>`Send again in ${left}s`){
    if(!button||!(seconds>0))return;
    stopCooldown(button);
    rememberLabel(button);
    let left=Math.ceil(seconds);
    button.disabled=true;
    button.textContent=label(left);
    const timer=setInterval(()=>{
      left-=1;
      if(left<=0){stopCooldown(button);return}
      // The text node is edited in place, so the add-on scripts' page-wide observers are not woken every second.
      if(button.childNodes.length===1&&button.firstChild.nodeType===3)button.firstChild.data=label(left);
      else button.textContent=label(left);
    },1000);
    buttonCooldowns.set(button,timer);
  }
  function stopCooldown(button){
    if(!coolingDown(button))return;
    clearInterval(buttonCooldowns.get(button));
    buttonCooldowns.delete(button);
    if(isBusy(button))return;
    button.innerHTML=buttonLabels.get(button);
    button.disabled=false;
  }

  /* ─── Field checks. The forms are novalidate: these inline messages replace the browser's bubbles, and
     nothing invalid is sent to Supabase. ─── */
  const EMAIL_PATTERN=/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)*\.[a-z0-9-]{2,}$/i;
  const MIN_PASSWORD=10,MAX_PASSWORD=72;
  const FIELD_RULES={
    loginEmail:"email",loginPassword:"current-password",
    signupFirstName:"first-name",signupLastName:"last-name",signupEmail:"email",signupPassword:"new-password",
    resetEmail:"email",
    authNewPassword:"new-password",authNewPasswordConfirm:"confirm-password"
  };
  function fieldProblem(field){
    const raw=String(field?.value||"");
    const value=raw.trim();
    switch(FIELD_RULES[field?.id]){
      case "email":
        if(!value)return "Enter your email address.";
        if(value.length>254||!EMAIL_PATTERN.test(value))return "Enter a full email address, like name@example.com.";
        return "";
      case "current-password":return raw?"":"Enter your password.";
      case "first-name":return value?"":"Enter your first name.";
      case "last-name":return value?"":"Enter your last name.";
      case "new-password":
        if(!raw)return field.id==="authNewPassword"?"Enter a new password.":"Choose a password.";
        if(raw.length<MIN_PASSWORD)return `Use at least ${MIN_PASSWORD} characters. This one has ${raw.length}.`;
        if(raw.length>MAX_PASSWORD)return `Use ${MAX_PASSWORD} characters or fewer.`;
        return "";
      case "confirm-password":
        if(!raw)return "Type your new password again.";
        if(newPasswordEl&&raw!==newPasswordEl.value)return "The two passwords don't match. Check them and try again.";
        return "";
      default:return "";
    }
  }
  /* The message goes in the <p id="<field id>Error"> that the field's aria-describedby already names. */
  function setFieldError(field,message=""){
    if(!field)return;
    const box=document.getElementById(`${field.id}Error`);
    if(message)field.setAttribute("aria-invalid","true");else field.removeAttribute("aria-invalid");
    if(box){box.textContent=message;box.hidden=!message}
  }
  function clearFieldErrors(scope){scope?.querySelectorAll("[aria-invalid]").forEach(field=>setFieldError(field,""))}
  /* Checks every field, shows each problem under its field and moves focus to the first one. */
  function fieldsValid(fields){
    let first=null;
    fields.filter(Boolean).forEach(field=>{
      const problem=fieldProblem(field);
      setFieldError(field,problem);
      if(problem&&!first)first=field;
    });
    if(first)first.focus();
    return !first;
  }
  Object.keys(FIELD_RULES).forEach(id=>{
    const field=document.getElementById(id);
    if(!field)return;
    // A field that shows a problem is re-checked as the visitor types, so the message goes once it is fixed.
    field.addEventListener("input",()=>{
      if(field.getAttribute("aria-invalid")==="true")setFieldError(field,fieldProblem(field));
      if(field===newPasswordEl&&newPasswordConfirmEl?.getAttribute("aria-invalid")==="true")setFieldError(newPasswordConfirmEl,fieldProblem(newPasswordConfirmEl));
    });
    // Moving from a filled-in field to the next one in the same form checks it. Empty fields wait for submit.
    field.addEventListener("blur",event=>{
      const next=event.relatedTarget;
      if(!field.value.trim()||!next||!field.form?.contains(next)||next.closest?.(".cn-pw-toggle"))return;
      setFieldError(field,fieldProblem(field));
    });
  });

  /* Show / Hide on password fields. They go back to hidden whenever the dialog changes view or closes. */
  function setPasswordShown(button,show){
    const field=document.getElementById(button.dataset.cnPwToggle);
    if(!field)return;
    field.type=show?"text":"password";
    button.textContent=show?"Hide":"Show";
    button.setAttribute("aria-label",show?"Hide password":"Show password");
  }
  function hidePasswords(scope=authModal){scope?.querySelectorAll("[data-cn-pw-toggle]").forEach(button=>setPasswordShown(button,false))}
  authModal?.querySelectorAll("[data-cn-pw-toggle]").forEach(button=>button.addEventListener("click",()=>{
    setPasswordShown(button,document.getElementById(button.dataset.cnPwToggle)?.type==="password");
  }));

  /* ─── Dialog views: login | signup | reset (ask for a reset link) | recovery (choose a new password) ─── */
  const AUTH_HEADINGS={
    // Owner, 29 Oct 2026: the card itself carries the pitch and invites a free sign-up.
/*@web*/    login:["Register to Start Scanning for Free","Check suspicious links and messages in seconds."], // owner, 6 Nov 2026: direct
    // No sign-in wall (18 Nov 2026): a visitor reaches this tab after a free check, so it says what an account adds
    signup:["Create your free account","Get the full AI explanation of a message, 5 Quick Scans a day, and a Recovery plan if something already went wrong."],/*@end-web*/
    /*@ios login:["Stay secure.","Sign in to get AI explanations and Recovery plans. Check, Scan QR and Share work without an account."], @end-ios*/
    reset:["Reset your password","Enter the email you use for CyberNet AI. We'll send you a link to choose a new password."],
    recovery:["Choose a new password","Pick a new password for your CyberNet AI account. You'll stay signed in on this device."]
  };
  let authView="login";
  let recoveryEmail="";
  function setAuthView(view="login",{keepMessages=false}={}){
    if(!["login","signup","reset","recovery"].includes(view))view="login";
    const tabbed=view==="login"||view==="signup";
    authView=view;
    if(authModal)authModal.dataset.authView=view;
/*@web*/    if(view==="signup"){cnFunnel("signup_open");restoreCodeStep()}else renderCodeStep(false);/*@end-web*/
    authTabs.forEach(tab=>tab.classList.toggle("active",tab.dataset.auth===view));
    if(authTabsEl)authTabsEl.hidden=!tabbed;
    [[loginForm,"login"],[signupForm,"signup"],[resetForm,"reset"],[newPasswordForm,"recovery"]].forEach(([form,name])=>{
      if(!form)return;
      if(name!==view&&form.classList.contains("active-auth-form")){clearFieldErrors(form);hidePasswords(form)}
      form.classList.toggle("active-auth-form",name===view);
    });
    // Google works for both tabs (an existing Google account signs in, a new one is created), so only the
    // divider's wording follows the tab. The reset and new-password steps have no Google button.
/*@web*/    if(googleAuthWrap){
      googleAuthWrap.hidden=!tabbed;
      const divider=document.getElementById("googleAuthDivider");
      if(divider&&tabbed)divider.textContent=authModal?.classList.contains("cn-inapp")?"or continue with Google":view==="signup"?"or sign up with email":"or sign in with email";
    }/*@end-web*/
    const [title,intro]=/*@web*/view==="signup"&&authModal?.classList.contains("cn-code-step")?codeHeadings():/*@end-web*/AUTH_HEADINGS[view]||AUTH_HEADINGS.login;
    if(authTitleEl&&authTitleEl.textContent!==title)authTitleEl.textContent=title;
    const introText=view==="recovery"&&recoveryEmail?`Pick a new password for ${recoveryEmail}. You'll stay signed in on this device.`:intro;
    if(authIntroEl&&authIntroEl.textContent!==introText)authIntroEl.textContent=introText;
    if(!keepMessages){
      setAuthMessage("");
      clearAuthNotice();
      if(resendConfirmBtn&&!coolingDown(resendConfirmBtn))resendConfirmBtn.hidden=true;
    }
  }
  function setAuthTab(mode="login"){setAuthView(mode==="signup"?"signup":"login")}

  /* Moves keyboard focus to the first visible field of a dialog. */
  function focusFirstField(container){
    if(!container)return;
    requestAnimationFrame(()=>{
      const field=[...container.querySelectorAll("input:not([type=hidden]):not([disabled]),textarea:not([disabled]),select:not([disabled])")].find(el=>el.offsetParent!==null&&!el.closest("[hidden]"));
      field?.focus({preventScroll:true});
    });
  }
  function focusField(field){if(field)requestAnimationFrame(()=>field.focus({preventScroll:true}))}
  let authReturnFocus=null;
  /* mode: "login" | "signup" | "reset". */
  function openAuthModal(mode="login"){
    // The choose-a-new-password step stays on screen until it is finished or closed.
    if(authView==="recovery"&&authModal?.classList.contains("show")){focusFirstField(newPasswordForm);return}
    setAuthView(mode==="signup"||mode==="reset"?mode:"login");
    if(!authModal?.classList.contains("show"))authReturnFocus=document.activeElement;
    authModal?.classList.add("show");
    focusFirstField(authModal?.querySelector(".auth-form.active-auth-form"));
/*@web*/    if(authModal?.classList.contains("cn-code-step"))focusField(document.getElementById("authCode"));/*@end-web*/
  }
  function closeAuthModal(){
    if(!authModal?.classList.contains("show"))return;
    authModal.classList.remove("show");
    if(authReturnFocus?.isConnected)authReturnFocus.focus?.({preventScroll:true});
    authReturnFocus=null;
  }
  /* However the dialog closes (Close, Escape, a click outside, a finished sign-in), it starts fresh next time:
     the reset and new-password steps go back to Sign In, and notices, field errors and shown passwords go. */
  let recoveryCloseTimer=0;
  function onAuthModalClosed(){
    clearTimeout(recoveryCloseTimer);
    if(authView==="recovery"){
      // recoveryMode is still on when the step closes before the new password was saved.
      const unsaved=appState.recoveryMode;
      leaveRecoveryMode();
      // After the key or click that closed the step has finished (Escape also hides toasts).
      if(unsaved&&isSignedIn())setTimeout(()=>showAuthToast("Your password wasn't changed. You can choose a new one any time: open Account, then Change password."),0);
    }
    else if(authView==="reset")setAuthView("login");
    clearAuthNotice();
    clearFieldErrors(authModal);
    hidePasswords();
    if(signupResendBtn&&!coolingDown(signupResendBtn))signupResendBtn.hidden=true;
  }
  if(authModal&&"MutationObserver" in window){
    let authModalShown=authModal.classList.contains("show");
    new MutationObserver(()=>{
      const shown=authModal.classList.contains("show");
      if(authModalShown&&!shown)onAuthModalClosed();
      authModalShown=shown;
    }).observe(authModal,{attributes:true,attributeFilter:["class"]});
  }

  /* "Forgot your password?" opens the reset step with the email already typed. */
  function openResetView(email=""){
    const value=String(email||loginEmailEl?.value||"").trim();
    if(resetEmailEl&&value)resetEmailEl.value=value;
    setAuthView("reset");
    focusFirstField(resetForm);
  }

  if(openAuth)openAuth.addEventListener("click",()=>openAuthModal("login"));
  // These links hide with their form, so focus moves on to the new form's first field.
  if(switchToSignupBtn)switchToSignupBtn.addEventListener("click",()=>{setAuthTab("signup");focusFirstField(signupForm)});
  if(switchToLoginBtn)switchToLoginBtn.addEventListener("click",()=>{setAuthTab("login");focusFirstField(loginForm)});
  if(forgotPasswordBtn)forgotPasswordBtn.addEventListener("click",()=>openResetView());
  if(resetBackBtn)resetBackBtn.addEventListener("click",()=>{
    if(loginEmailEl&&!loginEmailEl.value.trim()&&resetEmailEl?.value.trim())loginEmailEl.value=resetEmailEl.value.trim();
    setAuthView("login");
    focusFirstField(loginForm);
  });
  if(closeAuth&&authModal)closeAuth.addEventListener("click",closeAuthModal);
  // A tap outside the dialog closes it, except on the choose-a-new-password step: one stray tap would lose it.
  // That step closes with its close button or Escape.
  if(authModal)authModal.addEventListener("click",event=>{if(event.target===authModal&&authView!=="recovery")closeAuthModal()});
  authTabs.forEach(tab=>tab.addEventListener("click",()=>setAuthTab(tab.dataset.auth)));

  /* ─── A short confirmation at the bottom of the screen. It has no buttons: it goes by itself after a few
     seconds, or on a click or Escape. ─── */
  let authToastTimer=0;
  function hideAuthToast(){
    clearTimeout(authToastTimer);
    const toast=document.getElementById("cnAuthToast");
    if(!toast||!toast.classList.contains("is-shown"))return;
    toast.classList.remove("is-shown");
    setTimeout(()=>{if(!toast.classList.contains("is-shown"))toast.replaceChildren()},400);
  }
  function showAuthToast(message){
    if(!message)return;
    let toast=document.getElementById("cnAuthToast");
    if(!toast){
      toast=document.createElement("div");
      toast.id="cnAuthToast";
      toast.className="cn-toast";
      toast.setAttribute("role","status");
      toast.addEventListener("click",hideAuthToast);
      document.body.appendChild(toast);
    }
    clearTimeout(authToastTimer);
    toast.classList.add("is-shown");
    // The words go in one frame after the region shows, so screen readers announce them.
    requestAnimationFrame(()=>{
      const icon=document.createElement("span");
      icon.className="cn-toast-icon";
      icon.setAttribute("aria-hidden","true");
      const text=document.createElement("span");
      text.textContent=message;
      toast.replaceChildren(icon,text);
    });
    authToastTimer=setTimeout(hideAuthToast,6500);
  }
  document.addEventListener("keydown",event=>{if(event.key==="Escape")hideAuthToast()});

  /* ─── Choose a new password. The link in the reset email signs the visitor in, then lands here. ─── */
  function enterRecoveryMode(session){
    appState.recoveryMode=true;
    if(authView==="recovery"&&authModal?.classList.contains("show"))return;
    recoveryEmail=String(session?.user?.email||appState.user?.email||"");
    const username=document.getElementById("authRecoveryUsername");
    if(username)username.value=recoveryEmail;
    if(updatePasswordBtn&&!isBusy(updatePasswordBtn))updatePasswordBtn.disabled=false;
    setAuthView("recovery");
    if(!authModal?.classList.contains("show")){authReturnFocus=document.activeElement;authModal?.classList.add("show")}
    focusFirstField(newPasswordForm);
  }
  /* Account, then Change password: the choose-a-new-password step for the signed-in account. updateUser({password})
     works for any signed-in session, so no email is needed. Returns false when nobody is signed in. */
  function openPasswordChange(){
    if(!isSignedIn()||!appState.supabase)return false;
    enterRecoveryMode(appState.session);
    return true;
  }
  function leaveRecoveryMode(){
    appState.recoveryMode=false;
    recoveryEmail="";
    [newPasswordEl,newPasswordConfirmEl].forEach(field=>{if(field){field.value="";setFieldError(field,"")}});
    hidePasswords(newPasswordForm);
    if(updatePasswordBtn&&!isBusy(updatePasswordBtn))updatePasswordBtn.disabled=false;
    if(authView==="recovery")setAuthView("login");
    cleanAuthReturnUrl({dropReset:true});
  }

  /* ─── Returning from a Supabase link ─── */
  /* Removes what Supabase added to the address (error fields, the #hash, and ?reset=1 when asked), keeping
     the path and every other parameter (an invite ?token=, campaign tags). Tokens are only dropped once the
     client has read them (dropTokens). */
  function cleanAuthReturnUrl({dropReset=false,dropTokens=false}={}){
    try{
      const url=new URL(window.location.href);
      ["error","error_code","error_description","error_uri","sb"].forEach(key=>url.searchParams.delete(key));
      if(dropReset)url.searchParams.delete("reset");
      const hash=new URLSearchParams(url.hash.replace(/^#/,""));
      const errorHash=["error","error_code","error_description"].some(key=>hash.has(key));
      const tokenHash=["access_token","refresh_token","type"].some(key=>hash.has(key));
      if(errorHash||(dropTokens&&tokenHash))url.hash="";
      const next=`${url.pathname}${url.search}${url.hash}`;
      if(next!==`${window.location.pathname}${window.location.search}${window.location.hash}`||window.location.href.endsWith("#"))history.replaceState(history.state,"",next);
    }catch{}
  }
  /* What to tell someone who came back with an error. view: the dialog step that offers the next step. */
  function describeAuthReturnError(ret){
    const code=String(ret.errorCode||"").toLowerCase();
    const description=String(ret.errorDescription||"").toLowerCase();
    const expired=["otp_expired","flow_state_expired","flow_state_not_found"].includes(code)||/expired|already (been )?used/.test(description);
    if(expired&&ret.reset)return{kind:"link-expired",view:"reset",tone:"warn",
      title:"This link has expired or was already used",
      text:"Reset links work once and only for a limited time. Enter your email and we'll send a new one.",
      signedIn:"That reset link has expired or was already used. You're still signed in."};
    if(expired)return{kind:"link-expired",view:"login",tone:"warn",resend:true,
      title:"This link has expired or was already used",
      text:"Email links work once and only for a limited time. If you've already confirmed your email, just sign in. If not, enter your email below and choose Resend confirmation email.",
      signedIn:"That email link has expired or was already used. You're still signed in."};
/*@web*/    if(code==="provider_disabled"||/provider is not enabled|unsupported provider/.test(description))return{kind:"error",view:"login",tone:"info",
      title:"Google sign-in isn't available right now",
      text:"Please sign in with your email and password instead."};/*@end-web*//*@ios if(code==="provider_disabled"||/provider is not enabled|unsupported provider/.test(description))return{kind:"error",view:"login",tone:"info",title:"This sign-in option isn't available right now",text:"Please sign in with your email and password instead."}; @end-ios*/
    if(code==="signup_disabled"||/signups? not allowed/.test(description))return{kind:"error",view:"login",tone:"info",
      title:"New accounts can't be created right now",
      text:"Please try again later. If you already have an account, you can sign in below."};
/*@web*/    if(String(ret.error||"").toLowerCase()==="access_denied")return{kind:"sign-in-cancelled",view:"login",tone:"info",
      title:"Google sign-in was cancelled",
      text:"You're not signed in. You can choose Continue with Google again, or sign in with your email and password."};/*@end-web*//*@ios if(String(ret.error||"").toLowerCase()==="access_denied")return{kind:"sign-in-cancelled",view:"login",tone:"info",title:"Sign-in was cancelled",text:"You're not signed in. You can try again, or sign in with your email and password."}; @end-ios*/
    return{kind:"error",view:"login",tone:"warn",
      title:"Sign-in didn't finish",
      text:`Something went wrong on the way back to CyberNet AI. Please try again. If it keeps happening, email ${SUPPORT_CONTACT}.`};
  }
  /* Other scripts (onboarding, analytics) can follow these returns without reading the address themselves. */
  function announceAuthReturn(kind){try{window.dispatchEvent(new CustomEvent("cybernet:auth-return",{detail:{kind}}))}catch{}}
  function showAuthReturnNotice(view,notice,{resend=false}={}){
    openAuthModal(view);
    if(resend&&resendConfirmBtn)resendConfirmBtn.hidden=false;
    requestAnimationFrame(()=>setAuthNotice(notice.title,notice.text,notice.tone));
  }
  const authReturnError=Boolean(CYBERNET_AUTH_RETURN.error||CYBERNET_AUTH_RETURN.errorCode||CYBERNET_AUTH_RETURN.errorDescription);
  let authReturnHandled=false;
  /* Runs once, when the client has finished reading the address (session: the session it found, or null). */
  function handleAuthReturn(session){
    if(authReturnHandled)return;
    authReturnHandled=true;
    const ret=CYBERNET_AUTH_RETURN;
    const signedIn=Boolean(session?.user);
    if(authReturnError){
      const notice=describeAuthReturnError(ret);
      announceAuthReturn(notice.kind);
      if(signedIn){showAuthToast(notice.signedIn||notice.title);return}
      showAuthReturnNotice(notice.view,notice,{resend:notice.resend});
      return;
    }
    if(ret.type==="recovery"||(ret.reset&&!ret.type)){
      cleanAuthReturnUrl({dropTokens:true});
      if(signedIn){enterRecoveryMode(session);announceAuthReturn("password-recovery");return}
      appState.recoveryMode=false;
      cleanAuthReturnUrl({dropReset:true});
      // A reset link whose sign-in did not work: offer a new link.
      if(ret.type==="recovery"){
        announceAuthReturn("link-expired");
        showAuthReturnNotice("reset",describeAuthReturnError({errorCode:"otp_expired",reset:true}));
      }
      return;
    }
    if(ret.hasSession){
      cleanAuthReturnUrl({dropTokens:true});
      if(ret.type==="signup"||ret.type==="email_change"){
        if(signedIn){
          showAuthToast(ret.type==="signup"?"Email confirmed. You're signed in.":"Your new email address is confirmed.");
          announceAuthReturn("email-confirmed");
        }else{
          announceAuthReturn("link-expired");
          const notice=describeAuthReturnError({errorCode:"otp_expired"});
          showAuthReturnNotice(notice.view,notice,{resend:true});
        }
      }
    }
/*@web*/    else if(!signedIn&&!authModal?.classList.contains("show")&&pendingCodeEmail(3600000))openAuthModal("signup");/*@end-web*/
  }
  /* An error from Supabase is cleared from the address before the client starts, so the client never acts on
     it (it would sign this device out) and any session already here is kept. */
  if(authReturnError)cleanAuthReturnUrl({dropReset:true});
  if(CYBERNET_AUTH_RETURN.type==="recovery"&&CYBERNET_AUTH_RETURN.hasSession&&!authReturnError)appState.recoveryMode=true;

  function firstName(value=""){
    const raw=String(value||"").trim().split(/\s+/)[0]||"User";
    return raw.charAt(0).toUpperCase()+raw.slice(1);
  }

  function planTier(){
    const plan=appState.profile?.plan;
/*@web*/    return plan==="business"?"business":plan==="pro"?"pro":"free";/*@end-web*//*@ios return plan?"app":"app"; @end-ios*/
  }
  function isPro(){return planTier()!=="free"}
  function isBusiness(){return planTier()==="business"}
  function isSignedIn(){return Boolean(appState.session?.access_token)}
/*@web*/
  /* ─── Limit dialog (owner, 25 Nov 2026). Website only: the app builds its own, and this region is
     deleted from the app bundle. It opens once, right after a run is refused because a daily limit or a
     Recovery update cooldown is reached (a 429, or the AI pre-check when nothing is left). The inline
     messages stay as they are. Close (X), Escape, the backdrop and the secondary button all close it.
     Plans: Free -> Upgrade to Pro (the pricing page, as data-upgrade-now), Pro -> See Business plans,
     Business -> the countdown and OK. Numbers: AI 3/15/50 (reset 00:00 UTC), Recovery cases 1/3/20
     (reset 12:00 Asia/Dubai), Recovery updates 6h/2h/1h apart, Quick Scan 5 a day on Free (00:00 UTC). ─── */
  /*cn-limit-math*/
  const CN_PLAN_LIMITS={free:{ai:3,cases:1,gapHours:6,quickscan:5},pro:{ai:15,cases:3,gapHours:2},business:{ai:50,cases:20,gapHours:1,quickscan:100}};
  function cnNextUtcMidnight(now){const d=new Date(now);return Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()+1)}
  function cnNextDubaiNoon(now){const d=new Date(now);let t=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate(),8);if(t<=now)t+=86400000;return t}
  function cnWaitText(ms){const m=Math.ceil(Math.max(0,ms)/60000);if(m<=0)return "";if(m<60)return `${m}m`;const h=Math.floor(m/60),r=m%60;return r?`${h}h ${r}m`:`${h}h`}
  /*end-cn-limit-math*/
  let cnLimitOpen=null;
  function cnLimitResetAt(kind,usage){
    const now=Date.now();
    if(kind==="cooldown"){const s=Number(usage?.cooldownSecondsRemaining)||0;return now+Math.max(60,s)*1000}
    const given=kind==="ai"?usage?.resetDate:kind==="quickscan"?null:usage?.resetAt;
    const at=given?new Date(given).getTime():NaN;
    if(Number.isFinite(at)&&at>now)return at;
    return kind==="cases"||kind==="update"?cnNextDubaiNoon(now):cnNextUtcMidnight(now);
  }
  function cnLimitClock(at){
    const d=new Date(at),today=new Date();
    const time=d.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});
    if(d.toDateString()===today.toDateString())return `today at ${time}`;
    const tomorrow=new Date(today.getFullYear(),today.getMonth(),today.getDate()+1);
    return d.toDateString()===tomorrow.toDateString()?`tomorrow at ${time}`:`${d.toLocaleDateString([],{weekday:"long"})} at ${time}`;
  }
  function cnLimitCopy(kind,tier,usage){
    const L=CN_PLAN_LIMITS[tier]||CN_PLAN_LIMITS.free;
    const n=Number(usage?.limit);const lim=Number.isFinite(n)&&n>0&&n<1000?n:null;
    const who=tier==="business"?"Your team's Business plan includes":tier==="pro"?"Pro includes":"The Free plan includes";
    const plural=(count,one,many)=>`${count} ${count===1?one:many}`;
    if(kind==="ai")return{title:"You've used today's AI explanations",line:`${who} ${plural(lim||L.ai,"AI explanation","AI explanations")} a day.`,wait:"Resets in"};
    if(kind==="cases")return{title:"You've used today's Recovery cases",line:`${who} ${plural(lim||L.cases,"Recovery case","Recovery cases")} a day.`,wait:"Resets in"};
    if(kind==="update")return{title:"You've used today's Recovery update",line:tier==="free"?`${who} 1 Recovery update a day, sent at least ${L.gapHours} hours apart.`:`On ${tier==="business"?"Business":"Pro"}, Recovery updates can be sent ${L.gapHours===1?"1 hour":`${L.gapHours} hours`} apart.`,wait:"Resets in"};
    if(kind==="quickscan")return{title:"You've used today's Quick Scans",line:`${who} ${plural(lim||L.quickscan||5,"Quick Scan","Quick Scans")} a day.`,wait:"Resets in"};
    return{title:"Your next Recovery update isn't ready yet",line:`On ${tier==="business"?"Business":tier==="pro"?"Pro":"the Free plan"}, Recovery updates can be sent ${L.gapHours===1?"1 hour":`${L.gapHours} hours`} apart.`,wait:"Ready in",cooldown:true};
  }
  function cnLimitOffer(kind,tier){
    if(tier==="free"){
      const text=kind==="quickscan"?"Pro lifts the daily Quick Scan limit, and gives you 15 AI explanations and 3 Recovery cases a day."
        :"Pro gives you 15 AI explanations and 3 Recovery cases a day, with Recovery updates 2 hours apart.";
      return{text,primary:"Upgrade to Pro",secondary:"Not now",go:"pro"};
    }
    if(tier==="pro"){
      const text=kind==="cooldown"?"Business sends Recovery updates 1 hour apart, with 50 AI explanations and 20 Recovery cases a day for your team."
        :"Business gives your team 50 AI explanations and 20 Recovery cases a day, with seats for 5 or more people.";
      return{text,primary:"See Business plans",secondary:"Close",go:"business"};
    }
    return{text:"",primary:"OK",secondary:"",go:""};
  }
  function closeLimitDialog(restoreFocus=true){
    const s=cnLimitOpen;if(!s)return;cnLimitOpen=null;
    clearInterval(s.timer);document.removeEventListener("visibilitychange",s.tick);document.removeEventListener("keydown",s.onKey,true);
    s.modal.remove();document.body.style.overflow=s.overflow;
    if(restoreFocus&&s.trigger&&document.contains(s.trigger)){try{s.trigger.focus({preventScroll:true})}catch{}}
  }
  function showLimitDialog({kind="ai",usage=null}={}){
    if(cnLimitOpen)closeLimitDialog(false);
    const tier=(isSignedIn()&&planTier())||(usage?.plan==="business"||usage?.plan==="pro"?usage.plan:"free");
    const copy=cnLimitCopy(kind,tier,usage),offer=cnLimitOffer(kind,tier),resetAt=cnLimitResetAt(kind,usage);
    const modal=document.createElement("div");
    modal.className="modal cn-limit-modal show";modal.id="cnLimitModal";
    modal.innerHTML=`<div class="modal-card cn-limit-card glass" role="dialog" aria-modal="true" aria-labelledby="cnLimitTitle" aria-describedby="cnLimitLine cnLimitWhen">
      <button class="close-modal" type="button" aria-label="Close" data-limit-close>&times;</button>
      <span class="cn-limit-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/></svg></span>
      <h2 id="cnLimitTitle" class="cn-limit-title">${escapeHTML(copy.title)}</h2>
      <p id="cnLimitLine" class="cn-limit-line">${escapeHTML(copy.line)}</p>
      <div class="cn-limit-reset"><span class="cn-limit-wait" data-limit-wait></span><span id="cnLimitWhen" class="cn-limit-when" data-limit-when></span></div>
      ${offer.text?`<p class="cn-limit-offer">${escapeHTML(offer.text)}</p>`:""}
      <div class="cn-limit-actions">
        <button type="button" class="primary-btn full cn-limit-primary" data-limit-primary>${escapeHTML(offer.primary)}</button>
        ${offer.secondary?`<button type="button" class="cn-limit-secondary" data-limit-close>${escapeHTML(offer.secondary)}</button>`:""}
      </div>
    </div>`;
    const waitEl=modal.querySelector("[data-limit-wait]"),whenEl=modal.querySelector("[data-limit-when]");
    const tick=()=>{
      const left=resetAt-Date.now(),wait=cnWaitText(left);
      if(!wait){waitEl.textContent=copy.cooldown?"Ready now":"Available again";whenEl.textContent=copy.cooldown?"You can send your next update.":"You can try again now.";return}
      waitEl.textContent=`${copy.wait} ${wait}`;const clock=cnLimitClock(resetAt);whenEl.textContent=copy.cooldown?`Ready ${clock}`:clock.charAt(0).toUpperCase()+clock.slice(1);
    };
    tick();
    // Esc and the Tab trap listen on the document while the dialog is open, so they still work after a click
    // on the card's text moves focus to the page body.
    const onKey=event=>{
      if(cnLimitOpen!==state)return;
      if(event.key==="Escape"){event.preventDefault();event.stopPropagation();closeLimitDialog();return}
      if(event.key!=="Tab")return;
      const items=[...modal.querySelectorAll("button")].filter(b=>!b.disabled&&b.offsetParent!==null);
      if(!items.length)return;
      const first=items[0],last=items[items.length-1];
      if(!modal.contains(document.activeElement)){event.preventDefault();(event.shiftKey?last:first).focus()}
      else if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
    };
    const state={modal,tick,onKey,timer:setInterval(tick,30000),overflow:document.body.style.overflow,trigger:document.activeElement};
    cnLimitOpen=state;
    document.addEventListener("visibilitychange",tick);
    document.addEventListener("keydown",onKey,true);
    modal.addEventListener("click",event=>{
      if(event.target===modal||event.target.closest("[data-limit-close]")){closeLimitDialog();return}
      if(!event.target.closest("[data-limit-primary]"))return;
      if(!offer.go){closeLimitDialog();return}
      closeLimitDialog(false);
      track("limit_dialog_upgrade",{kind,plan:tier});
      switchPage("pricing");
      if(offer.go==="business")setTimeout(()=>{
        const card=document.querySelector(".business-price-card");if(!card)return;
        let calm=false;try{calm=matchMedia("(prefers-reduced-motion: reduce)").matches}catch{}
        card.scrollIntoView({block:"center",behavior:calm?"auto":"smooth"});
        const btn=document.getElementById("businessPlanBtn");if(btn){try{btn.focus({preventScroll:true})}catch{}}
      },450);
    });
    document.body.appendChild(modal);
    document.body.style.overflow="hidden";
    track("limit_dialog_shown",{kind,plan:tier});
    try{modal.querySelector("[data-limit-primary]").focus({preventScroll:true})}catch{}
  }
  window.CN_showLimitDialog=showLimitDialog;
/*@end-web*/

  // A Business team member's activity is shown to their team owner; they agree
  // to that when they accept the invite. Quick Scan runs on this device, so its
  // result has to be sent up for the owner's log. Nothing is sent for anyone
  // else, and the owner's own activity is never reported.
  function isLoggedTeamMember(){return Boolean(appState.profile?.isTeamMember)&&appState.profile?.teamRole!=="owner"}
  function reportTeamActivity(payload){
    if(!isSignedIn()||!isLoggedTeamMember())return;
    /*@ios if(payload?.kind==="quick_scan")return; @end-ios*/
    try{fetch("/api/team-activity",{method:"POST",headers:authHeaders({"Content-Type":"application/json"}),body:JSON.stringify(payload),keepalive:true}).catch(()=>{})}catch{}
  }
  function quickScanLogResult(result,extra={}){
    return{score:result.score,scamType:result.scamType,confidence:result.confidence,reasons:(result.reasons||[]).slice(0,14),advice:(result.advice||[]).slice(0,12),counterEvidence:(result.counterEvidence||[]).slice(0,10),links:(result.links||[]).slice(0,4).map(link=>({url:link.url,score:link.result?.score,label:link.result?.scamType})),...extra};
  }

  function authHeaders(extra={}){
    return appState.session?.access_token?{...extra,Authorization:`Bearer ${appState.session.access_token}`}:{...extra};
  }

/*@web*/  function showPricingNotice(message,tone=""){
    if(!pricingNotice)return;
    pricingNotice.textContent=message;
    pricingNotice.className=`pricing-notice glass show ${tone}`.trim();
  }/*@end-web*/

  function renderProHistory(){
    const list=document.getElementById("proHistoryList");
    const label=document.getElementById("historyPlanLabel");
    if(!list)return;
    if(!isSignedIn()){
      if(label)label.textContent="Sign in required";
/*@web*/      list.innerHTML="<p>Sign in to view your plan and AI access.</p>";/*@end-web*//*@ios list.innerHTML="<p>Sign in to see your saved explanations.</p>"; @end-ios*/
      return;
    }
/*@web*/    if(!isPro()){
      if(label)label.textContent="Pro feature";
      list.innerHTML="<p>Upgrade to Pro to save and revisit your AI scan history.</p>";
      return;
    }/*@end-web*/
    if(label)label.textContent="Saved securely";
    if(!appState.history.length){
      list.innerHTML="<p>Your completed analyses will appear here.</p>";
      return;
    }
    list.innerHTML=appState.history.slice(0,8).map(item=>{
      const type=escapeHTML(String(item.analysis_type||"analysis").toUpperCase());
      const title=escapeHTML(item.threat_type||item.verdict||"Security analysis");
      const date=new Date(item.created_at).toLocaleString();
      return `<div class="history-entry"><strong>${type} · ${title}</strong><span>${Math.round(Number(item.score)||0)}/100 · ${escapeHTML(date)}</span></div>`;
    }).join("");
  }

/*@web*/  function updatePlanBenefits(){
    const list=document.getElementById("aiBenefitList");
    if(!list)return;
    if(isBusiness()){
      list.innerHTML=`
        <div><span>✓</span> Shared team pool of AI analyses (50, 90, or 160 per day by team size)</div>
        <div><span>✓</span> Detailed risk scoring and explanations</div>
        <div><span>✓</span> Saved scan history</div>
        <div><span>✓</span> Downloadable security reports</div>`;
      return;
    }
    if(isPro()){
      list.innerHTML=`
        <div><span>✓</span> 15 advanced AI analyses per day</div>
        <div><span>✓</span> Detailed risk scoring and explanations</div>
        <div><span>✓</span> Saved scan history</div>
        <div><span>✓</span> Downloadable security reports</div>`;
    }else{
      list.innerHTML=`
        <div><span>✓</span> Accurate Text, Link &amp; Image analysis</div>
        <div><span>✓</span> Basic threat explanations</div>
        <div class="benefit-locked"><span>×</span> Saved scan history</div>
        <div class="benefit-locked"><span>×</span> Downloadable reports</div>`;
    }
  }

  function updateAccountUI(){
    const signedIn=isSignedIn();
    const pro=isPro();
    const plan=signedIn?(pro?"pro":"free"):"guest";
    document.body.dataset.plan=plan;

    if(accountSummary)accountSummary.hidden=!signedIn;
    if(openAuth){openAuth.hidden=signedIn;}
    const authCheckingSkeleton=document.getElementById("authCheckingSkeleton");
    if(authCheckingSkeleton)authCheckingSkeleton.hidden=true;
    if(navGreeting)navGreeting.textContent=signedIn?`Hi ${firstName(appState.profile.fullName||appState.user?.user_metadata?.full_name||appState.user?.email)}`:"";

    const cyberTextBtnEl=document.getElementById("cyberTextBtn");
    const cyberLinkBtnEl=document.getElementById("cyberLinkBtn");
    const cyberUploadHeading=document.querySelector("#cyberDropZone h3");
    const chatSendBtnEl=document.getElementById("chatSendBtn");
    const recoveryStartBtnEl=document.getElementById("recoveryStartBtn");
    /* One label whether or not the visitor is signed in (owner, 28 Oct 2026). Signed out, a tap opens
       the sign-in card, and the sign-in gate (63-gate.css) asks for an account before anything else. */
    if(cyberTextBtnEl)cyberTextBtnEl.textContent="Start the analysis";
    if(cyberLinkBtnEl)cyberLinkBtnEl.textContent="Start the analysis";
    if(cyberUploadHeading)cyberUploadHeading.textContent="Drag & Drop Your Image Here";
    if(chatSendBtnEl){
      chatSendBtnEl.innerHTML="➤";
      chatSendBtnEl.classList.remove("send-btn-wide");
    }
    if(recoveryStartBtnEl&&!recoveryStartBtnEl.disabled)recoveryStartBtnEl.textContent="Start Recovery";

    const badgeText=isBusiness()?"BUSINESS":pro?"PRO":"FREE";
    [navPlanBadge,document.getElementById("aiPlanBadge")].forEach(badge=>{
      if(!badge)return;
      badge.textContent=badgeText;
      badge.className=`plan-badge ${isBusiness()?"plan-badge-business":pro?"plan-badge-pro":"plan-badge-free"}`;
    });

    const used=Number(appState.usage.used)||0;
    const limit=Number(appState.usage.limit)||(signedIn?(pro?15:3):3);
    const remaining=Math.max(0,Number.isFinite(appState.usage.remaining)?Number(appState.usage.remaining):limit-used);
    
    // Quick Scan's own usage meter (separate limit from Analysis AI)
    const qsUsed=Number(appState.quickScanUsage?.used)||0;
    const qsServerLimit=Number(appState.quickScanUsage?.limit);
    const qsHasServerLimit=Number.isFinite(qsServerLimit)&&qsServerLimit>0;
    const qsUnlimited=qsHasServerLimit?qsServerLimit>=99999:(appState.isAdmin||(pro&&!isBusiness()));
    const qsFallbackLimit=qsHasServerLimit?qsServerLimit:(isBusiness()?100:5);
    const qsUsageText=document.getElementById("quickScanUsageText");
    const qsUsageBar=document.getElementById("quickScanUsageBar");
    const qsUsageReset=document.getElementById("quickScanUsageReset");
    /* Signed out (18 Nov 2026): the meter shows the 3 free checks without an account (cn-guest-scans, the same
       count checkQuickScanQuota keeps), not the Free plan's 5 a day, which needs an account. */
    let qsGuestUsed=0;try{qsGuestUsed=Math.min(3,Number(localStorage.getItem("cn-guest-scans"))||0)}catch{}
    const qsUsageLabel=document.querySelector("#quickScanUsageCard .usage-meter-labels span");
    if(qsUsageLabel)qsUsageLabel.textContent=signedIn?"Daily Quick Scans":"Free checks without an account";
    if(qsUsageText)qsUsageText.textContent=!signedIn?`${qsGuestUsed} / 3`:qsUnlimited?`${qsUsed} / Unlimited`:`${qsUsed} / ${qsFallbackLimit}`;
    if(qsUsageBar)qsUsageBar.style.width=`${!signedIn?Math.round(qsGuestUsed/3*100):signedIn&&!qsUnlimited?Math.min(100,(qsUsed/qsFallbackLimit)*100):0}%`;
    if(qsUsageReset)qsUsageReset.textContent=!signedIn?"A free account adds 5 a day":qsUnlimited?"Unlimited":"Resets daily";

    // Recovery Mode's own usage meter (separate limit, separate reset time)
    const recUsed=Number(appState.recoveryUsage?.used)||0;
    const recServerLimit=Number(appState.recoveryUsage?.limit);
    const recHasServerLimit=Number.isFinite(recServerLimit)&&recServerLimit>0;
    const recUnlimited=recHasServerLimit?recServerLimit>=99999:appState.isAdmin;
    const recLimit=recHasServerLimit?recServerLimit:(appState.isAdmin?999999:isBusiness()?20:pro?3:1);
    const recUsageText=document.getElementById("recoveryUsageCaseText");
    const recUsageBar=document.getElementById("recoveryUsageCaseBar");
    if(recUsageText)recUsageText.textContent=!signedIn?`— / ${recLimit}`:recUnlimited?`${recUsed} / Unlimited`:`${recUsed} / ${recLimit}`;
    if(recUsageBar)recUsageBar.style.width=`${signedIn&&!recUnlimited?Math.min(100,(recUsed/recLimit)*100):0}%`;

    const aiPlanTitle=document.getElementById("aiPlanTitle");
    const aiPlanDescription=document.getElementById("aiPlanDescription");
    const aiUsageText=document.getElementById("aiUsageText");
    const aiUsageBar=document.getElementById("aiUsageBar");
    const aiUsageReset=document.getElementById("aiUsageReset");
    const aiConnPill=document.getElementById("aiConnPill");
    const aiReqLeft=document.getElementById("aiReqLeft");
    const aiApiStatus=document.getElementById("aiApiStatus");

    if(aiPlanTitle)aiPlanTitle.textContent=isBusiness()?"Analysis AI Business":pro?"Analysis AI Pro":"Analysis AI Free";
    if(aiPlanDescription)aiPlanDescription.textContent=!signedIn?"Sign in to activate 3 accurate AI analyses per day across text, links, and images.":pro?"Top-level Analysis AI protection with advanced analysis, history, and reports.":"Accurate everyday AI protection with 3 shared analyses per day.";
    if(aiUsageText)aiUsageText.textContent=signedIn?`${used} / ${limit}`:`0 / 3`;
    if(aiUsageBar)aiUsageBar.style.width=`${signedIn?Math.min(100,(used/Math.max(1,limit))*100):0}%`;
    if(aiUsageReset)aiUsageReset.textContent=appState.usage.resetDate?`Resets ${new Date(appState.usage.resetDate).toLocaleDateString()}`:"Resets daily";

    const analysisAiHeaderUsageText=document.getElementById("analysisAiHeaderUsageText");
    const analysisAiHeaderUsageBar=document.getElementById("analysisAiHeaderUsageBar");
    const analysisAiHeaderUsageReset=document.getElementById("analysisAiHeaderUsageReset");
    if(analysisAiHeaderUsageText)analysisAiHeaderUsageText.textContent=signedIn?`${used} / ${limit}`:`— / 3`;
    if(analysisAiHeaderUsageBar)analysisAiHeaderUsageBar.style.width=`${signedIn?Math.min(100,(used/Math.max(1,limit))*100):0}%`;
    if(analysisAiHeaderUsageReset)analysisAiHeaderUsageReset.textContent=appState.usage.resetDate?`Resets ${new Date(appState.usage.resetDate).toLocaleDateString()}`:"Resets daily";
    if(aiConnPill){
      aiConnPill.textContent=!signedIn?"Signed out":isBusiness()?"Business active":pro?"Pro active":"Free active";
      aiConnPill.className=`status-pill ${signedIn?"status-pill-safe":"status-pill-warn"}`;
    }
    if(aiReqLeft)aiReqLeft.textContent=signedIn?String(remaining):"—";
    if(aiApiStatus){
      if(!supabaseConfigured)aiApiStatus.innerHTML=`<span class="warning">${escapeHTML(authSetupMessage())}</span>`;
      else if(!signedIn)aiApiStatus.innerHTML='<span class="warning">Sign in or create a free account before running AI analysis.</span>';
      else if(remaining<=0)aiApiStatus.innerHTML=`<span class="warning">Daily limit reached. ${isBusiness()?"Your team's daily analyses reset tomorrow.":pro?"Your 15 analyses reset tomorrow.":"Upgrade to Pro for 15 analyses per day."}</span>`;
      else aiApiStatus.innerHTML=`<span class="safe">✓ ${remaining} secure AI ${remaining===1?"analysis":"analyses"} remaining today.</span>`;
    }

    if(aiUpgradeBtn){aiUpgradeBtn.hidden=pro;aiUpgradeBtn.textContent=signedIn?"Upgrade to Pro":"View Pro Plan"}
    if(manageBillingBtn)manageBillingBtn.hidden=!pro;
    /* Exactly one pricing card says "Current Plan": Business includes Pro, so it is never shown as Pro. */
    const tier=planTier();
    if(freePlanBtn){freePlanBtn.textContent=!signedIn?"Start Free":tier==="free"?"Current Plan":`Included with ${tier==="business"?"Business":"Pro"}`;freePlanBtn.disabled=signedIn}
    if(proPlanBtn){proPlanBtn.textContent=tier==="pro"?"Current Plan":tier==="business"?"Included with Business":"Upgrade to Pro";proPlanBtn.disabled=tier!=="free"}
    if(businessPlanBtn){businessPlanBtn.textContent=tier==="business"?"Current Plan":"Upgrade to Business";businessPlanBtn.disabled=tier==="business"}

    updatePlanBenefits();
    renderProHistory();
  }/*@end-web*//*@ios 
  // App tier (BUILD-PLAN 8.2): every feature the app shows is open to every signed-in account; only
  // the daily counts the server sends differ. No plan names, badges or buttons.
  function aiResetText(){
    const at=appState.usage?.resetDate?new Date(appState.usage.resetDate):null;
    if(!at||Number.isNaN(at.getTime()))return "They reset tomorrow.";
    return `They reset at ${at.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}.`;
  }
  function updateAccountUI(){
    const signedIn=isSignedIn();
    document.body.dataset.plan=signedIn?"app":"guest";
    if(accountSummary)accountSummary.hidden=!signedIn;
    if(openAuth){openAuth.hidden=signedIn;}
    const authCheckingSkeleton=document.getElementById("authCheckingSkeleton");
    if(authCheckingSkeleton)authCheckingSkeleton.hidden=true;
    if(navGreeting)navGreeting.textContent=signedIn?`Hi ${firstName(appState.profile.fullName||appState.user?.user_metadata?.full_name||appState.user?.email)}`:"";
    if(navPlanBadge)navPlanBadge.hidden=true;
    const text=(id,value)=>{const el=document.getElementById(id);if(el&&el.textContent!==value)el.textContent=value};
    const bar=(id,pct)=>{const el=document.getElementById(id);if(el)el.style.width=`${Math.max(0,Math.min(100,pct||0))}%`};
    text("cyberTextBtn","Start the analysis");
    text("cyberLinkBtn","Start the analysis");
    const chatSendBtnEl=document.getElementById("chatSendBtn");
    if(chatSendBtnEl){chatSendBtnEl.innerHTML="➤";chatSendBtnEl.classList.remove("send-btn-wide")}
    const recoveryStartBtnEl=document.getElementById("recoveryStartBtn");
    if(recoveryStartBtnEl&&!recoveryStartBtnEl.disabled)recoveryStartBtnEl.textContent="Start Recovery";
    const used=Number(appState.usage.used)||0;
    // The counters show what the server sent (it already applies the account's plan); until it has answered they show a dash.
    const limit=Number(appState.usage.limit)||0;
    const remaining=Math.max(0,Number.isFinite(appState.usage.remaining)?Number(appState.usage.remaining):limit-used);
    const hasLimit=signedIn&&limit>0;
    ["aiUsage","analysisAiHeaderUsage"].forEach(prefix=>{
      text(prefix+"Text",hasLimit?`${used} / ${limit}`:"— / —");
      bar(prefix+"Bar",hasLimit?(used/Math.max(1,limit))*100:0);
      text(prefix+"Reset",signedIn?aiResetText():"Resets daily");
    });
    const recUsed=Number(appState.recoveryUsage?.used)||0;
    const recLimit=Number(appState.recoveryUsage?.limit)||0;
    text("recoveryUsageCaseText",signedIn&&recLimit>0?`${recUsed} / ${recLimit}`:"— / —");
    bar("recoveryUsageCaseBar",signedIn&&recLimit>0?(recUsed/recLimit)*100:0);
    const status=document.getElementById("aiApiStatus");
    if(status){
      if(!supabaseConfigured)status.innerHTML=`<span class="warning">${escapeHTML(authSetupMessage())}</span>`;
      else if(!signedIn)status.innerHTML='<span class="warning">Sign in to get AI explanations.</span>';
      else if(!limit)status.innerHTML="";
      else if(remaining<=0)status.innerHTML=`<span class="warning">You've used today's AI explanations. ${escapeHTML(aiResetText())}</span>`;
      else status.innerHTML=`<span class="safe">${remaining} of ${limit} AI ${limit===1?"explanation":"explanations"} left today.</span>`;
    }
    renderProHistory();
    try{window.dispatchEvent(new CustomEvent("cybernet:account-ui",{detail:{signedIn}}))}catch{}
  }
 @end-ios*/

  // One request per access token at a time (getSession, INITIAL_SESSION and
  // the service check all ask on load). A response for a token that is no
  // longer current (sign-out, user switch, token refresh) is dropped: the call
  // made for the newer token owns the state.
  let accountStatusInflight=null,accountStatusToken=null,accountStatusRetried=false;
  async function refreshAccountStatus(){
    if(!isSignedIn()){
      appState.accountUserId=null;
      appState.isAdmin=false;
      appState.profile={plan:"guest",fullName:"",subscriptionStatus:"inactive",billingInterval:""};
      appState.usage={used:0,limit:0,remaining:0,resetDate:""};
      appState.history=[];
      appState.accountReady=true;
      updateAccountUI();
      return null;
    }
    const token=appState.session?.access_token;
    if(accountStatusInflight&&accountStatusToken===token)return accountStatusInflight;
    accountStatusToken=token;
    const request=(async()=>{
    try{
      const response=await fetch("/api/account-status?includeHistory=1",{headers:authHeaders({Accept:"application/json"}),cache:"no-store"});
      const data=await response.json().catch(()=>({}));
      if(appState.session?.access_token!==token)return appState;
      if(!response.ok)throw new Error(data.error||"Account status is unavailable.");
      appState.isAdmin=Boolean(data.isAdmin);
      appState.profile={
        plan:data.profile?.plan||"free",
        fullName:data.profile?.fullName||appState.user?.user_metadata?.full_name||"",
        subscriptionStatus:data.profile?.subscriptionStatus||"inactive",
        billingInterval:data.profile?.billingInterval||"",
        isTeamMember:Boolean(data.profile?.isTeamMember),
        teamRole:data.profile?.teamRole||null
      };
      appState.usage={
        used:Number(data.usage?.used)||0,
        limit:Number(data.usage?.limit)||/*@web*/5/*@end-web*//*@ios 0 @end-ios*/,
        remaining:Number(data.usage?.remaining),
        resetDate:data.usage?.resetDate||""
      };
      appState.history=Array.isArray(data.history)?data.history:[];
      appState.accountUserId=appState.user?.id||null;
      appState.accountStatusError=false;
      accountStatusRetried=false;
    }catch(error){
      if(appState.session?.access_token!==token)return appState;
      /* A failed refresh (timeout, cold start, 5xx) keeps this user's last good plan instead of showing Free. */
      if(appState.accountReady&&appState.accountUserId&&appState.accountUserId===appState.user?.id){console.warn(error);return appState}
      appState.isAdmin=false;
      appState.profile={plan:"free",fullName:appState.user?.user_metadata?.full_name||"",subscriptionStatus:"inactive",billingInterval:""};
      appState.usage={used:0,limit:/*@web*/5/*@end-web*//*@ios 0 @end-ios*/,remaining:/*@web*/5/*@end-web*//*@ios 0 @end-ios*/,resetDate:""};
      appState.history=[];
      appState.accountStatusError=true;
      console.warn(error);
      if(!accountStatusRetried){accountStatusRetried=true;setTimeout(()=>{if(isSignedIn())refreshAccountStatus()},3000)}
    }
    appState.accountReady=true;
    updateAccountUI();
    return appState;
    })();
    accountStatusInflight=request;
    try{return await request}finally{if(accountStatusInflight===request)accountStatusInflight=null}
  }

  /* Sign-up source: user_metadata.signup_source {s,m,c,k,r,d} on every new account, so sign-ups can be counted per
     platform and per ad. Website: the first-touch cn-src kept by the head snippet in index.html (#cnSrcCapture).
     iPhone app: always s "ios_app" (the app has no landing address and no cn-src). */
/*@web*/  function signupSource(){
    try{
      const raw=JSON.parse(localStorage.getItem("cn-src")||"null");
      if(!raw||typeof raw!=="object")return null;
      const t=v=>String(v||"").trim().slice(0,60);
      return{s:t(raw.s),m:t(raw.m),c:t(raw.c),k:t(raw.k),r:t(raw.r),d:t(raw.d)};
    }catch{return null}
  }/*@end-web*//*@ios
  function signupSource(){return{s:"ios_app",m:"",c:"",k:"",r:"",d:new Date().toISOString().slice(0,10)}} @end-ios*/
  /* Google, Sign in with Apple (app) and a late email confirmation create or finish the account without signUp's data:
     add the source once, on a first sign-in (account under 15 minutes old) that has none yet. Device clocks run
     behind the server's, so created_at up to 5 minutes "in the future" still counts. supabase-js answers a failed
     update with {error} (it does not throw): it is tried again 5 seconds later (at most 3 tries per page). A website
     visitor without cn-src (storage blocked) gets the empty, direct source rather than none. */
  let signupSourceTagged="",signupSourceTries=0;
  function tagNewAccount(user){
    if(!user||!appState.supabase||signupSourceTagged===user.id||signupSourceTries>=3)return;
    const meta=user.user_metadata||{};
    if(meta.signup_source)return;
    const age=Date.now()-Date.parse(user.created_at||"");
    if(!(age>-5*60*1000&&age<15*60*1000))return;
    const source=signupSource()||{s:"",m:"",c:"",k:"",r:"",d:new Date().toISOString().slice(0,10)};
    signupSourceTagged=user.id;
    signupSourceTries++;
    const retry=()=>{
      if(signupSourceTagged!==user.id)return;
      signupSourceTagged="";
      setTimeout(()=>{try{if(appState.user?.id===user.id)tagNewAccount(appState.user)}catch{}},5000);
    };
    appState.supabase.auth.updateUser({data:{signup_source:source}}).then(res=>{if(!res||res.error)retry()},retry);
  }
/*@web*/  /* Funnel counts (netlify/functions/funnel.mjs, 18 Nov 2026): one anonymous +1 per step and per browser
     session (sessionStorage cn-fun-<step>), sent without cookies, so the owner can see visit -> check ->
     sign-up. Only the step and a short source label leave the browser: utm_source, or the platform of the
     click id (tiktok, meta, google), else referral or direct, from the first-touch cn-src. */
  function funnelSource(){
    const src=signupSource();
    if(!src)return"direct";
    const clean=v=>String(v||"").toLowerCase().replace(/[^a-z0-9_-]/g,"").slice(0,40);
    return clean(src.s)||({ttclid:"tiktok",fbclid:"meta",gclid:"google"})[src.k]||(src.r?"referral":"direct");
  }
  function cnFunnel(step){
    try{
      const key=`cn-fun-${step}`;
      if(sessionStorage.getItem(key))return;
      sessionStorage.setItem(key,"1");
    }catch{return}
    try{
      const body=JSON.stringify({event:step,source:funnelSource()});
      if(navigator.sendBeacon&&navigator.sendBeacon("/api/funnel",new Blob([body],{type:"text/plain;charset=UTF-8"})))return;
      fetch("/api/funnel",{method:"POST",body,keepalive:true,credentials:"same-origin",headers:{"Content-Type":"text/plain;charset=UTF-8"}}).catch(()=>{});
    }catch{}
  }
  /* GA4 events (public/cybernet-consent.js): window.cnTrack does nothing until the visitor accepts analytics. */
  function track(name,params){try{if(typeof window.cnTrack==="function")window.cnTrack(name,params||{})}catch{}}
  cnFunnel("land");
  /* A new account's first sign-in (account under 30 minutes old, once per browser): the sign-up has
     finished, by the 6-digit code, the email link or Google. An older account coming back from Google
     counts as a login. */
  let accountNoted="";
  function noteAccount(user){
    if(!user||accountNoted===user.id)return;
    accountNoted=user.id;
    const age=Date.now()-Date.parse(user.created_at||"");
    const method=String(user.app_metadata?.provider||"email").slice(0,20);
    if(age>=0&&age<30*60*1000){
      let seen=false;try{seen=localStorage.getItem("cn-fun-signed-up")==="1";localStorage.setItem("cn-fun-signed-up","1")}catch{}
      if(seen)return;
      cnFunnel("signup_confirmed");
      track("sign_up",{method,signup_source:funnelSource()});
    }else if(CYBERNET_AUTH_RETURN.hasSession&&method==="google"){
      track("login",{method});
    }
  }/*@end-web*/
  async function syncSession(session){
    appState.session=session||null;
    appState.user=session?.user||null;
    try{tagNewAccount(appState.user)}catch{}
/*@web*/    try{if(appState.user)codeStepSignedIn()}catch{}/*@end-web*/
/*@web*/    try{noteAccount(appState.user)}catch{}
    // signed out (a stale saved session, or a sign-out): a guest again, with whatever free checks are left
    if(!appState.user){try{localStorage.setItem("cn-guest","1")}catch{}}/*@end-web*/
    await refreshAccountStatus();
    /* Lets the Recovery case list and the legal-acceptance recorder follow sign-in and sign-out. */
    try{window.dispatchEvent(new CustomEvent("cybernet:session",{detail:{userId:appState.user?.id||null}}))}catch{}
  }

  if(supabaseConfigured){
    try{
      appState.supabase=window.supabase.createClient(publicConfig.SUPABASE_URL,publicConfig.SUPABASE_ANON_KEY,{
/*@web*/        auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}/*@end-web*//*@ios auth:{storage:window.CNSecureStorage||undefined,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false} @end-ios*/
      });
    }catch(error){
      console.warn("CyberNet: the account service could not start",error);
      appState.supabase=null;
    }
  }
  if(appState.supabase){
    /* getSession waits until the client has read the address, so the return (if any) is handled after it. */
    appState.supabase.auth.getSession()
      .then(({data})=>{syncSession(data.session);handleAuthReturn(data.session)})
      .catch(()=>{syncSession(null);handleAuthReturn(null)});
    /* Failsafe: if the session check never answers, the Sign In button still appears. */
    setTimeout(()=>{if(openAuth&&openAuth.hidden&&!isSignedIn()){openAuth.hidden=false;const skeleton=document.getElementById("authCheckingSkeleton");if(skeleton)skeleton.hidden=true}},5000);
    appState.supabase.auth.onAuthStateChange((event,session)=>{
      if(event==="PASSWORD_RECOVERY")enterRecoveryMode(session);
      if(event==="SIGNED_OUT"){try{resetChatState()}catch{}}
      setTimeout(()=>syncSession(session),0);
    });
  }else{
    updateAccountUI();
    if(authReturnError)handleAuthReturn(null);
  }

  /* Signing up or using Google from an invite link comes back to that invite, not the home page. */
  function inviteReturnUrl(){const token=new URLSearchParams(window.location.search).get("token")||"";return window.location.pathname.replace(/\/+$/,"")==="/accept-invite"&&/^[a-f0-9]{64}$/.test(token)?`${window.location.origin}/accept-invite?token=${encodeURIComponent(token)}`:""}
/*@web*/  const googleAuthBtn=document.getElementById("googleAuthBtn");
  let googleBusyDone=null,googleBusyTimer=0;
  function endGoogleBusy(){clearTimeout(googleBusyTimer);if(googleBusyDone){googleBusyDone();googleBusyDone=null}}
  /* Coming back from Google with the browser's Back button restores the page from cache with the button still busy. */
  window.addEventListener("pageshow",event=>{if(event.persisted)endGoogleBusy()});
  /* In-app browsers (Instagram, TikTok, LinkedIn, Facebook, Messenger, Snapchat) often cannot complete Google
     sign-in: Google blocks it there. Email comes first in these browsers (18 Nov 2026): the Google button and
     its note move under the email forms, behind an "or continue with Google" divider. Google stays available.
     "; wv)" is any Android app's built-in WebView (the ad network's landing views among them), where Google
     refuses sign-in outright (disallowed_useragent). */
  const inAppBrowser=/FBAN|FBAV|FB_IAB|Instagram|musical_ly|BytedanceWebview|TikTok|LinkedInApp|Snapchat|; wv\)/i.test(navigator.userAgent||"");
  if(googleAuthBtn&&inAppBrowser){
    const note=document.createElement("p");
    note.className="auth-inapp-note";
    note.textContent="Inside an app’s built-in browser (TikTok, Instagram, LinkedIn and others), Google sign-in may not open. Use email sign-in, or open cybernetai.app in Safari or Chrome.";
    googleAuthBtn.insertAdjacentElement("afterend",note);
    const wrap=document.getElementById("googleAuthWrap"),divider=wrap?.querySelector(".auth-divider");
    const after=document.getElementById("authCodeBox")||document.getElementById("authNewPasswordForm");
    if(wrap&&after){
      after.insertAdjacentElement("afterend",wrap);
      if(divider)wrap.insertBefore(divider,wrap.firstChild);
      wrap.classList.add("is-secondary");
      authModal?.classList.add("cn-inapp");
      const label=document.getElementById("googleAuthDivider");
      if(label)label.textContent="or continue with Google";
    }
  }
  if(googleAuthBtn)googleAuthBtn.addEventListener("click",async()=>{
    if(!appState.supabase){setAuthMessage(authSetupMessage(),"error");return}
    if(isBusy(googleAuthBtn))return;
    setAuthMessage("");
    googleBusyDone=setBusy(googleAuthBtn,"Opening Google…");
    // The page normally leaves for Google. If it never does (an in-app browser can block it), the button comes back.
    googleBusyTimer=setTimeout(endGoogleBusy,15000);
    try{
      const{error}=await appState.supabase.auth.signInWithOAuth({
        provider:"google",
        options:{redirectTo:inviteReturnUrl()||window.location.origin}
      });
      if(error)throw error;
    }catch(error){
      setAuthMessage(friendlyAuthError(error,"google"),"error");
      endGoogleBusy();
    }
  });/*@end-web*/

  /* Enter in any field submits its form: the forms have a submit button, so the old Enter-key handlers are gone. */
  if(loginForm)loginForm.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy(loginBtn))return;
    if(!appState.supabase){setAuthMessage(authSetupMessage(),"error");return}
    setAuthMessage("");
    if(!fieldsValid([loginEmailEl,loginPasswordEl]))return;
    const email=loginEmailEl.value.trim();
    const password=loginPasswordEl.value;
    const done=setBusy(loginBtn,"Signing in…");
    try{
      const {error}=await appState.supabase.auth.signInWithPassword({email,password});
      if(error)throw error;
      if(resendConfirmBtn)resendConfirmBtn.hidden=true;
      hidePasswords(loginForm);
/*@web*/      track("login",{method:"email"});/*@end-web*/
      setAuthMessage("You're signed in.","success");
      closeAuthModal();
    }catch(error){
/*@web*/      // Not confirmed yet: the code from the confirmation email can be typed right here.
      if(isUnconfirmedEmailError(error)){openCodeStepFor(email.toLowerCase(),password,"Your email isn't confirmed yet. Enter the 6-digit code from the email we sent you, or choose Send a new code.");return}/*@end-web*/
      // A wrong password, or an account that only ever used Google: offer Google as the next step.
      const wrongCredentials=authErrorCode(error)==="invalid_credentials"||/invalid login credentials/i.test(String(error?.message||""));
      setAuthMessage(friendlyAuthError(error,"login"),"error"/*@web*/,wrongCredentials&&googleAuthBtn?[{label:"Continue with Google",run:()=>googleAuthBtn.click()}]:[]/*@end-web*/);
      if(resendConfirmBtn&&!coolingDown(resendConfirmBtn))resendConfirmBtn.hidden=!isUnconfirmedEmailError(error);
    }finally{done()}
  });

  /* Sends the sign-up confirmation email again, then makes the button wait a minute. */
  async function sendConfirmationEmail(email,button){
    if(!appState.supabase){setAuthMessage(authSetupMessage(),"error");return}
    if(!email||isBusy(button)||coolingDown(button))return;
    const done=setBusy(button,"Sending…");
    const waitLabel=left=>`Resend available in ${left}s`;
    try{
      const returnUrl=inviteReturnUrl();
      const{error}=await appState.supabase.auth.resend(/*@web*/returnUrl?{type:"signup",email,options:{emailRedirectTo:returnUrl}}:{type:"signup",email}/*@end-web*//*@ios {type:"signup",email,options:{emailRedirectTo:"https://cybernetai.app/app/confirmed.html"}} @end-ios*/);
      if(error)throw error;
      clearAuthNotice();
      setAuthMessage(/*@web*/`We sent a new email to ${email} with a new code and link. Use the newest one. It can take a minute to arrive, so check your spam folder too.`/*@end-web*//*@ios `We sent a new confirmation link to ${email}. It can take a minute to arrive, so check your spam folder too.` @end-ios*/,"success");
      startCooldown(button,60,waitLabel);
/*@web*/      return true;/*@end-web*/
    }catch(error){
      setAuthMessage(friendlyAuthError(error,"resend"),"error");
      const wait=authWaitSeconds(error);
      if(wait)startCooldown(button,wait,waitLabel);
    }finally{done()}
  }
  if(resendConfirmBtn)resendConfirmBtn.addEventListener("click",()=>{
    setAuthMessage("");
    if(!fieldsValid([loginEmailEl]))return;
    sendConfirmationEmail(loginEmailEl.value.trim().toLowerCase(),resendConfirmBtn)/*@web*/.then(ok=>{
      // the new email carries a code: show the field to type it into
      if(ok)openCodeStepFor(loginEmailEl.value.trim().toLowerCase(),loginPasswordEl?.value||"");
    }).catch(()=>{})/*@end-web*/;
  });

  function signupFields(){return ["signupFirstName","signupLastName","signupEmail","signupPassword"].map(id=>document.getElementById(id)).filter(Boolean)}
  /* Fields first, then the terms box. The legal module checks the terms on a click of Create Free Account (a
     capture listener on document). This one runs before it (capture on window), so an incomplete form shows
     its field errors instead of opening the Terms. Pressing Enter in a field clicks the button too. */
  window.addEventListener("click",event=>{
    if(!signupBtn||!event.target?.closest?.("#signupBtn")||isBusy(signupBtn))return;
    const fields=signupFields();
    if(fields.every(field=>!fieldProblem(field)))return;
    event.preventDefault();
    event.stopImmediatePropagation();
    setAuthMessage("");
    fieldsValid(fields);
  },true);
  let lastSignupEmail="";
  if(signupForm)signupForm.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy(signupBtn))return;
    if(!appState.supabase){setAuthMessage(authSetupMessage(),"error");return}
    setAuthMessage("");
    if(!fieldsValid(signupFields()))return;
    const first=document.getElementById("signupFirstName").value.trim();
    const last=document.getElementById("signupLastName").value.trim();
    const fullName=`${first} ${last}`.trim();
    const email=document.getElementById("signupEmail").value.trim().toLowerCase();
    const password=document.getElementById("signupPassword").value;
    const done=setBusy(signupBtn,"Creating your account…");
/*@web*/    cnFunnel("signup_submit");/*@end-web*/
    try{
      const {data,error}=await appState.supabase.auth.signUp({
        email,password,
        options:{
          data:{full_name:fullName,first_name:first,last_name:last,...(signupSource()?{signup_source:signupSource()}:{})},
          /*@web*/emailRedirectTo:inviteReturnUrl()||`${window.location.origin}/`/*@end-web*//*@ios emailRedirectTo:"https://cybernetai.app/app/confirmed.html" @end-ios*/
        }
      });
      if(error)throw error;
      // For an address that already has an account, Supabase answers with no identities and sends no email.
      if(data?.user&&Array.isArray(data.user.identities)&&data.user.identities.length===0){
        hidePasswords(signupForm);
        setAuthMessage(/*@web*/`There's already a CyberNet AI account for ${email}. Sign in instead, or reset your password if you've forgotten it. If you used Continue with Google before, choose it again.`/*@end-web*//*@ios `There's already a CyberNet AI account for ${email}. Sign in instead, or reset your password if you've forgotten it.` @end-ios*/,"warning",[
          {label:"Sign in instead",run:()=>{if(loginEmailEl)loginEmailEl.value=email;setAuthView("login");focusField(loginPasswordEl)}},
          {label:"Reset my password",run:()=>openResetView(email)},
          /*@web*/{label:"Continue with Google",run:()=>googleAuthBtn?.click()}/*@end-web*/
        ]);
        return;
      }
      if(data?.session){
        setAuthMessage("Your free account is ready.","success");
        closeAuthModal();
        showAuthToast("Your free account is ready. You're signed in.");
        return;
      }
      lastSignupEmail=email;
      hidePasswords(signupForm);
/*@web*/      setAuthMessage("If the email isn't in your inbox in a minute or two, check your spam folder.");
      codePassword=password;
      startCooldown(document.getElementById("authCodeResendBtn"),60,left=>`Resend available in ${left}s`);
      showCodeStep(email);/*@end-web*//*@ios setAuthMessage(`Almost done. We sent a confirmation link to ${email}. Open it, then come back to the app and tap I've confirmed, sign me in. If it isn't in your inbox in a minute or two, check your spam folder.`,"success",[{label:"I've confirmed, sign me in",run:async()=>{const{error}=await appState.supabase.auth.signInWithPassword({email,password});if(error){setAuthMessage(friendlyAuthError(error,"login"),"error");return}setAuthMessage("You're signed in.","success");closeAuthModal();showAuthToast("Email confirmed. You're signed in.")}}]); @end-ios*/
      if(signupResendBtn){signupResendBtn.hidden=false;startCooldown(signupResendBtn,60,left=>`Resend available in ${left}s`)}
    }catch(error){/*@web*/
      // The same address again inside Supabase's one-email-a-minute limit: the code already sent still works.
      if(authWaitSeconds(error)&&email===lastSignupEmail){
        codePassword=password;
        showCodeStep(email);
        setAuthMessage(`We already sent a code to ${email}. Enter it above. You can ask for a new one in about a minute.`);
        return;
      }
      /*@end-web*/setAuthMessage(friendlyAuthError(error,"signup"),"error")}
    finally{done()}
  });
  if(signupResendBtn)signupResendBtn.addEventListener("click",()=>{
    const email=lastSignupEmail||document.getElementById("signupEmail")?.value.trim().toLowerCase()||"";
    setAuthMessage("");
    sendConfirmationEmail(email,signupResendBtn);
  });
/*@web*/  /* Sign-up by code (18 Nov 2026): a confirmation link opens in another browser when the visitor signed up
     inside the TikTok, Instagram or Facebook app, so they never came back signed in. The confirmation email
     also carries {{ .Token }}, a 6-digit code (Supabase > Authentication > Email Templates > Confirm signup);
     typed here, supabase.auth.verifyOtp({email, token, type:"email"}) confirms the account and signs this
     browser in. The link keeps working. type "email" is the type Supabase's docs use for a sign-up code
     (supabase-js also accepts "signup"). The code length is the project's Email OTP length (6 by default),
     so 6 to 10 digits are accepted. */
  var codeEmail=codeEmail||"";
  /* Final fixes (18 Nov 2026). The address waiting for its code is also kept in sessionStorage
     (cn-code-email, this tab only, never the password), so the step survives a reload, a closed card and a
     look at the Sign In tab. It ends when the code is accepted, when the visitor chooses Use a different
     email, or when a session appears (the link was opened in another tab). codePassword is the password
     typed a moment ago, in memory only: if the code is refused because the link was opened first (the
     account is then already confirmed), one sign-in with it finishes the step. */
  var codePassword=codePassword||"";
  function savePendingCode(email){try{if(email)sessionStorage.setItem("cn-code-email",JSON.stringify({email,at:Date.now()}));else sessionStorage.removeItem("cn-code-email")}catch{}}
  function pendingCodeEmail(maxAge){
    try{
      const saved=JSON.parse(sessionStorage.getItem("cn-code-email")||"null");
      if(saved&&typeof saved.email==="string"&&/^[^\s@]+@[^\s@]+$/.test(saved.email)&&Date.now()-Number(saved.at)<(maxAge||86400000))return saved.email;
    }catch{}
    return "";
  }
  /* Shows or hides the step without touching which address is waiting. */
  function renderCodeStep(show){
    const box=document.getElementById("authCodeBox"),form=document.getElementById("authSignupForm");
    if(!box)return;
    const on=Boolean(show&&codeEmail);
    box.hidden=!on;
    if(form)form.hidden=on;
    // the code step is the only thing on the card: no Google button, no "check a message first" offer (63-gate.css)
    document.getElementById("authModal")?.classList.toggle("cn-code-step",on);
    if(authView==="signup"){
      const [title,intro]=on?codeHeadings():AUTH_HEADINGS.signup;
      if(authTitleEl&&authTitleEl.textContent!==title)authTitleEl.textContent=title;
      if(authIntroEl&&authIntroEl.textContent!==intro)authIntroEl.textContent=intro;
    }
    const resend=document.getElementById("signupResendBtn");
    if(resend&&on)resend.hidden=true;
  }
  /* The Sign Up tab opens on the code step while an address is still waiting for its code. */
  function restoreCodeStep(){
    if(!codeEmail&&!isSignedIn())codeEmail=pendingCodeEmail();
    if(codeEmail&&isSignedIn())codeEmail="";
    renderCodeStep(true);
  }
  /* From the Sign In tab: an address that still needs its code. */
  function openCodeStepFor(email,password,message){
    setAuthView("signup",{keepMessages:true});
    if(resendConfirmBtn&&!coolingDown(resendConfirmBtn))resendConfirmBtn.hidden=true;
    codePassword=password||"";
    showCodeStep(email);
    if(message)setAuthMessage(message,"error");
  }
  function codeStepDone(toast){
    showCodeStep("");
    if(signupForm){signupForm.reset();hidePasswords(signupForm)}
    if(loginForm)hidePasswords(loginForm);
    setAuthMessage("Your free account is ready.","success");
    closeAuthModal();
    showAuthToast(toast);
  }
  /* A session appeared while a code was pending (the email link, opened in another tab of this browser). */
  function codeStepSignedIn(){
    if(!codeEmail&&!pendingCodeEmail())return;
    const onStep=Boolean(authModal?.classList.contains("cn-code-step")&&authModal.classList.contains("show"));
    if(onStep)codeStepDone("Email confirmed. You're signed in.");else showCodeStep("");
  }
  /* The link in the email confirms the account too. If it was opened first, the code is used up but the
     password typed a moment ago signs this browser in. Quiet: any failure leaves the step as it was. */
  async function signInAfterLink(){
    if(!codeEmail||!codePassword||!appState.supabase)return false;
    try{
      const{data,error}=await appState.supabase.auth.signInWithPassword({email:codeEmail,password:codePassword});
      return !error&&Boolean(data?.session);
    }catch{return false}
  }
  function isCodeRefused(error){return authErrorCode(error)==="otp_expired"||/expired|invalid|not found|otp/.test(String(error?.message||"").toLowerCase())}
  function offerSignInInstead(){
    const email=codeEmail;
    setAuthMessage("Already opened the link in the email? Then your account is confirmed: choose Sign in instead.","",[
      {label:"Sign in instead",run:()=>{if(loginEmailEl&&email)loginEmailEl.value=email;setAuthView("login");focusField(loginPasswordEl)}}
    ]);
  }
  /* The code step's own heading (design pass, 18 Nov 2026): the card says what happened and where the code
     went, above the field, instead of repeating the sign-up pitch with the address in a line under the button. */
  function codeHeadings(){return ["Check your email",`We sent a 6-digit code to ${codeEmail}.`]}
  /* An address starts the step for it (and remembers it); "" ends the step and forgets the address. */
  function showCodeStep(email){
    if(!document.getElementById("authCodeBox"))return;
    codeEmail=email||"";
    savePendingCode(codeEmail);
    if(!codeEmail)codePassword="";
    renderCodeStep(authView==="signup");
    const field=document.getElementById("authCode");
    if(field){field.value="";setFieldError(field,"")}
    if(codeEmail&&field)focusField(field);
  }
  function codeProblem(value){
    if(!value)return "Enter the code from the email.";
    if(!/^\d{6,10}$/.test(value))return "The code is the 6 numbers in the email. Check it and try again.";
    return "";
  }
  function friendlyCodeError(error){
    if(isCodeRefused(error))
      return "That code doesn't match, or it has expired. Check the newest email from CyberNet AI, or choose Send a new code.";
    return friendlyAuthError(error,"login");
  }
  const authCodeForm=document.getElementById("authCodeForm"),authCodeBtn=document.getElementById("authCodeBtn");
  const authCodeResendBtn=document.getElementById("authCodeResendBtn"),authCodeBackBtn=document.getElementById("authCodeBackBtn");
  const authCodeEl=document.getElementById("authCode");
  if(authCodeEl)authCodeEl.addEventListener("input",()=>{
    const digits=authCodeEl.value.replace(/\D/g,"").slice(0,10);
    if(digits!==authCodeEl.value)authCodeEl.value=digits;
    if(authCodeEl.getAttribute("aria-invalid")==="true")setFieldError(authCodeEl,codeProblem(digits));
  });
  if(authCodeForm)authCodeForm.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy(authCodeBtn))return;
    if(!appState.supabase){setAuthMessage(authSetupMessage(),"error");return}
    const token=String(authCodeEl?.value||"").replace(/\D/g,"");
    const problem=codeProblem(token);
    setFieldError(authCodeEl,problem);
    if(problem){authCodeEl?.focus();return}
    if(!codeEmail){showCodeStep("");return}
    setAuthMessage("");
    const done=setBusy(authCodeBtn,"Checking the code…");
    try{
      const{data,error}=await appState.supabase.auth.verifyOtp({email:codeEmail,token,type:"email"});
      if(error)throw error;
      if(!data?.session)throw Object.assign(new Error("Token has expired or is invalid"),{code:"otp_expired"});
      codeStepDone("Email confirmed. Your free account is ready and you're signed in.");
    }catch(error){
      // The link was opened first (in another browser, or by a mail scanner): the account is confirmed already.
      if(isCodeRefused(error)&&await signInAfterLink()){codeStepDone("Email confirmed. Your free account is ready and you're signed in.");return}
      setFieldError(authCodeEl,friendlyCodeError(error));
      if(isCodeRefused(error))offerSignInInstead();
      authCodeEl?.focus();
    }finally{done()}
  });
  if(authCodeResendBtn)authCodeResendBtn.addEventListener("click",async()=>{
    if(isBusy(authCodeResendBtn)||coolingDown(authCodeResendBtn)||!codeEmail)return;
    setAuthMessage("");
    // Already confirmed by the link: no new email would come, so sign in instead of sending one.
    if(codePassword){
      const done=setBusy(authCodeResendBtn,"Sending…");
      let signedIn=false;
      try{signedIn=await signInAfterLink()}finally{done()}
      if(signedIn){codeStepDone("Email confirmed. Your free account is ready and you're signed in.");return}
    }
    if(await sendConfirmationEmail(codeEmail,authCodeResendBtn))
      setAuthMessage(`We sent a new code to ${codeEmail}. Use the newest email. If nothing arrives and you already opened the link in an earlier email, your account is confirmed: choose Sign in instead.`,"success",[
        {label:"Sign in instead",run:()=>{const email=codeEmail;if(loginEmailEl&&email)loginEmailEl.value=email;setAuthView("login");focusField(loginPasswordEl)}}
      ]);
  });
  if(authCodeBackBtn)authCodeBackBtn.addEventListener("click",()=>{
    showCodeStep("");
    setAuthMessage("");
    focusFirstField(signupForm);
  });/*@end-web*/

  /* Reset step. The answer is the same whether or not an account exists, so this never tells anyone which
     emails have accounts. */
  if(resetForm)resetForm.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy(sendResetBtn)||coolingDown(sendResetBtn))return;
    if(!appState.supabase){setAuthMessage(authSetupMessage(),"error");return}
    setAuthMessage("");
    if(!fieldsValid([resetEmailEl]))return;
    const email=resetEmailEl.value.trim();
    const done=setBusy(sendResetBtn,"Sending link…");
    try{
      const {error}=await appState.supabase.auth.resetPasswordForEmail(email,/*@web*/{redirectTo:`${window.location.origin}/?reset=1`}/*@end-web*//*@ios {redirectTo:"https://cybernetai.app/app/reset.html"} @end-ios*/);
      if(error)throw error;
      clearAuthNotice();
      setAuthMessage(`If an account exists for ${email}, a reset link is on its way. It can take a minute to arrive, so check your spam folder too. The link works once.`,"success");
      startCooldown(sendResetBtn,60);
    }catch(error){
      setAuthMessage(friendlyAuthError(error,"reset"),"error");
      const wait=authWaitSeconds(error);
      if(wait)startCooldown(sendResetBtn,wait);
    }finally{done()}
  });

  /* New-password step: saves the password for the session the reset link opened. */
  if(newPasswordForm)newPasswordForm.addEventListener("submit",async event=>{
    event.preventDefault();
    if(isBusy(updatePasswordBtn)||updatePasswordBtn?.disabled)return;
    if(!appState.supabase){setAuthMessage(authSetupMessage(),"error");return}
    setAuthMessage("");
    if(!fieldsValid([newPasswordEl,newPasswordConfirmEl]))return;
    const password=newPasswordEl.value;
    const done=setBusy(updatePasswordBtn,"Saving new password…");
    let saved=false;
    try{
      const {error}=await appState.supabase.auth.updateUser({password});
      if(error)throw error;
      saved=true;
      hidePasswords(newPasswordForm);
      clearAuthNotice();
      setAuthMessage("Your new password is saved. You're signed in.","success");
      appState.recoveryMode=false;
      cleanAuthReturnUrl({dropReset:true});
      recoveryCloseTimer=setTimeout(()=>{closeAuthModal();showAuthToast("Password updated. You're signed in.")},1800);
    }catch(error){
      const message=friendlyAuthError(error,"recovery");
      const code=authErrorCode(error),text=String(error?.message||"").toLowerCase();
      // A problem with the password itself is shown under the field; anything else under the form.
      if(code==="same_password"||code==="weak_password"||/different from the old password|password should|known to be weak|longer than 72/.test(text)){setFieldError(newPasswordEl,message);newPasswordEl?.focus()}
      else setAuthMessage(message,"error");
    }finally{
      done();
      if(saved&&updatePasswordBtn)updatePasswordBtn.disabled=true;
    }
  });

  /* Reload after signing out, like the Account modal does, so the previous user's chat, Recovery plan and scan lists are gone. */
  if(logoutBtn)logoutBtn.addEventListener("click",async()=>{
    logoutBtn.disabled=true;
    try{await appState.supabase?.auth.signOut()}catch(error){console.warn(error)}
    try{["cybernet_validated_openai_key","cybernet_validated_openai_model","cybernet_openai_key_suffix"].forEach(key=>sessionStorage.removeItem(key))}catch{}
    window.location.replace("/");
  });

/*@web*/  function selectedSeatTier(){
    const active=document.querySelector("#businessSeatPicker .cn-seat-option.is-active");
    const tier=Number(active?.dataset.seatTier)||5;
    return [5,10,20].includes(tier)?tier:5;
  }

  /* A second plan (Pro next to Business, or the other way round) is the customer's choice: the server asks
     first (409 CONFIRM_SECOND_PLAN) and this puts the question, with two real buttons, in the pricing notice. */
  function showSecondPlanChoice(message,cycle,plan,viaApple){
    showPricingNotice(message);
    if(!pricingNotice)return;
    pricingNotice.classList.add("cn-notice-ask");
    const actions=document.createElement("div");
    actions.className="cn-notice-actions";
    const go=document.createElement("button");
    go.type="button";go.className="cn-notice-btn cn-notice-btn-primary";go.textContent="Continue to checkout";
    go.addEventListener("click",()=>startCheckout(cycle,plan,true));
    const manage=document.createElement("button");
    manage.type="button";manage.className="cn-notice-btn";manage.textContent="Manage billing";
    manage.addEventListener("click",openBillingPortal);
    /* Pro billed by Apple is managed in iPhone Settings, not in the Stripe portal. */
    actions.appendChild(go);if(!viaApple)actions.appendChild(manage);
    pricingNotice.appendChild(actions);
    try{go.focus()}catch{}
  }

  /* Billing redirects (security audit Nov 2026, WEB-8): the checkout and portal functions only ever return
     Stripe's own session URL, so anything other than https on Stripe, this site, or a subdomain of the site
     (a Stripe custom checkout domain) is refused instead of followed. Exported for the account panel. */
  function isBillingUrl(value){
    if(typeof value!=="string"||!value)return false;
    try{
      const u=new URL(value,window.location.origin);
      if(u.origin===window.location.origin)return true;
      if(u.protocol!=="https:")return false;
      const h=u.hostname.toLowerCase();
      return h==="stripe.com"||h.endsWith(".stripe.com")||h==="cybernetai.app"||h.endsWith(".cybernetai.app");
    }catch{return false}
  }
  window.cnIsBillingUrl=isBillingUrl;

  async function startCheckout(cycle="monthly",plan="pro",confirmSecondPlan=false){
    const confirmed=confirmSecondPlan===true;
    const btn=plan==="pro"?proPlanBtn:null;
    const businessBtns=plan==="business"?[businessPlanBtn].filter(Boolean):[];
    if(!isSignedIn()){
      try{sessionStorage.setItem("cybernet_pending_cycle",cycle);sessionStorage.setItem("cybernet_pending_plan",plan)}catch{}
      openAuthModal("signup");
      showPricingNotice(`Create a free account first, then choose ${plan==="business"?"Business":"Pro"} again.`);
      return;
    }
    /* Only an exact duplicate stops here. Everything else (Business, a team member, a second plan) is the server's answer. */
    if(plan==="pro"&&planTier()==="pro"){showPricingNotice("CyberNet AI Pro is already active on this account.","success");return}
    if(!confirmed){cnFunnel("checkout_open");track("begin_checkout",{plan,cycle})}
    try{sessionStorage.setItem("cn-checkout-plan",JSON.stringify({plan,cycle}));sessionStorage.removeItem("cn-purchase-sent")}catch{}
    showPricingNotice("Opening secure Stripe Checkout…");
    if(btn)btn.disabled=true;
    businessBtns.forEach(b=>b.disabled=true);
    try{
      const seatTier=plan==="business"?selectedSeatTier():undefined;
      const response=await fetch("/api/create-checkout-session",{
        method:"POST",
        headers:authHeaders({"Content-Type":"application/json"}),
        body:JSON.stringify({cycle,plan,...(plan==="business"?{seatTier}:{}),...(confirmed?{confirmSecondPlan:true}:{})})
      });
      const data=await response.json().catch(()=>({}));
      if(response.status===409&&data.error){
        if(data.code==="CONFIRM_SECOND_PLAN"){showSecondPlanChoice(data.error,cycle,plan,data.viaApple===true);return}
        if(["ALREADY_SUBSCRIBED","ALREADY_SUBSCRIBED_APPLE","PAYMENT_PAST_DUE","TEAM_MEMBER"].includes(data.code)){showPricingNotice(data.error);return}
      }
      if(!response.ok)throw new Error(data.error||"Stripe Checkout is not configured yet.");
      if(!data.url||!isBillingUrl(data.url))throw new Error("Stripe did not return a Checkout URL.");
      // Lets the Manage Business panel open itself once the owner lands back
      // on the site after paying, so the first thing they see is their team.
      if(plan==="business"){try{sessionStorage.setItem("cybernet_pending_business_checkout","1")}catch{}}
      window.location.assign(data.url);
    }catch(error){
      showPricingNotice(friendlyNetworkError(error)||error.message||"Checkout could not start. Please try again in a moment.","error");
    }
    finally{if(btn)btn.disabled=false;businessBtns.forEach(b=>b.disabled=false)}
  }

  /* The server already resolves the plan (a team member gets "business" from their team, not from their own subscription). */
  function effectivePlanName(){
    return planTier();
  }

  async function openBillingPortal(){
    if(!isSignedIn())return openAuthModal("login");
    try{
      const response=await fetch("/api/customer-portal",{method:"POST",headers:authHeaders({"Content-Type":"application/json"})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||"Billing portal unavailable.");
      if(!isBillingUrl(data.url))throw new Error("Billing portal unavailable.");
      window.location.assign(data.url);
    }catch(error){showPricingNotice(friendlyNetworkError(error)||error.message||"The billing page isn't available right now. Please try again in a moment.","error");switchPage("pricing")}
  }

  if(freePlanBtn)freePlanBtn.addEventListener("click",()=>{if(!isSignedIn())openAuthModal("signup")});
  if(proPlanBtn)proPlanBtn.addEventListener("click",()=>startCheckout(proPlanBtn.dataset.cycle||"monthly","pro"));
  if(businessPlanBtn)businessPlanBtn.addEventListener("click",()=>startCheckout(businessPlanBtn.dataset.cycle||"monthly","business"));
  if(aiUpgradeBtn)aiUpgradeBtn.addEventListener("click",()=>switchPage("pricing"));
  if(manageBillingBtn)manageBillingBtn.addEventListener("click",openBillingPortal);

  const checkoutState=new URLSearchParams(window.location.search).get("checkout");
  if(checkoutState==="success"){
    let isBusinessCheckout=false;try{isBusinessCheckout=sessionStorage.getItem("cybernet_pending_business_checkout")==="1"}catch{}
    /* GA4 purchase, once per checkout (a reload of the success address is not a second purchase). No amount
       or session id is sent: the plan and cycle the visitor chose, from this tab's own begin_checkout. */
    try{
      if(!sessionStorage.getItem("cn-purchase-sent")){
        sessionStorage.setItem("cn-purchase-sent","1");
        const chosen=JSON.parse(sessionStorage.getItem("cn-checkout-plan")||"null")||{};
        const plan=chosen.plan==="business"||isBusinessCheckout?"business":chosen.plan==="pro"?"pro":"unknown";
        track("purchase",{plan,cycle:chosen.cycle==="yearly"?"yearly":chosen.cycle==="monthly"?"monthly":"unknown"});
      }
    }catch{}
    setTimeout(()=>{switchPage("pricing");showPricingNotice(isBusinessCheckout?"Payment received. Your Business plan is being confirmed securely.":"Payment received. Your Pro access is being confirmed securely.","success");refreshAccountStatus()},900);
    history.replaceState({},"",window.location.pathname);
  }else if(checkoutState==="cancelled"){
    setTimeout(()=>{switchPage("pricing");showPricingNotice("Checkout was cancelled. No payment was taken.")},500);
    history.replaceState({},"",window.location.pathname);
  }/*@end-web*/


  /* ─── CyberNet support and Netlify feedback survey ─── */
  const SUPPORT_EMAIL="support@cybernetai.app";
  const feedbackModal=document.getElementById("feedbackModal");
  const openFeedbackButtons=document.querySelectorAll(".open-feedback-btn");
  const closeFeedback=document.getElementById("closeFeedback");
  const feedbackForm=document.getElementById("feedbackForm");
  const feedbackMessage=document.getElementById("feedbackMessage");

  function setFeedbackMessage(message="",tone=""){
    if(!feedbackMessage)return;
    feedbackMessage.textContent=message;
    feedbackMessage.className=`auth-message feedback-message ${tone}`.trim();
  }

  function prefillFeedback(){
    const user=appState.user;
    const metadata=user?.user_metadata||{};
    const fullName=String(metadata.full_name||appState.profile.fullName||"").trim();
    const parts=fullName.split(/\s+/).filter(Boolean);
    const first=document.getElementById("feedbackFirstName");
    const last=document.getElementById("feedbackLastName");
    const email=document.getElementById("feedbackEmail");
    if(first&&!first.value)first.value=metadata.first_name||parts[0]||"";
    if(last&&!last.value)last.value=metadata.last_name||parts.slice(1).join(" ")||"";
    if(email&&!email.value)email.value=user?.email||"";
    /* These hidden fields were only for the Netlify Forms fallback (removed Nov 2026); nothing sends them now. */
    const page=document.getElementById("feedbackPageUrl");
    const submitted=document.getElementById("feedbackSubmittedAt");
    const browser=document.getElementById("feedbackBrowser");
    if(page)page.value=(window.location.origin+window.location.pathname).slice(0,1000);
    if(submitted)submitted.value=new Date().toISOString();
    if(browser)browser.value=navigator.userAgent.slice(0,500);
  }

  let feedbackReturnFocus=null;
  function openFeedbackModal(){
    prefillFeedback();
    setFeedbackMessage("");
    if(!feedbackModal?.classList.contains("show"))feedbackReturnFocus=document.activeElement;
    feedbackModal?.classList.add("show");
    feedbackModal?.setAttribute("aria-hidden","false");
    focusFirstField(feedbackModal);
  }
  function closeFeedbackModal(){
    const wasOpen=feedbackModal?.classList.contains("show");
    feedbackModal?.classList.remove("show");
    feedbackModal?.setAttribute("aria-hidden","true");
    if(wasOpen&&feedbackReturnFocus?.isConnected)feedbackReturnFocus.focus?.({preventScroll:true});
    feedbackReturnFocus=null;
  }
  /* Escape closes the sign-in and feedback dialogs (the Legal Center, when open on top, closes first).
     Capture phase: the legal module's own (bubble) listener is registered earlier and would otherwise
     close the Legal Center before this check runs, so one Escape would close both dialogs. */
  document.addEventListener("keydown",event=>{
    if(event.key!=="Escape"||document.querySelector("#cnLegalModal.show"))return;
    if(feedbackModal?.classList.contains("show"))closeFeedbackModal();
    else if(authModal?.classList.contains("show"))closeAuthModal();
  },true);

  openFeedbackButtons.forEach(btn=>btn.addEventListener("click",openFeedbackModal));
  closeFeedback?.addEventListener("click",closeFeedbackModal);
  feedbackModal?.addEventListener("click",event=>{if(event.target===feedbackModal)closeFeedbackModal()});

  /* ─── Home page how-to videos: full-screen player with custom controls ─── */
  const howtoVideoModal=document.getElementById("howtoVideoModal");
  const closeHowtoVideo=document.getElementById("closeHowtoVideo");
  const closeHowtoVideoInline=document.getElementById("closeHowtoVideoInline");
  const howtoVideoTitle=document.getElementById("howtoVideoTitle");
  const howtoVideoPlayer=document.getElementById("howtoVideoPlayer");
  const howtoVideoCards=document.querySelectorAll(".hero-video-btn[data-video]");
  const howtoVideoTabs=document.querySelectorAll(".video-modal-tab[data-video]");
  const heroLearnFeaturesBtn=document.getElementById("heroLearnFeaturesBtn");
  const videoPlayerControls=document.getElementById("videoPlayerControls");
  const videoPlayPauseBtn=document.getElementById("videoPlayPauseBtn");
  const videoSpeedBtn=document.getElementById("videoSpeedBtn");

  // Titles and tab keys only. The content itself lives in cybernet-howto.js as
  // a stepped walkthrough; the GIFs these used to point at have been removed.
  // The src/type branches below are kept for any future real video.
  const HOWTO_VIDEOS={
    protect:{title:"How To Use Quick Scan"},
    cybernetai:{title:"How To Use Analysis AI"},
    recovery:{title:"How To Use Recovery Mode"}
  };

  function wireVideoControls(videoEl){
    if(!videoEl||!videoPlayerControls)return;
    videoPlayerControls.hidden=false;
    videoEl.playbackRate=1;
    if(videoSpeedBtn)videoSpeedBtn.textContent="1x";
    const iconPlay=videoPlayPauseBtn?.querySelector(".icon-play");
    const iconPause=videoPlayPauseBtn?.querySelector(".icon-pause");
    function syncPlayIcon(){
      const playing=!videoEl.paused&&!videoEl.ended;
      if(iconPlay)iconPlay.hidden=playing;
      if(iconPause)iconPause.hidden=!playing;
    }
    videoEl.addEventListener("play",syncPlayIcon);
    videoEl.addEventListener("pause",syncPlayIcon);
    if(videoPlayPauseBtn)videoPlayPauseBtn.onclick=()=>{videoEl.paused?videoEl.play():videoEl.pause()};
    if(videoSpeedBtn)videoSpeedBtn.onclick=()=>{
      videoEl.playbackRate=videoEl.playbackRate===1?2:1;
      videoSpeedBtn.textContent=videoEl.playbackRate===1?"1x":"2x";
    };
    syncPlayIcon();
  }

  // Arrow-key handler for the walkthrough, registered only while the modal is
  // open so it cannot swallow arrow keys anywhere else on the page.
  let howtoKeyHandler=null;

  function detachHowtoKeys(){
    if(howtoKeyHandler){
      document.removeEventListener("keydown",howtoKeyHandler);
      howtoKeyHandler=null;
    }
  }

  function openHowtoVideo(key){
    const activeKey=HOWTO_VIDEOS[key]?key:"protect";
    const data=HOWTO_VIDEOS[activeKey];
    if(howtoVideoTitle)howtoVideoTitle.textContent=data.title;
    detachHowtoKeys();
    if(howtoVideoPlayer){
      // Stepped walkthrough replaces the old GIFs. The playback controls belong
      // to a <video> and mean nothing here, so they stay hidden.
      if(window.CyberNetHowto?.has(activeKey)){
        if(videoPlayerControls)videoPlayerControls.hidden=true;
        howtoKeyHandler=window.CyberNetHowto.render(howtoVideoPlayer,activeKey,title=>{
          if(howtoVideoTitle&&title)howtoVideoTitle.textContent=title;
        });
        if(howtoKeyHandler)document.addEventListener("keydown",howtoKeyHandler);
      }else if(data.src&&data.type==="gif"){
        if(videoPlayerControls)videoPlayerControls.hidden=true;
        howtoVideoPlayer.innerHTML=`<img src="${data.src}" alt="${data.title}" class="howto-gif" />`;
      }else if(data.src){
        howtoVideoPlayer.innerHTML=`<video src="${data.src}" autoplay playsinline></video>`;
        wireVideoControls(howtoVideoPlayer.querySelector("video"));
      }else{
        if(videoPlayerControls)videoPlayerControls.hidden=true;
/*@web*/        howtoVideoPlayer.innerHTML=`
          <div class="video-modal-placeholder">
            <svg viewBox="0 0 24 24" fill="none" width="46" height="46" aria-hidden="true"><circle cx="12" cy="12" r="11" stroke="currentColor" stroke-width="1.3"/><path d="M10 8.5l6 3.5-6 3.5v-7Z" fill="currentColor"/></svg>
            <p>Video coming soon.</p>
          </div>`;/*@end-web*//*@ios howtoVideoPlayer.innerHTML=""; @end-ios*/
      }
    }
    howtoVideoTabs.forEach(tab=>tab.classList.toggle("active",tab.dataset.video===activeKey));
    howtoVideoModal?.classList.add("show");
    howtoVideoModal?.setAttribute("aria-hidden","false");
    document.body.style.overflow="hidden";
  }

  function closeHowtoVideoModal(){
    howtoVideoModal?.classList.remove("show");
    howtoVideoModal?.setAttribute("aria-hidden","true");
    detachHowtoKeys();
    if(howtoVideoPlayer)howtoVideoPlayer.innerHTML="";
    if(videoPlayerControls)videoPlayerControls.hidden=true;
    document.body.style.overflow="";
  }

  howtoVideoCards.forEach(card=>{
    card.addEventListener("click",()=>openHowtoVideo(card.dataset.video));
  });
  howtoVideoTabs.forEach(tab=>{
    tab.addEventListener("click",()=>openHowtoVideo(tab.dataset.video));
  });
  heroLearnFeaturesBtn?.addEventListener("click",()=>openHowtoVideo("protect"));
  closeHowtoVideo?.addEventListener("click",closeHowtoVideoModal);
  closeHowtoVideoInline?.addEventListener("click",closeHowtoVideoModal);
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&howtoVideoModal?.classList.contains("show"))closeHowtoVideoModal()});

  feedbackForm?.addEventListener("submit",async event=>{
    event.preventDefault();
    prefillFeedback();
    const formData=new FormData(feedbackForm);
    if(String(formData.get("bot-field")||"").trim()){
      setFeedbackMessage("Thank you. Your report was received.","success");
      return;
    }
    const required=["email","feedback_type","message"];
    if(required.some(name=>!String(formData.get(name)||"").trim())){
      setFeedbackMessage("Complete every required field before sending.","error");
      return;
    }
    const button=document.getElementById("feedbackSubmitBtn");
    if(button)button.disabled=true;
    setFeedbackMessage("Sending your report securely…");
    /* Saved in the database by /api/feedback (netlify/functions/feedback.mjs). A 4xx answer is shown as is;
       when that endpoint is down the visitor is asked to email support (no Netlify Forms fallback since Nov 2026). */
    const uiVersion=(/[?&]v=([\w.-]{1,32})/.exec(document.querySelector('script[src*="/ui/cybernet-ui.js"]')?.getAttribute("src")||"")||[])[1]||"";
    try{
      let saved=false;
      try{
        const response=await fetch("/api/feedback",{
          method:"POST",
          headers:authHeaders({"Content-Type":"application/json",Accept:"application/json"}),
          body:JSON.stringify({
            category:String(formData.get("feedback_type")||""),
            message:String(formData.get("message")||""),
            email:String(formData.get("email")||"").trim(),
            page:window.location.pathname.slice(0,200),
            uiVersion,/*@ios platform:"ios",appVersion:window.CN_APP_VERSION||"", @end-ios*/
            bot_field:String(formData.get("bot-field")||"")
          })
        });
        if(response.ok)saved=true;
        else if(response.status<500){
          const data=await response.json().catch(()=>({}));
          setFeedbackMessage(data.error||`The message could not be sent. Email ${SUPPORT_EMAIL} directly.`,"error");
          return;
        }
      }catch(error){console.warn("CyberNet feedback endpoint unavailable",error)}
      // No Netlify Forms fallback any more (security audit Nov 2026, INFRA-9): it was an unauthenticated,
      // unlimited way into the support inbox. When /api/feedback is down the visitor is told to email support.
      if(!saved)throw new Error("Feedback endpoint unavailable");
      feedbackForm.reset();
      prefillFeedback();
      setFeedbackMessage("Thank you. Your message reached CyberNet support. If you gave an email, we will reply there.","success");
    }catch(error){
      console.error("CyberNet feedback submission failed",error);
      setFeedbackMessage(/*@web*/`The survey could not be sent. Email ${SUPPORT_EMAIL} directly.`/*@end-web*//*@ios `The feedback could not be sent. Email ${SUPPORT_EMAIL} directly.` @end-ios*/,"error");
    }finally{
      if(button)button.disabled=false;
    }
  });

  window.CyberNetAccount={appState,refreshAccountStatus,/*@web*/startCheckout,/*@end-web*/isPro,isSignedIn,openAuthModal,authHeaders,updateAccountUI,openFeedbackModal,openPasswordChange};
  /*@ios window.CyberNetNav={switchPage,current:()=>currentPageId}; @end-ios*/

  /* ─── Stable counters (fixed-width + requestAnimationFrame) ─── */
  const reduceCounterMotion=window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  /* Count-up frames edit the counter's one text node in place: replacing it (textContent=) on every frame made the
     body-wide MutationObservers in cybernet-final-ui-fix.js and cybernet-legal-upgrade.js re-run their set-up 60 times a second. */
  function setCounterText(el,text){const n=el.firstChild;if(n&&n===el.lastChild&&n.nodeType===3){if(n.nodeValue!==text)n.nodeValue=text}else el.textContent=text}

  function animateNumberElement(el,target,{decimal=false,suffix="",duration=850}={}){
    if(!el||el.dataset.animated==="true")return;
    el.dataset.animated="true";
    if(reduceCounterMotion){
      el.textContent=(decimal?Number(target).toFixed(1):Math.round(Number(target)).toLocaleString())+suffix;
      return;
    }
    const startTime=performance.now();
    const numericTarget=Number(target)||0;
    function frame(now){
      const raw=Math.min(1,(now-startTime)/duration);
      const eased=1-Math.pow(1-raw,3);
      const value=numericTarget*eased;
      setCounterText(el,(decimal?value.toFixed(1):Math.round(value).toLocaleString())+suffix);
      if(raw<1)requestAnimationFrame(frame);
      else setCounterText(el,(decimal?numericTarget.toFixed(1):Math.round(numericTarget).toLocaleString())+suffix);
    }
    requestAnimationFrame(frame);
  }

  function animateWowCounters(){
    document.querySelectorAll(".wow-stat-number").forEach(el=>animateNumberElement(el,parseInt(el.dataset.target||"0",10),{duration:900}));
  }

  /* ─── Home hero live activity counters (real usage data) ─── */
  function animateToValue(el,target){
    if(reduceCounterMotion){el.textContent=target.toLocaleString();return}
    const startTime=performance.now();
    const duration=1600;
    function frame(now){
      const raw=Math.min(1,(now-startTime)/duration);
      const eased=1-Math.pow(1-raw,3);
      setCounterText(el,Math.round(target*eased).toLocaleString());
      if(raw<1)requestAnimationFrame(frame);
      else setCounterText(el,target.toLocaleString());
    }
    requestAnimationFrame(frame);
  }
/*@web*/  async function initLiveHeroCounters(){
    const els=document.querySelectorAll(".hero-live-stat strong[id]");
    const noteEl=document.getElementById("heroStatsNote");
    if(!els.length)return;
    try{
      const res=await fetch("/api/public-stats");
      const data=await res.json().catch(()=>({}));
      if(!res.ok||!data.live)throw new Error("unavailable");
      const values={liveScansCount:data.totalScans,liveThreatsCount:data.threatsFound,liveRecoveriesCount:data.recoveryCases};
      els.forEach(el=>{
        const target=Number(values[el.id])||0;
        animateToValue(el,target);
      });
      if(noteEl)noteEl.innerHTML=`Real usage counts from CyberNet AI's own database, updated continuously.`;
    }catch{
      els.forEach(el=>{el.textContent="—"});
      if(noteEl)noteEl.innerHTML=`<strong>Stats unavailable</strong> — could not reach CyberNet AI's usage data right now.`;
    }
  }/*@end-web*/

  function animateHeroStats(scopeSelector){
    const scope=scopeSelector?document.querySelector(scopeSelector):document;
    if(!scope)return;
    scope.querySelectorAll(".hero-stats-row strong").forEach(el=>{
      const raw=String(el.dataset.count||"0");
      animateNumberElement(el,parseFloat(raw),{decimal:raw.includes("."),suffix:el.dataset.suffix||"",duration:900});
    });
  }

  setTimeout(()=>{
    animateWowCounters();
    animateHeroStats("#home");
/*@web*/    initLiveHeroCounters();/*@end-web*/
  },650);

  /* ─── Ticker duplication for seamless loop ─── */
  const tickerTrack=document.querySelector(".ticker-track");
  if(tickerTrack){const clone=tickerTrack.innerHTML;tickerTrack.innerHTML=clone+clone}

  /* ─── CyberNet hybrid risk engine ─── */
  const ANALYSIS_ENDPOINT="/api/analyze";
  const serviceState={online:null,aiEnabled:false,model:"Server-selected",reputation:false,lastChecked:0};

  function clamp(value,min=0,max=100){return Math.max(min,Math.min(max,Number(value)||0))}
  function unique(items){return [...new Set((items||[]).filter(Boolean).map(String))]}
  function escapeHTML(value){return String(value??"").replace(/[&<>'"]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[ch]))}
  function containsAny(text,terms){return terms.some(term=>text.includes(term))}
  function countMatches(text,regex){return (text.match(regex)||[]).length}
  /* The detection rules live in cybernet-engine.js (shared with the server and
     the tests). These names stay so the page code reads as before. */
  /* When the engine did not load (a dropped download in an in-app browser:
     alert of 25 Oct 2026), reading it here used to stop the rest of this
     script, so no button on the page worked. Now the page carries on, and a
     scan first loads the engine again (scanEngineReady). */
  if(!window.CyberNetEngine)console.error("CyberNet AI: cybernet-engine.js did not load; scans cannot run.");
  const KNOWN_BRANDS=window.CyberNetEngine?.KNOWN_BRANDS||{};
  const SHORTENERS=window.CyberNetEngine?.SHORTENERS||new Set();
  const LURE_WORDS=window.CyberNetEngine?.LURE_WORDS||[];
  const ENGINE_MISSING="Quick Scan could not load on this connection. Refresh the page and try again.";
  let engineRetry=null;
  function scanEngineReady(){
    if(window.CyberNetEngine)return Promise.resolve(true);
    if(!engineRetry){
      const tag=document.querySelector('script[src*="cybernet-engine.js"]:not([data-retry])');
      const src=tag?tag.src:"/legacy/cybernet-engine.js";
      const retry=document.createElement("script");
      retry.dataset.retry="1";
      retry.src=src+(src.includes("?")?"&":"?")+"retry=1";
      engineRetry=new Promise(resolve=>{
        retry.onload=()=>resolve(!!window.CyberNetEngine);
        retry.onerror=()=>resolve(false);
        setTimeout(()=>resolve(!!window.CyberNetEngine),15000);
        document.head.appendChild(retry);
      }).then(ok=>{if(!ok){engineRetry=null;retry.remove()}return ok});
    }
    return engineRetry;
  }
  function isOfficialDomain(...args){return window.CyberNetEngine.isOfficialDomain(...args)}
  function brandMismatch(...args){return window.CyberNetEngine.brandMismatch(...args)}
  function lureWordsIn(...args){return window.CyberNetEngine.lureWordsIn(...args)}
  function collectLinksInText(...args){return window.CyberNetEngine.collectLinksInText(...args)}
  function analyzeQrPayload(...args){return window.CyberNetEngine.analyzeQr(...args)}
  function analyzeTextRules(...args){return window.CyberNetEngine.analyzeText(...args)}
  function analyzeTextRulesCore(...args){return window.CyberNetEngine.analyzeTextRulesCore(...args)}
  function registrableDomain(...args){return window.CyberNetEngine.registrableDomain(...args)}
  function looksLikeWebAddress(...args){return window.CyberNetEngine.looksLikeWebAddress(...args)}
  function analyzeLinkRules(...args){return window.CyberNetEngine.analyzeLink(...args)}
  function analyzeImageRules(...args){return window.CyberNetEngine.analyzeImage(...args)}
  function detectChatContentType(...args){return window.CyberNetEngine.detectChatContentType(...args)}

  function getDanger(score,meta={}){
    /*
      CyberNet AI always commits to a yes-or-no answer rather than showing a
      "Not Sure" result, and that answer follows the score alone.

      An earlier version also forced any "uncertain" read to UNSAFE. That was
      intended as fail-safe, but it fired on ordinary content the engine simply
      could not verify: a legitimate Google Docs link scored 28 and was still
      reported UNSAFE. A warning that shows up on safe things teaches people to
      ignore the warning, which costs more safety than it buys.

      Where the engine cannot see the content at all — a screenshot with no QR
      code, which the local image path cannot read — the honest answer is not a
      verdict in either direction. That case is handled by the deep-scan prompt
      instead of being guessed at here.

      Detection scoring, weights and thresholds are unchanged.
    */
    if(score>=32)return{label:"Scam",headline:"SCAM",css:"danger"};
    // A link on a domain nobody has vouched for reads LOW RISK: a decisive
    // answer, not a "NOT A SCAM" the message around it could contradict.
    // CAN'T CONFIRM is kept for the genuinely borderline link only, by the
    // one shared rule (CyberNetEngine.linkNeedsCaution). The AI's own
    // "inconclusive" verdict does not change the label: it follows the score.
    if(meta&&meta.kind==="link"&&!meta.officialBrand)return window.CyberNetEngine.linkNeedsCaution({...meta,score})?{label:"Can't Confirm",headline:"CAN'T CONFIRM",css:"uncertain"}:{label:"Low Risk",headline:"LOW RISK",css:"safe"};
    /*@web*/return{label:"Not A Scam",headline:"NOT A SCAM",css:"safe"};/*@end-web*/
    // In the app a low score reads LOW RISK, never a certainty (App Review 2.3.1(a), 1.1.6; dossier risk D2).
    // Same score and threshold; only the words differ (mobile/web-ios/ios.js verdictOf, engine.html).
    /*@ios return{label:"Low Risk",headline:"LOW RISK",css:"safe"}; @end-ios*/
  }

  function showDeepScanPrompt(resultBox,advice){
    resultBox.className=resultBox.className.replace(/result-has-\w+/g,"").trim();
    resultBox.classList.add("result-has-uncertain");
    resultBox.innerHTML=`<div class="scan-report">
      <div class="verdict-headline verdict-headline-uncertain">
        <span class="verdict-headline-icon">↗</span>
        <span class="verdict-headline-text">SEND THIS TO ANALYSIS AI</span>
      </div>
      <div class="verdict-note"><span>ⓘ</span><p>Quick Scan checks an image's file details and reads any QR code inside it. It cannot read the words, logos, or layout in a screenshot, so it has nothing to judge this picture on — calling it safe or unsafe here would be a guess either way.</p></div>
      <div class="report-body">
        <div class="report-col"><div class="report-col-title"><span class="col-safe">→</span> Get a real answer</div><ul class="report-list safe-list"><li><strong>Open Analysis AI and drop this same image in.</strong> It reads the text and logos in the picture and gives a straight verdict.</li><li>If the image contains a QR code, Quick Scan will decode it and judge where it leads — this one had none.</li></ul></div>
        <div class="report-col"><div class="report-col-title"><span class="col-warn">⚠</span> Until then</div><ul class="report-list">${unique(advice).slice(0,4).map(a=>`<li>${escapeHTML(a)}</li>`).join("")}</ul></div>
      </div>
    </div>`;
  }

  function renderPlainSummary(plain){
    return `<div class="plain-summary">
      <p class="plain-lead">${escapeHTML(plain.lead)}</p>
      <ul class="plain-points">${plain.points.map(point=>`<li>${escapeHTML(point)}</li>`).join("")}</ul>
      <p class="plain-action"><strong>What to do:</strong> ${escapeHTML(plain.action)}</p>
    </div>`;
  }
  const DETAILS_TOGGLE=`<button type="button" class="details-toggle" aria-expanded="false">Show more details</button>`;

  function showReport(resultBox,score,scamType,reasons,advice,meta={}){
    // The local engine saw nothing it could judge, so say that plainly and
    // point at the tool that can, rather than deriving a verdict from a score
    // that was never based on the image's actual content.
    if(meta.needsDeepScan){showDeepScanPrompt(resultBox,advice);return}
    const uncertain=Boolean(meta.uncertain||meta.verdict==="inconclusive");
    const confidence=clamp(meta.confidence??(uncertain?45:75));
    const danger=getDanger(score,meta);
    const isSafe=danger.css==="safe";
    const isUnverified=danger.css==="uncertain";
    // What the person reads first: the verdict, why in plain words, and what to
    // do. The evidence list, score and sources stay under "Show more details".
    const plain=window.CyberNetEngine.plainSummary({...meta,score},{fallbackText:meta.summary||""});
    const confidenceText=confidence>=82?"High confidence":confidence>=58?"Moderate confidence":"Limited confidence";
    const verdictNote=meta.note||(uncertain
      ?"CyberNet AI could not confirm this is safe, so treat it as unsafe. Don’t click its links, share details or send money because of it."
      :isUnverified
      ?"CyberNet AI found no scam tricks in this address, but it also cannot prove the site is real. Be careful with anything you type there."
      :isSafe
      ?"CyberNet AI didn't find any warning signs, but no scanner can promise something is 100% safe. Stay alert."
      :"CyberNet AI found signs that this could be a scam. Read the details below before you do anything.");
    const sourceLabels=unique(meta.sources||[]);
    resultBox.className=resultBox.className.replace(/result-has-\w+/g,"").trim();
    resultBox.classList.add(`result-has-${danger.css}`);
    resultBox.innerHTML=`<div class="scan-report">
      <div class="verdict-headline verdict-headline-${danger.css}">
        <span class="verdict-headline-icon">${danger.css==="uncertain"?"?":isSafe?"✓":"✕"}</span>
        <span class="verdict-headline-text">${danger.headline}</span>
      </div>
      ${renderPlainSummary(plain)}
      ${meta.previewHtml||""}
      ${DETAILS_TOGGLE}
      <div class="report-details" hidden>
        <div class="report-top-row">
          <span class="scam-type-tag">${escapeHTML(scamType)}</span>
          <span class="score-display">${clamp(Math.round(score))}<span>/100</span></span>
        </div>
        ${sourceLabels.length?`<div class="analysis-sources">${sourceLabels.map(x=>`<span>${escapeHTML(x)}</span>`).join("")}<span>${confidenceText}</span></div>`:""}
        <div class="verdict-note"><span>ⓘ</span><p>${escapeHTML(verdictNote)}</p></div>
        ${unique(meta.counterEvidence||[]).length?`<div class="counter-evidence"><strong>Reasons this might be okay</strong><ul>${unique(meta.counterEvidence||[]).slice(0,5).map(item=>`<li>${escapeHTML(item)}</li>`).join("")}</ul></div>`:""}
        <div class="report-body">
          <div class="report-col"><div class="report-col-title"><span class="col-warn">⚠</span> ${(isSafe||isUnverified)?"What the scan checked":"Technical warning signs"}</div><ul class="report-list">${unique(reasons).slice(0,10).map(r=>`<li>${escapeHTML(r)}</li>`).join("")||"<li>Nothing unusual was found.</li>"}</ul></div>
          <div class="report-col"><div class="report-col-title"><span class="col-safe">→</span> Safety steps</div><ul class="report-list safe-list">${unique(advice).slice(0,8).map(a=>`<li>${escapeHTML(a)}</li>`).join("")}</ul></div>
        </div>
      </div>
    </div>`;
    hydratePreviews(resultBox);
  }

  // The local engine answers in a few milliseconds; the short delay only keeps
  // the "analyzing" state from flashing. A gate (the Quick Scan quota check)
  // runs at the same time instead of before it, and when it refuses, its
  // message replaces the result, so the quota is enforced exactly as before.
  function runScan(btn,resultBox,cb,delay=300,gate=null){
    const orig=btn.innerHTML;btn.innerHTML=`<span class="btn-spinner"></span> analyzing…`;btn.disabled=true;
    resultBox.innerHTML=`<div class="scanning-placeholder"><span class="scanning-placeholder-text">analyzing</span><div class="scan-dots"><span></span><span></span><span></span></div></div>`;
    const wait=new Promise(resolve=>setTimeout(resolve,delay));
    Promise.all([gate||{allowed:true},wait]).then(async([quota])=>{
      try{
        if(quota&&quota.allowed===false){resultBox.innerHTML=`<span class="warning">${escapeHTML(quota.message)}</span>`;return}
        await cb();
      }finally{btn.innerHTML=orig;btn.disabled=false}
    });
  }

  /* ─── Known brands, lure words, link facts and the preview cards ─── */
  function linkFacts(rawUrl,linkResult){
    const original=String(rawUrl||"").trim();
    const candidate=/^[a-z][a-z0-9+.-]*:\/\//i.test(original)?original:`https://${original}`;
    let url;try{url=new URL(candidate)}catch{return{href:original,host:"",registered:"",path:"",badges:[{cls:"bad",text:"Not a valid web address"}],mismatch:null,score:linkResult?.score}}
    const host=url.hostname.toLowerCase().replace(/^www\./,"");
    const registered=registrableDomain(host);
    const pathQuery=(url.pathname+url.search).toLowerCase();
    const badges=[];
    const mismatch=brandMismatch(host,registered,pathQuery);
    if(mismatch)badges.push({cls:"bad",text:`Looks like ${mismatch.brand} but the real site is ${mismatch.official}`});
    if(isOfficialDomain(registered))badges.push({cls:"good",text:"This is the brand's official domain"});
    if(url.protocol==="http:")badges.push({cls:"warn",text:"Not encrypted (http)"});
    if((window.CyberNetEngine?.SHORTENERS||SHORTENERS).has(registered))badges.push({cls:"warn",text:"Shortened link — the real destination is hidden"});
    if(/^\d{1,3}(\.\d{1,3}){3}$/.test(host))badges.push({cls:"bad",text:"Raw IP address instead of a website name"});
    const lures=isOfficialDomain(registered)?[]:lureWordsIn(registered);
    if(lures.length)badges.push({cls:"warn",text:`Uses “${lures.slice(0,2).join("”, “")}” in the domain name to look official`});
    if(!isOfficialDomain(registered)&&/login|signin|verify|password|account|wallet|unlock/.test(pathQuery))badges.push({cls:"warn",text:"The page asks for login or account details"});
    return{href:url.href,host,registered,path:url.pathname+url.search,badges,mismatch,score:linkResult?.score};
  }
  function renderLinkPreview(rawUrl,linkResult,options={}){
    const f=linkFacts(rawUrl,linkResult);
    const score=typeof f.score==="number"?clamp(Math.round(f.score)):null;
    const label=score===null?null:score>=60?{cls:"bad",text:"High risk"}:score>=32?{cls:"warn",text:"Suspicious"}:{cls:"good",text:"No red flags in the address"};
    return `<div class="dest-preview">
      <strong>${escapeHTML(options.heading||"🔗 Where this link goes")}</strong>
      <code class="dest-url">${escapeHTML(f.href)}</code>
      <div class="dest-facts">
        ${f.registered?`<span class="dest-domain">Website: <b>${escapeHTML(f.registered)}</b></span>`:""}
        ${label?`<span class="dest-badge dest-badge-${label.cls}">${label.text} · ${score}/100</span>`:""}
        ${f.badges.map(b=>`<span class="dest-badge dest-badge-${b.cls}">${escapeHTML(b.text)}</span>`).join("")}
      </div>
      ${options.screenshot===false||!/^https?:\/\//i.test(f.href)?"":`<div class="dest-shot" data-shot-url="${escapeHTML(f.href)}"></div>`}
    </div>`;
  }
  const QR_KIND_LABELS={url:"Web link",wifi:"Wi-Fi network",contact:"Contact card",action:"Phone / email / SMS action",payment:"Payment request",text:"Plain text"};
  function renderQrPreview(qrData,kind,qrResult){
    const links=kind!=="url"&&qrResult?.links?.length?renderLinksFound(qrResult.links):"";
    return `<div class="qr-preview">
      <strong>📷 What this QR code contains</strong>
      <span class="qr-kind">${escapeHTML(QR_KIND_LABELS[kind]||"Content")}</span>
      <code class="qr-raw">${escapeHTML(String(qrData||"").slice(0,600))}</code>
      ${kind==="url"?renderLinkPreview(qrData,qrResult,{heading:"🔗 Where this QR code takes you"}):links}
    </div>`;
  }
  function renderLinksFound(links){
    const list=(links||[]).filter(l=>l&&l.url).slice(0,4).sort((a,b)=>(b.result?.score||0)-(a.result?.score||0));
    if(!list.length)return "";
    return `<div class="links-found">
      <strong>🔗 ${list.length===1?"Link found in this message":`${list.length} links found in this message`}</strong>
      ${list.map((l,i)=>renderLinkPreview(l.url,l.result,{heading:list.length===1?"Where it goes":`Link ${i+1}`,screenshot:i===0})).join("")}
    </div>`;
  }
  // Fills every screenshot slot in a rendered report: a live picture of the
  // page for paid plans, a one-line upgrade note otherwise.
  function hydratePreviews(root){
    if(!root)return;
    root.querySelectorAll(".dest-shot[data-shot-url]").forEach(slot=>{
      const url=slot.getAttribute("data-shot-url");slot.removeAttribute("data-shot-url");
/*@web*/      if(!isSignedIn()){slot.remove();return}
      if(!isPro()){slot.innerHTML=`<p class="dest-shot-note">Upgrade to Pro to see a live picture of this page before you decide.</p>`;return}
      slot.innerHTML=`<div class="screenshot-loading"><span class="btn-spinner"></span> Loading a picture of this page…</div>`;
      loadScreenshotPreview(slot,url);/*@end-web*//*@ios if(!isSignedIn()){slot.remove();return}
      slot.innerHTML=`<button type="button" class="secondary-btn dest-shot-btn">Show a picture of this page</button><p class="dest-shot-note">Sends only this web address to our preview service, which opens the page away from your iPhone.</p>`;
      slot.querySelector(".dest-shot-btn").addEventListener("click",()=>{slot.innerHTML=`<div class="screenshot-loading"><span class="btn-spinner"></span> Loading a picture of this page…</div>`;loadScreenshotPreview(slot,url)},{once:true}); @end-ios*/
    });
  }




  function normalizeServerResult(data){
    const r=data?.analysis||data;
    if(!r||typeof r!=="object")return null;
    const verdict=String(r.verdict||"inconclusive").toLowerCase();
    return{summary:String(r.summary||""),score:clamp(r.score),confidence:clamp(r.confidence),scamType:r.threatType||r.scamType||"Deep security analysis",reasons:unique([...(r.evidence||r.reasons||[]),...(r.limitations||[])]),counterEvidence:unique(r.counterEvidence||[]),advice:unique(r.actions||r.advice||[]),uncertain:verdict==="inconclusive",verdict,sources:unique([...(data?.aiUsed?["Secure AI analysis"]:[]),...(data?.reputation?.checked?["Live URL reputation"]:[])]),note:r.summary||r.note||"Secure deep analysis completed.",reputation:data?.reputation||null,virusTotal:data?.virusTotal||null,aiUsed:Boolean(data?.aiUsed),isFollowUp:r.isFollowUp===true,teamLogId:Number(data?.teamLogId)||null};
  }
  function mergeAnalysis(local,deep){
    if(!deep)return local;
    const reputationHit=Boolean(deep.reputation?.listed);
    const localHigh=local.score>=60&&local.confidence>=65;
    const disagreement=(local.verdict==="low_risk"&&["suspicious","malicious"].includes(deep.verdict))||(["suspicious","malicious"].includes(local.verdict)&&deep.verdict==="low_risk");
    let score=Math.round(local.score*.34+deep.score*.66);
    score=Math.max(deep.score,score);
    if(localHigh)score=Math.max(score,Math.max(55,local.score-8));
    if(reputationHit)score=Math.max(score,98);
    // The label follows the score, so the score can never sit below the line
    // the model's own verdict implies: "suspicious" is at least a medium read
    // and "malicious" at least a high one.
    if(deep.verdict==="malicious")score=Math.max(score,60);else if(deep.verdict==="suspicious")score=Math.max(score,32);
    const agreement=local.verdict===deep.verdict&&!local.uncertain&&!deep.uncertain;
    const confidence=clamp(Math.max(deep.confidence,Math.round((local.confidence+deep.confidence)/2))+(agreement?5:0)+(reputationHit?6:0)-(disagreement?18:0));
    const uncertain=reputationHit?false:(disagreement||deep.verdict==="inconclusive"||(deep.uncertain&&local.uncertain));
    return{kind:local.kind,officialBrand:local.officialBrand,signals:local.signals,localScore:local.score,summary:deep.summary||"",score,confidence,scamType:reputationHit?"Known unsafe URL":(deep.scamType||local.scamType),reasons:unique([...(deep.reasons||[]),...(local.reasons||[])]),counterEvidence:unique([...(deep.counterEvidence||[]),...(local.counterEvidence||[])]),advice:unique([...(deep.advice||[]),...(local.advice||[])]),uncertain,verdict:reputationHit?"malicious":uncertain?"inconclusive":deep.verdict,sources:unique([...(local.sources||[]),...(deep.sources||[])]),note:reputationHit?"The live reputation service matched this URL to a known unsafe resource.":disagreement?"CyberNet AI's local and deep-analysis layers reached different conclusions, so this can't be confirmed safe — treat it as unsafe until you've verified it independently.":deep.note||local.note,reputation:deep.reputation,virusTotal:deep.virusTotal||null,aiUsed:Boolean(deep.aiUsed)};
  }
  async function requestDeepAnalysis(type,content,localResult,imageData="",history=[]){
    if(!isSignedIn()){
      openAuthModal("login");
      const error=new Error("Sign in or create a free account before running AI analysis.");
      error.code="sign_in_required";
      throw error;
    }
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),36000);
    try{
      const res=await fetch(ANALYSIS_ENDPOINT,{
        method:"POST",
        headers:authHeaders({"Content-Type":"application/json"}),
        body:JSON.stringify({type,content,imageData,localResult,history}),
        signal:controller.signal
      });
      const data=await res.json().catch(()=>({}));
      if(!res.ok){
        if(data.usage){appState.usage=data.usage;updateAccountUI()}
        const error=new Error(data.error||`Analysis service returned ${res.status}`);
        error.code=data.code||"analysis_failed";
        throw error;
      }
      serviceState.online=true;
      serviceState.lastChecked=Date.now();
      if(data.usage){appState.usage=data.usage;updateAccountUI()}
      if(Array.isArray(data.history))appState.history=data.history;
      return normalizeServerResult(data);
    }catch(error){
      // The 36-second wait above ran out: say so in words instead of the browser's "signal is aborted".
      if(error?.name==="AbortError"||controller.signal.aborted){
        const timeout=new Error("Analysis AI is taking longer than usual, so we stopped waiting. Please try again in a moment.");
        timeout.code="analysis_timeout";
        throw timeout;
      }
      throw error;
    }finally{clearTimeout(timer)}
  }
  /* ─── CyberNet Text ─── */
  const cyberTextInput=document.getElementById("cyberTextInput"),cyberTextResult=document.getElementById("cyberTextResult"),cyberTextBtn=document.getElementById("cyberTextBtn");
  const cyberTextCount=document.getElementById("cyberTextCount");
  if(cyberTextInput&&cyberTextCount)cyberTextInput.addEventListener("input",()=>{cyberTextCount.textContent=cyberTextInput.value.length});

  function animateScanRing(ringEl,labelEl,statusEl,duration,onDone){
    if(!ringEl||!labelEl)return onDone?.();
    const circumference=276;if(statusEl)statusEl.textContent="Scanning…";ringEl.style.transitionDuration=`${duration}ms`;ringEl.style.strokeDashoffset=circumference;
    requestAnimationFrame(()=>{ringEl.style.strokeDashoffset=0});
    const started=performance.now();
    function tick(now){const pct=Math.min(100,((now-started)/duration)*100);labelEl.textContent=Math.round(pct)+"%";if(pct<100)requestAnimationFrame(tick);else{if(statusEl)statusEl.textContent="Deep analysis…";onDone?.()}}
    requestAnimationFrame(tick);
  }
  function prependScan(listId,mainText,result){
    const list=document.getElementById(listId);if(!list)return;
    const meta=riskMeta(result);const li=document.createElement("li");
    li.innerHTML=`<span class="scan-list-main">${escapeHTML(mainText)}</span><span class="risk-tag ${meta.cls}">${meta.label}</span>`;
    list.insertBefore(li,list.firstChild);if(list.children.length>4)list.removeChild(list.lastChild);
  }
  function riskMeta(result){
    // Follows the score, matching the verdict shown in the report itself (see
    // getDanger). Tagging every unconfirmed read "High Risk" put that label on
    // ordinary safe items and drained it of meaning. Every score from 32 is a
    // SCAM verdict, so the tag always reads "Scam"; only its colour is stronger
    // from 60 (display only, thresholds unchanged).
    if(result.score>=60)return{label:"Scam",cls:"risk-tag-danger"};
    if(result.score>=32)return{label:"Scam",cls:"risk-tag-warning"};
    if(result.kind==="link"&&!result.officialBrand)return window.CyberNetEngine.linkNeedsCaution(result)?{label:"Can't Confirm",cls:"risk-tag-warning"}:{label:"Low Risk",cls:"risk-tag-safe"};
    return{label:"Low Visible Risk",cls:"risk-tag-safe"};
  }

/*@web*/  /* Guest Quick Scans (owner, 2 Nov 2026; for every signed-out visitor since 18 Nov 2026, when the sign-in
     wall went): three Quick Scans (text, link or image) in this browser before creating an account. Quick
     Scan runs in the browser, so nothing is counted on the server: the count is kept in localStorage
     (cn-guest-scans). The head snippet (index.html) sets cn-guest=1 for every signed-out visitor. After
     the third result the card under it says it was the last free check; the next scan opens the sign-up
     card with a notice (never over a result the visitor is still reading). */
  const GUEST_SCANS=3;
  function guestChosen(){try{return localStorage.getItem("cn-guest")==="1"}catch{return false}}
  function guestScansLeft(){try{return guestChosen()?Math.max(0,GUEST_SCANS-(Number(localStorage.getItem("cn-guest-scans"))||0)):0}catch{return 0}}
  function guestScanUsed(){try{localStorage.setItem("cn-guest-scans",String((Number(localStorage.getItem("cn-guest-scans"))||0)+1))}catch{}}
  function exampleScanFresh(){const t=Number(window.CN_exampleScan)||0;return t>0&&Date.now()-t<8000}
  function guestCanScan(){return isSignedIn()||exampleScanFresh()||guestScansLeft()>0}
  function askForAccount(){
    const offer=document.getElementById("cnGateGuest");if(offer)offer.hidden=true;
    openAuthModal("signup");
    if(guestChosen())setAuthNotice(`You've used your ${GUEST_SCANS} free checks`,"Thanks for trying CyberNet AI. Create a free account to keep checking messages and links. It takes a few seconds.","info");
  }
  /* Under a guest's result (18 Nov 2026, growth brief step 4): a compact card right under the verdict and its
     plain summary, never over it. What a free account adds (only what Free really has: 3 Analysis AI
     explanations and 5 Quick Scans a day, 1 Recovery case), how many free checks are left, "Create a free
     account" (opens the sign-up card, which counts signup_open) and "Not now" (removes the card for this
     result). A new result draws a new card; each result has at most one. */
  function guestNote(box){
    if(isSignedIn()||!box||!guestChosen())return;
    box.querySelector(".cn-save-card")?.remove();
    const left=guestScansLeft();
    const card=document.createElement("div");
    card.className="cn-save-card";
    card.setAttribute("role","group");
    card.setAttribute("aria-labelledby","cnSaveCardHead");
    card.innerHTML=`<p class="cn-save-head" id="cnSaveCardHead">${left>0?"Want the full AI explanation of this message?":"You've used your 3 free checks without an account"}</p>
      <p class="cn-save-text">A free account adds Analysis AI, which explains the warning signs in plain words (3 a day), 5 Quick Scans a day and a Recovery plan if something already went wrong.</p>
      <p class="cn-guest-left">${left>0?`${left} free check${left===1?"":"s"} left without an account.`:"Create a free account to keep checking. It takes a few seconds."}</p>
      <div class="cn-save-actions"><button type="button" class="primary-btn" data-guest-signup>Create a free account</button><button type="button" class="cn-save-later" data-guest-later>Not now</button></div>${appLinkHtml(left>0?"web_result":"web_wall")}`;
    card.querySelector("[data-guest-signup]").addEventListener("click",()=>openAuthModal("signup"));
    card.querySelector("[data-guest-later]").addEventListener("click",()=>{card.remove()});
    const summary=box.querySelector(".plain-summary");
    if(summary&&summary.parentNode)summary.insertAdjacentElement("afterend",card);
    else box.appendChild(card);
  }
  /* iPhone app link (growth, 24 Nov 2026). The website had no route to the App Store. Under a guest's result
     card: "Get the free iPhone app" with Apple's campaign tag (ct=web_result, or web_wall after the last free
     check), so App Store Connect > App Analytics > Sources counts downloads per placement. Only benefits the
     app really has (Share extension, camera QR scan). Not shown on Android, nor where the time zone is in the
     EU: the app is not on the EU App Store until Apple approves the trader declaration (a rough location
     guess, free and private; a wrong guess only shows or hides one link). The click is a GA4 event
     (app_click, after cookie consent only); the first-party funnel is unchanged (its event list is fixed
     on the server). The official Apple badge artwork is an owner download; until then this is a text link. */
  const APP_STORE_URL="https://apps.apple.com/app/cybernet-ai/id6828596086";
  const EU_TIME_ZONES=/^(?:Europe\/(?:Amsterdam|Athens|Berlin|Bratislava|Brussels|Bucharest|Budapest|Busingen|Copenhagen|Dublin|Helsinki|Lisbon|Ljubljana|Luxembourg|Madrid|Malta|Mariehamn|Nicosia|Paris|Prague|Riga|Rome|Sofia|Stockholm|Tallinn|Vienna|Vilnius|Warsaw|Zagreb)|Asia\/(?:Nicosia|Famagusta)|Atlantic\/(?:Azores|Canary|Madeira)|Africa\/Ceuta)$/;
  function appLinkAllowed(){
    try{
      if(/Android/i.test(navigator.userAgent||""))return false;
      return !EU_TIME_ZONES.test(Intl.DateTimeFormat().resolvedOptions().timeZone||"");
    }catch{return true}
  }
  function appLinkHtml(ct){
    if(!appLinkAllowed())return"";
    return `<p class="cn-app-line"><a class="cn-app-link" href="${APP_STORE_URL}?ct=${ct}" target="_blank" rel="noopener" data-cn-app="${ct}">Get the free iPhone app</a><span>Check a link or screenshot right from the Share button, or scan a QR code with your camera.</span></p>`;
  }
  document.addEventListener("click",e=>{const a=e.target&&e.target.closest?e.target.closest("a[data-cn-app]"):null;if(a)track("app_click",{placement:a.getAttribute("data-cn-app")})});
  /* "Warn a friend or family member" (growth, 24 Nov 2026): under a SCAM verdict only (a shared "low risk" could
     read as a promise). It shares a fixed sentence and a link to the free checker, NEVER the message, link or
     picture that was checked: those can hold private data. The native share sheet where there is one, else the
     sentence and link are copied. utm_source=share lands the friend on Quick Scan (try-first) and is kept as
     their signup_source. GA4 event share_verdict. */
  const SHARE_URL="https://cybernetai.app/?try=1&utm_source=share&utm_medium=verdict";
  const SHARE_TEXT="I checked a message with CyberNet AI and it showed scam warning signs. Got something like it? Check it free:";
  function shareWarning(box,result){
    if(!box||!result||riskMeta(result).label!=="Scam")return;
    box.querySelector(".cn-share-line")?.remove();
    const line=document.createElement("p");
    line.className="cn-share-line";
    line.innerHTML=`<button type="button" class="cn-share-btn">Warn a friend or family member</button><span class="cn-share-done" role="status" aria-live="polite"></span>`;
    const done=line.querySelector(".cn-share-done");
    line.querySelector("button").addEventListener("click",async()=>{
      track("share_verdict",{});
      if(navigator.share){
        try{await navigator.share({title:"CyberNet AI",text:SHARE_TEXT,url:SHARE_URL});return}
        catch(err){if(err&&err.name==="AbortError")return}
      }
      try{await navigator.clipboard.writeText(`${SHARE_TEXT} ${SHARE_URL}`);done.textContent="Copied. Paste it in a chat."}
      catch{done.textContent=SHARE_URL}
    });
    const summary=box.querySelector(".plain-summary");
    if(summary&&summary.parentNode)summary.insertAdjacentElement("afterend",line);
    else box.appendChild(line);
  }
  /* After every Quick Scan result: the funnel step (guest or account), the GA4 scan event, the guest card and,
     under a SCAM verdict, the warn-someone button (right under the summary, above the guest card). */
  function afterQuickScan(box,type,result){
    const guest=!isSignedIn();
    cnFunnel(guest?"scan_guest":"scan_account");
    track("scan",{type,guest});
    if(guest)guestNote(box);
    shareWarning(box,result);
  }
  async function checkQuickScanQuota(){
    /* A Try chip on Home (20-scanbox.js) runs our own example: for a guest it does not use a free check, even
       with none left, since nothing of the visitor's is checked. The mark is read once and lapses after 8 s. */
    const example=exampleScanFresh();window.CN_exampleScan=0;
    if(!isSignedIn()){
      if(example)return{allowed:true,guest:true,example:true};
      if(guestScansLeft()<=0)return{allowed:false,message:"You've used your free scans. Create a free account to keep scanning."};
      guestScanUsed();
      updateAccountUI();
      return{allowed:true,guest:true};
    }
    try{
      const res=await fetch("/api/quickscan-usage",{method:"POST",headers:authHeaders()});
      const data=await res.json().catch(()=>({}));
      if(!res.ok){
        appState.quickScanUsage={used:Number(data.used)||0,limit:Number(data.limit)||5,plan:data.plan||"free"};
        updateAccountUI();
        if(res.status===429&&data.code==="daily_limit_reached")showLimitDialog({kind:"quickscan",usage:{plan:data.plan,limit:data.limit}});
        return{allowed:false,message:data.error||"Daily Quick Scan limit reached. Upgrade to Pro for unlimited scans."};
      }
      appState.quickScanUsage={used:Number(data.used)||0,limit:Number(data.limit)||5,plan:data.plan||"free"};
      updateAccountUI();
      return{allowed:true};
    }catch{
      return{allowed:false,message:"Could not check your Quick Scan usage right now. Please try again."};
    }
  }/*@end-web*//*@ios async function checkQuickScanQuota(){return{allowed:true}} @end-ios*/

  if(cyberTextBtn&&cyberTextInput&&cyberTextResult)cyberTextBtn.addEventListener("click",async()=>{
/*@web*/    if(!guestCanScan()){askForAccount();return}/*@end-web*/
    const text=cyberTextInput.value.trim();if(!text){cyberTextResult.innerHTML=`<span class="warning">Paste a suspicious message first.</span>`;return}
    cyberTextBtn.disabled=true;
    if(!await scanEngineReady()){cyberTextResult.innerHTML=`<span class="warning">${ENGINE_MISSING}</span>`;cyberTextBtn.disabled=false;return}
    // The quota check and the ring run together; the result (computed locally
    // in a few ms) is only shown once the server has allowed this scan.
    const quotaCheck=checkQuickScanQuota();
    const ring=document.getElementById("textScanRing"),label=document.getElementById("textScanLabel"),status=document.getElementById("textScanStatus");
    // On a refused scan the ring and its labels go back to how they were.
    const statusBefore=status?status.textContent:"",labelBefore=label?label.textContent:"",ringBefore=ring?ring.style.strokeDashoffset:"";
    const isBareLink=detectChatContentType(text)==="link";
    animateScanRing(ring,label,status,400,async()=>{
      const quota=await quotaCheck;
      if(!quota.allowed){
        cyberTextResult.innerHTML=`<span class="warning">${escapeHTML(quota.message)}</span>`;
        if(ring)ring.style.strokeDashoffset=ringBefore||276;
        if(label)label.textContent=labelBefore||"0%";
        if(status)status.textContent=statusBefore||"Ready to scan";
        cyberTextBtn.disabled=false;
        return;
      }
      const result=isBareLink?analyzeLinkRules(text):analyzeTextRules(text);
      const note=isBareLink
        ?/*@web*/"This looked like a link rather than a message, so CyberNet AI analyzed it with the link engine for a more accurate result. Use Link Detection directly next time for the same result."/*@end-web*//*@ios "This looked like a link rather than a message, so CyberNet AI checked it with the link engine, which reads web addresses more closely. Use Link Detection directly next time for the same result." @end-ios*/
        :/*@web*/"Local protection scan complete. Use Analysis AI for a deeper, AI-assisted check."/*@end-web*//*@ios "Check on your iPhone complete. Use Analysis AI for a deeper, AI-assisted check." @end-ios*/;
      showReport(cyberTextResult,result.score,result.scamType,result.reasons,result.advice,{...result,note,previewHtml:isBareLink?renderLinkPreview(text,result):renderLinksFound(result.links||[])});
/*@web*/      afterQuickScan(cyberTextResult,isBareLink?"link":"text",result);/*@end-web*/
      prependScan("textScanList",`“${text.slice(0,42)}${text.length>42?"…":""}”`,result);
      reportTeamActivity({kind:"quick_scan",scanType:isBareLink?"link":"text",content:text,result:quickScanLogResult(result)});
      if(status)status.textContent="Local scan complete";
      cyberTextBtn.disabled=false;
    });
  });

  /* ─── CyberNet Link ─── */
  const cyberLinkInput=document.getElementById("cyberLinkInput"),cyberLinkResult=document.getElementById("cyberLinkResult"),cyberLinkBtn=document.getElementById("cyberLinkBtn");
  if(cyberLinkBtn&&cyberLinkInput&&cyberLinkResult)cyberLinkBtn.addEventListener("click",async()=>{
/*@web*/    if(!guestCanScan()){askForAccount();return}/*@end-web*/
    const link=cyberLinkInput.value.trim();if(!link){cyberLinkResult.innerHTML=`<span class="warning">Paste a suspicious link first.</span>`;return}
    cyberLinkBtn.disabled=true;
    const engineReady=await scanEngineReady();
    cyberLinkBtn.disabled=false;
    if(!engineReady){cyberLinkResult.innerHTML=`<span class="warning">${ENGINE_MISSING}</span>`;return}
    // Plain sentences used to be parsed as an "encoded URL" and scored, which
    // read as a verdict on nothing. Only web addresses get a report.
    if(!looksLikeWebAddress(link)){cyberLinkResult.innerHTML=`<span class="warning">That doesn't look like a web address. Paste the full link, for example https://example.com/page.</span>`;return}
    runScan(cyberLinkBtn,cyberLinkResult,async()=>{
      const result=analyzeLinkRules(link);
      showReport(cyberLinkResult,result.score,result.scamType,result.reasons,result.advice,{...result,note:"Local structural URL scan complete. Use Analysis AI for a deeper, AI-assisted check.",previewHtml:renderLinkPreview(link,result)});
      prependScan("linkScanList",link.slice(0,52),result);/*@web*/afterQuickScan(cyberLinkResult,"link",result);/*@end-web*/
      reportTeamActivity({kind:"quick_scan",scanType:"link",content:link,result:quickScanLogResult(result)});
    },300,checkQuickScanQuota());
  });

  /* ─── CyberNet Image (efficient QR + secure vision analysis) ─── */
  const cyberImageInput=document.getElementById("cyberImageInput"),cyberImageResult=document.getElementById("cyberImageResult"),cyberDropZone=document.getElementById("cyberDropZone");
  let jsQRLoader=null;
  function ensureJsQR(){
    if(typeof window.jsQR==="function")return Promise.resolve(window.jsQR);
    if(jsQRLoader)return jsQRLoader;
    // A failed load is forgotten so the next image tries again instead of
    // reusing the rejected promise for the rest of the visit.
    // Self-hosted (security audit Nov 2026, WEB-2/SUP-2): the same jsQR 1.4.0 file the iOS app ships,
    // byte-identical to the npm/jsDelivr copy (public/ui/vendor/NOTICE.txt), so no CDN can swap it.
    jsQRLoader=new Promise((resolve,reject)=>{const script=document.createElement("script");script.src=/*@web*/"/ui/vendor/jsQR-1.4.0.js"/*@end-web*//*@ios "vendor/jsQR.js" @end-ios*/;script.async=true;script.onload=()=>resolve(window.jsQR);script.onerror=()=>{script.remove();jsQRLoader=null;reject(new Error("QR decoder failed to load"))};document.head.appendChild(script)});
    return jsQRLoader;
  }
  // Fetch the QR decoder as soon as someone heads for an image upload, so the
  // CDN round trip is not added to the scan itself.
  function warmJsQR(){ensureJsQR().catch(()=>{})}
  for(const id of ["cyberDropZone","chatAttachBtn"]){
    const el=document.getElementById(id);
    if(el)["pointerenter","focusin","touchstart"].forEach(type=>el.addEventListener(type,warmJsQR,{once:true,passive:true}));
  }
  async function imageToCanvas(file,maxSide=1400){
    let source,width,height,cleanup=()=>{};
    if("createImageBitmap" in window){source=await createImageBitmap(file);width=source.width;height=source.height;cleanup=()=>source.close?.()}
    else{source=await new Promise((resolve,reject)=>{const img=new Image();const objectUrl=URL.createObjectURL(file);img.onload=()=>{URL.revokeObjectURL(objectUrl);resolve(img)};img.onerror=()=>{URL.revokeObjectURL(objectUrl);reject(new Error("Image decode failed"))};img.src=objectUrl});width=source.naturalWidth;height=source.naturalHeight}
    const scale=Math.min(1,maxSide/Math.max(width,height));
    const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    const ctx=canvas.getContext("2d",{willReadFrequently:true,alpha:false});ctx.drawImage(source,0,0,canvas.width,canvas.height);cleanup();
    return{canvas,ctx,width:canvas.width,height:canvas.height};
  }
  async function decodeQRFromFile(file){
    try{const qr=await ensureJsQR();const image=await imageToCanvas(file,1300);const data=image.ctx.getImageData(0,0,image.width,image.height);const code=qr(data.data,data.width,data.height,{inversionAttempts:"attemptBoth"});return{qrData:code?.data||"",width:image.width,height:image.height,canvas:image.canvas}}catch{return{qrData:"",width:0,height:0,canvas:null}}
  }
  async function decodeQRFromDataUrl(dataUrl){
    if(!dataUrl)return{qrData:"",width:0,height:0,canvas:null};
    try{
      const qr=await ensureJsQR();
      const img=await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=reject;image.src=dataUrl});
      const maxSide=1300;
      const scale=Math.min(1,maxSide/Math.max(img.naturalWidth,img.naturalHeight));
      const canvas=document.createElement("canvas");
      canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
      const ctx=canvas.getContext("2d",{willReadFrequently:true,alpha:false});
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const data=ctx.getImageData(0,0,canvas.width,canvas.height);
      const code=qr(data.data,data.width,data.height,{inversionAttempts:"attemptBoth"});
      return{qrData:code?.data||"",width:canvas.width,height:canvas.height,canvas};
    }catch{return{qrData:"",width:0,height:0,canvas:null}}
  }
  async function compressImage(file,maxSide=1280,quality=.8){
    const mobile=window.matchMedia?.("(max-width: 700px)").matches;
    const image=await imageToCanvas(file,mobile?900:maxSide);return image.canvas.toDataURL("image/jpeg",mobile ? .72 : quality);
  }
  async function handleCyberImage(file){
    if(!file||!cyberImageResult)return;
    if(!file.type.startsWith("image/")){cyberImageResult.innerHTML=`<span class="warning">Please upload a JPG, PNG, or WEBP image.</span>`;return}
    if(file.size>10*1024*1024){cyberImageResult.innerHTML=`<span class="warning">The image must be smaller than 10 MB.</span>`;return}
    if(!await scanEngineReady()){cyberImageResult.innerHTML=`<span class="warning">${ENGINE_MISSING}</span>`;return}
    // The QR decode runs while the quota check is in flight; nothing is shown
    // (preview, result, scan list, team log) unless the server allows the scan.
    cyberImageResult.innerHTML=`<div class="scanning-placeholder"><span class="scanning-placeholder-text">Inspecting QR and visual signals</span><div class="scan-dots"><span></span><span></span><span></span></div></div>`;
    const [quota,decoded]=await Promise.all([checkQuickScanQuota(),decodeQRFromFile(file)]);
    if(!quota.allowed){
      cyberImageResult.innerHTML=`<span class="warning">${escapeHTML(quota.message)}</span>`;
      return;
    }
    if(cyberDropZone){const old=cyberDropZone.querySelector(".upload-preview");old?.remove();const preview=document.createElement("div");preview.className="upload-preview";const url=URL.createObjectURL(file);preview.innerHTML=`<img src="${url}" alt="Uploaded preview" decoding="async"><span class="upload-preview-label">${escapeHTML(file.name)}</span>`;preview.querySelector("img").onload=()=>URL.revokeObjectURL(url);cyberDropZone.appendChild(preview)}
    let qrResult=null,qrKind="";
    if(decoded.qrData)({kind:qrKind,result:qrResult}=analyzeQrPayload(decoded.qrData));
    const result=analyzeImageRules(file,{...decoded,qrResult});
    // With no QR code there is nothing in the picture this path can actually
    // read, so hand it to Analysis AI rather than showing a verdict built from
    // the filename alone. Opted in here, not inside analyzeImageRules, because
    // the Analysis AI page reuses that function for its own pre-analysis.
    showReport(cyberImageResult,result.score,result.scamType,result.reasons,result.advice,{...result,needsDeepScan:!decoded.qrData,note:/*@web*/"Local QR and file checks complete. Use Analysis AI for a deeper, AI-assisted check."/*@end-web*//*@ios "Check on your iPhone complete. Use Analysis AI for a deeper, AI-assisted check." @end-ios*/,previewHtml:decoded.qrData?renderQrPreview(decoded.qrData,qrKind,qrResult):""});
    prependScan("imageScanList",file.name,result);/*@web*/afterQuickScan(cyberImageResult,"image",decoded.qrData?result:null);/*@end-web*/
    reportTeamActivity({kind:"quick_scan",scanType:"image",content:"",fileName:file.name,qr:decoded.qrData?{kind:qrKind,data:decoded.qrData}:null,result:quickScanLogResult(result,{needsDeepScan:!decoded.qrData})});
  }
/*@web*/  if(cyberDropZone)cyberDropZone.addEventListener("click",e=>{if(!guestCanScan()){e.preventDefault();askForAccount()}});/*@end-web*/
  if(cyberImageInput)cyberImageInput.addEventListener("change",()=>{/*@web*/if(!guestCanScan()){cyberImageInput.value="";askForAccount();return}/*@end-web*/handleCyberImage(cyberImageInput.files[0])});
  if(cyberDropZone&&cyberImageInput){
    cyberDropZone.addEventListener("dragover",e=>{e.preventDefault();cyberDropZone.classList.add("drag-over")});
    cyberDropZone.addEventListener("dragleave",()=>cyberDropZone.classList.remove("drag-over"));
    cyberDropZone.addEventListener("drop",e=>{e.preventDefault();cyberDropZone.classList.remove("drag-over");/*@web*/if(!guestCanScan()){askForAccount();return}/*@end-web*/const f=e.dataTransfer.files[0];if(f)handleCyberImage(f)});
  }

  /* ─── Detect tabs (CyberNet Features page) ─── */
  document.querySelectorAll(".detect-tab").forEach(tab=>{
    tab.addEventListener("click",()=>{
      document.querySelectorAll(".detect-tab").forEach(t=>t.classList.remove("active"));
      tab.classList.add("active");
      const targetPanel=tab.dataset.tab;
      document.querySelectorAll(".detect-panel").forEach(p=>p.classList.toggle("active",p.dataset.panel===targetPanel));
      runRevealAnimation();
    });
  });


  /* ─── Secure backend and account status ─── */
  const aiApiStatus=document.getElementById("aiApiStatus");
  const testApiKeyBtn=document.getElementById("testApiKeyBtn");
  const aiConnPill=document.getElementById("aiConnPill");
  const aiReqLeft=document.getElementById("aiReqLeft");
  const aiModelName=document.getElementById("aiModelName");

  async function checkAnalysisService(force=false){
    if(!force&&Date.now()-serviceState.lastChecked<30000&&serviceState.online!==null)return serviceState.online;
    if(aiConnPill){aiConnPill.textContent="Checking…";aiConnPill.className="status-pill status-pill-warn"}
    try{
      const res=await fetch(ANALYSIS_ENDPOINT,{headers:authHeaders({Accept:"application/json"}),cache:"no-store"});
      const data=await res.json().catch(()=>({}));
      if(!res.ok)throw new Error(data.error||"Service unavailable");
      serviceState.online=Boolean(data.online);
      serviceState.aiEnabled=Boolean(data.aiEnabled);
      serviceState.model=data.model||"Server-selected";
      serviceState.reputation=Boolean(data.reputationEnabled);
      serviceState.lastChecked=Date.now();
      if(aiModelName)aiModelName.textContent=serviceState.model;
      if(force||!appState.accountReady)await refreshAccountStatus();else updateAccountUI();
      return true;
    }catch(error){
      serviceState.online=false;
      serviceState.lastChecked=Date.now();
      if(aiModelName)aiModelName.textContent="Service unavailable";
      if(aiApiStatus)aiApiStatus.innerHTML=`<span class="warning">${escapeHTML(friendlyNetworkError(error)||error.message||"The secure analysis service is unavailable.")}</span>`;
      if(aiConnPill){aiConnPill.textContent=isSignedIn()?"Account online":"Signed out";aiConnPill.className="status-pill status-pill-warn"}
      if(aiReqLeft)aiReqLeft.textContent=isSignedIn()?String(appState.usage.remaining||0):"—";
      return false;
    }
  }

  if(testApiKeyBtn)testApiKeyBtn.addEventListener("click",()=>checkAnalysisService(true));
  setTimeout(()=>checkAnalysisService(),650);

  /* ─── Chat interface ─── */
  const chatMessages=document.getElementById("chatMessages"),chatInput=document.getElementById("chatInput"),chatSendBtn=document.getElementById("chatSendBtn"),chatInputRowUnified=document.getElementById("chatInputRowUnified"),aiImageInput=document.getElementById("aiImageInput"),chatAttachBtn=document.getElementById("chatAttachBtn"),chatAttachPreview=document.getElementById("chatAttachPreview"),chatAttachThumb=document.getElementById("chatAttachThumb"),chatAttachName=document.getElementById("chatAttachName"),chatAttachRemove=document.getElementById("chatAttachRemove");
  let pendingAttachment=null;
  function addChatBubble(role,html){
    if(!chatMessages)return null;const bubble=document.createElement("div");bubble.className="chat-bubble "+(role==="user"?"chat-bubble-user":"chat-bubble-ai");bubble.innerHTML=`<div class="chat-bubble-inner">${html}</div>`;chatMessages.appendChild(bubble);chatMessages.scrollTop=chatMessages.scrollHeight;return bubble;
  }
  function canStartAiAnalysis(){
    if(!isSignedIn()){
      openAuthModal("signup");
      addChatBubble("ai",`<span class="warning">Create a free account or sign in before running AI analysis.</span>`);
      return false;
    }
    if(Number(appState.usage.remaining)<=0){
      addChatBubble("ai",/*@web*/`<span class="warning">You have reached today's ${appState.usage.limit||5}-analysis limit.</span><button class="report-download-btn" data-upgrade-now>View Pro options</button>`/*@end-web*//*@ios `<span class="warning">You've used today's AI explanations. ${escapeHTML(aiResetText())}</span>` @end-ios*/);
/*@web*/      showLimitDialog({kind:"ai",usage:appState.usage});/*@end-web*/
      return false;
    }
    return true;
  }

  function downloadSecurityReport(result,type,content){
    const timestamp=new Date().toLocaleString();
    const evidence=(result.reasons||[]).map(item=>`<li>${escapeHTML(item)}</li>`).join("");
    const actions=(result.advice||[]).map(item=>`<li>${escapeHTML(item)}</li>`).join("");
    const html=`<!doctype html><html><head><meta charset="utf-8"><title>CyberNet AI Security Report</title><style>body{font-family:Arial,sans-serif;max-width:800px;margin:40px auto;padding:0 24px;color:#102033}h1{color:#086b85}section{margin:28px 0;padding:18px;border:1px solid #d9e8ef;border-radius:12px}.score{font-size:34px;font-weight:800}small{color:#607487}li{margin:8px 0;line-height:1.5}</style></head><body><h1>CyberNet AI Security Report</h1><small>${escapeHTML(timestamp)} · ${escapeHTML(type.toUpperCase())} analysis</small><section><div class="score">${Math.round(result.score)}/100</div><h2>${escapeHTML(result.scamType||"Security analysis")}</h2><p>${escapeHTML(result.note||"")}</p></section><section><h2>Evidence</h2><ul>${evidence||"<li>No decisive evidence recorded.</li>"}</ul></section><section><h2>Recommended actions</h2><ol>${actions||"<li>Verify the content through an official channel.</li>"}</ol></section><section><h2>Submitted content</h2><p>${escapeHTML(String(content||"").slice(0,3000))}</p></section><small>CyberNet AI provides risk guidance, not a guarantee of safety.</small></body></html>`;
    const blob=new Blob([html],{type:"text/html;charset=utf-8"});
    const url=URL.createObjectURL(blob);
    const anchor=document.createElement("a");
    anchor.href=url;
    anchor.download=`cybernet-ai-report-${Date.now()}.html`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  const DIAGNOSTIC_STAGES={
    link:["Analyzing link structure and domain patterns…","Running CyberNet AI deep analysis…","Cross-checking the evidence…"],
    image:["Decoding QR and visual signals…","Running CyberNet AI vision analysis…","Cross-checking the evidence…"],
    text:["Parsing language and structural signals…","Running CyberNet AI deep analysis…","Cross-checking the evidence…"]
  };
  function runDiagnosticAnimation(container,type){
    const stages=DIAGNOSTIC_STAGES[type]||DIAGNOSTIC_STAGES.text;
    let index=0;
    function render(){
      container.innerHTML=`
        <div class="diagnostic-progress">
          <div class="diagnostic-progress-head">
            <span class="diagnostic-spinner"></span>
            <span class="diagnostic-progress-text">${escapeHTML(stages[index])}</span>
          </div>
          <div class="diagnostic-progress-steps">
            ${stages.map((s,i)=>`<div class="diagnostic-step ${i<index?"done":i===index?"active":""}"><span class="diagnostic-step-dot">${i<index?"✓":""}</span>${escapeHTML(s.replace("…",""))}</div>`).join("")}
          </div>
        </div>`;
    }
    render();
    const interval=setInterval(()=>{if(index<stages.length-1){index++;render()}},1300);
    return ()=>clearInterval(interval);
  }

  /*
    Mirrors AI_CONFIDENCE_SKIP_THRESHOLD in analyze.mts. The server treats a
    deterministic result at or above this confidence as good enough to answer
    with on its own — good enough to skip calling the model at all. Below it,
    the deterministic layer is a stand-in, not an answer.
  */
  const DETERMINISTIC_TRUST_FLOOR=70;

  function showAnalysisIncomplete(resultBox){
    resultBox.className=resultBox.className.replace(/result-has-\w+/g,"").trim();
    resultBox.classList.add("result-has-uncertain");
    resultBox.innerHTML=`<div class="scan-report">
      <div class="verdict-headline verdict-headline-uncertain">
        <span class="verdict-headline-icon">↻</span>
        <span class="verdict-headline-text">COULDN'T COMPLETE THIS ANALYSIS</span>
      </div>
      <div class="verdict-note"><span>ⓘ</span><p>CyberNet AI could not finish reading this one, so it is not going to guess. Saying "not a scam" on an analysis that did not actually run would be worse than saying nothing.</p></div>
      <div class="report-body">
        <div class="report-col"><div class="report-col-title"><span class="col-safe">→</span> What to do</div><ul class="report-list safe-list"><li><strong>Send it again.</strong> This is usually momentary, and a retry normally works.</li><li>This attempt was not counted against your daily analyses.</li></ul></div>
        <div class="report-col"><div class="report-col-title"><span class="col-warn">⚠</span> Until it works</div><ul class="report-list"><li>Treat the message as unverified.</li><li>Do not click links, share codes, or send money based on it.</li><li>Check with the organisation through a number or app you already trust.</li></ul></div>
      </div>
    </div>`;
  }

  function showDiagnosticReport(resultBox,result,type,decodedQr){
    /*
      The AI did not run and the deterministic layer is not confident enough to
      speak for it, so no verdict is shown. This path exists because a real
      phishing SMS was scored 0/100 at confidence 35 by the deterministic engine
      and presented as NOT A SCAM — asserting safety from a fallback that never
      analysed the content is the one failure direction a security tool cannot
      afford. Refunding the usage already happens server-side.
    */
    if(!result.aiUsed&&clamp(result.confidence)<DETERMINISTIC_TRUST_FLOOR){
      showAnalysisIncomplete(resultBox);
      return;
    }
    // A follow-up is an answer about an earlier item, not a new verdict, so it
    // reads as one: the question, the answer, and what to do - no score line.
    if(result.isFollowUp){
      resultBox.className=resultBox.className.replace(/result-has-\w+/g,"").trim();
      resultBox.innerHTML=`
        <div class="diagnostic-report diagnostic-followup">
          <div class="diagnostic-followup-head">💬 About your earlier message <span class="diagnostic-followup-tag">${escapeHTML(String(result.scamType||"").replace(/^Follow-up\s*·\s*/,""))}</span></div>
          <div class="diagnostic-note"><p>${escapeHTML(result.note||"")}</p></div>
          ${unique(result.advice||[]).length?`<div class="diagnostic-body"><div class="diagnostic-col"><h5>What You Should Do</h5><ul class="diagnostic-actions">${unique(result.advice).slice(0,6).map(a=>`<li>${escapeHTML(a)}</li>`).join("")}</ul></div></div>`:""}
        </div>`;
      return;
    }
    const uncertain=Boolean(result.uncertain||result.verdict==="inconclusive");
    const danger=getDanger(result.score,result);
    const isSafe=danger.css==="safe";
    const isUnverified=danger.css==="uncertain";
    const plain=window.CyberNetEngine.plainSummary(result,{fallbackText:result.summary||""});
    const previewUrl=type==="link"?result.previewUrl:decodedQr&&/^https?:\/\//i.test(decodedQr)?decodedQr:null;
    resultBox.className=resultBox.className.replace(/result-has-\w+/g,"").trim();
    resultBox.classList.add(`result-has-${danger.css}`);
    resultBox.innerHTML=`
      <div class="diagnostic-report">
        <div class="verdict-headline verdict-headline-${danger.css}">
          <span class="verdict-headline-icon">${danger.css==="uncertain"?"?":isSafe?"✓":"✕"}</span>
          <span class="verdict-headline-text">${danger.headline}</span>
        </div>
        ${renderPlainSummary(plain)}
        ${result.previewHtml||(decodedQr?renderQrPreview(decodedQr,/^https?:\/\//i.test(decodedQr)?"url":"text",null):"")}
        ${DETAILS_TOGGLE}
        <div class="report-details" hidden>
          <div class="diagnostic-report-head">
            <span class="diagnostic-scam-type">${escapeHTML(result.scamType)}</span>
            <span class="diagnostic-score">${clamp(Math.round(result.score))}<span>/100</span></span>
          </div>
          <div class="diagnostic-note"><p>${escapeHTML(result.note||"")}</p></div>
          ${unique(result.counterEvidence||[]).length?`<div class="diagnostic-counter"><strong>Reasons this might be okay</strong><ul>${unique(result.counterEvidence).slice(0,5).map(item=>`<li>${escapeHTML(item)}</li>`).join("")}</ul></div>`:""}
          <div class="diagnostic-body">
            <div class="diagnostic-col"><h5>${(isSafe||isUnverified)?"What the scan checked":"Technical warning signs"}</h5><ul>${unique(result.reasons).slice(0,10).map(r=>`<li>${escapeHTML(r)}</li>`).join("")||"<li>Nothing unusual was found.</li>"}</ul></div>
            <div class="diagnostic-col"><h5>Safety steps</h5><ul class="diagnostic-actions">${unique(result.advice).slice(0,8).map(a=>`<li>${escapeHTML(a)}</li>`).join("")}</ul></div>
          </div>
        </div>
      </div>`;
    hydratePreviews(resultBox);
  }

  async function loadScreenshotPreview(container,url){
    if(!container)return;
    try{
      const res=await fetch("/api/screenshot-preview",{method:"POST",headers:authHeaders({"Content-Type":"application/json"}),body:JSON.stringify({url})});
      const data=await res.json().catch(()=>({}));
      // The site did not load (no such address, or it is down): say so instead
      // of showing a picture of a browser error page. The verdict is unchanged.
      if(res.ok&&data.unreachable){
        container.innerHTML=`
          <div class="dest-shot-unreachable" role="status">
            <strong>Preview not available.</strong>
            <p class="dest-shot-note">We couldn't open this page to show a picture of it. This doesn't change the verdict above.</p>
          </div>
        `;
        return;
      }
      if(!res.ok||!data.screenshot){/*@web*/container.remove();/*@end-web*//*@ios container.innerHTML=`<p class="dest-shot-note" role="status">${escapeHTML(data.error||"Couldn't show a picture of this page right now. Please try again later.")}</p>`; @end-ios*/return}
      const wwwNote=data.wwwFallback&&data.shownHost&&data.requestedHost?`<p class="screenshot-disclaimer dest-shot-www">Showing ${escapeHTML(data.shownHost)}: ${escapeHTML(data.requestedHost)} on its own doesn't load.</p>`:"";
      container.innerHTML=`
        <strong>📷 Here's what this page looks like right now:</strong>
        <img src="${escapeHTML(data.screenshot)}" alt="Preview of the destination page" loading="lazy"/>
        ${wwwNote}
        <p class="screenshot-disclaimer">A screenshot shows what a page looked like at this moment — it doesn't prove the page is safe. A convincing fake login page can look exactly like a real one.</p>
      `;
    }catch{
      /*@web*/container.remove();/*@end-web*//*@ios container.innerHTML=`<p class="dest-shot-note" role="status">Couldn't show a picture of this page right now. Please try again later.</p>`; @end-ios*/
    }
  }



  // The last few turns, sent with each analysis so a follow-up question is
  // answered about the item it refers to.
  const chatHistory=[];
  /* Signing out drops the previous user's turns so they are never sent as another user's history. */
  function resetChatState(){
    chatHistory.length=0;
    if(chatMessages)[...chatMessages.children].slice(1).forEach(node=>node.remove());
  }
  // The server reads at most 14,000 characters; the local engine gets the same
  // slice, since a huge paste could otherwise stall the page in its link scan.
  const MAX_ANALYSIS_CHARS=14000;
  async function analyzeChat(type,content,imageData=""){
    if(!canStartAiAnalysis())return;
    if(!await scanEngineReady()){addChatBubble("ai",`<span class="warning">${ENGINE_MISSING}</span>`);return}
    // Typed messages arrive as "auto": telling a link from text needs the engine.
    if(type==="auto")type=detectChatContentType(content);
    content=String(content||"").slice(0,MAX_ANALYSIS_CHARS);
    let local;
    let serverContent=content;
    let decodedQrForDisplay="";
    let qrKind="",qrResult=null;
    if(type==="image"){
      const decoded=await decodeQRFromDataUrl(imageData);
      if(decoded.qrData){
        decodedQrForDisplay=decoded.qrData;
        ({kind:qrKind,result:qrResult}=analyzeQrPayload(decoded.qrData));
        serverContent=`${content}\n\n[Decoded QR code content: ${decoded.qrData.slice(0,500)}]`;
      }
      local=analyzeImageRules({name:"uploaded-image",size:0},{...decoded,qrResult});
    }else{
      local=type==="link"?analyzeLinkRules(content):analyzeTextRules(content);
    }
    const thinking=addChatBubble("ai",`<div class="diagnostic-progress"></div>`);
    const inner=thinking?.querySelector(".chat-bubble-inner");
    const stopDiagnostic=inner?runDiagnosticAnimation(inner,type):null;
    // Only long enough for the first progress step to register. When the
    // server answers from its rules without the AI (well under a second),
    // the result no longer waits for the full three-step animation.
    const minWait=new Promise(resolve=>setTimeout(resolve,400));
    try{
      const [deep]=await Promise.all([requestDeepAnalysis(type,serverContent,local,imageData,chatHistory.slice(-6)),minWait]);
      if(stopDiagnostic)stopDiagnostic();
      // A follow-up question is answered about the earlier item, so the local
      // engine's read of the question itself has nothing to add. Unless that
      // read is itself a warning (security audit Nov 2026, AI-4): a scam
      // message pretending to be a follow-up then gets the normal report.
      const followUp=Boolean(deep?.isFollowUp)&&!["suspicious","malicious"].includes(local?.verdict);
      const result=followUp?{...deep,scamType:`Follow-up · ${deep.scamType}`}:{...mergeAnalysis(local,deep),isFollowUp:false};
      if(type==="link")result.previewUrl=/^https?:\/\//i.test(content)?content:`https://${content}`;
      if(deep?.teamLogId)reportTeamActivity({kind:"analysis_shown",logId:deep.teamLogId,shown:{score:clamp(Math.round(result.score)),label:followUp?"FOLLOW-UP":getDanger(result.score,result).headline,threatType:result.scamType}});
      result.previewHtml=followUp?"":type==="link"?renderLinkPreview(result.previewUrl,local):type==="image"&&decodedQrForDisplay?renderQrPreview(decodedQrForDisplay,qrKind,qrResult):renderLinksFound(local.links||[]);
      chatHistory.push({role:"user",text:(type==="image"?"[image attached] ":"")+String(content||"").slice(0,600)},{role:"assistant",text:`${getDanger(result.score,result).headline} ${clamp(Math.round(result.score))}/100 · ${result.scamType}. ${String(result.note||"").slice(0,320)}`});
      if(chatHistory.length>8)chatHistory.splice(0,chatHistory.length-8);
      if(inner){
        showDiagnosticReport(inner,result,type,decodedQrForDisplay);
        if(isPro()){
          const button=document.createElement("button");
          button.className="report-download-btn";
          button.type="button";
          button.textContent="Download Security Report";
          button.addEventListener("click",()=>downloadSecurityReport(result,type,content));
          inner.appendChild(button);
        }
      }
      if(isPro())await refreshAccountStatus();
    }catch(error){
      if(stopDiagnostic)stopDiagnostic();
      if(inner)inner.innerHTML=`<span class="warning">${escapeHTML(friendlyNetworkError(error)||error.message||"The analysis didn't finish. Please try again.")}</span>${/*@web*/error.code==="daily_limit_reached"?'<button class="report-download-btn" data-upgrade-now>Upgrade to Pro</button>':""/*@end-web*//*@ios "" @end-ios*/}`;
/*@web*/      if(error.code==="daily_limit_reached")showLimitDialog({kind:"ai",usage:error.usage||appState.usage});/*@end-web*/
    }
    if(chatMessages)chatMessages.scrollTop=chatMessages.scrollHeight;
  }

  function clearAttachment(){
    pendingAttachment=null;
    if(aiImageInput)aiImageInput.value="";
    if(chatAttachPreview)chatAttachPreview.hidden=true;
    if(chatAttachThumb)chatAttachThumb.style.backgroundImage="";
    if(chatAttachName)chatAttachName.textContent="";
  }

  async function handleAttachedFile(file){
    if(!file)return;
    if(!canStartAiAnalysis())return;
    if(file.size>10*1024*1024){addChatBubble("ai",`<span class="warning">Please attach an image smaller than 10 MB.</span>`);return}
    let b64="";
    try{b64=await compressImage(file)}catch{}
    pendingAttachment={name:file.name,data:b64};
    if(chatAttachPreview)chatAttachPreview.hidden=false;
    if(chatAttachName)chatAttachName.textContent=file.name;
    if(chatAttachThumb&&b64)chatAttachThumb.style.backgroundImage=`url(${b64})`;
    if(chatInput)chatInput.focus();
  }

  function sendChatMessage(){
    if(!isSignedIn()){openAuthModal("signup");return}
    const text=chatInput?.value.trim()||"";
    if(pendingAttachment){
      addChatBubble("user",`📎 ${escapeHTML(pendingAttachment.name)}${text?`<br>${escapeHTML(text)}`:""}`);
      const imageData=pendingAttachment.data;
      const label=text||pendingAttachment.name;
      if(chatInput)chatInput.value="";
      clearAttachment();
      analyzeChat("image",label,imageData);
      return;
    }
    if(!text)return;
    if(!canStartAiAnalysis())return;
    addChatBubble("user",escapeHTML(text));
    if(chatInput)chatInput.value="";
    analyzeChat("auto",text);
  }
  if(chatSendBtn)chatSendBtn.addEventListener("click",sendChatMessage);
  if(chatInput)chatInput.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();sendChatMessage()}});
/*@web*/  if(chatMessages)chatMessages.addEventListener("click",event=>{if(event.target.closest("[data-upgrade-now]"))switchPage("pricing")});/*@end-web*/
  if(aiImageInput)aiImageInput.addEventListener("change",()=>{
    const file=aiImageInput.files[0];
    if(!file){return}
    if(!canStartAiAnalysis()){aiImageInput.value="";return}
    handleAttachedFile(file);
  });
  if(chatAttachRemove)chatAttachRemove.addEventListener("click",clearAttachment);
  if(chatInputRowUnified){
    ["dragover","dragenter"].forEach(evtName=>chatInputRowUnified.addEventListener(evtName,event=>{
      event.preventDefault();
      chatInputRowUnified.classList.add("drag-active");
    }));
    ["dragleave","dragend"].forEach(evtName=>chatInputRowUnified.addEventListener(evtName,()=>{
      chatInputRowUnified.classList.remove("drag-active");
    }));
    chatInputRowUnified.addEventListener("drop",event=>{
      event.preventDefault();
      chatInputRowUnified.classList.remove("drag-active");
      const file=event.dataTransfer?.files?.[0];
      if(file&&file.type.startsWith("image/")){
        if(!canStartAiAnalysis())return;
        handleAttachedFile(file);
      }
    });
  }

  /* ─── Learn Roadmap ─── */
  document.querySelectorAll(".rm-node").forEach(node=>{
    node.addEventListener("click",()=>{
      const wasExpanded=node.classList.contains("expanded");
      node.closest(".rm-nodes").querySelectorAll(".rm-node").forEach(n=>n.classList.remove("expanded"));
      if(!wasExpanded)node.classList.add("expanded");
      if(!wasExpanded&&node.id)history.replaceState(null,"",`#${node.id}`);
    });
  });

  /* ─── Learn deep-linking: #learn-<topic> opens Learn, scrolls to, and expands that topic ─── */
  function openLearnDeepLink(){
    const hash=window.location.hash.slice(1);
    if(!hash||!hash.startsWith("learn-"))return;
    const target=document.getElementById(hash);
    if(!target)return;
    switchPage("learn");
    document.querySelectorAll(".rm-node").forEach(n=>n.classList.remove("expanded"));
    target.classList.add("expanded");
    setTimeout(()=>target.scrollIntoView({behavior:"smooth",block:"center"}),150);
  }
  window.addEventListener("hashchange",openLearnDeepLink);
  if(window.location.hash)setTimeout(openLearnDeepLink,300);

  /* ─── Learn Search ─── */
  const learnSearch=document.getElementById("learnSearch"),learnSearchBtn=document.getElementById("learnSearchBtn"),learnSearchResult=document.getElementById("learnSearchResult");
  function searchLessons(){
    if(!learnSearch||!learnSearchResult)return;
    const query=learnSearch.value.trim().toLowerCase();
    if(!query){learnSearchResult.innerHTML=`<span class="warning">Type something to search first.</span>`;return}
    const nodes=document.querySelectorAll(".rm-node");const matches=[];
    nodes.forEach(node=>{
      const text=node.textContent.toLowerCase();const keywords=(node.dataset.keywords||"").toLowerCase();
      if(text.includes(query)||keywords.includes(query)){
        const mod=node.closest(".rm-module");const modTitle=mod.querySelector(".rm-module-head h2").textContent;
        const nodeTitle=node.querySelector("h3").textContent;const nodeDesc=node.querySelector(".rm-node-info p").textContent;
        matches.push({modTitle,nodeTitle,nodeDesc,nodeEl:node});
      }
    });
    if(!matches.length){learnSearchResult.innerHTML=`<strong class="warning">Nothing found for "${escapeHTML(query)}".</strong><br>Try: password, phishing, malware, scam, ransomware, wifi, VPN, OTP.`;return}
    learnSearchResult.innerHTML=matches.slice(0,5).map((m,i)=>`<div class="search-result-item"><strong>${escapeHTML(m.nodeTitle)}</strong><br><span style="color:var(--green);font-size:12px">${escapeHTML(m.modTitle)}</span><p style="margin-top:6px;margin-bottom:0">${escapeHTML(m.nodeDesc)}</p><button class="secondary-btn" style="margin-top:9px;min-height:34px;padding:0 14px;font-size:12px" data-search-idx="${i}">Open lesson</button></div>`).join("");
    learnSearchResult.querySelectorAll("[data-search-idx]").forEach((btn,i)=>{
      btn.addEventListener("click",()=>{matches[i].nodeEl.classList.add("expanded");matches[i].nodeEl.scrollIntoView({behavior:"smooth",block:"center"});if(matches[i].nodeEl.id)history.replaceState(null,"",`#${matches[i].nodeEl.id}`)});
    });
  }
  if(learnSearchBtn)learnSearchBtn.addEventListener("click",searchLessons);
  if(learnSearch)learnSearch.addEventListener("keydown",e=>{if(e.key==="Enter")searchLessons()});

  /* ─── NEW: Tilt-card interaction (subtle, Apple-style) ─── */
  (function initTiltCards(){
    const reduceMotion=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const coarse=window.matchMedia&&window.matchMedia("(pointer: coarse)").matches;
    const saveData=Boolean(navigator.connection?.saveData);
    if(reduceMotion||coarse||saveData)return;
    document.querySelectorAll(".tilt-card").forEach(el=>{
      let rect=null;
      el.addEventListener("mouseenter",()=>{rect=el.getBoundingClientRect()});
      el.addEventListener("mousemove",e=>{
        if(!rect)rect=el.getBoundingClientRect();
        const px=(e.clientX-rect.left)/rect.width;
        const py=(e.clientY-rect.top)/rect.height;
        const rotY=(px-0.5)*8;
        const rotX=(0.5-py)*8;
        el.style.transform=`perspective(900px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
      });
      el.addEventListener("mouseleave",()=>{el.style.transform="";rect=null});
    });
  })();

  /* ─── NEW: Magnetic buttons ─── */
  /* ─── NEW: Cursor-follow glow in hero ─── */
  (function initCursorGlow(){
    const reduceMotion=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const coarse=window.matchMedia&&window.matchMedia("(pointer: coarse)").matches;
    const heroSection=document.getElementById("heroSection");
    const cursorGlow=document.getElementById("cursorGlow");
    if(reduceMotion||coarse||navigator.connection?.saveData||!heroSection||!cursorGlow)return;
    heroSection.addEventListener("mousemove",e=>{
      const rect=heroSection.getBoundingClientRect();
      cursorGlow.style.left=(e.clientX-rect.left)+"px";
      cursorGlow.style.top=(e.clientY-rect.top)+"px";
      heroSection.classList.add("glow-active");
    });
    heroSection.addEventListener("mouseleave",()=>heroSection.classList.remove("glow-active"));
  })();

  /* ─── Pricing monthly/yearly toggle + Business seat-tier picker ─── */
/*@web*/  (function initPricingToggle(){
    const toggle=document.getElementById("pricingToggle");
    const proButton=document.getElementById("proPlanBtn");
    const equivalent=document.getElementById("billingEquivalent");
    const businessEquivalent=document.getElementById("businessBillingEquivalent");
    const seatPicker=document.getElementById("businessSeatPicker");
    const businessAmount=document.querySelector(".business-price-card .price-amount");
    const businessButtons=[document.getElementById("businessPlanBtn")].filter(Boolean);
    if(!toggle)return;
    const options=toggle.querySelectorAll(".toggle-option");

    function applyCycle(cycle){
      toggle.dataset.cycle=cycle;
      options.forEach(option=>option.classList.toggle("active",option.dataset.cycle===cycle));
      document.querySelectorAll(".price-card .price-amount").forEach(amount=>{
        const value=amount.dataset[cycle];
        if(value!==undefined)amount.textContent=`$${value}`;
        const period=amount.closest("h2")?.querySelector(".price-period");
        if(period)period.textContent=cycle==="yearly"?"/year":"/month";
      });
      if(equivalent)equivalent.textContent=cycle==="yearly"?"Billed once at $95.90 — about $7.99/month.":"Billed monthly. Cancel anytime.";
      if(proButton)proButton.dataset.cycle=cycle;
      /* The Business buttons previously kept data-cycle="monthly" no matter
         what the toggle said, so a yearly Business purchase would have checked
         out at the monthly price. They now follow the toggle like Pro does. */
      businessButtons.forEach(button=>{button.dataset.cycle=cycle});
      updateBusinessEquivalent(cycle);
      document.querySelectorAll("#businessSeatPicker .cn-seat-option").forEach(o=>{const b=o.querySelector("b");const v=o.dataset[cycle];if(b&&v!==undefined){o.textContent="";o.appendChild(b);o.append(cycle==="yearly"?`$${v}/yr`:`$${v}/mo`)}});
    }

    function updateBusinessEquivalent(cycle){
      if(!businessEquivalent||!businessAmount)return;
      if(cycle==="yearly"){
        const yearly=Number(businessAmount.dataset.yearly)||0;
        const perMonth=yearly?(yearly/12).toFixed(0):"";
        businessEquivalent.textContent=`Billed once at $${yearly} — about $${perMonth}/month.`;
      }else{
        businessEquivalent.textContent="Billed monthly. Cancel anytime.";
      }
    }

    if(seatPicker&&businessAmount){
      seatPicker.querySelectorAll(".cn-seat-option").forEach(option=>{
        option.addEventListener("click",()=>{
          seatPicker.querySelectorAll(".cn-seat-option").forEach(other=>other.classList.toggle("is-active",other===option));
          businessAmount.dataset.monthly=option.dataset.monthly;
          businessAmount.dataset.yearly=option.dataset.yearly;
          applyCycle(toggle.dataset.cycle||"monthly");
        });
      });
    }

    options.forEach(option=>option.addEventListener("click",()=>applyCycle(option.dataset.cycle)));
    applyCycle("monthly");
  })();/*@end-web*/

  /* ─── Home visual stability ─── */
  /* The previous scroll transform changed the entire hero while reveal animations
     were still running, which caused the first-load jump/glitch. The hero now
     stays in a stable layout and only its internal CSS animations run. */

  /* ─── NEW: Scroll-triggered reveals (cinematic scrolling effect) ─── */
  (function initScrollReveal(){
    if(!("IntersectionObserver" in window))return;
    const observer=new IntersectionObserver((entries)=>{
      entries.forEach(entry=>{
        if(entry.isIntersecting){
          entry.target.classList.add("show");
          observer.unobserve(entry.target);
        }
      });
    },{threshold:0.15,rootMargin:"0px 0px -60px 0px"});
    function observeRevealsIn(pageId){
      const page=document.getElementById(pageId);
      if(!page)return;
      page.querySelectorAll(".reveal").forEach(el=>observer.observe(el));
    }
    // Re-observe whenever a page becomes active (covers content below the fold)
    document.querySelectorAll(".page").forEach(p=>observeRevealsIn(p.id));
  })();


  /* ─── Recovery Mode ─── */
  (function initRecoveryMode(){
    const RECOVERY_ENDPOINT="/api/recovery-mode";
    const RECOVERY_UPDATE_ENDPOINT="/api/recovery-update";
    const RECOVERY_CASE_ENDPOINT="/api/recovery-case";

    const intakeEl=document.getElementById("recoveryIntake");
    const dashboardEl=document.getElementById("recoveryDashboard");
    const descriptionEl=document.getElementById("recoveryDescription");
    const incidentTypeEl=document.getElementById("recoveryIncidentType");
    const incidentTimeEl=document.getElementById("recoveryIncidentTime");
    const regionEl=document.getElementById("recoveryRegion");
    const accountsEl=document.getElementById("recoveryAccounts");
    const imageInput=document.getElementById("recoveryImageInput");
    const uploadLabel=document.getElementById("recoveryUploadLabel");
    const startBtn=document.getElementById("recoveryStartBtn");
    const intakeMessage=document.getElementById("recoveryIntakeMessage");
    const usageNote=document.getElementById("recoveryUsageNote");
    const caseListEl=document.getElementById("recoveryCaseList");
    const backBtn=document.getElementById("recoveryBackBtn");

    const incidentTypeOut=document.getElementById("recoveryIncidentTypeOut");
    const riskOut=document.getElementById("recoveryRiskOut");
    const urgencyOut=document.getElementById("recoveryUrgencyOut");
    const progressOut=document.getElementById("recoveryProgressOut");
    const summaryOut=document.getElementById("recoverySummaryOut");
    const confidenceOut=document.getElementById("recoveryConfidenceOut");
    const confidenceReasonOut=document.getElementById("recoveryConfidenceReasonOut");
    const knowList=document.getElementById("recoveryKnowList");
    const inferList=document.getElementById("recoveryInferList");
    const unknownList=document.getElementById("recoveryUnknownList");
    const immediateActionsEl=document.getElementById("recoveryImmediateActions");
    const timelineActionsEl=document.getElementById("recoveryTimelineActions");
    const timelineLockedEl=document.getElementById("recoveryTimelineLocked");
    const remainingListEl=document.getElementById("recoveryRemainingList");
    const resourcesListEl=document.getElementById("recoveryResourcesList");
    const updateQuestionEl=document.getElementById("recoveryUpdateQuestion");
    const updateTextEl=document.getElementById("recoveryUpdateText");
    const updateMessageEl=document.getElementById("recoveryUpdateMessage");
    const updateBtn=document.getElementById("recoveryUpdateBtn");
    const updateUsageNote=document.getElementById("recoveryUpdateUsageNote");
    const historyListEl=document.getElementById("recoveryHistoryList");
    const downloadBtn=document.getElementById("recoveryDownloadBtn");
    const proUpsellEl=document.getElementById("recoveryProUpsell");

    if(!intakeEl||!dashboardEl)return;

    let pendingRecoveryImage=null;
    const uploadLabelDefault=uploadLabel?.textContent||"";
    /* The attached screenshot belongs to one case only. */
    function clearRecoveryImage(){
      pendingRecoveryImage=null;
      if(imageInput)imageInput.value="";
      if(uploadLabel)uploadLabel.textContent=uploadLabelDefault;
    }
    // Plan-aware wording for Recovery limit messages: only Free is told to upgrade.
    function recoveryLimitSuffix(usage,freeText,paidText){
/*@web*/      const plan=usage?.plan;
      if(plan==="free"||!plan)return ` ${freeText}`;
      return plan==="business"?` Your team's shared ${paidText}`:` Your ${paidText}`;/*@end-web*//*@ios return ""; @end-ios*/
    }
    let currentCaseId=null;
    let currentPlan=null;
    let currentTasks=[];
    let activeTimelineTab="first10Minutes";

    function setIntakeMessage(message="",tone=""){
      if(!intakeMessage)return;
      intakeMessage.textContent=message;
      intakeMessage.className=`auth-message ${tone}`.trim();
    }
    function setUpdateMessage(message="",tone=""){
      if(!updateMessageEl)return;
      updateMessageEl.textContent=message;
      updateMessageEl.className=`auth-message ${tone}`.trim();
    }

    if(imageInput)imageInput.addEventListener("change",async()=>{
      const file=imageInput.files[0];
      if(!file)return;
      if(file.size>10*1024*1024){setIntakeMessage("Please attach an image smaller than 10 MB.","");imageInput.value="";return}
      let b64="";
      try{b64=await compressImage(file)}catch{}
      pendingRecoveryImage={name:file.name,data:b64};
      if(uploadLabel)uploadLabel.textContent=`Attached: ${file.name}`;
    });

    function collectQuickAnswers(){
      const answers={};
      document.querySelectorAll("#recoveryIntake [data-quick]").forEach(input=>{
        answers[input.dataset.quick]=input.checked;
      });
      return answers;
    }

    async function startRecoveryCase(){
      if(!isSignedIn()){openAuthModal("signup");setIntakeMessage("Create a free account or sign in to start Recovery Mode.","");return}
      const description=descriptionEl?.value.trim()||"";
      if(!description){setIntakeMessage("Please describe what happened before starting.","");return}

      setIntakeMessage("");
      startBtn.disabled=true;
      const originalLabel=startBtn.textContent;
      startBtn.innerHTML=`<span class="btn-spinner"></span> Analyzing…`;

      try{
        const accountsInvolved=(accountsEl?.value||"").split(",").map(v=>v.trim()).filter(Boolean);
        const res=await fetch(RECOVERY_ENDPOINT,{
          method:"POST",
          headers:authHeaders({"Content-Type":"application/json"}),
          body:JSON.stringify({
            description,
            quickAnswers:collectQuickAnswers(),
            incidentType:incidentTypeEl?.value||"",
            incidentTime:incidentTimeEl?.value||"",
            region:regionEl?.value||"",
            accountsInvolved,
            imageData:pendingRecoveryImage?.data||""
          })
        });
        const data=await res.json().catch(()=>({}));
        // The plan arrives on a streamed 200, so a failure after the stream
        // opened comes back as an error field rather than a status code.
        if(!res.ok||data.error||!data.plan){
          const error=new Error(data.error||`Recovery service returned ${res.status}`);
          error.code=data.code;
          error.usage=data.usage;
          throw error;
        }
        currentCaseId=data.caseId;
        currentPlan={...data.plan,progressPercent:0};
        currentTasks=[];
        if(data.usage)appState.recoveryUsage={used:Number(data.usage.used)||0,limit:Number(data.usage.limit??data.usage.daily_limit)||1};
        clearRecoveryImage();
        updateAccountUI();
        renderDashboard();
        showDashboard();
        if(data.aiPending)watchForAiPlan(data.caseId,Number(data.caseVersion)||1,"plan");
      }catch(error){
        if(error.code==="daily_limit_reached"){
          setIntakeMessage(`${error.message}${recoveryLimitSuffix(error.usage,/*@web*/"Upgrade to Pro for more Recovery cases per day."/*@end-web*//*@ios "" @end-ios*/,"Recovery cases reset at 12:00 PM Gulf time.")}`,"warning");
          if(error.usage){appState.recoveryUsage={used:Number(error.usage.used)||0,limit:Number(error.usage.limit??error.usage.daily_limit)||1};updateAccountUI()}
/*@web*/          showLimitDialog({kind:"cases",usage:error.usage});/*@end-web*/
        }else{
          setIntakeMessage(friendlyNetworkError(error)||error.message||"Recovery Mode couldn't start right now. Please try again.","warning");
        }
      }finally{
        startBtn.disabled=false;
        startBtn.textContent=originalLabel;
      }
    }
    if(startBtn)startBtn.addEventListener("click",startRecoveryCase);

    // Allow-listed (security audit Nov 2026, WEB-7): these go into a class attribute inside innerHTML, so a
    // value the server failed to sanitise can never break out of it. Same fallbacks as before.
    function riskClass(risk){return `recovery-risk-${["low","medium","high","critical"].includes(risk)?risk:"medium"}`}
    function priorityClass(priority){return `recovery-priority-${["critical","high","normal"].includes(priority)?priority:"normal"}`}

    function renderActionItem(action,options={}){
      const completed=currentTasks.find(t=>t.task_key===action.id)?.status==="completed";
      const wrap=document.createElement("div");
      wrap.className=`recovery-action-item${completed?" completed":""}`;
      wrap.innerHTML=`
        <label class="recovery-action-check">
          <input type="checkbox" data-task-key="${escapeHTML(action.id)}" aria-label="Mark done: ${escapeHTML(action.title||"")}" ${completed?"checked":""}/>
        </label>
        <div class="recovery-action-body">
          <div class="recovery-action-title-row">
            <strong>${escapeHTML(action.title)}</strong>
            <span class="recovery-priority-pill ${priorityClass(action.priority)}">${escapeHTML(action.priority||"normal")}</span>
            <span class="recovery-priority-pill recovery-priority-normal">${Number(action.estimatedMinutes)||10} min</span>
          </div>
          <p class="recovery-action-instruction">${escapeHTML(action.instruction)}</p>
          ${action.why?`<p class="recovery-action-why"><strong>Why:</strong> ${escapeHTML(action.why)}</p>`:""}
          ${action.verification?`<p class="recovery-action-verify"><strong>Verify:</strong> ${escapeHTML(action.verification)}</p>`:""}
        </div>
      `;
      return wrap;
    }

    function renderActionList(container,actions){
      if(!container)return;
      container.innerHTML="";
      if(!actions||!actions.length){
        container.innerHTML=`<p class="recovery-empty-note">No actions in this stage.</p>`;
        return;
      }
      actions.forEach(action=>container.appendChild(renderActionItem(action)));
    }

    function renderDashboard(){
      if(!currentPlan)return;
      const plan=currentPlan;
      const pro=isPro();

      if(incidentTypeOut)incidentTypeOut.textContent=plan.incidentType||"—";
      if(riskOut){riskOut.textContent=(plan.riskLevel||"medium").toUpperCase();riskOut.className=`recovery-risk-badge ${riskClass(plan.riskLevel)}`}
      if(urgencyOut)urgencyOut.textContent=(plan.urgency||"soon").replace(/^\w/,c=>c.toUpperCase());
      if(progressOut)progressOut.textContent=`${plan.progressPercent||0}%`;
      if(summaryOut)summaryOut.textContent=plan.summary||"";
      if(confidenceOut)confidenceOut.textContent=`Confidence: ${plan.confidence||0}%`;
      if(confidenceReasonOut)confidenceReasonOut.textContent=`${plan.confidenceReason||""} ${plan.confidenceMeaning||""}`.trim();

      const fillList=(el,items)=>{
        if(!el)return;
        el.innerHTML=(items&&items.length)?items.map(i=>`<li>${escapeHTML(i)}</li>`).join(""):`<li>None recorded.</li>`;
      };
      fillList(knowList,plan.whatWeKnow);
      fillList(inferList,plan.inferences);
      fillList(unknownList,plan.unknowns);

      renderActionList(immediateActionsEl,plan.immediateActions);

      const timeline=plan.timeline||{};
      const timelineAvailable=pro||activeTimelineTab==="first10Minutes";
      if(timelineLockedEl)timelineLockedEl.hidden=timelineAvailable;
      if(timelineActionsEl)timelineActionsEl.style.display=timelineAvailable?"":"none";
      if(timelineAvailable)renderActionList(timelineActionsEl,timeline[activeTimelineTab]);

      if(remainingListEl){
        remainingListEl.innerHTML=(plan.remainingRisk&&plan.remainingRisk.length)
          ?plan.remainingRisk.map(i=>`<li>${escapeHTML(i)}</li>`).join("")
          :`<li>No specific remaining risks flagged yet.</li>`;
      }

      if(resourcesListEl){
        const resources=plan.reportingResources||[];
        resourcesListEl.innerHTML=resources.length?resources.map(r=>`
          <div class="recovery-resource-item">
            <div class="recovery-resource-info">
              <strong>${escapeHTML(r.organization)}</strong>
              <span>${escapeHTML(r.purpose)}${r.phone?` · ${escapeHTML(r.phone)}`:""}</span>
            </div>
            <a href="${escapeHTML(r.officialUrl)}" target="_blank" rel="noopener">Visit official site →</a>
          </div>
        `).join(""):`<p class="recovery-empty-note">No region-specific resources matched. Contact your local police or consumer protection authority.</p>`;
      }

      if(updateQuestionEl)updateQuestionEl.textContent=plan.updateQuestion||"Tell CyberNet AI what you've done or what changed.";

      if(proUpsellEl)proUpsellEl.hidden=pro;
      if(downloadBtn)downloadBtn.hidden=!pro;

      if(usageNote)usageNote.textContent="";
    }

    function downloadRecoveryReport(){
      if(!currentPlan)return;
      const plan=currentPlan;
      const timestamp=new Date().toLocaleString();
      const listHtml=(items)=>(items&&items.length)?items.map(i=>`<li>${escapeHTML(i)}</li>`).join(""):"<li>None recorded.</li>";
      const actionsHtml=(items)=>(items&&items.length)?items.map(a=>`<li><strong>${escapeHTML(a.title)}</strong> — ${escapeHTML(a.instruction)}${a.verification?` <em>(Verify: ${escapeHTML(a.verification)})</em>`:""}</li>`).join(""):"<li>None recorded.</li>";
      const resourcesHtml=(plan.reportingResources||[]).map(r=>`<li>${escapeHTML(r.organization)} — ${escapeHTML(r.purpose)}${r.phone?` · ${escapeHTML(r.phone)}`:""} — ${escapeHTML(r.officialUrl)}</li>`).join("")||"<li>No region-specific resources matched.</li>";
      const timeline=plan.timeline||{};
      const html=`<!doctype html><html><head><meta charset="utf-8"><title>CyberNet AI Recovery Report</title><style>body{font-family:Arial,sans-serif;max-width:820px;margin:40px auto;padding:0 24px;color:#0d1f16}h1{color:#0f8a53}h2{color:#0d1f16;font-size:17px;margin-top:0}section{margin:26px 0;padding:18px;border:1px solid #d7f0e2;border-radius:12px}small{color:#5a7568}li{margin:8px 0;line-height:1.55}.badge{display:inline-block;padding:4px 10px;border-radius:999px;background:#e5f8ee;color:#0f8a53;font-weight:700;font-size:13px}</style></head><body>
        <h1>CyberNet AI Recovery Report</h1>
        <small>${escapeHTML(timestamp)} · Case ID: ${escapeHTML(currentCaseId||"—")}</small>
        <section>
          <span class="badge">${escapeHTML((plan.riskLevel||"").toUpperCase())} RISK</span>
          <h2>${escapeHTML(plan.incidentType||"Recovery case")}</h2>
          <p>${escapeHTML(plan.summary||"")}</p>
          <p><strong>Urgency:</strong> ${escapeHTML(plan.urgency||"")} &nbsp; <strong>Confidence:</strong> ${plan.confidence||0}% &nbsp; <strong>Progress:</strong> ${plan.progressPercent||0}%</p>
        </section>
        <section><h2>What We Know</h2><ul>${listHtml(plan.whatWeKnow)}</ul></section>
        <section><h2>Reasonable Inferences</h2><ul>${listHtml(plan.inferences)}</ul></section>
        <section><h2>Unknowns</h2><ul>${listHtml(plan.unknowns)}</ul></section>
        <section><h2>Immediate Actions</h2><ul>${actionsHtml(plan.immediateActions)}</ul></section>
        <section><h2>First 10 Minutes</h2><ul>${actionsHtml(timeline.first10Minutes)}</ul></section>
        <section><h2>First Hour</h2><ul>${actionsHtml(timeline.firstHour)}</ul></section>
        <section><h2>First 24 Hours</h2><ul>${actionsHtml(timeline.first24Hours)}</ul></section>
        <section><h2>Next 7 Days</h2><ul>${actionsHtml(timeline.next7Days)}</ul></section>
        <section><h2>What's Still At Risk</h2><ul>${listHtml(plan.remainingRisk)}</ul></section>
        <section><h2>Official Reporting Resources</h2><ul>${resourcesHtml}</ul></section>
        <small>CyberNet AI provides recovery guidance, not a guarantee of safety. This report reflects the case state at the time of download.</small>
      </body></html>`;
      const blob=new Blob([html],{type:"text/html;charset=utf-8"});
      const url=URL.createObjectURL(blob);
      const anchor=document.createElement("a");
      anchor.href=url;
      anchor.download=`cybernet-ai-recovery-report-${Date.now()}.html`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    if(downloadBtn)downloadBtn.addEventListener("click",downloadRecoveryReport);

    document.querySelectorAll(".recovery-timeline-tab").forEach(tab=>{
      tab.addEventListener("click",()=>{
/*@web*/        if(!isPro()&&tab.dataset.timeline!=="first10Minutes"){
          switchPage("pricing");
          return;
        }/*@end-web*/
        document.querySelectorAll(".recovery-timeline-tab").forEach(t=>t.classList.remove("active"));
        tab.classList.add("active");
        activeTimelineTab=tab.dataset.timeline;
        renderDashboard();
      });
    });

    if(immediateActionsEl)immediateActionsEl.addEventListener("change",event=>{
      const checkbox=event.target.closest("[data-task-key]");
      if(checkbox)markTaskLocally(checkbox.dataset.taskKey,checkbox.checked);
    });
    if(timelineActionsEl)timelineActionsEl.addEventListener("change",event=>{
      const checkbox=event.target.closest("[data-task-key]");
      if(checkbox)markTaskLocally(checkbox.dataset.taskKey,checkbox.checked);
    });

    function markTaskLocally(taskKey,checked){
      const existing=currentTasks.find(t=>t.task_key===taskKey);
      if(existing)existing.status=checked?"completed":"pending";
      else currentTasks.push({task_key:taskKey,status:checked?"completed":"pending"});
    }

    async function submitRecoveryUpdate(){
      if(!currentCaseId)return;
      const updateText=updateTextEl?.value.trim()||"";
      const completedTaskKeys=currentTasks.filter(t=>t.status==="completed").map(t=>t.task_key);
      if(!updateText&&!completedTaskKeys.length){setUpdateMessage("Tell CyberNet AI what changed before updating.","");return}

      setUpdateMessage("");
      updateBtn.disabled=true;
      const originalLabel=updateBtn.textContent;
      updateBtn.innerHTML=`<span class="btn-spinner"></span> Updating…`;

      try{
        const res=await fetch(RECOVERY_UPDATE_ENDPOINT,{
          method:"POST",
          headers:authHeaders({"Content-Type":"application/json"}),
          body:JSON.stringify({caseId:currentCaseId,updateText,completedTaskKeys})
        });
        const data=await res.json().catch(()=>({}));
        if(!res.ok||data.error||!data.plan){
          const error=new Error(data.error||`Recovery update returned ${res.status}`);
          error.code=data.code;
          error.usage=data.usage;
          throw error;
        }
        // A synchronous update writes a new plan version whose actions have new
        // (version-scoped) task keys; reload the task rows so carried-over ticks show.
        let newTasks=null;
        if(!data.aiPending){
          const caseId=currentCaseId;
          try{
            const caseRes=await fetch(`${RECOVERY_CASE_ENDPOINT}?caseId=${encodeURIComponent(caseId)}`,{headers:authHeaders({Accept:"application/json"}),cache:"no-store"});
            const caseData=await caseRes.json().catch(()=>({}));
            if(caseRes.ok&&Array.isArray(caseData.tasks))newTasks=caseData.tasks;
          }catch{}
          if(currentCaseId!==caseId)return;
        }
        currentPlan=data.plan;
        if(newTasks)currentTasks=newTasks;
        if(updateTextEl)updateTextEl.value="";
        renderDashboard();
        if(data.aiPending)watchForAiPlan(currentCaseId,Number(data.caseVersion)||1,"update");
        else setUpdateMessage("Recovery case updated.","success");
      }catch(error){
        if(error.code==="cooldown_active"){
          const seconds=Number(error.usage?.cooldownSecondsRemaining)||0;
          const hours=Math.ceil(seconds/3600),minutes=Math.max(1,Math.ceil(seconds/60));
          setUpdateMessage(seconds>0?`You can send your next update in about ${seconds>=3600?`${hours} hour${hours>1?"s":""}`:`${minutes} minute${minutes>1?"s":""}`}.`:(error.message||"Please wait before submitting another update."),"warning");
/*@web*/          showLimitDialog({kind:"cooldown",usage:error.usage});/*@end-web*/
        }else if(error.code==="daily_limit_reached"){
          setUpdateMessage(`${error.message}${/*@web*/error.usage?.plan==="free"||!error.usage?.plan?" Upgrade to Pro for more updates per day.":" Updates reset at 12:00 PM Gulf time."/*@end-web*//*@ios "" @end-ios*/}`,"warning");
/*@web*/          showLimitDialog({kind:"update",usage:error.usage});/*@end-web*/
        }else{
          setUpdateMessage(friendlyNetworkError(error)||error.message||"Couldn't update this case right now. Please try again.","warning");
        }
      }finally{
        updateBtn.disabled=false;
        updateBtn.textContent=originalLabel;
      }
    }
    if(updateBtn)updateBtn.addEventListener("click",submitRecoveryUpdate);

    // The server answers with the deterministic plan and builds the AI one in
    // the background; this swaps it in once the case's version number moves.
    let aiWatch=null;
    async function watchForAiPlan(caseId,seenVersion,kind){
      const token={};aiWatch=token;
      const started=Date.now();
      setUpdateMessage(kind==="update"?"Updating your plan with CyberNet AI… the plan below stays current until then.":"Your essential actions are ready. CyberNet AI is preparing your full plan…","");
      // The AI plan takes roughly 20-40 s, so the first poll waits 8 s, then
      // polls run every 2.5 s through the window where it usually lands and
      // back off to 5 s after a minute; a hidden tab polls every 10 s.
      // "since" lets the server answer an unchanged case with the case row alone.
      const nextDelay=elapsed=>document.hidden?10000:elapsed<8000?8000-elapsed:elapsed<60000?2500:5000;
      while(aiWatch===token&&currentCaseId===caseId&&Date.now()-started<180000){
        await new Promise(r=>setTimeout(r,nextDelay(Date.now()-started)));
        if(aiWatch!==token||currentCaseId!==caseId)return;
        try{
          const res=await fetch(`${RECOVERY_CASE_ENDPOINT}?caseId=${encodeURIComponent(caseId)}&since=${encodeURIComponent(seenVersion)}`,{headers:authHeaders({Accept:"application/json"}),cache:"no-store"});
          const data=await res.json().catch(()=>({}));
          const version=Number(data.case?.current_version)||0;
          // The plan must come from the version the case now points at, never
          // an older one read a moment before the new version landed.
          const planVersion=Number(data.planVersion)||version;
          if(res.ok&&data.plan&&version>seenVersion&&planVersion>=version){
            currentPlan={...data.plan,progressPercent:Number(data.case?.progress_percent)||0};
            currentTasks=Array.isArray(data.tasks)?data.tasks:[];
            renderDashboard();
            setUpdateMessage(kind==="update"?"Recovery case updated.":"Your full CyberNet AI recovery plan is ready.","success");
            loadCaseList();
            return;
          }
        }catch{}
      }
      if(aiWatch===token&&currentCaseId===caseId)setUpdateMessage(kind==="update"?"The AI update is taking longer than usual — the plan below is still current.":"CyberNet AI couldn't finish the full plan this time — the essential actions below still apply.","warning");
    }

    function showDashboard(){
      intakeEl.hidden=true;
      dashboardEl.hidden=false;
    }
    function showIntake(){
      dashboardEl.hidden=true;
      intakeEl.hidden=false;
      currentCaseId=null;
      currentPlan=null;
      currentTasks=[];
      clearRecoveryImage();
      loadCaseList();
    }
    if(backBtn)backBtn.addEventListener("click",showIntake);

    async function loadCaseList(){
      if(!caseListEl)return;
      if(!isSignedIn()){
        caseListEl.innerHTML=`<p class="recovery-empty-note">Sign in to see your saved Recovery cases.</p>`;
        return;
      }
      try{
        const res=await fetch(RECOVERY_CASE_ENDPOINT,{headers:authHeaders()});
        const data=await res.json().catch(()=>({}));
        if(!res.ok||!Array.isArray(data.cases)){
          caseListEl.innerHTML=`<p class="recovery-empty-note">Couldn't load your Recovery cases right now.</p>`;
          return;
        }
        if(!data.cases.length){
          caseListEl.innerHTML=`<p class="recovery-empty-note">No Recovery cases yet. Start one above.</p>`;
          return;
        }
        caseListEl.innerHTML="";
        data.cases.forEach(item=>{
          const btn=document.createElement("button");
          btn.type="button";
          btn.className="recovery-case-item";
          btn.innerHTML=`
            <strong>${escapeHTML(item.case_title||item.incident_type||"Recovery case")}</strong>
            <small>${escapeHTML((item.risk_level||"").toUpperCase())} risk · ${escapeHTML(item.status||"active")} · ${new Date(item.updated_at).toLocaleDateString()}</small>
            <div class="recovery-case-progress"><span style="width:${Number(item.progress_percent)||0}%"></span></div>
          `;
          btn.addEventListener("click",()=>openExistingCase(item.id));
          caseListEl.appendChild(btn);
        });
      }catch{
        caseListEl.innerHTML=`<p class="recovery-empty-note">Couldn't load your Recovery cases right now.</p>`;
      }
    }

    async function openExistingCase(caseId){
      try{
        const res=await fetch(`${RECOVERY_CASE_ENDPOINT}?caseId=${encodeURIComponent(caseId)}`,{headers:authHeaders()});
        const data=await res.json().catch(()=>({}));
        if(!res.ok||!data.plan){setIntakeMessage("Couldn't load that Recovery case.","warning");return}
        currentCaseId=caseId;
        currentPlan={...data.plan,progressPercent:data.case?.progress_percent||0};
        currentTasks=Array.isArray(data.tasks)?data.tasks:[];
        if(historyListEl)historyListEl.innerHTML="";
        renderDashboard();
        showDashboard();
      }catch{
        setIntakeMessage("Couldn't load that Recovery case.","warning");
      }
    }

    document.querySelectorAll('[data-page="recovery"]').forEach(btn=>{
      btn.addEventListener("click",()=>{if(intakeEl&&!intakeEl.hidden)loadCaseList()});
    });

    /* The session is not known yet at start-up; reload the list when the signed-in user changes. */
    let caseListUser;
    window.addEventListener("cybernet:session",event=>{
      const uid=event.detail?.userId||null;
      if(uid===caseListUser)return;
      caseListUser=uid;
      if(!uid||!dashboardEl.hidden)showIntake();
      else{clearRecoveryImage();loadCaseList()}
    });

    loadCaseList();
  })();

  /* ─── Clear buttons on the analysis inputs ─── */
  document.querySelectorAll(".input-clear-btn[data-clear]").forEach(btn=>{
    const field=document.getElementById(btn.dataset.clear);
    if(!field)return;
    const sync=()=>{btn.hidden=!field.value};
    ["input","change","focus","blur","keyup"].forEach(type=>field.addEventListener(type,sync));
    const after=btn.dataset.syncAfter?document.getElementById(btn.dataset.syncAfter):null;
    if(after)after.addEventListener("click",()=>setTimeout(sync,60));
    btn.addEventListener("click",()=>{
      field.value="";
      field.dispatchEvent(new Event("input",{bubbles:true}));
      sync();
      field.focus();
    });
    sync();
  });

  /* ─── "Show more details" on scan reports ─── */
  document.addEventListener("click",event=>{
    const toggle=event.target.closest?.(".details-toggle");
    if(!toggle)return;
    const details=toggle.nextElementSibling;
    if(!details||!details.classList.contains("report-details"))return;
    const open=details.hidden;
    details.hidden=!open;
    toggle.textContent=open?"Hide details":"Show more details";
    toggle.setAttribute("aria-expanded",String(open));
  });

  /* ─── /login and /signup aliases land here with ?auth=login|signup ─── */
  try{
    const authParam=new URLSearchParams(window.location.search).get("auth");
    if(authParam==="login"||authParam==="signup"){
      openAuthModal(authParam);
      history.replaceState(null,"",window.location.pathname+window.location.hash);
    }
  }catch{}

  moveNavIndicator(currentPageId);
  runRevealAnimation();
});

