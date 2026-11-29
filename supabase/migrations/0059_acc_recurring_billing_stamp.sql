-- 0059 – KontoSef Kontabilist:
--   1. Logo, stamp and signature of each business (acc_client_brand): printed on its sales invoices and leave decisions.
--      Set by the office administrator or an accountant, not by an assistant.
--   2. Regular items per customer (acc_recurring_items): what a customer is invoiced every month, quantities and prices.
--   3. Mass billing (acc_bill_recurring): one sales invoice per selected customer for a month, with its own number.
--      acc_documents.billing_key ('rec:YYYY-MM') marks the invoices of a billing, so running it again skips them.
-- The client app works before this migration too (the new pages say the migration is missing).

-- ---------------------------------------------------------------------
-- 1. Logo, stamp, signature
-- ---------------------------------------------------------------------
create table if not exists public.acc_client_brand (
  client_id     uuid primary key references public.acc_clients (id) on delete cascade,
  accountant_id uuid not null references public.accountants (user_id) on delete cascade,
  logo          text,
  stamp         text,
  signature     text,
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  constraint acc_client_brand_images check (
    (logo is null or (logo ~ '^data:image/(png|jpeg);base64,' and length(logo) <= 700000)) and
    (stamp is null or (stamp ~ '^data:image/(png|jpeg);base64,' and length(stamp) <= 700000)) and
    (signature is null or (signature ~ '^data:image/(png|jpeg);base64,' and length(signature) <= 700000))
  )
);
alter table public.acc_client_brand enable row level security;
drop policy if exists acc_client_brand_own on public.acc_client_brand;
create policy acc_client_brand_own on public.acc_client_brand for select to authenticated using (public._acc_client_visible(client_id));
revoke insert, update, delete on public.acc_client_brand from anon, authenticated;

