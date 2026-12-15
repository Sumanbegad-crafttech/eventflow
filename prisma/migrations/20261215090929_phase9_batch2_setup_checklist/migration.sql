-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "setupDismissed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "setupProductTaggedDone" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "setupTestOrderDone" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "setupThemeBlockDone" BOOLEAN NOT NULL DEFAULT false;
