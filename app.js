import * as L from './logic.js';
import * as G from './sheets.js';
const { rp } = L;

/* ---------- Penyimpanan: semuanya di perangkat ini ---------- */
const KEY = 'treksaurus/v1';
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 10);
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const db = Object.assign({ me: { u: uid(), name: '', wa: '', pay: '' }, ai: { key: '', model: 'gemini-3.5-flash-lite' }, bills: [], spend: [] },
  JSON.parse(localStorage.getItem(KEY) || '{}'));
db.sync ||= null;
// Waktu ubah dicatat di satu tempat ini saja, supaya tidak ada perubahan yang terlewat.
const seen = new Map();
const stamp = (touch) => { for (const [list, key] of [[db.spend, L.spendKey], [db.bills, L.billKey]]) for (const x of list) { const k = key(x); if (seen.get(x.id) !== k) { if (touch) x.m = Date.now(); seen.set(x.id, k); } } };
stamp(false);
const save = () => { stamp(true); store(); syncSoon(); };
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { toast('Penyimpanan penuh, perubahan tidak tersimpan'); } };
store();

const CATS = ['Makan', 'Belanja', 'Transport', 'Tagihan', 'Hiburan', 'Kesehatan', 'Lainnya'];
const PROMPT = `Baca struk ini. Balas HANYA JSON, tanpa penjelasan, dengan bentuk:
{"merchant":"","date":"YYYY-MM-DD","items":[{"name":"","qty":1,"line_total":0}],"tax":0,"service":0,"fees":0,"discount":0,"total":0}
Aturan: line_total = harga seluruh jumlah barang itu (bukan harga satuan). Semua angka rupiah bulat tanpa titik. discount ditulis positif. Kalau pajak sudah termasuk di harga barang, tulis tax 0. Jangan mengarang; yang tidak terbaca diisi "" atau 0.`;

