-- Additive composite indexes for real list/dashboard filters and sorts (no data changes)
CREATE INDEX IF NOT EXISTS "Booking_shopId_status_createdAt_idx" ON "Booking"("shopId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "Event_shopId_status_eventDate_idx" ON "Event"("shopId", "status", "eventDate");
CREATE INDEX IF NOT EXISTS "Task_shopId_status_dueDate_idx" ON "Task"("shopId", "status", "dueDate");
