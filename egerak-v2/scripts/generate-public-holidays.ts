/**
 * Jana data cuti umum Perak ke fail TypeScript statik.
 *   npx tsx scripts/generate-public-holidays.ts
 *
 * Output: lib/holidays/public-holidays-data.ts
 *
 * Jalankan setiap awal tahun (atau apabila ada perubahan cuti Perak)
 * dan commit fail yang dijana. Ini elak `date-holidays` (~10MB) masuk
 * dalam bundle runtime Vercel.
 */
import Holidays from "date-holidays";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

/** Tahun semasa + 2 tahun ke depan (cukup untuk navigasi pengguna). */
const NOW_YEAR = new Date().getFullYear();
const YEARS = [NOW_YEAR - 1, NOW_YEAR, NOW_YEAR + 1, NOW_YEAR + 2];

const hd = new Holidays("MY", "08"); // 08 = Perak

type Row = { date: string; name: string };

/**
 * Tahun yang jadual rasminya sudah diterbitkan: guna senarai ini, bukan anggaran `date-holidays`.
 * Tambah tahun baharu apabila JPM menerbitkan Jadual Hari Kelepasan Am.
 */
const OFFICIAL_BY_YEAR: Record<number, Row[]> = {
  // https://www.kabinet.gov.my/storage/2026/08/HKA_2027.pdf (lajur Perak)
  // "Cuti ganti" tiada dalam jadual JPM: hari kelepasan jatuh pada Ahad, diganti hari bekerja berikutnya.
  // 8 Jun belum disahkan: KPM masih mengiranya hari persekolahan.
  2027: [
    { date: "2027-01-01", name: "Hari Tahun Baru" },
    { date: "2027-01-22", name: "Hari Thaipusam" },
    { date: "2027-02-06", name: "Tahun Baru Cina" },
    { date: "2027-02-07", name: "Tahun Baru Cina" },
    { date: "2027-02-08", name: "Cuti ganti Tahun Baru Cina" },
    { date: "2027-02-24", name: "Hari Nuzul Al-Quran" },
    { date: "2027-03-10", name: "Hari Raya Aidil Fitri" },
    { date: "2027-03-11", name: "Hari Raya Aidil Fitri" },
    { date: "2027-05-01", name: "Hari Pekerja" },
    { date: "2027-05-17", name: "Hari Raya Haji" },
    { date: "2027-05-20", name: "Hari Wesak" },
    { date: "2027-06-06", name: "Awal Muharram" },
    { date: "2027-06-07", name: "Hari Keputeraan Yang di-Pertuan Agong" },
    { date: "2027-06-08", name: "Cuti ganti Awal Muharram (belum disahkan)" },
    { date: "2027-08-15", name: "Hari Keputeraan Nabi Muhammad S.A.W." },
    { date: "2027-08-16", name: "Cuti ganti Hari Keputeraan Nabi Muhammad S.A.W." },
    { date: "2027-08-31", name: "Hari Kebangsaan" },
    { date: "2027-09-16", name: "Hari Malaysia" },
    { date: "2027-10-28", name: "Deepavali" },
    { date: "2027-11-05", name: "Hari Keputeraan Sultan Perak" },
    { date: "2027-12-25", name: "Hari Krismas" },
  ],
};

const rows: Row[] = [];

for (const year of YEARS) {
  const official = OFFICIAL_BY_YEAR[year];
  if (official) {
    rows.push(...official);
    continue;
  }
  const list = hd.getHolidays(year);
  for (const h of list) {
    if (h.type !== "public" && h.type !== "bank") continue;
    rows.push({
      date: h.date.slice(0, 10),
      name: h.name.replace(/ \(.*\)$/, ""),
    });
  }
}

rows.sort((a, b) => a.date.localeCompare(b.date));

const fileContent = `/**
 * AUTO-GENERATED oleh scripts/generate-public-holidays.ts
 * JANGAN edit secara manual. Jalankan semula skrip untuk kemas kini:
 *   npx tsx scripts/generate-public-holidays.ts
 *
 * Tahun diliputi: ${YEARS.join(", ")}
 * Sumber: jadual rasmi JPM (${Object.keys(OFFICIAL_BY_YEAR).join(", ")}); tahun lain date-holidays (MY/Perak) — dijana ${new Date().toISOString().slice(0, 10)}
 */

export type PublicHolidayRow = {
  date: string;
  name: string;
};

export const PERAK_PUBLIC_HOLIDAYS: readonly PublicHolidayRow[] = ${JSON.stringify(rows, null, 2)};
`;

const outPath = join(process.cwd(), "lib", "holidays", "public-holidays-data.ts");
writeFileSync(outPath, fileContent, "utf8");

console.log(`Wrote ${rows.length} holidays for ${YEARS.length} years to ${outPath}`);
