(function () {
'use strict';

const $ = id => document.getElementById(id);
const nf = new Intl.NumberFormat('bg-BG', {maximumFractionDigits: 0});
const eur = c => nf.format(Math.round((c || 0) / 100)) + ' €';
const pct = v => nf.format(Math.round(v * 100)) + '%';
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const pad = n => String(n).padStart(2, '0');
// Always Sofia time, whatever the viewer's computer is set to.
const SOFIA_FMT = new Intl.DateTimeFormat('bg-BG', {timeZone: 'Europe/Sofia', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
const dt = iso => { const p = Object.fromEntries(SOFIA_FMT.formatToParts(new Date(iso)).map(x => [x.type, x.value])); return p.day + '.' + p.month + ' ' + p.hour + ':' + p.minute; };
const SOFIA_DAY = new Intl.DateTimeFormat('bg-BG', {timeZone: 'Europe/Sofia', day: '2-digit', month: '2-digit', year: 'numeric'});
const dtYear = iso => { const p = Object.fromEntries(SOFIA_DAY.formatToParts(new Date(iso)).map(x => [x.type, x.value])); return p.day + '.' + p.month + '.' + p.year + ' ' + dt(iso).slice(6); };
const dmy = iso => iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4);
const isoDate = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const STATUS = {new: ['Нов', 'neutral'], review: ['За проверка', 'warn'], explained: ['Обяснено', 'ok'], violation: ['Нарушение', 'bad']};
const TEXT = {
  over: 'Изплатено е повече от позволеното по правилото за деня.',
  noloss: 'Играчът няма нетна загуба за деня, а е получил кешбек.',
  noplay: 'Няма запис за игра на играча в тази зала в деня на бонуса.',
  staff: 'Фамилия, телефон или адрес съвпада със служител.',
  limit: 'Сумата е точно под прага за второ одобрение и над правилото.',
  quick: 'Бонусът е изтеглен за минути почти без игра.',
  pair: 'Същият управител е дал бонус на този играч поне 4 пъти за 30 дни.',
  night: 'Бонусът е даден между 00:00 и 04:00.',
};

let ME = null, META = null, REP = null, hall = 0, flagFilter = 'all', stFilter = 'open', openId = null;

async function api(path, opts) {
  const r = await fetch(path, opts);
  const body = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/api/auth/login' && path !== '/api/me') { showLogin('Сесията изтече. Влезте отново.'); throw new Error('Влезте в системата.'); }
  if (!r.ok) {
    const d = body.detail;
    const msg = Array.isArray(d) ? d.map(x => typeof x === 'string' ? x : (x.msg || JSON.stringify(x))) : [d || ('Грешка ' + r.status)];
    throw Object.assign(new Error(msg.join(' ')), {messages: msg});
  }
  return body;
}
const post = (path, data) => api(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data || {})});

const label = k => META.signal_labels[k] ? META.signal_labels[k].label : k;
const sev = k => META.signal_labels[k] ? META.signal_labels[k].severity : 'low';
const pills = ks => ks.map(k => '<span class="pill ' + sev(k) + '">' + esc(label(k)) + '</span>').join('');
const stPill = s => s ? '<span class="pill ' + STATUS[s][1] + '">' + STATUS[s][0] + '</span>' : '';
const ratio = (p, a) => a ? p / a : (p ? Infinity : 0);
const ratioText = r => r === Infinity ? 'без правило' : pct(r);
// Mint up to what the rule allows, coral for anything over it, a tick at 100%.
// `scale` = the largest paid/allowed ratio drawn in the same group, so bars compare.
function meter(paid, allowed, scale, cls) {
  scale = Math.max(scale || 1, 1);
  const r = allowed ? paid / allowed : (paid ? scale : 0);
  const ok = Math.min(r, 1) / scale * 100, over = Math.max(r - 1, 0) / scale * 100;
  return '<span class="meter' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><span class="m-ok" style="width:' + ok + '%"></span>' +
    (over ? '<span class="m-over" style="width:' + over + '%"></span>' : '') +
    '<span class="m-rule" style="left:calc(' + (100 / scale) + '% - 1px)"></span></span>';
}
const ICON_X = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const icon = (name, cls) => '<svg class="i' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
const isOpen = b => ['new', 'review'].includes(b.status);
const hallName = id => (META.halls.find(h => h.id === id) || {name: 'Зала ' + id}).name;
const pills2 = ks => pills(ks.slice(0, 2)) + (ks.length > 2 ? '<span class="pill more">+' + (ks.length - 2) + '</span>' : '');
const isPhone = () => matchMedia('(max-width: 760px)').matches;
const SEVRANK = {high: 3, medium: 2, low: 1};
const topSev = ks => ks.reduce((a, k) => (SEVRANK[sev(k)] || 0) > (SEVRANK[a] || 0) ? sev(k) : a, '');

// ---- period ----
function query() {
  const q = new URLSearchParams();
  if ($('fromDate').value) q.set('from', $('fromDate').value);
  if ($('toDate').value) q.set('to', $('toDate').value);
  if (hall) q.set('hall', hall);
  return q.toString();
}
function syncSeg() {
  const p = $('presetSel').value;
  $('presetSeg').querySelectorAll('[data-preset]').forEach(b => b.setAttribute('aria-pressed', b.dataset.preset === p || (p === 'prev' || p === '90') && b.dataset.preset === 'custom'));
  $('dates').hidden = !['custom', 'prev', '90'].includes(p);
  // Each period button also shows its dates, so there is no doubt which days are on screen.
  const M = ['яну', 'фев', 'мар', 'апр', 'май', 'юни', 'юли', 'авг', 'сеп', 'окт', 'ное', 'дек'];
  const MF = ['януари', 'февруари', 'март', 'април', 'май', 'юни', 'юли', 'август', 'септември', 'октомври', 'ноември', 'декември'];
  const t = new Date(), back = n => new Date(t.getFullYear(), t.getMonth(), t.getDate() - n);
  const dm = d => d.getDate() + ' ' + M[d.getMonth()], dd = d => pad(d.getDate()) + '.' + pad(d.getMonth() + 1);
  const span = (a, b) => a.getMonth() === b.getMonth() ? a.getDate() + '–' + dm(b) : dd(a) + '–' + dd(b);
  const subs = {today: dm(t), 7: span(back(6), t), 30: span(back(29), t), month: MF[t.getMonth()]};
  $('presetSeg').querySelectorAll('[data-preset]').forEach(b => { const sm = b.querySelector('[data-sub]'); if (sm) sm.textContent = subs[b.dataset.preset] || ''; });
  const custom = ['custom', 'prev', '90'].includes(p);
  $('fxDates').setAttribute('aria-pressed', custom);
  $('fxDatesText').textContent = custom && $('fromDate').value && $('toDate').value
    ? dd(new Date($('fromDate').value + 'T00:00')) + ' – ' + dd(new Date($('toDate').value + 'T00:00')) : 'Избери дати';
}
function applyPreset() {
  const p = $('presetSel').value, today = new Date();
  syncSeg();
  if (p === 'custom') return false;
  let from, to = today;
  if (p === 'today') from = today;
  else if (p === 'month') from = new Date(today.getFullYear(), today.getMonth(), 1);
  else if (p === 'prev') { from = new Date(today.getFullYear(), today.getMonth() - 1, 1); to = new Date(today.getFullYear(), today.getMonth(), 0); }
  else from = new Date(today.getTime() - (+p - 1) * 864e5);
  $('fromDate').value = isoDate(from); $('toDate').value = isoDate(to);
  return true;
}

async function ensureMeta() { if (!META) { META = await api('/api/meta'); fillSelects(); } }

async function load() {
  if (!ME || !['owner', 'auditor'].includes(ME.role)) return;
  try {
    await ensureMeta();
    ['view-overview', 'view-flags'].forEach(id => $(id).setAttribute('aria-busy', 'true'));
    REP = await api('/api/summary?' + query());
    $('fromDate').value = REP.from; $('toDate').value = REP.to;
    $('exportBtn').href = '/api/export.xlsx?' + query();
    setHead(currentView);
    $('loadError').hidden = true;
    LAST_LOAD = Date.now(); freshTick();
    renderAll();
    loadBrief();
    ['view-overview', 'view-flags'].forEach(id => $(id).removeAttribute('aria-busy'));
  } catch (e) {
    ['view-overview', 'view-flags'].forEach(id => $(id).removeAttribute('aria-busy'));
    $('loadError').textContent = 'Данните не се заредиха: ' + e.message + ' Опитайте отново или сменете периода.';
    $('loadError').hidden = false;
  }
}

function fillSelects() {
  const halls = META.halls.map(h => '<option value="' + h.id + '">' + esc(h.name) + '</option>').join('');
  $('hallSel').innerHTML = '<option value="0">Всички зали</option>' + halls;
  requestAnimationFrame(fitHall);
  if (META.rule) $('ruleText').textContent = 'Текущо правило: ' + Math.round(META.rule.rate * 100) + '% кешбек, до ' + eur(META.rule.cap_cents) + ', второ одобрение от ' + eur(META.rule.second_approval_cents) + '.';
  $('dataTag').textContent = 'Примерни данни';
  $('dataTag').hidden = !META.sample_data;
}

function renderAll() {
  document.querySelectorAll('[data-open]').forEach(e => { e.textContent = REP.totals.open; e.hidden = !REP.totals.open; });
  renderKpis(); renderHalls(); renderResults(); renderProfit(true); maybeCoach(); maybeInstallTip(); renderQueue(); renderMgrs(); renderDevs(); renderDaily(true); renderPlayers(); renderPairs(); renderFlags();
}

function renderKpis() {
  const t = REP.totals;
  const where = hall ? hallName(hall) : 'всички зали';
  // The managers who account for most of the over-rule money, so the owner sees names, not just a number.
  // Halls over 115% of the rule, named by the manager who paid most of the excess there; the same numbers as the 3D chart.
  const top = REP.halls.filter(h => (!hall || h.id === hall) && h.excess_cents > 0 && h.allowed_cents && h.paid_cents / h.allowed_cents > 1.15)
    .sort((x, y) => y.excess_cents - x.excess_cents).slice(0, 3)
    .map(h => ({hall: h.id, excess_cents: h.excess_cents, name: (REP.managers.filter(m => m.hall === h.id).sort((x, y) => y.excess_cents - x.excess_cents)[0] || {name: h.name}).name}));
  const share = t.excess_cents ? top.reduce((s, m) => s + m.excess_cents, 0) / t.excess_cents : 0;
  const note = !t.n ? 'Няма бонуси за ' + esc(where) + ' в този период.'
    : !t.excess_cents ? 'Всички ' + eur(t.paid_cents) + ' бонуси за ' + esc(where) + ' са в рамките на правилото.'
    : 'Това са <b>' + pct(t.excess_cents / t.paid_cents) + '</b> от всички бонуси' + (top.length && share > .5 && !hall ? '. <b>' + pct(share) + '</b> идват от ' + (top.length === 1 ? 'една зала.' : top.length === 2 ? 'две зали.' : 'три зали.') : '.');
  $('kpis').innerHTML = '<div class="lbl">Изплатено над правилото</div>' +
    '<div class="big' + (t.excess_cents ? '' : ' zero') + '" id="bigNum">' + eur(t.excess_cents) + '</div>' +
    '<p class="note">' + note + '</p>' +
    (top.length && t.excess_cents ? '<div class="who">' + top.map(m => '<button type="button" class="r" data-hall="' + m.hall + '"><span>Зала ' + m.hall + ', ' + esc(m.name) + '</span><b>' + eur(m.excess_cents) + '</b><span class="tr"><i style="width:' + (m.excess_cents / top[0].excess_cents * 100) + '%"></i></span></button>').join('') + '</div>' : '<div class="who"></div>') +
    (t.open ? '<button type="button" class="btn primary" id="goFlags">Прегледай ' + t.open + ' ' + (t.open === 1 ? 'сигнал' : 'сигнала') + icon('arrow') + '</button>'
      : '<p class="sub">' + (t.flagged ? 'Всички ' + t.flagged + ' бонуса със сигнал имат решение.' : 'Няма бонуси със сигнал в този период.') + '</p>');
  countUp($('bigNum'), t.excess_cents);
  const oldest = REP.flagged.filter(isOpen).map(b => b.given_at).sort()[0];
  const tiles = [
    ['paid', 'Изплатени бонуси', eur(t.paid_cents), t.n + ' ' + (t.n === 1 ? 'изплащане' : 'изплащания')],
    ['ok', 'Позволени', eur(t.allowed_cents), META.rule ? 'по правилото за ' + Math.round(META.rule.rate * 100) + '% кешбек' : 'по правилото'],
    ['over', 'Над правилото', eur(t.excess_cents), 'в ' + t.flagged + ' бонуса със сигнал'],
    ['wait', 'Чакат проверка', String(t.open), oldest ? 'най-старият от ' + dt(oldest).slice(0, 5) : 'няма отворени'],
  ];
  $('tiles').innerHTML = tiles.map((k, i) => '<div class="glass tile calm rise ' + k[0] + '" style="animation-delay:' + (.12 + i * .05) + 's"><div class="lbl"><span class="sw ' + k[0] + '"></span>' + k[1] + '</div><div class="v">' + k[2] + '</div><div class="d">' + k[3] + '</div></div>').join('');
}
function countUp(el, end) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const t0 = performance.now();
  (function f(now) { const p = Math.min(1, (now - t0) / 1200); el.textContent = eur(end * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(f); })(t0);
}

function renderHalls() {
  const rows = REP.halls.map(h => ({...h, r: ratio(h.paid_cents, h.allowed_cents)}));
  if (window.Halls3D && Halls3D.render($('hallScene'), $('hallBars'), rows, hall, eur)) return;
  // Flat fallback when the device has no WebGL.
  $('hallScene').classList.remove('is3d');
  const scale = Math.max(1.2, ...rows.map(r => r.r).filter(isFinite)) * 1.04;
  $('hallBars').innerHTML = rows.map(r => {
    const hi = r.r > 1.15;
    return '<button type="button" class="fbar' + (hi ? ' hi' : '') + (hall === r.id ? ' sel' : '') + '" data-hall="' + r.id + '" aria-label="' + esc(r.name) + ', ' + ratioText(r.r) + ' от позволеното">' +
      '<span>' + esc(r.name) + '</span>' + meter(r.paid_cents, r.allowed_cents, scale) + '<span class="p">' + (r.n ? ratioText(r.r) : '–') + '</span></button>';
  }).join('');
}

// Result of play per hall, from every visit in the slot system. A hall whose bonuses take a clearly bigger share
// of its result than the others is marked.
function renderResults() {
  const R = REP.results, t = R.totals;
  if (!R.halls.length || !t.visits) {
    $('resTable').innerHTML = '<tbody><tr><td class="empty">Няма данни за игра от слот системата за този период.</td></tr></tbody>';
    $('resSub').textContent = ''; return;
  }
  const share = h => h.play_result_cents > 0 ? h.bonuses_cents / h.play_result_cents : 0;
  const shares = R.halls.map(share).filter(x => x > 0).sort((x, y) => x - y);
  const median = shares.length ? shares[Math.floor(shares.length / 2)] : 0;
  const hot = h => R.halls.length > 2 && median > 0 && share(h) > median * 1.5;
  const P = REP.prev_results || {halls: {}}, HD = REP.hall_daily || {};
  const prevOf = (h, total) => total ? P.total_cents : P.halls[h.id];
  const dailyOf = (h, total) => total ? sumDays(Object.values(HD)) : HD[h.id];
  const row = (h, total) => '<tr class="click' + (total ? ' tot' : '') + '" tabindex="0" data-rh="' + (total ? 0 : h.id) + '" title="Резултат по дни"><td class="c-head">' + (total ? 'Общо' : esc(h.name)) + '</td>' +
    '<td class="spark">' + spark(dailyOf(h, total)) + '</td>' +
    '<td class="num m-hide" data-l="Внесени">' + eur(h.deposits_cents) + '</td><td class="num m-hide" data-l="Изтеглени">' + eur(h.withdrawals_cents) + '</td>' +
    '<td class="num m-hide" data-l="Резултат от играта">' + eur(h.play_result_cents) + '</td><td class="num" data-l="Бонуси">' + eur(h.bonuses_cents) + '</td>' +
    '<td class="num' + (!total && hot(h) ? ' pos' : '') + '" data-l="Бонуси от резултата">' + (h.play_result_cents > 0 ? pct(share(h)) : '–') + '</td>' +
    '<td class="num res" data-v="' + h.result_cents + '" data-l="Резултат след бонуси"><span class="full">' + eur(h.result_cents) + '</span><span class="short">' + shortEur(h.result_cents) + '</span>' + delta(h.result_cents, prevOf(h, total)) + '</td>' +
    '<td class="num m-hide" data-l="Посещения (на печалба)">' + nf.format(h.visits) + ', ' + nf.format(h.winning_visits) + '</td></tr>';
  $('resTable').innerHTML = '<thead><tr><th>Зала</th><th>По дни</th><th class="num">Внесени</th><th class="num">Изтеглени</th><th class="num">Резултат от играта</th><th class="num">Бонуси</th><th class="num">Бонуси от резултата</th><th class="num">Резултат след бонуси</th><th class="num">Посещения (на печалба)</th></tr></thead><tbody>' +
    R.halls.map(h => row(h, false)).join('') + (R.halls.length > 1 ? row(t, true) : '') + '</tbody>';
  const span = (Date.parse(REP.to) - Date.parse(REP.from)) / 864e5 + 1, pd = deltaPct(t.result_cents, P.total_cents);
  $('resCmp').innerHTML = pd == null ? '' : '<span class="' + (pd >= 0 ? 'up' : 'dn') + '">' + (pd >= 0 ? '▲ ' : '▼ ') + pctTxt(Math.abs(pd)) + '</span> спрямо ' +
    (span === 1 ? 'предния ден' : 'предните ' + span + ' дни') + ' (' + shortEur(P.total_cents) + ')';
  $('resSub').textContent = 'Внесени − изтеглени − бонуси, за всички ' + nf.format(t.visits) + ' посещения' + (isPhone() ? '.' : ' на ' + nf.format(t.players) + ' играчи. Без разходите на залата.');
}

// A hall's result day by day, in the side panel (a sheet from the bottom on a phone).
async function openHallSheet(id) {
  closeDrawer();
  const name = id ? hallName(id) : 'Всички зали';
  const r = id ? REP.results.halls.find(h => h.id === id) : REP.results.totals;
  $('drawer').innerHTML = '<button type="button" class="x" id="dClose" aria-label="Затвори">' + ICON_X + '</button>' +
    '<div class="dhead"><h2>' + esc(name) + '</h2><p class="sub">Резултат след бонусите, ' + dmy(REP.from).slice(0, 5) + ' – ' + dmy(REP.to) + '</p>' +
    '<div class="amt gain">' + eur(r ? r.result_cents : 0) + '</div></div>' +
    '<div class="hstats" id="hStats"></div><div class="chart profit" id="hallProfit"><p class="sub">Зарежда се…</p></div>' +
    (r ? '<div class="slip">' + ln('Внесени', eur(r.deposits_cents)) + ln('Изтеглени', '−' + eur(r.withdrawals_cents)) + ln('Бонуси', '−' + eur(r.bonuses_cents)) + ln('Резултат след бонусите', eur(r.result_cents), 'sum') + '</div>' : '') +
    (id && id !== hall ? '<button type="button" class="btn wide" id="hOnly">Покажи цялия преглед само за ' + esc(name) + '</button>' : '');
  $('drawer').dataset.hall = id; $('drawer').hidden = false; $('scrim').hidden = false; $('drawer').scrollTop = 0; $('dClose').focus();
  let daily = REP.daily;
  if ((id || 0) !== (hall || 0)) {
    try { daily = (await api('/api/summary?from=' + REP.from + '&to=' + REP.to + (id ? '&hall=' + id : ''))).daily; }
    catch (e) { $('hallProfit').innerHTML = '<p class="sub">' + esc(e.message) + '</p>'; return; }
  }
  if ($('drawer').hidden || !$('hallProfit')) return;
  const ds = daily.filter(d => d.has_play), box = $('hallProfit');
  if (!ds.length) { box.innerHTML = '<p class="sub">Няма данни за игра от слот системата за този период.</p>'; return; }
  const vals = ds.map(d => d.result_cents), total = vals.reduce((a, v) => a + v, 0);
  const bi = vals.indexOf(Math.max(...vals)), wi = vals.indexOf(Math.min(...vals));
  $('hStats').innerHTML = [['Средно на ден', eur(total / ds.length)], ['Най-добър ден', eur(vals[bi]) + '<small>' + dmy(ds[bi].date).slice(0, 5) + '</small>'],
    ['Най-слаб ден', eur(vals[wi]) + '<small>' + dmy(ds[wi].date).slice(0, 5) + '</small>']].map(x => '<div><span>' + x[0] + '</span><b' + (x === 0 ? '' : '') + '>' + x[1] + '</b></div>').join('');
  if (ds.length < 2) { box.innerHTML = '<p class="sub">Само един ден в периода. Изберете 7 дни или месец, за да видите резултата ден по ден.</p>'; return; }
  box.innerHTML = profitBlock(ds, box.clientWidth, true); armPick(box, ds);
}
$('resTable').addEventListener('click', e => { const t = e.target.closest('[data-rh]'); if (t) openHallSheet(+t.dataset.rh); });
$('resTable').addEventListener('keydown', e => { if (e.key === 'Enter') { const t = e.target.closest('[data-rh]'); if (t) openHallSheet(+t.dataset.rh); } });
$('drawer').addEventListener('click', e => { if (e.target.closest('#hOnly')) { const h = +$('drawer').dataset.hall; closeDrawer(); pickHall(h); window.scrollTo({top: 0, behavior: 'smooth'}); } });

// Scrolling: cards rise gently into place as they come into view; the profit total counts up once.
const REVEAL = 'IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches
  ? new IntersectionObserver(es => es.forEach(e => { if (!e.isIntersecting) return; e.target.classList.add('in'); REVEAL.unobserve(e.target);
      const n = e.target.querySelector('#resTable tr.tot td.res'); if (n && !n.dataset.counted) { n.dataset.counted = 1; countUpText(n); } }), {threshold: .12, rootMargin: '0px 0px -6% 0px'})
  : null;
function armReveal(root) {
  if (!REVEAL) return;
  root.querySelectorAll(':scope > section, :scope > details, .tiles > .tile, .grid2 > .card').forEach(el => {
    if (el.classList.contains('reveal')) return;
    el.classList.remove('rise'); el.style.animationDelay = ''; el.classList.add('reveal'); REVEAL.observe(el);
  });
}
// A fast flick can jump past a card without it ever being "in view": show everything at or above the screen.
let revealTick = 0;
addEventListener('scroll', () => { if (!REVEAL || revealTick) return; revealTick = requestAnimationFrame(() => { revealTick = 0;
  document.querySelectorAll('.reveal:not(.in)').forEach(el => { if (el.getBoundingClientRect().top < innerHeight && el.offsetParent) { el.classList.add('in'); REVEAL.unobserve(el); } }); }); }, {passive: true});
function countUpText(el) {
  const end = +el.dataset.v, full = el.querySelector('.full'), short = el.querySelector('.short'); if (!end || !full) return;
  const t0 = performance.now();
  (function f(now) { const p = Math.min(1, (now - t0) / 900), v = Math.round(end * (1 - Math.pow(1 - p, 3)));
    full.textContent = eur(v); if (short) short.textContent = shortEur(v); if (p < 1) requestAnimationFrame(f); })(t0);
}

// ---- comparison, trend lines and short numbers ----
const pctTxt = x => (Math.round(x * 1000) / 10).toLocaleString('bg-BG', {maximumFractionDigits: 1}) + '%';
const deltaPct = (now, before) => before > 0 ? now / before - 1 : null;
function delta(now, before) {
  const d = deltaPct(now, before); if (d == null) return '';
  return '<small class="dlt ' + (d >= 0 ? 'up' : 'dn') + '">' + (d >= 0 ? '▲ ' : '▼ ') + pctTxt(Math.abs(d)) + '</small>';
}
function shortEur(c) {
  const e = c / 100, a = Math.abs(e);
  if (a >= 1e6) return (e / 1e6).toLocaleString('bg-BG', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + ' млн €';
  if (a >= 1e5) return Math.round(e / 1e3) + ' хил. €';
  return eur(c);
}
const sumDays = arrs => arrs.length ? arrs[0].map((_, i) => arrs.reduce((s, a) => s + (a[i] || 0), 0)) : [];
function spark(v) {
  if (!v || v.length < 3) return '';
  const w = 72, h = 22, lo = Math.min(...v), hi = Math.max(...v), k = Math.max(1, Math.floor(v.length / 3));
  const a = v.slice(0, k).reduce((s, x) => s + x, 0) / k, b = v.slice(-k).reduce((s, x) => s + x, 0) / k;
  const pts = v.map((x, i) => (i * w / (v.length - 1)).toFixed(1) + ',' + (h - 2 - (x - lo) / ((hi - lo) || 1) * (h - 4)).toFixed(1)).join(' ');
  return '<svg class="sp ' + (b >= a ? 'up' : 'dn') + '" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true"><polyline points="' + pts + '"/></svg>';
}

// ---- morning card: yesterday in a few words ----
let BRIEF = null;
async function loadBrief() {
  if (currentView !== 'overview' && BRIEF) return;
  try { BRIEF = await api('/api/brief'); } catch (e) { $('brief').hidden = true; return; }
  const b = BRIEF, d = deltaPct(b.result_cents, b.typical_cents), all = b.halls_positive === b.halls_total;
  $('brief').innerHTML = '<div class="bk">Вчера, ' + dayName(b.date) + '</div>' +
    '<div class="bv">' + eur(b.result_cents) + (d == null ? '' : '<small class="' + (d >= 0 ? 'up' : 'dn') + '">' + (d >= 0 ? '▲ ' : '▼ ') + pctTxt(Math.abs(d)) + (d >= 0 ? ' над' : ' под') + ' обичайния ден</small>') + '</div>' +
    '<ul>' +
      '<li><i class="' + (all ? 'g' : 'r') + '"></i>' + (all ? 'Всички ' + b.halls_total + ' зали са на печалба' : b.halls_positive + ' от ' + b.halls_total + ' зали са на печалба') + '</li>' +
      (b.new_signals ? '<li><button type="button" data-go="flags"><i class="a"></i>' + b.new_signals + ' ' + (b.new_signals === 1 ? 'нов сигнал' : 'нови сигнала') + ' за проверка<span class="ar"></span></button></li>' : '<li><i class="g"></i>Няма нови сигнали</li>') +
      (b.over ? '<li><button type="button" data-go="hall" data-h="' + b.over.hall + '"><i class="r"></i>' + esc(b.over.name) + ' плаща ' + b.over.pct + '% над правилото тази седмица<span class="ar"></span></button></li>' : '') +
    '</ul>';
  $('brief').hidden = false;
}
$('brief').addEventListener('click', e => {
  const t = e.target.closest('[data-go]'); if (!t) return;
  if (t.dataset.go === 'flags') { stFilter = 'open'; show('flags'); renderFlags(); }
  else { pickHall(+t.dataset.h); window.scrollTo({top: 0, behavior: 'smooth'}); }
});

// ---- how fresh the numbers are, and pull down to refresh ----
let LAST_LOAD = 0;
function freshTick() {
  const el = $('fresh'); if (!LAST_LOAD || !['overview', 'flags'].includes(currentView)) { el.hidden = true; $('liveDot').hidden = true; return; }
  const m = Math.floor((Date.now() - LAST_LOAD) / 6e4);
  $('liveDot').hidden = false; $('liveDot').classList.toggle('stale', m >= 15);
  el.innerHTML = '<i></i>Обновено ' + (m < 1 ? 'току-що' : 'преди ' + m + ' мин') + '';
  el.hidden = false;
}
setInterval(freshTick, 30000);
(function pullToRefresh() {
  let y0 = null, dy = 0, busy = false;
  const ptr = $('ptr');
  addEventListener('touchstart', e => { if (busy || scrollY > 0 || !['overview', 'flags'].includes(currentView) || !$('drawer').hidden || e.touches.length > 1) { y0 = null; return; } y0 = e.touches[0].clientY; dy = 0; }, {passive: true});
  addEventListener('touchmove', e => {
    if (y0 == null) return; dy = e.touches[0].clientY - y0;
    if (dy <= 0 || scrollY > 0) { ptr.style.transform = ''; ptr.classList.remove('show', 'ready'); return; }
    const p = Math.min(1, dy / 90);
    ptr.classList.add('show'); ptr.classList.toggle('ready', p >= 1);
    ptr.style.transform = 'translate(-50%,' + (Math.min(dy, 120) * .6) + 'px) rotate(' + (p * 270) + 'deg)';
  }, {passive: true});
  addEventListener('touchend', async () => {
    if (y0 == null) return; y0 = null;
    if (dy < 90) { ptr.classList.remove('show', 'ready'); ptr.style.transform = ''; return; }
    busy = true; ptr.classList.add('spin'); ptr.style.transform = 'translate(-50%,54px)';
    if (navigator.vibrate) navigator.vibrate(10);
    const t0 = Date.now(); BRIEF = null; await load();
    setTimeout(() => { ptr.classList.remove('show', 'ready', 'spin'); ptr.style.transform = ''; busy = false; }, Math.max(0, 600 - (Date.now() - t0)));
  });
})();

// ---- first-time hints: three short pointers, shown once ----
const COACH = [
  {sel: '#resTable tbody tr[data-rh]', title: 'Натиснете зала', text: 'за да видите резултата ѝ ден по ден.'},
  {sel: '#profit svg', title: 'Натиснете колона', text: 'за да видите числата на този ден.'},
  {sel: () => isPhone() ? '#tabbar' : '#presetSeg', title: () => isPhone() ? 'Менюто долу' : 'Период', text: () => isPhone() ? 'Натиснете раздел или плъзнете пръст по менюто.' : 'Изберете период: всички числа на екрана се сменят.'},
];
let coachStep = -1;
function coachSeen() { try { return localStorage.getItem('bk-coach') === '1'; } catch (e) { return true; } }
function maybeCoach() { if (coachStep < 0 && !coachSeen() && currentView === 'overview' && REP) setTimeout(() => coachShow(0), 900); }
function coachShow(i) {
  const old = document.querySelector('.coach-wrap'); if (old) old.remove();
  const step = COACH[i], val = x => typeof x === 'function' ? x() : x, el = document.querySelector(val(step.sel));
  if (!el || currentView !== 'overview') { coachDone(); return; }
  coachStep = i;
  if (!el.closest('#tabbar')) el.scrollIntoView({block: 'center', behavior: 'smooth'});
  const wrap = document.createElement('div'); wrap.className = 'coach-wrap';
  wrap.innerHTML = '<div class="coach-spot"></div><div class="coach-card" role="dialog" aria-live="polite"><b>' + esc(val(step.title)) + '</b>' + esc(val(step.text)) +
    '<div class="coach-n"><span>' + (i + 1) + ' от ' + COACH.length + '</span><span><button type="button" class="coach-skip">Пропусни</button><button type="button" class="coach-next">' + (i === COACH.length - 1 ? 'Разбрах' : 'Напред') + '</button></span></div><i></i></div>';
  document.body.appendChild(wrap);
  const place = () => {
    const r = el.getBoundingClientRect(), sp = wrap.querySelector('.coach-spot'), c = wrap.querySelector('.coach-card'), pad = 6;
    Object.assign(sp.style, {left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px'});
    const below = r.bottom + 14 + c.offsetHeight < innerHeight;
    c.classList.toggle('above', !below);
    c.style.top = (below ? r.bottom + 14 : r.top - 14 - c.offsetHeight) + 'px';
    const arrowX = Math.max(24, Math.min(c.offsetWidth - 24, r.left + Math.min(r.width / 2, 60) - c.offsetLeft));
    c.style.setProperty('--ax', arrowX + 'px');
  };
  requestAnimationFrame(place); setTimeout(place, 420); wrap._place = place;
  wrap.addEventListener('click', e => {
    if (e.target.closest('.coach-skip')) coachDone();
    else if (e.target.closest('.coach-next')) i < COACH.length - 1 ? coachShow(i + 1) : coachDone();
  });
}
function coachDone() { const w = document.querySelector('.coach-wrap'); if (w) w.remove(); coachStep = 99; try { localStorage.setItem('bk-coach', '1'); } catch (e) {} }
addEventListener('resize', () => { const w = document.querySelector('.coach-wrap'); if (w) w._place(); });
addEventListener('scroll', () => { const w = document.querySelector('.coach-wrap'); if (w) w._place(); }, {passive: true});

// ---- swipe a case: right = Наред (asks for the note), left = Разследвай ----
function armSwipe(table) {
  let st = null;
  table.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch' || e.target.closest('button')) return;
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    st = {tr, x0: e.clientX, y0: e.clientY, dx: 0, on: false};
  });
  table.addEventListener('pointermove', e => {
    if (!st) return;
    const dx = e.clientX - st.x0, dy = e.clientY - st.y0;
    if (!st.on) { if (Math.abs(dy) > 12) { st = null; return; } if (Math.abs(dx) < 12) return; st.on = true; st.tr.classList.add('swiping'); st.tr.setPointerCapture(e.pointerId); }
    st.dx = Math.max(-150, Math.min(150, dx * .9));
    st.tr.dataset.dir = st.dx > 0 ? 'r' : 'l';
    st.tr.style.setProperty('--dx', st.dx + 'px'); st.tr.style.setProperty('--dxa', Math.abs(st.dx) + 'px');
    st.tr.classList.toggle('armed', Math.abs(st.dx) > 90);
  });
  const end = async () => {
    if (!st) return; const s0 = st; st = null;
    if (!s0.on) return;
    table.dataset.swiped = '1'; setTimeout(() => delete table.dataset.swiped, 50);
    const id = +s0.tr.dataset.id, go = Math.abs(s0.dx) > 90;
    s0.tr.classList.remove('swiping', 'armed'); s0.tr.style.setProperty('--dx', '0px'); s0.tr.style.setProperty('--dxa', '0px');
    setTimeout(() => delete s0.tr.dataset.dir, 320);
    if (!go) return;
    if (navigator.vibrate) navigator.vibrate(10);
    if (s0.dx > 0) openDrawer(id, true);
    else { try { await post('/api/bonuses/' + id + '/review', {status: 'review', note: null}); await load(); } catch (err) { alert(err.message); } }
  };
  table.addEventListener('pointerup', end); table.addEventListener('pointercancel', end);
  table.addEventListener('click', e => { if (table.dataset.swiped) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
}
armSwipe($('flagTable')); armSwipe($('queue'));

// ---- put the app on the phone's home screen ----
// Android and desktop Chrome offer a real install prompt; an iPhone only allows it from Safari's Share menu,
// and in-app browsers (Instagram, Facebook, Viber) not at all, so those get short steps instead.
let INSTALL_EVT = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const UA = navigator.userAgent, IOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IN_APP = /Instagram|FBAN|FBAV|FB_IAB|Line\/|Viber|Messenger|; wv\)/.test(UA);
function installRefresh() { $('installBtn').hidden = standalone(); }
addEventListener('beforeinstallprompt', e => { e.preventDefault(); INSTALL_EVT = e; installRefresh(); });
addEventListener('appinstalled', () => { INSTALL_EVT = null; installTipHide(true); installRefresh(); });
function installTipHide(forGood) { $('installTip').hidden = true; if (forGood) try { localStorage.setItem('bk-install', '1'); } catch (e) {} }
function maybeInstallTip() {
  let seen = '1'; try { seen = localStorage.getItem('bk-install'); } catch (e) {}
  if (seen || standalone() || !isPhone() || !ME || !['owner', 'auditor'].includes(ME.role)) return;
  setTimeout(() => { if (!document.querySelector('.coach-wrap') && $('drawer').hidden) $('installTip').hidden = false; }, 6000);
}
async function installGo() {
  umClose(); installTipHide(true);
  if (INSTALL_EVT) { INSTALL_EVT.prompt(); try { await INSTALL_EVT.userChoice; } catch (e) {} INSTALL_EVT = null; installRefresh(); return; }
  const step = (n, html) => '<li><span class="st-n">' + n + '</span><div>' + html + '</div></li>';
  const shareI = '<span class="st-i">' + icon('share') + '</span>', plusI = '<span class="st-i">' + icon('plus') + '</span>';
  let title, steps;
  if (IN_APP) {
    title = 'Първо отворете в браузъра';
    steps = step(1, 'Натиснете <b>⋯</b> горе вдясно.') + step(2, 'Изберете <b>„Отвори в браузъра“</b> (' + (IOS ? 'Safari' : 'Chrome') + ').') + step(3, 'Там натиснете логото горе вдясно и <b>„Добави на началния екран“</b>.');
  } else if (IOS) {
    title = 'Добавяне на iPhone';
    steps = step(1, 'Натиснете бутона ' + shareI + ' <b>Сподели</b> долу в Safari.') + step(2, 'Превъртете и изберете ' + plusI + ' <b>„Добави към началния екран“</b>.') + step(3, 'Натиснете <b>„Добави“</b> горе вдясно.');
  } else {
    title = 'Добавяне на телефона';
    steps = step(1, 'Отворете менюто <b>⋮</b> на браузъра горе вдясно.') + step(2, 'Изберете <b>„Инсталиране на приложението“</b> или <b>„Добавяне към началния екран“</b>.') + step(3, 'Потвърдете с <b>„Инсталиране“</b>.');
  }
  closeDrawer();
  $('drawer').innerHTML = '<button type="button" class="x" id="dClose" aria-label="Затвори">' + ICON_X + '</button>' +
    '<div class="inst-h"><span class="it-ico big" aria-hidden="true"></span><div><h2>' + title + '</h2><p class="sub">След това Бонус Контрол се отваря от началния екран като приложение, на цял екран.</p></div></div>' +
    '<ol class="inst-steps">' + steps + '</ol>' + (IOS && !IN_APP ? '<div class="inst-arrow" aria-hidden="true">' + icon('share') + '<span>Бутонът е тук, долу в средата</span></div>' : '');
  $('drawer').hidden = false; $('scrim').hidden = false; $('dClose').focus();
}
$('installBtn').addEventListener('click', installGo);
$('installTipGo').addEventListener('click', installGo);
$('installTipX').addEventListener('click', () => installTipHide(true));
installRefresh();

// ---- light or dark: follows the phone, or the person's own choice ----
function themeNow() { const t = document.documentElement.dataset.theme; return t || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'); }
function themeIcon() { const b = $('themeBtn'); if (b) b.setAttribute('aria-checked', themeNow() === 'dark'); }
// The logo is the profile button: it opens a small menu with the theme, the password and sign out.
function umClose() { $('umenu').hidden = true; $('avBtn').setAttribute('aria-expanded', 'false'); }
$('avBtn').addEventListener('click', e => {
  e.stopPropagation(); const open = $('umenu').hidden;
  $('umenu').hidden = !open; $('avBtn').setAttribute('aria-expanded', open);
  if (open) { freshTick(); $('umenu').querySelector('.um-i').focus({preventScroll: true}); }
});
document.addEventListener('click', e => { if (!$('umenu').hidden && !e.target.closest('#userbox')) umClose(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('umenu').hidden) { umClose(); $('avBtn').focus(); } });
$('pwBtn').addEventListener('click', umClose); $('logoutBtn').addEventListener('click', umClose);
$('themeBtn').addEventListener('click', () => {
  const next = themeNow() === 'light' ? 'dark' : 'light';
  document.documentElement.classList.add('theme-anim'); setTimeout(() => document.documentElement.classList.remove('theme-anim'), 500);
  document.documentElement.dataset.theme = next; try { localStorage.setItem('bk-theme', next); } catch (e) {}
  themeIcon(); if (REP && currentView === 'overview') { renderHalls(); }
});
matchMedia('(prefers-color-scheme: light)').addEventListener('change', themeIcon);
themeIcon();

// Overview queue: the biggest open cases, with one-tap decisions.
function flagRow(b, quick) {
  return '<tr class="click sev-' + topSev(b.kinds) + '" tabindex="0" data-id="' + b.id + '">' +
    '<td class="c-when when">' + dt(b.given_at) + '<span class="c-inline">, играч ' + b.player_no + '</span></td>' +
    '<td class="c-who"><span class="who-m">Зала ' + b.hall + '</span><span class="who-s">' + esc(b.manager) + '</span></td>' +
    '<td class="c-hide">' + b.player_no + '</td>' +
    (quick ? '' : '<td class="num c-hide">' + eur(b.paid_cents) + '</td><td class="num c-hide">' + eur(b.allowed_cents) + '</td>') +
    '<td class="c-kinds">' + pills2(b.kinds) + '</td>' +
    '<td class="num c-amt' + (b.excess_cents ? ' pos' : '') + '">' + (b.excess_cents ? '+' + eur(b.excess_cents) : '0 €') + '</td>' +
    (quick ? '<td class="act c-act"><button type="button" class="btn small ok" data-quick="ok">✓ Наред</button><button type="button" class="btn small" data-quick="review">Разследвай</button></td>'
      : '<td class="c-st">' + (b.status === 'new' ? '' : stPill(b.status)) + '</td>') + '</tr>';
}
function renderQueue() {
  const open = REP.flagged.filter(isOpen).slice(0, isPhone() ? 4 : 6);
  $('queue').innerHTML = open.length
    ? '<thead><tr><th>Кога</th><th>Зала и управител</th><th>Играч</th><th>Причина</th><th class="num">Над правилото</th><th></th></tr></thead><tbody>' + open.map(b => flagRow(b, true)).join('') + '</tbody>'
    : '<tbody><tr><td class="empty">Няма отворени случаи. Всички сигнали имат решение.</td></tr></tbody>';
  $('queue').querySelectorAll('.c-inline').forEach(e => { if (!isPhone()) e.remove(); });
}

function renderMgrs() {
  const scale = Math.max(1.2, ...REP.managers.map(m => ratio(m.paid_cents, m.allowed_cents)).filter(isFinite));
  $('mgrTable').innerHTML = '<thead><tr><th>Управител</th><th>Зала</th><th class="num">Бонуси</th><th class="num">Над правилото</th><th class="num">Спрямо правилото</th><th class="num">Сигнали</th></tr></thead><tbody>' +
    REP.managers.map(m => {
      const r = ratio(m.paid_cents, m.allowed_cents);
      return '<tr><td class="c-head">' + esc(m.name) + (m.deviation ? ' <span class="pill high">Отклонение</span>' : '') + '</td><td data-l="Зала">' + m.hall + '</td><td class="num m-hide" data-l="Бонуси">' + m.n + '</td>' +
        '<td class="num' + (m.excess_cents > 50000 ? ' pos' : '') + '" data-l="Над правилото">' + eur(m.excess_cents) + '</td>' +
        '<td class="m-hide" data-l="Спрямо правилото"><div class="ratio' + (r > 1.15 ? ' hi' : '') + '">' + meter(m.paid_cents, m.allowed_cents, scale, 'mini') + '<span>' + ratioText(r) + '</span></div></td>' +
        '<td class="num m-hide" data-l="Сигнали">' + m.flagged + '</td></tr>';
    }).join('') + '</tbody>';
}

function renderDevs() {
  const ds = REP.deviations.filter(d => d.status !== 'cleared');
  $('devPanel').hidden = !ds.length;
  $('devs').innerHTML = ds.map(d => {
    const det = d.detail || {};
    return '<div class="dev" data-sig="' + d.id + '"><div class="who">' + esc(d.manager) + '</div><div class="m">Зала ' + d.hall_id + ', ' + d.period.slice(5) + '.' + d.period.slice(0, 4) + ', ' + det.n + ' бонуса</div>' +
      '<div class="c">' + (det.ratio ? pct(det.ratio) : 'без правило') + '</div><div class="m">изплатени ' + eur(det.paid) + ', позволени ' + eur(det.expected) + '</div>' +
      '<div class="status">' + stPill(d.status) + '</div>' +
      '<label class="sub" for="dn' + d.id + '">Бележка</label><textarea id="dn' + d.id + '" rows="2" style="width:100%;margin-top:4px">' + esc(d.note || '') + '</textarea>' +
      '<div class="status">' + Object.keys(STATUS).map(k => '<button type="button" class="btn small" data-dst="' + k + '" aria-pressed="' + (d.status === k) + '">' + STATUS[k][0] + '</button>').join('') + '</div><p class="sub" data-msg></p></div>';
  }).join('');
}

// The numbers behind the chart: tap a column to read its day; every day is also listed.
const WD = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const dayName = iso => WD[new Date(iso + 'T12:00').getDay()] + ', ' + iso.slice(8, 10) + '.' + iso.slice(5, 7);
function dayPick(d) {
  return '<span class="pk-d">' + dayName(d.date) + '</span><b class="pk-v' + (d.result_cents < 0 ? ' neg' : '') + '">' + eur(d.result_cents) + '</b>' +
    '<span class="pk-s">игра ' + eur(d.play_result_cents) + ', бонуси ' + eur(d.paid_cents) + '</span>';
}
function dayList(ds) {
  const max = Math.max(1, ...ds.map(d => Math.abs(d.result_cents)));
  return '<table class="days"><tbody>' + ds.slice().reverse().map(d => '<tr><td class="dl-d">' + dayName(d.date) + '</td>' +
    '<td class="dl-bar"><i style="width:' + Math.round(Math.abs(d.result_cents) / max * 100) + '%"' + (d.result_cents < 0 ? ' class="neg"' : '') + '></i></td>' +
    '<td class="dl-v' + (d.result_cents < 0 ? ' neg' : '') + '">' + eur(d.result_cents) + '<small>бонуси ' + eur(d.paid_cents) + '</small></td></tr>').join('') + '</tbody></table>';
}
// A chart with its readout: the latest day is shown first, a tap on any column shows that day.
function profitBlock(ds, W, listOpen) {
  return '<div class="pick" aria-live="polite">' + dayPick(ds[ds.length - 1]) + '</div>' + profitChart(ds, W) +
    '<details class="daylist"' + (listOpen ? ' open' : '') + '><summary>Всеки ден <small>' + ds.length + ' дни</small></summary>' + dayList(ds) + '</details>';
}
function armPick(box, ds) {
  const mark = i => { box.querySelectorAll('rect.sel').forEach(r => r.classList.remove('sel')); const r = box.querySelector('[data-b="' + i + '"]'); if (r) r.classList.add('sel');
    box.querySelector('.pick').innerHTML = dayPick(ds[i]); };
  mark(ds.length - 1);
  box.onclick = e => { const h = e.target.closest('[data-i], [data-b]'); if (h) mark(+(h.dataset.i ?? h.dataset.b)); };
}

// The daily result chart: one bar per day, green above zero, coral below, the best day called out.
function profitChart(ds, W) {
  const vals0 = ds.map(d => d.result_cents), avg = vals0.reduce((a, v) => a + v, 0) / (ds.length || 1);
  const ph = isPhone(), H = ph ? 180 : 220, L = 58, T = 30, B = 26;
  const vals = ds.map(d => d.result_cents), hi = Math.max(0, ...vals), lo = Math.min(0, ...vals);
  const span = (hi - lo) || 1, stepRaw = span / (ph ? 3 : 4) / 100, mag = Math.pow(10, Math.floor(Math.log10(stepRaw || 1)));
  const step = ([1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= stepRaw) || mag * 10) * 100;
  const top = Math.ceil(hi / step) * step, bot = Math.floor(lo / step) * step;
  const y = v => T + (H - T - B) * (top - v) / ((top - bot) || 1);
  const gw = (W - L) / ds.length, bw = Math.max(2, Math.min(22, gw * .64));
  const best = vals.indexOf(Math.max(...vals));
  const axis = v => !v ? '0 €' : step >= 100000 ? String(+(v / 100000).toFixed(1)).replace('.', ',') + 'k €' : nf.format(v / 100) + ' €';
  let s = '<svg height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Резултат след бонусите по дни">';
  for (let v = bot; v <= top + 1; v += step) s += '<line class="grid' + (v ? '' : ' zero') + '" x1="' + L + '" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text x="' + (L - 10) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + axis(v) + '</text>';
  const every = Math.ceil(ds.length / (ph ? 4 : 8));
  ds.forEach((d, i) => {
    const x = L + i * gw, bx = x + (gw - bw) / 2, v = d.result_cents, y0 = y(0), yv = y(v);
    s += '<g><title>' + dmy(d.date) + ': резултат след бонусите ' + eur(v) + ' (игра ' + eur(d.play_result_cents) + ', бонуси ' + eur(d.paid_cents) + ')</title>' +
      '<rect class="hit" data-i="' + i + '" x="' + x + '" y="' + T + '" width="' + gw + '" height="' + (H - T - B) + '"/>' +
      '<rect data-b="' + i + '" class="' + (v < 0 ? 'loss' : 'gain' + (i === best ? ' max' : '')) + '" x="' + bx + '" y="' + Math.min(y0, yv) + '" width="' + bw + '" height="' + Math.max(1, Math.abs(y0 - yv)) + '" rx="' + Math.min(4, bw / 2) + '"/></g>';
    if (i % every === 0) s += '<text x="' + (x + gw / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + d.date.slice(8, 10) + '.' + d.date.slice(5, 7) + '</text>';
  });
  s += '<line class="avg" x1="' + L + '" x2="' + W + '" y1="' + y(avg) + '" y2="' + y(avg) + '"/>';
  const lab = dmy(ds[best].date).slice(0, 5) + ': ' + eur(vals[best]), cw = lab.length * 7 + 18;
  const cx = Math.max(L + cw / 2, Math.min(W - cw / 2, L + best * gw + gw / 2));
  s += '<g class="callout ok"><rect x="' + (cx - cw / 2) + '" y="' + (y(vals[best]) - 26) + '" width="' + cw + '" height="20" rx="8"/><text x="' + cx + '" y="' + (y(vals[best]) - 12) + '" text-anchor="middle">' + lab + '</text></g>';
  return s + '</svg>';
}

// Result after bonuses per day (money in - money out - bonuses), every player in the slot system.
let profitW = 0;
function renderProfit(force) {
  const box = $('profit'), W = box.clientWidth;
  if (!W || (!force && W === profitW && box.firstChild)) return;
  profitW = W;
  const ds = REP.daily.filter(d => d.has_play), where = hall ? hallName(hall) : 'всички зали';
  $('profitTitle').textContent = 'Резултат по дни' + (hall ? ', ' + hallName(hall) : '');
  if (!ds.length) { box.innerHTML = ''; $('profitSub').textContent = 'Няма данни за игра от слот системата за този период.'; return; }
  const total = ds.reduce((a, d) => a + d.result_cents, 0), avg = total / ds.length, losing = ds.filter(d => d.result_cents < 0).length;
  if (ds.length < 2) {
    box.innerHTML = '<p class="big-note">' + eur(total) + '</p>';
    $('profitSub').textContent = 'Резултат след бонусите за ' + dmy(ds[0].date) + ', ' + where + (ds[0].date === isoDate(new Date()) ? ', досега' : '') + '. Изберете 7 дни или месец, за да видите резултата ден по ден.';
    return;
  }
  box.innerHTML = profitBlock(ds, W, false); armPick(box, ds);
  $('profitSub').textContent = isPhone() ? 'Средно ' + eur(avg) + ' на ден' + (losing ? ', ' + losing + ' ' + (losing === 1 ? 'ден' : 'дни') + ' на загуба.' : '. Няма ден на загуба.') : 'Общо ' + eur(total) + ' за ' + ds.length + ' дни, средно ' + eur(avg) + ' на ден, ' + where + '. ' +
    (losing ? losing + ' ' + (losing === 1 ? 'ден' : 'дни') + ' на загуба.' : 'Няма ден на загуба.') + '';
}

let dailyAnimated = false, dailyW = 0;
function renderDaily(force) {
  const box = $('daily'), W = box.clientWidth;
  if (!W || (!force && W === dailyW && box.firstChild)) return;
  dailyW = W;
  const ds = REP.daily, ph = isPhone(), H = ph ? 170 : 210, L = 48, T = 28, B = 26;
  const over = ds.map(d => Math.max(0, d.paid_cents - d.allowed_cents));
  const max = Math.max(1, ...over);
  const stepRaw = max / (ph ? 2 : 4) / 100, mag = Math.pow(10, Math.floor(Math.log10(stepRaw || 1)));
  const step = ([1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= stepRaw) || mag * 10) * 100;
  const top = Math.ceil(max / step) * step, y = v => T + (H - T - B) * (1 - v / top);
  const gw = (W - L) / ds.length, bw = Math.max(2, Math.min(22, gw * .64));
  const avg = over.reduce((s, v) => s + v, 0) / (ds.length || 1), wi = over.indexOf(Math.max(...over));
  const anim = !dailyAnimated && !matchMedia('(prefers-reduced-motion: reduce)').matches; dailyAnimated = true;
  let s = '<svg height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Платено над правилото по дни">';
  for (let v = 0; v <= top + 1; v += step) s += '<line class="grid' + (v ? '' : ' zero') + '" x1="' + L + '" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text x="' + (L - 10) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + nf.format(v / 100) + ' €</text>';
  const every = Math.ceil(ds.length / (ph ? 4 : 8));
  ds.forEach((d, i) => {
    const x = L + i * gw, bx = x + (gw - bw) / 2, v = over[i];
    s += '<g><title>' + dmy(d.date) + ': над правилото ' + eur(v) + ', изплатено ' + eur(d.paid_cents) + ', позволено ' + eur(d.allowed_cents) + ', ' + d.n + ' бонуса</title><rect class="hit" x="' + x + '" y="' + T + '" width="' + gw + '" height="' + (H - T - B) + '"/>';
    s += v ? '<rect class="day' + (i === wi ? ' max' : '') + (anim ? ' anim' : '') + '"' + (anim ? ' style="animation-delay:' + (.2 + i * Math.min(.03, 1 / ds.length)) + 's"' : '') + ' x="' + bx + '" y="' + y(v) + '" width="' + bw + '" height="' + (y(0) - y(v)) + '" rx="' + Math.min(4, bw / 2) + '"/>'
      : d.n ? '<circle class="clean" cx="' + (x + gw / 2) + '" cy="' + (y(0) - 4) + '" r="2.2"/>' : '';
    s += '</g>';
    if (i % every === 0) s += '<text x="' + (x + gw / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + d.date.slice(8, 10) + '.' + d.date.slice(5, 7) + '</text>';
  });
  if (max > 1) {
    s += '<line class="avg" x1="' + L + '" x2="' + W + '" y1="' + y(avg) + '" y2="' + y(avg) + '"/>';
    const lab = dmy(ds[wi].date).slice(0, 5) + ': ' + eur(over[wi]), cw = lab.length * 7 + 18;
    const cx = Math.max(L + cw / 2, Math.min(W - cw / 2, L + wi * gw + gw / 2));
    s += '<g class="callout"><rect x="' + (cx - cw / 2) + '" y="' + (y(over[wi]) - 26) + '" width="' + cw + '" height="20" rx="8"/><text x="' + cx + '" y="' + (y(over[wi]) - 12) + '" text-anchor="middle">' + lab + '</text></g>';
  }
  box.innerHTML = s + '</svg>';
  const clean = ds.filter((d, i) => d.n && !over[i]).length;
  $('dailyTitle').textContent = 'Над правилото по дни' + (hall ? ', ' + hallName(hall) : '');
  $('dailySub').textContent = max > 1 ? 'Средно ' + eur(avg) + ' на ден. ' + clean + ' ' + (clean === 1 ? 'ден' : 'дни') + ' без надплащане (зелена точка)' : 'Няма надплащания в този период.';
}

function renderPlayers() {
  if (!REP.top_players.length) { $('playersTable').innerHTML = '<tbody><tr><td class="empty">Няма бонуси в този период.</td></tr></tbody>'; return; }
  $('playersTable').innerHTML = '<thead><tr><th>Играч</th><th class="num">Бонуси</th><th class="num">Изплатено</th><th class="num">Разлика</th><th>Управители</th></tr></thead><tbody>' +
    REP.top_players.map(p => '<tr><td class="c-head">Играч ' + p.player_no + (p.last_name ? ' <span class="sub">' + esc(p.last_name) + '</span>' : '') + '</td><td class="num m-hide" data-l="Бонуси">' + p.n + '</td><td class="num m-hide" data-l="Изплатено">' + eur(p.paid_cents) + '</td><td class="num' + (p.excess_cents ? ' pos' : '') + '" data-l="Над правилото">' + eur(p.excess_cents) + '</td><td data-l="Управители">' + esc(p.managers.join(', ')) + '</td></tr>').join('') + '</tbody>';
}

function renderPairs() {
  $('pairs').innerHTML = REP.pairs.length
    ? '<thead><tr><th>Управител и играч</th><th>Играч</th><th>Зала</th><th class="num">Бонуси</th><th class="num">Сума</th></tr></thead><tbody>' +
      REP.pairs.map(a => '<tr><td class="c-head">' + esc(a.manager) + ' и играч ' + a.player_no + (a.staff ? ' <span class="pill high">Връзка с персонала</span>' : '') + '</td><td class="m-hide" data-l="Играч">' + a.player_no + '</td><td class="m-hide" data-l="Зала">' + a.hall + '</td><td class="num" data-l="Бонуси">' + a.n + '</td><td class="num" data-l="Сума">' + eur(a.paid_cents) + '</td></tr>').join('') + '</tbody>'
    : '<tbody><tr><td class="empty">Няма повтарящи се двойки в този период. Те се появяват, когато един управител даде 3 или повече бонуса на един и същи играч.</td></tr></tbody>';
}

function renderFlags() {
  const base = REP.flagged, kinds = Object.keys(TEXT);
  const c = {all: base.length}; kinds.forEach(k => c[k] = base.filter(b => b.kinds.includes(k)).length);
  $('chips').innerHTML = '<button type="button" class="chip" data-flag="all" aria-pressed="' + (flagFilter === 'all') + '">Всички<b>' + c.all + '</b></button>' +
    kinds.filter(k => c[k]).map(k => '<button type="button" class="chip" data-flag="' + k + '" aria-pressed="' + (flagFilter === k) + '">' + esc(label(k)) + '<b>' + c[k] + '</b></button>').join('');
  $('stChips').innerHTML = [['open', 'За проверка'], ['done', 'Приключени'], ['any', 'Всички статуси']]
    .map(o => '<button type="button" class="chip" data-st="' + o[0] + '" aria-pressed="' + (stFilter === o[0]) + '">' + o[1] + '</button>').join('');
  const L = base.filter(b => (flagFilter === 'all' || b.kinds.includes(flagFilter)) &&
    (stFilter === 'any' || (stFilter === 'open') === ['new', 'review'].includes(b.status)));
  const shown = L.slice(0, 150);
  $('flagTable').innerHTML = '<thead><tr><th>Кога</th><th>Зала и управител</th><th>Играч</th><th class="num">Изплатен</th><th class="num">Позволен</th><th>Сигнали</th><th class="num">Разлика</th><th>Статус</th></tr></thead><tbody>' +
    shown.map(b => flagRow(b, false)).join('') + '</tbody>';
  $('flagTable').querySelectorAll('.c-inline').forEach(e => { if (!isPhone()) e.remove(); });
  if (!L.length) $('flagTable').innerHTML = '<tbody><tr><td class="empty">' + (base.length
    ? 'Няма бонуси с този филтър. Изберете „Всички“ или „Всички статуси“.'
    : 'Няма бонуси със сигнал за този период и зала. Сменете периода, за да видите по-стари случаи.') + '</td></tr></tbody>';
  $('flagMore').textContent = L.length > 150 ? 'Показани са първите 150 от ' + L.length + ', подредени по разлика. Всички са в Excel файла.' : L.length ? L.length + ' бонуса.' : '';
}

// ---- bonus detail ----
const ln = (label, value, cls) => '<div class="ln' + (cls ? ' ' + cls : '') + '"><span>' + label + '</span><i></i><span>' + value + '</span></div>';
async function openDrawer(id, focusNote) {
  const b = REP.flagged.find(x => x.id === id); if (!b) return; openId = id;
  const t = new Date(b.given_at);
  const from = new Date(t.getTime() - 5 * 6e4), to = new Date(t.getTime() + Math.max(10, b.cashout_minutes || 0) * 6e4);
  const loss = b.net_loss_cents;
  $('drawer').innerHTML = '<button type="button" class="x" id="dClose" aria-label="Затвори">' + ICON_X + '</button>' +
    '<div class="dhead"><h2>Бонус ' + esc(b.ref) + '</h2><p class="sub">' + dt(b.given_at) + ', зала ' + b.hall + (b.machine ? ', машина ' + esc(b.machine) : '') + '</p>' +
    '<div class="amt' + (b.excess_cents ? '' : ' zero') + '">' + (b.excess_cents ? '+' + eur(b.excess_cents) + '<span class="sub" style="font-size:14px;font-weight:400;margin-left:10px;letter-spacing:0">над правилото</span>' : 'В рамките на правилото') + '</div></div>' +
    '<dl class="kv"><dt>Играч</dt><dd>№ ' + b.player_no + (b.player_last_name ? ' (' + esc(b.player_last_name) + ')' : '') + '</dd><dt>Одобрил</dt><dd>' + esc(b.manager) + '</dd>' +
    (b.played_after_cents != null ? '<dt>След бонуса</dt><dd>изиграни ' + eur(b.played_after_cents) + ', изтеглено след ' + b.cashout_minutes + ' мин</dd>' : '') +
    (b.reason ? '<dt>Причина</dt><dd>' + esc(b.reason) + '</dd>' : '') + '<dt>Статус</dt><dd>' + stPill(b.status) + '</dd>' +
    '<dt>Каса</dt><dd>' + (b.payout ? 'изплатен ' + dt(b.payout.at) + (b.payout.by ? ' от ' + esc(b.payout.by) : '') : '<span class="pill warn">не е отбелязан като изплатен</span>') + '</dd></dl>' +
    '<div class="slip">' +
      ln('Сесии за деня', b.n_sessions) + ln('Внесени', eur(b.deposits_cents)) +
      ln(loss != null && loss < 0 ? 'Нетна печалба' : 'Нетна загуба', eur(Math.abs(loss || 0))) +
      ln('Кешбек за деня по правилото', eur(b.day_cashback_cents)) +
      (b.paid_earlier_cents ? ln('Платено по-рано днес', '−' + eur(b.paid_earlier_cents)) : '') +
      ln('Позволено за този бонус', eur(b.allowed_cents), 'sum') + ln('Изплатен', eur(b.paid_cents)) +
      ln('Над правилото', (b.excess_cents ? '+' : '') + eur(b.excess_cents), b.excess_cents ? 'over' : 'sum') + '</div>' +
    '<div><h3>Сигнали</h3><ul class="flaglist">' + b.kinds.map(k => '<li><span class="pill ' + sev(k) + '">' + esc(label(k)) + '</span>' + (TEXT[k] || '') + '</li>').join('') + '</ul></div>' +
    '<div class="cam">' + icon('cam') + '<div><b>Запис за проверка</b>Зала ' + b.hall + (b.machine ? ', камера над машина ' + esc(b.machine) + ' и касата' : '') + '<br>' + dt(from.toISOString()) + ' – ' + dt(to.toISOString()) + '</div></div>' +
    (b.signals.length ? '<div class="decide"><h3>Решение</h3><label for="dNote">Бележка (задължителна за „Обяснено“ и „Нарушение“)<textarea id="dNote" rows="2">' + esc(b.note || '') + '</textarea></label>' +
      '<div class="status">' + Object.keys(STATUS).map(k => '<button type="button" class="btn' + (k === 'explained' ? ' ok' : k === 'violation' ? ' bad' : '') + '" data-st="' + k + '" aria-pressed="' + (b.status === k) + '">' + STATUS[k][0] + '</button>').join('') + '</div><p class="sub" id="dMsg"></p></div>'
      : '<p class="sub">Натиснете „Преизчисли“, за да може случаят да се отбележи.</p>') +
    '<div><h3>История на играча</h3><div class="tw" id="dHist"><p class="sub">Зарежда се…</p></div></div>';
  $('drawer').hidden = false; $('scrim').hidden = false; $('drawer').scrollTop = 0;
  if (focusNote && $('dNote')) { $('dNote').focus(); $('dMsg').textContent = 'Напишете кратка бележка и натиснете „Обяснено“.'; }
  else $('dClose').focus();
  try {
    const h = await api('/api/players/' + b.player_no + '/history');
    if (openId !== id) return;
    $('dHist').innerHTML = '<table class="hist"><thead><tr><th>Дата</th><th>Зала</th><th>Управител</th><th class="num">Изпл.</th><th class="num">Разл.</th></tr></thead><tbody>' +
      h.map(x => '<tr' + (x.id === id ? ' class="me"' : '') + '><td>' + dt(x.given_at) + '</td><td>' + x.hall + '</td><td>' + esc(x.manager) + '</td><td class="num">' + eur(x.paid_cents) + '</td><td class="num' + (x.excess_cents ? ' pos' : '') + '">' + eur(x.excess_cents) + '</td></tr>').join('') + '</tbody></table>';
  } catch (e) { $('dHist').innerHTML = '<p class="sub">' + esc(e.message) + '</p>'; }
}
function closeDrawer() { $('drawer').hidden = true; $('scrim').hidden = true; openId = null; }

async function setStatus(st) {
  const id = openId;
  try {
    await post('/api/bonuses/' + id + '/review', {status: st, note: $('dNote').value});
    await load(); openDrawer(id);
  } catch (e) { $('dMsg').textContent = e.message; }
}

// ---- new bonus form ----
let PLAY = null, playTimer = null;
async function loadPlay() {
  const no = $('fPlayer').value.trim();
  PLAY = null; $('fExp').textContent = '–';
  if (!/^\d+$/.test(no)) { $('fPlay').textContent = 'Въведете номер на играч.'; hints(); return; }
  try {
    PLAY = await api('/api/players/' + no + '/today');
    $('fPlay').innerHTML = PLAY.sessions
      ? 'Днес в тази зала: <b>' + PLAY.sessions + '</b> сесии, внесени <b>' + eur(PLAY.deposits_cents) + '</b>, нетна ' + (PLAY.net_loss_cents >= 0 ? 'загуба' : 'печалба') + ' <b>' + eur(Math.abs(PLAY.net_loss_cents)) + '</b>' + (PLAY.paid_today_cents ? ', вече платени бонуси <b>' + eur(PLAY.paid_today_cents) + '</b>' : '') + '.'
      : 'Няма игра на този играч в тази зала днес.';
    $('fExp').textContent = eur(PLAY.allowed_cents);
    if (!$('fPaid').value) $('fPaid').value = Math.round(PLAY.allowed_cents / 100) || '';
  } catch (e) { $('fPlay').textContent = e.message; }
  hints();
}
function hints() {
  const m = [], paid = Math.round(parseFloat($('fPaid').value) * 100);
  if (!(PLAY && paid > 0)) $('fApprove').hidden = true;
  if (PLAY && paid > 0) {
    const diff = paid !== PLAY.allowed_cents;
    if (diff && !$('fReason').value.trim()) m.push(['bad', 'Сумата е ' + (paid > PLAY.allowed_cents ? 'над' : 'под') + ' правилото с ' + eur(Math.abs(paid - PLAY.allowed_cents)) + '. Напишете причина.']);
    const need = diff || paid >= META.rule.second_approval_cents;
    $('fApprove').hidden = !need;
    if (need && !($('fAEmail').value && $('fAPass').value)) m.push(['bad', 'Нужно е второ одобрение: друг управител въвежда своя имейл и парола.']);
    if (!PLAY.sessions) m.push(['warn', 'Няма игра днес. Бонусът ще бъде маркиран.']);
    if (!m.length) m.push(['ok', 'Всичко е попълнено. Бонусът може да бъде записан.']);
  }
  $('fMsgs').innerHTML = m.map(x => '<div class="msg ' + x[0] + '">' + esc(x[1]) + '</div>').join('');
}
async function submitForm(e) {
  e.preventDefault();
  const body = {player_no: +$('fPlayer').value, paid_eur: parseFloat($('fPaid').value),
    machine: $('fMachine').value || null, reason: $('fReason').value || null,
    approver_email: $('fApprove').hidden ? null : $('fAEmail').value || null,
    approver_password: $('fApprove').hidden ? null : $('fAPass').value || null};
  $('fSubmit').disabled = true;
  try {
    const r = await post('/api/bonuses', body);
    $('fMsgs').innerHTML = '<div class="msg ' + (r.kinds.length ? 'warn' : 'ok') + '">Записан като <b>' + esc(r.ref) + '</b>. Кажете този номер на касиера. ' +
      (r.kinds.length ? 'Сигнали: ' + r.kinds.map(label).join(', ') + '.' : 'Без сигнали.') + '</div>';
    ['fPlayer', 'fPaid', 'fReason', 'fMachine', 'fAEmail', 'fAPass'].forEach(id => $(id).value = ''); PLAY = null;
    $('fApprove').hidden = true; $('fPlay').textContent = 'Въведете номер на играч.'; $('fExp').textContent = '–';
  } catch (err) {
    $('fAPass').value = '';
    $('fMsgs').innerHTML = (err.messages || [err.message]).map(x => '<div class="msg bad">' + esc(x) + '</div>').join('');
  } finally { $('fSubmit').disabled = false; }
}

// ---- wiring ----
// On a phone the hall box is as wide as its text, so the icon stays beside the name.
function fitHall() {
  const sel = $('hallSel');
  if (!isPhone() || !sel.options.length) { sel.style.width = ''; return; }
  const c = fitHall.c || (fitHall.c = document.createElement('canvas').getContext('2d'));
  c.font = '500 16px Onest, system-ui, sans-serif';
  sel.style.width = Math.ceil(c.measureText(sel.options[sel.selectedIndex].text).width) + 64 + 'px';
}
addEventListener('resize', fitHall);
$('hallSel').addEventListener('change', () => { hall = +$('hallSel').value; fitHall(); load(); });
$('presetSel').addEventListener('change', () => { if (applyPreset()) load(); else $('fromDate').focus(); });
$('fxDates').addEventListener('click', () => { $('presetSel').value = 'custom'; applyPreset(); $('fromDate').focus(); });
$('presetSeg').addEventListener('click', e => { const b = e.target.closest('[data-preset]'); if (!b) return; $('presetSel').value = b.dataset.preset; if (applyPreset()) load(); else $('fromDate').focus(); });
['fromDate', 'toDate'].forEach(id => $(id).addEventListener('change', () => { $('presetSel').value = 'custom'; syncSeg(); if ($('fromDate').value && $('toDate').value) load(); }));
function pickHall(h) { hall = hall === h ? 0 : h; $('hallSel').value = hall; fitHall(); load(); }
$('hallBars').addEventListener('click', e => { const t = e.target.closest('[data-hall]'); if (t) pickHall(+t.dataset.hall); });
$('queue').addEventListener('click', async e => {
  const q = e.target.closest('[data-quick]'), row = e.target.closest('[data-id]'); if (!row) return;
  const id = +row.dataset.id;
  if (!q) return openDrawer(id);
  if (q.dataset.quick === 'ok') return openDrawer(id, true);
  q.disabled = true;
  try { await post('/api/bonuses/' + id + '/review', {status: 'review', note: null}); await load(); }
  catch (err) { q.disabled = false; alert(err.message); }
});
$('queue').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.target.closest('button')) { const t = e.target.closest('[data-id]'); if (t) openDrawer(+t.dataset.id); } });
$('goFlags2').addEventListener('click', () => { stFilter = 'open'; show('flags'); renderFlags(); });
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (REP && !$('view-overview').hidden) { renderDaily(); renderProfit(); } }, 150); });
$('chips').addEventListener('click', e => { const t = e.target.closest('[data-flag]'); if (t) { flagFilter = t.dataset.flag; renderFlags(); } });
$('stChips').addEventListener('click', e => { const t = e.target.closest('[data-st]'); if (t) { stFilter = t.dataset.st; renderFlags(); } });
$('flagTable').addEventListener('click', e => { const t = e.target.closest('[data-id]'); if (t) openDrawer(+t.dataset.id); });
$('flagTable').addEventListener('keydown', e => { if (e.key === 'Enter') { const t = e.target.closest('[data-id]'); if (t) openDrawer(+t.dataset.id); } });
$('devs').addEventListener('click', async e => {
  const b = e.target.closest('[data-dst]'); if (!b) return;
  const card = b.closest('[data-sig]'), id = card.dataset.sig;
  try { await post('/api/signals/' + id + '/review', {status: b.dataset.dst, note: $('dn' + id).value}); load(); }
  catch (err) { card.querySelector('[data-msg]').textContent = err.message; }
});
$('kpis').addEventListener('click', e => {
  if (e.target.closest('#goFlags')) { stFilter = 'open'; show('flags'); renderFlags(); return; }
  const r = e.target.closest('[data-hall]'); if (r) pickHall(+r.dataset.hall);
});
$('scrim').addEventListener('click', closeDrawer);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('drawer').hidden) closeDrawer(); });
$('drawer').addEventListener('click', e => { if (e.target.closest('#dClose')) return closeDrawer(); const t = e.target.closest('[data-st]'); if (t) setStatus(t.dataset.st); });
$('recompute').addEventListener('click', async () => { $('recompute').disabled = true; try { await post('/api/recompute'); await load(); } finally { $('recompute').disabled = false; } });
const views = ['overview', 'machines', 'flags', 'new', 'pay', 'audit', 'settings', 'users'];
const TITLES = {machines: 'Машини', flags: 'Сигнали', new: 'Нов бонус', pay: 'Каса', audit: 'Одит', settings: 'Настройки', users: 'Потребители'};
let currentView = null;
function greeting() {
  const h = +new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Sofia', hour: 'numeric', hourCycle: 'h23'}).format(new Date());
  return h < 11 ? 'Добро утро' : h < 18 ? 'Добър ден' : 'Добър вечер';
}
function setHead(v) {
  if (!ME || !v) return;
  const first = (ME.name || '').split(' ')[0];
  const who = first && !first.includes('@') ? first : ME.role_label;
  if (v === 'overview' || (v === 'new' && ME.role === 'manager') || (v === 'pay' && ME.role === 'cashier'))
    $('pageTitle').innerHTML = '<span class="hi-g">' + greeting() + ',</span><span class="hi-n">' + esc(who) + '</span>';
  else $('pageTitle').textContent = TITLES[v];
  let sub = '';
  if ((v === 'overview' || v === 'flags') && REP) sub = dmy(REP.from).slice(0, 5) + ' – ' + dmy(REP.to) + ', ' + (hall ? hallName(hall) : META.halls.length + ' зали') + ', ' + REP.totals.n + ' бонуса';
  else if (v === 'new') sub = ME.role === 'manager' ? 'Регистриране на бонус в зала ' + ME.hall_id : '';
  else if (v === 'pay') sub = ME.hall_id ? 'Каса на зала ' + ME.hall_id : '';
  else if (v === 'audit') sub = 'Кой, кога, какво';
  else if (v === 'settings') sub = 'Правило за кешбек и известия';
  else if (v === 'users') sub = 'Акаунти и роли';
  if ((v === 'overview' || v === 'flags') && REP) sub = '';   // the period and hall show in the buttons just below
  $('pageSub').textContent = sub;
  $('pageSub').hidden = !sub;
}
const SCREENS = ['login', 'password', '2fa'];
function hideAll() {
  views.concat(SCREENS).forEach(v => $('view-' + v).hidden = true);
  $('filters').hidden = true; $('loadError').hidden = true; closeDrawer();
}
function show(v) {
  if (!ME || !ME.tabs.includes(v)) return;
  hideAll();
  views.forEach(x => $('tab-' + x).setAttribute('aria-selected', x === v));
  $('tabbar').querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-selected', b.dataset.view === v));
  requestAnimationFrame(() => tbSet(v));
  $('view-' + v).hidden = false; $('pagehead').hidden = false;
  armReveal($('view-' + v));
  currentView = v; setHead(v); freshTick();
  if (v === 'overview' && REP) setTimeout(() => { renderHalls(); renderDaily(true); renderProfit(true); }, 0);
  window.scrollTo(0, 0);
  $('filters').hidden = !['overview', 'flags'].includes(v);
  if (v === 'overview' || v === 'flags') { if (!REP) load(); }
  if (v === 'new') ensureMeta().then(() => { $('fWho').textContent = 'Зала ' + ME.hall_id + ', одобрява ' + ME.name; }).catch(() => {});
  if (v === 'users') loadUsers();
  if (v === 'machines') loadMachines();
  if (v === 'pay') { loadPayToday(); setTimeout(() => $('payRef').focus(), 50); }
  if (v === 'audit') loadAudit(1);
  if (v === 'settings') loadSettings();
}
document.querySelector('nav.tabs').addEventListener('click', e => { const t = e.target.closest('[data-view]'); if (t) show(t.dataset.view); });
// ---- phone menu: a bar with a dip that follows a green ball ----
// The dip is cut out of the frosted bar on every frame, so glass shows around it; the ball moves on a spring,
// stretches a little when it travels fast, and the chosen icon pops into it. A finger can slide along the bar.
const TB = {x: 0, v: 0, target: 0, raf: 0, W: 0, H: 66, drag: null, on: null, still: matchMedia('(prefers-reduced-motion: reduce)').matches};
function buildTabbar() {
  const nav = $('tabbar');
  nav.classList.remove('glass'); nav.classList.add('notch');
  nav.innerHTML = '<svg class="tb-shadow" aria-hidden="true"><path/></svg><div class="tb-bg"></div><svg class="tb-edge" aria-hidden="true"><path/></svg>' +
    '<div class="tb-ball" aria-hidden="true"><span class="tb-ico"></span><em class="badge" data-open hidden></em></div><div class="tb-items" role="tablist">' +
    ME.tabs.map(t => { const src = $('tab-' + t);
      return '<button type="button" role="tab" data-view="' + t + '" aria-selected="false" aria-label="' + esc(src.textContent.trim()) + '">' + src.querySelector('svg').outerHTML +
        '<span>' + esc(src.dataset.short) + '</span>' + (t === 'flags' ? '<em class="badge" data-open hidden></em>' : '') + '</button>'; }).join('') + '</div>';
  if (REP) nav.querySelectorAll('[data-open]').forEach(e => { e.textContent = REP.totals.open; e.hidden = !REP.totals.open; });
  const items = nav.querySelector('.tb-items');
  const nearest = x => { let best = null, d = 1e9; items.querySelectorAll('button').forEach(b => { const c = b.offsetLeft + items.offsetLeft + b.offsetWidth / 2; if (Math.abs(c - x) < d) { d = Math.abs(c - x); best = b; } }); return best; };
  items.addEventListener('pointerdown', e => { TB.drag = {x0: e.clientX, moved: false, left: nav.getBoundingClientRect().left}; items.setPointerCapture(e.pointerId); nav.classList.add('pressing'); });
  items.addEventListener('pointermove', e => {
    if (!TB.drag) return;
    if (Math.abs(e.clientX - TB.drag.x0) > 8) TB.drag.moved = true;
    if (TB.drag.moved) {
      TB.target = Math.max(28, Math.min(TB.W - 28, e.clientX - TB.drag.left)); kick();
      const b = nearest(TB.target);   // the ball already shows the section under the finger
      if (b && b.dataset.view !== TB.drag.over) { TB.drag.over = b.dataset.view; tbIcon(b.dataset.view); nav.dataset.on = b.dataset.view;
        items.querySelectorAll('button').forEach(x => x.setAttribute('aria-selected', x === b)); if (navigator.vibrate) navigator.vibrate(4); }
    }
  });
  const end = e => {
    if (!TB.drag) return;
    const d = TB.drag; TB.drag = null; nav.classList.remove('pressing');
    if (e.type === 'pointercancel') { if (TB.shown !== TB.on) tbIcon(TB.on); tbSet(TB.on, true); return; }
    const b = nearest(e.clientX - d.left);
    if (b && b.dataset.view !== TB.on) { if (navigator.vibrate) navigator.vibrate(8); show(b.dataset.view); }
    else { if (TB.shown !== TB.on) tbIcon(TB.on); tbSet(TB.on, true); }
  };
  items.addEventListener('pointerup', end); items.addEventListener('pointercancel', end);
  items.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { const b = e.target.closest('[data-view]'); if (b) { e.preventDefault(); show(b.dataset.view); } } });
  TB.W = 0;
}
function tbIcon(v) {
  const nav = $('tabbar'), src = nav.querySelector('.tb-items [data-view="' + v + '"] svg'), ico = nav.querySelector('.tb-ico');
  if (!src) return; TB.shown = v;
  ico.innerHTML = src.outerHTML; ico.classList.remove('pop'); void ico.offsetWidth; ico.classList.add('pop');
}
function tbCenter(v) {
  const nav = $('tabbar'), b = nav.querySelector('.tb-items [data-view="' + v + '"]');
  return b ? b.offsetLeft + nav.querySelector('.tb-items').offsetLeft + b.offsetWidth / 2 : TB.W / 2;
}
function tbSet(v, keepIcon) {
  const nav = $('tabbar'); if (nav.hidden || !nav.classList.contains('notch')) return;
  const first = !TB.W; TB.W = nav.offsetWidth; TB.H = nav.offsetHeight || 66;
  const changed = TB.on !== v; TB.on = v; nav.dataset.on = v;
  nav.querySelectorAll('.tb-items [data-view]').forEach(b => b.setAttribute('aria-selected', b.dataset.view === v));
  if (changed && !keepIcon && TB.shown !== v) tbIcon(v);
  TB.target = tbCenter(v);
  if (first || TB.still) { TB.x = TB.target; TB.v = 0; tbDraw(); } else kick();
}
function kick() { if (!TB.raf) { TB.last = performance.now(); TB.raf = requestAnimationFrame(tbStep); } }
function tbStep(now) {
  const dt = Math.min(.032, (now - TB.last) / 1000); TB.last = now;
  // a spring with a touch of bounce: stiff enough to feel quick, damped so it settles in about half a second
  const k = TB.drag ? 520 : 260, c = TB.drag ? 46 : 24;
  TB.v += (k * (TB.target - TB.x) - c * TB.v) * dt; TB.x += TB.v * dt;
  tbDraw();
  if (Math.abs(TB.target - TB.x) < .3 && Math.abs(TB.v) < 4 && !TB.drag) { TB.x = TB.target; TB.v = 0; tbDraw(); TB.raf = 0; return; }
  TB.raf = requestAnimationFrame(tbStep);
}
function tbPath(cx, W, H) {
  const r = 24, hw = 44, dep = 36, L = cx - hw, R = cx + hw;
  const left = L >= r ? 'M0 ' + r + ' A' + r + ' ' + r + ' 0 0 1 ' + r + ' 0 H' + L : 'M0 ' + r + ' Q0 0 ' + Math.max(L, .5) + ' 0';
  const right = R <= W - r ? 'H' + (W - r) + ' A' + r + ' ' + r + ' 0 0 1 ' + W + ' ' + r : 'Q' + W + ' 0 ' + W + ' ' + r;
  const dip = ' C' + (cx - 32) + ' 0 ' + (cx - 32) + ' ' + (dep * .42) + ' ' + (cx - 24) + ' ' + (dep * .7) +
    ' C' + (cx - 17) + ' ' + (dep - 2) + ' ' + (cx - 9) + ' ' + dep + ' ' + cx + ' ' + dep +
    ' C' + (cx + 9) + ' ' + dep + ' ' + (cx + 17) + ' ' + (dep - 2) + ' ' + (cx + 24) + ' ' + (dep * .7) +
    ' C' + (cx + 32) + ' ' + (dep * .42) + ' ' + (cx + 32) + ' 0 ' + R + ' 0 ';
  return left + dip + right + ' V' + (H - r) + ' A' + r + ' ' + r + ' 0 0 1 ' + (W - r) + ' ' + H + ' H' + r + ' A' + r + ' ' + r + ' 0 0 1 0 ' + (H - r) + ' Z';
}
function tbDraw() {
  const nav = $('tabbar'), W = TB.W, H = TB.H, d = tbPath(TB.x, W, H);
  nav.querySelector('.tb-bg').style.clipPath = "path('" + d + "')";
  nav.querySelectorAll('.tb-edge path, .tb-shadow path').forEach(p => p.setAttribute('d', d));
  const st = Math.min(.22, Math.abs(TB.v) / 2600);
  nav.querySelector('.tb-ball').style.transform = 'translate3d(' + (TB.x - 27) + 'px,0,0) scale(' + (1 + st) + ',' + (1 - st * .7) + ')';
}
addEventListener('resize', () => { if (TB.on) { TB.W = 0; tbSet(TB.on, true); } });
$('fPlayer').addEventListener('input', () => { clearTimeout(playTimer); playTimer = setTimeout(loadPlay, 350); });
['fPaid', 'fReason', 'fAEmail', 'fAPass'].forEach(id => { $(id).addEventListener('input', hints); $(id).addEventListener('change', hints); });
$('newForm').addEventListener('submit', submitForm);

