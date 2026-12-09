-- When Wayfinderr deleted each of the two files of a merge (issue #144): after the merge
-- ("delete" in Choices) or later by hand. Pairs merged before are filled in at start.
ALTER TABLE "MergePair" ADD COLUMN "fileADeletedAt" DATETIME;
ALTER TABLE "MergePair" ADD COLUMN "fileBDeletedAt" DATETIME;
