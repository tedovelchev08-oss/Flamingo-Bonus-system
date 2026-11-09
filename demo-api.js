// Static preview: answers the app's /api calls in the browser from data.json, so the page runs on any
// static host (Netlify, Vercel) with no server. Dates are moved forward so the sample always ends today.
// Decisions made in the preview live only in this tab; nothing is saved anywhere.
(function () {
'use strict';

const realFetch = window.fetch.bind(window);
const DEMO_MSG = 'В демо версията тази промяна не се запазва.';
let D = null, decided = {}, devDecided = {}, paidNow = {}, nextRef = 1;
const ready = realFetch('data.json').then(r => r.json()).then(d => { D = d; shiftDates(D); });

const store = {
  get() { try { return sessionStorage.getItem('demo-user'); } catch (e) { return null; } },
  set(v) { try { v ? sessionStorage.setItem('demo-user', v) : sessionStorage.removeItem('demo-user'); } catch (e) {} },
};

function shiftDates(data) {
  const now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const off = Math.round((today - Date.parse(data.end)) / 864e5);
  if (!off) return;
  const re = /^(\d{4}-\d{2}-\d{2})/;
  const move = s => s.replace(re, d => new Date(Date.parse(d) + off * 864e5).toISOString().slice(0, 10));
  (function walk(o) {
    for (const k in o) {
      const v = o[k];
      if (typeof v === 'string' && re.test(v)) o[k] = move(v);
      else if (v && typeof v === 'object') walk(v);
    }
  })(data);
}

const json = (body, status) => new Response(JSON.stringify(body), {status: status || 200, headers: {'Content-Type': 'application/json'}});
const fail = (status, detail) => json({detail}, status);
const open = b => ['new', 'review'].includes(b.status);

function summary(q) {
  const from = Date.parse(q.get('from')), to = Date.parse(q.get('to'));
  const span = from && to ? (to - from) / 864e5 + 1 : 30;
  const h = q.get('hall') || 0, exact = D.summary[Math.round(span) + ':' + h];
  const s = structuredClone(exact || D.summary[(span <= 1 ? 1 : span <= 7 ? 7 : 30) + ':' + h] || D.summary['30:0']);
  s.flagged.forEach(b => Object.assign(b, decided[b.id] || {}));
  s.deviations.forEach(d => Object.assign(d, devDecided[d.id] || {}));
  s.totals.open = s.flagged.filter(open).length;
  return s;
}

// Cash desk: today's bonuses in the cashier's hall; payments last only in this tab.
function payToday() {
  const t = structuredClone(D.pay_today || {bonuses: [], paid_cents: 0, unpaid: 0});
  t.bonuses.forEach(b => Object.assign(b, paidNow[b.ref] || {}));
  t.bonuses.sort((a, b) => !!a.paid_at - !!b.paid_at);
  t.unpaid = t.bonuses.filter(b => !b.paid_at).length;
  t.paid_cents = t.bonuses.filter(b => b.paid_at).reduce((s, b) => s + b.amount_cents, 0);
  return t;
}
function payFind(ref) {
  const m = String(ref || '').trim().toUpperCase().match(/^([A-ZА-Я]?)[\s-]*0*(\d+)$/);
  if (!m) return null;
  return payToday().bonuses.find(b => { const [pre, num] = b.ref.split('-'); return pre === (m[1] || 'B') && Number(num) === Number(m[2]); }) || null;
}

// A manager's player lookup: a believable day of play, the same for the same player number.
function today(no) {
  const n = Number(no), deposits = (1000 + (n * 37) % 2600) * 100, loss = Math.round(deposits * (0.55 + (n % 5) / 10));
  const rule = D.meta.rule || {rate: 0.1, cap_cents: 50000};
  return {sessions: 1 + n % 3, deposits_cents: deposits, net_loss_cents: loss, paid_today_cents: 0,
    allowed_cents: Math.min(rule.cap_cents, Math.round(loss * rule.rate / 100) * 100)};
}

async function handle(url, opts) {
  await ready;
  const u = new URL(url, location.href), p = u.pathname, method = (opts && opts.method) || 'GET';
  const body = opts && opts.body ? JSON.parse(opts.body) : {};
  const me = D.me[store.get()];
  if (p === '/api/auth/login') {
    const m = D.me[(body.email || '').trim().toLowerCase()];
    if (!m) return fail(401, 'Грешен имейл или парола. В демото: owner@demo.bg, auditor@demo.bg, georgi.dimitrov@demo.bg или kasa5@demo.bg.');
    store.set(m.email); return json({status: 'ok', me: m});
  }
  if (p === '/api/auth/logout') { store.set(null); return json({ok: true}); }
  if (!me) return fail(401, 'Влезте в системата.');
  if (p === '/api/me') return json(me);
  if (method === 'GET') {
    if (p === '/api/meta') return json(D.meta);
    if (p === '/api/brief') return json(D.brief || {});
    if (p === '/api/summary') return json(summary(u.searchParams));
    if (p === '/api/audit') return json(D.audit);
    if (p === '/api/rules') return json(D.rules);
    if (p === '/api/settings') return json(D.settings);
    if (p === '/api/users') return json(D.users);
    let m = p.match(/^\/api\/players\/(\d+)\/history$/);
    if (m) return json(D.history[m[1]] || []);
    m = p.match(/^\/api\/players\/(\d+)\/today$/);
    if (m) return json(today(m[1]));
    if (p === '/api/pay/today') return json(payToday());
    if (p === '/api/pay/lookup') { const b = payFind(u.searchParams.get('ref')); return b ? json(b) : fail(404, 'Няма такъв бонус в тази зала. Проверете номера при управителя.'); }
  } else {
    let m = p.match(/^\/api\/bonuses\/(\d+)\/review$/);
    if (m) {
      if (['explained', 'violation'].includes(body.status) && !(body.note || '').trim()) return fail(422, 'За „Обяснено“ и „Нарушение“ е нужна бележка.');
      decided[m[1]] = {status: body.status, note: body.note || null}; return json({ok: true});
    }
    m = p.match(/^\/api\/signals\/(\d+)\/review$/);
    if (m) {
      if (['explained', 'violation'].includes(body.status) && !(body.note || '').trim()) return fail(422, 'За „Обяснено“ и „Нарушение“ е нужна бележка.');
      devDecided[m[1]] = {status: body.status, note: body.note || null}; return json({ok: true});
    }
    if (p === '/api/recompute') return json({ok: true});
    if (p === '/api/pay') {
      const b = payFind(body.ref);
      if (!b) return fail(404, 'Няма такъв бонус в тази зала. Проверете номера при управителя.');
      if (b.paid_at) return fail(409, 'Бонусът вече е изплатен.');
      paidNow[b.ref] = {paid_at: new Date().toISOString(), paid_by: me.email};
      return json(payFind(b.ref), 201);
    }
    if (p === '/api/bonuses') {
      const t = today(body.player_no), paid = Math.round(body.paid_eur * 100), kinds = [];
      if (paid > t.allowed_cents) kinds.push('over');
      return json({ref: 'D-' + String(nextRef++).padStart(4, '0'), kinds}, 201);
    }
    return fail(400, DEMO_MSG);
  }
  return fail(404, 'Няма такъв адрес в демото.');
}

window.fetch = (url, opts) => typeof url === 'string' && url.startsWith('/api/') ? handle(url, opts) : realFetch(url, opts);

// Login screen: the owner's address is filled in, any password works, and each role is one tap away.
const email = document.getElementById('lEmail');
if (email) {
  email.value = 'owner@demo.bg';
  const box = document.createElement('div');
  box.className = 'demo';
  box.innerHTML = 'Демо с примерни данни: натиснете „Вход“, паролата не се проверява. Или влезте като:' +
    '<div class="row">' + [['auditor@demo.bg', 'Одитор'], ['georgi.dimitrov@demo.bg', 'Управител'], ['kasa5@demo.bg', 'Каса']]
      .map(r => '<button type="button" class="btn small" data-demo="' + r[0] + '">' + r[1] + '</button>').join('') + '</div>';
  const form = document.getElementById('loginForm');
  form.after(box);
  box.addEventListener('click', e => { const b = e.target.closest('[data-demo]'); if (!b) return; email.value = b.dataset.demo; form.requestSubmit(); });
}
})();
