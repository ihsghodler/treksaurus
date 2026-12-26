import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';

test('angka rupiah', () => {
  for (const [s, n] of [['25.000', 25000], ['25,000.00', 25000], ['Rp 1.250.000,00', 1250000], ['3100', 3100], ['-5.000', -5000], ['(5.000)', -5000]]) assert.equal(L.parseMoney(s), n, s);
  assert.equal(L.normalizePhone('0812-3456-7890'), '6281234567890');
  assert.equal(L.normalizePhone('+62 812 3456 7890'), '6281234567890');
});

test('struk restoran: jumlah di depan, pajak + servis', () => {
  const r = L.parseReceipt(`WARUNG BU TINI
Jl. Melati No 12190
Tgl 24/12/2026 19:32
2 Nasi Goreng Spesial 70.000
1 Pizza Margherita 90.000
3 Es Teh Manis 24.000
Subtotal 184.000
Service 5% 9.200
PB1 10% 19.320
TOTAL 212.520
Tunai 250.000
Kembali 37.480`);
  assert.equal(r.title, 'WARUNG BU TINI'); assert.equal(r.date, '2026-12-24');
  assert.deepEqual(r.items, [{ n: 'Nasi Goreng Spesial', q: 2, p: 70000 }, { n: 'Pizza Margherita', q: 1, p: 90000 }, { n: 'Es Teh Manis', q: 3, p: 24000 }]);
  assert.equal(r.total, 212520); assert.equal(L.billTotal(r), 212520);
});

test('struk minimarket: jumlah + harga satuan, PPN sudah termasuk', () => {
  const r = L.parseReceipt(`INDOMARET
INDOMIE GRG SPC 3 3100 9,300
AQUA 600ML 2 3500 7,000
HARGA JUAL : 16,300
TOTAL : 16,300
TUNAI : 20,000
KEMBALI : 3,700
PPN : 1,615`);
  assert.deepEqual(r.items, [{ n: 'INDOMIE GRG SPC', q: 3, p: 9300 }, { n: 'AQUA 600ML', q: 2, p: 7000 }]);
  assert.deepEqual(r.extras, []); assert.equal(r.total, 16300);
});

test('struk dua baris + diskon', () => {
  const r = L.parseReceipt(`KOPI SENJA
Kopi Susu Aren
2 x 22.000 44.000
Roti Bakar
1 x 25.000 25.000
Diskon -9.000
Total Bayar Rp 60.000`);
  assert.deepEqual(r.items, [{ n: 'Kopi Susu Aren', q: 2, p: 44000 }, { n: 'Roti Bakar', q: 1, p: 25000 }]);
  assert.equal(L.billTotal(r), 60000); assert.equal(r.total, 60000);
});

const bill = () => ({ id: 'abc', v: 1, title: 'Warung é 🍕', date: '2026-12-24', host: 'Lia', wa: '6281234567890', pay: 'BCA 123',
  items: [{ n: 'Nasi', q: 2, p: 70000 }, { n: 'Pizza', q: 1, p: 90000 }], extras: [{ n: 'Pajak', a: 16000 }], claims: [] });

test('porsi: pajak proporsional, jumlah semua orang = total', () => {
  const b = bill();
  const A = [[0, 1, 1], [1, 1, 3]], B = [[0, 1, 1], [1, 1, 3]], C = [[1, 1, 3]];
  const s = [A, B, C].map((c) => L.personShare(b, c).total);
  assert.deepEqual(s, [71500, 71500, 33000]); assert.equal(s[0] + s[1] + s[2], L.billTotal(b));
  b.claims = [A, B, C].map((c, i) => ({ u: '' + i, c }));
  assert.deepEqual(L.coverage(b).map((x) => x.state), ['pas', 'pas']);
  b.claims.pop();
  assert.equal(L.coverage(b)[1].state, 'kurang');
});

