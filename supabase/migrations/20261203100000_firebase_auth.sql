create or replace function public.current_user_id()
returns text
language sql
stable
set search_path = ''
as $$
  select auth.jwt() ->> 'sub';
$$;

revoke all on function public.current_user_id() from public;
grant execute on function public.current_user_id() to anon, authenticated;

do $$
declare
  foreign_key record;
begin
  for foreign_key in
    select conname
    from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and confrelid = 'auth.users'::regclass
  loop
    execute format('alter table public.profiles drop constraint %I', foreign_key.conname);
  end loop;
end;
$$;

drop policy if exists profiles_select on public.profiles;
drop policy if exists profiles_update on public.profiles;

alter table public.profiles
  alter column id type text using id::text;

do $$
declare
  routine record;
  definition text;
  policy_record record;
  using_expression text;
  check_expression text;
  statement text;
begin
  for routine in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosrc like '%auth.uid()%'
  loop
    definition := replace(pg_get_functiondef(routine.oid), 'auth.uid()', 'public.current_user_id()');
    execute definition;
  end loop;

  for policy_record in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname in ('public', 'storage')
      and (qual like '%auth.uid()%' or with_check like '%auth.uid()%')
  loop
    using_expression := replace(policy_record.qual, 'auth.uid()', '(auth.jwt() ->> ''sub'')');
    check_expression := replace(policy_record.with_check, 'auth.uid()', '(auth.jwt() ->> ''sub'')');
    statement := format(
      'alter policy %I on %I.%I',
      policy_record.policyname, policy_record.schemaname, policy_record.tablename
    );
    if using_expression is not null then
      statement := statement || format(' using (%s)', using_expression);
    end if;
    if check_expression is not null then
      statement := statement || format(' with check (%s)', check_expression);
    end if;
    execute statement;
  end loop;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_auth_user();

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
for select to anon, authenticated
using (id = (auth.jwt() ->> 'sub') or public.is_active_admin());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
for update to anon, authenticated
using (id = (auth.jwt() ->> 'sub') or public.is_active_admin())
with check (id = (auth.jwt() ->> 'sub') or public.is_active_admin());