/* ---------- Pembantu tampilan ---------- */
const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const $ = (s) => app.querySelector(s);
const on = (s, fn, ev = 'click') => app.querySelectorAll(s).forEach((e) => e.addEventListener(ev, (x) => fn(e, x)));
let tt;
function toast(m) { const t = document.getElementById('toast'); t.textContent = m; t.className = 'on'; clearTimeout(tt); tt = setTimeout(() => (t.className = ''), 3800); }
const tgl = (d) => (d ? new Date(d + 'T00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const top = (title, back = true) => `<div class="top">${back ? '<button class="link" data-back>← Kembali</button>' : `<strong>${title}</strong>`}</div>${back ? `<h1>${title}</h1>` : ''}`;
let redraw = null; // layar yang boleh digambar ulang setelah data masuk dari Sheets
function show(html) { redraw = null; app.innerHTML = html; on('[data-back]', home); window.scrollTo(0, 0); }

const base = location.origin + location.pathname.replace(/index\.html$/, '');
const wa = (text, phone = '') => window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
const splitLabel = (it, [, u, n]) => [it.q > 1 ? `${u} porsi` : '', n > 1 ? `dibagi ${n}` : ''].filter(Boolean).join(', ');

/* ---------- Google Sheets ---------- */
let syncing = false, again = false, timer, syncErr = '';
const syncSoon = () => { if (!db.sync || !G.hasToken()) return; clearTimeout(timer); timer = setTimeout(syncNow, 2000); };
async function syncNow() {
  if (syncing) { again = true; return; }
  const mine = db.sync; syncing = true; syncErr = ''; paintSync();
  try {
    await G.sync(db, { newId: uid, today, apply({ spend, bills, pulled }) {
      if (db.sync !== mine) throw new Error('Sinkronisasi dibatalkan');
      // Objek lama diperbarui di tempat: layar yang sedang terbuka masih memegangnya.
      const into = (list, now) => now.map((x) => { const o = list.find((y) => y.id === x.id); return o ? Object.assign(o, x) : x; });
      db.spend = into(db.spend, spend).sort((a, b) => a.date.localeCompare(b.date)); db.bills = into(db.bills, bills).sort((a, b) => b.date.localeCompare(a.date));
      if (!db.me.name && db.bills[0]) { const { host, wa, pay } = db.bills[0]; Object.assign(db.me, { name: host, wa, pay }); }
      stamp(false); store(); if (pulled) redraw?.();
    } });
    store();
  } catch (e) { console.error(e); syncErr = e.message === 'Failed to fetch' || e.message === 'Load failed' ? 'Tidak ada koneksi. Data aman di HP ini.' : e.message; }
  syncing = false; paintSync();
  if (again) { again = false; syncSoon(); }
}
const syncText = () => (syncing ? 'Menyinkronkan…' : syncErr || (!G.hasToken() ? 'Perlu disambungkan lagi untuk menyimpan ke Sheets' : db.sync.at ? `Tersimpan ke Sheets pukul ${new Date(db.sync.at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}` : 'Belum tersimpan'));
function paintSync() { const t = $('#sync-text'); if (t) { t.textContent = syncText(); const b = $('#sync-go'); b.disabled = syncing; b.textContent = G.hasToken() ? 'Sinkronkan' : 'Sambungkan'; } }
const syncBar = () => (!G.enabled ? '' : db.sync ? `<div class="row" style="border:0;padding:0"><button class="link" id="gs" style="padding-left:0;text-align:left;font-weight:500"><span id="sync-text">${esc(syncText())}</span></button><button id="sync-go">Sinkronkan</button></div>`
  : '<button class="wide" id="gs">Simpan ke Google Sheets saya</button>');
function bindSync() { on('#gs', sheetsView); on('#sync-go', () => connect(false)); if (db.sync) { G.prepare().catch(() => {}); paintSync(); } }
async function connect(first) {
  try {
    if (!G.hasToken()) await G.login(db.sync?.email);
    const email = await G.account();
    if (db.sync && db.sync.email !== email) { if (!confirm(`Anda masuk sebagai ${email}, bukan ${db.sync.email}. Salin data di HP ini ke akun ${email}?`)) return G.logout(); db.sync = null; }
    db.sync ||= { email, id: '', base: {}, at: 0 }; store();
    if (first) sheetsView();
    await syncNow(); if (first && !syncErr) sheetsView();
  } catch (e) { toast(e.message); paintSync(); }
}
function sheetsView() {
  const s = db.sync; if (!s) G.prepare().catch((e) => toast(e.message));
  show(`${top('Google Sheets')}${s ? `<section class="card"><p>Tersambung ke <b>${esc(s.email)}</b></p>${syncBar()}${s.id ? `<a class="btn wide" target="_blank" rel="noopener" href="https://docs.google.com/spreadsheets/d/${encodeURIComponent(s.id)}/edit">Buka Sheet saya</a>` : ''}</section>
  <section class="card"><h2>Mengubah langsung di Sheets</h2><p>Di tab Pengeluaran Anda boleh mengubah, menghapus, atau menambah baris. Untuk baris baru, kosongkan kolom ID. Perubahan masuk ke aplikasi saat sinkron.</p><p class="soft">Jangan mengubah judul kolom dan tab Patungan.</p></section>
  <button class="link bad wide" id="out">Putuskan dari Google</button>`
  : `<section class="card"><p>Catatan Anda disimpan di Google Sheet milik Anda sendiri, jadi aman saat ganti HP dan bisa dibuka di laptop.</p><ul style="padding-left:20px"><li>Aplikasi membuat satu Sheet bernama Treksaurus di Drive Anda.</li><li>Aplikasi hanya bisa membuka Sheet itu, bukan file Anda yang lain.</li><li>Data berjalan langsung dari HP ini ke Google. Kami tidak punya salinannya.</li></ul><button class="main wide" id="in">Masuk dengan Google</button><p class="soft" style="margin-top:12px"><a href="privasi.html" style="color:inherit">Kebijakan privasi</a></p></section>`}`);
  redraw = s ? sheetsView : null;
  on('#in', () => connect(true)); on('#sync-go', () => connect(false)); paintSync();
  on('#out', () => { if (confirm('Putuskan? Data di HP ini dan Sheet Anda tetap ada, tetapi tidak lagi tersambung.')) { G.logout(); db.sync = null; store(); sheetsView(); } });
}

/* ---------- Beranda ---------- */
function home() {
  if (location.hash) history.replaceState(null, '', base);
  const month = today().slice(0, 7);
  const list = db.spend.filter((s) => s.date.startsWith(month));
  const sum = list.reduce((a, s) => a + s.amount, 0);
  const cats = [...new Set([...CATS, ...list.map((s) => s.cat)])].map((c) => [c, list.filter((s) => s.cat === c).reduce((a, s) => a + s.amount, 0)]).filter((c) => c[1]).sort((a, b) => b[1] - a[1]);
  const debts = db.bills.reduce((a, b) => a + b.claims.filter((p) => p.u !== db.me.u && !p.paid).reduce((x, p) => x + L.personShare(b, p.c).total, 0), 0);
  show(`${`<div class="top"><strong>Treksaurus</strong><button class="link" id="set">Pengaturan</button></div>`}
  <section class="card"><p class="soft">Pengeluaran saya, ${new Date().toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}</p>
    <div class="big num" id="sum">${rp(sum)}</div>${debts ? `<p class="soft" style="margin-top:8px">Belum dibayar teman: <b class="num">${rp(debts)}</b></p>` : ''}
    ${cats.map(([c, v]) => `<div style="margin-top:12px"><div class="top" style="min-height:0;margin:0"><span>${c}</span><span class="num">${rp(v)}</span></div><div class="meter"><i style="width:${v / cats[0][1] * 100}%"></i></div></div>`).join('')}
  </section>
  <label class="btn main wide" style="color:var(--on);font-size:1rem">Foto struk<input type="file" accept="image/*" capture="environment" hidden data-photo></label>
  <div class="two"><label class="btn" style="margin:0;color:var(--ink);font-size:1rem">Dari galeri<input type="file" accept="image/*" hidden data-photo></label><button id="paste">Tempel teks</button></div>
  <button class="wide" id="manual">Catat pengeluaran manual</button>
  ${syncBar()}
  <section class="card"><h2>Patungan</h2>${db.bills.length ? db.bills.map((b) => { const open = b.claims.filter((p) => p.u !== db.me.u && !p.paid).length;
    return `<div class="row"><button class="link" style="padding-left:0;text-align:left" data-bill="${esc(b.id)}">${esc(b.title)}</button><span class="tag ${open ? 'w' : ''}">${open ? `${open} belum bayar` : b.claims.length ? 'Lunas' : 'Belum ada isi'}</span></div>`; }).join('') : '<p class="soft">Belum ada. Foto struk pertama Anda, lalu bagikan satu link ke grup WhatsApp.</p>'}
    ${db.bills.length ? '<button class="wide" id="reply">Tempel balasan dari WhatsApp</button>' : ''}</section>
  <section class="card"><h2>Catatan pengeluaran</h2>${db.spend.length ? [...db.spend].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50).map((s) => `<div class="row"><div>${esc(s.name)}<div class="soft">${tgl(s.date)}, ${esc(s.cat)}</div></div><div class="num">${rp(s.amount)} <button class="link bad" data-del="${esc(s.id)}" aria-label="Hapus ${esc(s.name)}">Hapus</button></div></div>`).join('') + '<button class="wide" id="csv">Unduh untuk Google Sheets (CSV)</button>' : '<p class="soft">Belum ada catatan.</p>'}</section>`);
  redraw = home; bindSync();
  on('[data-photo]', (e) => e.files[0] && scan(e.files[0]), 'change');
  on('#set', settings); on('#paste', pasteText); on('#manual', () => spendForm({ name: '', amount: 0, date: today() })); on('#reply', pasteReply);
  on('[data-bill]', (e) => billView(db.bills.find((b) => b.id === e.dataset.bill)));
  on('[data-del]', (e) => { if (confirm('Hapus catatan ini?')) { db.spend = db.spend.filter((s) => s.id !== e.dataset.del); save(); home(); } });
  on('#csv', () => download(new Blob(['\ufeff' + L.csv([['Tanggal', 'Nama', 'Kategori', 'Jumlah'], ...db.spend.map((s) => [s.date, s.name, s.cat, s.amount])])], { type: 'text/csv' }), 'pengeluaran.csv'));
}

function spendForm({ name, amount, date }) {
  show(`${top('Catat pengeluaran')}<form class="card"><label>Nama<input name="name" required maxlength="80" value="${esc(name)}"></label>
  <label>Jumlah (Rp)<input name="amount" required inputmode="numeric" value="${amount || ''}"></label><label>Tanggal<input name="date" type="date" required value="${date}"></label>
  <label>Kategori<select name="cat">${CATS.map((c) => `<option>${c}</option>`).join('')}</select></label><button class="main wide">Simpan</button></form>`);
  on('form', (f, e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(f)); const a = L.parseMoney(v.amount); if (a <= 0) return toast('Jumlah belum benar');
    db.spend.push({ id: uid(), name: v.name, amount: a, date: v.date, cat: v.cat }); save(); home(); toast('Tercatat'); }, 'submit');
}

/* ---------- Membaca struk ---------- */
async function toCanvas(file, width, gray) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const k = gray ? Math.min(3, width / img.naturalWidth) : Math.min(1, width / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const x = c.getContext('2d', { willReadFrequently: gray }); x.drawImage(img, 0, 0, c.width, c.height);
    if (gray) {
      const d = x.getImageData(0, 0, c.width, c.height), p = d.data, h = new Uint32Array(256);
      for (let i = 0; i < p.length; i += 4) { const g = (p[i] * 77 + p[i + 1] * 150 + p[i + 2] * 29) >> 8; p[i] = g; h[g]++; }
      const at = (f) => { let s = 0, i = 0; while (i < 255 && (s += h[i]) < f * c.width * c.height) i++; return i; };
      const lo = at(0.02), hi = Math.max(lo + 1, at(0.9));
      for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = Math.max(0, Math.min(255, (p[i] - lo) * 255 / (hi - lo)));
      x.putImageData(d, 0, 0);
    }
    return c;
  } finally { URL.revokeObjectURL(url); }
}

