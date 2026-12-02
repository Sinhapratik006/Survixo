-- Marketplace buyer payments move from manual USDC/USDT transfers to Dodo Payments.

-- AlterTable: Dodo checkout + payment ids on orders
ALTER TABLE "Order" ADD COLUMN "dodoCheckoutId" TEXT,
ADD COLUMN "dodoPaymentId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Order_dodoCheckoutId_key" ON "Order"("dodoCheckoutId");
CREATE UNIQUE INDEX "Order_dodoPaymentId_key" ON "Order"("dodoPaymentId");

-- AlterTable: platform USDC/USDT receiving wallets are no longer used
ALTER TABLE "Organization" DROP COLUMN "usdcWalletAddress",
DROP COLUMN "usdtWalletAddress";
