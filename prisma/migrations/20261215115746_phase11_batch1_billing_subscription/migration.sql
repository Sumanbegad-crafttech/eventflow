-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "foundingDiscountApplied" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "subscriptionCheckedAt" TIMESTAMP(3),
ADD COLUMN     "subscriptionId" TEXT,
ADD COLUMN     "subscriptionInterval" TEXT,
ADD COLUMN     "subscriptionPlanKey" TEXT NOT NULL DEFAULT 'free',
ADD COLUMN     "subscriptionStatus" TEXT NOT NULL DEFAULT 'FREE',
ADD COLUMN     "subscriptionTrialEndsAt" TIMESTAMP(3);
