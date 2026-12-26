// Login Google (token di browser, tanpa server) dan sinkronisasi ke satu Google Sheet milik pengguna.
import * as L from './logic.js';
import { GOOGLE_CLIENT_ID } from './config.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE = 'https://www.googleapis.com/drive/v3', SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const TABS = [['Pengeluaran', L.SPEND_HEAD], ['Patungan', L.BILL_HEAD]];
const SS = 'treksaurus/token';
export const enabled = !!GOOGLE_CLIENT_ID;

let token = null, client = null, waiting = null;
try { token = JSON.parse(sessionStorage.getItem(SS)); } catch { /* token rusak: login lagi */ }
export const hasToken = () => !!token && token.until > Date.now();
const setToken = (t) => { token = t; try { t ? sessionStorage.setItem(SS, JSON.stringify(t)) : sessionStorage.removeItem(SS); } catch { /* mode privat */ } };

// Dimuat sebelum tombol ditekan: Safari memblokir popup yang terbuka setelah menunggu unduhan.
let gis;
export const prepare = () => (gis ||= new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client';
  s.onload = () => {
    client = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID, scope: SCOPE,
      callback: (r) => {
        if (r.error || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return waiting?.no(new Error('Izin Google belum diberikan'));
        setToken({ value: r.access_token, until: Date.now() + (r.expires_in - 60) * 1000 }); waiting?.ok();
      },
      error_callback: (e) => waiting?.no(new Error(e.type === 'popup_failed_to_open' ? 'Jendela login diblokir. Izinkan popup, lalu coba lagi.' : 'Login Google dibatalkan')),
    }); ok();
  };
  s.onerror = () => { gis = null; s.remove(); no(new Error('Login Google gagal dimuat. Cek koneksi.')); };
  document.head.append(s);
}));

export function login(email) {
  if (!client) return prepare().then(() => { throw new Error('Login Google baru siap. Tekan sekali lagi.'); });
  return new Promise((ok, no) => { waiting = { ok, no }; client.requestAccessToken(email ? { prompt: '', login_hint: email } : { prompt: 'select_account' }); });
}
export function logout() {
  if (token && window.google?.accounts) google.accounts.oauth2.revoke(token.value, () => {});
  setToken(null);
}

async function api(url, method = 'GET', body) {
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${token?.value}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  if (r.ok) return r.json();
  if (r.status === 401) { setToken(null); throw new Error('Sesi Google habis. Sambungkan lagi.'); }
  const why = await r.text(); console.error(r.status, why);
  const e = new Error(/SERVICE_DISABLED|accessNotConfigured/.test(why) ? 'API Google Sheets atau Drive belum diaktifkan di Google Cloud.' : r.status === 429 ? 'Google sedang sibuk. Coba lagi sebentar.' : `Google menolak permintaan (${r.status})`);
  e.status = r.status; throw e;
}

export const account = async () => (await api(`${DRIVE}/about?fields=user(emailAddress)`)).user.emailAddress;

// Cari Sheet buatan aplikasi ini di Drive pengguna; buat kalau belum ada.
async function openFile(u) {
  const q = encodeURIComponent("appProperties has { key='treksaurus' and value='1' } and trashed=false");
  const { files } = await api(`${DRIVE}/files?q=${q}&orderBy=createdTime&fields=files(id,appProperties)`);
  const f = files[0] || await api(`${DRIVE}/files?fields=id,appProperties`, 'POST', { name: 'Treksaurus', mimeType: 'application/vnd.google-apps.spreadsheet', appProperties: { treksaurus: '1', u } });
  return { id: f.id, u: f.appProperties?.u || u };
}

async function ensureTabs(id) {
  const { sheets } = await api(`${SHEETS}/${id}?fields=sheets.properties(sheetId,title,gridProperties.rowCount)`);
  const have = new Map(sheets.map((s) => [s.properties.title, s.properties.sheetId])), fresh = new Set(), req = [];
  const spare = TABS.some(([t]) => have.has(t)) ? null : sheets[0].properties.sheetId;
  TABS.forEach(([title, head], i) => {
    if (have.has(title)) return;
    fresh.add(title);
    const sheetId = i === 0 && spare !== null ? spare : 7100 + i + Math.floor(Math.random() * 1e6) * 10;
    req.push(sheetId === spare
      ? { updateSheetProperties: { properties: { sheetId, title, gridProperties: { frozenRowCount: 1 } }, fields: 'title,gridProperties.frozenRowCount' } }
      : { addSheet: { properties: { sheetId, title, gridProperties: { frozenRowCount: 1 } } } });
    const col = (c, type, pattern) => ({ repeatCell: { range: { sheetId, startRowIndex: 1, startColumnIndex: c, endColumnIndex: c + 1 }, cell: { userEnteredFormat: { numberFormat: { type, pattern } } }, fields: 'userEnteredFormat.numberFormat' } });
    req.push({ updateCells: { start: { sheetId, rowIndex: 0, columnIndex: 0 }, rows: [{ values: head.map((h) => ({ userEnteredValue: { stringValue: h }, userEnteredFormat: { textFormat: { bold: true } } })) }], fields: 'userEnteredValue,userEnteredFormat.textFormat.bold' } });
    req.push(col(1, 'DATE', 'd mmm yyyy'), ...(i ? [col(3, 'NUMBER', '"Rp"#,##0'), col(4, 'NUMBER', '"Rp"#,##0')] : [col(4, 'NUMBER', '"Rp"#,##0')]));
  });
  if (req.length) await api(`${SHEETS}/${id}:batchUpdate`, 'POST', { requests: req });
  // Tab baru buatan Google berisi 1000 baris.
  const grid = new Map(TABS.map(([t]) => { const p = sheets.find((s) => s.properties.title === t)?.properties; return [t, p ? { rows: p.gridProperties.rowCount } : null]; }));
  return { fresh, grid };
}

