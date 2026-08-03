import { BRAND } from '../brand.js';

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

export type ConnectPortalSnapshot = {
  stripeAccountId: string;
  onboardingState: 'pending' | 'restricted' | 'complete' | 'disabled';
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  requirementsDisabledReason: string | null;
  defaultCurrency: string;
  country: string | null;
  applicationFeeBps: number;
  email: string | null;
  disconnectedAt: string | null;
  disconnectedReason: string | null;
};

export type ConnectPortalProps = {
  page: 'status' | 'return' | 'refresh' | 'error';
  guildId: string;
  status: ConnectPortalSnapshot | null;
  message?: string | null;
};

export type ConnectDashboardProps = {
  authenticated: boolean;
  guildId?: string;
  guildName?: string;
  status?: ConnectPortalSnapshot | null;
  csrfToken?: string;
  sessionExpires?: string;
  notice?: string | null;
  error?: string | null;
};

const styles = `
  :root{color-scheme:dark;--ink:#f4fff1;--muted:#91a291;--dim:#7f907f;--venom:#69ff38;--venom2:#23c552;--acid:#d8ff57;--amber:#ffc857;--danger:#ff5f70;--bg:#050806;--panel:#0d130f;--panel2:#111a13;--line:#233326;--shadow:0 24px 80px rgba(0,0,0,.5)}
  *{box-sizing:border-box}html{background:var(--bg)}body{margin:0;min-height:100vh;background:radial-gradient(900px 500px at 82% -10%,rgba(54,255,75,.13),transparent 65%),linear-gradient(rgba(255,255,255,.015) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.015) 1px,transparent 1px),var(--bg);background-size:auto,36px 36px,36px 36px;color:var(--ink);font:15px/1.55 Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  a{color:inherit}.shell{width:min(1180px,calc(100% - 32px));margin:auto;padding:28px 0 72px}.topbar{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:10px 0 26px}.brand{display:flex;align-items:center;gap:12px;text-decoration:none}.mark{width:42px;height:42px;border-radius:12px;background:linear-gradient(145deg,var(--venom),#168a38);display:grid;place-items:center;color:#031006;font:900 20px/1 ui-monospace,monospace;box-shadow:0 0 30px rgba(105,255,56,.22)}.brand strong{display:block;letter-spacing:.04em}.brand-copy,.brand-copy span,.session{display:block;color:var(--muted);font-size:12px}.session{text-align:right}.layout{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(300px,.55fr);gap:22px}.hero,.card{border:1px solid var(--line);background:linear-gradient(145deg,rgba(17,26,19,.96),rgba(8,12,9,.96));box-shadow:var(--shadow)}.hero{position:relative;overflow:hidden;border-radius:28px;padding:clamp(28px,5vw,58px)}.hero:after{content:"";position:absolute;width:360px;height:360px;border:1px solid rgba(105,255,56,.18);border-radius:50%;right:-160px;top:-170px;box-shadow:0 0 0 36px rgba(105,255,56,.025),0 0 0 72px rgba(105,255,56,.018)}.eyebrow{display:flex;align-items:center;gap:9px;color:var(--venom);font:800 11px/1 ui-monospace,SFMono-Regular,monospace;letter-spacing:.18em;text-transform:uppercase}.eyebrow:before{content:"";width:26px;height:2px;background:var(--venom);box-shadow:0 0 14px var(--venom)}h1{max-width:720px;margin:22px 0 14px;font:900 clamp(38px,7vw,78px)/.94 Impact,Haettenschweiler,"Arial Narrow Bold",sans-serif;letter-spacing:.015em;text-transform:uppercase}h1 em{display:block;color:transparent;-webkit-text-stroke:1px var(--venom);font-style:normal}.lede{max-width:660px;margin:0;color:#bdc9bd;font-size:clamp(16px,2vw,19px)}.guild-chip{display:inline-flex;gap:9px;align-items:center;margin-top:28px;padding:9px 13px;border:1px solid #315038;border-radius:999px;background:#0a110c;color:#dfffe2;font:700 12px/1 ui-monospace,monospace}.guild-chip i{width:7px;height:7px;border-radius:50%;background:var(--venom);box-shadow:0 0 12px var(--venom)}
  .side{display:grid;gap:18px;align-content:start}.card{border-radius:20px;padding:22px}.card h2{margin:0 0 6px;font-size:17px}.card p{margin:6px 0;color:var(--muted)}.signal{display:grid;gap:0;margin-top:17px}.signal-row{position:relative;display:grid;grid-template-columns:28px 1fr;gap:12px;min-height:58px}.signal-row:not(:last-child):before{content:"";position:absolute;left:9px;top:20px;bottom:-4px;width:2px;background:#253329}.node{width:20px;height:20px;border-radius:50%;border:2px solid #415046;background:#0b100c;z-index:1}.signal-row.on .node{border-color:var(--venom);background:var(--venom);box-shadow:0 0 18px rgba(105,255,56,.6)}.signal-row.warn .node{border-color:var(--amber);background:var(--amber)}.signal b{font-size:13px}.signal small{display:block;color:var(--muted)}
  .flash{grid-column:1/-1;border-radius:14px;padding:12px 16px;font-weight:700}.flash.ok{background:rgba(105,255,56,.09);border:1px solid rgba(105,255,56,.3);color:#cfffbd}.flash.error{background:rgba(255,95,112,.09);border:1px solid rgba(255,95,112,.3);color:#ffc1c8}.workspace{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(280px,.85fr);gap:22px;align-items:start}.section-title{display:flex;align-items:end;justify-content:space-between;gap:16px;margin-bottom:18px}.section-title h2{margin:0;font-size:24px}.section-title p{margin:0;color:var(--muted)}form{margin:0}.form-grid{display:grid;grid-template-columns:1.15fr 1fr;gap:14px}label{display:grid;gap:7px;color:#c9d5c9;font-weight:700;font-size:13px}input,select,textarea{width:100%;border:1px solid #304335;border-radius:12px;background:#080d09;color:var(--ink);padding:13px 14px;font:inherit;outline:none;transition:.18s border-color,.18s box-shadow}input:focus,select:focus,textarea:focus{border-color:var(--venom);box-shadow:0 0 0 3px rgba(105,255,56,.12)}textarea{min-height:88px;resize:vertical}.hint{color:var(--dim);font-size:12px}.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}.button{appearance:none;min-height:44px;border:0;border-radius:12px;padding:12px 16px;background:linear-gradient(135deg,var(--venom),#35d85d);color:#061008;font:900 13px/1 ui-sans-serif,sans-serif;cursor:pointer;text-decoration:none;transition:.18s transform,.18s filter,.18s box-shadow}.button:hover{transform:translateY(-2px);filter:brightness(1.08);box-shadow:0 12px 30px rgba(47,227,84,.2)}.button.secondary{background:#172019;color:#e8f5e8;border:1px solid #344538}.button.danger{background:transparent;color:#ff9daa;border:1px solid #743744}.button:focus-visible{outline:3px solid #fff;outline-offset:3px}.facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.fact{padding:14px;border:1px solid #25362a;border-radius:13px;background:#090f0b}.fact span{display:block;color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.1em}.fact strong{display:block;margin-top:4px;overflow-wrap:anywhere}.badge{display:inline-flex;align-items:center;gap:7px;padding:6px 10px;border-radius:99px;background:rgba(255,200,87,.1);color:var(--amber);font:800 11px/1 ui-monospace,monospace;text-transform:uppercase}.badge.complete{background:rgba(105,255,56,.1);color:var(--venom)}.badge.disabled{background:rgba(255,95,112,.1);color:var(--danger)}details{margin-top:18px;border-top:1px solid var(--line);padding-top:16px}summary{cursor:pointer;color:#ffb3bd;font-weight:800}.danger-zone{margin-top:14px;padding:16px;border:1px solid #5d2e37;border-radius:14px;background:rgba(84,23,34,.12)}code,kbd{font-family:ui-monospace,SFMono-Regular,monospace}.footer{display:flex;justify-content:space-between;gap:16px;margin-top:26px;color:var(--dim);font-size:12px}
  .gate{width:min(720px,calc(100% - 32px));margin:0 auto;padding:9vh 0}.gate .hero{text-align:left}.gate h1{font-size:clamp(44px,10vw,86px)}.gate-status{margin-top:28px;display:flex;align-items:center;gap:12px;color:var(--muted)}.spinner{width:18px;height:18px;border:2px solid #315038;border-top-color:var(--venom);border-radius:50%;animation:spin .8s linear infinite}.spinner.hidden{display:none}.session-form{display:inline;margin-left:10px}.session-form button{border:0;background:none;color:var(--muted);padding:0;text-decoration:underline;cursor:pointer}@keyframes spin{to{transform:rotate(360deg)}}
  @media(max-width:820px){.layout,.workspace{grid-template-columns:1fr}.workspace{order:-1}.hero{border-radius:22px;padding:24px}.hero h1{font-size:clamp(36px,13vw,52px)}.topbar{align-items:flex-start}.session{max-width:190px}.form-grid,.facts{grid-template-columns:1fr}.shell{width:min(100% - 22px,680px);padding-top:12px}.side{grid-template-columns:1fr}.footer{display:grid}}
  @media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;animation:none!important;transition:none!important}}
`;

