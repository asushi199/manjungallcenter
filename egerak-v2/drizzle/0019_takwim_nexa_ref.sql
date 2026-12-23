-- Aktiviti takwim USTP yang diurus di NEXa Manjung dan disegerakkan ke SentRa
-- (POST /api/nexa/takwim). `nexa_ref` = rujukan sesi NEXa; NULL = aktiviti SentRa biasa.
ALTER TABLE "takwim_aktiviti" ADD COLUMN IF NOT EXISTS "nexa_ref" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "takwim_aktiviti_nexa_ref_idx" ON "takwim_aktiviti" ("nexa_ref");
