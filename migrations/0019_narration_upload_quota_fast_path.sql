-- All stored audio is an upper bound for the pending-upload pool. Keep this
-- inexpensive to read even when a work already contains hundreds of takes.
CREATE TABLE narration_asset_totals (
  user_id TEXT PRIMARY KEY,
  size INTEGER NOT NULL CHECK(size >= 0)
);
INSERT INTO narration_asset_totals(user_id,size)
SELECT user_id,SUM(size) FROM narration_assets GROUP BY user_id;

CREATE TRIGGER narration_asset_total_insert
AFTER INSERT ON narration_assets
BEGIN
  INSERT INTO narration_asset_totals(user_id,size) VALUES(NEW.user_id,NEW.size)
  ON CONFLICT(user_id) DO UPDATE SET size=size+excluded.size;
END;

CREATE TRIGGER narration_asset_total_delete
AFTER DELETE ON narration_assets
BEGIN
  UPDATE narration_asset_totals SET size=size-OLD.size WHERE user_id=OLD.user_id;
  DELETE FROM narration_asset_totals WHERE user_id=OLD.user_id AND size=0;
END;

DROP TRIGGER IF EXISTS narration_assets_pending_capacity;
CREATE TRIGGER narration_assets_pending_capacity
BEFORE INSERT ON narration_assets
WHEN NOT EXISTS (SELECT 1 FROM narration_assets WHERE user_id=NEW.user_id AND hash=NEW.hash)
 AND CASE
   WHEN NEW.size + COALESCE((SELECT size FROM narration_asset_totals WHERE user_id=NEW.user_id),0)
       <= 5368709120 THEN 0
   ELSE NEW.size + COALESCE((
     SELECT SUM(a.size) FROM narration_assets a
     WHERE a.user_id=NEW.user_id AND a.storage_version IS NOT NULL
       AND a.hash NOT IN (
         SELECT h.value FROM narration_asset_refs r, json_each(r.hashes) h
         WHERE r.user_id=NEW.user_id
       )
   ),0) > 5368709120
 END
BEGIN SELECT RAISE(ABORT, 'narration_upload_capacity'); END;
