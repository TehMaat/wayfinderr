-- DropIndex
DROP INDEX "PublishSeriesFile_uploadId_key";

-- AlterTable
ALTER TABLE "Server" ADD COLUMN "packCommand" TEXT;

-- AlterTable
ALTER TABLE "Upload" ADD COLUMN "packFiles" TEXT;

-- AlterTable
ALTER TABLE "TorrentClient" ADD COLUMN "packCommand" TEXT;

-- AlterTable
ALTER TABLE "PublishSeries" ADD COLUMN "method" TEXT;

-- AlterTable
ALTER TABLE "PublishSeriesSeason" ADD COLUMN "method" TEXT;

-- CreateIndex
CREATE INDEX "PublishSeriesFile_uploadId_idx" ON "PublishSeriesFile"("uploadId");