// ---- login, password, 2FA ----
function showLogin(msg) {
  ME = null; META = null; REP = null;
  hideAll(); $('tabs').hidden = true; $('tabbar').hidden = true; $('userbox').hidden = true; $('pagehead').hidden = true; $('dataTag').hidden = true;
  document.body.classList.add('auth');
  $('view-login').hidden = false; $('lCodeRow').hidden = true; $('lCode').value = ''; $('lPass').value = '';
  $('lMsg').hidden = !msg; $('lMsg').textContent = msg || '';
  if (!matchMedia('(pointer: coarse)').matches) $('lEmail').focus();
}
function enter(me) {
  ME = me; hideAll();
  document.body.classList.toggle('auth', !!(ME.must_change_password || ME.needs_2fa_setup));
  $('userbox').hidden = false; $('userName').textContent = ME.name && !ME.name.includes('@') ? ME.name : ME.role_label;
  $('userRole').textContent = ME.name && !ME.name.includes('@') ? ME.role_label : ME.email;
  $('umEmail').textContent = ME.email; $('umRole').textContent = ME.role_label; umClose();
  $('tabs').hidden = true; $('tabbar').hidden = true; $('pagehead').hidden = true;
  if (ME.must_change_password) return showPassword(true);
  if (ME.needs_2fa_setup) return show2fa();
  $('tabs').hidden = false;
  views.forEach(t => $('tab-' + t).hidden = !ME.tabs.includes(t));
  buildTabbar();
  $('tabbar').hidden = ME.tabs.length < 2;
  syncSeg();
  $('analysis').open = !isPhone();
  show(ME.tabs[0]);
}
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('lMsg').hidden = true;
  try {
    const r = await post('/api/auth/login', {email: $('lEmail').value, password: $('lPass').value, code: $('lCode').value || null});
    if (r.status === 'code_required') { $('lCodeRow').hidden = false; $('lCode').focus(); return; }
    $('lPass').value = ''; $('lCode').value = '';
    enter(r.me);
  } catch (err) { $('lMsg').textContent = err.message; $('lMsg').hidden = false; $('lCode').value = ''; }
});
function showPassword(forced) {
  hideAll(); $('view-password').hidden = false; document.body.classList.add('auth');
  $('pwIntro').textContent = (forced ? 'Паролата ви е временна. Изберете своя. ' : '') + 'Поне 10 знака, с букви и цифри.';
  $('pCancel').hidden = forced; ['pCur', 'pNew', 'pNew2'].forEach(id => $(id).value = ''); $('pMsg').hidden = true; $('pCur').focus();
}
$('pwBtn').addEventListener('click', () => showPassword(false));
$('pCancel').addEventListener('click', () => { document.body.classList.remove('auth'); enter(ME); });
$('pwForm').addEventListener('submit', async e => {
  e.preventDefault();
  const m = $('pMsg');
  if ($('pNew').value !== $('pNew2').value) { m.className = 'msg bad'; m.textContent = 'Новите пароли не съвпадат.'; m.hidden = false; return; }
  try {
    await post('/api/auth/password', {current: $('pCur').value, new: $('pNew').value});
    enter(await api('/api/me'));
  } catch (err) { m.className = 'msg bad'; m.textContent = err.message; m.hidden = false; }
});
async function show2fa() {
  hideAll(); $('view-2fa').hidden = false; document.body.classList.add('auth'); $('tMsg').hidden = true; $('tCode').value = '';
  try {
    const r = await post('/api/auth/2fa/setup');
    $('tSecret').textContent = r.secret.match(/.{1,4}/g).join(' ');
    $('tUri').href = r.uri; $('tUri').textContent = 'Добави в приложението';
    $('tQr').innerHTML = r.qr_svg || '';
  } catch (err) { $('tMsg').textContent = err.message; $('tMsg').hidden = false; }
}
$('tForm').addEventListener('submit', async e => {
  e.preventDefault();
  try { await post('/api/auth/2fa/confirm', {code: $('tCode').value}); enter(await api('/api/me')); }
  catch (err) { $('tMsg').textContent = err.message; $('tMsg').hidden = false; }
});
$('logoutBtn').addEventListener('click', async () => { try { await post('/api/auth/logout'); } catch (e) {} showLogin('Излязохте от системата.'); });

