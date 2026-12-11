create sequence if not exists public.quote_number_sequence start with 2717;

revoke all on sequence public.quote_number_sequence from public, anon, authenticated;

create or replace function public.next_quote_number()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.current_user_id() is null or not public.has_app_permission('orcamentos') then
    raise exception 'Seu perfil não pode numerar orçamentos.' using errcode = '42501';
  end if;

  return nextval('public.quote_number_sequence');
end;
$$;

create or replace function public.assign_quote_number(p_quote_id text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  quote_data jsonb;
  quote_number bigint;
begin
  if public.current_user_id() is null or not (
    public.has_app_permission('orcamentos') or public.has_app_permission('faturamento')
  ) then
    raise exception 'Seu perfil não pode numerar orçamentos.' using errcode = '42501';
  end if;
  if p_quote_id is null or length(p_quote_id) > 128 then
    raise exception 'Identificador de orçamento inválido.' using errcode = '22023';
  end if;

  select data into quote_data
  from public.app_records
  where id = p_quote_id and collection_name = 'quotes'
  for update;
  if not found then
    raise exception 'Orçamento não encontrado.' using errcode = 'P0002';
  end if;

  if nullif(quote_data ->> 'quoteNumber', '') is not null then
    return (quote_data ->> 'quoteNumber')::bigint;
  end if;

  quote_number := nextval('public.quote_number_sequence');
  update public.app_records
  set data = jsonb_set(quote_data, '{quoteNumber}', to_jsonb(quote_number), true),
      updated_at = now()
  where id = p_quote_id and collection_name = 'quotes';

  return quote_number;
end;
$$;

revoke all on function public.next_quote_number() from public, anon;
revoke all on function public.assign_quote_number(text) from public, anon;
grant execute on function public.next_quote_number() to authenticated;
grant execute on function public.assign_quote_number(text) to authenticated;
