-- Phone push notifications and instant in-app updates. Idempotent so a partly applied deploy can be re-run.
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "pushedAt" TIMESTAMP(3);
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "audience" VARCHAR(10);

-- Everything created before this release counts as already delivered (no burst of old alerts).
UPDATE "Notification" SET "pushedAt" = CURRENT_TIMESTAMP WHERE "pushedAt" IS NULL;

-- The delivery loop only ever looks at the few rows not sent yet.
CREATE INDEX IF NOT EXISTS "Notification_unpushed_idx" ON "Notification" ("createdAt") WHERE "pushedAt" IS NULL;

CREATE TABLE IF NOT EXISTS "DeviceToken" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "token" TEXT NOT NULL,
  "platform" VARCHAR(10) NOT NULL,
  "app" VARCHAR(10) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DeviceToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DeviceToken_token_key" ON "DeviceToken" ("token");
CREATE INDEX IF NOT EXISTS "DeviceToken_userId_idx" ON "DeviceToken" ("userId");

DO $$ BEGIN
  ALTER TABLE "DeviceToken" ADD CONSTRAINT "DeviceToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
