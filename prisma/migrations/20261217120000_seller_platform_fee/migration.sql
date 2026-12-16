-- Optional per-seller platform fee (basis points). Additive only: NULL keeps the platform default.
ALTER TABLE "Organization" ADD COLUMN "platformFeeBps" INTEGER;
