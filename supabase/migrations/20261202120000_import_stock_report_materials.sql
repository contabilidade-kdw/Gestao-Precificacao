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
  matching_material_count integer;
  material_id text;
  material_data jsonb;
  material_name text;
  material_stock numeric;
  material_cost numeric;
  import_key text;
  event_id text;
  event_time timestamptz := now();
  actor_name text;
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

  select coalesce(name, email, 'Usuário') into actor_name
  from public.profiles where id = auth.uid();

  for item in select value from jsonb_array_elements(p_products)
  loop
    if jsonb_typeof(item) is distinct from 'object' then
      raise exception 'Produto inválido no lote do relatório.' using errcode = '22023';
    end if;
    product_code := item ->> 'code';
    if nullif(btrim(product_code), '') is null or length(product_code) > 100 then
      raise exception 'Código de produto inválido no relatório.' using errcode = '22023';
    end if;
    if jsonb_typeof(item -> 'finalBalance') is distinct from 'number'
      or (item ->> 'finalBalance')::numeric < 0 then
      raise exception 'Saldo final inválido para o material %.', product_code using errcode = '22023';
    end if;
    if item ? 'lastUnitCost' and item -> 'lastUnitCost' <> 'null'::jsonb
      and (jsonb_typeof(item -> 'lastUnitCost') is distinct from 'number'
        or (item ->> 'lastUnitCost')::numeric < 0) then
      raise exception 'Custo unitário inválido para o material %.', product_code using errcode = '22023';
    end if;

    item_id := 'erp-stock-product-' || product_code;
    insert into public.app_records (id, collection_name, data)
    values (item_id, 'stockReportProducts', item)
    on conflict (id) do update
      set data = excluded.data, updated_at = event_time
      where public.app_records.collection_name = 'stockReportProducts';
    if not found then
      raise exception 'O código do produto já está associado a outro registro.' using errcode = '23505';
    end if;

    perform pg_advisory_xact_lock(hashtextextended('material-sku:' || product_code, 0));
    select count(*) into matching_material_count
    from public.app_records
    where collection_name = 'materials' and data ->> 'sku' = product_code;
    if matching_material_count > 1 then
      raise exception 'O código % está associado a mais de um material.', product_code using errcode = '23505';
    end if;

    select id, data into material_id, material_data
    from public.app_records
    where collection_name = 'materials' and data ->> 'sku' = product_code
    limit 1
    for update;

    material_name := coalesce(nullif(btrim(item ->> 'description'), ''), product_code);
    material_stock := (item ->> 'finalBalance')::numeric;
    if item -> 'lastUnitCost' is not null and item -> 'lastUnitCost' <> 'null'::jsonb then
      material_cost := (item ->> 'lastUnitCost')::numeric;
    else
      material_cost := coalesce((material_data ->> 'unitCost')::numeric, 0);
    end if;

    if material_id is null then
      material_id := gen_random_uuid()::text;
      material_data := jsonb_build_object(
        'name', material_name,
        'sku', product_code,
        'category', 'raw',
        'stock', material_stock,
        'minimumStock', 0,
        'unit', 'un',
        'supplier', '',
        'unitCost', material_cost,
        'active', true,
        'createdAt', event_time
      );
      insert into public.app_records (id, collection_name, data)
      values (material_id, 'materials', material_data);
    else
      material_data := material_data || jsonb_build_object(
        'name', material_name,
        'stock', material_stock,
        'unitCost', material_cost,
        'updatedAt', event_time
      );
      update public.app_records
      set data = material_data, updated_at = event_time
      where id = material_id and collection_name = 'materials';
    end if;

    import_key := jsonb_build_array(
      product_code,
      coalesce(item ->> 'lastEntryDate', ''),
      item -> 'finalBalance',
      coalesce(item -> 'lastUnitCost', 'null'::jsonb)
    )::text;
    select id into event_id
    from public.app_records
    where collection_name = 'materialMovements'
      and data ->> 'importKey' = import_key
    limit 1
    for update;
    if event_id is null then
      insert into public.app_records (id, collection_name, data)
      values (
        gen_random_uuid()::text,
        'materialMovements',
        jsonb_build_object(
          'materialId', material_id,
          'materialName', material_name,
          'type', 'import',
          'quantity', material_stock,
          'importKey', import_key,
          'reason', 'Importação Êxitho — saldo consolidado',
          'createdAt', event_time,
          'createdBy', auth.uid()::text,
          'createdByName', coalesce(actor_name, 'Usuário')
        )
      );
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
      set data = excluded.data, updated_at = event_time
      where public.app_records.collection_name = 'stockReportMovements';
    if not found then
      raise exception 'A chave da movimentação já está associada a outro registro.' using errcode = '23505';
    end if;
  end loop;
end;
$$;

revoke all on function public.import_stock_report_batch(jsonb, jsonb) from public, anon;
grant execute on function public.import_stock_report_batch(jsonb, jsonb) to authenticated;
