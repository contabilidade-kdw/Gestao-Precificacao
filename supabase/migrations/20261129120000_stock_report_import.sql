create policy app_records_select_stock_report on public.app_records
for select to authenticated
using (
  collection_name in ('stockReportProducts', 'stockReportMovements')
  and public.has_app_permission('estoque')
);

create or replace function public.import_stock_report_batch(
  p_products jsonb,
  p_movements jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  item_id text;
  product_code text;
  item_date text;
  item_quantity jsonb;
begin
  if auth.uid() is null or not public.has_app_permission('estoque')
    or jsonb_typeof(p_products) is distinct from 'array'
    or jsonb_typeof(p_movements) is distinct from 'array' then
    raise exception 'Lote do relatório inválido ou não autorizado.' using errcode = '42501';
  end if;
  if jsonb_array_length(p_products) > 500 or jsonb_array_length(p_movements) > 500
    or (jsonb_array_length(p_products) = 0 and jsonb_array_length(p_movements) = 0) then
    raise exception 'Lote do relatório excede o limite permitido.' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(p_products)
  loop
    if jsonb_typeof(item) is distinct from 'object' then
      raise exception 'Produto inválido no lote do relatório.' using errcode = '22023';
    end if;
    product_code := item ->> 'code';
    if nullif(btrim(product_code), '') is null or length(product_code) > 100 then
      raise exception 'Código de produto inválido no relatório.' using errcode = '22023';
    end if;
    item_id := 'erp-stock-product-' || product_code;
    insert into public.app_records (id, collection_name, data)
    values (item_id, 'stockReportProducts', item)
    on conflict (id) do update
      set data = excluded.data, updated_at = now()
      where public.app_records.collection_name = 'stockReportProducts';
    if not found then
      raise exception 'O código do produto já está associado a outro registro.' using errcode = '23505';
    end if;
  end loop;

  for item in select value from jsonb_array_elements(p_movements)
  loop
    if jsonb_typeof(item) is distinct from 'object' then
      raise exception 'Movimentação inválida no lote do relatório.' using errcode = '22023';
    end if;
    product_code := item ->> 'productCode';
    item_date := item ->> 'date';
    if nullif(btrim(product_code), '') is null or length(product_code) > 100
      or item_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Código do produto ou data inválida na movimentação.' using errcode = '22023';
    end if;
    item_quantity := item -> 'entryQuantity';
    if jsonb_typeof(item_quantity) is distinct from 'number'
      or jsonb_typeof(item -> 'exitQuantity') is distinct from 'number' then
      raise exception 'Quantidade inválida na movimentação do relatório.' using errcode = '22023';
    end if;
    item_id := 'erp-stock-movement-' || md5(jsonb_build_array(
      product_code,
      item_date,
      coalesce(item ->> 'document', ''),
      coalesce(item ->> 'purpose', ''),
      item_quantity,
      item -> 'exitQuantity'
    )::text);
    insert into public.app_records (id, collection_name, data)
    values (item_id, 'stockReportMovements', item)
    on conflict (id) do update
      set data = excluded.data, updated_at = now()
      where public.app_records.collection_name = 'stockReportMovements';
    if not found then
      raise exception 'A chave da movimentação já está associada a outro registro.' using errcode = '23505';
    end if;
  end loop;
end;
$$;

revoke all on function public.import_stock_report_batch(jsonb, jsonb) from public, anon;
grant execute on function public.import_stock_report_batch(jsonb, jsonb) to authenticated;
