# Paste this into a fresh chat window

The context of the window that deployed the site is full. Two jobs remain, and the first one
matters far more than the second.

```
Lanjutkan project Sahamz di /home/amruhar2/PROJECT/sahamz.

Baca dulu, berurutan:
  1. HANDOFF.md         — cara masuk, dan "Current position"
  2. TASKS.md           — status semua task; mulai dari UX-007 di Phase 9
  3. docs/PRD.md §1, §3, §4.1, §6, §8  — apa yang produk ini janjikan dan tolak
  4. docs/DECISIONS.md ADR-011, ADR-018, ADR-019 — kenapa tidak ada rekomendasi
  5. docs/DESIGN_SYSTEM.md

Situs sudah live di https://sahamz.space (Phase 8 selesai, 1238 tests, verify-deploy.sh
hijau). Database ada di vps5 di balik tunnel:
  ssh -o ServerAliveInterval=30 -o ServerAliveCountMax=6 -o ExitOnForwardFailure=yes \
      -f -N -L 5433:127.0.0.1:5433 vps5
DATABASE_URL ada di .env.vps5 (bukan .env). Verifikasi: npm run check:all

TUGAS 1 — UX-007 (ini yang penting).
Pemilik produk, yaitu pembaca awam yang jadi target utama, membuka situs live dan tidak
paham cara membacanya. Katanya: "jelek banget tampilannya", "saya benar-benar gapaham cara
bacanya sebagai orang awam", "sangat amat pusing", dan ia menanyakan saham mana yang akan
naik dan ke mana harus menaruh uang. Kriteria 5 detik di PRD.md §8 GAGAL pada pembaca
sungguhan pertamanya.

Yang TIDAK boleh dilakukan: menambah rekomendasi, skor arah, verdict, atau apa pun yang
menjawab "beli yang mana". Phase 5 mengukur bahwa produk ini tidak bisa mengetahuinya
(skill -5,09%), dan ADR-011/018/019 melarangnya. Jangan mengarang angka yang datanya
sendiri membantah.

Yang harus dilakukan: bicara dengan pemilik dulu, dalam bahasa Indonesia sederhana, untuk
memutuskan arah UX-007 dan pertanyaan desain yang terbuka di TASKS.md. Baru menulis kode.

TUGAS 2 — DEPLOY-006, rilis otomatis dari GitHub.
Kunci deploy sudah dibuat dan sudah dipasang di server: ~/.ssh/sahamz_deploy (privat) dan
~/.ssh/sahamz_deploy.pub (sudah ada di authorized_keys vps5, sudah diuji bisa masuk).
Pemilik tinggal menambahkan tiga secret di GitHub (lihat di bawah), lalu verifikasi alurnya
berjalan: push ke main -> CI -> Deploy -> /api/health hijau.

JANGAN pernah menulis atribusi AI di commit, PR, atau dokumen apa pun.
Pemilik bukan programmer: laporkan dalam bahasa Indonesia biasa, tanpa istilah teknis, dan
ambil keputusan teknis sendiri.
```

## What the owner must do once, by hand

GitHub → the `sahamz` repository → **Settings** → **Secrets and variables** → **Actions** →
**New repository secret**, three times:

| Name | Value |
|---|---|
| `SSH_HOST` | `43.156.80.41` |
| `SSH_USER` | `ubuntu` |
| `SSH_PRIVATE_KEY` | the whole contents of `~/.ssh/sahamz_deploy`, including the `BEGIN`/`END` lines |

To copy the private key on the laptop: `cat ~/.ssh/sahamz_deploy` — select all of it, including
both marker lines. It is a key made only for this deployment; it is not the owner's personal
SSH key, and it can be revoked by deleting its line from `~/.ssh/authorized_keys` on vps5.
