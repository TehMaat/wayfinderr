-- A held file whose film is ripped again (issue #184): the rip whose new file the same upload
-- waits for, so that its pairs stay and are analyzed again once the file is back.
ALTER TABLE "Upload" ADD COLUMN "ripAgainId" TEXT;
