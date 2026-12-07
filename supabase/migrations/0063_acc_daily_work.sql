-- =====================================================================
-- 0063 – KontoSef Kontabilist: less typing in the daily work.
--   1. Purchase invoice → stock of the KontoSef till (SEF): a linked company (acc_clients.kasa_business_id, link
--      approved) gets a confirmed goods entry (stock_entries) from a purchase invoice – existing products get the
--      quantity, new ones are added to the catalog. One entry per invoice (stock_entries.acc_doc_id).
--      acc_kasa_products(client) lists the till's products for matching and for the sales invoice.
--   2. Formulari WR per month in the database (acc_wr_forms); a month with nothing saved opens with the rows of the
--      last saved month (acc_wr_get → carried_from).
--   3. Company vehicles (acc_vehicles + acc_vehicle_services): plate, make, model, odometer, registration, insurance,
--      technical inspection, service history, next service by date or km.
--   4. Partner balances for a period (acc_partner_balances): opening, invoiced, credited, paid, closing, overdue –
--      customers (what they owe us) and suppliers (what we owe them), with partial payments.
--   5. Employee photo (acc_employees.photo_path) and dossier (acc_employee_files) with categories and access by
--      office role (all / admin + accountants / admin only) – enforced in RLS and in the storage policies.
--   6. Sending a sales invoice by e-mail (acc_notify_context kind 'sales_invoice', the PDF is attached by the Edge
--      Function acc-notify); acc_doc_email_log(doc) is the sending history of the invoice.
-- Nothing existing changes shape; the app works before this migration (the new parts say the migration is missing).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Purchase invoice → stock of the KontoSef till
-- ---------------------------------------------------------------------
alter table public.stock_entries add column if not exists acc_doc_id uuid references public.acc_documents (id) on delete set null;
create unique index if not exists stock_entries_acc_doc_uq on public.stock_entries (acc_doc_id) where acc_doc_id is not null;

-- The company's till business, when the link is approved and the business is active (else an error).
create or replace function public._acc_kasa_business(c public.acc_clients)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if c.kasa_business_id is null or c.link_status <> 'approved' then
    raise exception 'Kompania nuk është e lidhur me arkën KontoSef' using errcode = '22023';
  end if;
  if not exists (select 1 from public.businesses b where b.id = c.kasa_business_id and b.active) then
    raise exception 'Biznesi në KontoSef nuk është aktiv' using errcode = '22023';
  end if;
  return c.kasa_business_id;
end $$;
revoke execute on function public._acc_kasa_business(public.acc_clients) from public, anon, authenticated;

-- The till's products (goods and services, no variant parents) – for matching invoice lines and for sales invoices.
create or replace function public.acc_kasa_products(p_client uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.acc_clients := public._own_client(p_client);
  v_biz uuid;
begin
  if c.kasa_business_id is null or c.link_status <> 'approved' then
    return '[]'::jsonb;
  end if;
  v_biz := public._acc_kasa_business(c);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'name', p.name, 'barcode', p.barcode, 'unit', p.unit, 'vat_code', p.vat_code,
                                        'sale_price', p.sale_price, 'purchase_price', pc.purchase_price, 'stock', p.stock) order by p.name)
    from public.products p
    left join public.product_costs pc on pc.product_id = p.id
    where p.business_id = v_biz and p.active and not coalesce(p.has_variants, false) and p.addon_of is null
  ), '[]'::jsonb);
end $$;