const loadScript = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Mesin baca struk gagal dimuat')); document.head.append(s); });

async function readLocal(file, progress) {
  if (!window.Tesseract) await loadScript('vendor/tesseract.min.js');
  const v = base + 'vendor';
  const w = await Tesseract.createWorker('ind', 1, { workerPath: v + '/worker.min.js', corePath: v, langPath: v, workerBlobURL: false, logger: (m) => m.status === 'recognizing text' && progress(m.progress) });
  try {
    await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    const { data } = await w.recognize(await toCanvas(file, 1500, true));
    return { ...L.parseReceipt(data.text), raw: data.text };
  } finally { await w.terminate(); }
}

async function readAI(file) {
  const img = (await toCanvas(file, 1600, false)).toDataURL('image/jpeg', 0.85).split(',')[1];
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(db.ai.model)}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': db.ai.key },
    body: JSON.stringify({ contents: [{ parts: [{ inline_data: { mime_type: 'image/jpeg', data: img } }, { text: PROMPT }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } }),
  });
  if (!r.ok) throw new Error(`Gemini menolak (${r.status}). Cek kunci dan nama model di Pengaturan.`);
  const text = (await r.json()).candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return { ...parseAny(text), raw: text };
}

// Teks bebas: JSON dari AI, atau teks struk hasil salin.
function parseAny(text) {
  const j = text.match(/\{[\s\S]*\}/);
  if (j) try { return L.fromAI(JSON.parse(j[0])); } catch { /* bukan JSON utuh: baca sebagai teks */ }
  return L.parseReceipt(text);
}

