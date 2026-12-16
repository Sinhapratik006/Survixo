-- Top-ups paid in USDT on Solana. Additive only.
ALTER TABLE "TopUp" ADD COLUMN "method" TEXT NOT NULL DEFAULT 'card',
ADD COLUMN "cryptoAmountUnits" BIGINT,
ADD COLUMN "cryptoTxId" TEXT;

CREATE UNIQUE INDEX "TopUp_cryptoTxId_key" ON "TopUp"("cryptoTxId");
