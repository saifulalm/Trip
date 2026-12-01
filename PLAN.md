# Panel Presisi — redesign panel admin + pencarian angkutan umum

## Brief (5 baris)
- Untuk staf admin Seayoulatertrip yang menyusun galeri destinasi dan memeriksa booking dari ponsel.
- Tugas tiap layar: Galeri = menyusun urutan portofolio tanpa ragu; Angkutan Umum = menemukan halte/stasiun/dermaga terdekat untuk sebuah destinasi.
- Mood: presisi, tenang, operasional.
- Arah terpilih: **Panel Presisi** (kanvas terang #F4F6F9, kartu abu lembut bertepi tegas, aksen biru #1D6AE5, radius 8, sans Jakarta Sans + Inter).
- Yang diingat: setiap blok punya label, garis tepi, dan status yang terbaca — tidak ada lagi blok putih yang menyatu dengan latar.

## Goal dan pengguna
Admin trip (1–3 orang) mengelola 8 destinasi, booking, dan kanal marketing. "Berhasil" = halaman Galeri jelas dalam sekali lihat (apa yang disusun, status tiap kartu, aksi yang tersimpan), dan pencarian angkutan umum memberi hasil nyata dari OpenStreetMap tanpa keluar panel.

## Scope
Di dalam:
- Skin admin "Panel Presisi" (tokens, tipografi, kartu, tabel, form, sidebar, topbar; mode gelap tetap ada).
- Redesign halaman Galeri Destinasi: hierarki 3 langkah, kartu portofolio berlabel posisi + status + unggulan, urutan benar-benar tersimpan, aksi keyboard, empty state.
- Halaman admin baru `/admin/angkutan`: pencarian halte/stasiun/dermaga (juga hotel/restoran) dari OpenStreetMap Overpass, dengan loading, kosong, error + retry, dan atribusi ODbL.

Di luar (sekarang): pencarian di situs publik, perubahan skema database, penggantian penyedia peta, penghapusan massal destinasi (tetap lewat halaman Destinasi).

## Arsitektur
- Express 4 + EJS (sudah ada); satu layout admin `views/layouts/admin.ejs`.
- Token desain di `public/css/admin-presisi.css` yang dimuat terakhir: menimpa token `--a-*` / `--a2-*` pada `.admin-body`, jadi semua halaman admin ikut tanpa menulis ulang aturan.
- Geo: `src/services/osm/*` (Overpass + Nominatim, cache 10 menit, fallback mirror) — tanpa dependensi baru, data OpenStreetMap ODbL.
- Rute: `GET /admin/angkutan` (server-render hasil), `GET /admin/angkutan/cari` (potongan HTML untuk pembaruan di tempat tanpa muat ulang), `POST /admin/galeri/urutan`, `POST /admin/galeri/unggulan` (JSON + CSRF).
- Data: `data/db.json`; urutan destinasi = urutan array `destinations`; unggulan = `destination.featured`.

## Risiko dan asumsi
- Jaringan sandbox memblokir Google Fonts dan tile OSM; font memakai fallback sistem, peta tidak ditampilkan (hasil berupa daftar).
- Overpass bisa lambat/limit; permintaan dibatasi timeout dan cache, error ditampilkan dengan tombol coba lagi.
- Preferensi aksen global (Pengaturan) tetap berlaku di situs publik; panel memakai aksen biru Panel Presisi.

## Phase 1: Panel Presisi + Galeri jelas + Angkutan Umum
Goal: admin membuka panel, melihat galeri yang terbaca, menyusun urutan yang tersimpan, dan mencari angkutan umum terdekat.
- [x] Token & skin "Panel Presisi" untuk seluruh panel (terang + gelap)
- [x] Halaman Galeri Destinasi ditata ulang: header, 3 langkah, kartu posisi/status/unggulan
- [x] Simpan urutan dan toggle unggulan benar-benar menulis ke data
- [x] Halaman `/admin/angkutan` + menu sidebar, hasil Overpass dengan state lengkap
- [x] Verifikasi: syntax check, uji admin, browser 390 px & 1280 px

Acceptance: `/admin/galeri` menampilkan kartu berciri tegas dengan nomor posisi dan status; menekan "Simpan Urutan" mengubah urutan destinasi di `/admin/destinasi`; `/admin/angkutan` menampilkan halte terdekat untuk destinasi terpilih, dan pesan jelas saat kosong/gagal.

Status: **selesai** (1 Des 2026).
- Galeri: Enter pada tombol "Turunkan …" mengubah urutan, chip berubah "Belum disimpan" → "Tersimpan"; urutan `data/db.json` sama dengan baris di `/admin/destinasi`.
- Angkutan: Pulau Weh (radius 3 km) menampilkan 11 titik (halte, terminal, dermaga) lengkap dengan jarak, estimasi jalan kaki, tautan OSM, dan atribusi ODbL; state kosong, gagal + coba lagi, serta loading sudah ada.
- Uji: `node scripts/wa-check.js` exit 0, `npm run test:admin-layout` LULUS, `npm run test:e2e:redesign` LULUS; browser 1280 px & 390 px tanpa overflow horizontal, teks terpotong, atau kontras rendah.

## Phase 2: Peta mini + filter lanjutan
Goal: hasil angkutan bisa dibaca di peta dan disaring per jenis.
- [x] Peta mini Leaflet pada hasil angkutan (penanda lingkaran, fitBounds, atribusi ODbL)
- [x] Leaflet di-host sendiri di `public/vendor/leaflet/`; tile lewat proxy server `GET /admin/angkutan/tile/:z/:x/:y.png` (cache 7 hari)
- [x] Filter jenis angkutan: Bus & angkutan, Feri & dermaga, Ojek & taksi (queri Overpass per jenis, ikut cache dan tautan ulang)
- [x] Tautan "Buka rute" per hasil ke Google Maps (titik awal → tujuan)
- [x] Verifikasi: check, uji geo, uji layout, browser 390 px & 1280 px

Status: **selesai** (1 Des 2026).
- Peta: hasil Pulau Weh (11 titik) menampilkan peta 260 px dengan 11 penanda dan 6 tile termuat lewat proxy; peta hilang saat hasil kosong/gagal.
- Filter: memilih "Feri & dermaga" lalu mencari memuat ulang hasil tanpa muat ulang halaman (`/admin/angkutan/cari`); jenis ikut tersimpan di tautan "Cari 5 km lagi" dan "Coba lagi".
- Rute: tiap baris hasil punya "Buka rute" berisi koordinat titik awal dan tujuan.
- Uji: `node scripts/wa-check.js` exit 0, `node scripts/geo-trip.test.js` 24 lulus / 0 gagal, `npm run test:admin-layout` LULUS, `npm run test:e2e:redesign` LULUS; browser 1280 px & 390 px tanpa overflow horizontal, teks terpotong, atau kontras rendah.
- Catatan: pencarian pertama Overpass bisa ~40 detik (hasil berikutnya dari cache); sandbox memblokir Google Fonts sehingga panel memakai font fallback.
