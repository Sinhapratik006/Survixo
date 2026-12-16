-- Name and email on the provider/seller tables. Additive only: new nullable columns, then filled from existing rows.
ALTER TABLE "Organization" ADD COLUMN "ownerName" TEXT, ADD COLUMN "ownerEmail" TEXT;
ALTER TABLE "SellerEndpoint" ADD COLUMN "ownerName" TEXT, ADD COLUMN "ownerEmail" TEXT;
ALTER TABLE "ProviderCredential" ADD COLUMN "name" TEXT, ADD COLUMN "email" TEXT;
-- Provider already has a name.
ALTER TABLE "Provider" ADD COLUMN "email" TEXT;

-- Each organization's longest-standing owner.
UPDATE "Organization" o SET "ownerName" = w.name, "ownerEmail" = w.email
FROM (
    SELECT DISTINCT ON (m."orgId") m."orgId", u.name, u.email
    FROM "Membership" m JOIN "User" u ON u.id = m."userId"
    WHERE m.role = 'OWNER'
    ORDER BY m."orgId", m."createdAt", m.id
) w
WHERE w."orgId" = o.id;

UPDATE "SellerEndpoint" e SET "ownerName" = o."ownerName", "ownerEmail" = o."ownerEmail"
FROM "Organization" o WHERE o.id = e."orgId";
