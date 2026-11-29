-- Shop profile pictures. Idempotent so a partially applied deploy can be re-run.
ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "logoUpdatedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "ShopLogo" (
  "shopId" UUID NOT NULL,
  "mimeType" VARCHAR(40) NOT NULL,
  "data" BYTEA NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ShopLogo_pkey" PRIMARY KEY ("shopId")
);

DO $$ BEGIN
  ALTER TABLE "ShopLogo" ADD CONSTRAINT "ShopLogo_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
