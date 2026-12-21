-- The lists of series on MDBList (issue #229): a list is followed as a list of films or of series,
-- and a list with both can be followed once per kind. The lists followed so far are of films.
ALTER TABLE "PublishGapList" ADD COLUMN "mediatype" TEXT NOT NULL DEFAULT 'movie';

-- DropIndex
DROP INDEX "PublishGapList_source_path_key";

-- CreateIndex
CREATE UNIQUE INDEX "PublishGapList_source_path_mediatype_key" ON "PublishGapList"("source", "path", "mediatype");