async function scan(file) {
  const ai = !!db.ai.key;
  show(`${top('Membaca struk')}<div class="card"><p id="st">${ai ? 'Mengirim foto ke Gemini dengan kunci Anda…' : 'Dibaca di HP ini. Pertama kali agak lama karena mengunduh mesin baca (±5 MB)…'}</p><div class="meter"><i style="width:5%"></i></div></div>`);
  const mine = $('#st');
  const prog = (p) => { if (mine.isConnected) { mine.textContent = `Membaca… ${Math.round(p * 100)}%`; $('.meter i').style.width = Math.max(5, p * 100) + '%'; } };
  let r;
  try { r = ai ? await readAI(file) : await readLocal(file, prog); }
  catch (e) { console.error(e); if (!mine.isConnected) return; toast(e.message || 'Foto gagal dibaca'); r = { title: '', date: '', items: [], extras: [], total: 0, raw: '' }; }
  if (mine.isConnected) review(newBill(r), r);
}

const newBill = (r) => ({ id: uid(), v: 1, title: r.title || '', date: r.date || today(), host: db.me.name, wa: db.me.wa, pay: db.me.pay, items: r.items, extras: r.extras, claims: [] });

function pasteText() {
  show(`${top('Tempel teks struk')}<div class="card"><p>Cara paling akurat tanpa kunci API: pakai AI yang sudah ada di HP Anda.</p>
  <ol style="padding-left:20px"><li>Salin perintah di bawah.</li><li>Buka ChatGPT, Gemini, atau Claude. Lampirkan foto struk dan tempel perintahnya.</li><li>Salin jawabannya, lalu tempel di sini.</li></ol>
  <button class="wide" id="cp" style="margin:0">Salin perintah untuk AI</button><p class="soft" style="margin-top:10px">Teks hasil salin dari Google Lens atau Teks Langsung di iPhone juga bisa.</p>
  <label>Jawaban AI atau teks struk<textarea id="t"></textarea></label><button class="main wide" id="go">Baca teks</button></div>`);
  on('#cp', () => copy(PROMPT, 'Perintah disalin'));
  on('#go', () => { const t = $('#t').value; if (!t.trim()) return toast('Teksnya masih kosong'); const r = parseAny(t); review(newBill(r), { ...r, raw: t }); });
}
const copy = (t, ok) => navigator.clipboard.writeText(t).then(() => toast(ok), () => toast('Gagal menyalin'));

/* ---------- Koreksi hasil baca ---------- */
function review(b, r = {}) {
  const exists = db.bills.includes(b);
  if (!b.items.length) b.items.push({ n: '', q: 1, p: 0 });
  const d = { ...b, items: b.items.map((i) => ({ ...i })), extras: b.extras.map((e) => ({ ...e })) };
  let printed = r.total || 0;
  const draw = () => {
    const y = window.scrollY;
    show(`${top('Cek hasil baca')}<p class="soft">Samakan dengan struk. Harga = total untuk semua jumlah barang itu.</p>
    <section class="card"><label style="margin-top:0">Tempat<input data-f="title" maxlength="60" value="${esc(d.title)}"></label><label>Tanggal<input type="date" data-f="date" value="${d.date}"></label></section>
    <section class="card"><h2>Barang</h2><div class="edit head"><span>Nama</span><span class="c">Jml</span><span style="text-align:right">Harga</span><span></span></div>
    ${d.items.map((it, i) => `<div class="edit"><input aria-label="Nama barang ${i + 1}" maxlength="80" data-i="${i}" data-k="n" value="${esc(it.n)}"><input class="c" aria-label="Jumlah" inputmode="numeric" data-i="${i}" data-k="q" value="${it.q}"><input class="r" aria-label="Harga" inputmode="numeric" data-i="${i}" data-k="p" value="${it.p || ''}"><button data-rm="${i}" aria-label="Hapus barang">✕</button></div>`).join('')}
    <button class="link" id="add">+ Tambah barang</button>
    <h2 style="margin-top:12px">Pajak, servis, ongkir, diskon</h2>${d.extras.map((x, i) => `<div class="edit ex"><input aria-label="Nama biaya" maxlength="40" data-x="${i}" data-k="n" value="${esc(x.n)}"><input class="r" aria-label="Nilai" data-x="${i}" data-k="a" value="${x.a || ''}"><button data-rx="${i}" aria-label="Hapus biaya">✕</button></div>`).join('')}
    <button class="link" id="addx">+ Biaya</button><button class="link" id="addd">+ Diskon</button></section>
    <section class="card"><div class="row"><b>Total hitungan</b><b class="num" id="tot"></b></div><label>Total di struk<input id="printed" inputmode="numeric" value="${printed || ''}"></label><div class="warn" id="diff" hidden></div></section>
    ${r.raw ? `<details><summary>Lihat teks hasil baca</summary><pre>${esc(r.raw)}</pre></details>` : ''}
    <button class="main wide" data-go="split">Bagi dengan teman</button>${exists ? '' : '<button class="wide" data-go="solo">Simpan sebagai pengeluaran saya</button>'}`);
    window.scrollTo(0, y); totals();
    on('[data-f]', (e) => (d[e.dataset.f] = e.value), 'input');
    on('[data-i]', (e) => { const it = d.items[e.dataset.i], k = e.dataset.k; it[k] = k === 'n' ? e.value : k === 'q' ? Math.min(999, Math.max(1, parseInt(e.value, 10) || 1)) : Math.max(0, L.parseMoney(e.value)); totals(); }, 'input');
    on('[data-x]', (e) => { d.extras[e.dataset.x][e.dataset.k] = e.dataset.k === 'n' ? e.value : L.parseMoney(e.value); totals(); }, 'input');
    on('[data-rm]', (e) => { d.items.splice(e.dataset.rm, 1); draw(); }); on('[data-rx]', (e) => { d.extras.splice(e.dataset.rx, 1); draw(); });
    on('#add', () => { d.items.push({ n: '', q: 1, p: 0 }); draw(); }); on('#addx', () => { d.extras.push({ n: 'Pajak', a: 0 }); draw(); });
    on('#addd', () => { d.extras.push({ n: 'Diskon', a: 0 }); draw(); });
    on('#printed', (e) => { printed = L.parseMoney(e.value); totals(); }, 'input'); on('[data-go]', (e) => go(e.dataset.go));
  };
  // Baris bernama diskon selalu mengurangi, walau pengguna lupa mengetik minus.
  const clean = () => ({ ...d, items: d.items.filter((i) => i.p > 0), extras: d.extras.filter((e) => e.a).map((e) => ({ ...e, a: /diskon|potongan|voucher|promo/i.test(e.n) ? -Math.abs(e.a) : e.a })) });
  const totals = () => {
    const t = L.billTotal(clean()), gap = printed - t; $('#tot').textContent = rp(t);
    const w = $('#diff'); w.hidden = !printed || Math.abs(gap) < 2;
    w.textContent = `Beda ${rp(Math.abs(gap))} dari struk. ${gap > 0 ? 'Mungkin ada barang atau pajak yang belum terbaca.' : 'Mungkin ada barang dobel atau diskon yang belum terbaca.'}`;
  };
  const go = (how) => {
    const c = clean(); if (!c.items.length) return toast('Isi minimal satu barang dengan harga');
    if (L.billTotal(c) <= 0) return toast('Total harus lebih dari nol');
    c.items.forEach((i, k) => (i.n = i.n.trim() || `Barang ${k + 1}`)); c.title = c.title.trim() || 'Tanpa nama'; c.date ||= today();
    if (how === 'solo') return spendForm({ name: c.title, amount: L.billTotal(c), date: c.date });
    // Link lama tidak cocok lagi setelah struk diubah.
    if (exists) { c.v++; c.claims = []; db.spend = db.spend.filter((s) => s.bill !== c.id); }
    Object.assign(b, c); if (!exists) db.bills.unshift(b); save(); db.me.name ? billView(b) : profile(() => billView(b), b);
  };
  draw();
}

