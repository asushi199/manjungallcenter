import assert from "node:assert/strict";
import test from "node:test";
import { isAuthorizedNexaRequest, nexaTakwimSchema } from "../lib/nexa-takwim-input";
import { canModifyTakwimItem } from "../lib/takwim-utils";

const simpan = {
  tindakan: "simpan",
  rujukan: "nexa:7",
  urusan: "Taklimat",
  lokasi: "",
  pergi: "2027-01-19T06:00:00.000Z",
  kembali: "2027-01-19T09:00:00.000Z",
  perluPpd: true,
  skop: "sektor",
};

test("kontrak NEXa menerima simpan/pautan/padam dan menolak rujukan pelik", () => {
  assert.equal(nexaTakwimSchema.safeParse(simpan).success, true);
  assert.equal(nexaTakwimSchema.safeParse({ ...simpan, rujukan: "lain:7" }).success, false);
  assert.equal(nexaTakwimSchema.safeParse({ ...simpan, pergi: "2027-01-19" }).success, false);
  assert.equal(
    nexaTakwimSchema.safeParse({ tindakan: "pautan", rujukan: "nexa:7", sentraId: 3 }).success,
    true,
  );
  assert.equal(nexaTakwimSchema.safeParse({ tindakan: "padam", sentraId: 3 }).success, true);
});

test("kunci NEXa wajib dan mesti sepadan", () => {
  const asal = process.env.NEXA_SYNC_KUNCI;
  const minta = (a?: string) =>
    new Request("https://x.test/api/nexa/takwim", { headers: a ? { authorization: a } : {} });
  try {
    delete process.env.NEXA_SYNC_KUNCI;
    assert.equal(isAuthorizedNexaRequest(minta("Bearer ")), false);
    process.env.NEXA_SYNC_KUNCI = "ujian";
    assert.equal(isAuthorizedNexaRequest(minta()), false);
    assert.equal(isAuthorizedNexaRequest(minta("Bearer salah")), false);
    assert.equal(isAuthorizedNexaRequest(minta("Bearer ujian")), true);
  } finally {
    if (asal === undefined) delete process.env.NEXA_SYNC_KUNCI;
    else process.env.NEXA_SYNC_KUNCI = asal;
  }
});

test("aktiviti yang diurus di NEXa tidak boleh disunting di SentRa, walaupun oleh Admin", () => {
  const item = { kategori: "rancangan" as const, sektorId: 7, createdByUserId: null };
  const admin = { peranan: "Admin", id: 1, sektorId: null };
  assert.equal(canModifyTakwimItem(admin, item), true);
  assert.equal(canModifyTakwimItem(admin, { ...item, nexaRef: "nexa:7" }), false);
});
