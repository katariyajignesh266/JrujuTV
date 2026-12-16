// Run from the repository root. Every invocation creates a fresh in-memory Postgres.
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function createDeviceTestDatabase({ testUpgrade = false } = {}) {
  const db = new PGlite({ extensions: { citext } });
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create role supabase_auth_admin;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.jwt() returns jsonb stable language sql as $$
        select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
      $$;
      create function auth.uid() returns uuid stable language sql as $$
        select (auth.jwt()->>'sub')::uuid
      $$;
      grant usage on schema auth to authenticated,anon;
    `);
    for (const migration of ['001_auth_schema', '002_fix_auth_hook', '013_push_subscriptions', '027_device_control', '028_device_notifications']) {
      await db.exec(await readFile('supabase/migrations/' + migration + '.sql', 'utf8'));
    }
    const upgrade = await readFile('supabase/migrations/029_family_protection.sql', 'utf8');
    if (testUpgrade) {
      const [before, after] = (await readFile('supabase/tests/device_upgrade.sql', 'utf8')).split('-- APPLY MIGRATION 029 HERE');
      if (!after) throw new Error('Missing upgrade migration marker');
      await db.exec(before + upgrade + after);
      console.log('PASS device_upgrade');
    }
    await db.exec(upgrade);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = await createDeviceTestDatabase({ testUpgrade: true });
  try {
    for (const name of ['device_control', 'device_notifications', 'family_protection']) {
      await db.exec(await readFile('supabase/tests/' + name + '.sql', 'utf8'));
      console.log('PASS', name);
    }
  } finally {
    await db.close();
  }
}