/* ---------- Profil ---------- */
const profileFields = () => `<label>Nama Anda<input name="name" required maxlength="40" autocomplete="name" value="${esc(db.me.name)}"></label>
<label>Nomor WhatsApp, tujuan balasan teman<input name="wa" type="tel" maxlength="20" placeholder="08…" value="${esc(db.me.wa)}"></label>
<label>Cara bayar ke Anda<input name="pay" maxlength="120" placeholder="Contoh: nama bank, nomor, atas nama" value="${esc(db.me.pay)}"></label>`;
function saveProfile(f) {
  const v = Object.fromEntries(new FormData(f)), n = L.normalizePhone(v.wa);
  if (v.wa.trim() && !n) { toast('Nomor WhatsApp belum benar'); return false; }
  Object.assign(db.me, { name: v.name.trim(), wa: n, pay: v.pay.trim() });
  return !!db.me.name;
}
function profile(next, b) {
  show(`${top('Data penagih')}<form class="card"><p class="soft">Diisi sekali. Data ini ikut di dalam link, jadi penerima link bisa melihatnya.</p>${profileFields()}<button class="main wide">Lanjut</button></form>`);
  on('form', (f, e) => { e.preventDefault(); if (!saveProfile(f)) return; Object.assign(b, { host: db.me.name, wa: db.me.wa, pay: db.me.pay }); save(); next(); }, 'submit');
}
function settings() {
  show(`${top('Pengaturan')}<form><section class="card"><h2>Data penagih</h2>${profileFields()}</section>
  <section class="card"><h2>AI sendiri (opsional)</h2><p class="soft">Kosong = struk dibaca di HP ini dan foto tidak dikirim ke mana pun. Kalau diisi, foto dikirim langsung dari HP Anda ke Google memakai kunci Anda.</p>
  <label>Kunci API Gemini<input name="key" type="password" autocomplete="off" value="${esc(db.ai.key)}"></label><label>Model<input name="model" value="${esc(db.ai.model)}"></label>
  <p class="soft" style="margin-top:10px">Kunci disimpan di browser ini tanpa enkripsi. Pakai kunci dengan batas biaya dan jangan isi di HP bersama.</p></section><button class="main wide">Simpan</button></form>
  <a class="btn wide" href="privasi.html">Kebijakan privasi</a>
  <button class="link bad wide" id="wipe">Hapus semua data di perangkat ini</button>`);
  on('form', (f, e) => { e.preventDefault(); if (!saveProfile(f)) return; db.ai = { key: f.key.value.trim(), model: f.model.value.trim() || 'gemini-3.5-flash-lite' }; save(); home(); toast('Tersimpan'); }, 'submit');
  on('#wipe', () => { if (confirm(`Hapus semua struk, catatan, dan pengaturan di HP ini?${db.sync ? ' Sheet di Google Drive Anda tidak ikut terhapus.' : ''}`)) { G.logout(); db.sync = null; clearTimeout(timer); localStorage.removeItem(KEY); location.replace(base); } });
}

