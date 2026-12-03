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
  // the account each item came from, as a small caps label
  function tag(email) {
    var a = state.accounts[email] || {};
    return '<span class="tag">' + esc(a.label || email) + '</span>';
  }
  // event titles without emoji
  var EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu;
  function noEmoji(t) { return String(t || '').replace(EMOJI, '').replace(/\s{2,}/g, ' ').trim(); }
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

    try { nature(); } catch (e) {}
    tick(); setInterval(tick, 1000);
    weather(); setInterval(weather, 30 * 60 * 1000);
    wire();
    show(reply);
    document.documentElement.classList.remove('locked');
    askBar();
    var q = $('#askQ'); if (q) q.focus();
    snapRules();
    if (document.fonts) document.fonts.ready.then(snapRules);

    // data older than an hour gets refreshed now (and a pull already under way, e.g. after new settings, is waited for)
    var stale = emails().some(function (e) { var a = state.accounts[e]; return a.connected && !a.needsSignin && Date.now() - a.pulledAt > HOUR; });
    if (stale || reply.refreshing) run({ type: 'refresh' });
    // pick up the morning refresh if the tab stays open
    setInterval(function () { if (!busy) send({ type: 'getState' }).then(function (r) { show(r); loadStudy(); }, function () {}); }, 10 * 60 * 1000);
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
    renderTeo();
    // roll over to tomorrow at 4 PM and back to today at midnight, without a reload
    if (state && shownTomorrow !== null && showingTomorrow() !== shownTomorrow) renderEvents();
  }

  function wire() {
    $('#refreshBtn').addEventListener('click', function () { if (!busy) { run({ type: 'refresh' }); loadStudy(); } });
    // the perplexity menu
    var sb = $('#sideBtn'), side = $('#side');
    function setSide(open) { side.hidden = !open; sb.setAttribute('aria-expanded', String(open)); }
    sb.addEventListener('click', function (e) { e.stopPropagation(); setSide(side.hidden); });
    document.addEventListener('click', function (e) { if (!side.hidden && !side.contains(e.target) && !sb.contains(e.target)) setSide(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !side.hidden) { setSide(false); sb.focus(); } });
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
      if (b.getAttribute('data-act') === 'settings') { send({ type: 'openSettings' }).catch(function () {}); return; }
      run({ type: b.getAttribute('data-act'), email: b.getAttribute('data-email') }, b);
    });
  }

  function show(reply) {
    state = reply;
    renderAccounts();
    renderEvents();
    renderMail();
    if (!studyLoaded) { studyLoaded = true; loadStudy(); }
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
    // notion (study card): connected with a key on the extension's settings page
    if (state.notion) {
      var nOk = !!state.notion.connected;
      if (!nOk) any = true;
      $('#acctList').insertAdjacentHTML('beforeend', '<div class="acct-row"><b>Notion</b><p class="meta">study logs</p>' +
        '<p class="acct-status' + (nOk ? '' : ' bad') + '">' + (nOk ? 'connected' : 'not connected') + '</p>' +
        '<div class="acct-actions"><button class="paper-btn" type="button" data-act="settings">' + (nOk ? 'settings' : 'connect') + '</button></div></div>');
    }
    $('#acctDot').hidden = !any;
    $('#acctBtn').setAttribute('aria-label', any ? 'Menu: an account needs attention' : 'Menu');
  }

  // from 4 PM (on the laptop's own clock, wherever it is) the schedule shows tomorrow
  var TOMORROW_FROM = 16;
  function dayStart(offset) { var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offset); return d; }
  function showingTomorrow() {
    if (new Date().getHours() < TOMORROW_FROM) return false;
    var end = dayStart(2).getTime(), have = emails().filter(function (e) { return state.accounts[e].pulledAt > 0; });
    // only once every account's calendar has been pulled far enough ahead (older extensions only pull today)
    return have.length > 0 && have.every(function (e) { return (state.accounts[e].calThrough || 0) >= end; });
  }
  // an all-day event's date is a calendar day, not a moment: read it as local midnight
  function when(v, allDay) {
    if (allDay && /^\d{4}-\d{2}-\d{2}$/.test(v)) { var p = v.split('-'); return new Date(+p[0], p[1] - 1, +p[2]); }
    return new Date(v);
  }
  var shownTomorrow = null;
  function renderEvents() {
    var tmrw = showingTomorrow(); shownTomorrow = tmrw;
    var from = dayStart(tmrw ? 1 : 0).getTime(), to = dayStart(tmrw ? 2 : 1).getTime();
    var label = $('#calDay');
    label.hidden = !tmrw;
    label.textContent = tmrw ? 'tomorrow \u00b7 ' + new Date(from).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) : '';
    var list = [];
    emails().forEach(function (email) {
      (state.accounts[email].events || []).forEach(function (e) {
        var s = when(e.start, e.allDay).getTime(), en = e.end ? when(e.end, e.allDay).getTime() : s + 1;
        if (s < to && en > from) list.push({ e: e, email: email });
      });
    });
    if (!list.length) { $('#events').innerHTML = '<li><p class="empty">' + (haveData() ? (tmrw ? 'nothing scheduled tomorrow' : 'nothing scheduled') : 'no data yet, check the account menu') + '</p></li>'; return; }
    list.sort(function (x, y) { return (y.e.allDay - x.e.allDay) || (when(x.e.start) - when(y.e.start)); });
    var now = Date.now();
    $('#events').innerHTML = list.map(function (x) {
      var e = x.e, w, cls = '';
      if (e.allDay) w = 'all day';
      else {
        var s = new Date(e.start), en = new Date(e.end);
        // "9:30 - 10:00 am" when both ends share am/pm, to keep the line short
        var t1 = time(s), t2 = e.end ? time(en) : '';
        if (t2 && t1.slice(-2) === t2.slice(-2)) t1 = t1.slice(0, -3);
        w = t1 + (t2 ? ' \u2013 ' + t2 : '');
        if (!tmrw) {
          if (e.end && en.getTime() < now) cls = 'past';
          else if (s.getTime() <= now) cls = 'now';
        }
      }
      var title = esc(noEmoji(e.title) || '(no title)'), href = safeUrl(e.link);
      return '<li class="' + cls + '"><span class="line"><span class="when">' + esc(w) + '</span>' + tag(x.email) + '</span>' +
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

  // ---------- the nature behind the cards: the same mountains, pines, shrubs, meadow and gravel as outside the house ----------
  function nature() {
    var NS = 'http://www.w3.org/2000/svg', INK = '#4a3a2e', PAPER = '#fffaf0', root = $('#nature');
    if (!root || root.firstChild) return;
    function E(tag, attrs, parent) { var n = document.createElementNS(NS, tag); for (var k in attrs) n.setAttribute(k, attrs[k]); if (parent) parent.appendChild(n); return n; }
    function rng(seed) { var a = seed >>> 0; return function () { a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
    function r1(v) { return Math.round(v * 10) / 10; }
    function ell(cx, cy, rx, ry) { if (ry == null) ry = rx; return 'M' + (cx - rx) + ',' + cy + 'a' + rx + ',' + ry + ' 0 1 0 ' + 2 * rx + ',0a' + rx + ',' + ry + ' 0 1 0 ' + -2 * rx + ',0Z'; }
    function fluff(cx, cy, rx, ry, n, amp, seed) {
      var r = rng(seed || 1), P = function (a, k) { return r1(cx + rx * k * Math.cos(a)) + ',' + r1(cy + ry * k * Math.sin(a)); };
      var step = Math.PI * 2 / n, start = r() * step, A = [], i;
      for (i = 0; i < n; i++) A.push(start + i * step + (r() - .5) * step * .35);
      A.push(A[0] + Math.PI * 2);
      var d = 'M' + P(A[0], 1);
      for (i = 0; i < n; i++) { var am = (A[i] + A[i + 1]) / 2, k = 1 + amp * (.75 + r() * .6) / Math.min(rx, ry); d += 'Q' + P(am, k) + ' ' + P(A[i + 1], 1); }
      return d + 'Z';
    }
    function pine(x, b, h, w) { return 'M' + (x - w / 2) + ',' + b + 'Q' + (x - w * .15) + ',' + (b - h * .5) + ' ' + x + ',' + (b - h) + 'Q' + (x + w * .15) + ',' + (b - h * .5) + ' ' + (x + w / 2) + ',' + b + 'Q' + x + ',' + (b + 3) + ' ' + (x - w / 2) + ',' + b + 'Z'; }
    function pineLines(x, b, h, w) { return 'M' + (x - w * .28) + ',' + (b - h * .3) + 'L' + x + ',' + (b - h * .48) + 'L' + (x + w * .28) + ',' + (b - h * .3) + 'M' + (x - w * .18) + ',' + (b - h * .6) + 'L' + x + ',' + (b - h * .72) + 'L' + (x + w * .18) + ',' + (b - h * .6) + 'M' + x + ',' + b + 'V' + (b + 8); }
    // one drawn object: a paper occluder, colored-pencil fills, then pencil lines
    function piece(o) {
      var g = E('g', {}, root);
      if (o.occ) E('path', { d: o.occ, fill: PAPER }, g);
      if (o.fill) { var f = E('g', { filter: 'url(#crayon)' }, g); o.fill.forEach(function (x) { E('path', { d: x[0], fill: x[1], 'fill-opacity': x[2] == null ? .85 : x[2] }, f); }); }
      if (o.line) { var l = E('g', { filter: 'url(#pencil)', fill: 'none', stroke: o.color || INK, 'stroke-width': o.lw || 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g); o.line.forEach(function (d) { E('path', typeof d === 'string' ? { d: d } : d, l); }); }
      return g;
    }
    var B = 780; // where the mountains meet the meadow
    // one long range, so no ridge line shows through another
    var m = 'M-200,' + B + ' L-60,640 L60,680 L200,540 L300,500 L420,580 L540,620 L640,690 L730,706 L830,650 L940,680 L1080,600 L1200,560 L1330,630 L1440,590 L1560,650 L1700,' + B;
    piece({ fill: [[m + 'V' + B + 'H-200Z', '#bfc8d9', .52]], line: [m, 'M280,514l-30,40M330,524l26,34M1180,572l-24,30M1226,572l30,36'], color: '#6d7a98', lw: 2 });
    piece({ fill: [['M-200,' + B + ' H1800 V1100 H-200Z', '#c9d9b4', .35]] });
    [[70, B, 110, 46], [130, B + 4, 140, 54], [20, B + 6, 80, 34], [1470, B, 120, 48], [1540, B + 4, 96, 40], [1410, B + 6, 74, 32], [620, B + 2, 64, 28], [980, B + 2, 56, 26]].forEach(function (t) {
      var p = pine(t[0], t[1], t[2], t[3]);
      piece({ occ: p, fill: [[p, '#7fa875', .85]], line: [p, pineLines(t[0], t[1], t[2], t[3])], color: '#4f7a4c', lw: 1.8 });
    });
    [[230, B - 4, 16, 22, 140], [1350, B - 2, 14, 20, 141], [1380, B - 4, 11, 16, 142]].forEach(function (b) {
      var f = fluff(b[0], b[1], b[2], b[3], 8, 3, b[4]);
      piece({ occ: f, fill: [[f, '#f2c45a', .9]], line: [f, 'M' + b[0] + ',' + (b[1] + b[3]) + 'V' + (b[1] + b[3] + 12)], color: '#a67a2a', lw: 1.6 });
    });
    [[300, 870, 46, 28, 150], [1290, 874, 36, 22, 151]].forEach(function (b) {
      var f = fluff(b[0], b[1], b[2], b[3], 12, 5, b[4]);
      piece({ occ: f, fill: [[f, '#f2c45a', .9]], line: [f, 'M' + (b[0] - 10) + ',' + (b[1] + 4) + 'l6,-8M' + (b[0] + 12) + ',' + b[1] + 'l-4,-10'], color: '#a67a2a', lw: 1.8 });
    });
    var bush = fluff(1180, 880, 48, 26, 12, 6, 161);
    piece({ occ: bush, fill: [[bush, '#6f9f6a', .92], [ell(1160, 872, 3) + ell(1192, 868, 3) + ell(1206, 882, 3), '#c0503a', .95]], line: [bush], color: '#3f6a45', lw: 1.8 });
    [[400, 892, '#e09a8a'], [430, 898, '#f2c45a'], [1100, 896, '#e09a8a'], [1126, 892, '#a98cc4']].forEach(function (f) {
      var x = f[0], y = f[1];
      piece({ fill: [[ell(x - 4, y, 3) + ell(x + 4, y, 3) + ell(x, y - 4, 3) + ell(x, y + 4, 3), f[2], 1], [ell(x, y, 2), '#f2c45a', 1]], line: ['M' + x + ',' + (y + 6) + 'v8'], color: '#4f7a4c', lw: 1.4 });
    });
  }

  // ---------- teo's day: only the part of the day it is now ----------
  var TEO = [
    ['morning', 480, 'potty'], ['morning', 495, '5-10 min training & breakfast puzzle'], ['morning', 525, 'potty & clean up'], ['morning', 540, 'downtime & nap in crate'],
    ['midday', 720, 'potty'], ['midday', 735, '5-10 min training & lunch bowl with vitamins'], ['midday', 750, '10 min playtime (tug or fetch)'], ['midday', 765, 'potty & clean up'], ['midday', 780, 'downtime & nap in crate'],
    ['evening', 1080, 'potty'], ['evening', 1095, '5-10 min training & dinner puzzle'], ['evening', 1125, 'potty'], ['evening', 1140, 'social time + extended playtime (tug or fetch)'], ['evening', 1260, 'final potty & clean up'], ['evening', 1290, 'bedtime in crate']
  ];
  // morning until 11 am, midday until 4 pm, then evening
  function teoPart(min) { return min < 660 ? 'morning' : min < 960 ? 'midday' : 'evening'; }
  // one part of Teo's day as list items; steps already over fade, the current one is marked
  function teoItems(part, min, keepPast) {
    return TEO.filter(function (t) { return t[0] === part; }).map(function (t, i, all) {
      var next = all[i + 1], past = next ? next[1] <= min : t[1] + 30 <= min, now = !past && t[1] <= min;
      var h = Math.floor(t[1] / 60), m = t[1] % 60, label = ((h + 11) % 12 + 1) + ':' + ('0' + m).slice(-2) + (h < 12 ? ' am' : ' pm');
      return '<li class="' + (past && !keepPast ? 'past' : now ? 'now' : '') + '"><span class="line"><span class="when">' + label + '</span></span><span class="ttl">' + esc(t[2]) + '</span></li>';
    }).join('');
  }
  function nowMin() { var d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
  var shownTeo = '';
  function renderTeo() {
    var min = nowMin(), part = teoPart(min), key = part + ':' + Math.floor(min / 5);
    if (key === shownTeo) return;
    shownTeo = key;
    $('#teoPart').textContent = part;
    $('#teoList').innerHTML = teoItems(part, min);
    if (!$('#teoSheet').hidden) fillTeoSheet();
  }
  // the full day, in a paper sheet over the page; click outside or press Escape to close
  function fillTeoSheet() {
    var min = nowMin();
    $('#teoFull').innerHTML = ['morning', 'midday', 'evening'].map(function (part) {
      return '<section><p class="meta cal-day">' + part + '</p><ul class="items">' + teoItems(part, min, true) + '</ul></section>';
    }).join('');
  }
  function setTeoSheet(open) {
    $('#teoSheet').hidden = !open; $('#teoScrim').hidden = !open;
    $('#teoMore').setAttribute('aria-expanded', String(open));
    if (open) { fillTeoSheet(); $('#teoSheet').focus(); } else $('#teoMore').focus();
  }
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('#teoMore')) { setTeoSheet(true); return; }
    if (e.target.id === 'teoScrim') setTeoSheet(false);
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#teoSheet').hidden) setTeoSheet(false); });

  // ---------- study: today's language lesson and drawing module, from Notion ----------
  // language: the row for today in the Language Study Log (filled by the daily Perplexity lesson task)
  // drawing: the first module in the Drawing Module Log that isn't practiced (or the one finished today)
  var studyLoaded = false, study = { language: null, drawing: null, error: '' };
  var CHECK = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.6 10.6 L8 14.8 L16.6 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function ymd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function ptext(p) { if (!p) return ''; var a = p.title || p.rich_text || []; return a.map(function (t) { return t.plain_text || ''; }).join(''); }
  function psel(p) { return p && p.select ? p.select.name : ''; }
  function pdate(p) { return p && p.date ? p.date.start : ''; }
  function loadStudy() {
    if (!state.notion) { study.error = 'old'; renderStudy(); return; }
    if (!state.notion.connected) { study.error = 'connect'; renderStudy(); return; }
    var today = ymd(new Date());
    Promise.all([
      send({ type: 'notionQuery', db: 'language', body: { filter: { property: 'Study Date', date: { equals: today } }, page_size: 5 } }),
      send({ type: 'notionQuery', db: 'drawing', body: { sorts: [{ property: 'Order', direction: 'ascending' }], page_size: 100 } })
    ]).then(function (r) {
      study.error = '';
      study.language = r[0].rows[0] || null;
      var rows = r[1].rows;
      study.drawing = rows.filter(function (x) { return pdate(x.properties['Completed On']) === today; })[0] ||
        rows.filter(function (x) { var g = psel(x.properties.Progress); return g !== 'Practiced' && g !== 'Skipped'; })[0] || null;
      study.drawingCount = rows.length;
      renderStudy();
    }, function (e) { study.error = (e && e.message) || 'could not reach notion'; renderStudy(); });
  }
  function renderStudy() {
    var el = $('#study');
    if (study.error === 'old') { el.innerHTML = '<li><p class="empty">install extension version 1.3 to see your study lessons</p></li>'; return; }
    if (study.error === 'connect') { el.innerHTML = '<li><p class="empty">connect notion in the menu</p></li>'; return; }
    if (study.error) { el.innerHTML = '<li><p class="empty">' + esc(study.error) + '</p></li>'; return; }
    var out = '';
    var L = study.language;
    if (L) {
      var P = L.properties, done = psel(P.Progress) === 'Practiced', chat = safeUrl(P['Lesson Chat'] && P['Lesson Chat'].url);
      out += '<li class="' + (done ? 'done' : '') + '"><span class="line"><span class="when">' + esc(psel(P.Language) || 'language') + '</span><span class="tag">language</span></span>' +
        '<span class="ttl">' + esc(ptext(P.Session)) + '</span>' +
        (ptext(P.Focus) ? '<span class="note">' + esc(ptext(P.Focus)) + '</span>' : '') +
        '<span class="study-actions">' + (chat ? '<a class="open-link" href="' + esc(chat) + '">open lesson</a>' : '') +
        '<button class="paper-btn tick" type="button" data-study="language" aria-pressed="' + done + '">' + (done ? CHECK + 'practiced' : 'mark practiced') + '</button></span></li>';
    } else out += '<li><span class="line"><span class="tag">language</span></span><p class="empty">no lesson today</p></li>';
    var D = study.drawing;
    if (D) {
      var Q = D.properties, dDone = psel(Q.Progress) === 'Practiced', n = Q.Order && Q.Order.number;
      out += '<li class="' + (dDone ? 'done' : '') + '"><span class="line">' + (n != null ? '<span class="when">module ' + esc(n) + '</span>' : '') + '<span class="tag">drawing</span></span>' +
        '<span class="ttl">' + esc(ptext(Q.Module)) + '</span>' +
        // the module's lessons, one per line, as listed in the Drawing Module Log
        ptext(Q.Lessons).split('\n').filter(function (x) { return x.trim(); }).map(function (x) { return '<span class="note lesson">' + esc(x.trim()) + '</span>'; }).join('') +
        '<span class="study-actions"><button class="paper-btn tick" type="button" data-study="drawing" aria-pressed="' + dDone + '">' + (dDone ? CHECK + 'done' : 'mark done') + '</button></span></li>';
    } else out += '<li><span class="line"><span class="tag">drawing</span></span><p class="empty">' + (study.drawingCount ? 'every module is done' : 'no modules yet') + '</p></li>';
    el.innerHTML = out;
  }
  // tick off (or untick) a lesson; the change is saved in Notion
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button[data-study]');
    if (!b) return;
    var which = b.getAttribute('data-study'), row = study[which], on = b.getAttribute('aria-pressed') !== 'true', props;
    if (!row) return;
    if (which === 'language') props = { Progress: { select: { name: on ? 'Practiced' : 'Ready to study' } } };
    else props = { Progress: { select: { name: on ? 'Practiced' : 'Planned' } }, 'Completed On': { date: on ? { start: ymd(new Date()) } : null } };
    b.disabled = true;
    send({ type: 'notionUpdate', db: which, pageId: row.id, properties: props }).then(function (r) {
      study[which] = r.row; renderStudy();
    }, function (err) { b.disabled = false; study.error = (err && err.message) || 'could not save to notion'; renderStudy(); });
  });

  // ---------- ask anything: search or computer, talk to type, send ----------
  function askBar() {
    var form = $('#ask'), q = $('#askQ'), send = $('#sendBtn'), mic = $('#micBtn');
    function empty() { send.classList.toggle('empty', !q.value.trim()); }
    q.addEventListener('input', empty); empty();
    // the bar stays one slim line until it's clicked or typed in
    function open() { form.classList.add('open'); }
    function maybeClose() {
      setTimeout(function () {
        if (!form.contains(document.activeElement) && !q.value.trim() && mic.getAttribute('aria-pressed') !== 'true') form.classList.remove('open');
      }, 0);
    }
    form.addEventListener('pointerdown', open);
    q.addEventListener('input', open);
    form.addEventListener('focusout', maybeClose);
    document.addEventListener('pointerdown', function (e) { if (!form.contains(e.target)) maybeClose(); });
    q.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !q.value.trim()) { form.classList.remove('open'); } });
    form.addEventListener('submit', function (e) {
      var text = q.value.trim();
      if (!text) { e.preventDefault(); q.focus(); return; }
    });

    // talk to type, where the browser can do it
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    var rec = null, base = '';
    mic.hidden = false;
    function stop() { mic.setAttribute('aria-pressed', 'false'); mic.setAttribute('aria-label', 'Talk to type'); rec = null; }
    mic.addEventListener('click', function () {
      if (rec) { rec.stop(); return; }
      try { rec = new SR(); } catch (e) { mic.hidden = true; return; }
      rec.lang = 'en-US'; rec.interimResults = true; rec.continuous = false;
      base = q.value ? q.value.replace(/\s*$/, ' ') : '';
      rec.onresult = function (ev) {
        var t = '';
        for (var i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript;
        q.value = base + t; empty();
      };
      rec.onerror = function (ev) { if (/not-allowed|service-not-allowed|network|audio-capture/.test(ev.error)) mic.hidden = true; };
      rec.onend = function () { stop(); q.focus(); };
      mic.setAttribute('aria-pressed', 'true'); mic.setAttribute('aria-label', 'Stop listening');
      try { rec.start(); } catch (e) { stop(); }
    });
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
      var full = [];
      if (cur.temperature_2m != null) full.push(Math.round(cur.temperature_2m) + '\u00b0');
      if (w[0]) full.push(w[0]);
      full = full.concat(row);
      var el = $('#wx');
      el.innerHTML = '<span class="wx-art">' + art(w[1], cur.is_day !== 0) + '</span>' +
        (cur.temperature_2m != null ? '<span class="wx-temp">' + Math.round(cur.temperature_2m) + '\u00b0</span>' : '') +
        (w[0] ? '<span class="wx-desc">' + esc(w[0]) + '</span>' : '');
      el.title = 'placerville, ca: ' + full.join(', ');
      el.setAttribute('aria-label', 'weather in placerville: ' + full.join(', '));
      el.hidden = false;
    }).catch(function () {});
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
