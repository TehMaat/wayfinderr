-- A rip ripped again with "Read the disc again" (issue #189): once the disc is scanned it stops
-- for the choice of the title, even when the automatic one would be sure.
ALTER TABLE "Rip" ADD COLUMN "chooseAfterScan" BOOLEAN NOT NULL DEFAULT false;
