-- The OIDC identity a user links to their account (issue #185): one identity, one user.
ALTER TABLE "User" ADD COLUMN "oidcIssuer" TEXT;
ALTER TABLE "User" ADD COLUMN "oidcSubject" TEXT;
ALTER TABLE "User" ADD COLUMN "oidcName" TEXT;
ALTER TABLE "User" ADD COLUMN "oidcLinkedAt" DATETIME;

CREATE UNIQUE INDEX "User_oidcIssuer_oidcSubject_key" ON "User"("oidcIssuer", "oidcSubject");
