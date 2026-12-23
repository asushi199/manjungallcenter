"use server";

import { and, asc, eq, gte, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { withDbTimeout } from "@/lib/db-timeout";
import { auditLog, pergerakan, sektors, takwimAktiviti } from "@/lib/schema";
import { parseLocalInput } from "@/lib/dates";
import { requireUser } from "@/lib/rbac";
import {
  canModifyTakwimItem,
  normalizeTakwimSearchTerm,
  normalizeTakwimSkop,
  resolveTakwimSkop,
  type TakwimKategori,
  type TakwimModUser,
  type TakwimSkop,
} from "@/lib/takwim-utils";
import { formatTitleCase } from "@/lib/format-display-text";
import {
  cancelRoomBookingsForTakwim,
  resolveBookableRoomCode,
  syncRoomBookingsFromTakwimAktiviti,
} from "@/lib/sync-room-bookings";
import { cancelPpdPergerakanForTakwim, syncPpdPergerakan } from "@/lib/sync-ppd-pergerakan";

export type TakwimItem = {
  id: number;
  /** 'bulk' = rancangan tahunan (takwim utama); 'web' = tambahan / pergerakan lain. */
  source: "web" | "bulk";
  takwimKategori: TakwimKategori;
  jenis: "Pergerakan";
  urusan: string;
  lokasi: string;
  sektorId: number | null;
  sektorCode: string | null;
  sektorName: string | null;
  tarikhPergi: Date;
  tarikhKembali: Date;
  /** Boleh edit/padam oleh pengguna semasa (hanya baris takwim_aktiviti). */
  canManage: boolean;
  /** Aktiviti memerlukan kehadiran Tuan PPD. */
  perluPpd: boolean;
  /** 'ppd' = aktiviti seluruh PPD (dipapar & dicadangkan kepada semua sektor). */
  skop: TakwimSkop;
  /** Diurus di NEXa Manjung (disegerakkan) — baca sahaja di SentRa. */
  diurusNexa?: boolean;
};

const MESEJ_DIURUS_NEXA = "Aktiviti ini diurus di NEXa Manjung. Sila ubah di sana.";

function monthRangeUtc(month: string): { start: Date; end: Date } | null {
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  const [y, m] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const start = new Date(`${month}-01T00:00:00+08:00`);
  const end = new Date(`${month}-${String(lastDay).padStart(2, "0")}T23:59:59+08:00`);
  return { start, end };
}

function yearRangeUtc(year: string): { start: Date; end: Date } | null {
  if (!/^\d{4}$/.test(year)) return null;
  return {
    start: new Date(`${year}-01-01T00:00:00+08:00`),
    end: new Date(`${year}-12-31T23:59:59+08:00`),
  };
}

async function allowedTakwimSektorIds(user: Awaited<ReturnType<typeof requireUser>>) {
  // Admin / Penyelia / Timbalan — semua sektor.
  if (
    user.peranan === "Admin" ||
    user.peranan === "Penyelia" ||
    user.peranan === "Timbalan_PPD"
  ) {
    return { allowed: true as const, ids: null as number[] | null };
  }

  // Ketua Unit / Pengguna — sektor sendiri sahaja.
  if (user.peranan === "Ketua_Unit" || user.peranan === "Pengguna") {
    const sid = user.sektorId != null ? Number(user.sektorId) : null;
    return sid && Number.isFinite(sid)
      ? { allowed: true as const, ids: [sid] }
      : { allowed: false as const, ids: [] };
  }

  return { allowed: false as const, ids: [] };
}

function toModUser(user: Awaited<ReturnType<typeof requireUser>>): TakwimModUser {
  return {
    peranan: user.peranan,
    id: Number(user.id),
    sektorId: user.sektorId != null ? Number(user.sektorId) : null,
  };
}

export async function listAllowedTakwimCreateSektorIds(): Promise<number[] | null> {
  const user = await requireUser();
  const scope = await allowedTakwimSektorIds(user);
  if (!scope.allowed) return [];
  return scope.ids;
}

/**
 * Aktiviti sektor untuk satu bulan (takwim).
 * `sektorIds === "all"` = semua sektor; selainnya tapis kepada sektor dipilih.
 * Tidak mengubah skop kebenaran — semua pengguna boleh lihat (baca sahaja).
 */
export async function listTakwimForMonth(opts: {
  month: string;
  sektorIds: number[] | "all";
}): Promise<TakwimItem[]> {
  const user = await requireUser();
  const modUser = toModUser(user);

  const range = monthRangeUtc(opts.month);
  if (!range) return [];

  const masterConditions = [
    eq(takwimAktiviti.aktif, true),
    lte(takwimAktiviti.tarikhPergi, range.end),
    gte(takwimAktiviti.tarikhKembali, range.start),
  ];
  const otherConditions = [
    eq(pergerakan.aktif, true),
    eq(pergerakan.jenis, "Pergerakan" as const),
    eq(pergerakan.source, "web" as const),
    isNull(pergerakan.takwimAktivitiId),
    isNull(pergerakan.takwimKategori),
    lte(pergerakan.tarikhPergi, range.end),
    gte(pergerakan.tarikhKembali, range.start),
  ];
  if (opts.sektorIds !== "all") {
    if (opts.sektorIds.length === 0) return [];
    // Aktiviti seluruh PPD sentiasa dipapar, walau apa pun sektor ditapis.
    masterConditions.push(
      or(inArray(takwimAktiviti.sektorId, opts.sektorIds), eq(takwimAktiviti.skop, "ppd"))!,
    );
    otherConditions.push(inArray(pergerakan.sektorId, opts.sektorIds));
  }

  const masterRows = await withDbTimeout(
    db
      .select({
        id: takwimAktiviti.id,
        kategori: takwimAktiviti.kategori,
        urusan: takwimAktiviti.urusan,
        lokasi: takwimAktiviti.lokasi,
        sektorId: takwimAktiviti.sektorId,
        sektorCode: sektors.code,
        sektorName: sektors.name,
        createdByUserId: takwimAktiviti.createdByUserId,
        perluPpd: takwimAktiviti.perluPpd,
        skop: takwimAktiviti.skop,
        nexaRef: takwimAktiviti.nexaRef,
        tarikhPergi: takwimAktiviti.tarikhPergi,
        tarikhKembali: takwimAktiviti.tarikhKembali,
      })
      .from(takwimAktiviti)
      .leftJoin(sektors, eq(sektors.id, takwimAktiviti.sektorId))
      .where(and(...masterConditions))
      .orderBy(asc(takwimAktiviti.tarikhPergi)),
  );

  const otherRows = await withDbTimeout(
    db
      .select({
        id: pergerakan.id,
        jenis: pergerakan.jenis,
        urusan: pergerakan.urusan,
        lokasi: pergerakan.lokasi,
        sektorId: pergerakan.sektorId,
        sektorCode: sektors.code,
        sektorName: sektors.name,
        tarikhPergi: pergerakan.tarikhPergi,
        tarikhKembali: pergerakan.tarikhKembali,
      })
      .from(pergerakan)
      .leftJoin(sektors, eq(sektors.id, pergerakan.sektorId))
      .where(and(...otherConditions))
      .orderBy(asc(pergerakan.tarikhPergi)),
  );

  return [
    ...masterRows.map((r) => {
      const kategori: "rancangan" | "tambahan" =
        r.kategori === "rancangan" ? "rancangan" : "tambahan";
      return {
        id: r.id,
        source: (kategori === "rancangan" ? "bulk" : "web") as "web" | "bulk",
        takwimKategori: (kategori === "tambahan" ? "tambahan" : null) as TakwimKategori,
        jenis: "Pergerakan" as const,
        urusan: r.urusan,
        lokasi: r.lokasi,
        sektorId: r.sektorId,
        sektorCode: r.sektorCode,
        sektorName: r.sektorName,
        tarikhPergi: new Date(r.tarikhPergi),
        tarikhKembali: new Date(r.tarikhKembali),
        canManage: canModifyTakwimItem(modUser, {
          kategori,
          sektorId: r.sektorId,
          createdByUserId: r.createdByUserId,
          nexaRef: r.nexaRef,
        }),
        diurusNexa: r.nexaRef != null,
        perluPpd: r.perluPpd,
        skop: normalizeTakwimSkop(r.skop),
      };
    }),
    ...otherRows.map((r) => ({
      id: r.id,
      source: "web" as const,
      takwimKategori: null,
      jenis: "Pergerakan" as const,
      urusan: r.urusan,
      lokasi: r.lokasi,
      sektorId: r.sektorId,
      sektorCode: r.sektorCode,
      sektorName: r.sektorName,
      tarikhPergi: new Date(r.tarikhPergi),
      tarikhKembali: new Date(r.tarikhKembali),
      canManage: false,
      perluPpd: false,
      skop: "sektor" as const,
    })),
  ].sort((a, b) => a.tarikhPergi.getTime() - b.tarikhPergi.getTime());
}

export async function listTakwimForYearSearch(opts: {
  year: string;
  sektorIds: number[] | "all";
  search: string;
  includeOther: boolean;
}): Promise<TakwimItem[]> {
  const user = await requireUser();
  const modUser = toModUser(user);

  const range = yearRangeUtc(opts.year);
  const search = normalizeTakwimSearchTerm(opts.search);
  if (!range || !search) return [];

  const pattern = `%${search}%`;
  const masterConditions = [
    eq(takwimAktiviti.aktif, true),
    lte(takwimAktiviti.tarikhPergi, range.end),
    gte(takwimAktiviti.tarikhKembali, range.start),
    or(
      ilike(takwimAktiviti.urusan, pattern),
      ilike(takwimAktiviti.lokasi, pattern),
      ilike(sektors.code, pattern),
      ilike(sektors.name, pattern),
      ilike(takwimAktiviti.kategori, pattern),
    ),
  ];

  const otherConditions = [
    eq(pergerakan.aktif, true),
    eq(pergerakan.jenis, "Pergerakan" as const),
    eq(pergerakan.source, "web" as const),
    isNull(pergerakan.takwimAktivitiId),
    isNull(pergerakan.takwimKategori),
    lte(pergerakan.tarikhPergi, range.end),
    gte(pergerakan.tarikhKembali, range.start),
    or(
      ilike(pergerakan.urusan, pattern),
      ilike(pergerakan.lokasi, pattern),
      ilike(sektors.code, pattern),
      ilike(sektors.name, pattern),
      "lain-lain".includes(search.toLowerCase()) || "lain".includes(search.toLowerCase())
        ? sql`true`
        : sql`false`,
    ),
  ];

  if (opts.sektorIds !== "all") {
    if (opts.sektorIds.length === 0) return [];
    // Aktiviti seluruh PPD sentiasa dipapar, walau apa pun sektor ditapis.
    masterConditions.push(
      or(inArray(takwimAktiviti.sektorId, opts.sektorIds), eq(takwimAktiviti.skop, "ppd"))!,
    );
    otherConditions.push(inArray(pergerakan.sektorId, opts.sektorIds));
  }

  const masterRows = await withDbTimeout(
    db
      .select({
        id: takwimAktiviti.id,
        kategori: takwimAktiviti.kategori,
        urusan: takwimAktiviti.urusan,
        lokasi: takwimAktiviti.lokasi,
        sektorId: takwimAktiviti.sektorId,
        sektorCode: sektors.code,
        sektorName: sektors.name,
        createdByUserId: takwimAktiviti.createdByUserId,
        perluPpd: takwimAktiviti.perluPpd,
        skop: takwimAktiviti.skop,
        nexaRef: takwimAktiviti.nexaRef,
        tarikhPergi: takwimAktiviti.tarikhPergi,
        tarikhKembali: takwimAktiviti.tarikhKembali,
      })
      .from(takwimAktiviti)
      .leftJoin(sektors, eq(sektors.id, takwimAktiviti.sektorId))
      .where(and(...masterConditions))
      .orderBy(asc(takwimAktiviti.tarikhPergi)),
  );

  const otherRows = opts.includeOther
    ? await withDbTimeout(
        db
          .select({
            id: pergerakan.id,
            jenis: pergerakan.jenis,
            urusan: pergerakan.urusan,
            lokasi: pergerakan.lokasi,
            sektorId: pergerakan.sektorId,
            sektorCode: sektors.code,
            sektorName: sektors.name,
            tarikhPergi: pergerakan.tarikhPergi,
            tarikhKembali: pergerakan.tarikhKembali,
          })
          .from(pergerakan)
          .leftJoin(sektors, eq(sektors.id, pergerakan.sektorId))
          .where(and(...otherConditions))
          .orderBy(asc(pergerakan.tarikhPergi)),
      )
    : [];

  return [
    ...masterRows.map((r) => {
      const kategori: "rancangan" | "tambahan" =
        r.kategori === "rancangan" ? "rancangan" : "tambahan";
      return {
        id: r.id,
        source: (kategori === "rancangan" ? "bulk" : "web") as "web" | "bulk",
        takwimKategori: (kategori === "tambahan" ? "tambahan" : null) as TakwimKategori,
        jenis: "Pergerakan" as const,
        urusan: r.urusan,
        lokasi: r.lokasi,
        sektorId: r.sektorId,
        sektorCode: r.sektorCode,
        sektorName: r.sektorName,
        tarikhPergi: new Date(r.tarikhPergi),
        tarikhKembali: new Date(r.tarikhKembali),
        canManage: canModifyTakwimItem(modUser, {
          kategori,
          sektorId: r.sektorId,
          createdByUserId: r.createdByUserId,
          nexaRef: r.nexaRef,
        }),
        diurusNexa: r.nexaRef != null,
        perluPpd: r.perluPpd,
        skop: normalizeTakwimSkop(r.skop),
      };
    }),
    ...otherRows.map((r) => ({
      id: r.id,
      source: "web" as const,
      takwimKategori: null,
      jenis: "Pergerakan" as const,
      urusan: r.urusan,
      lokasi: r.lokasi,
      sektorId: r.sektorId,
      sektorCode: r.sektorCode,
      sektorName: r.sektorName,
      tarikhPergi: new Date(r.tarikhPergi),
      tarikhKembali: new Date(r.tarikhKembali),
      canManage: false,
      perluPpd: false,
      skop: "sektor" as const,
    })),
  ].sort((a, b) => a.tarikhPergi.getTime() - b.tarikhPergi.getTime());
}

const createTakwimSchema = z
  .object({
    sektorId: z.coerce.number().int().positive("Sektor diperlukan"),
    urusan: z.string().trim().min(1, "Nama aktiviti diperlukan"),
    lokasi: z.string().trim().default(""),
    tarikhPergi: z.string().min(1, "Tarikh mula diperlukan"),
    tarikhKembali: z.string().min(1, "Tarikh tamat diperlukan"),
    perluPpd: z.boolean().default(false),
    /** Hanya Admin boleh menghantar 'ppd' (disemak dalam action). */
    skop: z.enum(["sektor", "ppd"]).optional(),
  })
  .superRefine((value, ctx) => {
    const pergi = parseLocalInput(value.tarikhPergi);
    const kembali = parseLocalInput(value.tarikhKembali);
    if (!pergi) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tarikhPergi"], message: "Tarikh mula tidak sah" });
    }
    if (!kembali) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tarikhKembali"], message: "Tarikh tamat tidak sah" });
    }
    if (pergi && kembali && kembali < pergi) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tarikhKembali"],
        message: "Tarikh tamat mesti selepas tarikh mula",
      });
    }
  });

