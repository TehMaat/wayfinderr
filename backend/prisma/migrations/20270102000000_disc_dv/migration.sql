-- The Dolby Vision of a WEB-DL put into the UHD in HDR10 of a disc (issue #272)
ALTER TABLE "PublishPlanEntry" ADD COLUMN "discDv" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "PublishDvPair" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "baseUploadId" TEXT NOT NULL,
    "dvUploadId" TEXT NOT NULL,
    "joinId" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "tmdbId" INTEGER,
    "outputUploadId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PublishDvPair_joinId_fkey" FOREIGN KEY ("joinId") REFERENCES "PublishDoviJoin" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PublishDvPair_joinId_key" ON "PublishDvPair"("joinId");
CREATE UNIQUE INDEX "PublishDvPair_baseUploadId_dvUploadId_key" ON "PublishDvPair"("baseUploadId", "dvUploadId");
CREATE INDEX "PublishDvPair_outputUploadId_idx" ON "PublishDvPair"("outputUploadId");
CREATE INDEX "PublishDvPair_tmdbId_idx" ON "PublishDvPair"("tmdbId");
