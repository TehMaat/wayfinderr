-- AlterTable
ALTER TABLE "PublishDoviJoin" ADD COLUMN "lastJob" TEXT;
ALTER TABLE "PublishDoviJoin" ADD COLUMN "workingAt" DATETIME;

-- The joins at work now
UPDATE "PublishDoviJoin" SET "lastJob" = "jobId" WHERE "jobId" IS NOT NULL;
UPDATE "PublishDoviJoin" SET "workingAt" = "startedAt" WHERE "jobId" IS NOT NULL AND "phase" IS NOT NULL;

-- CreateTable
CREATE TABLE "JobReport" (
    "job" TEXT NOT NULL PRIMARY KEY,
    "command" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "code" TEXT NOT NULL DEFAULT '',
    "files" TEXT NOT NULL,
    "pairId" TEXT,
    "joinId" TEXT,
    "dyadrr" TEXT,
    "report" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "JobReport_createdAt_idx" ON "JobReport"("createdAt");

-- The reports the pairs have now, so that the history does not start empty
INSERT INTO "JobReport" ("job", "command", "decision", "code", "files", "pairId", "dyadrr", "report", "createdAt")
SELECT 'analyze-' || "id", 'analyze', COALESCE(json_extract("report", '$.decision'), 'error'), COALESCE(json_extract("report", '$.reasons[0].code'), ''),
       json_array("fileA", "fileB"), "id", json_extract("report", '$.dyadrr'), "report", COALESCE("completedAt", "createdAt")
FROM "MergePair" WHERE json_valid("report");
INSERT INTO "JobReport" ("job", "command", "decision", "code", "files", "pairId", "dyadrr", "report", "createdAt")
SELECT 'merge-' || "id", 'merge', COALESCE(json_extract("mergeReport", '$.decision'), 'error'), COALESCE(json_extract("mergeReport", '$.reasons[0].code'), ''),
       json_array("fileA", "fileB"), "id", json_extract("mergeReport", '$.dyadrr'), "mergeReport", COALESCE("mergedAt", "updatedAt")
FROM "MergePair" WHERE json_valid("mergeReport");