/* db.sync = { email, id, base: {spend:{}, bills:{}}, at }. apply(hasil) dipanggil sinkron di antara baca dan tulis,
   jadi perubahan yang terjadi selama menunggu jaringan tidak hilang. */
export async function sync(db, { newId, today, apply }) {
  const file = await openFile(db.me.u), id = file.id;
  const { fresh, grid } = await ensureTabs(id);
  const ranges = TABS.map(([t]) => `ranges=${encodeURIComponent(t + '!A:G')}`).join('&');
  const { valueRanges } = await api(`${SHEETS}/${id}/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  const tables = valueRanges.map((v, i) => {
    const [head = [], ...rows] = v.values || [];
    if (TABS[i][1].some((h, k) => head[k] !== h)) throw new Error(`Judul kolom di tab ${TABS[i][0]} berubah. Kembalikan dulu, atau hapus tab itu supaya dibuat ulang.`);
    return rows;
  });

  // Mulai dari sini sampai apply() tidak ada await.
  const same = db.sync.id === id;
  const base = (k, t) => (same && !fresh.has(t) ? db.sync.base?.[k] || {} : {});
  const opaque = [[], []]; let made = false;
  const read = (rows, i, parse) => { const seen = new Set(); return rows.flatMap((r) => {
    if (!r.some((x) => x !== '' && x != null)) return [];
    const x = parse(r);
    if (!x || seen.has(x.id)) { opaque[i].push(r); return []; } // baris yang tidak dimengerti tidak dibuang
    if (!r[0]) made = true;
    seen.add(x.id); return [x];
  }); };
  const rs = read(tables[0], 0, (r) => L.spendFromRow(r, newId, today())), rb = read(tables[1], 1, L.billFromRow);
  if (file.u !== db.me.u) { // perangkat kedua: pakai identitas yang sama supaya "pesanan saya" tetap dikenali
    for (const b of db.bills) for (const p of b.claims) if (p.u === db.me.u) p.u = file.u;
    db.me.u = file.u;
  }
  // ID yang barisnya ada tetapi tidak terbaca bukan berarti dihapus.
  const broken = opaque.map((o) => new Set(o.map((r) => String(r[0] || ''))));
  const run = (loc, rem, b, key, bad) => { const keep = loc.filter((x) => bad.has(x.id)); return { ...L.merge3(loc.filter((x) => !bad.has(x.id)), rem.filter((x) => !bad.has(x.id)), b, key), keep, skipped: rem.filter((x) => bad.has(x.id)) }; };
  const S = run(db.spend, rs, base('spend', TABS[0][0]), L.spendKey, broken[0]), B = run(db.bills, rb, base('bills', TABS[1][0]), L.billKey, broken[1]);
  const rows = [[...S.out, ...S.skipped].map(L.spendRow).concat(opaque[0]), [...B.out, ...B.skipped].map((b) => L.billRow(b, db.me.u)).concat(opaque[1])];
  const keys = { spend: Object.fromEntries(S.out.map((x) => [x.id, L.spendKey(x)])), bills: Object.fromEntries(B.out.map((x) => [x.id, L.billKey(x)])) };
  apply({ spend: [...S.out, ...S.keep], bills: [...B.out, ...B.keep], pulled: S.pulled || B.pulled });

  const data = [S.push || made, B.push].flatMap((need, i) => {
    if (!need) return [];
    // Baris sisa ditimpa kosong dalam permintaan yang sama, jadi tidak pernah ada saat Sheet kosong.
    const pad = Math.max(0, tables[i].length - rows[i].length), full = (r) => Array.from({ length: 7 }, (_, k) => r[k] ?? '');
    return [{ range: `${TABS[i][0]}!A2`, values: [...rows[i].map(full), ...Array.from({ length: pad }, () => full([]))] }];
  }).filter((d) => d.values.length);
  const grow = data.flatMap((d) => {
    const g = grid.get(d.range.split('!')[0]), need = d.values.length + 1 - (g?.rows ?? 1000);
    return need > 0 ? [[d.range.split('!')[0], need + 500]] : [];
  });
  if (grow.length) {
    const { sheets } = await api(`${SHEETS}/${id}?fields=sheets.properties(sheetId,title)`);
    await api(`${SHEETS}/${id}:batchUpdate`, 'POST', { requests: grow.map(([t, length]) => ({ appendDimension: { sheetId: sheets.find((s) => s.properties.title === t).properties.sheetId, dimension: 'ROWS', length } })) });
  }
  if (data.length) await api(`${SHEETS}/${id}/values:batchUpdate`, 'POST', { valueInputOption: 'RAW', data });
  db.sync.id = id; db.sync.base = keys; db.sync.at = Date.now();
}
