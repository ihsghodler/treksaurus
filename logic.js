// Logika murni: tanpa DOM, supaya bisa diuji lewat `npm test`.

export const rp = (n) => (n < 0 ? '-' : '') + 'Rp' + Math.abs(Math.round(n)).toLocaleString('id-ID');

export function parseMoney(s) {
  let t = String(s).replace(/\s/g, '').replace(/^rp\.?/i, '');
  const neg = /^[-(]/.test(t);
  t = t.replace(/[^\d.,]/g, '');
  // Buang desimal (25.000,00 / 25,000.00) hanya jika di depannya ada pemisah ribuan.
  t = t.replace(/^(\d{1,3}(?:[.,]\d{3})+)[.,]\d{2}$/, '$1');
  const n = parseInt(t.replace(/[.,]/g, ''), 10) || 0;
  return neg ? -n : n;
}

export function normalizePhone(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  return d.length >= 10 && d.length <= 15 ? d : '';
}

/* ---------- Hitungan ---------- */

export const subtotal = (b) => b.items.reduce((a, i) => a + i.p, 0);
export const extrasTotal = (b) => b.extras.reduce((a, e) => a + e.a, 0);
export const billTotal = (b) => subtotal(b) + extrasTotal(b);

// claim = [indeks barang, jumlah unit, dibagi berapa orang]
export function claimCost(b, [i, units, n]) {
  const it = b.items[i];
  return it ? (it.p / it.q) * units / n : 0;
}

export function personShare(b, claims) {
  const items = claims.reduce((a, c) => a + claimCost(b, c), 0);
  const sub = subtotal(b);
  const extra = sub ? extrasTotal(b) * items / sub : 0;
  const total = Math.round(items + extra);
  return { items: Math.round(items), extra: total - Math.round(items), total };
}

// Berapa unit tiap barang yang sudah / belum ada pemiliknya.
export function coverage(b) {
  return b.items.map((it, i) => {
    const taken = b.claims.reduce((a, p) => a + p.c.filter((c) => c[0] === i)
      .reduce((x, c) => x + c[1] / c[2], 0), 0);
    const diff = it.q - taken;
    return { taken, state: Math.abs(diff) < 0.001 ? 'pas' : diff > 0 ? 'kurang' : 'lebih' };
  });
}

/* ---------- Data di dalam link ---------- */

const b64 = (s) => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64 = (s) => new TextDecoder('utf-8', { fatal: true }).decode(
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

// Huruf Z di ujung: WhatsApp bisa memotong link yang berakhir dengan "-" atau "_".
const pack = (o) => b64(JSON.stringify(o)) + 'Z';
const unpack = (s) => {
  if (!s.endsWith('Z')) throw new Error('Link terpotong');
  return JSON.parse(unb64(s.slice(0, -1)));
};
const str = (v, max) => String(v ?? '').slice(0, max);
const int = (v, lo, hi) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error('Isi link tidak wajar');
  return n;
};

export const encodeBill = (b) => pack([1, b.id, b.v, b.title, b.date, b.host, b.wa, b.pay,
  b.items.map((i) => [i.n, i.q, i.p]), b.extras.map((e) => [e.n, e.a])]);

export function decodeBill(s) {
  const a = unpack(s);
  if (a[0] !== 1 || !Array.isArray(a[8]) || !Array.isArray(a[9])) throw new Error('Link tidak dikenali');
  return {
    id: str(a[1], 20), v: int(a[2], 1, 1e6), title: str(a[3], 80),
    date: /^\d{4}-\d{2}-\d{2}$/.test(a[4]) ? a[4] : '', host: str(a[5], 40),
    wa: normalizePhone(a[6]), pay: str(a[7], 120),
    items: a[8].slice(0, 200).map((i) => ({ n: str(i[0], 80), q: int(i[1], 1, 999), p: int(i[2], 0, 1e10) })),
    extras: a[9].slice(0, 20).map((e) => ({ n: str(e[0], 40), a: int(e[1], -1e10, 1e10) })),
    claims: [],
  };
}

export const encodeReply = (r) => pack([1, r.id, r.v, r.u, r.name, r.c]);

export function decodeReply(s) {
  const a = unpack(s);
  if (a[0] !== 1 || !Array.isArray(a[5])) throw new Error('Balasan tidak dikenali');
  return {
    id: str(a[1], 20), v: int(a[2], 1, 1e6), u: str(a[3], 20), name: str(a[4], 40),
    c: a[5].slice(0, 200).map((c) => [int(c[0], 0, 199), int(c[1], 1, 999), int(c[2], 1, 50)]),
  };
}

// Ambil semua balasan dari teks yang ditempel (boleh beberapa pesan sekaligus).
export const findReplies = (text) => [...String(text).matchAll(/#r=([A-Za-z0-9_-]+)/g)].map((m) => m[1]);

export function mergeReply(bill, r) {
  if (r.v !== bill.v) return { ok: false, why: `${r.name} mengisi dari link versi lama. Kirim ulang link terbaru.` };
  if (r.c.some(([i, u]) => !bill.items[i] || u > bill.items[i].q)) return { ok: false, why: 'Isi balasan tidak cocok dengan struk.' };
  const old = bill.claims.find((p) => p.u === r.u);
  if (old) {
    // Pilihan berubah setelah lunas: tagihannya ikut berubah, jadi tandai belum bayar lagi.
    if (JSON.stringify(old.c) !== JSON.stringify(r.c)) old.paid = false;
    Object.assign(old, { name: r.name, c: r.c });
  } else bill.claims.push({ u: r.u, name: r.name, c: r.c, paid: false });
  return { ok: true };
}

/* ---------- Membaca teks struk ---------- */

const MONEY = /[-(]?\s?(?:rp\.?\s?)?(?:\d{1,3}(?:[.,]\s?\d{3})+(?:[.,]\d{2}(?!\d))?|\d{4,8})\)?/gi;
const RE = {
  junk: /\b(npwp|telp|phone|jl\.?|jalan|kode pos|kasir|cashier|meja|table|order|invoice|struk|receipt|member|poin|points?|www|http)\b/i,
  sub: /sub\s*-?\s*t[o0]ta[l1i]|harga\s*jual/i,
  countTotal: /t[o0]ta[l1i]\s*(item|qty|barang|dis[ck])/i,
  grand: /grand|t[o0]ta[l1i]\s*(bayar|tagihan|pembayaran|belanja)/i,
  total: /\bt[o0]ta[l1i]\b/i,
  disc: /dis[ck](ount|on)?\b|potongan|voucher|promo|hemat/i,
  tax: /\b(pajak|ppn|pb\s?1|pbjt|tax|vat)\b/i,
  service: /\b(service|servis|serv\.?\s*ch|svc)\b/i,
  ship: /ongkir|ongkos|pengiriman|delivery|biaya|kemasan|packag/i,
  pay: /\b(tunai|cash|kembali(an)?|change|debit|kredit|kartu|card|qris|gopay|ovo|shopeepay|bca|mandiri|bni|bri|bayar|payment|dpp|pembulatan)\b/i,
};
const letters = (s) => (s.match(/[a-z]/gi) || []).length;
const tidy = (s) => s.replace(/^[\s\-–—.,:;*#|]+|[\s\-–—.,:;*#|@xX]*$/g, (m, o) => (o === 0 ? '' : m.replace(/[^xX]|\s[xX]$/g, ''))).replace(/\s+/g, ' ').trim();

export function parseReceipt(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out = { title: '', date: '', items: [], extras: [], total: 0 };
  const addExtra = (n, a) => { if (a) out.extras.push({ n, a }); };
  let pending = '', sawTotal = false, grand = false;

  out.title = (lines.find((l) => letters(l) >= 3) || '').slice(0, 60);
  for (const l of lines) {
    let m = l.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (m) m = [m[0], m[3], m[2], m[1]];
    else m = l.match(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})\b/);
    if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) {
      out.date = `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      break;
    }
  }

  for (const l of lines) {
    if (/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{1,2}:\d{2}/.test(l) || RE.junk.test(l) || RE.countTotal.test(l)) { pending = ''; continue; }
    const found = [...l.matchAll(MONEY)];
    const last = found[found.length - 1];
    const atEnd = last && l.length - (last.index + last[0].length) <= 3;
    if (!atEnd) {
      if (letters(l) >= 3 && !sawTotal) pending = tidy(l);
      continue;
    }
    const amount = parseMoney(last[0].trim());
    const abs = Math.abs(amount);
    const isPay = RE.pay.test(l);

    if (RE.sub.test(l)) { sawTotal = true; continue; }
    if (RE.total.test(l) || /grand/i.test(l)) {
      const g = RE.grand.test(l);
      if (g || !grand) out.total = g ? abs : Math.max(out.total, abs);
      grand ||= g; sawTotal = true; continue;
    }
    if (RE.disc.test(l)) { addExtra('Diskon', -abs); continue; }
    if (RE.tax.test(l)) { addExtra('Pajak', abs); continue; }
    if (RE.service.test(l)) { addExtra('Servis', abs); continue; }
    if (RE.ship.test(l)) { addExtra('Ongkir/biaya', abs); continue; }
    if (isPay || sawTotal || abs < 100) { pending = ''; continue; }
    if (amount < 0) { addExtra('Diskon', amount); continue; }

    let rest = l.slice(0, last.index).trim();
    let q = 1, m;
    if (letters(rest.replace(/\b(x|pcs|pc|rp)\b/gi, '')) < 2) {
      // Baris "2 x 25.000 50.000" di bawah nama barang.
      const qm = rest.match(/^(\d{1,3})\b/);
      if (qm) q = Math.max(1, +qm[1]);
      const lineTotal = found.length > 1 ? amount : amount * q;
      const prev = out.items[out.items.length - 1];
      if (pending) out.items.push({ n: pending, q, p: lineTotal });
      else if (prev && qm && prev.q === 1 && Math.abs(prev.p - lineTotal) < 2) prev.q = q;
      pending = ''; continue;
    }
    // Buang harga satuan di tengah baris.
    if (found.length > 1) rest = l.slice(0, found[found.length - 2].index).trim();
    if ((m = rest.match(/^(\d{1,3})\s*[xX]?\s+(.+)$/)) && letters(m[2]) >= 2) { q = +m[1]; rest = m[2]; }
    else if ((m = rest.match(/^(.*[a-z)].*?)\s+[xX]?(\d{1,2})\s*(?:pcs|pc|x|@|\*)?\s*@?$/i))) { rest = m[1]; q = +m[2]; }
    const n = tidy(rest);
    if (letters(n) >= 2) out.items.push({ n: n.slice(0, 80), q: Math.max(1, q || 1), p: amount });
    pending = '';
  }

  // Minimarket mencetak PPN yang sudah termasuk harga: jangan ditambahkan lagi.
  const sub = subtotal(out), disc = out.extras.filter((e) => e.a < 0).reduce((a, e) => a + e.a, 0);
  if (out.total && Math.abs(sub + disc - out.total) <= 1) out.extras = out.extras.filter((e) => e.n !== 'Pajak');
  if (!out.total) out.total = billTotal(out);
  return out;
}

// Rapikan jawaban AI ke bentuk yang sama dengan parseReceipt.
export function fromAI(j) {
  const n = (v) => Math.round(typeof v === 'number' ? v : parseMoney(v ?? 0)) || 0;
  const out = {
    title: str(j.merchant, 60), date: /^\d{4}-\d{2}-\d{2}$/.test(j.date) ? j.date : '',
    items: (j.items || []).map((i) => ({ n: str(i.name, 80), q: Math.max(1, Math.round(i.qty) || 1), p: Math.max(0, n(i.line_total)) })).filter((i) => i.n && i.p),
    extras: [['Pajak', n(j.tax)], ['Servis', n(j.service)], ['Ongkir/biaya', n(j.fees)], ['Diskon', -Math.abs(n(j.discount))]]
      .filter((e) => e[1]).map(([k, a]) => ({ n: k, a })),
    total: n(j.total),
  };
  if (!out.total) out.total = billTotal(out);
  return out;
}

export const csv = (rows) => rows.map((r) => r.map((c) => {
  let s = String(c);
  if (typeof c === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s; // cegah rumus liar di Sheets/Excel
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(',')).join('\n');

/* ---------- Google Sheets: bentuk baris dan penggabungan ---------- */

const DAY0 = Date.UTC(1899, 11, 30);
export const toSerial = (iso) => (iso ? Math.round((Date.parse(iso + 'T00:00:00Z') - DAY0) / 864e5) : '');
export function fromSerial(v) {
  if (typeof v === 'number' && v > 0 && v < 2958466) return new Date(DAY0 + Math.floor(v) * 864e5).toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) { m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/); if (m) m = [0, m[3], m[2].padStart(2, '0'), m[1].padStart(2, '0')]; }
  if (!m) return '';
  const iso = `${m[1]}-${m[2]}-${m[3]}`, t = Date.parse(iso + 'T00:00:00Z');
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== iso ? '' : iso;
}

export const SPEND_HEAD = ['ID', 'Tanggal', 'Nama', 'Kategori', 'Jumlah', 'ID patungan', 'Diubah'];
export const BILL_HEAD = ['ID', 'Tanggal', 'Tempat', 'Total', 'Belum dibayar', 'Data (jangan diubah)', 'Diubah'];

// key = isi yang dibandingkan antarperangkat (tanpa waktu ubah).
export const spendKey = (s) => JSON.stringify([s.date, s.name, s.cat, s.amount, s.bill || '']);
export const spendRow = (s) => [s.id, toSerial(s.date), s.name, s.cat, s.amount, s.bill || '', s.m || 0];
export function spendFromRow(r, newId, today) {
  const amount = typeof r[4] === 'number' ? Math.round(r[4]) : parseMoney(r[4]);
  const name = str(r[2], 80).trim();
  if (!name || !(amount > 0)) return null;
  // Baris yang diketik langsung di Sheets belum punya ID; tanggal kosong dianggap hari ini.
  const date = r[1] === '' || r[1] == null ? today : fromSerial(r[1]);
  if (!date) return null;
  const s = { id: str(r[0], 20) || newId(), date, name, cat: str(r[3], 30) || 'Lainnya', amount, m: Number(r[6]) || 0 };
  if (r[5]) s.bill = str(r[5], 20);
  return s;
}

export const billKey = (b) => JSON.stringify([1, b.id, b.v, b.title, b.date, b.host, b.wa, b.pay,
  b.items.map((i) => [i.n, i.q, i.p]), b.extras.map((e) => [e.n, e.a]), b.claims.map((p) => [p.u, p.name, p.c, p.paid ? 1 : 0])]);
export function billRow(b, me) {
  const open = b.claims.filter((p) => p.u !== me && !p.paid).reduce((a, p) => a + personShare(b, p.c).total, 0);
  return [b.id, toSerial(b.date), b.title, billTotal(b), open, billKey(b), b.m || 0];
}
export function billFromRow(r) {
  try {
    const a = JSON.parse(r[5]);
    const b = decodeBill(pack(a));
    if (!b.id || b.id !== String(r[0]) || !b.items.length) return null;
    b.claims = a[10].map((p) => {
      const c = p[2].map((x) => [int(x[0], 0, b.items.length - 1), int(x[1], 1, 999), int(x[2], 1, 50)]);
      return { u: str(p[0], 20), name: str(p[1], 40), c, paid: !!p[3] };
    });
    b.m = Number(r[6]) || 0;
    return b;
  } catch { return null; }
}

/* Gabungan tiga arah. base = {id: key} pada sinkronisasi terakhir.
   Hilang di satu sisi padahal ada di base berarti dihapus di sisi itu. */
export function merge3(local, remote, base, keyOf) {
  const L_ = new Map(local.map((x) => [x.id, x])), R_ = new Map(remote.map((x) => [x.id, x]));
  // Sheet yang mendadak kosong lebih mungkin salah hapus: pulihkan, jangan ikut menghapus data di HP.
  if (!remote.length && Object.keys(base).length > 3) base = {};
  const out = [];
  let pulled = false, push = false;
  for (const id of new Set([...R_.keys(), ...L_.keys()])) {
    const l = L_.get(id), r = R_.get(id), b = base[id], lk = l && keyOf(l), rk = r && keyOf(r);
    if (l && r) {
      if (lk === rk) out.push(l);
      else if (rk === b || (lk !== b && (l.m || 0) > (r.m || 0))) { out.push(l); push = true; }
      else { out.push(r); pulled = true; }
    } else if (l) {
      if (b === undefined || lk !== b) { out.push(l); push = true; } else pulled = true;
    } else if (b === undefined) { out.push(r); pulled = true; } else push = true;
  }
  return { out, pulled, push };
}
