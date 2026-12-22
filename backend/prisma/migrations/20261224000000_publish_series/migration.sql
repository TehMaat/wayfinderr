-- The series published as WEB-DL (issue #236): the ones in the plan with their seasons, the titles the
-- files write them with, and the episodes in the folder of the series
-- AlterTable
ALTER TABLE "TorrentClient" ADD COLUMN "hostSeriesDir" TEXT;

-- CreateTable
CREATE TABLE "PublishSeries" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tmdbId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "originalTitle" TEXT NOT NULL DEFAULT '',
    "year" TEXT NOT NULL DEFAULT '',
    "posterPath" TEXT NOT NULL DEFAULT '',
    "after" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "PublishSeriesSeason" (
    "seriesId" TEXT NOT NULL,
    "season" INTEGER NOT NULL,
    "episodes" TEXT NOT NULL DEFAULT '[]',
    "checkedAt" DATETIME NOT NULL,

    PRIMARY KEY ("seriesId", "season"),
    CONSTRAINT "PublishSeriesSeason_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "PublishSeries" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PublishSeriesName" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "tmdbId" INTEGER,
    "tmdbTitle" TEXT NOT NULL DEFAULT '',
    "tmdbYear" TEXT NOT NULL DEFAULT '',
    "posterPath" TEXT NOT NULL DEFAULT '',
    "ignored" BOOLEAN NOT NULL DEFAULT false,
    "checkedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "PublishSeriesFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "path" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "size" BIGINT NOT NULL,
    "nameKey" TEXT,
    "season" INTEGER NOT NULL DEFAULT 0,
    "episode" INTEGER NOT NULL DEFAULT 0,
    "episodeEnd" INTEGER,
    "title" TEXT NOT NULL DEFAULT '',
    "service" TEXT NOT NULL DEFAULT '',
    "suffix" TEXT NOT NULL DEFAULT '',
    "uploadId" TEXT,
    "startedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PublishSeriesFile_nameKey_fkey" FOREIGN KEY ("nameKey") REFERENCES "PublishSeriesName" ("key") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "PublishSeries_tmdbId_key" ON "PublishSeries"("tmdbId");

-- CreateIndex
CREATE UNIQUE INDEX "PublishSeriesFile_path_key" ON "PublishSeriesFile"("path");

-- CreateIndex
CREATE UNIQUE INDEX "PublishSeriesFile_uploadId_key" ON "PublishSeriesFile"("uploadId");

-- CreateIndex
CREATE INDEX "PublishSeriesFile_nameKey_idx" ON "PublishSeriesFile"("nameKey");

