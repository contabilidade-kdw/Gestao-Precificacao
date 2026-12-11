create or replace function public.finalize_quote(quote_id text, below_cost_justification text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  quote_data jsonb;
  quote_items jsonb;
  quote_item jsonb;
  product_data jsonb;
  actor_name text;
  event_time timestamptz := now();
  sale_id text;
  first_sale_id text;
  sale_ids jsonb := '[]'::jsonb;
  movement_id text;
  product_id text;
  product_name text;
  quantity integer;
  unit_price numeric;
  unit_cost numeric;
  line_total numeric;
  line_index integer := 0;
  available_stock integer;
begin
  if auth.uid() is null or not (
    public.has_app_permission('orcamentos') or public.has_app_permission('vendas')
  ) then
    raise exception 'Seu perfil não pode concluir orçamentos.' using errcode = '42501';
  end if;

  select data into quote_data
  from public.app_records
  where id = quote_id and collection_name = 'quotes'
  for update;
  if not found or quote_data ->> 'status' is distinct from 'approved' then
    raise exception 'Aprove o orçamento antes de registrar a venda.' using errcode = 'P0002';
  end if;
  if coalesce(nullif(quote_data ->> 'validUntil', '')::date, 'infinity'::date)
      < (event_time at time zone 'America/Sao_Paulo')::date then
    raise exception 'O orçamento venceu e não pode ser registrado como venda.' using errcode = '22023';
  end if;

  if jsonb_typeof(quote_data -> 'items') = 'array' then
    if jsonb_array_length(quote_data -> 'items') > 0 then
      quote_items := quote_data -> 'items';
    else
      quote_items := jsonb_build_array(quote_data);
    end if;
  else
    quote_items := jsonb_build_array(quote_data);
  end if;

  select coalesce(name, email, 'Usuário')
  into actor_name
  from public.profiles
  where id = auth.uid();

  for quote_item in select value from jsonb_array_elements(quote_items)
  loop
    product_id := coalesce(nullif(quote_item ->> 'productId', ''), nullif(quote_data ->> 'productId', ''));
    product_name := coalesce(nullif(quote_item ->> 'productName', ''), nullif(quote_data ->> 'productName', ''), '');
    if coalesce((quote_item ->> 'quantity')::numeric, 0) % 1 <> 0 then
      raise exception 'A quantidade dos itens do orçamento deve ser um número inteiro.' using errcode = '22023';
    end if;
    quantity := nullif(quote_item ->> 'quantity', '')::integer;
    unit_price := nullif(quote_item ->> 'unitPrice', '')::numeric;
    unit_cost := nullif(quote_item ->> 'unitCost', '')::numeric;
    line_total := coalesce(nullif(quote_item ->> 'total', '')::numeric, quantity * unit_price);
    if product_id is null or quantity is null or quantity <= 0
      or unit_price is null or unit_price < 0
      or unit_cost is null or unit_cost < 0
      or line_total is null or line_total < 0 then
      raise exception 'Os valores de um ou mais itens do orçamento são inválidos.' using errcode = '22023';
    end if;
    if unit_price < unit_cost and length(trim(coalesce(below_cost_justification, ''))) < 10 then
      raise exception 'Justificativa obrigatória: informe pelo menos 10 caracteres.' using errcode = '22023';
    end if;

    select data into product_data
    from public.app_records
    where id = product_id and collection_name = 'products'
    for update;
    if not found then
      raise exception 'Produto do orçamento não encontrado.' using errcode = '23514';
    end if;
    available_stock := coalesce((product_data ->> 'stock')::integer, 0);
    if available_stock < quantity then
      raise exception 'Estoque insuficiente para concluir este orçamento.' using errcode = '23514';
    end if;

    update public.app_records
    set data = jsonb_set(product_data, '{stock}', to_jsonb(available_stock - quantity), true),
        updated_at = event_time
    where id = product_id and collection_name = 'products';

    sale_id := gen_random_uuid()::text;
    movement_id := gen_random_uuid()::text;
    if first_sale_id is null then first_sale_id := sale_id; end if;
    sale_ids := sale_ids || jsonb_build_array(sale_id);

    insert into public.app_records (id, collection_name, data)
    values (
      sale_id,
      'sales',
      jsonb_build_object(
        'quoteId', quote_id,
        'quoteItemIndex', line_index,
        'customer', quote_data ->> 'customer',
        'productId', product_id,
        'productName', product_name,
        'description', coalesce(quote_item ->> 'description', ''),
        'quantity', quantity,
        'unitCost', unit_cost,
        'unitPrice', unit_price,
        'total', line_total,
        'discountPercent', coalesce((quote_item ->> 'discountPercent')::numeric, (quote_data ->> 'discountPercent')::numeric, 0),
        'discountAmount', coalesce((quote_item ->> 'discountAmount')::numeric, 0),
        'paymentMethod', coalesce(quote_data ->> 'paymentMethod', ''),
        'paymentTerms', coalesce(quote_data ->> 'paymentTerms', ''),
        'justification', trim(coalesce(below_cost_justification, '')),
        'createdBy', auth.uid()::text,
        'createdByName', coalesce(actor_name, 'Usuário'),
        'createdAt', event_time
      )
    );

    insert into public.app_records (id, collection_name, data)
    values (
      movement_id,
      'stockMovements',
      jsonb_build_object(
        'productId', product_id,
        'productName', product_name,
        'type', 'sale',
        'quantity', quantity,
        'reason', 'Venda realizada',
        'createdAt', event_time,
        'createdBy', auth.uid()::text,
        'createdByName', coalesce(actor_name, 'Usuário')
      )
    );
    line_index := line_index + 1;
  end loop;

  update public.app_records
  set data = quote_data || jsonb_build_object(
    'status', 'effective',
    'soldAt', event_time,
    'saleId', first_sale_id,
    'saleIds', sale_ids
  ), updated_at = event_time
  where id = quote_id and collection_name = 'quotes';
end;
$$;