// ---- users (owner, admin) ----
let USERS = null;
async function loadUsers() {
  try {
    await ensureMeta();
    USERS = await api('/api/users');
    const staffName = Object.fromEntries(USERS.staff.map(s => [s.id, s.full_name]));
    const roles = Object.entries(USERS.roles).filter(([k]) => ME.role === 'owner' || k !== 'owner');
    $('uRole').innerHTML = roles.map(([k, v]) => '<option value="' + k + '">' + esc(v) + '</option>').join('');
    $('uHall').innerHTML = '<option value="">Изберете зала</option>' + (META ? META.halls : []).map(h => '<option value="' + h.id + '">' + esc(h.name) + '</option>').join('');
    $('uHallRow').hidden = $('uRole').value !== 'cashier';
    $('uStaff').innerHTML = '<option value="">Без връзка</option>' + USERS.staff.map(s => '<option value="' + s.id + '">' + esc(s.full_name) + (s.hall_id ? ' (зала ' + s.hall_id + ')' : '') + '</option>').join('');
    $('usersTable').innerHTML = '<thead><tr><th>Имейл</th><th>Роля</th><th>Служител</th><th>Състояние</th><th>Последен вход</th><th></th></tr></thead><tbody>' +
      userGroups().map(([role, list]) => {
        const many = list.length > 3, open = !many || USERS_OPEN.has(role);
        return '<tr class="grp' + (open ? ' open' : '') + '"><td class="grp-h" colspan="6"><button type="button" data-grp="' + role + '" aria-expanded="' + open + '"' + (many ? '' : ' disabled') + '>' +
          esc(USERS.roles[role] ? ROLE_PLURAL[role] || USERS.roles[role] : role) + '<b>' + list.length + '</b>' + (many ? '<span class="ar"></span>' : '') + '</button></td></tr>' +
          list.map(u => userRow(u, open)).join('');
      }).join('') + '</tbody>';
  } catch (err) { $('uOut').className = 'msg bad'; $('uOut').textContent = err.message; $('uOut').hidden = false; }
}
// People grouped by role, owners first; a group of more than three is folded until opened.
const ROLE_ORDER = ['owner', 'admin', 'auditor', 'manager', 'cashier'];
const ROLE_PLURAL = {owner: 'Собственици', admin: 'Администратори', auditor: 'Одитори', manager: 'Управители', cashier: 'Касиери'};
const USERS_OPEN = new Set();
function userGroups() {
  const by = {}; USERS.users.forEach(u => (by[u.role] = by[u.role] || []).push(u));
  return Object.keys(by).sort((a, b) => (ROLE_ORDER.indexOf(a) + 99) % 99 - (ROLE_ORDER.indexOf(b) + 99) % 99).map(r => [r, by[r]]);
}
function userRow(u, open) {
        const state = !u.active ? '<span class="pill neutral">Деактивиран</span>' : u.locked ? '<span class="pill bad">Заключен</span>' : u.must_change_password ? '<span class="pill warn">Временна парола</span>' : '<span class="pill ok">Активен</span>';
        const editable = ME.role === 'owner' || u.role !== 'owner';
        const self = u.id === ME.id;
        return '<tr data-uid="' + u.id + '" data-role="' + u.role + '"' + (open ? '' : ' hidden') + '><td class="c-head">' + esc(u.email) + '</td><td data-l="Роля">' + esc(USERS.roles[u.role]) + '</td><td data-l="Служител">' + esc(u.full_name || (u.hall_id ? 'Зала ' + u.hall_id : '–')) + '</td><td data-l="Състояние"><span>' + state + (u.has_2fa ? ' <span class="pill neutral">2FA</span>' : '') + '</span></td><td data-l="Последен вход">' + (u.last_login ? dt(u.last_login) : '–') + '</td><td class="c-btns">' +
          (editable ? '<button type="button" class="btn small" data-act="reset-password">Нова парола</button> ' +
            (u.has_2fa ? '<button type="button" class="btn small" data-act="reset-2fa">Нулирай 2FA</button> ' : '') +
            (self ? '' : '<button type="button" class="btn small" data-act="toggle">' + (u.active ? 'Деактивирай' : 'Активирай') + '</button>') : '') + '</td></tr>';
}
function tempOut(email, temp) {
  $('uOut').className = 'msg ok';
  $('uOut').innerHTML = 'Еднократна парола за ' + esc(email) + ': <span class="temp">' + esc(temp) + '</span><br>Покажете я само веднъж и лично. Тя няма да се покаже отново.';
  $('uOut').hidden = false;
}
$('usersTable').addEventListener('click', e => {
  const g = e.target.closest('[data-grp]'); if (!g) return;
  const role = g.dataset.grp, open = !USERS_OPEN.has(role);
  open ? USERS_OPEN.add(role) : USERS_OPEN.delete(role);
  g.setAttribute('aria-expanded', open); g.closest('tr').classList.toggle('open', open);
  $('usersTable').querySelectorAll('tr[data-role="' + role + '"]').forEach(r => r.hidden = !open);
});
$('usersTable').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = +b.closest('[data-uid]').dataset.uid, u = USERS.users.find(x => x.id === id);
  try {
    if (b.dataset.act === 'reset-password') tempOut(u.email, (await post('/api/users/' + id + '/reset-password')).temp_password);
    else if (b.dataset.act === 'reset-2fa') await post('/api/users/' + id + '/reset-2fa');
    else await post('/api/users/' + id, {active: !u.active});
    await loadUsers();
  } catch (err) { $('uOut').className = 'msg bad'; $('uOut').textContent = err.message; $('uOut').hidden = false; }
});
$('uRole').addEventListener('change', () => { $('uHallRow').hidden = $('uRole').value !== 'cashier'; });
$('uForm').addEventListener('submit', async e => {
  e.preventDefault(); $('uMsg').hidden = true;
  try {
    const email = $('uEmail').value;
    const r = await post('/api/users', {email, role: $('uRole').value, staff_id: $('uStaff').value ? +$('uStaff').value : null,
      hall_id: $('uHall').value ? +$('uHall').value : null});
    $('uEmail').value = ''; tempOut(email, r.temp_password); await loadUsers();
  } catch (err) { $('uMsg').textContent = err.message; $('uMsg').hidden = false; }
});