-- Whether the invoice is already in the till's stock (and which entry).
create or replace function public.acc_kasa_entry_of(p_doc uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d public.acc_documents;
  e public.stock_entries;
begin
  select * into d from public.acc_documents where id = p_doc;
  if not found then raise exception 'Fatura nuk u gjet' using errcode = 'P0002'; end if;
  perform public._own_client(d.client_id);
  select * into e from public.stock_entries where acc_doc_id = d.id;
  if not found then return null; end if;
  return jsonb_build_object('id', e.id, 'entry_no', e.entry_no, 'status', e.status, 'items', e.items_count, 'total', e.total, 'confirmed_at', e.confirmed_at);
end $$;

-- Unit of the accountant's books → unit code of the till.
create or replace function public._acc_kasa_unit(p_unit text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when x in ('cope', 'kg', 'pako', 'liter', 'ea', 'sec', 'min', 'hur', 'day', 'mon', 'ann', 'kgb', 'tn', 'grm', 'm4', 'udh', 'kmt', 'lm',
               'mts', 'mtv', 'msk', 'kwh', 'nfj', 'nfq', 'prq', 'dp', 'op', 'prd', 'pal', 'xbx', 'set') then x
    when x in ('copë', 'cp', 'copa', 'pcs', 'pc', 'ks', 'kom', 'pz') then 'cope'
    when x in ('kgn', 'kilogram') then 'kg'
    when x in ('pk', 'pakete', 'paketë') then 'pako'
    when x in ('l', 'lit', 'litër', 'ltr', 'litra') then 'liter'
    when x in ('m', 'metër', 'meter') then 'lm'
    when x in ('m2', 'm²') then 'mts'
    when x in ('m3', 'm³') then 'mtv'
    when x in ('kuti', 'box') then 'xbx'
    when x in ('palë', 'pale') then 'pal'
    when x in ('gram', 'g', 'gr') then 'grm'
    when x in ('orë', 'ore', 'h') then 'hur'
    else 'cope'
  end
  from (select lower(trim(coalesce(p_unit, ''))) as x) t
$$;

-- A confirmed goods entry in the till from a purchase invoice.
-- p = {doc_id, lines: [{line_id?, product_id? | new_product: {name, barcode?, unit?, sale_price?, vat_code?}, quantity, unit_cost}]}
-- unit_cost is with VAT (as in the till). Returns {entry_id, entry_no, items, new_products}.
create or replace function public.acc_kasa_stock_entry(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.acc_documents;
  c public.acc_clients;
  v_biz uuid;
  v_supplier uuid;
  v_entry uuid;
  v_no bigint;
  l jsonb;
  prod public.products;
  v_qty numeric;
  v_cost numeric;
  v_pos int := 0;
  v_new int := 0;
  v_name text;
  v_bar text;
  v_after numeric;
  v_old_cost numeric;
  i record;
  v_pname text;
  v_pnui text;
begin
  select * into d from public.acc_documents where id = (p->>'doc_id')::uuid;
  if not found then raise exception 'Fatura nuk u gjet' using errcode = 'P0002'; end if;
  c := public._own_client(d.client_id);
  -- the supplier: the partner card, or the name written on the invoice
  select coalesce(nullif(trim(pt.name), ''), nullif(trim(d.partner_name), '')), coalesce(pt.nui, d.partner_nui)
    into v_pname, v_pnui
    from (select 1) one left join public.acc_partners pt on pt.id = d.partner_id;
  if coalesce(public._acc_role(), '') = 'assistant' then
    raise exception 'Stokun e arkës e përditëson administratori ose kontabilisti' using errcode = '42501';
  end if;
  if d.kind <> 'purchase' or d.doc_type = 'credit_note' then
    raise exception 'Vetëm faturat e blerjes futen në stokun e arkës' using errcode = '22023';
  end if;
  v_biz := public._acc_kasa_business(c);
  perform 1 from public.acc_documents where id = d.id for update;
  if exists (select 1 from public.stock_entries where acc_doc_id = d.id) then
    raise exception 'Kjo faturë është futur tashmë në stokun e arkës' using errcode = '23505', hint = 'duplicate';
  end if;
  if d.doc_no is not null and exists (
       select 1 from public.stock_entries e left join public.suppliers s on s.id = e.supplier_id
        where e.business_id = v_biz and e.status = 'confirmed' and lower(trim(e.invoice_no)) = lower(trim(d.doc_no))
          and lower(coalesce(s.name, '')) = lower(coalesce(v_pname, ''))) then
    raise exception 'Fatura % e këtij furnitori është futur tashmë në arkë', d.doc_no using errcode = '23505', hint = 'duplicate';
  end if;
  if jsonb_typeof(coalesce(p->'lines', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p->'lines', '[]'::jsonb)) = 0 then
    raise exception 'Zgjidh të paktën një artikull' using errcode = '22023';
  end if;
  if jsonb_array_length(p->'lines') > 1000 then
    raise exception 'Deri në 1000 rreshta për hyrje' using errcode = '22023';
  end if;

  -- supplier of the till (by name; made when missing)
  if v_pname is not null then
    select id into v_supplier from public.suppliers where business_id = v_biz and lower(name) = lower(v_pname);
    if v_supplier is null then
      insert into public.suppliers (business_id, name, nui) values (v_biz, left(v_pname, 200), v_pnui)
      returning id into v_supplier;
    end if;
  end if;

  insert into public.stock_entries (business_id, supplier_id, invoice_no, entry_date, payment, due_days, note, created_by, acc_doc_id)
  values (v_biz, v_supplier, d.doc_no, d.doc_date, case d.payment when 'cash' then 'cash' when 'bank' then 'bank' else 'due' end,
          case when d.payment not in ('cash', 'bank') then greatest(1, least(365, coalesce(d.due_date - d.doc_date, 30))) end,
          'Nga kontabilisti (fatura e blerjes)', auth.uid(), d.id)
  returning id into v_entry;

  for l in select * from jsonb_array_elements(p->'lines')
  loop
    if nullif(l->>'product_id', '') is not null then
      select * into prod from public.products where id = (l->>'product_id')::uuid and business_id = v_biz and active;
      if not found then raise exception 'Produkti nuk u gjet në arkë' using errcode = 'P0002'; end if;
    elsif l ? 'new_product' then
      v_name := nullif(trim(coalesce(l->'new_product'->>'name', '')), '');
      if v_name is null then raise exception 'Shkruaj emrin e artikullit të ri' using errcode = '22023'; end if;
      v_bar := nullif(trim(coalesce(l->'new_product'->>'barcode', '')), '');
      prod := null;
      if v_bar is not null then
        select * into prod from public.products where business_id = v_biz and barcode = v_bar and active;
      end if;
      if prod.id is null then
        select * into prod from public.products where business_id = v_biz and active and lower(name) = lower(v_name) and kind = 'product' limit 1;
      end if;
      if prod.id is null then
        insert into public.products (business_id, kind, name, barcode, unit, sale_price, vat_code, created_by)
        values (v_biz, 'product', left(v_name, 200), v_bar, public._acc_kasa_unit(l->'new_product'->>'unit'),
                greatest(0, round(coalesce(nullif(l->'new_product'->>'sale_price', '')::numeric, 0), 2)),
                case when coalesce(l->'new_product'->>'vat_code', '') in ('E', 'D', 'C', 'A') then l->'new_product'->>'vat_code' else 'E' end,
                auth.uid())
        returning * into prod;
        insert into public.stock_movements (business_id, product_id, kind, quantity, stock_after, ref_type, ref_id, note, worker_id)
        values (v_biz, prod.id, 'initial', 0, 0, 'acc_doc', d.id::text, 'Shtuar nga kontabilisti', auth.uid());
        insert into public.audit_log (business_id, user_id, action, entity, entity_id, details)
        values (v_biz, auth.uid(), 'product_create', 'product', prod.id::text,
                jsonb_build_object('name', prod.name, 'sale_price', prod.sale_price, 'source', 'accountant', 'invoice_no', d.doc_no));
        v_new := v_new + 1;
      end if;
    else
      continue;
    end if;
    if prod.kind = 'service' then
      raise exception '"%" është shërbim dhe nuk ka stok', prod.name using errcode = '22023';
    end if;
    v_qty := coalesce(nullif(l->>'quantity', '')::numeric, 0);
    v_qty := case when prod.unit in ('kg', 'kgb', 'tn', 'lm', 'mts', 'mtv', 'kmt', 'msk', 'kwh', 'hur', 'op') then round(v_qty, 3) else trunc(v_qty) end;
    v_cost := round(coalesce(nullif(l->>'unit_cost', '')::numeric, 0), 4);
    if v_qty <= 0 then raise exception 'Sasia e "%" duhet të jetë më e madhe se 0', prod.name using errcode = '22023'; end if;
    if v_cost < 0 then raise exception 'Kosto e "%" nuk mund të jetë negative', prod.name using errcode = '22023'; end if;
    v_pos := v_pos + 1;
    insert into public.stock_entry_items (entry_id, business_id, position, product_id, name, unit, vat_code, quantity, unit_cost, total)
    values (v_entry, v_biz, v_pos, prod.id, prod.name, prod.unit, prod.vat_code, v_qty, v_cost, round(v_qty * v_cost, 2));
  end loop;
  if v_pos = 0 then
    raise exception 'Zgjidh të paktën një artikull' using errcode = '22023';
  end if;
  perform public._entry_totals(v_entry);

  update public.businesses set stock_entry_counter = stock_entry_counter + 1 where id = v_biz returning stock_entry_counter into v_no;
  for i in select * from public.stock_entry_items where entry_id = v_entry order by position loop
    v_after := public._apply_stock(v_biz, i.product_id, i.quantity, 'entry', 'stock_entry', v_entry::text, 'Kontabilisti: ' || coalesce(d.doc_no, ''), null);
    select purchase_price into v_old_cost from public.product_costs where product_id = i.product_id;
    if v_old_cost is distinct from i.unit_cost then
      insert into public.product_costs (product_id, business_id, purchase_price, updated_at)
      values (i.product_id, v_biz, i.unit_cost, now())
      on conflict (product_id) do update set purchase_price = excluded.purchase_price, updated_at = now();
    end if;
  end loop;
  update public.stock_entries set status = 'confirmed', entry_no = v_no, confirmed_by = auth.uid(), confirmed_at = now(), updated_at = now()
  where id = v_entry;
  insert into public.audit_log (business_id, user_id, action, entity, entity_id, details)
  select v_biz, auth.uid(), 'stock_entry_confirm', 'stock_entry', v_entry::text,
         jsonb_build_object('entry_no', v_no, 'invoice_no', e.invoice_no, 'total', e.total, 'items', e.items_count,
                            'new_products', v_new, 'source', 'accountant', 'office_client', c.name)
  from public.stock_entries e where e.id = v_entry;
  return jsonb_build_object('entry_id', v_entry, 'entry_no', v_no, 'items', v_pos, 'new_products', v_new);
end $$;

revoke all on function public.acc_kasa_products(uuid), public.acc_kasa_entry_of(uuid), public.acc_kasa_stock_entry(jsonb) from public, anon;
grant execute on function public.acc_kasa_products(uuid), public.acc_kasa_entry_of(uuid), public.acc_kasa_stock_entry(jsonb) to authenticated;

-- The goods of a purchase invoice into the company's own inventory (0026) from the lines read by the scan (the
-- invoice keeps only its totals): p = {doc_id, warehouse_id?, lines: [{item_id? | new_item: {name, sku?, barcode?, unit?,
-- vat_code?, sale_price?}, qty, unit_cost (without VAT), description?}]}. Once per invoice. Returns the number of moves.
create or replace function public.acc_stock_in_from_doc(p jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.acc_documents;
  v_wh uuid;
  l jsonb;
  v_item uuid;
  v_qty numeric;
  v_n int := 0;
begin
  select * into d from public.acc_documents where id = (p->>'doc_id')::uuid;
  if not found then raise exception 'Fatura nuk u gjet' using errcode = 'P0002'; end if;
  perform public._own_client(d.client_id);
  if d.kind <> 'purchase' or d.doc_type = 'credit_note' then
    raise exception 'Vetëm faturat e blerjes futen në stok' using errcode = '22023';
  end if;
  perform 1 from public.acc_documents where id = d.id for update;
  if exists (select 1 from public.acc_stock_moves where doc_id = d.id) then
    raise exception 'Kjo faturë është futur tashmë në stok' using errcode = '23505', hint = 'duplicate';
  end if;
  v_wh := public._acc_warehouse_of(d.client_id, nullif(p->>'warehouse_id', '')::uuid);
  for l in select * from jsonb_array_elements(coalesce(p->'lines', '[]'::jsonb))
  loop
    v_item := nullif(l->>'item_id', '')::uuid;
    if v_item is null and l ? 'new_item' then
      select id into v_item from public.acc_items
       where client_id = d.client_id and active
         and ((nullif(trim(l->'new_item'->>'barcode'), '') is not null and barcode = trim(l->'new_item'->>'barcode'))
              or lower(name) = lower(trim(coalesce(l->'new_item'->>'name', ''))))
       limit 1;
      if v_item is null then
        v_item := public.acc_item_save(jsonb_build_object(
          'client_id', d.client_id, 'name', coalesce(nullif(trim(l->'new_item'->>'name'), ''), l->>'description'),
          'sku', l->'new_item'->>'sku', 'barcode', l->'new_item'->>'barcode', 'unit', coalesce(nullif(l->'new_item'->>'unit', ''), 'copë'),
          'vat_code', coalesce(nullif(l->'new_item'->>'vat_code', ''), 'E'),
          'purchase_price', round(coalesce(nullif(l->>'unit_cost', '')::numeric, 0), 4),
          'sale_price', round(coalesce(nullif(l->'new_item'->>'sale_price', '')::numeric, 0), 2)));
      end if;
    end if;
    continue when v_item is null;
    if not exists (select 1 from public.acc_items where id = v_item and client_id = d.client_id) then
      raise exception 'Artikulli nuk u gjet' using errcode = 'P0002';
    end if;
    v_qty := coalesce(nullif(l->>'qty', '')::numeric, 0);
    continue when v_qty <= 0;
    insert into public.acc_stock_moves (client_id, item_id, warehouse_id, move_date, kind, qty, unit_cost, doc_id, note, created_by)
    values (d.client_id, v_item, v_wh, d.doc_date, 'in', v_qty, round(greatest(coalesce(nullif(l->>'unit_cost', '')::numeric, 0), 0), 4), d.id,
            left(coalesce(d.doc_no, '') || ' ' || coalesce(l->>'description', ''), 200), auth.uid());
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    raise exception 'Zgjidh të paktën një artikull' using errcode = '22023';
  end if;
  return v_n;
end $$;
revoke all on function public.acc_stock_in_from_doc(jsonb) from public, anon;
grant execute on function public.acc_stock_in_from_doc(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Formulari WR per month
-- ---------------------------------------------------------------------
create table if not exists public.acc_wr_forms (
  client_id  uuid not null references public.acc_clients (id) on delete cascade,
  month      date not null check (extract(day from month) = 1),
  rows       jsonb not null default '[]'::jsonb check (jsonb_typeof(rows) = 'array'),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  primary key (client_id, month)
);
alter table public.acc_wr_forms enable row level security;
drop policy if exists acc_wr_forms_own on public.acc_wr_forms;
create policy acc_wr_forms_own on public.acc_wr_forms for select to authenticated using (public._acc_client_visible(client_id));
revoke insert, update, delete on public.acc_wr_forms from anon, authenticated;
grant select on public.acc_wr_forms to authenticated;

-- The rows of the month; a month with nothing saved gets the rows of the last saved month before it (carried_from).
create or replace function public.acc_wr_get(p_client uuid, p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.acc_clients := public._own_client(p_client);
  v_month date := date_trunc('month', p_month)::date;
  f public.acc_wr_forms;
begin
  select * into f from public.acc_wr_forms where client_id = c.id and month = v_month;
  if found then
    return jsonb_build_object('month', v_month, 'rows', f.rows, 'saved', true, 'carried_from', null, 'updated_at', f.updated_at);
  end if;
  select * into f from public.acc_wr_forms where client_id = c.id and month < v_month and jsonb_array_length(rows) > 0 order by month desc limit 1;
  if found then
    return jsonb_build_object('month', v_month, 'rows', f.rows, 'saved', false, 'carried_from', f.month);
  end if;
  return jsonb_build_object('month', v_month, 'rows', null, 'saved', false, 'carried_from', null);
end $$;

create or replace function public.acc_wr_save(p_client uuid, p_month date, p_rows jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.acc_clients := public._own_client(p_client);
begin
  if jsonb_typeof(coalesce(p_rows, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'Rreshtat e formularit nuk janë të saktë' using errcode = '22023';
  end if;
  insert into public.acc_wr_forms (client_id, month, rows, updated_at, updated_by)
  values (c.id, date_trunc('month', p_month)::date, p_rows, now(), auth.uid())
  on conflict (client_id, month) do update set rows = excluded.rows, updated_at = now(), updated_by = auth.uid();
end $$;

-- Forgets the month (it opens again from the last saved month or from the rent invoices).
create or replace function public.acc_wr_delete(p_client uuid, p_month date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.acc_clients := public._own_client(p_client);
begin
  delete from public.acc_wr_forms where client_id = c.id and month = date_trunc('month', p_month)::date;
end $$;

revoke all on function public.acc_wr_get(uuid, date), public.acc_wr_save(uuid, date, jsonb), public.acc_wr_delete(uuid, date) from public, anon;
grant execute on function public.acc_wr_get(uuid, date), public.acc_wr_save(uuid, date, jsonb), public.acc_wr_delete(uuid, date) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Company vehicles
-- ---------------------------------------------------------------------
create table if not exists public.acc_vehicles (
  id                   uuid primary key default gen_random_uuid(),
  client_id            uuid not null references public.acc_clients (id) on delete cascade,
  plate                text not null check (length(trim(plate)) between 1 and 20),
  make                 text check (make is null or length(make) <= 60),
  model                text check (model is null or length(model) <= 60),
  year                 int check (year is null or year between 1950 and 2100),
  vin                  text check (vin is null or length(vin) <= 40),
  fuel                 text check (fuel is null or fuel in ('diesel', 'petrol', 'lpg', 'hybrid', 'electric', 'other')),
  driver               text check (driver is null or length(driver) <= 120),
  odometer             int check (odometer is null or odometer >= 0),
  odometer_date        date,
  registration_expires date,
  insurance_expires    date,
  insurance_company    text check (insurance_company is null or length(insurance_company) <= 120),
  inspection_expires   date,
  next_service_date    date,
  next_service_km      int check (next_service_km is null or next_service_km >= 0),
  note                 text check (note is null or length(note) <= 1000),
  active               boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create unique index if not exists acc_vehicles_plate_uq on public.acc_vehicles (client_id, upper(regexp_replace(plate, '[^0-9A-Za-z]', '', 'g')));

create table if not exists public.acc_vehicle_services (
  id           uuid primary key default gen_random_uuid(),
  vehicle_id   uuid not null references public.acc_vehicles (id) on delete cascade,
  client_id    uuid not null references public.acc_clients (id) on delete cascade,
  service_date date not null,
  kind         text not null default 'service' check (kind in ('service', 'repair', 'tires', 'inspection', 'registration', 'insurance', 'other')),
  odometer     int check (odometer is null or odometer >= 0),
  description  text not null check (length(trim(description)) between 1 and 500),
  workshop     text check (workshop is null or length(workshop) <= 120),
  cost         numeric(14, 2) check (cost is null or cost >= 0),
  doc_id       uuid references public.acc_documents (id) on delete set null,
  created_at   timestamptz not null default now(),
  created_by   uuid references auth.users (id) on delete set null
);
create index if not exists acc_vehicle_services_idx on public.acc_vehicle_services (vehicle_id, service_date desc);

alter table public.acc_vehicles enable row level security;
alter table public.acc_vehicle_services enable row level security;
drop policy if exists acc_vehicles_own on public.acc_vehicles;
create policy acc_vehicles_own on public.acc_vehicles for select to authenticated using (public._acc_client_visible(client_id));
drop policy if exists acc_vehicle_services_own on public.acc_vehicle_services;
create policy acc_vehicle_services_own on public.acc_vehicle_services for select to authenticated using (public._acc_client_visible(client_id));
revoke insert, update, delete on public.acc_vehicles, public.acc_vehicle_services from anon, authenticated;
grant select on public.acc_vehicles, public.acc_vehicle_services to authenticated;

create or replace function public.acc_vehicle_save(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v public.acc_vehicles;
  c public.acc_clients;
  v_plate text := upper(nullif(trim(coalesce(p->>'plate', '')), ''));
  t text := nullif(p->>'fuel', '');
begin
  if v_id is not null then
    select * into v from public.acc_vehicles where id = v_id;
    if not found then raise exception 'Automjeti nuk u gjet' using errcode = 'P0002'; end if;
    c := public._own_client(v.client_id);
  else
    c := public._own_client((p->>'client_id')::uuid);
  end if;
  if v_plate is null then raise exception 'Shkruaj targën' using errcode = '22023'; end if;
  if exists (select 1 from public.acc_vehicles where client_id = c.id and id is distinct from v_id
               and upper(regexp_replace(plate, '[^0-9A-Za-z]', '', 'g')) = upper(regexp_replace(v_plate, '[^0-9A-Za-z]', '', 'g'))) then
    raise exception 'Automjeti me targën % ekziston', v_plate using errcode = '23505';
  end if;
  if v_id is null then
    insert into public.acc_vehicles (client_id, plate) values (c.id, left(v_plate, 20)) returning id into v_id;
  end if;
  update public.acc_vehicles set
    plate = left(v_plate, 20),
    make = nullif(left(trim(coalesce(p->>'make', '')), 60), ''),
    model = nullif(left(trim(coalesce(p->>'model', '')), 60), ''),
    year = nullif(p->>'year', '')::int,
    vin = nullif(left(upper(trim(coalesce(p->>'vin', ''))), 40), ''),
    fuel = t,
    driver = nullif(left(trim(coalesce(p->>'driver', '')), 120), ''),
    odometer = nullif(p->>'odometer', '')::int,
    odometer_date = case when nullif(p->>'odometer', '') is null then null
                         when nullif(p->>'odometer', '')::int is distinct from odometer then public._local_date()
                         else coalesce(odometer_date, public._local_date()) end,
    registration_expires = nullif(p->>'registration_expires', '')::date,
    insurance_expires = nullif(p->>'insurance_expires', '')::date,
    insurance_company = nullif(left(trim(coalesce(p->>'insurance_company', '')), 120), ''),
    inspection_expires = nullif(p->>'inspection_expires', '')::date,
    next_service_date = nullif(p->>'next_service_date', '')::date,
    next_service_km = nullif(p->>'next_service_km', '')::int,
    note = nullif(left(trim(coalesce(p->>'note', '')), 1000), ''),
    active = coalesce((p->>'active')::boolean, true),
    updated_at = now()
  where id = v_id;
  return v_id;
end $$;

create or replace function public.acc_vehicle_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.acc_vehicles;
begin
  select * into v from public.acc_vehicles where id = p_id;
  if not found then raise exception 'Automjeti nuk u gjet' using errcode = 'P0002'; end if;
  perform public._own_client(v.client_id);
  if coalesce(public._acc_role(), '') = 'assistant' then
    raise exception 'Automjetin e fshin administratori ose kontabilisti' using errcode = '42501';
  end if;
  delete from public.acc_vehicles where id = p_id;
end $$;

-- A service (or repair, tyres, inspection…). A newer odometer reading updates the vehicle; p.next_service_date /
-- next_service_km (when given) set the next service; inspection / registration / insurance with p.valid_until
-- renew that date on the vehicle.
create or replace function public.acc_vehicle_service_save(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  s public.acc_vehicle_services;
  v public.acc_vehicles;
  v_km int := nullif(p->>'odometer', '')::int;
  v_date date := coalesce(nullif(p->>'service_date', '')::date, public._local_date());
  v_kind text := coalesce(nullif(p->>'kind', ''), 'service');
  v_until date := nullif(p->>'valid_until', '')::date;
begin
  if v_id is not null then
    select * into s from public.acc_vehicle_services where id = v_id;
    if not found then raise exception 'Servisi nuk u gjet' using errcode = 'P0002'; end if;
    select * into v from public.acc_vehicles where id = s.vehicle_id;
  else
    select * into v from public.acc_vehicles where id = (p->>'vehicle_id')::uuid;
    if not found then raise exception 'Automjeti nuk u gjet' using errcode = 'P0002'; end if;
  end if;
  perform public._own_client(v.client_id);
  if nullif(trim(coalesce(p->>'description', '')), '') is null then
    raise exception 'Shkruaj çfarë u bë' using errcode = '22023';
  end if;
  if nullif(p->>'doc_id', '') is not null and not exists (select 1 from public.acc_documents where id = (p->>'doc_id')::uuid and client_id = v.client_id) then
    raise exception 'Fatura nuk u gjet' using errcode = 'P0002';
  end if;
  if v_id is null then
    insert into public.acc_vehicle_services (vehicle_id, client_id, service_date, kind, odometer, description, workshop, cost, doc_id, created_by)
    values (v.id, v.client_id, v_date, v_kind, v_km, left(trim(p->>'description'), 500), nullif(left(trim(coalesce(p->>'workshop', '')), 120), ''),
            nullif(p->>'cost', '')::numeric, nullif(p->>'doc_id', '')::uuid, auth.uid())
    returning id into v_id;
  else
    update public.acc_vehicle_services set service_date = v_date, kind = v_kind, odometer = v_km, description = left(trim(p->>'description'), 500),
      workshop = nullif(left(trim(coalesce(p->>'workshop', '')), 120), ''), cost = nullif(p->>'cost', '')::numeric, doc_id = nullif(p->>'doc_id', '')::uuid
    where id = v_id;
  end if;
  update public.acc_vehicles set
    odometer = case when v_km is not null and v_km > coalesce(odometer, -1) then v_km else odometer end,
    odometer_date = case when v_km is not null and v_km > coalesce(odometer, -1) then v_date else odometer_date end,
    next_service_date = case when p ? 'next_service_date' then nullif(p->>'next_service_date', '')::date else next_service_date end,
    next_service_km = case when p ? 'next_service_km' then nullif(p->>'next_service_km', '')::int else next_service_km end,
    inspection_expires = case when v_kind = 'inspection' and v_until is not null then v_until else inspection_expires end,
    registration_expires = case when v_kind = 'registration' and v_until is not null then v_until else registration_expires end,
    insurance_expires = case when v_kind = 'insurance' and v_until is not null then v_until else insurance_expires end,
    updated_at = now()
  where id = v.id;
  return v_id;
end $$;

create or replace function public.acc_vehicle_service_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.acc_vehicle_services;
begin
  select * into s from public.acc_vehicle_services where id = p_id;
  if not found then raise exception 'Servisi nuk u gjet' using errcode = 'P0002'; end if;
  perform public._own_client(s.client_id);
  delete from public.acc_vehicle_services where id = p_id;
end $$;

-- Office-wide: deadlines of the vehicles of the member's companies within p_days (expired included).
create or replace function public.acc_vehicle_alerts(p_days int default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := public._local_date();
begin
  perform public._require_accountant();
  return coalesce((
    select jsonb_agg(x order by x->>'due') from (
      select jsonb_build_object('vehicle_id', v.id, 'client_id', v.client_id, 'client_name', c.name, 'plate', v.plate,
                                'name', concat_ws(' ', v.make, v.model), 'what', k.what, 'due', k.due, 'km_left', k.km_left) as x
      from public.acc_vehicles v
      join public.acc_clients c on c.id = v.client_id
      cross join lateral (values
        ('registration', v.registration_expires, null::int),
        ('insurance', v.insurance_expires, null::int),
        ('inspection', v.inspection_expires, null::int),
        ('service', v.next_service_date, null::int),
        ('service_km', null::date, case when v.next_service_km is not null and v.odometer is not null then v.next_service_km - v.odometer end)
      ) k(what, due, km_left)
      where v.active and c.active and public._acc_client_visible(c.id)
        and ((k.due is not null and k.due <= v_today + greatest(coalesce(p_days, 30), 0)) or (k.km_left is not null and k.km_left <= 1000))
    ) t
  ), '[]'::jsonb);
end $$;

revoke all on function public.acc_vehicle_save(jsonb), public.acc_vehicle_delete(uuid), public.acc_vehicle_service_save(jsonb),
  public.acc_vehicle_service_delete(uuid), public.acc_vehicle_alerts(int) from public, anon;
grant execute on function public.acc_vehicle_save(jsonb), public.acc_vehicle_delete(uuid), public.acc_vehicle_service_save(jsonb),
  public.acc_vehicle_service_delete(uuid), public.acc_vehicle_alerts(int) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Partner balances for a period
-- ---------------------------------------------------------------------
-- p_side: receivable (customers, sales) | payable (suppliers, purchases); p_partner: one partner or all.
-- Every amount is signed the way the books show it: + the partner owes us (sales) / we owe the partner (purchases).
-- Payments: the payments of the documents by pay date; older documents paid at once (cash / bank, no payment rows)
-- count as paid on the document date.
create or replace function public.acc_partner_balances(p_client uuid, p_side text, p_from date, p_to date, p_partner uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.acc_clients := public._own_client(p_client);
  v_kind text := case p_side when 'payable' then 'purchase' else 'sale' end;
begin
  if p_side not in ('receivable', 'payable') then
    raise exception 'Zgjidh klientët ose furnitorët' using errcode = '22023';
  end if;
  if p_to < p_from then
    raise exception 'Periudha nuk është e saktë' using errcode = '22023';
  end if;
  return (
    with docs as (
      select d.id, d.doc_no, d.doc_date, coalesce(d.due_date, d.doc_date) as due_date, d.total, d.partner_id,
             coalesce(pt.name, d.partner_name, '—') as partner_name, coalesce(pt.nui, d.partner_nui) as partner_nui,
             (d.doc_type = 'credit_note' and d.ref_doc_id is not null) as linked_credit,
             exists (select 1 from public.acc_payments x where x.doc_id = d.id) as has_pays, d.payment
      from public.acc_documents d
      left join public.acc_partners pt on pt.id = d.partner_id
      where d.client_id = c.id and d.kind = v_kind and d.doc_date <= p_to
        and (p_partner is null or d.partner_id = p_partner)
    ),
    pays as (
      select d.id as doc_id, x.pay_date, x.amount * sign(d.total) as amount
      from docs d join public.acc_payments x on x.doc_id = d.id
      union all
      select d.id, d.doc_date, d.total from docs d where not d.has_pays and d.payment <> 'due'
    ),
    per as (
      select d.partner_id, d.partner_name, max(d.partner_nui) as partner_nui,
             coalesce(sum(d.total) filter (where d.doc_date < p_from), 0)
               - coalesce((select sum(p.amount) from pays p join docs d2 on d2.id = p.doc_id
                            where d2.partner_id is not distinct from d.partner_id and d2.partner_name = d.partner_name and p.pay_date < p_from), 0) as opening,
             coalesce(sum(d.total) filter (where d.doc_date >= p_from and d.total > 0), 0) as invoiced,
             coalesce(-sum(d.total) filter (where d.doc_date >= p_from and d.total < 0), 0) as credited,
             coalesce((select sum(p.amount) from pays p join docs d2 on d2.id = p.doc_id
                        where d2.partner_id is not distinct from d.partner_id and d2.partner_name = d.partner_name
                          and p.pay_date between p_from and p_to), 0) as paid,
             count(*) filter (where d.doc_date >= p_from) as docs
      from docs d
      group by d.partner_id, d.partner_name
    ),
    open_docs as (
      select d.partner_id, d.partner_name,
             jsonb_agg(jsonb_build_object('id', d.id, 'doc_no', d.doc_no, 'doc_date', d.doc_date, 'due_date', d.due_date, 'total', d.total,
                                          'paid', d.total - o.open_amt, 'open', o.open_amt, 'days', greatest(p_to - d.due_date, 0))
                       order by d.due_date) as list,
             sum(o.open_amt) filter (where d.due_date < p_to) as overdue
      from docs d
      cross join lateral (
        select d.total
               + coalesce((select sum(cn.total) from public.acc_documents cn where cn.ref_doc_id = d.id and cn.doc_type = 'credit_note' and cn.doc_date <= p_to), 0)
               - coalesce((select sum(p.amount) from pays p where p.doc_id = d.id and p.pay_date <= p_to), 0) as open_amt
      ) o
      where not d.linked_credit and abs(o.open_amt) >= 0.005
      group by d.partner_id, d.partner_name
    )
    select jsonb_build_object(
      'side', p_side, 'from', p_from, 'to', p_to,
      'partners', coalesce(jsonb_agg(jsonb_build_object(
          'partner_id', per.partner_id, 'name', per.partner_name, 'nui', per.partner_nui,
          'opening', round(per.opening, 2), 'invoiced', round(per.invoiced, 2), 'credited', round(per.credited, 2), 'paid', round(per.paid, 2),
          'closing', round(per.opening + per.invoiced - per.credited - per.paid, 2),
          'overdue', round(coalesce(od.overdue, 0), 2), 'docs', per.docs, 'open_docs', coalesce(od.list, '[]'::jsonb))
        order by per.opening + per.invoiced - per.credited - per.paid desc, per.partner_name)
        filter (where abs(per.opening) >= 0.005 or per.docs > 0 or abs(per.paid) >= 0.005), '[]'::jsonb)
    )
    from per
    left join open_docs od on od.partner_id is not distinct from per.partner_id and od.partner_name = per.partner_name
  );
end $$;
revoke all on function public.acc_partner_balances(uuid, text, date, date, uuid) from public, anon;
grant execute on function public.acc_partner_balances(uuid, text, date, date, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Employee photo and dossier
-- ---------------------------------------------------------------------
alter table public.acc_employees add column if not exists photo_path text;

create table if not exists public.acc_employee_files (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references public.acc_clients (id) on delete cascade,
  employee_id uuid not null references public.acc_employees (id) on delete cascade,
  category    text not null default 'other'
              check (category in ('contract', 'annex', 'certificate', 'leave_decision', 'id_document', 'diploma', 'medical', 'termination', 'other')),
  name        text not null check (length(trim(name)) between 1 and 200),
  doc_date    date,
  access      text not null default 'all' check (access in ('all', 'accountants', 'admin')),
  note        text check (note is null or length(note) <= 1000),
  path        text not null unique,
  file_name   text not null,
  mime        text,
  size_bytes  bigint,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null
);
create index if not exists acc_employee_files_idx on public.acc_employee_files (employee_id, category, created_at desc);

-- Whether the caller's office role may open a dossier file of this access level.
create or replace function public._acc_file_access_ok(p_access text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case coalesce(p_access, 'all')
    when 'all' then true
    when 'accountants' then coalesce(public._acc_role(), '') in ('admin', 'accountant')
    else coalesce(public._acc_role(), '') = 'admin'
  end
$$;

-- Storage: a file under <client>/punonjesit/… is opened only when its dossier row allows it (the photo is open to
-- everybody who sees the company).
create or replace function public._acc_storage_ok(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (storage.foldername(p_name))[2] is distinct from 'punonjesit' then true
    when p_name like '%/foto-%' then true
    else exists (select 1 from public.acc_employee_files f where f.path = p_name and public._acc_file_access_ok(f.access))
  end
$$;
revoke execute on function public._acc_storage_ok(text) from public, anon;
grant execute on function public._acc_storage_ok(text), public._acc_file_access_ok(text) to authenticated;

alter table public.acc_employee_files enable row level security;
drop policy if exists acc_employee_files_own on public.acc_employee_files;
create policy acc_employee_files_own on public.acc_employee_files for select to authenticated
  using (public._acc_client_visible(client_id) and public._acc_file_access_ok(access));
revoke insert, update, delete on public.acc_employee_files from anon, authenticated;
grant select on public.acc_employee_files to authenticated;

drop policy if exists acc_files_read on storage.objects;
create policy acc_files_read on storage.objects for select to authenticated
  using (bucket_id = 'acc-files' and public.is_accountant()
         and (storage.foldername(name))[1] in (select c.id::text from public.acc_clients c where public._acc_client_visible(c.id))
         and public._acc_storage_ok(name));
drop policy if exists acc_files_delete on storage.objects;
create policy acc_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'acc-files' and public.is_accountant()
         and (storage.foldername(name))[1] in (select c.id::text from public.acc_clients c where public._acc_client_visible(c.id))
         and public._acc_storage_ok(name));
-- the client's portal does not open the employees' dossiers
drop policy if exists acc_files_portal_read on storage.objects;
create policy acc_files_portal_read on storage.objects for select to authenticated
  using (bucket_id = 'acc-files' and (storage.foldername(name))[1] in (select c::text from public._portal_clients() c)
         and (storage.foldername(name))[2] is distinct from 'punonjesit');

-- Sets (or clears, null) the employee's photo; returns the old path (the app removes that file).
create or replace function public.acc_employee_photo(p_employee uuid, p_path text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.acc_employees;
begin
  select * into e from public.acc_employees where id = p_employee;
  if not found then raise exception 'Punonjësi nuk u gjet' using errcode = 'P0002'; end if;
  perform public._own_client(e.client_id);
  if p_path is not null and (split_part(p_path, '/', 1) <> e.client_id::text or split_part(p_path, '/', 2) <> 'punonjesit' or p_path not like '%/foto-%') then
    raise exception 'Fotografia nuk është në dosjen e punonjësit' using errcode = '22023';
  end if;
  update public.acc_employees set photo_path = p_path where id = e.id;
  return e.photo_path;
end $$;

create or replace function public.acc_employee_file_save(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  f public.acc_employee_files;
  e public.acc_employees;
  v_access text := coalesce(nullif(p->>'access', ''), 'all');
begin
  if v_id is not null then
    select * into f from public.acc_employee_files where id = v_id;
    if not found then raise exception 'Dokumenti nuk u gjet' using errcode = 'P0002'; end if;
    select * into e from public.acc_employees where id = f.employee_id;
  else
    select * into e from public.acc_employees where id = (p->>'employee_id')::uuid;
    if not found then raise exception 'Punonjësi nuk u gjet' using errcode = 'P0002'; end if;
  end if;
  perform public._own_client(e.client_id);
  if v_id is not null and not public._acc_file_access_ok(f.access) then
    raise exception 'Nuk keni qasje në këtë dokument' using errcode = '42501';
  end if;
  -- nobody gives a file a level they could not open themselves
  if not public._acc_file_access_ok(v_access) then
    raise exception 'Nuk mund ta kufizoni dokumentin në një nivel që nuk e keni' using errcode = '42501';
  end if;
  if nullif(trim(coalesce(p->>'name', '')), '') is null then
    raise exception 'Shkruaj emrin e dokumentit' using errcode = '22023';
  end if;
  if v_id is null then
    if nullif(p->>'path', '') is null or split_part(p->>'path', '/', 1) <> e.client_id::text or split_part(p->>'path', '/', 2) <> 'punonjesit' then
      raise exception 'Skedari nuk është në dosjen e punonjësit' using errcode = '22023';
    end if;
    insert into public.acc_employee_files (client_id, employee_id, category, name, doc_date, access, note, path, file_name, mime, size_bytes, created_by)
    values (e.client_id, e.id, coalesce(nullif(p->>'category', ''), 'other'), left(trim(p->>'name'), 200), nullif(p->>'doc_date', '')::date, v_access,
            nullif(left(trim(coalesce(p->>'note', '')), 1000), ''), p->>'path', left(coalesce(nullif(p->>'file_name', ''), 'dokument'), 200),
            nullif(p->>'mime', ''), nullif(p->>'size_bytes', '')::bigint, auth.uid())
    returning id into v_id;
  else
    update public.acc_employee_files set category = coalesce(nullif(p->>'category', ''), 'other'), name = left(trim(p->>'name'), 200),
      doc_date = nullif(p->>'doc_date', '')::date, access = v_access, note = nullif(left(trim(coalesce(p->>'note', '')), 1000), '')
    where id = v_id;
  end if;
  return v_id;
end $$;

-- Removes a dossier file; returns its path (the app removes the file from storage).
create or replace function public.acc_employee_file_delete(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  f public.acc_employee_files;
begin
  select * into f from public.acc_employee_files where id = p_id;
  if not found then raise exception 'Dokumenti nuk u gjet' using errcode = 'P0002'; end if;
  perform public._own_client(f.client_id);
  if coalesce(public._acc_role(), '') = 'assistant' or not public._acc_file_access_ok(f.access) then
    raise exception 'Dokumentin e fshin administratori ose kontabilisti' using errcode = '42501';
  end if;
  delete from public.acc_employee_files where id = p_id;
  return f.path;
end $$;

revoke all on function public.acc_employee_photo(uuid, text), public.acc_employee_file_save(jsonb), public.acc_employee_file_delete(uuid) from public, anon;
grant execute on function public.acc_employee_photo(uuid, text), public.acc_employee_file_save(jsonb), public.acc_employee_file_delete(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Sales invoice by e-mail
-- ---------------------------------------------------------------------
create index if not exists acc_email_log_ref_idx on public.acc_email_log (ref_id) where kind = 'sales_invoice';

-- The default address of the invoice: the customer's e-mail on the partner card.
create or replace function public.acc_doc_email_default(p_doc uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d public.acc_documents;
begin
  select * into d from public.acc_documents where id = p_doc;
  if not found then raise exception 'Fatura nuk u gjet' using errcode = 'P0002'; end if;
  perform public._own_client(d.client_id);
  return (select nullif(trim(email), '') from public.acc_partners where id = d.partner_id);
end $$;

create or replace function public.acc_doc_email_log(p_doc uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d public.acc_documents;
begin
  select * into d from public.acc_documents where id = p_doc;
  if not found then raise exception 'Fatura nuk u gjet' using errcode = 'P0002'; end if;
  perform public._own_client(d.client_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', l.id, 'recipients', l.recipients, 'subject', l.subject, 'status', l.status, 'error', l.error,
                                        'created_at', l.created_at, 'sent_by_name', coalesce(a.full_name, u.email)) order by l.id desc)
    from public.acc_email_log l
    left join public.accountants a on a.user_id = l.sent_by
    left join auth.users u on u.id = l.sent_by
    where l.kind = 'sales_invoice' and l.ref_id = d.id::text and l.client_id = d.client_id
  ), '[]'::jsonb);
end $$;
revoke all on function public.acc_doc_email_default(uuid), public.acc_doc_email_log(uuid) from public, anon;
grant execute on function public.acc_doc_email_default(uuid), public.acc_doc_email_log(uuid) to authenticated;

create or replace function public._acc_notify_sales_invoice(p_doc uuid, p_extra jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.acc_documents;
  c public.acc_clients;
  o public.accountants;
  v_to text[];
  v_bad text;
  v_subject text;
  v_log bigint;
  v_paid numeric;
begin
  select * into d from public.acc_documents where id = p_doc;
  if not found then raise exception 'Fatura nuk u gjet' using errcode = 'P0002'; end if;
  c := public._own_client(d.client_id);
  if coalesce(public._acc_role(), '') = 'assistant' then
    raise exception 'Faturën me email e dërgon administratori ose kontabilisti' using errcode = '42501';
  end if;
  if d.kind <> 'sale' then
    raise exception 'Me email dërgohen faturat e shitjes' using errcode = '22023';
  end if;
  select array_agg(distinct lower(trim(e))) into v_to
  from jsonb_array_elements_text(coalesce(p_extra->'to', '[]'::jsonb)) e where trim(e) <> '';
  select e into v_bad from unnest(coalesce(v_to, '{}')) e where e !~ '^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$' limit 1;
  if v_bad is not null then
    raise exception 'Adresa "%" nuk është e saktë', v_bad using errcode = '22023';
  end if;
  if coalesce(array_length(v_to, 1), 0) = 0 then
    raise exception 'Shkruaj adresën e email-it' using errcode = '22023';
  end if;
  if array_length(v_to, 1) > 5 then
    raise exception 'Deri në 5 adresa' using errcode = '22023';
  end if;
  select * into o from public.accountants where user_id = c.accountant_id;
  select coalesce(paid, 0) into v_paid from public.acc_doc_balances where id = d.id;
  v_subject := left(coalesce(nullif(trim(p_extra->>'subject'), ''),
                             case d.doc_type when 'credit_note' then 'Nota kreditore ' else 'Fatura ' end || coalesce(d.doc_no, '') || ' – ' || c.name), 200);
  insert into public.acc_email_log (office_id, client_id, kind, ref_id, recipients, subject, sent_by)
  values (o.user_id, c.id, 'sales_invoice', d.id::text, v_to, v_subject, auth.uid())
  returning id into v_log;
  return jsonb_build_object(
    'log_id', v_log, 'kind', 'sales_invoice', 'to', to_jsonb(v_to), 'subject', v_subject,
    'data', jsonb_build_object('doc_no', d.doc_no, 'doc_type', d.doc_type, 'doc_date', d.doc_date, 'due_date', d.due_date, 'total', d.total,
                               'paid', v_paid, 'partner_name', d.partner_name, 'message', nullif(left(trim(coalesce(p_extra->>'message', '')), 2000), ''),
                               'iban', (select a.iban from public.acc_money_accounts a where a.id = d.pay_account_id),
                               'bank', (select coalesce(a.bank_name, a.name) from public.acc_money_accounts a where a.id = d.pay_account_id)),
    'client', jsonb_build_object('name', c.name, 'nui', c.nui),
    -- the e-mail is the company's: its name and contacts sign it
    'office', jsonb_build_object('name', c.name, 'email', c.email, 'phone', c.phone, 'address', concat_ws(', ', c.address, c.city)),
    'reply_to', coalesce(nullif(c.email, ''), coalesce(o.office_email, o.email)));
end $$;
revoke execute on function public._acc_notify_sales_invoice(uuid, jsonb) from public, anon, authenticated;

-- acc_notify_context learns 'sales_invoice': p_id = the sales document, p_extra = {to: [addresses], message?}.
-- Any member who works on the company (not an assistant) may send it; the recipients are the ones the user checked.
do $$
declare
  def text;
begin
  def := pg_get_functiondef('public.acc_notify_context(text, uuid, jsonb)'::regprocedure);
  if position('sales_invoice' in def) > 0 then
    return;
  end if;
  -- after the first "begin" of the body (the live function may have CR LF line ends)
  def := regexp_replace(def, '(\mbegin\M[ \t\r]*\n)',
    E'\\1  if p_kind = ''sales_invoice'' then\n    return public._acc_notify_sales_invoice(p_id, p_extra);\n  end if;\n');
  if position('_acc_notify_sales_invoice' in def) = 0 then
    raise exception '0063: acc_notify_context does not contain the expected start';
  end if;
  execute def;
end $$;
