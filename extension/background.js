// Jamie's Brief: the background worker.
// - Sends every new tab in Comet to https://jamie-catt.com/brief/ (or the bundled offline copy).
// - Holds the Google sign-ins (read-only) and pulls today's events and unread mail.
// - Answers the brief page. Tokens stay here: getState never includes them.
// Changing this file or manifest.json means reloading the extension in comet://extensions.

const CLIENT_ID = '505256316993-t3gem667tl3jm69dtrvg40s4704irepn.apps.googleusercontent.com';
const BRIEF_URL = 'https://jamie-catt.com/brief/';
const SITE_ORIGIN = 'https://jamie-catt.com';
const SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
];
const DEFAULT_ACCOUNTS = [
  { email: 'jmgcatt@gmail.com', label: 'Personal' },
  { email: 'jamie.catt@10kr.co', label: '10KR' },
  { email: 'laro@laro.design', label: 'Laro Design' },
];
const TZ = 'America/Los_Angeles';
const G = 'https://www.googleapis.com';

/* ---------- settings that live on the website ----------
   https://jamie-catt.com/brief/config.json holds the settings Jamie may want to change (which mail to show,
   how many, the morning refresh hour, which new-tab addresses to catch). The extension reads it on startup,
   before each refresh and whenever the brief opens, so editing that file on the site is enough: no reinstall.
   It's data only (no code). Anything missing or invalid falls back to these defaults. */
const CONFIG_URL = 'https://jamie-catt.com/brief/config.json';
const DEFAULTS = {
  mailQuery: 'in:inbox is:unread newer_than:2d -category:promotions -category:social -category:updates',
  mailMax: 5,
  skipDeclined: true,
  calendarDays: 2, // today and tomorrow; the page shows tomorrow's from 4 PM
  // the Notion databases the brief may read and update, by name
  notion: { language: '4236e7463165813c99edd68f5c9a69e3', drawing: '4296e7463165812bab5cf0c723e69710' },
  dailyHour: 8,
  newTab: ['^https://www\\.perplexity\\.ai/?\\?(.*&)?erp=new_tab', '^(chrome|comet)://newtab\\b'],
};
let config = Object.assign({}, DEFAULTS);
let newTabRes = compile(DEFAULTS.newTab);

function compile(list) {
  const out = [];
  for (const src of list || []) { try { out.push(new RegExp(src)); } catch (e) {} }
  return out;
}
function clean(c) {
  const o = Object.assign({}, DEFAULTS);
  if (!c || typeof c !== 'object') return o;
  if (typeof c.mailQuery === 'string' && c.mailQuery.length < 500) o.mailQuery = c.mailQuery;
  if (Number.isInteger(c.mailMax) && c.mailMax >= 1 && c.mailMax <= 20) o.mailMax = c.mailMax;
  if (typeof c.skipDeclined === 'boolean') o.skipDeclined = c.skipDeclined;
  if (c.notion && typeof c.notion === 'object') {
    const n = {};
    for (const [k, v] of Object.entries(c.notion)) {
      const id = String(v || '').replace(/-/g, '').toLowerCase();
      if (/^[a-z]{1,20}$/.test(k) && /^[0-9a-f]{32}$/.test(id)) n[k] = id;
    }
    o.notion = n;
  }
  if (Number.isInteger(c.calendarDays) && c.calendarDays >= 1 && c.calendarDays <= 7) o.calendarDays = c.calendarDays;
  if (Number.isInteger(c.dailyHour) && c.dailyHour >= 0 && c.dailyHour <= 23) o.dailyHour = c.dailyHour;
  if (Array.isArray(c.newTab) && c.newTab.every(x => typeof x === 'string') && compile(c.newTab).length) o.newTab = c.newTab.slice(0, 10);
  return o;
}
function use(c) { config = c; newTabRes = compile(c.newTab); }
// the last settings fetched, so a quick restart offline still uses them
const configLoaded = chrome.storage.local.get('config').then(({ config: c }) => { if (c) use(clean(c)); });
// fetch the latest settings; true when they changed
async function loadConfig() {
  await configLoaded;
  try {
    const res = await fetch(CONFIG_URL, { cache: 'no-store' });
    if (!res.ok) return false;
    const c = clean(await res.json());
    if (JSON.stringify(c) === JSON.stringify(config)) return false;
    const hourChanged = c.dailyHour !== config.dailyHour;
    use(c);
    await chrome.storage.local.set({ config: c });
    if (hourChanged) armDaily();
    return true;
  } catch (e) { return false; }
}
const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(false), ms))]);

