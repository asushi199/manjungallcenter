/** Logik tulen penyelarasan pergerakan Tuan PPD daripada aktiviti Takwim. */

export const PPD_USER_SETTING_KEY = "takwim:ppd-user";
/** Nilai `pergerakan.role_dalam_takwim` bagi rekod yang dijana untuk Tuan PPD. */
export const PPD_ROLE = "ppd";

export type PpdLinkedRow = { id: number; aktif: boolean } | null;
export type PpdSyncAction = "none" | "insert" | "update" | "reactivate" | "cancel";

/**
 * Tentukan tindakan ke atas pergerakan Tuan PPD yang dipaut.
 * - Jika Tuan PPD memadam rekodnya sendiri (tidak hadir), suntingan aktiviti
 *   seterusnya TIDAK menghidupkannya semula.
 * - Hanya apabila "Perlu PPD" ditanda semula (false → true) rekod dihidupkan semula.
 */
export function planPpdSync(input: {
  perluPpd: boolean;
  wasPerluPpd: boolean;
  existing: PpdLinkedRow;
}): PpdSyncAction {
  const { perluPpd, wasPerluPpd, existing } = input;
  if (!perluPpd) return existing?.aktif ? "cancel" : "none";
  if (!existing) return "insert";
  if (existing.aktif) return "update";
  return wasPerluPpd ? "none" : "reactivate";
}

/** Parse nilai lajur "Perlu PPD" (Ya/Tidak). Kosong = Tidak. */
export function parsePerluPpd(raw: string): boolean | null {
  const v = raw.trim().toLowerCase();
  if (!v || ["tidak", "t", "no", "n", "false", "0"].includes(v)) return false;
  if (["ya", "y", "yes", "true", "1"].includes(v)) return true;
  return null;
}
