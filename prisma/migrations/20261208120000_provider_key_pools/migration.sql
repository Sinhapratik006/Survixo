-- Verified providers and key-pool listings. Additive only: no existing data changes.
ALTER TABLE "Organization" ADD COLUMN "verifiedProvider" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "MarketplaceListing" ADD COLUMN "isPool" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "MarketplaceListing" ADD COLUMN "deliverRawKey" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "PoolKeyStatus" AS ENUM ('AVAILABLE', 'ASSIGNED', 'REVOKED');

CREATE TABLE "PoolKey" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "keyEncrypted" TEXT NOT NULL,
    "keyHint" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "status" "PoolKeyStatus" NOT NULL DEFAULT 'AVAILABLE',
    "orderId" TEXT,
    "assignedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PoolKey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PoolKey_keyHash_key" ON "PoolKey"("keyHash");
CREATE UNIQUE INDEX "PoolKey_orderId_key" ON "PoolKey"("orderId");
CREATE INDEX "PoolKey_listingId_status_idx" ON "PoolKey"("listingId", "status");

ALTER TABLE "PoolKey" ADD CONSTRAINT "PoolKey_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "MarketplaceListing"("id") ON DELETE CASCADE ON UPDATE CASCADE;
