-- Live delivery tracking: GPS points reported by the rider during an active delivery.
-- Safe to re-run.
CREATE TABLE IF NOT EXISTS "DeliveryLocation" (
    "id" UUID NOT NULL,
    "assignmentId" UUID NOT NULL,
    "latitude" DECIMAL(10,7) NOT NULL,
    "longitude" DECIMAL(10,7) NOT NULL,
    "accuracyM" DECIMAL(8,1),
    "headingDeg" DECIMAL(5,1),
    "speedMps" DECIMAL(6,2),
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DeliveryLocation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "DeliveryLocation_assignmentId_recordedAt_idx" ON "DeliveryLocation"("assignmentId", "recordedAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DeliveryLocation_assignmentId_fkey') THEN
    ALTER TABLE "DeliveryLocation" ADD CONSTRAINT "DeliveryLocation_assignmentId_fkey"
      FOREIGN KEY ("assignmentId") REFERENCES "DeliveryAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
