-- Kitchen tickets print by themselves on the shop PC's kitchen printer: when a PC took the ticket, and when it printed.
ALTER TABLE "Kot" ADD COLUMN "printClaimedAt" TIMESTAMP(3),
ADD COLUMN "printedAt" TIMESTAMP(3);
-- Tickets from before this never print by themselves.
UPDATE "Kot" SET "printedAt" = "createdAt";
