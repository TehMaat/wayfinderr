-- CreateTable
CREATE TABLE "ListoAccount" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    "token" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "listoUserId" INTEGER NOT NULL,
    "listoName" TEXT NOT NULL,
    "error" TEXT NOT NULL DEFAULT '',
    "syncedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ListoAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ListoEntry" (
    "userId" TEXT NOT NULL,
    "mediaType" TEXT NOT NULL,
    "tmdbId" INTEGER NOT NULL,
    "season" INTEGER NOT NULL DEFAULT -1,
    "episode" INTEGER NOT NULL DEFAULT -1,
    "entryId" INTEGER NOT NULL,
    "sent" TEXT NOT NULL DEFAULT '{}',

    PRIMARY KEY ("userId", "mediaType", "tmdbId", "season", "episode"),
    CONSTRAINT "ListoEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "ListoAccount" ("userId") ON DELETE CASCADE ON UPDATE CASCADE
);

-- AlterTable: columns added in place, so the tables that hang from these are never touched
ALTER TABLE "PublishPlanEntry" ADD COLUMN "addedById" TEXT REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PublishSeries" ADD COLUMN "addedById" TEXT REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
