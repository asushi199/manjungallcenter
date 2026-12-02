ALTER TABLE "takwim_aktiviti"
  ADD COLUMN IF NOT EXISTS "perlu_ppd" boolean NOT NULL DEFAULT false;
