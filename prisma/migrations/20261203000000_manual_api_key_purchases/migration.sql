-- Manual-verification API key purchases ($50). The team fills order_no_admin by hand;
-- the server sets payment_verified when it matches order_no_user.

-- CreateTable
CREATE TABLE "purchases" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "user_name" TEXT,
    "user_email" TEXT NOT NULL,
    "api_key" TEXT NOT NULL,
    "order_no_user" TEXT,
    "order_no_admin" TEXT,
    "payment_verified" BOOLEAN NOT NULL DEFAULT false,
    "amount_cents" INTEGER NOT NULL DEFAULT 5000,
    "order_no_submitted_at" TIMESTAMP(3),
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchases_user_id_idx" ON "purchases"("user_id");

-- CreateIndex
CREATE INDEX "purchases_payment_verified_idx" ON "purchases"("payment_verified");

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