create or replace function public.acc_set_client_brand(p_client uuid, p_kind text, p_data text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.acc_clients := public._own_client(p_client);
  v text := nullif(trim(coalesce(p_data, '')), '');
begin
  if coalesce(public._acc_role(), '') not in ('admin', 'accountant') then
    raise exception 'Vulën dhe nënshkrimin i ndryshon vetëm administratori ose kontabilisti' using errcode = '42501';
  end if;
  if p_kind not in ('logo', 'stamp', 'signature') then
    raise exception 'Lloji nuk njihet' using errcode = '22023';
  end if;
  if v is not null and (v !~ '^data:image/(png|jpeg);base64,' or length(v) > 700000) then
    raise exception 'Fotoja duhet të jetë PNG ose JPG, deri në 500 KB' using errcode = '22023';
  end if;
  insert into public.acc_client_brand (client_id, accountant_id, logo, stamp, signature, updated_by)
  values (c.id, c.accountant_id,
          case when p_kind = 'logo' then v end, case when p_kind = 'stamp' then v end, case when p_kind = 'signature' then v end,
          auth.uid())
  on conflict (client_id) do update set
    logo = case when p_kind = 'logo' then v else public.acc_client_brand.logo end,
    stamp = case when p_kind = 'stamp' then v else public.acc_client_brand.stamp end,
    signature = case when p_kind = 'signature' then v else public.acc_client_brand.signature end,
    updated_at = now(),
    updated_by = auth.uid();
end $$;
revoke all on function public.acc_set_client_brand(uuid, text, text) from public, anon;
grant execute on function public.acc_set_client_brand(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Regular items per customer
-- ---------------------------------------------------------------------
create table if not exists public.acc_recurring_items (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references public.acc_clients (id) on delete cascade,
  accountant_id uuid not null references public.accountants (user_id) on delete cascade,
  partner_id    uuid not null references public.acc_partners (id) on delete cascade,
  position      int not null default 1,
  description   text not null check (length(trim(description)) > 0 and length(description) <= 300),
  unit          text not null default 'Copë',
  quantity      numeric(14, 4) not null check (quantity > 0),
  unit_price    numeric(14, 4) not null check (unit_price >= 0),
  discount_pct  numeric(5, 2) not null default 0 check (discount_pct between 0 and 100),
  vat_code      text not null default 'E' check (vat_code in ('E', 'D', 'C', 'A')),
  created_at    timestamptz not null default now()
);
create index if not exists acc_recurring_items_partner_idx on public.acc_recurring_items (client_id, partner_id, position);
alter table public.acc_recurring_items enable row level security;
drop policy if exists acc_recurring_items_own on public.acc_recurring_items;
create policy acc_recurring_items_own on public.acc_recurring_items for select to authenticated using (public._acc_client_visible(client_id));
revoke insert, update, delete on public.acc_recurring_items from anon, authenticated;

/** Replaces the regular items of one customer (an empty list removes them). */
create or replace function public.acc_save_recurring(p_client uuid, p_partner uuid, p_items jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.acc_clients := public._own_client(p_client);
  n int;
begin
  if not exists (select 1 from public.acc_partners where id = p_partner and client_id = c.id) then
    raise exception 'Partneri nuk u gjet' using errcode = 'P0002';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 50 then
    raise exception 'Deri në 50 artikuj për klient' using errcode = '22023';
  end if;
  delete from public.acc_recurring_items where client_id = c.id and partner_id = p_partner;
  insert into public.acc_recurring_items (client_id, accountant_id, partner_id, position, description, unit, quantity, unit_price, discount_pct, vat_code)
  select c.id, c.accountant_id, p_partner, t.ord::int, trim(t.x->>'description'), coalesce(nullif(trim(t.x->>'unit'), ''), 'Copë'),
         round((t.x->>'quantity')::numeric, 4), round((t.x->>'unit_price')::numeric, 4), round(coalesce((t.x->>'discount_pct')::numeric, 0), 2),
         coalesce(nullif(t.x->>'vat_code', ''), 'E')
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as t(x, ord);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.acc_save_recurring(uuid, uuid, jsonb) from public, anon;
grant execute on function public.acc_save_recurring(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Mass billing
-- ---------------------------------------------------------------------
alter table public.acc_documents add column if not exists billing_key text;
create unique index if not exists acc_documents_billing_idx on public.acc_documents (client_id, partner_id, billing_key) where billing_key is not null;

/**
 * One sales invoice per selected customer for the month of p_month, from the customer's regular items.
 * A customer that already has the invoice of this billing (same month) is skipped and reported, never invoiced twice;
 * a customer whose invoice cannot be saved (no items, closed period…) is reported and the others go on.
 */
create or replace function public.acc_bill_recurring(p_client uuid, p_month date, p_partners uuid[], p_issue date, p_due_days int default 15)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.acc_clients := public._own_client(p_client);
  v_month date := date_trunc('month', p_month)::date;
  v_key text := 'rec:' || to_char(date_trunc('month', p_month), 'YYYY-MM');
  v_label text := (array['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'])[extract(month from p_month)::int]
                  || ' ' || extract(year from p_month)::int;
  v_pid uuid;
  v_p public.acc_partners;
  v_doc public.acc_documents;
  v_lines jsonb;
  r jsonb;
  created jsonb := '[]'::jsonb;
  skipped jsonb := '[]'::jsonb;
  failed jsonb := '[]'::jsonb;
begin
  if p_month is null or p_issue is null then
    raise exception 'Zgjidh muajin dhe datën e faturës' using errcode = '22023';
  end if;
  if coalesce(array_length(p_partners, 1), 0) > 500 then
    raise exception 'Deri në 500 klientë njëherësh' using errcode = '22023';
  end if;
  for v_pid in select distinct unnest(coalesce(p_partners, '{}'::uuid[])) loop
    select * into v_p from public.acc_partners where id = v_pid and client_id = c.id;
    if not found then
      failed := failed || jsonb_build_object('partner_id', v_pid, 'name', null, 'error', 'Partneri nuk u gjet');
      continue;
    end if;
    -- two runs at the same time for the same customer and month wait for each other
    perform pg_advisory_xact_lock(hashtextextended(c.id::text || v_pid::text || v_key, 0));
    select * into v_doc from public.acc_documents where client_id = c.id and partner_id = v_pid and billing_key = v_key;
    if found then
      skipped := skipped || jsonb_build_object('partner_id', v_pid, 'name', v_p.name, 'doc_id', v_doc.id, 'doc_no', v_doc.doc_no);
      continue;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('description', i.description, 'unit', i.unit, 'quantity', i.quantity, 'unit_price', i.unit_price,
                                                 'discount_pct', i.discount_pct, 'vat_code', i.vat_code) order by i.position), '[]'::jsonb)
      into v_lines
      from public.acc_recurring_items i where i.client_id = c.id and i.partner_id = v_pid;
    if jsonb_array_length(v_lines) = 0 then
      failed := failed || jsonb_build_object('partner_id', v_pid, 'name', v_p.name, 'error', 'Klienti nuk ka artikuj të rregullt');
      continue;
    end if;
    begin
      r := public.acc_save_invoice(jsonb_build_object(
        'client_id', c.id, 'kind', 'sale', 'doc_type', 'invoice', 'category', 'services',
        'doc_date', p_issue, 'due_date', p_issue + greatest(0, least(coalesce(p_due_days, 15), 365)),
        'partner_id', v_pid, 'partner_name', v_p.name, 'partner_nui', v_p.nui, 'partner_vat', v_p.vat_number,
        'partner_address', nullif(concat_ws(', ', v_p.address, v_p.city), ''),
        'description', 'Faturimi i rregullt – ' || v_label, 'lines', v_lines));
      update public.acc_documents set billing_key = v_key where id = (r->>'id')::uuid;
      created := created || jsonb_build_object('partner_id', v_pid, 'name', v_p.name, 'doc_id', r->>'id', 'doc_no', r->>'doc_no');
    exception when others then
      failed := failed || jsonb_build_object('partner_id', v_pid, 'name', v_p.name, 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('key', v_key, 'month', v_month, 'created', created, 'skipped', skipped, 'failed', failed);
end $$;
revoke all on function public.acc_bill_recurring(uuid, date, uuid[], date, int) from public, anon;
grant execute on function public.acc_bill_recurring(uuid, date, uuid[], date, int) to authenticated;
