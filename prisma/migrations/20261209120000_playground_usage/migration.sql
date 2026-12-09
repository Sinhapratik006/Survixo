-- Playground usage per purchased key. Additive only: no existing data changes.
CREATE TABLE "PlaygroundUsage" (
    "orderId" TEXT NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "unpricedRequests" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" BIGINT NOT NULL DEFAULT 0,
    "outputTokens" BIGINT NOT NULL DEFAULT 0,
    "costMicros" BIGINT NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlaygroundUsage_pkey" PRIMARY KEY ("orderId")
);

ALTER TABLE "PlaygroundUsage" ADD CONSTRAINT "PlaygroundUsage_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
