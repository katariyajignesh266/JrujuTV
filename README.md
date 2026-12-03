# JrujuTV — Premium Children's Video Platform

Curated, parent-controlled video platform designed specifically for children. Built with Next.js 15, React 19, Tailwind CSS, Supabase (Auth, Postgres, Edge Functions), and hosted on Render.

---

## ⚡ Pure-Video Shorts Engine

The feed matches each enabled channel’s YouTube Shorts playlist with videos imported into the library. It interleaves channels, applies the parent’s per-channel limits and skips Shorts the signed-in viewer has watched at least halfway.

Deployments with only the public Supabase configuration use the existing family-scoped `get_shorts_feed` catalog. Each candidate must resolve as a YouTube Short and have a square or vertical embeddable player. This path inherits the database’s candidate duration limit. The playlist path also includes imported two- and three-minute Shorts.

Opening Shorts from Home requests playback with sound. A browser that blocks audible autoplay can start muted and show the Sound button. A manual mute applies across swipes and return visits within the same session.

For a Short you have permission to host, include its original file at `public/shorts/<youtube_video_id>.mp4` before building, or set the imported video's `storage_url` and `media_status = 'ready'` on a database with the media columns. The native player uses the app's controls. YouTube-hosted Shorts share one embedded player across swipes. YouTube controls its own branding and overlays.

---

## 🛠️ Automated Testing

Run the feed algorithm unit test suite:
```bash
npm run test:shorts
```

With the app running locally, use `node scripts/test-shorts-audio.mjs` to exercise Home entry, scrolling, mute, pause and blocked autoplay in Chrome. Set `BASE_URL` if the app uses a port other than 3000 and `CHROME_PATH` if Chrome is installed elsewhere.

This verifies:
1. YouTube video ID sanitization and deduplication.
2. 10-channel strict lane-by-lane round-robin interleaving with zero consecutive same-channel videos.
3. Channel exhaustion and skipping.
4. $\ge 50\%$ watch progress exclusion.
5. Parent per-channel `shorts_limit` setting compliance.
6. Single channel edge case.
7. Zero channels / empty state handling.

---

## 📖 Manual Setup Guide (Step-by-Step)

### 1. Supabase Database Migration
To apply the database schema update that removes obsolete engagement tables and updates `get_shorts_feed`:

1. Open your [Supabase Dashboard](https://supabase.com/dashboard).
2. Navigate to your JruJu TV project -> **SQL Editor**.
3. Open `supabase/migrations/020_shorts_cleanup.sql` from this repository.
4. Paste the SQL content into the SQL Editor and click **Run**.
5. *Rollback safety*: If you ever need to restore previous engagement tables, execute `supabase/migrations/020_shorts_cleanup_rollback.sql`.

### 2. Supabase Environment Variables
Ensure the following variables are present in your project:
- In `.env.local` (local development) and Render Environment Settings:
  - `NEXT_PUBLIC_SUPABASE_URL`: Found in Supabase Dashboard -> **Project Settings** -> **API** -> Project URL.
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Found in Supabase Dashboard -> **Project Settings** -> **API** -> `anon` public key.
- The Next.js server and channel ingestion functions also use the server-only `YOUTUBE_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. Configure these in the hosting environment and in Supabase Edge Function secrets.

### 3. Deploy to Render
1. Push your changes to the `main` branch on GitHub:
   ```bash
   git add .
   git commit -m "feat(shorts): reconstruct pure-video shorts experience with lane-by-lane feed and anti-iframe scaling"
   git push origin main
   ```
2. Render will automatically detect the push and trigger a build.
3. Verify build command in Render: `npm run build`.
4. Verify start command in Render: `npm run start`.

### 4. Verification Checklist on Your Mobile Device
1. Open the deployed application on an iPhone or Android phone.
2. Tap the **Shorts** tab in the bottom navigation bar.
3. Check that the first Short starts with sound when the browser allows it. Swipe to the next Short and confirm that only the visible video is audible.
4. Mute the video, swipe again and check that the next Short respects that preference.
5. For a supplied original MP4, check that the video plays with the app’s controls and no YouTube iframe.