// ---- Spider machine reports (owner, auditor) ----
// The owner loads Spider's "Accounting Extended" export; it is read on this device by spider.js and kept here.
// The screen says why the hall's result is what it is, checks bonus tickets against the app, and lists the machines.
let MREPS = [], MREP = null, MSORT = 'result', MPENDING = null;
const TAGS = {loss: ['На загуба', 'bad'], loss_jp: ['Загуба от джакпот', 'neutral'], tickets: ['Много тикети', 'warn']};
const pct1 = v => (Math.round(v * 1000) / 10).toLocaleString('bg-BG') + '%';
const signEur = c => (c > 0 ? '+' : c < 0 ? '−' : '') + eur(Math.abs(c));
const period = r => r.from && r.to ? dmy(r.from) + ' – ' + dmy(r.to) : 'период без дати';
function mMsg(cls, text) { if (!text) { $('mMsg').hidden = true; return; } showMsg($('mMsg'), cls, text); }

async function loadMachines(id) {
  mMsg();
  $('mImportBtn').hidden = ME.role !== 'owner';
  try {
    await ensureMeta();
    MREPS = (await api('/api/machines')).reports;
    const pick = id || (MREP && MREPS.some(r => r.id === MREP.id) ? MREP.id : null) || (MREPS[0] && MREPS[0].id);
    $('mSel').innerHTML = MREPS.map(r => '<option value="' + esc(r.id) + '">' + esc(hallName(r.hall)) + ', ' + period(r) + (r.sample ? ' (пример)' : '') + '</option>').join('');
    $('mSel').hidden = MREPS.length < 2;
    $('mBody').hidden = !pick;
    if (!pick) { $('mSub').textContent = 'Още няма зареден отчет.'; return; }
    $('mSel').value = pick;
    MREP = Object.assign(await api('/api/machines/' + encodeURIComponent(pick)), {a: null});
    MREP.a = Spider.analyse(MREP);
    renderMachines();
  } catch (e) { mMsg('bad', e.message); }
}

