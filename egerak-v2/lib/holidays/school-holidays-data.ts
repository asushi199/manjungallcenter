import type { HolidayRange } from "./types";

/**
 * Kalendar cuti sekolah KPM untuk Kumpulan B (termasuk Perak — rujukan PPD).
 * Kemas kini setiap tahun mengikut surat siaran / kalendar rasmi KPM.
 * @see https://www.moe.gov.my/
 *
 * Auto-sync penuh tidak tersedia — gunakan scripts/sync-holidays.ts sebagai panduan.
 */
export const SCHOOL_HOLIDAY_RANGES: HolidayRange[] = [
  // 2025 — sesi 2025/2026, Kumpulan B
  {
    start: "2025-05-29",
    end: "2025-06-09",
    name: "Cuti Penggal 1, Sesi 2025/2026",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2025-09-13",
    end: "2025-09-21",
    name: "Cuti Penggal 2, Sesi 2025/2026",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2025-12-20",
    end: "2026-01-11",
    name: "Cuti Akhir Persekolahan Sesi 2025/2026",
    note: "Cuti sekolah KPM",
  },
  // 2026 — Kumpulan B
  {
    start: "2026-03-21",
    end: "2026-03-29",
    name: "Cuti Penggal 1, Tahun 2026",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2026-05-23",
    end: "2026-06-07",
    name: "Cuti Pertengahan Tahun 2026",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2026-08-29",
    end: "2026-09-06",
    name: "Cuti Penggal 2, Tahun 2026",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2026-12-05",
    end: "2026-12-31",
    name: "Cuti Akhir Persekolahan Tahun 2026",
    note: "Cuti sekolah KPM",
  },
  // 2027 — Kumpulan B (Kalendar Akademik Tahun 2027, Lampiran B)
  {
    start: "2027-03-06",
    end: "2027-03-14",
    name: "Cuti Penggal 1, Tahun 2027",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2027-05-22",
    end: "2027-06-06",
    name: "Cuti Pertengahan Tahun 2027",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2027-08-28",
    end: "2027-09-05",
    name: "Cuti Penggal 2, Tahun 2027",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2027-12-04",
    end: "2027-12-31",
    name: "Cuti Akhir Persekolahan Tahun 2027",
    note: "Cuti sekolah KPM",
  },
  // 2027 — cuti tambahan perayaan KPM, Kumpulan B (Lampiran C); bukan cuti umum
  {
    start: "2027-02-05",
    end: "2027-02-05",
    name: "Cuti Tambahan KPM – Tahun Baru Cina",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2027-02-09",
    end: "2027-02-12",
    name: "Cuti Tambahan KPM – Tahun Baru Cina",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2027-05-18",
    end: "2027-05-19",
    name: "Cuti Tambahan KPM – Hari Raya Haji",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2027-05-21",
    end: "2027-05-21",
    name: "Cuti Tambahan KPM – Hari Wesak",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2027-10-27",
    end: "2027-10-27",
    name: "Cuti Tambahan KPM – Deepavali",
    note: "Cuti sekolah KPM",
  },
  {
    start: "2027-10-29",
    end: "2027-10-29",
    name: "Cuti Tambahan KPM – Deepavali",
    note: "Cuti sekolah KPM",
  },
];
