-- New channels need the first page of their uploads playlist, even on databases
-- where migration 005 created sync_status with its original 'complete' default.
ALTER TABLE public.channels ALTER COLUMN sync_status SET DEFAULT 'pending';

-- A latest-uploads refresh can insert 50 videos without ever walking the playlist.
-- Keep those videos, category assignments, and any valid full-import checkpoints.
UPDATE public.channels c
SET sync_status = 'pending'
WHERE c.sync_status = 'complete'
  AND c.last_full_sync_at IS NULL
  AND c.sync_page_token IS NULL
  AND c.synced_video_count = 0
  AND GREATEST(c.total_video_count, c.video_count) > 0;