function renderMachines() {
  const r = MREP, t = r.a.totals;
  $('mSub').innerHTML = esc(hallName(r.hall)) + ', ' + period(r) + ', ' + r.machines.length + ' машини' + (r.sample ? ' <span class="pill neutral">примерни данни</span>' : '');
  $('mDelete').hidden = r.sample || ME.role !== 'owner';
  // the result, big
  $('mHero').innerHTML = '<div class="lbl">Резултат на залата от машините</div>' +
    '<div class="big ' + (t.result >= 0 ? 'zero' : '') + '" id="mBig">' + eur(t.result) + '</div>' +
    '<p class="note">Вкарани <b>' + eur(t.total_in) + '</b>, изплатени ' + eur(t.total_out) + '. Изиграни ' + eur(t.played) + ' на ' + nf.format(t.games) + ' игри.</p>' +
    '<div class="mkv"><div><span>Машини на загуба</span><b>' + t.losing + ' от ' + r.machines.length + '</b></div><div><span>Тикети в машините</span><b>' + eur(t.ticket_in) + '</b></div></div>';
  countUp($('mBig'), t.result);
  // why: expected by the machines' settings, minus jackpots, plus or minus luck
  const steps = [['Очаквано по настройките на машините', t.expected, 'exp'], ['Джакпоти (мистъри и прогресивни)', -t.jackpots, 'jp'],
    ['Късмет и други разлики', t.other, t.other >= 0 ? 'up' : 'dn'], ['Реален резултат', t.result, 'res']];
  const max = Math.max(...steps.map(s => Math.abs(s[1])), 1), jpShare = t.expected > 0 ? t.jackpots / t.expected : 0;
  $('mWhy').innerHTML = '<div class="card-h"><div><h2>Защо резултатът е такъв</h2><p class="sub">' +
    (t.jackpots && jpShare > .25 ? 'Джакпотите са взели <b>' + pct(jpShare) + '</b> от очаквания резултат.' : 'Машините работят близо до настройките си.') + '</p></div></div>' +
    '<div class="why">' + steps.map(s => '<div class="why-r ' + s[2] + '"><span>' + s[0] + '</span><b>' + (s[2] === 'exp' || s[2] === 'res' ? eur(s[1]) : signEur(s[1])) + '</b>' +
      '<i style="width:' + (Math.abs(s[1]) / max * 100).toFixed(1) + '%"></i></div>').join('') + '</div>' +
    '<p class="sub small">Очакваното е изиграното по процента, който машината задържа по настройка (' + pct1(1 - (t.played ? (t.played - t.expected) / t.played : 0)) + ' средно).</p>';
  renderTickets();
  renderMachineTable();
}

