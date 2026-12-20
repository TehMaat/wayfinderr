-- The film's title on TMDB, shown in "To improve" (issue #221): the names of the releases are
-- compared in lower case and the page showed them so.
ALTER TABLE "PublishBestResolution" ADD COLUMN "title" TEXT NOT NULL DEFAULT '';