/* ---------- Patungan: sisi penagih ---------- */
function syncSpend(b) {
  const mine = b.claims.find((p) => p.u === db.me.u), i = db.spend.findIndex((s) => s.bill === b.id);
  if (!mine || !mine.c.length) { if (i >= 0) db.spend.splice(i, 1); return; }
  const amount = L.personShare(b, mine.c).total;
  if (i >= 0) db.spend[i].amount = amount; else db.spend.push({ id: uid(), name: b.title, amount, date: b.date, cat: 'Makan', bill: b.id });
}

function billView(b) {
  const cov = L.coverage(b), total = L.billTotal(b), got = b.claims.reduce((a, p) => a + L.personShare(b, p.c).total, 0);
  const less = b.items.filter((_, i) => cov[i].state === 'kurang'), more = b.items.filter((_, i) => cov[i].state === 'lebih');
  const link = `${base}#b=${L.encodeBill(b)}`, names = (a) => a.map((i) => esc(i.n)).join(', ');
  const mine = b.claims.some((p) => p.u === db.me.u);
  const pay = b.pay ? `\nBayar ke: ${b.pay}` : '';
  show(`${top(esc(b.title))}<p class="soft">${tgl(b.date)}, total <b class="num">${rp(total)}</b></p>
  <button class="main wide" id="share">Kirim link ke WhatsApp</button><p class="soft" style="margin-top:8px">Satu link untuk semua. Pilih grup atau orangnya di WhatsApp, lalu tiap teman memilih pesanannya sendiri.</p>
  <div class="two"><button id="cl">Salin link</button><button id="mine">${mine ? 'Ubah' : 'Pilih'} pesanan saya</button></div>
  <section class="card"><h2>Siapa bayar berapa</h2>${b.claims.map((p, i) => { const me = p.u === db.me.u; return `<div class="row"><div><b>${esc(p.name)}${me ? ' (saya)' : ''}</b><div class="soft">${p.c.map((c) => { const s = splitLabel(b.items[c[0]], c); return esc(b.items[c[0]].n) + (s ? ` (${s})` : ''); }).join(', ') || 'Tidak memilih apa pun'}</div></div><div style="text-align:right"><b class="num">${rp(L.personShare(b, p.c).total)}</b><br>${me ? '' : `<button class="link" data-paid="${i}">${p.paid ? '✓ Lunas' : 'Tandai lunas'}</button>`}<button class="link bad" data-rmp="${i}" aria-label="Hapus ${esc(p.name)}">Hapus</button></div></div>`; }).join('') || '<p class="soft">Belum ada yang memilih.</p>'}
  ${b.claims.length && less.length ? `<div class="warn">Belum ada pemiliknya: ${names(less)}. Sisa ${rp(Math.max(0, total - got))}.</div>` : ''}${more.length ? `<div class="warn">Dipilih lebih dari jumlahnya: ${names(more)}. Cek lagi siapa yang punya.</div>` : ''}
  <div class="two"><button id="friend">Pilihkan untuk teman</button><button id="paste">Tempel balasan</button></div></section>
  ${b.claims.length ? `<section class="card"><h2>Rekap untuk grup</h2><button class="wide" id="recap" style="margin:0">Kirim rekap teks ke WhatsApp</button><div class="two"><button id="img">Bagikan gambar</button><button id="dl">Unduh gambar</button></div></section>` : ''}
  <div class="two"><button class="link" id="edit">Ubah struk</button><button class="link bad" id="del">Hapus patungan</button></div>`);
  redraw = () => (db.bills.includes(b) ? billView(b) : home());
  on('#share', () => wa(`*${b.title}* (${tgl(b.date)})\nTotal ${rp(total)}\n\nPilih pesananmu di sini, bagianmu langsung terhitung:\n${link}`));
  on('#cl', () => copy(link, 'Link disalin')); on('#mine', () => pick(b, { u: db.me.u, name: db.me.name })); on('#friend', () => pick(b, { u: uid(), name: '' })); on('#paste', () => pasteReply(b));
  on('[data-paid]', (e) => { const p = b.claims[e.dataset.paid]; p.paid = !p.paid; save(); billView(b); });
  on('[data-rmp]', (e) => { if (confirm(`Hapus pilihan ${b.claims[e.dataset.rmp].name}?`)) { b.claims.splice(e.dataset.rmp, 1); syncSpend(b); save(); billView(b); } });
  on('#recap', () => wa(`*${b.title}* (${tgl(b.date)})\nTotal ${rp(total)}\n\n${b.claims.map((p) => `${p.paid || p.u === db.me.u ? '✅' : '▫️'} ${p.name}: ${rp(L.personShare(b, p.c).total)}`).join('\n')}${pay}`));
  const pic = () => picture(b.title, tgl(b.date), b.claims.map((p) => [p.name + (p.paid ? ' (lunas)' : ''), rp(L.personShare(b, p.c).total), p.c.map((c) => b.items[c[0]].n).join(', ')]), ['Total struk', rp(total)], b.pay);
  on('#img', async () => shareImage(await pic(), b.title)); on('#dl', async () => download(await pic(), 'patungan.png'));
  on('#edit', () => { if (!b.claims.length || confirm('Mengubah struk akan menghapus pilihan yang sudah masuk, dan link lama tidak berlaku. Lanjut?')) review(b); });
  on('#del', () => { if (confirm('Hapus patungan ini?')) { db.bills = db.bills.filter((x) => x !== b); save(); home(); } });
}

