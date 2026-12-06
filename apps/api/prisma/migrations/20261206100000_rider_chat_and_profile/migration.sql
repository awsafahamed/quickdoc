-- Customer and rider can chat about a delivery, separately from the customer and shop thread.
ALTER TABLE "OrderMessage" ADD COLUMN "channel" VARCHAR(8) NOT NULL DEFAULT 'SHOP';
CREATE INDEX "OrderMessage_orderId_channel_createdAt_idx" ON "OrderMessage"("orderId", "channel", "createdAt");

-- Rider profile picture and driving licence number.
ALTER TABLE "RiderProfile" ADD COLUMN "licenseNumber" VARCHAR(40);
ALTER TABLE "RiderProfile" ADD COLUMN "photoUpdatedAt" TIMESTAMP(3);
CREATE TABLE "RiderPhoto" (
    "riderId" UUID NOT NULL,
    "mimeType" VARCHAR(40) NOT NULL,
    "data" BYTEA NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RiderPhoto_pkey" PRIMARY KEY ("riderId")
);
ALTER TABLE "RiderPhoto" ADD CONSTRAINT "RiderPhoto_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "RiderProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE;
