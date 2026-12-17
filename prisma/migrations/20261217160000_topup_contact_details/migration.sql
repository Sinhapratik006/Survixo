-- Name and email of the person who paid, on each top-up. Additive only: new nullable columns, then filled from existing rows.
ALTER TABLE "TopUp" ADD COLUMN "name" TEXT, ADD COLUMN "email" TEXT;

UPDATE "TopUp" t SET "name" = u.name, "email" = u.email
FROM "User" u WHERE u.id = t."userId";