function renderTickets() {
  const r = MREP, t = r.a.totals, rec = r.recorded || {paid_cents: 0, n: 0, days: 0};
  const diff = t.ticket_in - rec.paid_cents, tol = Math.max(5000, t.ticket_in * .03);
  const resShare = t.result > 0 ? t.ticket_in / t.result : 0;
  const top = r.a.rows.filter(m => m.ticket_in > 0).sort((x, y) => y.share - x.share).slice(0, 3);
  let state, head, text;
  if (!rec.days || !rec.n) {
    state = 'neutral'; head = 'Няма записани бонуси за този период';
    text = 'В машините са влезли тикети за <b>' + eur(t.ticket_in) + '</b>' + (resShare ? ', равно на <b>' + pct(resShare) + '</b> от резултата' : '') + '. Когато всеки тикет се записва в приложението, тук ще се вижда колко от тях са дадени без запис.';
  } else if (diff > tol) {
    state = 'bad'; head = eur(diff) + ' в тикети без запис в приложението';
    text = 'В машините са влезли тикети за <b>' + eur(t.ticket_in) + '</b>, а в приложението са записани бонуси за <b>' + eur(rec.paid_cents) + '</b> (' + rec.n + ' броя).';
  } else if (diff < -tol) {
    state = 'warn'; head = 'Записани са повече бонуси, отколкото тикети в машините';
    text = 'Разлика ' + eur(-diff) + '. Част от тикетите може още да не са използвани или са използвани в друга зала.';
  } else {
    state = 'ok'; head = 'Тикетите съвпадат със записаните бонуси';
    text = 'В машините ' + eur(t.ticket_in) + ', в приложението ' + eur(rec.paid_cents) + ' (' + rec.n + ' бонуса).';
  }
  $('mTickets').className = 'glass card mtix ' + state;
  $('mTickets').innerHTML = '<div class="card-h"><div><h2>Бонус тикети</h2><p class="sub">Тикетите, влезли в машините по Spider, срещу бонусите, записани в приложението.</p></div></div>' +
    '<div class="tix"><div class="tix-n"><span>Spider</span><b>' + eur(t.ticket_in) + '</b></div><div class="tix-n"><span>Приложението</span><b>' + (rec.n ? eur(rec.paid_cents) : '–') + '</b></div>' +
    '<div class="tix-n d"><span>Разлика</span><b>' + (rec.n ? signEur(diff) : '–') + '</b></div></div>' +
    '<p class="msg ' + (state === 'neutral' ? 'warn' : state) + '"><b>' + head + '.</b> ' + text + '</p>' +
    (top.length ? '<p class="sub small">Най-голям дял тикети: ' + top.map(m => 'машина ' + esc(m.no) + ' (' + pct(m.share) + ')').join(', ') + '. Средно за залата ' + pct(t.ticket_share) + '.</p>' : '') +
    '<p class="sub small">Приема се, че всички тикети в машините са бонуси. Ако касата продава тикети срещу пари, разликата е по-малка.</p>';
}

