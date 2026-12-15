-- CreateTable
CREATE TABLE "EventPayment" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "receivedDate" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EventPayment_shopId_idx" ON "EventPayment"("shopId");

-- CreateIndex
CREATE INDEX "EventPayment_eventId_idx" ON "EventPayment"("eventId");

-- CreateIndex
CREATE INDEX "EventPayment_shopId_receivedDate_idx" ON "EventPayment"("shopId", "receivedDate");

-- AddForeignKey
ALTER TABLE "EventPayment" ADD CONSTRAINT "EventPayment_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventPayment" ADD CONSTRAINT "EventPayment_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
