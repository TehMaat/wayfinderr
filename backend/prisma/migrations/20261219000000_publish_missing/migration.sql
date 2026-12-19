-- The publishing module (issue #205): the missing films and seasons moved here from bookrr,
-- with the user's choices on them and the lists of films they follow.
-- CreateTable
CREATE TABLE "PublishGapGroup" (
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "missing" INTEGER NOT NULL DEFAULT 0,
    "data" TEXT NOT NULL DEFAULT '{}',
    "checkedAt" TEXT NOT NULL,

    PRIMARY KEY ("kind", "key")
);

-- CreateTable
CREATE TABLE "PublishGapMark" (
    "kind" TEXT NOT NULL,
    "groupKey" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "quality" TEXT NOT NULL DEFAULT '',
    "unit" INTEGER NOT NULL DEFAULT 0,
    "torrent" INTEGER NOT NULL DEFAULT 0,
    "value" TEXT NOT NULL DEFAULT '',
    "createdAt" TEXT NOT NULL,

    PRIMARY KEY ("kind", "groupKey", "action", "quality", "unit")
);

-- CreateTable
CREATE TABLE "PublishGapList" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "source" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "createdAt" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "PublishGapList_source_path_key" ON "PublishGapList"("source", "path");

