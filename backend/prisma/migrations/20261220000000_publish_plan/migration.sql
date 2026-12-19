-- The release plan of the publishing module (issue #206): the films to release, their .torrent
-- files (SourceTorrent rows), the best release found with Prowlarr and the full discs found.
-- CreateTable
CREATE TABLE "PublishPlanEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tmdbId" INTEGER NOT NULL,
    "imdbId" INTEGER NOT NULL DEFAULT 0,
    "title" TEXT NOT NULL,
    "originalTitle" TEXT NOT NULL DEFAULT '',
    "releaseDate" TEXT NOT NULL DEFAULT '',
    "posterPath" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'todo',
    "source" TEXT NOT NULL DEFAULT '',
    "sourceTitle" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "releaseId" INTEGER,
    "version" TEXT,
    "mergePlanId" TEXT,
    "bookrrId" INTEGER,
    "doneAt" DATETIME,
    "downloadedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "PublishPlanTorrent" (
    "planId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "infoHash" TEXT NOT NULL,
    "sentClientId" TEXT,
    "sentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("planId", "position"),
    CONSTRAINT "PublishPlanTorrent_planId_fkey" FOREIGN KEY ("planId") REFERENCES "PublishPlanEntry" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PublishBestResolution" (
    "film" TEXT NOT NULL PRIMARY KEY,
    "resolution" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL DEFAULT '',
    "indexer" TEXT NOT NULL DEFAULT '',
    "url" TEXT NOT NULL DEFAULT '',
    "seeders" INTEGER NOT NULL DEFAULT 0,
    "results" INTEGER NOT NULL DEFAULT 0,
    "ranking" INTEGER NOT NULL DEFAULT 0,
    "checkedAt" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "PublishDiscSearch" (
    "film" TEXT NOT NULL PRIMARY KEY,
    "searching" BOOLEAN NOT NULL DEFAULT false,
    "checkedAt" DATETIME,
    "error" TEXT NOT NULL DEFAULT '',
    "discs" TEXT NOT NULL DEFAULT '[]',
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "PublishPlanEntry_tmdbId_key" ON "PublishPlanEntry"("tmdbId");

-- CreateIndex
CREATE UNIQUE INDEX "PublishPlanEntry_bookrrId_key" ON "PublishPlanEntry"("bookrrId");

-- CreateIndex
CREATE INDEX "PublishPlanTorrent_infoHash_idx" ON "PublishPlanTorrent"("infoHash");