/* ---------- new tabs ---------- */

const isNewTab = url => !!url && newTabRes.some(re => re.test(url));
const sent = new Map(); // tabId -> time, so one new tab is only redirected once

function redirect(tabId, url) {
  if (!isNewTab(url)) return;
  const t = sent.get(tabId);
  if (t && Date.now() - t < 3000) return;
  sent.set(tabId, Date.now());
  const target = navigator.onLine ? BRIEF_URL : chrome.runtime.getURL('offline/index.html');
  chrome.tabs.update(tabId, { url: target }).catch(() => {});
}
chrome.tabs.onCreated.addListener(tab => redirect(tab.id, tab.pendingUrl || tab.url));
chrome.tabs.onUpdated.addListener((tabId, info, tab) => redirect(tabId, info.url || tab.pendingUrl || tab.url));
chrome.tabs.onRemoved.addListener(tabId => sent.delete(tabId));

/* ---------- storage ---------- */
// local:   settings { clientId }, accounts { email: { label, events, emails, pulledAt, connected, needsSignin, error } }
// session: tokens   { email: { token, exp } }   (cleared when the browser quits; refreshed silently)

async function getAccounts() {
  const { accounts } = await chrome.storage.local.get('accounts');
  return accounts || {};
}
async function saveAccount(email, patch) {
  const accounts = await getAccounts();
  accounts[email] = Object.assign({ label: email, events: [], emails: [], pulledAt: 0, connected: false, needsSignin: false, error: '' }, accounts[email], patch);
  await chrome.storage.local.set({ accounts });
  return accounts[email];
}
async function getTokens() {
  const { tokens } = await chrome.storage.session.get('tokens');
  return tokens || {};
}
async function setToken(email, tok) {
  const tokens = await getTokens();
  if (tok) tokens[email] = tok; else delete tokens[email];
  await chrome.storage.session.set({ tokens });
}
async function clientId() {
  const { settings } = await chrome.storage.local.get('settings');
  return (settings && settings.clientId) || CLIENT_ID;
}

async function seed() {
  const accounts = await getAccounts();
  for (const a of DEFAULT_ACCOUNTS) {
    if (!accounts[a.email]) accounts[a.email] = { label: a.label, events: [], emails: [], pulledAt: 0, connected: false, needsSignin: false, error: '' };
    else accounts[a.email].label = a.label;
  }
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ accounts, settings: Object.assign({ clientId: CLIENT_ID }, settings) });
}

/* ---------- Google sign-in ---------- */

class SigninError extends Error {}

async function authFlow(email, interactive) {
  const p = new URLSearchParams({
    client_id: await clientId(),
    response_type: 'token',
    redirect_uri: chrome.identity.getRedirectURL(),
    scope: SCOPES.join(' '),
    login_hint: email,
    include_granted_scopes: 'true',
    prompt: interactive ? 'select_account' : 'none',
  });
  const opts = { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + p, interactive };
  if (!interactive) { opts.abortOnLoadForNonInteractive = false; opts.timeoutMsForNonInteractive = 15000; }
  let back;
  try { back = await chrome.identity.launchWebAuthFlow(opts); }
  catch (e) { throw new SigninError(interactive ? 'sign-in was closed before it finished' : 'sign-in expired, reconnect to continue'); }
  if (!back) throw new SigninError('sign-in did not finish');
  const r = new URLSearchParams(new URL(back).hash.slice(1));
  if (r.get('error')) throw new SigninError(interactive ? 'google said: ' + r.get('error').replace(/_/g, ' ') : 'sign-in expired, reconnect to continue');
  const token = r.get('access_token');
  if (!token) throw new SigninError('google sent no access token');
  const granted = (r.get('scope') || '').split(' ');
  const missing = SCOPES.filter(s => !granted.includes(s));
  if (missing.length && r.get('scope')) throw new SigninError('calendar and gmail access were not both allowed. Reconnect and tick every box');
  return { token, exp: Date.now() + (Number(r.get('expires_in')) || 3600) * 1000 };
}

