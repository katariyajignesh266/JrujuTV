-- An unassigned channel belongs to the All feed. Category names outlive their last channel.
create table public.channel_categories (
  parent_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 48 and lower(name) <> 'all'),
  name_key text generated always as (lower(name)) stored,
  primary key (parent_id, name_key)
);

alter table public.channel_categories enable row level security;
grant select, insert on public.channel_categories to authenticated, service_role;
create policy category_owner_read on public.channel_categories for select
  to authenticated using (parent_id = auth.uid());
create policy category_owner_create on public.channel_categories for insert
  to authenticated with check (parent_id = auth.uid() and
    coalesce(auth.jwt()->'app_metadata'->>'role', 'parent') <> 'child');

alter table public.channels add column category_name text;

-- Register and assign the spelling used by this family in the channel insert transaction.
create function public.assign_channel_category() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  label text := btrim(regexp_replace(new.category_name, '[[:space:]]+', ' ', 'g'));
begin
  if label is null or lower(label) = 'all' then
    new.category_name := null;
  else
    insert into public.channel_categories(parent_id, name) values (new.parent_id, label)
      on conflict (parent_id, name_key) do nothing;
    select name into strict new.category_name from public.channel_categories
      where parent_id = new.parent_id and name_key = lower(label);
  end if;
  return new;
end;
$$;

create trigger assign_channel_category before insert or update of parent_id, category_name
  on public.channels for each row execute function public.assign_channel_category();

create function public.get_home_feed_categories(p_exclude_video_ids uuid[] default '{}')
returns table(name text) language sql stable security invoker set search_path = '' as $$
  select distinct c.category_name from public.channels c
  where c.is_active and c.category_name is not null and exists (
    select 1 from public.videos v where v.channel_id = c.id
      and not v.is_short and v.duration_seconds >= 300 and v.id <> all(p_exclude_video_ids)
  )
  order by c.category_name;
$$;
grant execute on function public.get_home_feed_categories(uuid[]) to anon, authenticated;
