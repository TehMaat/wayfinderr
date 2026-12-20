-- bookrr no longer sends anything (issue #207): the .torrent files and the pairs it sent are the
-- plan's, imported in issue #206. And the uploads come from the tracker (issue #211): the bookrr
-- settings saved in the GUI are no longer read.
UPDATE "SourceTorrent" SET "origin" = 'plan' WHERE "origin" = 'bookrr';
UPDATE "MergePlan" SET "origin" = 'plan' WHERE "origin" = 'bookrr';
DELETE FROM "Setting" WHERE "key" IN ('publish_setting_BOOKRR_URL', 'publish_setting_BOOKRR_USER', 'publish_setting_BOOKRR_PASSWORD');
