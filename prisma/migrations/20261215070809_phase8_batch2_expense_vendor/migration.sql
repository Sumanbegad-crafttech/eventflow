-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "eventVendorId" TEXT;

-- CreateIndex
CREATE INDEX "Expense_eventVendorId_idx" ON "Expense"("eventVendorId");

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_eventVendorId_fkey" FOREIGN KEY ("eventVendorId") REFERENCES "EventVendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
