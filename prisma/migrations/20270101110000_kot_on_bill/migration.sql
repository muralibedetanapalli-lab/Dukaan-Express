-- Counter bills can go to the kitchen as a ticket when they're saved (the shop's choice).
ALTER TABLE "Shop" ADD COLUMN "kotOnBill" BOOLEAN NOT NULL DEFAULT false;
-- Orders made by such a bill, only to carry its kitchen ticket.
ALTER TABLE "TableOrder" ADD COLUMN "counterBill" BOOLEAN NOT NULL DEFAULT false;
