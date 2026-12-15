-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "taxAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "taxAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
