-- Voting could only run for up to 180 minutes. Raise the ceiling to 7 days
-- (10080 minutes). Runoff rounds reuse contests.duration_minutes, so they
-- inherit the new ceiling with no further change.

alter table public.contests
  drop constraint if exists contests_duration_range;

alter table public.contests
  add constraint contests_duration_range
  check (duration_minutes between 1 and 10080);

create or replace function public.create_contest(
  p_name text,
  p_voting_system text,
  p_duration_minutes integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_slug text;
  v_token text;
  v_id uuid;
  v_system public.voting_system;
begin
  if p_name is null or char_length(trim(p_name)) < 1 or char_length(trim(p_name)) > 80 then
    raise exception 'Contest name must be between 1 and 80 characters';
  end if;
  if p_duration_minutes is null or p_duration_minutes < 1 or p_duration_minutes > 10080 then
    raise exception 'Duration must be between 1 minute and 7 days';
  end if;

  begin
    v_system := p_voting_system::public.voting_system;
  exception
    when invalid_text_representation then
      raise exception 'Invalid voting system';
  end;

  v_token := encode(gen_random_bytes(24), 'hex');

  for i in 1..8 loop
    v_slug := encode(gen_random_bytes(5), 'hex');
    begin
      insert into public.contests (
        slug, name, voting_system, duration_minutes, host_token_hash
      )
      values (
        v_slug, trim(p_name), v_system, p_duration_minutes, private.hash_token(v_token)
      )
      returning id into v_id;
      exit;
    exception
      when unique_violation then
        if i = 8 then
          raise exception 'Could not allocate a unique link';
        end if;
    end;
  end loop;

  return jsonb_build_object(
    'id', v_id,
    'slug', v_slug,
    'host_token', v_token
  );
end;
$$;

revoke all on function public.create_contest(text, text, integer) from public;
grant execute on function public.create_contest(text, text, integer) to anon, authenticated;
