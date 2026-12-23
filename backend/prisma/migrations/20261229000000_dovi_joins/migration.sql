-- AlterTable
ALTER TABLE "PublishPlanEntry" ADD COLUMN "dv" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PublishSeries" ADD COLUMN "dv" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PublishSeriesSeason" ADD COLUMN "dv" BOOLEAN;

-- AlterTable
ALTER TABLE "PublishSeriesFile" ADD COLUMN "hdr" TEXT;
ALTER TABLE "PublishSeriesFile" ADD COLUMN "joinId" TEXT;
ALTER TABLE "PublishSeriesFile" ADD COLUMN "joinedId" TEXT;
ALTER TABLE "PublishSeriesFile" ADD COLUMN "dvAlone" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PublishWebFilm" ADD COLUMN "joinId" TEXT;
ALTER TABLE "PublishWebFilm" ADD COLUMN "joinedId" TEXT;
ALTER TABLE "PublishWebFilm" ADD COLUMN "dvAlone" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "PublishDoviJoin" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "status" TEXT NOT NULL DEFAULT 'JOINING',
    "basePath" TEXT NOT NULL,
    "dvPath" TEXT NOT NULL,
    "outputPath" TEXT NOT NULL,
    "jobId" TEXT,
    "phase" TEXT,
    "progress" INTEGER,
    "code" TEXT NOT NULL DEFAULT '',
    "message" TEXT NOT NULL DEFAULT '',
    "warnings" TEXT NOT NULL DEFAULT '[]',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" DATETIME
);

-- CreateIndex
CREATE INDEX "PublishDoviJoin_outputPath_idx" ON "PublishDoviJoin"("outputPath");

-- CreateIndex
CREATE INDEX "PublishDoviJoin_status_idx" ON "PublishDoviJoin"("status");
