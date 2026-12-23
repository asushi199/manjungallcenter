import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type * as schema from "@/lib/schema";
import { auditLog, sektors, takwimAktiviti, users } from "@/lib/schema";
import type { NexaTakwimInput } from "@/lib/nexa-takwim-input";
import {
  cancelRoomBookingsForTakwim,
  resolveBookableRoomCode,
  syncRoomBookingsFromTakwimAktiviti,
} from "@/lib/sync-room-bookings";
import { cancelPpdPergerakanForTakwim, syncPpdPergerakan } from "@/lib/sync-ppd-pergerakan";

type Db = PostgresJsDatabase<typeof schema>;

export const NEXA_SEKTOR_CODE = "USTP";

export type NexaTakwimResult = {
  id: number | null;
  roomSlotsBooked: number;
  ppdNoUser: boolean;
  ppdConflicts: string[];
};

/** Ralat perniagaan (cth. slot bilik bertembung) — dipulangkan kepada NEXa sebagai 409. */
export class NexaTakwimError extends Error {}

const KOSONG = { roomSlotsBooked: 0, ppdNoUser: false, ppdConflicts: [] as string[] };

/** Pemilik tempahan bilik & audit bagi rekod NEXa: Ketua Unit USTP, jika tiada Admin terawal. */
async function pelakuNexa(tx: Db, sektorId: number): Promise<number> {
  const rows = await tx
    .select({ id: users.id, peranan: users.peranan, sektorId: users.sektorId })
    .from(users)
    .where(and(eq(users.aktif, true), inArray(users.peranan, ["Ketua_Unit", "Admin"])))
    .orderBy(asc(users.id));
  const pilih =
    rows.find((u) => u.peranan === "Ketua_Unit" && u.sektorId === sektorId) ??
    rows.find((u) => u.peranan === "Admin");
  if (!pilih) throw new NexaTakwimError("Tiada akaun Ketua Unit USTP atau Admin yang aktif.");
  return pilih.id;
}

/** Laksana satu arahan NEXa dalam satu transaksi. Idempoten ikut `rujukan`. */
export async function laksanaNexaTakwim(db: Db, input: NexaTakwimInput): Promise<NexaTakwimResult> {
  return db.transaction(async (tx) => {
    // Hantaran berulang bagi rujukan sama beratur, bukan mencipta dua rekod.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${input.rujukan ?? `sentra:${input.sentraId}`}))`,
    );

    const [sektor] = await tx
      .select({ id: sektors.id })
      .from(sektors)
      .where(eq(sektors.code, NEXA_SEKTOR_CODE))
      .limit(1);
    if (!sektor) throw new NexaTakwimError("Sektor USTP tidak dijumpai.");
    const pelaku = await pelakuNexa(tx, sektor.id);

    const lajur = {
      id: takwimAktiviti.id,
      sektorId: takwimAktiviti.sektorId,
      nexaRef: takwimAktiviti.nexaRef,
      perluPpd: takwimAktiviti.perluPpd,
      aktif: takwimAktiviti.aktif,
    };
    let [row] = input.rujukan
      ? await tx.select(lajur).from(takwimAktiviti).where(eq(takwimAktiviti.nexaRef, input.rujukan))
      : [];
    if (!row && input.sentraId) {
      [row] = await tx.select(lajur).from(takwimAktiviti).where(eq(takwimAktiviti.id, input.sentraId));
      if (row && row.sektorId !== sektor.id) {
        throw new NexaTakwimError("Rekod SentRa itu bukan milik sektor USTP.");
      }
      if (row?.nexaRef) throw new NexaTakwimError("Rekod SentRa itu sudah dipaut kepada sesi lain.");
    }

    const audit = (action: string, id: number, detail: Record<string, unknown> = {}) =>
      tx.insert(auditLog).values({
        action,
        userId: pelaku,
        detail: { takwimAktivitiId: id, sumber: "nexa", rujukan: input.rujukan ?? null, ...detail },
      });

    if (input.tindakan === "padam") {
      if (!row || !row.aktif) return { id: row?.id ?? null, ...KOSONG };
      await cancelRoomBookingsForTakwim(tx, [row.id], pelaku);
      await cancelPpdPergerakanForTakwim(tx, row.id, pelaku);
      await tx
        .update(takwimAktiviti)
        .set({ aktif: false, updatedAt: new Date() })
        .where(eq(takwimAktiviti.id, row.id));
      await audit("DELETE_TAKWIM", row.id);
      return { id: row.id, ...KOSONG };
    }

    if (input.tindakan === "pautan") {
      if (!row || !row.aktif) throw new NexaTakwimError("Rekod SentRa tidak dijumpai.");
      await tx
        .update(takwimAktiviti)
        .set({ nexaRef: input.rujukan, updatedAt: new Date() })
        .where(eq(takwimAktiviti.id, row.id));
      await audit("LINK_TAKWIM_NEXA", row.id);
      return { id: row.id, ...KOSONG };
    }

    const pergi = new Date(input.pergi);
    const kembali = new Date(input.kembali);
    if (kembali < pergi) throw new NexaTakwimError("Julat tarikh tidak sah.");
    const { urusan, lokasi, perluPpd, skop } = input;
    const nilai = {
      sektorId: sektor.id,
      urusan,
      lokasi,
      tarikhPergi: pergi,
      tarikhKembali: kembali,
      perluPpd,
      skop,
      nexaRef: input.rujukan,
      aktif: true,
      updatedAt: new Date(),
    };

    let id: number;
    if (row) {
      id = row.id;
      await tx.update(takwimAktiviti).set(nilai).where(eq(takwimAktiviti.id, id));
      await cancelRoomBookingsForTakwim(tx, [id], pelaku);
    } else {
      const [baharu] = await tx
        .insert(takwimAktiviti)
        .values({ ...nilai, kategori: "rancangan" })
        .returning({ id: takwimAktiviti.id });
      id = baharu.id;
    }

    let roomSlotsBooked = 0;
    const roomCode = resolveBookableRoomCode(lokasi);
    if (roomCode) {
      const bilik = await syncRoomBookingsFromTakwimAktiviti(tx, {
        takwimAktivitiId: id,
        roomCode,
        userId: pelaku,
        title: urusan,
        pergi,
        kembali,
        auditUserId: pelaku,
      });
      if (!bilik.ok) throw new NexaTakwimError(bilik.error);
      roomSlotsBooked = bilik.count;
    }

    const ppd = await syncPpdPergerakan(tx, {
      takwimAktivitiId: id,
      perluPpd,
      wasPerluPpd: Boolean(row?.aktif && row.perluPpd),
      urusan,
      lokasi,
      pergi,
      kembali,
      actorUserId: pelaku,
    });

    await audit(row ? "UPDATE_TAKWIM" : "CREATE_TAKWIM_TAMBAHAN", id, { roomSlotsBooked, perluPpd, skop });
    return { id, roomSlotsBooked, ppdNoUser: ppd.noPpdUser, ppdConflicts: ppd.conflicts };
  });
}
