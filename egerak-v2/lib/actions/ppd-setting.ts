"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { appSettings, auditLog, users } from "@/lib/schema";
import { requireAdmin, requireUser } from "@/lib/rbac";
import { readPpdUserId } from "@/lib/sync-ppd-pergerakan";
import { PPD_USER_SETTING_KEY } from "@/lib/takwim-ppd-plan";

/** Nama akaun Pegawai PPD yang ditetapkan untuk takwim (null jika belum / tidak aktif). */
export async function getPpdUserName(): Promise<string | null> {
  await requireUser();
  const id = await readPpdUserId(db);
  if (!id) return null;
  const [u] = await db
    .select({ nama: users.nama })
    .from(users)
    .where(and(eq(users.id, id), eq(users.aktif, true)))
    .limit(1);
  return u?.nama ?? null;
}

export async function getPpdUserId(): Promise<number | null> {
  await requireAdmin();
  return readPpdUserId(db);
}

const setSchema = z.object({ userId: z.number().int().positive().nullable() });

export async function setPpdUser(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = await requireAdmin();
  const parsed = setSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Input tidak sah" };
  const { userId } = parsed.data;

  if (userId != null) {
    const [u] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.aktif, true)))
      .limit(1);
    if (!u) return { ok: false, error: "Pengguna tidak dijumpai atau tidak aktif." };
  }

  await db
    .insert(appSettings)
    .values({ key: PPD_USER_SETTING_KEY, value: { userId }, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value: { userId }, updatedAt: new Date() },
    });
  await db.insert(auditLog).values({
    action: "SET_PPD_USER",
    userId: Number(admin.id),
    detail: { ppdUserId: userId },
  });

  revalidatePath("/admin/users");
  revalidatePath("/takwim");
  return { ok: true };
}