create or replace function public.ensure_profile(
  p_name text default '',
  p_whatsapp_phone text default '',
  p_whatsapp_opt_in boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  firebase_uid text := public.current_user_id();
  firebase_email text := coalesce(auth.jwt() ->> 'email', '');
  clean_phone text := regexp_replace(coalesce(p_whatsapp_phone, ''), '\D', '', 'g');
begin
  if firebase_uid is null or length(firebase_uid) not between 1 and 128 then
    raise exception 'Token Firebase inválido.' using errcode = '42501';
  end if;
  if length(clean_phone) > 32 then
    raise exception 'Telefone inválido.' using errcode = '22023';
  end if;

  insert into public.profiles as current_profile (id, name, email, role, permissions, active, whatsapp_phone, whatsapp_opt_in)
  values (
    firebase_uid,
    left(trim(coalesce(p_name, '')), 120),
    firebase_email,
    'pending',
    '{}',
    false,
    clean_phone,
    coalesce(p_whatsapp_opt_in, false)
  )
  on conflict (id) do update
    set email = case when firebase_email <> '' then firebase_email else current_profile.email end,
        name = case
          when current_profile.role = 'pending' and not current_profile.active
            and left(trim(coalesce(p_name, '')), 120) <> ''
          then left(trim(coalesce(p_name, '')), 120)
          else current_profile.name
        end,
        whatsapp_phone = case
          when current_profile.role = 'pending' and not current_profile.active
            and clean_phone <> ''
          then clean_phone
          else current_profile.whatsapp_phone
        end,
        whatsapp_opt_in = case
          when current_profile.role = 'pending' and not current_profile.active
            and clean_phone <> ''
          then coalesce(p_whatsapp_opt_in, false)
          else current_profile.whatsapp_opt_in
        end;
end;
$$;

revoke all on function public.ensure_profile(text, text, boolean) from public;
grant execute on function public.ensure_profile(text, text, boolean) to anon, authenticated;

drop function if exists public.list_chat_contacts();
create function public.list_chat_contacts()
returns table (id text, name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_app_permission('chat') then
    raise exception 'Seu perfil não tem acesso ao chat.' using errcode = '42501';
  end if;
  return query
    select p.id, coalesce(nullif(p.name, ''), p.email, 'Usuário')
    from public.profiles p
    where p.id <> public.current_user_id()
      and p.active
      and (p.role = 'admin' or 'chat' = any(p.permissions))
    order by p.name, p.email;
end;
$$;

drop function if exists public.list_profiles();
create function public.list_profiles()
returns table (
  id text,
  name text,
  email text,
  role text,
  permissions text[],
  active boolean,
  whatsapp_phone text,
  whatsapp_opt_in boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_admin() and not public.has_app_permission('perfis') then
    raise exception 'Seu perfil não pode consultar os perfis.' using errcode = '42501';
  end if;
  return query select p.id, p.name, p.email, p.role, p.permissions, p.active,
    case when public.is_active_admin() then p.whatsapp_phone else '' end,
    case when public.is_active_admin() then p.whatsapp_opt_in else false end
    from public.profiles p order by p.name, p.email;
end;
$$;

drop function if exists public.list_history_actors(uuid[]);
create function public.list_history_actors(actor_ids text[])
returns table (id text, name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_app_permission('historico') then
    raise exception 'Seu perfil não tem acesso ao histórico.' using errcode = '42501';
  end if;
  if coalesce(array_length(actor_ids, 1), 0) > 200 then
    raise exception 'A lista de usuários excede o limite.' using errcode = '22023';
  end if;
  return query select p.id, coalesce(nullif(p.name, ''), p.email, 'Usuário')
    from public.profiles p where p.id = any(coalesce(actor_ids, '{}'));
end;
$$;

drop function if exists public.send_chat_message(uuid, text, text);
create function public.send_chat_message(
  p_recipient_id text,
  p_message_id text,
  p_message_text text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender_id text := public.current_user_id();
  sender_name text;
  conversation_id text;
  message_text text := btrim(coalesce(p_message_text, ''));
  event_time timestamptz := now();
begin
  if sender_id is null or not public.has_app_permission('chat') then
    raise exception 'Seu perfil não tem acesso ao chat.' using errcode = '42501';
  end if;
  if p_recipient_id is null or p_recipient_id = sender_id then
    raise exception 'Selecione outro usuário como destinatário.' using errcode = '22023';
  end if;
  if p_message_id is null or p_message_id !~ '^[A-Za-z0-9_-]{1,128}$' then
    raise exception 'Identificador de mensagem inválido.' using errcode = '22023';
  end if;
  if length(message_text) not between 1 and 2000 then
    raise exception 'A mensagem deve ter entre 1 e 2000 caracteres.' using errcode = '22023';
  end if;

  select coalesce(nullif(p.name, ''), nullif(p.email, ''), 'Usuário')
  into sender_name
  from public.profiles p
  where p.id = sender_id
    and p.active
    and (p.role = 'admin' or 'chat' = any(p.permissions));
  if not found then
    raise exception 'Seu perfil não tem acesso ao chat.' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.profiles p
    where p.id = p_recipient_id
      and p.active
      and (p.role = 'admin' or 'chat' = any(p.permissions))
  ) then
    raise exception 'O destinatário não está autorizado ao chat.' using errcode = '42501';
  end if;

  conversation_id := least(sender_id, p_recipient_id)
    || '__' || greatest(sender_id, p_recipient_id);
  insert into public.app_records as existing_record (id, collection_name, data, updated_at)
  values (
    conversation_id,
    'chatConversations',
    jsonb_build_object(
      'participants', jsonb_build_array(least(sender_id, p_recipient_id), greatest(sender_id, p_recipient_id)),
      'lastMessage', message_text,
      'lastMessageAt', event_time,
      'lastSenderId', sender_id
    ),
    event_time
  )
  on conflict (id) do update
    set data = excluded.data, updated_at = excluded.updated_at
    where existing_record.collection_name = 'chatConversations';
  if not found then
    raise exception 'Não foi possível atualizar a conversa.' using errcode = '42501';
  end if;

  insert into public.app_records (id, collection_name, data, updated_at)
  values (
    p_message_id,
    'chatMessages',
    jsonb_build_object(
      'conversationId', conversation_id,
      'senderId', sender_id,
      'senderName', sender_name,
      'recipientId', p_recipient_id,
      'text', message_text,
      'createdAt', event_time
    ),
    event_time
  )
  on conflict (id) do nothing;
  if not found then
    raise exception 'Identificador de mensagem já utilizado.' using errcode = '23505';
  end if;
end;
$$;

revoke all on function public.list_chat_contacts() from public;
revoke all on function public.list_profiles() from public;
revoke all on function public.list_history_actors(text[]) from public;
revoke all on function public.send_chat_message(text, text, text) from public;
grant execute on function public.list_chat_contacts() to anon, authenticated;
grant execute on function public.list_profiles() to anon, authenticated;
grant execute on function public.list_history_actors(text[]) to anon, authenticated;
grant execute on function public.send_chat_message(text, text, text) to anon, authenticated;
grant execute on function public.is_active_admin() to anon, authenticated;
grant execute on function public.has_app_permission(text) to anon, authenticated;

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;
