-- A torrent of others accepted for one season of a series of a list (issue #266): the season joins
-- the key; the choices already made keep 0, the whole part
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_PublishGapMark" (
    "kind" TEXT NOT NULL,
    "groupKey" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "quality" TEXT NOT NULL DEFAULT '',
    "unit" INTEGER NOT NULL DEFAULT 0,
    "season" INTEGER NOT NULL DEFAULT 0,
    "torrent" INTEGER NOT NULL DEFAULT 0,
    "value" TEXT NOT NULL DEFAULT '',
    "createdAt" TEXT NOT NULL,

    PRIMARY KEY ("kind", "groupKey", "action", "quality", "unit", "season")
);
INSERT INTO "new_PublishGapMark" ("action", "createdAt", "groupKey", "kind", "quality", "torrent", "unit", "value") SELECT "action", "createdAt", "groupKey", "kind", "quality", "torrent", "unit", "value" FROM "PublishGapMark";
DROP TABLE "PublishGapMark";
ALTER TABLE "new_PublishGapMark" RENAME TO "PublishGapMark";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
