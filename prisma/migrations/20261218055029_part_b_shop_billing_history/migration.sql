-- CreateTable
CREATE TABLE "ShopBillingHistory" (
    "id" TEXT NOT NULL,
    "shopDomain" TEXT NOT NULL,
    "firstTrialStartedAt" TIMESTAMP(3),
    "foundingDiscountGrantedAt" TIMESTAMP(3),
    "firstPaidPlanKey" TEXT,
    "interval" TEXT,
    "isTest" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopBillingHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShopBillingHistory_shopDomain_key" ON "ShopBillingHistory"("shopDomain");

-- CreateIndex
CREATE INDEX "ShopBillingHistory_foundingDiscountGrantedAt_isTest_idx" ON "ShopBillingHistory"("foundingDiscountGrantedAt", "isTest");
