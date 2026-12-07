// Static preview: answers the app's /api calls in the browser from data.json, so the page runs on any
// static host (Netlify, Vercel) with no server. Dates are moved forward so the sample always ends today.
// Decisions made in the preview live only in this tab; nothing is saved anywhere.
(function () {
'use strict';

const realFetch = window.fetch.bind(window);
const DEMO_MSG = 'В демо версията тази промяна не се запазва.';
let D = null, decided = {}, devDecided = {}, paidNow = {}, nextRef = 1;
const ready = realFetch('data.json').then(r => r.json()).then(d => {
  D = d; shiftDates(D);
  // the owner and the auditor also see the Spider machine reports
  Object.values(D.me).forEach(m => { if (['owner', 'auditor'].includes(m.role) && !m.tabs.includes('machines')) m.tabs.splice(1, 0, 'machines'); });
});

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

// ---- Spider machine reports ----
// Reports a user imports are kept only in this browser (localStorage on this device) and are never uploaded.
// The public demo also shows one made-up report for hall 4, so the screen is never empty.
const MKEY = 'bk-machines';
const localReports = () => { try { return JSON.parse(localStorage.getItem(MKEY) || '[]'); } catch (e) { return []; } };
const saveLocal = list => { try { localStorage.setItem(MKEY, JSON.stringify(list)); return true; } catch (e) { return false; } };
let SAMPLE = null;
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function sampleReport() {
  if (SAMPLE) return SAMPLE;
  const s30 = D.summary['30:4'] || D.summary['30:0'], rnd = rng(4);
  const recorded = s30.daily.reduce((a, d) => a + d.paid_cents, 0), unrecorded = 218000;
  const games = [['S-line', 'King 4 HD', 95.52], ['General', 'Fruits General HD', 95.61], ['General', 'Bell Link', 95.25], ['Premier', 'Purple Collection', 95.46],
    ['General', 'Mega Suprime Fruits', 95.74], ['General', 'Suprime Red', 95.08], ['Premier', 'Union Collection', 94.52], ['General', 'Gold Collection HD', 95.41]];
  const ms = [];
  for (let i = 1; i <= 24; i++) {
    const g = games[(i - 1) % games.length], nGames = Math.round(15000 + rnd() * 55000), bet = 1.4 + rnd() * 1.6;
    const played = Math.round(nGames * bet * 100), link = g[1] === 'Bell Link';
    const mjp = Math.round(rnd() * rnd() * 300000), prog = link && rnd() < .5 ? Math.round(200000 + rnd() * 1500000) : 0;
    const luck = (rnd() - .5) * 0.07;
    const won = Math.round(played * (g[2] / 100 + luck)) + mjp + prog, result = played - won;
    const totalIn = Math.round(played * (0.16 + rnd() * 0.06));
    ms.push({name: 'EGT\\' + g[0] + '\\' + g[1] + '\\' + i, maker: 'EGT', family: g[0], game: g[1], no: String(i), games: nGames, rtp_th: g[2],
      played, won, mjp, prog, result, total_in: totalIn, ticket_in: 0, ticket_out: 0});
  }
  // tickets: what the app recorded, spread over the machines, plus tickets nobody recorded, mostly on 7 and 12
  const weights = ms.map(() => .4 + rnd());
  const wsum = weights.reduce((a, b) => a + b, 0);
  ms.forEach((m, i) => { m.ticket_in = Math.round(recorded * weights[i] / wsum / 100) * 100; });
  ms[6].ticket_in += Math.round(unrecorded * .45); ms[11].ticket_in += Math.round(unrecorded * .35); ms[2].ticket_in += Math.round(unrecorded * .2);
  ms.forEach(m => {
    m.keyed_in = Math.round((m.total_in - m.ticket_in) * .18); m.bill_in = m.total_in - m.ticket_in - m.keyed_in;
    m.total_out = m.total_in - m.result; m.attendant_out = m.total_out; m.rtp_real = m.won / m.played * 100;
  });
  SAMPLE = {id: 'sample', sample: true, hall: 4, from: s30.from, to: s30.to, currency: 'EUR', file: 'Примерен отчет', machines: ms};
  return SAMPLE;
}
function recordedFor(hall, from, to) {
  const s30 = D.summary['30:' + hall];
  const days = s30 ? s30.daily.filter(d => d.date >= from && d.date <= to) : [];
  return {paid_cents: days.reduce((a, d) => a + d.paid_cents, 0), n: days.reduce((a, d) => a + d.n, 0), days: days.length};
}
const allReports = () => localReports().concat([sampleReport()]);
const listItem = r => ({id: r.id, hall: r.hall, from: r.from, to: r.to, file: r.file, sample: !!r.sample, imported_at: r.imported_at || null, machines: r.machines.length});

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
  if (p.startsWith('/api/machines') && !['owner', 'auditor'].includes(me.role)) return fail(403, 'Нямате достъп до отчетите за машините.');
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
    if (p === '/api/machines') return json({reports: allReports().map(listItem)});
    m = p.match(/^\/api\/machines\/([\w-]+)$/);
    if (m) {
      const r = allReports().find(x => x.id === m[1]);
      if (!r) return fail(404, 'Няма такъв отчет.');
      // a real report is never compared with the demo's made-up bonuses
      const rec = r.sample ? recordedFor(r.hall, r.from, r.to) : {paid_cents: 0, n: 0, days: 0};
      return json(Object.assign({}, r, {recorded: rec}));
    }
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
    if (p === '/api/machines') {
      if (me.role !== 'owner') return fail(403, 'Само собственикът зарежда отчети.');
      if (!body.hall || !Array.isArray(body.machines) || !body.machines.length) return fail(422, 'Изберете зала и файл с машини.');
      const list = localReports();
      const r = {id: 'r' + Date.now().toString(36), hall: +body.hall, from: body.from, to: body.to, currency: body.currency || 'EUR',
        file: String(body.file || 'Spider').slice(0, 120), imported_at: new Date().toISOString(), machines: body.machines};
      list.unshift(r);
      if (!saveLocal(list)) return fail(507, 'Браузърът не позволи отчетът да се запази на това устройство.');
      return json(listItem(r), 201);
    }
    m = p.match(/^\/api\/machines\/([\w-]+)\/delete$/);
    if (m) {
      if (me.role !== 'owner') return fail(403, 'Само собственикът трие отчети.');
      if (m[1] === 'sample') return fail(400, 'Примерният отчет не може да се изтрие.');
      saveLocal(localReports().filter(x => x.id !== m[1])); return json({ok: true});
    }
    if (p === '/api/pay') {
      const b = payFind(body.ref);
      if (!b) return fail(404, 'Няма такъв бонус в тази зала. Проверете номера при управителя.');
      if (b.paid_at) return fail(409, 'За този бонус вече е издаден тикет.');
      const tk = String(body.ticket_no || '').trim();
      if (!/^[0-9A-Za-z-]{3,30}$/.test(tk)) return fail(422, 'Въведете номера на тикета, отпечатан от Spider.');
      if (Object.values(paidNow).some(x => x.ticket_no === tk)) return fail(409, 'Тикет № ' + tk + ' вече е записан към друг бонус.');
      paidNow[b.ref] = {paid_at: new Date().toISOString(), paid_by: me.email, ticket_no: tk};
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
