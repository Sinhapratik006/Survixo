-- Payouts record who is paid and where: wallet columns, plus a backfill that
-- fills name / email / wallet on existing payouts where they are empty.
-- Only NULL fields are filled; nothing is overwritten or removed.

-- AlterTable
ALTER TABLE "Payout" ADD COLUMN     "walletAddress" TEXT,
ADD COLUMN     "walletNetwork" "PayoutNetwork";


-- Backfill name / email from the user who requested the payout.
UPDATE "Payout" AS p
SET "name"  = COALESCE(p."name", u."name"),
    "email" = COALESCE(p."email", u."email")
FROM "User" AS u
WHERE u."id" = p."requestedById"
  AND (p."name" IS NULL OR p."email" IS NULL);

-- Backfill the wallet from the seller's current payout account.
UPDATE "Payout" AS p
SET "walletAddress" = c."walletAddress",
    "walletNetwork" = c."network"
FROM "CryptoPayoutAccount" AS c
WHERE c."orgId" = p."orgId"
  AND p."walletAddress" IS NULL;
