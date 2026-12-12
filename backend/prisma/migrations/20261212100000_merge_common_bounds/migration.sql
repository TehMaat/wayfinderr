-- The boundaries of the film in common marked by hand on the timeline of the report (issue #168),
-- passed to Dyadrr as --common-start and --common-end (0.36.0 or later) in the analysis and the merge.
ALTER TABLE "MergePair" ADD COLUMN "commonStartMs" INTEGER;
ALTER TABLE "MergePair" ADD COLUMN "commonEndMs" INTEGER;
