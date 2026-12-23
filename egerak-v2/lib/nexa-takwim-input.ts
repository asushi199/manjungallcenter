import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** Kontrak POST /api/nexa/takwim — NEXa Manjung → SentRa (sehala, sektor USTP sahaja). */

const rujukan = z.string().trim().regex(/^nexa:\d+$/, "Rujukan tidak sah");
const sentraId = z.number().int().positive();

export const nexaTakwimSchema = z.discriminatedUnion("tindakan", [
  z.object({
    tindakan: z.literal("simpan"),
    rujukan,
    /** Rekod SentRa sedia ada untuk diambil alih (sebelum ada rujukan). */
    sentraId: sentraId.nullish(),
    urusan: z.string().trim().min(1).max(500),
    lokasi: z.string().trim().max(300).default(""),
    pergi: z.string().datetime({ offset: true }),
    kembali: z.string().datetime({ offset: true }),
    perluPpd: z.boolean(),
    skop: z.enum(["sektor", "ppd"]),
  }),
  /** Pautkan rekod sedia ada tanpa mengubah kandungannya. */
  z.object({ tindakan: z.literal("pautan"), rujukan, sentraId }),
  /** Padam ikut rujukan, atau ikut id bagi rekod USTP yang belum dipaut. */
  z.object({ tindakan: z.literal("padam"), rujukan: rujukan.nullish(), sentraId: sentraId.nullish() }),
]);

export type NexaTakwimInput = z.infer<typeof nexaTakwimSchema>;

const ringkas = (s: string) => createHash("sha256").update(s).digest();

export function isAuthorizedNexaRequest(req: Request): boolean {
  const kunci = process.env.NEXA_SYNC_KUNCI?.trim();
  if (!kunci) return false;
  return timingSafeEqual(
    ringkas(req.headers.get("authorization")?.trim() ?? ""),
    ringkas(`Bearer ${kunci}`),
  );
}
