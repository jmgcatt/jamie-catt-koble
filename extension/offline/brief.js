// jamie-catt.com/brief: Jamie's private morning page.
// The page stays hidden until Jamie's own extension answers. Anywhere else (another browser,
// no extension, an error) it goes straight to the home page and nothing is shown.
// All data comes from the extension; this file can change on the website without reinstalling it.
(function () {
  'use strict';
  var EXTENSION_ID = 'pdhipenmfffplldiaihdfmomniffcjik';
  var IN_EXTENSION = location.protocol === 'chrome-extension:'; // the offline copy bundled in the extension
  var WAIT_MS = 4000;

  function leave() { if (!IN_EXTENSION) location.replace('/'); }

  function send(msg) {
    return new Promise(function (resolve, reject) {
      try {
        var cb = function (reply) {
          var err = chrome.runtime.lastError;
          if (err || !reply || !reply.ok) reject(err || new Error((reply && reply.error) || 'no reply'));
          else resolve(reply);
        };
        if (IN_EXTENSION) chrome.runtime.sendMessage(msg, cb);
        else chrome.runtime.sendMessage(EXTENSION_ID, msg, cb);
      } catch (e) { reject(e); }
    });
  }

  // ---------- the gate ----------
  if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) { leave(); return; }
  var timer = setTimeout(leave, WAIT_MS);
  var first = send({ type: 'getState' });
  first.then(function () { clearTimeout(timer); }, function () { clearTimeout(timer); leave(); });

  var ready = new Promise(function (r) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', r, { once: true }); else r();
  });

  Promise.all([first, ready]).then(function (res) { start(res[0]); }, function () {});

  // ---------- the page ----------
  var COLORS = { 'jmgcatt@gmail.com': 'var(--moss)', 'jamie.catt@10kr.co': 'var(--indigo)', 'laro@laro.design': 'var(--persimmon)' };
  var HOUR = 3600 * 1000;
  var state = null, busy = false;
  var $ = function (s) { return document.querySelector(s); };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function safeUrl(u) { return /^https:\/\//.test(u || '') ? u : ''; }
  function time(d) { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase(); }
  function ago(t) {
    if (!t) return 'never';
    var d = new Date(t), today = new Date();
    return d.toDateString() === today.toDateString() ? time(d) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toLowerCase() + ', ' + time(d);
  }
  function tag(email) {
    var a = state.accounts[email] || {};
    return '<span class="tag" style="--c:' + (COLORS[email] || 'var(--ink-soft)') + '"><i></i>' + esc(a.label || email) + '</span>';
  }
  function emails() {
    var order = state.order || [];
    return Object.keys(state.accounts).sort(function (a, b) {
      var x = order.indexOf(a), y = order.indexOf(b);
      return (x < 0 ? 99 : x) - (y < 0 ? 99 : y);
    });
  }
  function haveData() { return emails().some(function (e) { return state.accounts[e].pulledAt > 0; }); }
  function attention(a) { return !a.connected || a.needsSignin || !!a.error; }

  function start(reply) {
    try {
      var n = Math.round(180 * Math.min(3, Math.max(1, devicePixelRatio || 1)));
      var c = document.createElement('canvas'); c.width = c.height = n;
      var x = c.getContext('2d'), img = x.createImageData(n, n);
      for (var i = 0; i < img.data.length; i += 4) { var v = 120 + Math.random() * 135; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
      x.putImageData(img, 0, 0);
      document.body.style.setProperty('--grain', 'url(' + c.toDataURL() + ')');
    } catch (e) {}

    tick(); setInterval(tick, 1000);
    weather(); setInterval(weather, 30 * 60 * 1000);
    wire();
    show(reply);
    document.documentElement.classList.remove('locked');
    var q = $('.ask-field input'); if (q) q.focus();
    snapRules();
    if (document.fonts) document.fonts.ready.then(snapRules);

    // data older than an hour gets refreshed now
    var stale = emails().some(function (e) { var a = state.accounts[e]; return a.connected && !a.needsSignin && Date.now() - a.pulledAt > HOUR; });
    if (stale && !reply.refreshing) run({ type: 'refresh' });
    // pick up the morning refresh if the tab stays open
    setInterval(function () { if (!busy) send({ type: 'getState' }).then(show, function () {}); }, 10 * 60 * 1000);
  }

  function run(msg, btn) {
    busy = true;
    $('#refreshBtn').classList.add('spin');
    if (btn) btn.disabled = true;
    return send(msg).then(show, function () {}).then(function () {
      busy = false;
      $('#refreshBtn').classList.remove('spin');
      if (btn) btn.disabled = false;
    });
  }

  function tick() {
    var now = new Date(), h = now.getHours();
    var part = h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
    var g = 'good ' + part + ', jamie';
    if ($('#greet').textContent !== g) $('#greet').textContent = g;
    $('#today').textContent = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    $('#clock').textContent = time(now);
  }

  function wire() {
    $('#refreshBtn').addEventListener('click', function () { if (!busy) run({ type: 'refresh' }); });
    var btn = $('#acctBtn'), list = $('#acctList');
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      list.hidden = !list.hidden;
      btn.setAttribute('aria-expanded', String(!list.hidden));
    });
    document.addEventListener('click', function (e) {
      if (!list.hidden && !list.contains(e.target) && e.target !== btn) { list.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !list.hidden) { list.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.focus(); } });
    list.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]');
      if (!b) return;
      e.stopPropagation();
      run({ type: b.getAttribute('data-act'), email: b.getAttribute('data-email') }, b);
    });
  }

  function show(reply) {
    state = reply;
    renderAccounts();
    renderEvents();
    renderMail();
  }

  function renderAccounts() {
    var any = false;
    $('#acctList').innerHTML = emails().map(function (email) {
      var a = state.accounts[email], status, cls = '', act = '';
      if (attention(a)) any = true;
      if (!a.connected) { status = 'not connected'; act = '<button class="paper-btn" type="button" data-act="connect" data-email="' + esc(email) + '">connect</button>'; }
      else if (a.needsSignin) { status = 'needs to sign in again'; cls = ' bad'; act = '<button class="paper-btn" type="button" data-act="reconnect" data-email="' + esc(email) + '">reconnect</button>'; }
      else if (a.error) { status = 'could not update'; cls = ' bad'; act = '<button class="paper-btn" type="button" data-act="reconnect" data-email="' + esc(email) + '">reconnect</button>'; }
      else status = 'connected \u00b7 updated ' + ago(a.pulledAt);
      if (a.connected) act += '<button class="text-btn" type="button" data-act="remove" data-email="' + esc(email) + '">disconnect</button>';
      return '<div class="acct-row"><b>' + esc(a.label) + '</b><p class="meta">' + esc(email) + '</p>' +
        '<p class="acct-status' + cls + '">' + esc(status) + '</p>' +
        (a.error ? '<p class="acct-err">' + esc(a.error) + '</p>' : '') +
        '<div class="acct-actions">' + act + '</div></div>';
    }).join('');
    $('#acctDot').hidden = !any;
    $('#acctBtn').setAttribute('aria-label', any ? 'Accounts: one needs attention' : 'Accounts');
  }

  function renderEvents() {
    var list = [];
    emails().forEach(function (email) {
      (state.accounts[email].events || []).forEach(function (e) { list.push({ e: e, email: email }); });
    });
    if (!list.length) { $('#events').innerHTML = '<li><p class="empty">' + (haveData() ? 'nothing scheduled' : 'no data yet, check the account menu') + '</p></li>'; return; }
    list.sort(function (x, y) { return (y.e.allDay - x.e.allDay) || (new Date(x.e.start) - new Date(y.e.start)); });
    var now = Date.now();
    $('#events').innerHTML = list.map(function (x) {
      var e = x.e, when, cls = '';
      if (e.allDay) when = 'all day';
      else {
        var s = new Date(e.start), en = new Date(e.end);
        when = time(s) + (e.end ? ' \u2013 ' + time(en) : '');
        if (e.end && en.getTime() < now) cls = 'past';
        else if (s.getTime() <= now) cls = 'now';
      }
      var title = esc(e.title || '(no title)'), href = safeUrl(e.link);
      return '<li class="' + cls + '"><span class="line"><span class="when">' + esc(when) + '</span>' + tag(x.email) + '</span>' +
        (href ? '<a class="ttl" href="' + esc(href) + '" target="_blank" rel="noopener">' + title + '</a>' : '<span class="ttl">' + title + '</span>') + '</li>';
    }).join('');
  }

  function renderMail() {
    var list = [];
    emails().forEach(function (email) {
      (state.accounts[email].emails || []).forEach(function (m) { list.push({ m: m, email: email }); });
    });
    if (!list.length) { $('#mail').innerHTML = '<li><p class="empty">' + (haveData() ? 'no unread mail' : 'no data yet, check the account menu') + '</p></li>'; return; }
    list.sort(function (x, y) { return (y.m.date || 0) - (x.m.date || 0); });
    $('#mail').innerHTML = list.map(function (x) {
      var m = x.m, href = safeUrl(m.link), subj = esc(m.subject || '(no subject)');
      return '<li><span class="line"><span class="when">' + esc(m.date ? ago(m.date) : '') + '</span>' + tag(x.email) + '</span>' +
        '<span class="sub">' + esc(m.from) + '</span>' +
        (href ? '<a class="ttl" href="' + esc(href) + '" target="_blank" rel="noopener">' + subj + '</a>' : '<span class="ttl">' + subj + '</span>') + '</li>';
    }).join('');
  }

  // ---------- weather: Placerville, CA from Open-Meteo ----------
  var WX_URL = 'https://api.open-meteo.com/v1/forecast?latitude=38.7296&longitude=-120.7985' +
    '&current=temperature_2m,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    '&temperature_unit=fahrenheit&timezone=America%2FLos_Angeles&forecast_days=1';
  var WMO = {
    0: ['clear', 'sun'], 1: ['mostly clear', 'sun'], 2: ['partly cloudy', 'part'], 3: ['overcast', 'cloud'],
    45: ['fog', 'fog'], 48: ['freezing fog', 'fog'],
    51: ['light drizzle', 'rain'], 53: ['drizzle', 'rain'], 55: ['heavy drizzle', 'rain'], 56: ['freezing drizzle', 'rain'], 57: ['freezing drizzle', 'rain'],
    61: ['light rain', 'rain'], 63: ['rain', 'rain'], 65: ['heavy rain', 'rain'], 66: ['freezing rain', 'rain'], 67: ['freezing rain', 'rain'],
    71: ['light snow', 'snow'], 73: ['snow', 'snow'], 75: ['heavy snow', 'snow'], 77: ['snow grains', 'snow'],
    80: ['light showers', 'rain'], 81: ['showers', 'rain'], 82: ['heavy showers', 'rain'], 85: ['snow showers', 'snow'], 86: ['heavy snow showers', 'snow'],
    95: ['thunderstorm', 'storm'], 96: ['thunderstorm with hail', 'storm'], 99: ['thunderstorm with hail', 'storm']
  };

  function art(kind, day) {
    var ink = '#4a3a2e';
    var sun = '<g><path d="M38 6 V13 M38 63 V70 M6 38 H13 M63 38 H70 M15.4 15.4 L20.4 20.4 M55.6 55.6 L60.6 60.6 M15.4 60.6 L20.4 55.6 M55.6 20.4 L60.6 15.4" stroke="' + ink + '" stroke-width="2.4" stroke-linecap="round" fill="none"/>' +
      '<circle cx="38" cy="38" r="17" fill="#f2b552" stroke="' + ink + '" stroke-width="2.4"/></g>';
    var moon = '<path d="M46 12 C30 13 21 27 24 41 C27 55 42 63 56 57 C42 55 34 44 36 31 C37.5 22 41 16 46 12 Z" fill="#f3e9d6" stroke="' + ink + '" stroke-width="2.4" stroke-linejoin="round"/>';
    var cloud = function (x, y, f) {
      return '<path transform="translate(' + x + ' ' + y + ')" d="M14 46 C4 46 2 33 12 30 C11 19 25 14 31 22 C35 10 55 10 58 24 C70 22 76 36 67 44 C66 46 64 46 62 46 Z" fill="' + (f || '#fbf6ec') + '" stroke="' + ink + '" stroke-width="2.4" stroke-linejoin="round"/>';
    };
    var sky = day ? sun : moon, g = '';
    if (kind === 'sun') g = '<g transform="translate(14 1)">' + sky + '</g>';
    else if (kind === 'part') g = '<g transform="translate(34 -4)">' + sky + '</g>' + cloud(6, 22);
    else if (kind === 'cloud') g = cloud(30, 2, '#f3e9d6') + cloud(8, 20);
    else if (kind === 'fog') g = cloud(16, 0) + '<path d="M10 60 Q30 56 50 60 T94 60 M18 70 Q40 66 60 70 T100 70" stroke="#76614f" stroke-width="2.4" stroke-linecap="round" fill="none"/>';
    else if (kind === 'rain') g = cloud(14, 0) + '<path d="M32 54 L28 64 M48 54 L44 64 M64 54 L60 64 M40 66 L37 74 M56 66 L53 74" stroke="#6f88bd" stroke-width="2.6" stroke-linecap="round" fill="none"/>';
    else if (kind === 'snow') g = cloud(14, 0) + '<g fill="#fffaf0" stroke="#6f88bd" stroke-width="2"><circle cx="32" cy="60" r="3"/><circle cx="50" cy="64" r="3"/><circle cx="68" cy="60" r="3"/><circle cx="41" cy="72" r="3"/><circle cx="59" cy="73" r="3"/></g>';
    else if (kind === 'storm') g = cloud(14, 0) + '<path d="M52 50 L42 64 H52 L46 76 L62 60 H52 L58 50 Z" fill="#f2b552" stroke="' + ink + '" stroke-width="2" stroke-linejoin="round"/>';
    return '<svg viewBox="0 0 104 78" aria-hidden="true"><g filter="url(#pencil)">' + g + '</g></svg>';
  }

  function weather() {
    fetch(WX_URL).then(function (r) { if (!r.ok) throw new Error(); return r.json(); }).then(function (d) {
      var cur = d.current || {}, day = d.daily || {};
      var w = WMO[cur.weather_code] || ['', 'cloud'];
      var hi = day.temperature_2m_max && day.temperature_2m_max[0], lo = day.temperature_2m_min && day.temperature_2m_min[0];
      var rain = day.precipitation_probability_max && day.precipitation_probability_max[0];
      var row = [];
      if (hi != null) row.push('high ' + Math.round(hi) + '\u00b0');
      if (lo != null) row.push('low ' + Math.round(lo) + '\u00b0');
      if (rain != null) row.push(rain + '% rain');
      $('#wx').innerHTML = '<div class="wx-main"><div class="wx-art">' + art(w[1], cur.is_day !== 0) + '</div><div>' +
        (cur.temperature_2m != null ? '<div class="wx-temp">' + Math.round(cur.temperature_2m) + '\u00b0</div>' : '') +
        (w[0] ? '<p class="wx-desc">' + esc(w[0]) + '</p>' : '') + '</div></div>' +
        '<p class="wx-row"><span>placerville, ca</span>' + row.map(function (s) { return '<span>' + esc(s) + '</span>'; }).join('') + '</p>';
    }).catch(function () {
      if (!$('#wx').innerHTML) $('#wx').innerHTML = '<p class="empty">no data yet</p>';
    });
  }

  // ---------- writing on the lines (teo's day) ----------
  // nudge the ruled lines so each line of writing sits just on a rule
  function snapRules() {
    var card = $('.lined'), li = card && card.querySelector('.rows li');
    if (!li) return;
    var rule = parseFloat(getComputedStyle(card).getPropertyValue('--rule')) || 28;
    var probe = document.createElement('span');
    probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    li.insertBefore(probe, li.firstChild);
    var base = probe.offsetTop; // measured in the card's own (unrotated) pixels
    probe.remove();
    // a rule is the last pixel of each band; put one 2px below the baseline
    var off = ((base + 2 - (rule - 1)) % rule + rule) % rule;
    card.style.setProperty('--rule-off', off + 'px');
  }
  window.addEventListener('resize', function () { if (state) snapRules(); });
})();