async function whoIs(token) {
  const res = await fetch(G + '/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) throw new SigninError('could not read which google account this is (' + res.status + ')');
  return ((await res.json()).email || '').toLowerCase();
}

async function token(email, { fresh = false } = {}) {
  if (!fresh) {
    const t = (await getTokens())[email];
    if (t && t.exp > Date.now() + 60000) return t.token;
  }
  const t = await authFlow(email, false);
  await setToken(email, t);
  return t.token;
}

async function api(email, path) {
  let res = await fetch(G + path, { headers: { Authorization: 'Bearer ' + await token(email) } });
  if (res.status === 401) res = await fetch(G + path, { headers: { Authorization: 'Bearer ' + await token(email, { fresh: true }) } });
  if (res.status === 401) throw new SigninError('google no longer accepts this sign-in, reconnect to continue');
  if (!res.ok) {
    let msg = '';
    try { msg = ((await res.json()).error || {}).message || ''; } catch (e) {}
    const what = path.startsWith('/gmail') ? 'Gmail' : 'Google Calendar';
    if (res.status === 403 && /insufficient|scope/i.test(msg)) throw new SigninError(what + ' access was not allowed, reconnect and tick every box');
    if (res.status === 403 && /has not been used|is disabled|accessNotConfigured|SERVICE_DISABLED/i.test(msg))
      throw new Error('the ' + what + ' API is turned off in your Google Cloud project. Turn it on (APIs & Services > Library > ' + what + ' API > Enable), wait a minute, then press refresh');
    throw new Error(what + ' error ' + res.status + (msg ? ': ' + msg : ''));
  }
  return res.json();
}

/* ---------- pulling today's data ---------- */

function todayRange() {
  const a = new Date(); a.setHours(0, 0, 0, 0);
  const b = new Date(a); b.setDate(b.getDate() + config.calendarDays);
  return [a.toISOString(), b.toISOString()];
}

async function pullEvents(email) {
  const list = await api(email, '/calendar/v3/users/me/calendarList?maxResults=250');
  const cals = (list.items || []).filter(c => c.selected);
  const [min, max] = todayRange();
  const seen = new Set(), out = [];
  let failed = null, worked = 0;
  for (const c of cals) {
    const q = new URLSearchParams({ timeMin: min, timeMax: max, singleEvents: 'true', orderBy: 'startTime', maxResults: '100' });
    let data;
    // one calendar that can't be read (a shared or subscribed one) doesn't stop the others
    try { data = await api(email, '/calendar/v3/calendars/' + encodeURIComponent(c.id) + '/events?' + q); worked++; }
    catch (e) { if (e instanceof SigninError) throw e; failed = failed || e; continue; }
    for (const e of data.items || []) {
      if (e.status === 'cancelled') continue;
      const me = (e.attendees || []).find(a => a.self);
      if (config.skipDeclined && me && me.responseStatus === 'declined') continue;
      const start = e.start && (e.start.dateTime || e.start.date);
      const key = (e.iCalUID || e.id) + '|' + start;
      if (!start || seen.has(key)) continue;
      seen.add(key);
      out.push({
        title: e.summary || '',
        start,
        end: e.end && (e.end.dateTime || e.end.date) || '',
        allDay: !(e.start && e.start.dateTime),
        calendar: c.summaryOverride || c.summary || '',
        link: e.htmlLink || '',
      });
    }
  }
  if (failed && !worked) throw failed;
  out.sort((x, y) => (y.allDay - x.allDay) || (new Date(x.start) - new Date(y.start)));
  return out;
}

async function pullEmails(email) {
  const q = new URLSearchParams({ maxResults: String(config.mailMax), q: config.mailQuery });
  const list = await api(email, '/gmail/v1/users/me/messages?' + q);
  const out = [];
  for (const m of list.messages || []) {
    const d = await api(email, '/gmail/v1/users/me/messages/' + m.id + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject');
    const h = name => ((d.payload && d.payload.headers || []).find(x => x.name.toLowerCase() === name) || {}).value || '';
    const from = h('from');
    out.push({
      from: from.replace(/\s*<[^>]*>\s*$/, '').replace(/^"(.*)"$/, '$1') || from,
      subject: h('subject'),
      date: Number(d.internalDate) || 0,
      link: 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(email) + '#inbox/' + (d.threadId || m.id),
    });
  }
  return out;
}

// calendar and mail are pulled separately: if one fails, the other still shows
async function pull(email) {
  const patch = {}, errors = [];
  let signin = false;
  for (const [key, fn] of [['events', pullEvents], ['emails', pullEmails]]) {
    try {
      if (key === 'events') patch.calThrough = Date.parse(todayRange()[1]);
      patch[key] = await fn(email);
    }
    catch (e) {
      if (key === 'events') delete patch.calThrough;
      if (e instanceof SigninError) signin = true;
      const m = e.message || String(e);
      errors.push(/failed to fetch|network/i.test(m) ? 'could not reach Google (offline?)' : m);
    }
  }
  if (signin) await setToken(email, null);
  if (patch.events || patch.emails) Object.assign(patch, { pulledAt: Date.now(), connected: true });
  await saveAccount(email, Object.assign(patch, { needsSignin: signin, error: [...new Set(errors)].join(' / ') }));
}

let running = null;
function refreshAll() {
  if (!running) {
    running = (async () => {
      await within(loadConfig(), 5000);
      const accounts = await getAccounts();
      await Promise.all(Object.keys(accounts).filter(e => accounts[e].connected).map(pull));
      await chrome.storage.local.set({ lastRefresh: Date.now() });
    })().finally(() => { running = null; });
  }
  return running;
}

async function connect(email, { fresh }) {
  email = (email || '').trim().toLowerCase();
  if (!email) throw new Error('no account given');
  if (fresh) await setToken(email, null);
  const accounts = await getAccounts();
  if (!accounts[email]) await saveAccount(email, { label: email });
  try {
    const t = await authFlow(email, true);
    const who = await whoIs(t.token);
    if (who && who !== email) throw new SigninError('you picked ' + who + '. Choose ' + email + ' instead');
    await setToken(email, t);
    await saveAccount(email, { connected: true, needsSignin: false, error: '' });
  } catch (e) {
    await saveAccount(email, { needsSignin: true, error: e.message || String(e) });
    return;
  }
  await pull(email);
}

async function remove(email) {
  await setToken(email, null);
  const accounts = await getAccounts();
  const def = DEFAULT_ACCOUNTS.find(a => a.email === email);
  if (def) accounts[email] = { label: def.label, events: [], emails: [], pulledAt: 0, connected: false, needsSignin: false, error: '' };
  else delete accounts[email];
  await chrome.storage.local.set({ accounts });
}

// what the page gets: copied field by field, so nothing else (tokens included) can slip through
async function publicState() {
  const accounts = await getAccounts();
  const { lastRefresh } = await chrome.storage.local.get('lastRefresh');
  const out = {};
  for (const [email, a] of Object.entries(accounts)) {
    out[email] = {
      label: String(a.label || email),
      connected: !!a.connected,
      needsSignin: !!a.needsSignin,
      error: String(a.error || ''),
      pulledAt: Number(a.pulledAt) || 0,
      calThrough: Number(a.calThrough) || 0,
      events: (a.events || []).map(e => ({ title: e.title, start: e.start, end: e.end, allDay: !!e.allDay, calendar: e.calendar, link: e.link })),
      emails: (a.emails || []).map(m => ({ from: m.from, subject: m.subject, date: m.date, link: m.link })),
    };
  }
  return { ok: true, accounts: out, order: DEFAULT_ACCOUNTS.map(a => a.email), lastRefresh: lastRefresh || 0, refreshing: !!running, notion: { connected: !!(await notionKey()) } };
}

/* ---------- Notion (read and tick off rows in the databases named in the settings) ----------
   Jamie pastes a Notion integration key on the extension's own settings page; it stays in the extension. */
const NOTION = 'https://api.notion.com/v1';
async function notionKey() { const { notionKey: k } = await chrome.storage.local.get('notionKey'); return k || ''; }
async function notionFetch(path, opts = {}) {
  const key = await notionKey();
  if (!key) throw new Error('notion is not connected');
  const res = await fetch(NOTION + path, Object.assign({}, opts, { headers: { Authorization: 'Bearer ' + key, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' } }));
  let body = null;
  try { body = await res.json(); } catch (e) {}
  if (!res.ok) {
    const m = body && body.message || '';
    if (res.status === 401) throw new Error('notion no longer accepts the key, paste a new one in settings');
    if (res.status === 404) throw new Error('notion can\'t see that page. In Notion, open Study > ... > Connections and add your integration');
    throw new Error('notion error ' + res.status + (m ? ': ' + m : ''));
  }
  return body;
}
function dbId(name) { const id = (config.notion || {})[name]; if (!id) throw new Error('unknown notion database'); return id; }
async function notionQuery(name, body) {
  const b = {};
  if (body && body.filter) b.filter = body.filter;
  if (body && body.sorts) b.sorts = body.sorts;
  b.page_size = Math.min(100, Math.max(1, Number(body && body.page_size) || 100));
  const data = await notionFetch('/databases/' + dbId(name) + '/query', { method: 'POST', body: JSON.stringify(b) });
  return (data.results || []).map(p => ({ id: p.id, url: p.url, properties: p.properties }));
}
async function notionUpdate(name, pageId, properties) {
  const id = String(pageId || '').replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(id)) throw new Error('bad page');
  const page = await notionFetch('/pages/' + id);
  // only rows that live in the named database can be changed
  if (!page.parent || String(page.parent.database_id || '').replace(/-/g, '') !== dbId(name)) throw new Error('that row is not in the ' + name + ' database');
  const p = await notionFetch('/pages/' + id, { method: 'PATCH', body: JSON.stringify({ properties }) });
  return { id: p.id, url: p.url, properties: p.properties };
}

/* ---------- messages from the page ---------- */

async function handle(msg) {
  switch (msg && msg.type) {
    case 'getState':
      // new settings on the site: pull again with them (the page waits for it when refreshing is true)
      if (await within(loadConfig(), 1500)) refreshAll();
      break;
    case 'connect': await connect(msg.email, { fresh: false }); break;
    case 'reconnect': await connect(msg.email, { fresh: true }); break;
    case 'refresh': await refreshAll(); break;
    case 'remove': await remove(String(msg.email || '').toLowerCase()); break;
    case 'openSettings': await chrome.runtime.openOptionsPage(); return { ok: true };
    case 'notionQuery': await configLoaded; return { ok: true, rows: await notionQuery(String(msg.db), msg.body) };
    case 'notionUpdate': await configLoaded; return { ok: true, row: await notionUpdate(String(msg.db), msg.pageId, msg.properties) };
    default: return { ok: false, error: 'unknown message' };
  }
  return publicState();
}
function answer(msg, sendResponse) {
  handle(msg).then(sendResponse, e => sendResponse({ ok: false, error: e.message || String(e) }));
  return true;
}
chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  if (sender.origin !== SITE_ORIGIN) { sendResponse({ ok: false }); return; }
  return answer(msg, sendResponse);
});
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) { sendResponse({ ok: false }); return; }
  return answer(msg, sendResponse);
});

