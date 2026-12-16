-- Card top-ups, and separating demo credit from real money. Additive only.
ALTER TABLE "Organization" ADD COLUMN "demoBalanceMicros" BIGINT NOT NULL DEFAULT 0;

-- Top-ups did not exist before this migration, so every existing buyer balance is demo credit.
UPDATE "Organization" SET "demoBalanceMicros" = GREATEST("balanceMicros" + "heldMicros", 0);

CREATE TABLE "TopUp" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "userId" TEXT,
    "amountCents" INTEGER NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'PENDING',
    "isTest" BOOLEAN NOT NULL,
    "dodoCheckoutId" TEXT,
    "dodoPaymentId" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TopUp_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TopUp_dodoCheckoutId_key" ON "TopUp"("dodoCheckoutId");
CREATE UNIQUE INDEX "TopUp_dodoPaymentId_key" ON "TopUp"("dodoPaymentId");
CREATE INDEX "TopUp_orgId_createdAt_idx" ON "TopUp"("orgId", "createdAt");
ALTER TABLE "TopUp" ADD CONSTRAINT "TopUp_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
