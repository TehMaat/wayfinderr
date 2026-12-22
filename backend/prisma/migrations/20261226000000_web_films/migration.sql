-- AlterTable
ALTER TABLE "PublishPlanEntry" ADD COLUMN "webDl" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "PublishWebFilm" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "uploadId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "year" INTEGER,
    "tmdbId" INTEGER,
    "service" TEXT NOT NULL DEFAULT '',
    "suffix" TEXT NOT NULL DEFAULT '',
    "signs" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PublishWebFilm_uploadId_fkey" FOREIGN KEY ("uploadId") REFERENCES "Upload" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "PublishWebFilm_uploadId_key" ON "PublishWebFilm"("uploadId");

-- CreateIndex
CREATE INDEX "PublishWebFilm_tmdbId_idx" ON "PublishWebFilm"("tmdbId");