test('link bolak-balik, balasan digabung, isi ngawur ditolak', () => {
  const b = bill();
  const d = L.decodeBill(L.encodeBill(b));
  assert.deepEqual(d, b);
  const r = { id: 'abc', v: 1, u: 'u1', name: 'Budi', c: [[0, 1, 1]] };
  const code = L.encodeReply(r);
  assert.deepEqual(L.findReplies(`halo https://x/#r=${code}\nlagi https://x/#r=${code}`), [code, code]);
  assert.ok(L.mergeReply(b, L.decodeReply(code)).ok);
  b.claims[0].paid = true;
  assert.ok(L.mergeReply(b, r).ok); assert.equal(b.claims[0].paid, true);
  assert.ok(L.mergeReply(b, { ...r, c: [[1, 1, 2]] }).ok);
  assert.equal(b.claims.length, 1); assert.equal(b.claims[0].paid, false);
  assert.equal(L.mergeReply(b, { ...r, v: 2 }).ok, false);
  assert.equal(L.mergeReply(b, { ...r, c: [[0, 9, 1]] }).ok, false);
  assert.throws(() => L.decodeBill(L.encodeBill(b).slice(0, -5)));
  assert.throws(() => L.decodeReply(L.encodeReply({ ...r, c: [[0, 1, 0]] })));
});

test('csv aman', () => assert.equal(L.csv([['=1+1', 'a,b', -5]]), `'=1+1,"a,b",-5`));

test('tanggal Sheets bolak-balik', () => {
  assert.equal(L.toSerial('2026-12-24'), 46380); assert.equal(L.fromSerial(46380), '2026-12-24');
  assert.equal(L.fromSerial('24/12/2026'), '2026-12-24'); assert.equal(L.fromSerial('31/02/2026'), ''); assert.equal(L.fromSerial('besok'), '');
});

test('baris Sheets bolak-balik, isi rusak ditolak', () => {
  const s = { id: 'a', date: '2026-12-24', name: '=HYPERLINK("x")', cat: 'Makan', amount: 5000, bill: 'b1', m: 7 };
  assert.deepEqual(L.spendFromRow(L.spendRow(s)), s);
  assert.deepEqual(L.spendFromRow(['', '', 'Parkir', '', '5.000'], () => 'baru', '2026-12-26'), { id: 'baru', date: '2026-12-26', name: 'Parkir', cat: 'Lainnya', amount: 5000, m: 0 });
  assert.equal(L.spendFromRow(['x', 46380, 'Tes', '', 'lima ribu']), null);
  const b = { ...bill(), m: 3, claims: [{ u: 'u', name: 'Budi', c: [[0, 1, 2]], paid: true }] }, row = L.billRow(b, 'aku');
  assert.deepEqual(L.billFromRow(row), b);
  assert.equal(L.billFromRow([...row.slice(0, 5), row[5].replace('[0,1,2]', '[9,1,2]'), 3]), null);
  assert.equal(L.billFromRow([...row.slice(0, 5), 'xx']), null);
});

test('gabungan tiga arah', () => {
  const k = (x) => x.t, x = (id, t, m = 0) => ({ id, t, m }), ids = (r) => r.out.map((o) => o.id + o.t).sort().join(' ');
  let r = L.merge3([x('a', 1), x('b', 1)], [x('c', 1)], {}, k); assert.equal(ids(r), 'a1 b1 c1'); assert.ok(r.push && r.pulled);
  r = L.merge3([x('a', 1)], [x('a', 1), x('b', 1)], { a: 1, b: 1 }, k); assert.equal(ids(r), 'a1'); assert.ok(r.push); // dihapus di HP
  r = L.merge3([x('a', 1), x('b', 1)], [x('a', 1)], { a: 1, b: 1 }, k); assert.equal(ids(r), 'a1'); assert.ok(!r.push && r.pulled); // dihapus di Sheets
  r = L.merge3([x('a', 2), x('b', 1)], [x('b', 1)], { a: 1, b: 1 }, k); assert.equal(ids(r), 'a2 b1'); // dihapus di sana, diubah di sini
  r = L.merge3([x('a', 1, 9)], [x('a', 2, 0)], { a: 1 }, k); assert.equal(ids(r), 'a2'); // diubah langsung di Sheets
  r = L.merge3([x('a', 2, 9)], [x('a', 3, 5)], { a: 1 }, k); assert.equal(ids(r), 'a2');
  r = L.merge3([x('a', 2, 4)], [x('a', 3, 5)], { a: 1 }, k); assert.equal(ids(r), 'a3');
  r = L.merge3([x('a', 1)], [x('a', 1)], { a: 1 }, k); assert.ok(!r.push && !r.pulled);
  const many = ['a', 'b', 'c', 'd'].map((i) => x(i, 1)); r = L.merge3(many, [], { a: 1, b: 1, c: 1, d: 1 }, k); assert.equal(r.out.length, 4); assert.ok(r.push);
});