/* ---------- daily refresh at 8:00 AM Pacific ---------- */

function laParts(t) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23' });
  const p = {};
  for (const x of f.formatToParts(new Date(t))) p[x.type] = Number(x.value);
  return p;
}
// the moment it is `hour`:00 in Los Angeles on that date, whether PDT (-7) or PST (-8)
function laAt(y, m, d, hour) {
  for (const off of [7, 8]) {
    const t = Date.UTC(y, m - 1, d, hour + off);
    const p = laParts(t);
    if (p.hour === hour && p.day === d) return t;
  }
  return Date.UTC(y, m - 1, d, hour + 8);
}
function nextDaily() {
  const now = Date.now(), p = laParts(now);
  let t = laAt(p.year, p.month, p.day, config.dailyHour);
  if (t <= now + 1000) {
    const n = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
    t = laAt(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate(), config.dailyHour);
  }
  return t;
}
function armDaily() { chrome.alarms.create('daily', { when: nextDaily() }); }

chrome.alarms.onAlarm.addListener(a => {
  if (a.name !== 'daily') return;
  refreshAll().finally(armDaily);
});
chrome.runtime.onInstalled.addListener(async () => { await seed(); await configLoaded; armDaily(); refreshAll(); });
chrome.runtime.onStartup.addListener(async () => { await seed(); await configLoaded; armDaily(); refreshAll(); });