function documentShell(title: string, body: string, script = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title><style>${styles}</style></head><body>${body}${script}</body></html>`;
}

function badge(status: ConnectPortalSnapshot | null | undefined): string {
  const state = status?.disconnectedAt ? 'disabled' : status?.onboardingState ?? 'not linked';
  const cls = state === 'complete' ? 'complete' : state === 'disabled' ? 'disabled' : '';
  return `<span class="badge ${cls}">${escapeHtml(state)}</span>`;
}

function snapshotFacts(status: ConnectPortalSnapshot): string {
  return `<div class="facts">
    <div class="fact"><span>Stripe account</span><strong>${escapeHtml(status.stripeAccountId)}</strong></div>
    <div class="fact"><span>Settlement</span><strong>${escapeHtml(status.defaultCurrency.toUpperCase())}</strong></div>
    <div class="fact"><span>Charges</span><strong>${status.chargesEnabled ? 'Enabled' : 'Waiting'}</strong></div>
    <div class="fact"><span>Payouts</span><strong>${status.payoutsEnabled ? 'Enabled' : 'Waiting'}</strong></div>
    <div class="fact"><span>Country</span><strong>${escapeHtml(status.country ?? 'Not set')}</strong></div>
    <div class="fact"><span>Platform fee</span><strong>${(status.applicationFeeBps / 100).toFixed(2)}%</strong></div>
  </div>`;
}

export function renderConnectDashboard(props: ConnectDashboardProps): string {
  if (!props.authenticated) {
    const body = `<main class="gate"><section class="hero"><div class="eyebrow">Secure operator handoff</div><h1>Control stays <em>with you.</em></h1><p class="lede">VenomBot is exchanging the private link from Discord for a short-lived browser session. The link never enters server logs.</p><div class="gate-status" role="status" aria-live="polite"><span class="spinner" id="gate-spinner" aria-hidden="true"></span><span id="gate-message">Checking your operator pass…</span></div></section></main>`;
    const script = `<script>(()=>{const message=document.getElementById('gate-message');const spinner=document.getElementById('gate-spinner');const stop=(text)=>{spinner.classList.add('hidden');message.textContent=text;};const hash=new URLSearchParams(location.hash.slice(1));const payload={guild:hash.get('guild')||'',expires:hash.get('expires')||'',nonce:hash.get('nonce')||'',token:hash.get('token')||''};if(!payload.guild||!payload.expires||!payload.nonce||!payload.token){stop('Open this dashboard from the private link VenomBot sent in Discord.');return;}fetch('/venom/connect/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),credentials:'same-origin'}).then(r=>{if(r.status===429)throw new Error('rate');if(!r.ok)throw new Error('invalid');history.replaceState(null,'','/venom/connect');location.reload();}).catch(error=>{history.replaceState(null,'','/venom/connect');stop(error.message==='rate'?'Too many attempts. Wait one minute and request a fresh link in Discord.':'This operator link is invalid or expired. Request a fresh dashboard link in Discord.');});})();</script>`;
    return documentShell('VenomBot • Secure handoff', body, script);
  }

  const guildId = props.guildId ?? '';
  const guildName = props.guildName || `Discord guild ${guildId}`;
  const status = props.status ?? null;
  const csrf = escapeHtml(props.csrfToken ?? '');
  const expires = escapeHtml(props.sessionExpires ?? '');
  const disconnected = Boolean(status?.disconnectedAt);
  const linked = Boolean(status && !disconnected);
  const complete = Boolean(linked && status?.onboardingState === 'complete' && status.chargesEnabled && status.payoutsEnabled && status.detailsSubmitted);
  const email = escapeHtml(status?.email ?? '');
  const notice = props.notice ? `<div class="flash ok" role="status">${escapeHtml(props.notice)}</div>` : '';
  const error = props.error ? `<div class="flash error" role="alert">${escapeHtml(props.error)}</div>` : '';
  const signalState = status?.disconnectedAt ? 'disabled' : status?.onboardingState;
  const cookieFields = `<input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="expires" value="${expires}">`;
  const accountNotice = disconnected
    ? `<div class="flash error"><strong>Disconnected ${escapeHtml(status?.disconnectedAt ?? '')}</strong><br>${escapeHtml(status?.disconnectedReason ?? 'No reason recorded.')}</div>`
    : status?.requirementsDisabledReason
      ? `<div class="flash error"><strong>Stripe requires attention</strong><br>${escapeHtml(status.requirementsDisabledReason)}</div>`
      : '';
  const onboardingCard = complete
    ? `<article class="card"><div class="section-title"><div><h2>Commerce is ready</h2><p>Stripe has enabled charges, payouts and merchant details for this guild.</p></div>${badge(status)}</div><p>No onboarding action is required. Refresh the account signal if Stripe asks for updated information.</p></article>`
    : `<article class="card"><div class="section-title"><div><h2>${disconnected ? 'Reconnect your Stripe account' : linked ? 'Continue required verification' : 'Connect your Stripe account'}</h2><p>Stripe hosts identity, banking and compliance steps.</p></div></div>${accountNotice}
        <form method="post" action="/venom/connect/action">${cookieFields}<input type="hidden" name="action" value="start">
          <div class="form-grid"><label>Operator email<input type="email" name="email" value="${email}" autocomplete="email" maxlength="254" placeholder="owner@example.com" required><span class="hint">Used by Stripe for onboarding notices.</span></label><label>Business country<input type="text" value="United States (US)" readonly aria-readonly="true"><input type="hidden" name="country" value="US"><span class="hint">Puerto Rico businesses use US.</span></label></div>
          <div class="actions"><button class="button" type="submit">${disconnected ? 'Reconnect with Stripe' : linked ? 'Continue secure onboarding' : 'Connect with Stripe'}</button></div>
        </form>
      </article>`;
  const body = `<div class="shell">
    <header class="topbar"><a class="brand" href="/venom"><span class="mark">V</span><span class="brand-copy"><strong>VENOMBOT</strong><span>Operator Control Deck</span></span></a><div class="session">Private session · expires ${new Date(Number(props.sessionExpires ?? '0') * 1000).toISOString().slice(11,16)} UTC<form class="session-form" method="post" action="/venom/connect/action">${cookieFields}<input type="hidden" name="action" value="logout"><button type="submit">End session</button></form></div></header>
    <main class="layout">
      ${notice}${error}
      <section class="hero"><div class="eyebrow">Stripe Connect · Guild scoped</div><h1>Commerce without <em>command clutter.</em></h1><p class="lede">Configure payouts, verify readiness and continue Stripe onboarding from one private workspace. Discord remains the secure front door—not the settings screen.</p><div class="guild-chip"><i></i>${escapeHtml(guildName)} · ${escapeHtml(guildId)}</div></section>
      <aside class="side">
        <section class="card"><div class="section-title"><div><h2>Connection signal</h2><p>${badge(status)}</p></div></div><div class="signal">
          <div class="signal-row ${linked ? 'on' : disconnected ? 'warn' : ''}"><span class="node"></span><div><b>Account linked</b><small>${linked ? 'Stripe account allocated' : disconnected ? 'Disconnected by operator' : 'Start below'}</small></div></div>
          <div class="signal-row ${linked && status?.detailsSubmitted ? 'on' : signalState === 'restricted' ? 'warn' : ''}"><span class="node"></span><div><b>Identity verified</b><small>${linked && status?.detailsSubmitted ? 'Details submitted' : status?.requirementsDisabledReason ? 'Stripe action required' : 'Verification not complete'}</small></div></div>
          <div class="signal-row ${complete ? 'on' : ''}"><span class="node"></span><div><b>Ready for commerce</b><small>${complete ? 'Charges and payouts online' : 'No traffic routed yet'}</small></div></div>
        </div></section>
        <section class="card"><h2>Web-first by design</h2><p>This pass is tied to one Discord guild and expires automatically. VenomBot never asks you to paste a Stripe secret into Discord.</p></section>
      </aside>
      <section class="workspace">
        ${onboardingCard}
        <article class="card"><div class="section-title"><div><h2>Account telemetry</h2><p>Last known Stripe state. Refresh on demand.</p></div>${badge(status)}</div>
          ${status ? snapshotFacts(status) : '<p>No Stripe account has been allocated for this guild. Start onboarding when you are ready.</p>'}
          ${status?.requirementsDisabledReason && !disconnected ? `<div class="flash error">Stripe reason: ${escapeHtml(status.requirementsDisabledReason)}</div>` : ''}
          ${disconnected ? `<div class="flash error">Disconnected ${escapeHtml(status?.disconnectedAt ?? '')}: ${escapeHtml(status?.disconnectedReason ?? 'No reason recorded.')}</div>` : ''}
          <form method="post" action="/venom/connect/action"><input type="hidden" name="action" value="refresh">${cookieFields}<div class="actions"><button class="button secondary" type="submit">Refresh Stripe status</button></div></form>
          ${status && !status.disconnectedAt ? `<details><summary>Disconnect account</summary><div class="danger-zone"><p>New Connect checkout routing stops for this guild. Existing paid orders and records remain.</p><form method="post" action="/venom/connect/action">${cookieFields}<input type="hidden" name="action" value="disable"><label>Reason<textarea name="reason" maxlength="200" placeholder="Why is this connection being disabled?" required></textarea></label><label>Type DISCONNECT to confirm<input name="confirm" pattern="DISCONNECT" autocomplete="off" required></label><div class="actions"><button class="button danger" type="submit">Disable Stripe Connect</button></div></form></div></details>` : ''}
        </article>
      </section>
    </main>
    <footer class="footer"><span>${escapeHtml(BRAND.footer)}</span><span>Support · ${escapeHtml(process.env.VENOM_SUPPORT_EMAIL ?? 'support@example.com')}</span></footer>
  </div>`;
  return documentShell('VenomBot • Connect Control Deck', body);
}

/** Stripe return/error pages retain action-scoped signed links. */
export function renderConnectPortal(props: ConnectPortalProps): string {
  const message = props.page === 'return'
    ? 'Stripe received your onboarding details. Return to the Control Deck to see the synchronized account signal.'
    : props.message ?? (props.status ? `Stripe Connect is ${props.status.onboardingState}.` : 'No connected account is available.');
  const body = `<main class="gate"><section class="hero"><div class="eyebrow">Stripe Connect</div><h1>${props.page === 'error' ? 'Action needs attention.' : 'Handoff complete.'}</h1><p class="lede">${escapeHtml(message)}</p><div class="actions"><a class="button secondary" href="/venom/connect">Return to Control Deck</a></div></section></main>`;
  return documentShell(`VenomBot Commerce — ${props.page}`, body);
}
