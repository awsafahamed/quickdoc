-- Shop products, order chat, shop billing plans and rider legs for attestation bookings. Safe to re-run.
CREATE TABLE IF NOT EXISTS "SubscriptionPlan" (
  "id" UUID NOT NULL,
  "name" VARCHAR(80) NOT NULL,
  "kind" VARCHAR(16) NOT NULL,
  "monthlyFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "commissionRate" DECIMAL(5,4) NOT NULL,
  "description" VARCHAR(500),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SubscriptionPlan_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionPlan_name_key" ON "SubscriptionPlan"("name");

ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "planId" UUID;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "productSubtotal" DECIMAL(12,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "ShopProduct" (
  "id" UUID NOT NULL,
  "shopId" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "category" VARCHAR(60) NOT NULL,
  "description" VARCHAR(500),
  "price" DECIMAL(12,2) NOT NULL,
  "unit" VARCHAR(24) NOT NULL DEFAULT 'item',
  "stock" INTEGER,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ShopProduct_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ShopProduct_shopId_active_idx" ON "ShopProduct"("shopId", "active");

CREATE TABLE IF NOT EXISTS "OrderProductItem" (
  "id" UUID NOT NULL,
  "orderId" UUID NOT NULL,
  "productId" UUID,
  "name" VARCHAR(120) NOT NULL,
  "unitPrice" DECIMAL(12,2) NOT NULL,
  "quantity" INTEGER NOT NULL,
  "total" DECIMAL(12,2) NOT NULL,
  CONSTRAINT "OrderProductItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "OrderProductItem_orderId_idx" ON "OrderProductItem"("orderId");

CREATE TABLE IF NOT EXISTS "OrderMessage" (
  "id" UUID NOT NULL,
  "orderId" UUID NOT NULL,
  "senderId" UUID NOT NULL,
  "senderRole" VARCHAR(16) NOT NULL,
  "body" VARCHAR(2000) NOT NULL,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrderMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "OrderMessage_orderId_createdAt_idx" ON "OrderMessage"("orderId", "createdAt");

CREATE TABLE IF NOT EXISTS "CourierTask" (
  "id" UUID NOT NULL,
  "kind" VARCHAR(24) NOT NULL,
  "attestationJobId" UUID NOT NULL,
  "riderId" UUID,
  "status" VARCHAR(16) NOT NULL DEFAULT 'OPEN',
  "fromAddress" JSONB NOT NULL,
  "toAddress" JSONB NOT NULL,
  "fee" DECIMAL(12,2) NOT NULL,
  "codeHash" TEXT NOT NULL,
  "codeEncrypted" TEXT,
  "codeAttempts" INTEGER NOT NULL DEFAULT 0,
  "assignedAt" TIMESTAMP(3),
  "pickedUpAt" TIMESTAMP(3),
  "deliveredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CourierTask_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CourierTask_attestationJobId_kind_key" ON "CourierTask"("attestationJobId", "kind");
CREATE INDEX IF NOT EXISTS "CourierTask_status_createdAt_idx" ON "CourierTask"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "CourierTask_riderId_status_idx" ON "CourierTask"("riderId", "status");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Shop_planId_fkey') THEN
    ALTER TABLE "Shop" ADD CONSTRAINT "Shop_planId_fkey" FOREIGN KEY ("planId") REFERENCES "SubscriptionPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ShopProduct_shopId_fkey') THEN
    ALTER TABLE "ShopProduct" ADD CONSTRAINT "ShopProduct_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OrderProductItem_orderId_fkey') THEN
    ALTER TABLE "OrderProductItem" ADD CONSTRAINT "OrderProductItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OrderProductItem_productId_fkey') THEN
    ALTER TABLE "OrderProductItem" ADD CONSTRAINT "OrderProductItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "ShopProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OrderMessage_orderId_fkey') THEN
    ALTER TABLE "OrderMessage" ADD CONSTRAINT "OrderMessage_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CourierTask_attestationJobId_fkey') THEN
    ALTER TABLE "CourierTask" ADD CONSTRAINT "CourierTask_attestationJobId_fkey" FOREIGN KEY ("attestationJobId") REFERENCES "AttestationJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CourierTask_riderId_fkey') THEN
    ALTER TABLE "CourierTask" ADD CONSTRAINT "CourierTask_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "RiderProfile"("userId") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