function takeReplies(codes) {
  let done = [], last = null;
  for (const code of codes) {
    try {
      const r = L.decodeReply(code), b = db.bills.find((x) => x.id === r.id);
      if (!b) { toast('Struk ini tidak ada di browser ini'); continue; }
      const m = L.mergeReply(b, r); last = b;
      if (m.ok) done.push(r.name); else toast(m.why);
    } catch { toast('Balasan rusak atau terpotong'); }
  }
  if (done.length) { save(); toast(`Tercatat: ${done.join(', ')}`); }
  return last;
}
function pasteReply(from) {
  show(`${top('Tempel balasan')}<div class="card"><p>Biasanya cukup mengetuk link di pesan teman. Kalau yang terbuka browser lain, salin pesannya ke sini. Boleh beberapa pesan sekaligus.</p><label>Pesan WhatsApp<textarea id="t"></textarea></label><button class="main wide" id="go">Catat</button></div>`);
  on('#go', () => { const c = L.findReplies($('#t').value); if (!c.length) return toast('Tidak ada link balasan di teks itu'); const b = takeReplies(c); if (b) billView(b); else if (from?.id) billView(from); });
}

/* ---------- Memilih pesanan (teman, atau penagih sendiri) ---------- */
function pick(b, who, guest = false) {
  const old = b.claims.find((p) => p.u === who.u), sel = new Map((old?.c || who.c || []).map((c) => [c[0], [c[1], c[2]]]));
  let name = old?.name || who.name, sent = false;
  const claims = () => [...sel].sort((x, y) => x[0] - y[0]).map(([i, [u, n]]) => [i, u, n]);
  const step = (i, k, label, v, max) => `<div class="row"><span>${label}</span><div class="stepper"><button data-s="${i},${k},-1" aria-label="Kurangi" ${v <= 1 ? 'disabled' : ''}>−</button><b class="num">${v}</b><button data-s="${i},${k},1" aria-label="Tambah" ${v >= max ? 'disabled' : ''}>+</button></div></div>`;
  const draw = () => {
    const y = window.scrollY, s = L.personShare(b, claims());
    show(`${guest ? `<div class="top"><strong>Treksaurus</strong></div><h1>${esc(b.title)}</h1><p class="soft">${tgl(b.date)}. ${esc(b.host)} sudah membayar dulu. Pilih yang kamu pesan.</p>` : top('Pilih pesanan')}
    <section class="card"><label style="margin:0">${guest ? 'Nama kamu' : 'Nama'}<input id="nm" maxlength="40" value="${esc(name)}"></label></section>
    <section class="card">${b.items.map((it, i) => { const c = sel.get(i); return `<div class="pick"><button data-t="${i}" aria-pressed="${!!c}"><span class="box">${c ? '✓' : ''}</span><span class="name">${esc(it.n)}${it.q > 1 ? ` <span class="soft">×${it.q}</span>` : ''}</span><span class="num">${rp(it.p)}</span></button>${c ? `<div class="steps">${it.q > 1 ? step(i, 0, 'Jumlah saya', c[0], it.q) : ''}${step(i, 1, c[1] > 1 ? `Dibagi ${c[1]} orang` : 'Dibagi berapa orang?', c[1], 50)}</div>` : ''}</div>`; }).join('')}</section>
    ${guest ? `<div id="after"${sent ? '' : ' hidden'}><section class="card"><h2>Setelah mengirim</h2>${b.pay ? `<p>Bayar ke: <b>${esc(b.pay)}</b></p><button class="wide" id="cpay" style="margin:0">Salin cara bayar</button>` : ''}<div class="two"><button id="img">Bagikan gambar</button><button id="dl">Unduh gambar</button></div><button class="wide" id="mine">Catat ke pengeluaran saya</button></section></div>` : ''}
    <div class="bar"><div><div class="row"><span>${guest ? 'Bagian kamu' : 'Bagiannya'}${s.extra ? `<span class="soft"> termasuk ${s.extra > 0 ? 'pajak/biaya' : 'potongan'} ${rp(s.extra)}</span>` : ''}</span><b class="num" id="share-total" style="font-size:1.25rem">${rp(s.total)}</b></div>
    <button class="main" style="width:100%" id="ok">${guest ? `Kirim ke ${esc(b.host)} lewat WhatsApp` : 'Simpan'}</button></div></div>`);
    window.scrollTo(0, y);
    on('#nm', (e) => (name = e.value), 'input');
    on('[data-t]', (e) => { const i = +e.dataset.t; sel.has(i) ? sel.delete(i) : sel.set(i, [1, 1]); draw(); $(`[data-t="${i}"]`).focus({ preventScroll: true }); });
    on('[data-s]', (e) => { const [i, k, d] = e.dataset.s.split(',').map(Number), c = sel.get(i), max = k ? 50 : b.items[i].q; c[k] = Math.min(max, Math.max(1, c[k] + d)); draw(); });
    on('#ok', done); on('#cpay', () => copy(b.pay, 'Disalin'));
    const pic = () => { const c = claims(), t = L.personShare(b, c); return picture(`${name.trim()}, ${b.title}`, tgl(b.date), [...c.map((x) => [b.items[x[0]].n, rp(L.claimCost(b, x)), splitLabel(b.items[x[0]], x)]), ...(t.extra ? [['Pajak, biaya, diskon', rp(t.extra), '']] : [])], ['Bagian saya', rp(t.total)], b.pay); };
    on('#img', async () => shareImage(await pic(), b.title)); on('#dl', async () => download(await pic(), 'bagian-saya.png'));
    on('#mine', () => { const amount = L.personShare(b, claims()).total, s2 = db.spend.find((x) => x.bill === b.id); if (s2) s2.amount = amount; else db.spend.push({ id: uid(), name: b.title, amount, date: b.date || today(), cat: 'Makan', bill: b.id }); save(); toast('Masuk ke catatan pengeluaran di browser ini'); });
  };
  const done = () => {
    name = name.trim(); if (!name) { toast('Isi nama dulu'); return $('#nm').focus(); }
    const c = claims(); if (!c.length) return toast('Pilih minimal satu barang');
    if (!guest) { L.mergeReply(b, { u: who.u, v: b.v, name, c }); if (who.u === db.me.u) syncSpend(b); save(); return billView(b); }
    if (!db.me.name) { db.me.name = name; save(); }
    const s = L.personShare(b, c), code = L.encodeReply({ id: b.id, v: b.v, u: who.u, name, c });
    wa(`*${b.title}*, pesanan ${name}\n${c.map((x) => { const l = splitLabel(b.items[x[0]], x); return `• ${b.items[x[0]].n}${l ? ` (${l})` : ''}: ${rp(L.claimCost(b, x))}`; }).join('\n')}${s.extra ? `\n• Pajak, biaya, diskon: ${rp(s.extra)}` : ''}\n*Total: ${rp(s.total)}*\n\n${b.host}, ketuk untuk mencatat:\n${base}#r=${code}`, b.wa);
    sent = true; draw();
  };
  draw();
}

