-- Skop aktiviti takwim: 'sektor' (lalai) = dicadangkan kepada sektor penganjur sahaja;
-- 'ppd' = aktiviti seluruh PPD, dicadangkan kepada semua pegawai semasa Daftar Pergerakan.
-- Medan eksplisit — JANGAN guna sektor_id = NULL untuk "semua" (FK ON DELETE SET NULL).
ALTER TABLE "takwim_aktiviti"
  ADD COLUMN IF NOT EXISTS "skop" text NOT NULL DEFAULT 'sektor';
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takwim_aktiviti_skop_check'
  ) THEN
    ALTER TABLE "takwim_aktiviti"
      ADD CONSTRAINT "takwim_aktiviti_skop_check" CHECK ("skop" IN ('sektor', 'ppd'));
  END IF;
END $$;
