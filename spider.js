// Reads an EGT Spider "Accounting Extended" export (.xlsx) entirely in the browser.
// The file never leaves the device: it is unzipped and parsed here, and only the per-machine figures are kept.
(function (root) {
'use strict';

// ---- a small .xlsx reader: zip central directory + deflate, shared strings, the first sheet ----
async function inflate(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

async function unzip(buf) {
  const b = new Uint8Array(buf), v = new DataView(buf instanceof ArrayBuffer ? buf : b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Файлът не е Excel (.xlsx).');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const files = {}, dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('Повреден Excel файл.');
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
    const off = v.getUint32(p + 42, true), name = dec.decode(b.subarray(p + 46, p + 46 + nl));
    files[name] = {method, size, off};
    p += 46 + nl + xl + cl;
  }
  const read = async name => {
    const f = files[name]; if (!f) return null;
    const start = f.off + 30 + v.getUint16(f.off + 26, true) + v.getUint16(f.off + 28, true);
    const data = b.subarray(start, start + f.size);
    return dec.decode(f.method === 0 ? data : await inflate(data));
  };
  return {names: Object.keys(files), read};
}

const unesc = s => s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (m, e) =>
  e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : e === 'amp' ? '&' :
  String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
const texts = xml => (xml.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g) || []).map(t => unesc(t.replace(/<\/?t[^>]*>/g, ''))).join('');
const colIndex = ref => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

// Returns the first sheet as an array of rows, each an array of strings.
async function readXlsx(buf) {
  const z = await unzip(buf);
  const ssXml = await z.read('xl/sharedStrings.xml');
  const shared = ssXml ? (ssXml.match(/<si>[\s\S]*?<\/si>/g) || []).map(texts) : [];
  const sheetName = z.names.filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0];
  if (!sheetName) throw new Error('В файла няма лист с данни.');
  const xml = await z.read(sheetName), rows = [];
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1], inner = cm[2] || '', ref = (attrs.match(/\br="([A-Z]+\d+)"/) || [])[1];
      const type = (attrs.match(/\bt="([^"]+)"/) || [])[1], vm = inner.match(/<v>([\s\S]*?)<\/v>/);
      let val = '';
      if (type === 's') val = vm ? shared[+vm[1]] || '' : '';
      else if (type === 'inlineStr') val = texts(inner);
      else val = vm ? unesc(vm[1]) : '';
      row[ref ? colIndex(ref) : row.length] = val;
    }
    rows.push(Array.from(row, x => x ?? ''));
  }
  return rows;
}

