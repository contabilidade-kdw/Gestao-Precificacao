create or replace function public.cancel_quote_exceptionally(p_quote_id text, p_justification text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  event_time timestamptz := now();
  actor_name text;
  quote_data jsonb;
  clean_justification text := trim(coalesce(p_justification, ''));
begin
  if auth.uid() is null or not public.has_app_permission('orcamentos') then
    raise exception 'Seu perfil não tem permissão para cancelar orçamentos.'
      using errcode = '42501';
  end if;

  if length(clean_justification) < 10 then
    raise exception 'Informe uma justificativa com pelo menos 10 caracteres para o cancelamento excepcional.'
      using errcode = '22023';
  end if;

  select data into quote_data
  from public.app_records
  where id = p_quote_id and collection_name = 'quotes'
  for update;
  if not found then
    raise exception 'Orçamento não encontrado.'
      using errcode = 'P0002';
  end if;
  if quote_data ->> 'status' is distinct from 'approved'
    and quote_data ->> 'status' is distinct from 'effective' then
    raise exception 'Somente orçamentos aprovados ou com venda registrada podem ser cancelados excepcionalmente.'
      using errcode = '22023';
  end if;
  if coalesce((quote_data ->> 'exceptionalCancelled')::boolean, false)
    or coalesce((quote_data ->> 'outOfTermCancelled')::boolean, false) then
    raise exception 'Este orçamento já foi cancelado.'
      using errcode = '22023';
  end if;

  select coalesce(nullif(name, ''), email, 'Usuário')
  into actor_name
  from public.profiles
  where id = auth.uid();

  update public.app_records
  set data = data || jsonb_build_object(
    'status', 'exceptionally_cancelled',
    'exceptionalCancelled', true,
    'exceptionalCancelReason', clean_justification,
    'exceptionalCancelledAt', event_time,
    'exceptionalCancelledBy', auth.uid()::text,
    'exceptionalCancelledByName', coalesce(actor_name, 'Usuário')
  ), updated_at = event_time
  where id = p_quote_id and collection_name = 'quotes';

  update public.app_records
  set data = data || jsonb_build_object(
    'quoteExceptionallyCancelled', true,
    'quoteExceptionalCancelReason', clean_justification,
    'quoteExceptionallyCancelledAt', event_time
  ), updated_at = event_time
  where collection_name = 'sales'
    and (
      (nullif(quote_data ->> 'saleId', '') is not null and id = quote_data ->> 'saleId')
      or data ->> 'quoteId' = p_quote_id
    );
end;
$$;

revoke all on function public.cancel_quote_exceptionally(text, text) from public, anon;
grant execute on function public.cancel_quote_exceptionally(text, text) to authenticated;

create or replace function public.register_sale_invoice(p_sale_id text, p_access_key text, p_invoice_number text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  event_time timestamptz := now();
  actor_name text;
  sale_data jsonb;
begin
  if auth.uid() is null or not public.has_app_permission('faturamento') then
    raise exception 'Seu perfil não tem permissão para registrar notas fiscais.'
      using errcode = '42501';
  end if;

  if p_access_key is null or p_access_key !~ '^[0-9]{44}$' then
    raise exception 'A chave de acesso da NF-e deve conter exatamente 44 dígitos numéricos.'
      using errcode = '22023';
  end if;

  if p_invoice_number is null or nullif(trim(p_invoice_number), '') is null then
    raise exception 'Informe o número da nota fiscal.'
      using errcode = '22023';
  end if;

  select data into sale_data
  from public.app_records
  where id = p_sale_id and collection_name = 'sales'
  for update;
  if not found then
    raise exception 'Venda não encontrada.'
      using errcode = 'P0002';
  end if;
  if coalesce((sale_data ->> 'quoteExceptionallyCancelled')::boolean, false) then
    raise exception 'O orçamento teve um cancelamento excepcional; não é possível validar a NF.'
      using errcode = '22023';
  end if;
  if nullif(sale_data ->> 'invoiceCancelledAt', '') is not null
    or (
      nullif(sale_data ->> 'invoiceValidatedAt', '') is not null
      and coalesce(sale_data ->> 'invoiceAccessKey', '') ~ '^[0-9]{44}$'
      and nullif(trim(sale_data ->> 'invoiceNumber'), '') is not null
    ) then
    raise exception 'Esta venda já possui uma NF validada ou cancelada.'
      using errcode = '22023';
  end if;

  select coalesce(nullif(name, ''), email, 'Usuário')
  into actor_name
  from public.profiles
  where id = auth.uid();

  update public.app_records
  set data = data || jsonb_build_object(
    'invoiceAccessKey', p_access_key,
    'invoiceNumber', trim(p_invoice_number),
    'invoiceValidatedAt', event_time,
    'invoiceValidatedBy', auth.uid()::text,
    'invoiceValidatedByName', coalesce(actor_name, 'Usuário')
  ), updated_at = event_time
  where id = p_sale_id and collection_name = 'sales';
end;
$$;

revoke all on function public.register_sale_invoice(text, text, text) from public, anon;
grant execute on function public.register_sale_invoice(text, text, text) to authenticated;
