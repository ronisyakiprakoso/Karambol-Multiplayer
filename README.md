# Karambol Multiplayer

Game papan **Karambol** berbasis web yang mendukung **2 hingga 4 pemain**, dapat dimainkan bersama di **1 perangkat** (smartphone atau laptop), melawan **Bot cerdas**, maupun **multiplayer online real-time** antar perangkat melalui sistem **Room & Room Master**.

## Fitur Utama

- **Mode 1 Device (Lokal):** Bermain 2–4 pemain di satu smartphone atau laptop; pemain di sisi atas otomatis diputar 180° agar nyaman bermain berhadapan.
- **Mode Online Room (Real-Time):**
  - Buat room dan otomatis menjadi **Room Master** dengan kode unik 5 karakter serta tautan undangan (`?room=KODE`).
  - Room Master dapat mengatur kapasitas (`2P` / `3P` / `4P`), mode permainan, level Bot, menambahkan/menghapus Bot, mengeluarkan pemain, memulai game, dan rematch.
  - Sinkronisasi fisika dan giliran terpusat di server menggunakan **WebSocket**, lengkap dengan pengalihan otomatis Room Master jika host terputus.
- **Dua Mode Permainan:**
  - **Mode Poin (2–4P):** Bebas memasukkan keping apa pun (Putih `+10`, Hitam `+20`, Merah/Raja `+50`).
  - **Mode Klasik (2P / 4P):** Putih vs Hitam dengan aturan tutup Raja. Pada 4P, pemain yang duduk berhadapan menjadi satu tim.
- **Lawan Bot Cerdas:** Tiga tingkat kesulitan (**Santai**, **Cerdas**, **Pro**) dengan perhitungan bidikan geometris.
- **Kontrol Nyaman di HP & Laptop:**
  - **Smartphone:** Geser slider posisi (atau ketuk langsung garis sisi Anda), lalu tarik mundur gaco untuk membidik dan menembak.
  - **Laptop (Mouse):** Arahkan kursor untuk menampilkan garis bidik, klik & tahan tombol kiri di papan untuk mengisi tenaga, lalu lepas untuk menembak.
  - **Laptop (Keyboard):** `A`/`D` atau `←`/`→` menggeser gaco, `W`/`S` atau `↑`/`↓` memutar bidikan, tahan & lepas `Space` untuk menembak.
- **Efek Visual & Audio Kayu:** Tekstur papan kayu, efek benturan keping sintetis Web Audio API, dan penyimpanan statistik lokal di `localStorage`.

## Teknologi

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, HTML5 Canvas 2D
- **Backend Real-Time:** Express, Node.js, WebSocket (`ws`)
- **Pengembangan:** `tsx`

## Cara Menjalankan di Lokal

1. Pastikan Node.js versi terbaru sudah terpasang (disarankan Node.js 22+).
2. Instal dependensi:
   ```bash
   npm install
   ```
3. Jalankan server pengembangan (Express + Vite + WebSocket di port `3000`):
   ```bash
   npm run dev
   ```
4. Buka di browser:
   ```
   http://localhost:3000
   ```

## Skrip Tersedia

- `npm run dev` — Menjalankan server dev (Express + Vite middleware + WebSocket `/ws`).
- `npm run build` — Membangun frontend produksi ke folder `dist/`.
- `npm run start` — Menjalankan server produksi (`node server.ts`).
- `npm run lint` — Pengecekan tipe TypeScript (`tsc --noEmit`).

## Struktur Folder Utama

```text
├── server.ts                  # Entry point Express + HTTP + WebSocket (/ws)
├── server/
│   └── rooms.ts               # Manajemen room, Room Master, & fisika server-authoritative
├── src/
│   ├── App.tsx                # Shell utama, koneksi WS, & kontrol input
│   ├── components/
│   │   ├── TitleScreen.tsx    # Layar utama (tab 1 Device / Online Room)
│   │   ├── RoomLobby.tsx      # Lobby room & pengaturan Room Master
│   │   └── GameOverlays.tsx   # HUD skor, slider gaco, Pause, & layar kemenangan
│   └── game/
│       ├── engine.ts          # Renderer papan, input sentuh/mouse/keyboard, & fisika lokal
│       ├── netClient.ts       # Client WebSocket dengan auto-reconnect
│       ├── netTypes.ts        # Tipe protokol pesan client ↔ server
│       ├── audio.ts           # Efek suara kayu prosedural (Web Audio API)
│       ├── storage.ts         # Preferensi & statistik lokal
│       └── types.ts           # Tipe & konstanta permainan
└── package.json
```
