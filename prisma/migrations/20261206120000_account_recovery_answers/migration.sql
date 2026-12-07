-- Backup password reset: a hash of the date of birth and favourite animal a
-- user gives at sign-up. Nullable: existing users and Google sign-ups have none.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "recoveryHash" TEXT;