function renderMachineTable() {
  const rows = MREP.a.rows.slice().sort((x, y) => MSORT === 'no' ? (+x.no || 0) - (+y.no || 0) : MSORT === 'tickets' ? y.share - x.share : x.result - y.result);
  const t = MREP.a.totals;
  $('mSort').querySelectorAll('[data-sort]').forEach(b => b.setAttribute('aria-pressed', b.dataset.sort === MSORT));
  $('mListSub').textContent = t.losing ? t.losing + ' на загуба, общо ' + eur(-t.losing_cents) + '. Загубата от джакпот е нормална.' : 'Всички машини са на плюс.';
  $('mTable').innerHTML = '<thead><tr><th>Машина</th><th class="num">Вкарани</th><th class="num">Резултат</th><th class="num">Върнато от залозите</th><th class="num">Джакпоти</th><th class="num">Тикети</th><th>Бележка</th></tr></thead><tbody>' +
    rows.map(m => '<tr><td class="c-head"><b>№ ' + esc(m.no) + '</b> <span class="sub">' + esc(m.game) + '</span></td>' +
      '<td class="c-mob">върнато ' + (m.played ? pct1(m.won / m.played) : '–') + ' при ' + pct1(m.rtp_th / 100) + (m.jackpots ? ' · джакпоти ' + shortEur(m.jackpots) : '') + (m.ticket_in ? ' · тикети ' + pct(m.share) : '') + '</td>' +
      '<td class="num m-hide" data-l="Вкарани">' + eur(m.total_in) + '</td>' +
      '<td class="num res mres' + (m.result < 0 ? ' neg' : '') + '">' + eur(m.result) + '</td>' +
      '<td class="num m-hide' + (m.played && m.won / m.played * 100 > m.rtp_th + 3 ? ' pos' : '') + '" data-l="Върнато от залозите">' + (m.played ? pct1(m.won / m.played) : '–') + ' <span class="sub">при ' + pct1(m.rtp_th / 100) + '</span></td>' +
      '<td class="num m-hide" data-l="Джакпоти">' + (m.jackpots ? eur(m.jackpots) : '–') + '</td>' +
      '<td class="num m-hide' + (m.tags.includes('tickets') ? ' pos' : '') + '" data-l="Тикети">' + (m.ticket_in ? eur(m.ticket_in) + ' <span class="sub">' + pct(m.share) + '</span>' : '–') + '</td>' +
      '<td class="c-st mtags">' + m.tags.map(k => '<span class="pill ' + TAGS[k][1] + '">' + TAGS[k][0] + '</span>').join(' ') + '</td></tr>').join('') + '</tbody>';
}