export type CreateTakwimResult =
  | {
      ok: true;
      roomSlotsBooked?: number;
      /** "Perlu PPD" ditanda tetapi akaun Pegawai PPD belum ditetapkan. */
      ppdNoUser?: boolean;
      /** Program lain Tuan PPD yang bertindih masa (amaran sahaja). */
      ppdConflicts?: string[];
    }
  | { ok: false; error: string };

export async function createTakwimTambahan(input: unknown): Promise<CreateTakwimResult> {
  const user = await requireUser();
  const scope = await allowedTakwimSektorIds(user);
  if (!scope.allowed) return { ok: false, error: "Anda tiada kebenaran menambah takwim." };

  const parsed = createTakwimSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Input tidak sah" };
  }

  const data = parsed.data;
  if (scope.ids && !scope.ids.includes(data.sektorId)) {
    return { ok: false, error: "Sektor di luar skop kebenaran anda." };
  }
  const skopResult = resolveTakwimSkop(user.peranan, data.skop);
  if (!skopResult.ok) return skopResult;
  const skop = skopResult.skop;

  const sektor = await db.query.sektors.findFirst({
    where: eq(sektors.id, data.sektorId),
    columns: { id: true },
  });
  if (!sektor) return { ok: false, error: "Sektor tidak sah." };

  const pergi = parseLocalInput(data.tarikhPergi);
  const kembali = parseLocalInput(data.tarikhKembali);
  if (!pergi || !kembali || kembali < pergi) {
    return { ok: false, error: "Julat tarikh tidak sah." };
  }

  // Seragamkan teks (Title Case) seperti Daftar Pergerakan & import rancangan.
  const urusan = formatTitleCase(data.urusan);
  const lokasi = formatTitleCase(data.lokasi);
  const roomCode = resolveBookableRoomCode(lokasi);

  let roomSlotsBooked = 0;
  let ppdNoUser = false;
  let ppdConflicts: string[] = [];
  try {
    await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(takwimAktiviti)
        .values({
          sektorId: data.sektorId,
          urusan,
          lokasi,
          tarikhPergi: pergi,
          tarikhKembali: kembali,
          kategori: "tambahan",
          createdByUserId: Number(user.id),
          perluPpd: data.perluPpd,
          skop,
        })
        .returning({ id: takwimAktiviti.id });
      const takwimAktivitiId = inserted[0]?.id;

      // Lokasi Budiman/Bestari → tempah bilik automatik (gagal jika slot bertembung).
      if (roomCode && takwimAktivitiId) {
        const sync = await syncRoomBookingsFromTakwimAktiviti(tx, {
          takwimAktivitiId,
          roomCode,
          userId: Number(user.id),
          title: urusan,
          pergi,
          kembali,
          auditUserId: Number(user.id),
        });
        if (!sync.ok) throw new Error(sync.error);
        roomSlotsBooked = sync.count;
      }

      if (data.perluPpd && takwimAktivitiId) {
        const ppd = await syncPpdPergerakan(tx, {
          takwimAktivitiId,
          perluPpd: true,
          wasPerluPpd: false,
          urusan,
          lokasi,
          pergi,
          kembali,
          actorUserId: Number(user.id),
        });
        ppdNoUser = ppd.noPpdUser;
        ppdConflicts = ppd.conflicts;
      }

      await tx.insert(auditLog).values({
        action: "CREATE_TAKWIM_TAMBAHAN",
        userId: Number(user.id),
        detail: {
          takwimAktivitiId,
          sektorId: data.sektorId,
          roomSlotsBooked,
          perluPpd: data.perluPpd,
          skop,
        },
      });
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Gagal menyimpan takwim." };
  }

  revalidatePath("/takwim");
  revalidatePath("/bilik");
  revalidatePath("/dashboard");
  revalidatePath("/my");
  return { ok: true, roomSlotsBooked, ppdNoUser, ppdConflicts };
}

