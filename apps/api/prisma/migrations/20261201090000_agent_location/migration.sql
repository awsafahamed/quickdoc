-- Agents get a map location so attestation pickup/return distances are calculated, not typed. Safe to re-run.
ALTER TABLE "AgentProfile" ADD COLUMN IF NOT EXISTS "latitude" DECIMAL(10,7);
ALTER TABLE "AgentProfile" ADD COLUMN IF NOT EXISTS "longitude" DECIMAL(10,7);
