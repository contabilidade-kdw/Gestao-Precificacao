create table if not exists public.despesas_indiretas (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default public.current_user_id(),
  descricao text not null,
  categoria text not null default 'Administrativo',
  origem text not null default 'manual' check (origem in ('manual', 'dre')),
  valor_mensal numeric(14, 2) not null default 0 check (valor_mensal >= 0),
  incluir_rateio boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint despesas_indiretas_descricao_not_empty check (length(btrim(descricao)) > 0)
);

create index if not exists despesas_indiretas_user_created_idx
  on public.despesas_indiretas (user_id, created_at desc);

create table if not exists public.parametros_rateio (
  id uuid primary key default gen_random_uuid(),
  user_id text not null unique default public.current_user_id(),
  horas_produtivas_mes numeric(12, 2) not null default 352 check (horas_produtivas_mes > 0),
  faturamento_medio_mensal numeric(14, 2) not null default 60000 check (faturamento_medio_mensal >= 0),
  metodo_rateio_padrao text not null default 'hour'
    check (metodo_rateio_padrao in ('hour', 'percentage')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.despesas_indiretas enable row level security;
alter table public.parametros_rateio enable row level security;

drop policy if exists despesas_indiretas_select_own on public.despesas_indiretas;
create policy despesas_indiretas_select_own on public.despesas_indiretas
for select to anon, authenticated
using (
  user_id = public.current_user_id()
  and (
    public.has_app_permission('despesas')
    or public.has_app_permission('produtos')
    or public.has_app_permission('estoque')
    or public.has_app_permission('orcamentos')
    or public.has_app_permission('painel')
  )
);

drop policy if exists despesas_indiretas_insert_own on public.despesas_indiretas;
create policy despesas_indiretas_insert_own on public.despesas_indiretas
for insert to anon, authenticated
with check (
  user_id = public.current_user_id()
  and (public.has_app_permission('despesas') or public.has_app_permission('produtos'))
);

drop policy if exists despesas_indiretas_update_own on public.despesas_indiretas;
create policy despesas_indiretas_update_own on public.despesas_indiretas
for update to anon, authenticated
using (
  user_id = public.current_user_id()
  and (public.has_app_permission('despesas') or public.has_app_permission('produtos'))
)
with check (
  user_id = public.current_user_id()
  and (public.has_app_permission('despesas') or public.has_app_permission('produtos'))
);

drop policy if exists despesas_indiretas_delete_own on public.despesas_indiretas;
create policy despesas_indiretas_delete_own on public.despesas_indiretas
for delete to anon, authenticated
using (
  user_id = public.current_user_id()
  and (public.has_app_permission('despesas') or public.has_app_permission('produtos'))
);

drop policy if exists parametros_rateio_select_own on public.parametros_rateio;
create policy parametros_rateio_select_own on public.parametros_rateio
for select to anon, authenticated
using (
  user_id = public.current_user_id()
  and (
    public.has_app_permission('despesas')
    or public.has_app_permission('produtos')
    or public.has_app_permission('estoque')
    or public.has_app_permission('orcamentos')
    or public.has_app_permission('painel')
  )
);

drop policy if exists parametros_rateio_insert_own on public.parametros_rateio;
create policy parametros_rateio_insert_own on public.parametros_rateio
for insert to anon, authenticated
with check (
  user_id = public.current_user_id()
  and (public.has_app_permission('despesas') or public.has_app_permission('produtos'))
);

drop policy if exists parametros_rateio_update_own on public.parametros_rateio;
create policy parametros_rateio_update_own on public.parametros_rateio
for update to anon, authenticated
using (
  user_id = public.current_user_id()
  and (public.has_app_permission('despesas') or public.has_app_permission('produtos'))
)
with check (
  user_id = public.current_user_id()
  and (public.has_app_permission('despesas') or public.has_app_permission('produtos'))
);

revoke all on table public.despesas_indiretas, public.parametros_rateio from public;
grant select, insert, update, delete on table public.despesas_indiretas, public.parametros_rateio
  to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'despesas_indiretas'
    ) then
      execute 'alter publication supabase_realtime add table public.despesas_indiretas';
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'parametros_rateio'
    ) then
      execute 'alter publication supabase_realtime add table public.parametros_rateio';
    end if;
  end if;
end
$$;

notify pgrst, 'reload schema';
