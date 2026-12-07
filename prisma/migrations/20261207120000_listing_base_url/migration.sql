-- The API base URL each listing's key was verified against, so a purchased key
-- can be used in the Playground even for custom (non-auto-detected) providers.
-- Nullable: existing listings fall back to detecting the provider.

-- AlterTable
ALTER TABLE "MarketplaceListing" ADD COLUMN     "baseUrl" TEXT;
