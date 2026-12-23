import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { laksanaNexaTakwim, NexaTakwimError } from "@/lib/nexa-takwim";
import { isAuthorizedNexaRequest, nexaTakwimSchema } from "@/lib/nexa-takwim-input";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Penyegerakan takwim USTP daripada NEXa Manjung (sehala, idempoten ikut `rujukan`).
 *   200 berjaya · 400 input tidak sah · 401 kunci salah · 409 ditolak (cth. bilik bertembung) · 500
 */
export async function POST(req: Request) {
  if (!isAuthorizedNexaRequest(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const parsed = nexaTakwimSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Input tidak sah" },
      { status: 400 },
    );
  }
  try {
    const hasil = await laksanaNexaTakwim(db, parsed.data);
    for (const p of ["/takwim", "/bilik", "/dashboard", "/my"]) revalidatePath(p);
    return NextResponse.json({ ok: true, ...hasil });
  } catch (e) {
    if (e instanceof NexaTakwimError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: 409 });
    }
    console.error("[nexa/takwim]", e);
    return NextResponse.json({ ok: false, error: "Ralat pangkalan data SentRa." }, { status: 500 });
  }
}