/* ---------- Gambar ---------- */
function picture(title, sub, rows, total, pay) {
  const W = 1080, P = 72, c = document.createElement('canvas'), x = c.getContext('2d'), F = 'system-ui, sans-serif';
  const fit = (s, max) => { s = String(s); if (x.measureText(s).width <= max) return s; while (s && x.measureText(s + '…').width > max) s = s.slice(0, -1); return s + '…'; };
  const hs = rows.map((r) => (r[2] ? 118 : 82));
  c.width = W; c.height = 250 + hs.reduce((a, b) => a + b, 0) + 130 + (pay ? 80 : 0) + 60;
  x.fillStyle = '#fffefa'; x.fillRect(0, 0, W, c.height); x.fillStyle = '#0f6b4f'; x.fillRect(0, 0, W, 16);
  const put = (s, px, y, font, col, align = 'left', max = W - 2 * P) => { x.font = `${font} ${F}`; x.fillStyle = col; x.textAlign = align; x.fillText(fit(s, max), px, y); };
  put(title, P, 120, '700 56px', '#1d2320'); put(sub, P, 175, '400 34px', '#5d6863');
  let y = 220;
  rows.forEach((r, i) => { x.fillStyle = '#dcdad0'; x.fillRect(P, y, W - 2 * P, 2); put(r[0], P, y + 54, '600 38px', '#1d2320', 'left', 620); put(r[1], W - P, y + 54, '600 38px', '#1d2320', 'right', 300); if (r[2]) put(r[2], P, y + 98, '400 30px', '#5d6863'); y += hs[i]; });
  x.fillStyle = '#1d2320'; x.fillRect(P, y, W - 2 * P, 4); put(total[0], P, y + 76, '700 44px', '#1d2320', 'left', 500); put(total[1], W - P, y + 76, '700 52px', '#0f6b4f', 'right', 430);
  if (pay) put(`Bayar ke: ${pay}`, P, y + 156, '400 34px', '#1d2320');
  return new Promise((ok) => c.toBlob(ok, 'image/png'));
}
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4); }
async function shareImage(blob, title) {
  const files = [new File([blob], 'patungan.png', { type: 'image/png' })];
  if (!navigator.canShare?.({ files })) { download(blob, 'patungan.png'); return toast('Browser ini tidak bisa membagikan gambar, jadi diunduh'); }
  try { await navigator.share({ files, title }); } catch (e) { if (e.name !== 'AbortError') { download(blob, 'patungan.png'); toast('Gagal membagikan, jadi diunduh'); } }
}

/* ---------- Pintu masuk ---------- */
function route() {
  const m = location.hash.match(/^#([br])=([A-Za-z0-9_-]+)$/);
  if (!m) return home();
  try {
    if (m[1] === 'r') { const b = takeReplies([m[2]]); history.replaceState(null, '', base); return b ? billView(b) : lost(); }
    const b = L.decodeBill(m[2]), own = db.bills.find((x) => x.id === b.id);
    if (own) return billView(own);
    pick(b, { u: db.me.u, name: db.me.name }, true);
  } catch { show(`${top('Link tidak lengkap')}<p>Minta pengirim membagikan ulang linknya. Mungkin terpotong saat disalin.</p>`); }
}
function lost() { show(`${top('Struk ini tidak ada di browser ini')}<p>Balasan ini untuk pembuat patungan. Kalau itu Anda, buka aplikasi di browser yang dipakai waktu memfoto struk, lalu pilih <b>Tempel balasan dari WhatsApp</b> dan tempel pesannya.</p>`); }
window.addEventListener('hashchange', route);
route();
syncSoon();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
