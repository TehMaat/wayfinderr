-- The twin of a held file in a qBittorrent client of another machine (issue #85): clients
-- only searched ("search only"), the path mapping of their downloads, and the twin found.
ALTER TABLE "TorrentClient" ADD COLUMN "searchOnly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TorrentClient" ADD COLUMN "qbitDir" TEXT;
ALTER TABLE "TorrentClient" ADD COLUMN "sshDir" TEXT;
ALTER TABLE "Upload" ADD COLUMN "holdTwin" TEXT;
