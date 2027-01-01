-- Local release with ITTUP in its own container (issue #285): the clients set before keep their SSH command
ALTER TABLE "TorrentClient" ADD COLUMN "localVia" TEXT NOT NULL DEFAULT 'SSH';
ALTER TABLE "Upload" ADD COLUMN "releaseSeeding" TEXT;