$('mSort').addEventListener('click', e => { const b = e.target.closest('[data-sort]'); if (b && MREP) { MSORT = b.dataset.sort; renderMachineTable(); } });
$('mSel').addEventListener('change', () => loadMachines($('mSel').value));
$('mFile').addEventListener('change', async () => {
  const f = $('mFile').files[0]; $('mFile').value = '';
  if (!f) return;
  mMsg(); $('mImport').hidden = true; MPENDING = null;
  try {
    const rep = await Spider.readSpiderFile(await f.arrayBuffer());
    const a = Spider.analyse(rep);
    MPENDING = Object.assign(rep, {file: f.name});
    $('mImport').hidden = false;
    $('mImport').innerHTML = '<h3>Нов отчет</h3><p class="sub">' + esc(f.name) + ': ' + period(rep) + ', ' + rep.machines.length + ' машини, резултат ' + eur(a.totals.result) + '.</p>' +
      '<div class="row"><label for="mHall">Зала<select id="mHall"><option value="">Изберете зала</option>' + META.halls.map(h => '<option value="' + h.id + '">' + esc(h.name) + '</option>').join('') + '</select></label>' +
      '<button type="button" class="btn primary small" id="mSave">Запази</button><button type="button" class="btn ghost small" id="mCancel">Отказ</button></div>' +
      '<p class="sub small">Отчетът от Spider не казва коя зала е. Изберете я веднъж.</p>';
    $('mHall').focus();
  } catch (e) { mMsg('bad', e.message || 'Файлът не може да се прочете.'); }
});
$('mImport').addEventListener('click', async e => {
  if (e.target.closest('#mCancel')) { $('mImport').hidden = true; MPENDING = null; return; }
  if (!e.target.closest('#mSave') || !MPENDING) return;
  const hall = +$('mHall').value;
  if (!hall) { mMsg('bad', 'Изберете залата, от която е отчетът.'); return; }
  try {
    const saved = await post('/api/machines', Object.assign({hall}, MPENDING));
    $('mImport').hidden = true; MPENDING = null;
    await loadMachines(saved.id);
    mMsg('ok', 'Отчетът е зареден и е запазен само на това устройство.');
  } catch (err) { mMsg('bad', err.message); }
});
$('mDelete').addEventListener('click', async () => {
  if (!MREP || MREP.sample || !confirm('Да изтрия ли този отчет от устройството?')) return;
  try { await post('/api/machines/' + encodeURIComponent(MREP.id) + '/delete'); MREP = null; await loadMachines(); mMsg('ok', 'Отчетът е изтрит.'); }
  catch (e) { mMsg('bad', e.message); }
});

// ---- cash desk (cashier) ----
let PAYING = null;
function payCard(b, justPaid) {
  const paid = !!b.paid_at;
  $('payCard').hidden = false;
  $('payCard').className = 'paycard' + (paid ? ' done' : '');
  $('payCard').innerHTML =
    '<div class="pc-top"><span class="pc-ref">' + esc(b.ref) + '</span>' + (paid ? '<span class="pill ok">Тикетът е издаден</span>' : '<span class="pill warn">Чака тикет</span>') + '</div>' +
    '<div class="pc-amt">' + eur(b.amount_cents) + '</div>' +
    '<dl class="kv"><dt>Играч</dt><dd>№ ' + b.player_no + (b.player_last_name ? ', ' + esc(b.player_last_name) : '') + '</dd>' +
    '<dt>Одобрил</dt><dd>' + esc(b.manager) + ', ' + dt(b.given_at) + '</dd>' +
    (paid ? '<dt>Тикет</dt><dd>' + (b.ticket_no ? '№ ' + esc(b.ticket_no) + ', ' : '') + dt(b.paid_at) + (b.paid_by ? ' от ' + esc(b.paid_by) : '') + '</dd>' : '') + '</dl>' +
    (paid ? '<p class="msg ' + (justPaid ? 'ok">Готово. Дайте на играча тикета за точно ' + eur(b.amount_cents) + '.' : 'warn">За този бонус вече е издаден тикет. Не издавайте втори.') + '</p>'
      : '<label class="tkt" for="payTicket">Номер на тикета от Spider<input id="payTicket" inputmode="numeric" autocomplete="off" placeholder="напр. 004512"></label>' +
        '<button type="button" class="btn primary wide" id="payGo">✓ Тикетът е издаден: ' + eur(b.amount_cents) + '</button>' +
        '<p class="sub small">Отпечатайте тикета в Spider за точно тази сума, въведете номера му и натиснете. Сумата не може да се променя.</p>');
  PAYING = b;
}
async function payLookup(ref) {
  $('payMsg').hidden = true; $('payCard').hidden = true; PAYING = null;
  if (!ref.trim()) return;
  try { payCard(await api('/api/pay/lookup?ref=' + encodeURIComponent(ref.trim()))); }
  catch (e) { $('payMsg').textContent = e.message; $('payMsg').hidden = false; }
}
async function loadPayToday() {
  try {
    const r = await api('/api/pay/today');
    $('paySum').textContent = r.bonuses.length ? (r.unpaid ? r.unpaid + ' ' + (r.unpaid === 1 ? 'чака' : 'чакат') + ' тикет. ' : 'За всички има издаден тикет. ') + 'Тикети днес за ' + eur(r.paid_cents) : 'Днес още няма бонуси в залата.';
    $('payTable').innerHTML = r.bonuses.length
      ? '<thead><tr><th>Кога</th><th>Номер и играч</th><th>Управител</th><th class="num">Сума</th><th>Каса</th></tr></thead><tbody>' +
        r.bonuses.map(b => '<tr class="click" tabindex="0" data-ref="' + esc(b.ref) + '"><td class="c-when when">' + dt(b.given_at).slice(6) + ', ' + esc(b.manager) + '</td>' +
          '<td class="c-who"><span class="who-m">' + esc(b.ref) + '</span><span class="who-s">играч ' + b.player_no + '</span></td><td class="c-hide">' + esc(b.manager) + '</td>' +
          '<td class="num c-amt">' + eur(b.amount_cents) + '</td><td class="c-st">' + (b.paid_at ? '<span class="pill ok">Тикет ' + (b.ticket_no ? '№ ' + esc(b.ticket_no) + ', ' : '') + dt(b.paid_at).slice(6) + '</span>' : '<span class="pill warn">Чака</span>') + '</td></tr>').join('') + '</tbody>'
      : '<tbody><tr><td class="empty">Когато управител запише бонус, той ще се появи тук.</td></tr></tbody>';
  } catch (e) { $('paySum').textContent = e.message; }
}
$('payForm').addEventListener('submit', e => { e.preventDefault(); payLookup($('payRef').value); });
$('payReload').addEventListener('click', loadPayToday);
$('payTable').addEventListener('click', e => { const t = e.target.closest('[data-ref]'); if (t) { $('payRef').value = t.dataset.ref; payLookup(t.dataset.ref); window.scrollTo({top: 0, behavior: 'smooth'}); } });
$('payTable').addEventListener('keydown', e => { if (e.key === 'Enter') { const t = e.target.closest('[data-ref]'); if (t) { $('payRef').value = t.dataset.ref; payLookup(t.dataset.ref); } } });
$('payCard').addEventListener('click', async e => {
  if (!e.target.closest('#payGo') || !PAYING) return;
  const b = PAYING;
  const ticket = $('payTicket').value.trim();
  if (!/^[0-9A-Za-z-]{3,30}$/.test(ticket)) { $('payMsg').textContent = 'Въведете номера на тикета, отпечатан от Spider.'; $('payMsg').hidden = false; $('payTicket').focus(); return; }
  $('payMsg').hidden = true;
  if (!confirm('Тикет № ' + ticket + ' за ' + eur(b.amount_cents) + ' на играч № ' + b.player_no + '?')) return;
  $('payGo').disabled = true;
  try { payCard(await post('/api/pay', {ref: b.ref, ticket_no: ticket}), true); loadPayToday(); }
  catch (err) { $('payMsg').textContent = err.message; $('payMsg').hidden = false; payLookup(b.ref); }
});

// ---- audit log (owner) ----
const ACTIONS = {
  login: 'Вход', logout: 'Изход', login_failed: 'Грешна парола', login_failed_code: 'Грешен код',
  bonus_created: 'Нов бонус', bonus_paid: 'Изплатен на касата', signals_reviewed: 'Решение по бонус', signal_reviewed: 'Решение по отклонение',
  recompute: 'Преизчисляване', export: 'Експорт в Excel', rule_changed: 'Промяна на правилото',
  settings_changed: 'Промяна на известията', user_created: 'Нов потребител', user_updated: 'Промяна на потребител',
  password_reset: 'Нова парола от администратор', password_changed: 'Смяна на парола', '2fa_enabled': '2FA включен',
  '2fa_reset': '2FA нулиран', import_pilot: 'Внос от пилотния файл', import_sessions: 'Внос на игра', seed: 'Примерни данни',
};
let AUDIT_PAGE = 1, AUDIT_TOTAL = 0;
function brief(o) {
  if (!o) return '';
  return Object.entries(o).filter(([k, v]) => v !== null && v !== '' && typeof v !== 'object')
    .slice(0, 6).map(([k, v]) => k + ': ' + v).join(', ');
}
async function loadAudit(page) {
  const q = new URLSearchParams({page});
  if ($('aFrom').value) q.set('from', $('aFrom').value);
  if ($('aTo').value) q.set('to', $('aTo').value);
  if ($('aActor').value.trim()) q.set('actor', $('aActor').value.trim());
  if ($('aAction').value) q.set('action', $('aAction').value);
  try {
    const r = await api('/api/audit?' + q);
    AUDIT_PAGE = r.page; AUDIT_TOTAL = r.total;
    $('aFrom').value = r.from; $('aTo').value = r.to;
    const keep = $('aAction').value;
    $('aAction').innerHTML = '<option value="">Всички</option>' + r.actions.map(a => '<option value="' + esc(a) + '">' + esc(ACTIONS[a] || a) + '</option>').join('');
    $('aAction').value = keep;
    $('aTable').innerHTML = '<thead><tr><th>Кога</th><th>Действие и потребител</th><th>Обект</th><th>Подробности</th></tr></thead><tbody>' +
      r.rows.map(x => '<tr><td class="c-when when">' + dt(x.at) + '</td><td class="c-who"><span class="who-m">' + esc(ACTIONS[x.action] || x.action) + '</span><span class="who-s">' + esc(x.actor) + '</span></td><td class="c-kinds">' + esc(x.object || '') + '</td><td class="detail c-kinds">' + esc(brief(x.new)) + '</td></tr>').join('') + '</tbody>';
    const first = (r.page - 1) * 100 + 1, last = Math.min(r.page * 100, r.total);
    $('aInfo').textContent = r.total ? first + '–' + last + ' от ' + r.total : 'Няма записи за тези филтри.';
    $('aPrev').disabled = r.page <= 1; $('aNext').disabled = last >= r.total;
  } catch (e) { $('aInfo').textContent = e.message; }
}
$('aForm').addEventListener('submit', e => { e.preventDefault(); loadAudit(1); });
$('aPrev').addEventListener('click', () => loadAudit(AUDIT_PAGE - 1));
$('aNext').addEventListener('click', () => loadAudit(AUDIT_PAGE + 1));

// ---- settings (owner): rule versions and alerts ----
const NSTATUS = {sent: ['Изпратено', 'ok'], pending: ['Чака', 'neutral'], failed: ['Грешка', 'bad'], not_configured: ['Не е настроено', 'warn']};
const NKIND = {alert: 'Сигнал', weekly: 'Седмичен отчет', test: 'Проба'};
function showMsg(el, cls, text) { el.className = 'msg ' + cls; el.textContent = text; el.hidden = false; }
async function loadSettings() {
  try {
    const [rv, st] = await Promise.all([api('/api/rules'), api('/api/settings')]);
    const cur = rv.find(r => !r.valid_to) || rv[0];
    if (cur) { $('rRate').value = +(cur.rate * 100).toFixed(2); $('rCap').value = cur.cap_cents / 100; $('rSecond').value = cur.second_approval_cents / 100; }
    $('rTable').innerHTML = '<thead><tr><th>От</th><th>До</th><th class="num">%</th><th class="num">Макс.</th><th class="num">Праг</th><th class="num">Бонуси</th><th>Причина</th></tr></thead><tbody>' +
      rv.map(r => '<tr><td>' + (+r.valid_from.slice(0, 4) < 2010 ? 'От началото' : dtYear(r.valid_from)) + '</td><td>' + (r.valid_to ? dtYear(r.valid_to) : '<span class="pill ok">Текущо</span>') + '</td><td class="num">' + +(r.rate * 100).toFixed(2) + '</td><td class="num">' + eur(r.cap_cents) + '</td><td class="num">' + eur(r.second_approval_cents) + '</td><td class="num">' + r.bonuses + '</td><td>' + esc(r.note || (+r.valid_from.slice(0, 4) < 2010 ? 'Първоначално правило' : '')) + (r.created_by ? ' <span class="sub">' + esc(r.created_by) + '</span>' : '') + '</td></tr>').join('') + '</tbody>';
    const s = st.settings;
    $('nEmails').value = s.alert_emails.join('\n');
    $('nMin').value = s.alert_min_eur;
    $('nWeekly').checked = !!s.weekly_report;
    $('nKinds').innerHTML = Object.entries(st.kinds).map(([k, v]) => '<label class="check"><input type="checkbox" value="' + k + '"' + (s.alert_kinds.includes(k) ? ' checked' : '') + '> ' + esc(v) + '</label>').join('');
    const ch = [st.smtp ? 'имейл' : null, st.webhook ? 'уебхук (Viber / Telegram)' : null].filter(Boolean);
    $('nStatus').textContent = ch.length ? 'Изпращане чрез: ' + ch.join(' и ') + '.' : 'Пощенският сървър още не е настроен (SMTP_HOST в настройките на сървъра). Известията се пазят и ще тръгнат, когато бъде настроен.';
    $('nTable').innerHTML = '<thead><tr><th>Кога</th><th>Вид</th><th>Тема</th><th>Състояние</th></tr></thead><tbody>' +
      (st.recent.length ? st.recent.map(n => '<tr><td>' + dt(n.created_at) + '</td><td>' + (NKIND[n.kind] || n.kind) + '</td><td>' + esc(n.subject) + '</td><td><span class="pill ' + NSTATUS[n.status][1] + '"' + (n.error ? ' title="' + esc(n.error) + '"' : '') + '>' + NSTATUS[n.status][0] + '</span></td></tr>').join('')
        : '<tr><td colspan="4" class="sub">Още няма известия.</td></tr>') + '</tbody>';
  } catch (e) { showMsg($('nMsg'), 'bad', e.message); }
}
$('rForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await post('/api/rules', {rate_percent: parseFloat($('rRate').value), cap_eur: parseFloat($('rCap').value),
      second_approval_eur: parseFloat($('rSecond').value), note: $('rNote').value});
    $('rNote').value = ''; META = null; REP = null;
    showMsg($('rMsg'), 'ok', 'Новото правило важи от този момент.'); loadSettings();
  } catch (err) { showMsg($('rMsg'), 'bad', err.message); }
});
$('nForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await post('/api/settings', {alert_emails: $('nEmails').value.split(/[\n,;]+/).map(x => x.trim()).filter(Boolean),
      alert_min_eur: parseFloat($('nMin').value) || 0, weekly_report: $('nWeekly').checked,
      alert_kinds: [...$('nKinds').querySelectorAll('input:checked')].map(i => i.value)});
    showMsg($('nMsg'), 'ok', 'Запазено.'); loadSettings();
  } catch (err) { showMsg($('nMsg'), 'bad', err.message); }
});
$('nTest').addEventListener('click', async () => {
  try {
    const r = await post('/api/settings/test-alert');
    showMsg($('nMsg'), r.status === 'sent' ? 'ok' : 'warn', r.status === 'sent' ? 'Пробното известие е изпратено.' : r.status === 'failed' ? 'Грешка при изпращане: ' + (r.error || '') : 'Известието е запазено, но пощенският сървър още не е настроен.');
    loadSettings();
  } catch (err) { showMsg($('nMsg'), 'bad', err.message); }
});

// ---- start ----
(async () => { try { enter(await api('/api/me')); } catch (e) { showLogin(); } })();
})();
