import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type * as schema from "@/lib/schema";
import { appSettings, auditLog, opr, pergerakan, users } from "@/lib/schema";
import {
  PPD_ROLE,
  PPD_USER_SETTING_KEY,
  planPpdSync,
  type PpdSyncAction,
} from "@/lib/takwim-ppd-plan";

type Db = PostgresJsDatabase<typeof schema>;

export type PpdSyncInfo = {
  /** true jika "Perlu PPD" ditanda tetapi akaun Pegawai PPD belum ditetapkan / tidak aktif. */
  noPpdUser: boolean;
  /** Tajuk program Tuan PPD lain yang bertindih masa (hanya amaran, tetap ditambah). */
  conflicts: string[];
  action: PpdSyncAction;
};

export async function readPpdUserId(db: Db): Promise<number | null> {
  const rows = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, PPD_USER_SETTING_KEY))
    .limit(1);
  const raw = rows[0]?.value as { userId?: unknown } | undefined;
  const id = Number(raw?.userId);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Selaraskan pergerakan Tuan PPD dengan aktiviti Takwim (dalam transaksi pemanggil).
 * Tidak pernah gagalkan penyimpanan aktiviti; masalah dilaporkan melalui PpdSyncInfo.
 */
export async function syncPpdPergerakan(
  tx: Db,
  input: {
    takwimAktivitiId: number;
    perluPpd: boolean;
    wasPerluPpd: boolean;
    urusan: string;
    lokasi: string;
    pergi: Date;
    kembali: Date;
    actorUserId: number;
  },
): Promise<PpdSyncInfo> {
  const linked = await tx
    .select({ id: pergerakan.id, aktif: pergerakan.aktif, userId: pergerakan.userId })
    .from(pergerakan)
    .where(
      and(
        eq(pergerakan.takwimAktivitiId, input.takwimAktivitiId),
        eq(pergerakan.roleDalamTakwim, PPD_ROLE),
      ),
    );

  const ppdUserId = input.perluPpd ? await readPpdUserId(tx) : null;
  let ppdUser: { id: number; sektorId: number | null } | null = null;
  if (ppdUserId) {
    const [u] = await tx
      .select({ id: users.id, sektorId: users.sektorId })
      .from(users)
      .where(and(eq(users.id, ppdUserId), eq(users.aktif, true)))
      .limit(1);
    ppdUser = u ?? null;
  }

  // Rekod aktif milik akaun lain (cth. akaun PPD ditukar) atau semasa dimatikan → batal.
  const toCancel = linked.filter((r) => r.aktif && (!input.perluPpd || r.userId !== ppdUser?.id));
  if (toCancel.length) {
    await tx
      .update(pergerakan)
      .set({ aktif: false, updatedAt: new Date() })
      .where(
        inArray(
          pergerakan.id,
          toCancel.map((r) => r.id),
        ),
      );
  }

  if (!input.perluPpd) {
    if (toCancel.length) {
      await tx.insert(auditLog).values({
        action: "CANCEL_PPD_PERGERAKAN",
        userId: input.actorUserId,
        detail: { takwimAktivitiId: input.takwimAktivitiId, ids: toCancel.map((r) => r.id) },
      });
    }
    return { noPpdUser: false, conflicts: [], action: toCancel.length ? "cancel" : "none" };
  }

  if (!ppdUser) return { noPpdUser: true, conflicts: [], action: "none" };

  const existing = linked.find((r) => r.userId === ppdUser.id) ?? null;
  const action = planPpdSync({
    perluPpd: true,
    wasPerluPpd: input.wasPerluPpd,
    existing: existing ? { id: existing.id, aktif: existing.aktif } : null,
  });

  const fields = {
    urusan: input.urusan,
    lokasi: input.lokasi,
    tarikhPergi: input.pergi,
    tarikhKembali: input.kembali,
    updatedAt: new Date(),
  };

  let rowId: number | null = existing?.id ?? null;
  if (action === "insert") {
    const [row] = await tx
      .insert(pergerakan)
      .values({
        ...fields,
        userId: ppdUser.id,
        sektorId: ppdUser.sektorId,
        jenis: "Pergerakan",
        source: "web",
        takwimAktivitiId: input.takwimAktivitiId,
        roleDalamTakwim: PPD_ROLE,
      })
      .returning({ id: pergerakan.id });
    rowId = row.id;
    // Tuan PPD tidak perlu menulis OPR.
    await tx.insert(opr).values({ pergerakanId: row.id, status: "TIADA" });
  } else if ((action === "update" || action === "reactivate") && existing) {
    await tx
      .update(pergerakan)
      .set({ ...fields, aktif: true })
      .where(eq(pergerakan.id, existing.id));
  }

  if (action === "none" || rowId == null) {
    return { noPpdUser: false, conflicts: [], action };
  }

  // Amaran bertindih: program aktif lain Tuan PPD pada julat masa yang sama.
  const overlapping = await tx
    .select({ urusan: pergerakan.urusan })
    .from(pergerakan)
    .where(
      and(
        eq(pergerakan.userId, ppdUser.id),
        eq(pergerakan.aktif, true),
        ne(pergerakan.id, rowId),
        lte(pergerakan.tarikhPergi, input.kembali),
        gte(pergerakan.tarikhKembali, input.pergi),
      ),
    );

  await tx.insert(auditLog).values({
    action: "SYNC_PPD_PERGERAKAN",
    userId: input.actorUserId,
    detail: {
      takwimAktivitiId: input.takwimAktivitiId,
      pergerakanId: rowId,
      action,
      conflicts: overlapping.length,
    },
  });

  return {
    noPpdUser: false,
    conflicts: overlapping.map((o) => o.urusan),
    action,
  };
}

/** Batalkan pergerakan Tuan PPD yang dipaut apabila aktiviti dipadam. */
export async function cancelPpdPergerakanForTakwim(
  tx: Db,
  takwimAktivitiId: number,
  actorUserId: number,
): Promise<number> {
  const cancelled = await tx
    .update(pergerakan)
    .set({ aktif: false, updatedAt: new Date() })
    .where(
      and(
        eq(pergerakan.takwimAktivitiId, takwimAktivitiId),
        eq(pergerakan.roleDalamTakwim, PPD_ROLE),
        eq(pergerakan.aktif, true),
      ),
    )
    .returning({ id: pergerakan.id });
  if (cancelled.length) {
    await tx.insert(auditLog).values({
      action: "CANCEL_PPD_PERGERAKAN",
      userId: actorUserId,
      detail: { takwimAktivitiId, ids: cancelled.map((c) => c.id) },
    });
  }
  return cancelled.length;
}
