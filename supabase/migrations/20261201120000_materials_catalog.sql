create or replace function public.write_app_records(writes jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  item jsonb;
  item_id text;
  item_collection text;
  item_data jsonb;
begin
  if auth.uid() is null or jsonb_typeof(writes) is distinct from 'array' then
    raise exception 'Lote inválido ou não autorizado.' using errcode = '42501';
  end if;
  if jsonb_array_length(writes) > 500 then
    raise exception 'Lote excede o limite permitido.' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(writes)
  loop
    item_id := item ->> 'id';
    item_collection := item ->> 'collection_name';
    item_data := item -> 'data';
    if item_id is null or length(item_id) > 128
      or item_collection is null
      or item_collection not in ('products', 'expenses', 'quotes', 'sales',
        'stockMovements', 'materialMovements', 'materials',
        'dreReports', 'dreSettings', 'auditLogs',
        'chatConversations', 'chatMessages')
      or item_data is null
      or jsonb_typeof(item_data) is distinct from 'object' then
      raise exception 'Registro inválido no lote.' using errcode = '22023';
    end if;

    insert into public.app_records (id, collection_name, data)
    values (item_id, item_collection, item_data)
    on conflict (id) do update
      set collection_name = excluded.collection_name,
          data = excluded.data,
          updated_at = now()
      where public.app_records.collection_name = excluded.collection_name;

    if not found then
      raise exception 'O registro não foi gravado.' using errcode = '42501';
    end if;
  end loop;
end;
$$;

drop policy if exists app_records_select_materials on public.app_records;
create policy app_records_select_materials on public.app_records
for select to authenticated
using (
  (collection_name = 'materials'
    and (public.has_app_permission('estoque') or public.has_app_permission('produtos')
      or public.has_app_permission('orcamentos') or public.has_app_permission('painel')))
  or (collection_name = 'materialMovements' and public.has_app_permission('estoque'))
);

drop policy if exists app_records_insert_materials on public.app_records;
create policy app_records_insert_materials on public.app_records
for insert to authenticated
with check (
  (collection_name = 'materials' and public.has_app_permission('estoque'))
  or (collection_name = 'materialMovements' and public.has_app_permission('estoque'))
);

drop policy if exists app_records_update_materials on public.app_records;
create policy app_records_update_materials on public.app_records
for update to authenticated
using (collection_name = 'materials' and public.has_app_permission('estoque'))
with check (collection_name = 'materials' and public.has_app_permission('estoque'));

drop policy if exists app_records_delete_materials on public.app_records;
create policy app_records_delete_materials on public.app_records
for delete to authenticated
using (
  (collection_name = 'materials' and public.has_app_permission('estoque')
    and not exists (
      select 1
      from public.app_records product
      where product.collection_name = 'products'
        and exists (
          select 1
          from jsonb_array_elements(coalesce(product.data -> 'composition' -> 'materials', '[]'::jsonb)) as component(value)
          where component.value ->> 'materialId' = public.app_records.id
        )
    ))
  or (collection_name = 'materialMovements' and public.has_app_permission('estoque'))
);

create or replace function public.adjust_material_stock(
  target_material_id text,
  movement_quantity numeric,
  movement_type text,
  movement_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  material_data jsonb;
  material_name text;
  current_stock numeric;
  next_stock numeric;
  actor_name text;
  event_time timestamptz := now();
begin
  if auth.uid() is null or not public.has_app_permission('estoque') then
    raise exception 'Seu perfil não pode movimentar materiais.' using errcode = '42501';
  end if;
  if nullif(btrim(target_material_id), '') is null
    or movement_quantity is null or movement_quantity <= 0
    or movement_type not in ('in', 'out')
    or nullif(btrim(movement_reason), '') is null then
    raise exception 'Movimentação de material inválida.' using errcode = '22023';
  end if;

  select data into material_data
  from public.app_records
  where id = target_material_id and collection_name = 'materials'
  for update;
  if not found then raise exception 'Material não encontrado.' using errcode = 'P0002'; end if;

  material_name := coalesce(material_data ->> 'name', '');
  current_stock := coalesce((material_data ->> 'stock')::numeric, 0);
  next_stock := current_stock + case when movement_type = 'in' then movement_quantity else -movement_quantity end;
  if next_stock < 0 then raise exception 'Saldo de material insuficiente.' using errcode = '23514'; end if;
  select coalesce(name, email, 'Usuário') into actor_name
  from public.profiles where id = auth.uid();

  update public.app_records
  set data = jsonb_set(material_data, '{stock}', to_jsonb(next_stock), true), updated_at = event_time
  where id = target_material_id and collection_name = 'materials';

  insert into public.app_records (id, collection_name, data)
  values (
    gen_random_uuid()::text,
    'materialMovements',
    jsonb_build_object(
      'materialId', target_material_id,
      'materialName', material_name,
      'type', movement_type,
      'quantity', movement_quantity,
      'reason', btrim(movement_reason),
      'createdAt', event_time,
      'createdBy', auth.uid()::text,
      'createdByName', coalesce(actor_name, 'Usuário')
    )
  );
end;
$$;

revoke all on function public.adjust_material_stock(text, numeric, text, text) from public, anon;
grant execute on function public.adjust_material_stock(text, numeric, text, text) to authenticated;

create or replace function public.delete_material(target_material_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.has_app_permission('estoque') then
    raise exception 'Seu perfil não pode excluir materiais.' using errcode = '42501';
  end if;
  if nullif(btrim(target_material_id), '') is null then
    raise exception 'Material inválido.' using errcode = '22023';
  end if;
  perform 1
  from public.app_records
  where id = target_material_id and collection_name = 'materials'
  for update;
  if not found then raise exception 'Material não encontrado.' using errcode = 'P0002'; end if;
  if exists (
    select 1
    from public.app_records product
    where product.collection_name = 'products'
      and exists (
        select 1
        from jsonb_array_elements(coalesce(product.data -> 'composition' -> 'materials', '[]'::jsonb)) as component(value)
        where component.value ->> 'materialId' = target_material_id
      )
  ) then
    raise exception 'Este material está vinculado a um produto acabado.' using errcode = '23503';
  end if;

  delete from public.app_records
  where collection_name = 'materialMovements'
    and data ->> 'materialId' = target_material_id;
  delete from public.app_records
  where id = target_material_id and collection_name = 'materials';
end;
$$;

revoke all on function public.delete_material(text) from public, anon;
grant execute on function public.delete_material(text) to authenticated;
