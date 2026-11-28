-- Guest checkout: customers can order with name and phone, then save an account later. Safe to re-run.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isGuest" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "User_isGuest_createdAt_idx" ON "User"("isGuest", "createdAt");