const editTakwimSchema = z
  .object({
    id: z.coerce.number().int().positive("ID tidak sah"),
    sektorId: z.coerce.number().int().positive("Sektor diperlukan"),
    urusan: z.string().trim().min(1, "Nama aktiviti diperlukan"),
    lokasi: z.string().trim().default(""),
    tarikhPergi: z.string().min(1, "Tarikh mula diperlukan"),
    tarikhKembali: z.string().min(1, "Tarikh tamat diperlukan"),
    perluPpd: z.boolean().optional(),
    /** Tiada = kekalkan skop sedia ada. Hanya Admin boleh menukarnya. */
    skop: z.enum(["sektor", "ppd"]).optional(),
  })
  .superRefine((value, ctx) => {
    const pergi = parseLocalInput(value.tarikhPergi);
    const kembali = parseLocalInput(value.tarikhKembali);
    if (!pergi) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tarikhPergi"], message: "Tarikh mula tidak sah" });
    }
    if (!kembali) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tarikhKembali"], message: "Tarikh tamat tidak sah" });
    }
    if (pergi && kembali && kembali < pergi) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tarikhKembali"],
        message: "Tarikh tamat mesti selepas tarikh mula",
      });
    }
  });

export async function updateTakwim(input: unknown): Promise<CreateTakwimResult> {
  const user = await requireUser();

  const parsed = editTakwimSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Input tidak sah" };
  }
  const data = parsed.data;

  const row = await db.query.takwimAktiviti.findFirst({
    where: and(eq(takwimAktiviti.id, data.id), eq(takwimAktiviti.aktif, true)),
    columns: {
      id: true,
      kategori: true,
      sektorId: true,
      createdByUserId: true,
      perluPpd: true,
      skop: true,
      nexaRef: true,
    },
  });
  if (!row) return { ok: false, error: "Aktiviti tidak dijumpai." };
  if (row.nexaRef) return { ok: false, error: MESEJ_DIURUS_NEXA };

  const kategori: "rancangan" | "tambahan" =
    row.kategori === "rancangan" ? "rancangan" : "tambahan";
  if (
    !canModifyTakwimItem(toModUser(user), {
      kategori,
      sektorId: row.sektorId,
      createdByUserId: row.createdByUserId,
    })
  ) {
    return { ok: false, error: "Anda tiada kebenaran mengubah aktiviti ini." };
  }

  const skopResult = resolveTakwimSkop(user.peranan, data.skop, normalizeTakwimSkop(row.skop));
  if (!skopResult.ok) return skopResult;
  const skop = skopResult.skop;

  // Hanya sahkan skop jika sektor benar-benar ditukar.
  if (data.sektorId !== row.sektorId) {
    const scope = await allowedTakwimSektorIds(user);
    if (!scope.allowed || (scope.ids && !scope.ids.includes(data.sektorId))) {
      return { ok: false, error: "Sektor di luar skop kebenaran anda." };
    }
  }

  const sektor = await db.query.sektors.findFirst({
    where: eq(sektors.id, data.sektorId),
    columns: { id: true },
  });
  if (!sektor) return { ok: false, error: "Sektor tidak sah." };

  const pergi = parseLocalInput(data.tarikhPergi);
  const kembali = parseLocalInput(data.tarikhKembali);
  if (!pergi || !kembali || kembali < pergi) {
    return { ok: false, error: "Julat tarikh tidak sah." };
  }

  const urusan = formatTitleCase(data.urusan);
  const lokasi = formatTitleCase(data.lokasi);
  const roomCode = resolveBookableRoomCode(lokasi);

  const perluPpd = data.perluPpd ?? row.perluPpd;
  let roomSlotsBooked = 0;
  let ppdNoUser = false;
  let ppdConflicts: string[] = [];
  try {
    await db.transaction(async (tx) => {
      await tx
        .update(takwimAktiviti)
        .set({
          sektorId: data.sektorId,
          urusan,
          lokasi,
          tarikhPergi: pergi,
          tarikhKembali: kembali,
          perluPpd,
          skop,
          updatedAt: new Date(),
        })
        .where(eq(takwimAktiviti.id, data.id));

      // Selaraskan tempahan bilik dengan lokasi/tarikh terkini: batal yang lama,
      // tempah semula jika lokasi masih Budiman/Bestari (gagal jika slot bertembung).
      await cancelRoomBookingsForTakwim(tx, [data.id], Number(user.id));
      if (roomCode) {
        const sync = await syncRoomBookingsFromTakwimAktiviti(tx, {
          takwimAktivitiId: data.id,
          roomCode,
          userId: Number(user.id),
          title: urusan,
          pergi,
          kembali,
          auditUserId: Number(user.id),
        });
        if (!sync.ok) throw new Error(sync.error);
        roomSlotsBooked = sync.count;
      }

      // Selaraskan pergerakan Tuan PPD (cipta / kemas kini / batal) dengan aktiviti.
      const ppd = await syncPpdPergerakan(tx, {
        takwimAktivitiId: data.id,
        perluPpd,
        wasPerluPpd: row.perluPpd,
        urusan,
        lokasi,
        pergi,
        kembali,
        actorUserId: Number(user.id),
      });
      ppdNoUser = ppd.noPpdUser;
      ppdConflicts = ppd.conflicts;

      await tx.insert(auditLog).values({
        action: "UPDATE_TAKWIM",
        userId: Number(user.id),
        detail: {
          takwimAktivitiId: data.id,
          kategori,
          sektorId: data.sektorId,
          roomSlotsBooked,
          perluPpd,
          skop,
        },
      });
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Gagal mengemas kini takwim." };
  }

  revalidatePath("/takwim");
  revalidatePath("/bilik");
  revalidatePath("/dashboard");
  revalidatePath("/my");
  return { ok: true, roomSlotsBooked, ppdNoUser, ppdConflicts };
}

export async function deleteTakwim(input: { id: number }): Promise<CreateTakwimResult> {
  const user = await requireUser();

  const id = Number(input?.id);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "ID tidak sah." };

  const row = await db.query.takwimAktiviti.findFirst({
    where: and(eq(takwimAktiviti.id, id), eq(takwimAktiviti.aktif, true)),
    columns: { id: true, kategori: true, sektorId: true, createdByUserId: true, nexaRef: true },
  });
  if (!row) return { ok: false, error: "Aktiviti tidak dijumpai." };
  if (row.nexaRef) return { ok: false, error: MESEJ_DIURUS_NEXA };

  const kategori: "rancangan" | "tambahan" =
    row.kategori === "rancangan" ? "rancangan" : "tambahan";
  if (
    !canModifyTakwimItem(toModUser(user), {
      kategori,
      sektorId: row.sektorId,
      createdByUserId: row.createdByUserId,
    })
  ) {
    return { ok: false, error: "Anda tiada kebenaran memadam aktiviti ini." };
  }

  await db.transaction(async (tx) => {
    // Lepaskan tempahan bilik yang dipaut supaya slot tidak kekal diduduki.
    await cancelRoomBookingsForTakwim(tx, [id], Number(user.id));
    await cancelPpdPergerakanForTakwim(tx, id, Number(user.id));
    await tx
      .update(takwimAktiviti)
      .set({ aktif: false, updatedAt: new Date() })
      .where(eq(takwimAktiviti.id, id));

    await tx.insert(auditLog).values({
      action: "DELETE_TAKWIM",
      userId: Number(user.id),
      detail: { takwimAktivitiId: id, kategori },
    });
  });

  revalidatePath("/takwim");
  revalidatePath("/bilik");
  revalidatePath("/dashboard");
  revalidatePath("/my");
  return { ok: true };
}
