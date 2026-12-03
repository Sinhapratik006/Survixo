-- Purchases deliver the seller's real key: link each purchase to a listing and
-- the marketplace Order that fulfils it. api_key is filled only on delivery.
-- Additive only: no rows are changed or removed.

-- AlterTable
ALTER TABLE "purchases" ADD COLUMN     "key_delivered_at" TIMESTAMP(3),
ADD COLUMN     "listing_id" TEXT,
ADD COLUMN     "order_id" TEXT,
ALTER COLUMN "api_key" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "purchases_order_id_key" ON "purchases"("order_id");

-- CreateIndex
CREATE INDEX "purchases_listing_id_idx" ON "purchases"("listing_id");

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "MarketplaceListing"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

