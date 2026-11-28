-- Keep the public identity attached to a post independently of the account's current role.
-- Until both versions are deployed, an old writer may still leave the column empty.
ALTER TABLE board_posts ADD COLUMN author_mode TEXT CHECK (author_mode IN ('member', 'staff'));

UPDATE board_posts SET author_mode = CASE WHEN EXISTS (
  SELECT 1 FROM board_profiles pr WHERE pr.user_id = board_posts.user_id AND pr.role = 'staff'
) THEN 'staff' ELSE 'member' END;
