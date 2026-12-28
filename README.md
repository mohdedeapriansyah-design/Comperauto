# Double SO Comparator Pro

## Cara pakai
1. Pilih **MODE 1 FILE** atau **MODE 2 FILE**.
2. Unggah file. Periksa ringkasan Group A dan Group B.
3. Jika ada SKU duplikat, quantity kosong, atau baris tanpa grup jelas, tentukan perlakuannya.
4. Tekan **ANALISA SEKARANG**, lalu **EXPORT EXCEL** bila perlu.

Contoh file ada di folder `contoh/`.

## Menjalankan di Acode (Android)
1. Ekstrak ZIP dengan aplikasi File Manager.
2. Di Acode: menu > **Open folder** > pilih folder `double-so-comparator`.
3. Buka `index.html`, tekan tombol **Run (▶)**.
4. Jika upload atau unduhan tidak jalan di preview Acode, buka alamat preview tersebut di Chrome
   (Acode tetap berjalan di belakang), atau pakai versi GitHub Pages.

## Menjalankan di VS Code
Buka folder, pasang ekstensi **Live Server**, klik kanan `index.html` > **Open with Live Server**.
Bisa juga klik dua kali `index.html`.

## Upload ke GitHub Pages
1. Buat akun di github.com, lalu **New repository** (mis. `double-so`), pilih **Public**.
2. **Add file > Upload files**, unggah `index.html`, `style.css`, `app.js` (di root, bukan di dalam folder), lalu **Commit changes**.
3. **Settings > Pages > Source: Deploy from a branch > main / (root) > Save**.
4. Tunggu 1-2 menit. Alamatnya: `https://NAMAAKUN.github.io/double-so/`

Halaman GitHub Pages bersifat publik, tetapi file Excel yang dipilih pengguna tidak ikut terunggah.
Jangan commit file SO asli ke repository.

## Hasil SO
Bila Qty A = Qty B, Hasil SO terisi otomatis. Bila berbeda, isi angka fisik di sheet **Recount Priority**,
kolom **Hasil Hitung Ulang**. Kolom Hasil SO di **Semua Perbandingan** dan totalnya ikut terisi.

## Internet
SheetJS, Chart.js, Font Awesome, dan font Inter diambil dari CDN, jadi perlu internet saat halaman dibuka.
Data Excel tetap diproses di perangkat. Untuk pemakaian offline, unduh `xlsx.full.min.js` dan `chart.umd.min.js`,
taruh di folder yang sama, lalu ganti alamat di `index.html` (dan `XLSX_URL` di `app.js` dengan alamat lengkapnya).

## Aturan hitung
- Header dicari di 30 baris pertama. `qtyFix` diutamakan di atas kolom quantity lain.
- Pencocokan: Odoo Code; SAP Code bila Odoo kosong di salah satu sisi; Barcode bila keduanya tidak bisa dipakai.
  Pencocokan yang ambigu tidak dipaksakan. Nama produk tidak dipakai.
- Selisih = B − A (mengikuti format laporan Anda). Persentase selisih = |A − B| / nilai terbesar dari A dan B.
- Agreement/Discrepancy Rate hanya dari SKU yang ada di kedua grup.
- Total absolute variance dan Recount Priority ikut menghitung SKU yang hanya ada di satu grup (dibandingkan dengan 0).
- Kode yang disimpan sebagai angka di Excel tanpa format nol sudah kehilangan nol depannya di file sumber.
  Simpan kolom kode sebagai **Text**.
- Export: Ringkasan, Qty Berbeda, Hanya Group A, Hanya Group B, Semua Perbandingan, Recount Priority,
  serta Perlu Verifikasi dan Catatan Data bila ada isinya.