// ---- the Spider report itself ----
const COLS = {
  name: 'Machine Name', no: 'Machine Number', bill_in: 'Bill In [I]', keyed_in: 'Cashless In [I]', ticket_in: 'Ticket In [I]',
  total_in: 'Total In [I]', attendant_out: 'Attendant Out [I]', ticket_out: 'Ticket Out [I]', total_out: 'Total Out [I]',
  played: 'Total Played [I]', won: 'Total Won [I]', games: 'Total Games Played [I]', rtp_th: 'RTP %',
  mjp: 'MJP [F]', result: 'In-Out [F]', prog: 'Winnings From Progressives [I]',
};
const MONEY = ['bill_in', 'keyed_in', 'ticket_in', 'total_in', 'attendant_out', 'ticket_out', 'total_out', 'played', 'won', 'mjp', 'result', 'prog'];
const num = s => { const n = parseFloat(String(s).replace(/\[.*?\]/g, '').replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
const cents = s => Math.round(num(s) * 100);
const isoDay = (d, m, y) => y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');

function parseAccounting(rows) {
  const hi = rows.findIndex(r => r.includes(COLS.name) && r.includes(COLS.total_in));
  if (hi < 0) throw new Error('Това не прилича на отчет „Accounting Extended“ от Spider: няма колони „Machine Name“ и „Total In“.');
  const head = rows[hi], at = {};
  for (const k in COLS) at[k] = head.indexOf(COLS[k]);
  const missing = ['name', 'total_in', 'total_out', 'played', 'won'].filter(k => at[k] < 0);
  if (missing.length) throw new Error('В отчета липсват колони: ' + missing.map(k => COLS[k]).join(', ') + '.');
  const top = rows.slice(0, hi).flat().join(' ');
  const dm = top.match(/Date:\s*(\d{1,2})\.(\d{1,2})\.(\d{4})[^\d-]*[\d:]*\s*-\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  const cur = (top.match(/Currency:\s*([A-Z]{3})/) || [])[1] || 'EUR';
  const machines = [];
  for (const r of rows.slice(hi + 1)) {
    const name = String(r[at.name] || '').trim();
    if (!name || /^grand total/i.test(name)) continue;
    const parts = name.split('\\'), m = {name, maker: parts[0] || '', family: parts[1] || '', game: parts[2] || name,
      no: String(at.no >= 0 ? r[at.no] : parts[3] || machines.length + 1).trim()};
    for (const k of MONEY) m[k] = at[k] >= 0 ? cents(r[at[k]]) : 0;
    m.games = at.games >= 0 ? Math.round(num(r[at.games])) : 0;
    m.rtp_th = at.rtp_th >= 0 ? num(r[at.rtp_th]) : 0;
    // "Real RTP [F]" in Spider counts the machine's whole life; for the chosen period it is won / played.
    m.rtp_real = m.played ? m.won / m.played * 100 : 0;
    if (at.result < 0) m.result = m.total_in - m.total_out;
    machines.push(m);
  }
  if (!machines.length) throw new Error('В отчета няма редове за машини.');
  // The report's own day boundary is early morning (e.g. 06:54), so "1.12 06:54" closes the last day of November.
  let from = null, to = null;
  if (dm) {
    from = isoDay(dm[1], dm[2], dm[3]);
    const end = new Date(Date.UTC(+dm[6], +dm[5] - 1, +dm[4]));
    if (end > Date.UTC(+dm[3], +dm[2] - 1, +dm[1])) end.setUTCDate(end.getUTCDate() - 1);
    to = end.toISOString().slice(0, 10);
  }
  return {from, to, currency: cur, machines};
}

async function readSpiderFile(buf) { return parseAccounting(await readXlsx(buf)); }

// ---- what the owner reads from it ----
// Expected result = what the machines' own settings (RTP) say they keep from the money played.
function analyse(rep) {
  const ms = rep.machines, sum = k => ms.reduce((s, m) => s + (m[k] || 0), 0);
  const t = {};
  MONEY.forEach(k => t[k] = sum(k)); t.games = sum('games');
  t.jackpots = t.mjp + t.prog;
  t.expected = Math.round(ms.reduce((s, m) => s + m.played * (1 - (m.rtp_th || 0) / 100), 0));
  t.before_jackpots = t.result + t.jackpots;
  t.other = t.result + t.jackpots - t.expected;              // luck and everything that is not a jackpot
  t.ticket_share = t.total_in ? t.ticket_in / t.total_in : 0;
  const avgShare = t.ticket_share;
  const rows = ms.map(m => {
    const share = m.total_in ? m.ticket_in / m.total_in : 0, jp = m.mjp + m.prog, tags = [];
    const realNoJp = m.played ? (m.won - jp) / m.played * 100 : 0;
    if (m.result < 0) tags.push(jp >= -m.result ? 'loss_jp' : 'loss');
    if (share > Math.max(0.06, avgShare * 2) && m.ticket_in >= 50000) tags.push('tickets');
    return Object.assign({}, m, {share, jackpots: jp, rtp_nojp: realNoJp, tags});
  });
  t.losing = rows.filter(r => r.result < 0).length;
  t.losing_cents = rows.filter(r => r.result < 0).reduce((s, r) => s + r.result, 0);
  return {totals: t, rows};
}

const api = {readXlsx, parseAccounting, readSpiderFile, analyse};
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Spider = api;
})(typeof window !== 'undefined' ? window : globalThis);
