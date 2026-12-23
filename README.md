# Karambol

Game papan **Karambol** berbasis web untuk **2 hingga 4 pemain** dalam **1 perangkat** (smartphone atau laptop), lengkap dengan **Bot cerdas** dan musik latar santai.

## Fitur Utama

- **Main 2–4 Pemain di 1 Perangkat:** Pemain di sisi atas otomatis diputar 180° agar nyaman bermain berhadapan di smartphone atau tablet.
- **Dua Mode Permainan:**
  - **Mode Poin (2–4P):** Bebas memasukkan keping apa pun (Putih `+10`, Hitam `+20`, Merah/Raja `+50`).
  - **Mode Klasik (2P / 4P):** Putih vs Hitam dengan aturan tutup Raja. Pada 4P, pemain yang duduk berhadapan menjadi satu tim.
- **Lawan Bot Cerdas:** Tiga tingkat kesulitan (**Santai**, **Cerdas**, **Pro**) dengan perhitungan bidikan geometris.
- **Kontrol Nyaman di HP & Laptop:**
  - **Smartphone:** Geser slider posisi (atau ketuk langsung garis sisi Anda), lalu tarik mundur gaco untuk membidik dan menembak.
  - **Laptop (Mouse):** Arahkan kursor untuk menampilkan garis bidik, klik & tahan tombol kiri di papan untuk mengisi tenaga, lalu lepas untuk menembak.
  - **Laptop (Keyboard):** `A`/`D` atau `←`/`→` menggeser gaco, `W`/`S` atau `↑`/`↓` memutar bidikan, tahan & lepas `Space` untuk menembak.
- **Audio & Musik Latar:** Efek benturan kayu prosedural (Web Audio API) dan musik latar santai bernuansa lounge dengan tombol kontrol musik & suara terpisah.
- **Statistik Lokal:** Preferensi dan rekor skor tersimpan otomatis di `localStorage`.

## Teknologi

- React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, HTML5 Canvas 2D, Web Audio API

## Cara Menjalankan di Lokal

```bash
npm install
npm run dev
```

## Skrip Tersedia

- `npm run dev` — Menjalankan server dev Vite.
- `npm run build` — Membangun aplikasi produksi ke folder `dist/`.
- `npm run preview` — Meninjau hasil build produksi.
- `npm run lint` — Pengecekan tipe TypeScript (`tsc --noEmit`).
