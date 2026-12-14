-- Local users (issue #183): the one account of earlier versions, kept in Setting, becomes the
-- first ADMIN, with its token version (its sessions keep working) and its API key (bookrr and
-- scripts keep working); without an API key it gets a new one.
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'USER',
    "tokenVersion" INTEGER NOT NULL DEFAULT 1,
    "apiKey" TEXT NOT NULL,
    "disabled" BOOLEAN NOT NULL DEFAULT false,
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
    "lastLoginAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
CREATE UNIQUE INDEX "User_apiKey_key" ON "User"("apiKey");

INSERT INTO "User" ("id", "username", "passwordHash", "role", "tokenVersion", "apiKey", "updatedAt")
SELECT
    'u' || lower(hex(randomblob(12))),
    "name"."value",
    "hash"."value",
    'ADMIN',
    COALESCE((SELECT CAST("value" AS INTEGER) FROM "Setting" WHERE "key" = 'auth_token_version'), 1),
    COALESCE((SELECT "value" FROM "Setting" WHERE "key" = 'api_key'), lower(hex(randomblob(24)))),
    CURRENT_TIMESTAMP
FROM "Setting" AS "name"
JOIN "Setting" AS "hash" ON "hash"."key" = 'auth_password_hash'
WHERE "name"."key" = 'auth_username';

DELETE FROM "Setting" WHERE "key" IN ('auth_username', 'auth_password_hash', 'auth_token_version', 'api_key');
