-- Marketplace: on-chain USDC (Base) checkout alongside Dodo Payments.

-- AlterTable
ALTER TABLE "Order" ADD COLUMN "paymentMethod" TEXT NOT NULL DEFAULT 'dodo',
ADD COLUMN "cryptoAmountUnits" TEXT,
ADD COLUMN "cryptoReceiver" TEXT,
ADD COLUMN "cryptoChainId" INTEGER,
ADD COLUMN "cryptoStartBlock" INTEGER,
ADD COLUMN "cryptoScannedTo" INTEGER,
ADD COLUMN "cryptoExpiresAt" TIMESTAMP(3),
ADD COLUMN "onchainTxHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Order_onchainTxHash_key" ON "Order"("onchainTxHash");

-- CreateIndex
CREATE INDEX "Order_paymentMethod_status_idx" ON "Order"("paymentMethod", "status");
