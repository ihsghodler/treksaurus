# Treksaurus

Prototipe: foto struk, bagi per barang, tagih lewat WhatsApp, dan catat pengeluaran sendiri. Web statis (PWA), tanpa server sendiri. Catatan bisa disimpan ke Google Sheet milik pengguna.

## Alurnya
1. Penagih memfoto struk dan mengoreksi hasil bacanya.
2. Satu link dikirim ke grup WhatsApp. Isi struk ada di dalam link itu, setelah tanda `#`, jadi tidak ikut terkirim ke server hosting.
3. Tiap teman membuka link, memilih pesanannya, lalu mengirim hasilnya lewat WhatsApp.
4. Penagih mengetuk link di pesan itu, dan pilihan teman tercatat di struknya.

## Membaca struk
- **Di HP** (bawaan): Tesseract, foto tidak keluar dari perangkat.
- **Tempel teks**: jawaban dari ChatGPT/Gemini/Claude, atau teks dari Google Lens / Teks Langsung.
- **Kunci API Gemini sendiri** (opsional): diisi di Pengaturan, disimpan di browser itu saja.

## Google Sheets
Isi `GOOGLE_CLIENT_ID` di `config.js` (selama kosong, fiturnya disembunyikan). Di Google Cloud Console:
1. Aktifkan **Google Sheets API** dan **Google Drive API**.
2. Buat OAuth client jenis **Web application** dengan *Authorized JavaScript origin* `https://ihsghodler.github.io`. Client secret tidak dipakai.

Izin yang diminta hanya `drive.file`: file yang dibuat aplikasi ini. Data digabung tiga arah per baris (`merge3` di `logic.js`), jadi perubahan dari HP lain atau langsung di tab Pengeluaran ikut terbaca. Token berlaku sekitar satu jam, lalu pengguna menekan **Sambungkan** lagi.

## Batasan
- Tanpa Google Sheets, data hanya ada di browser yang dipakai. Menghapus data browser menghapus catatan.
- Teman tidak melihat pilihan teman lain secara langsung; penagih yang melihat barang tanpa pemilik atau yang dipilih dobel.
- Siapa pun yang memegang link bisa membaca isi struk, nomor WhatsApp, dan cara bayar penagih.

## Menjalankan
`npm start` lalu buka http://localhost:8080. Tes: `npm test`.

`vendor/` berisi tesseract.js 7.0.0 dan data bahasa Indonesia (Apache-2.0).
