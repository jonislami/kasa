-- 0062 – KontoSef Kontabilist: "Kontabiliteti i zyrës" – the office keeps its own books from its contracts and its work.
--   1. The office's own company (acc_clients.is_office): its books (Libri i shitjes, banka, partnerët, ditari) are kept apart
--      from the clients' books; it is left out of the list of companies and only the office administrator opens it.
--   2. Contracts get a status (active / suspended / ended: billing stops when it is not active) and a list of services:
--      included in the fee, or billed apart at a price (acc_contract_services).
--   3. Work done for a client (acc_office_work): included in the contract → done; billed apart → waits for approval, then
--      goes on the next invoice or on an invoice of its own. A work is billed only once (invoice_id).
--   4. Office invoices get lines (acc_office_invoice_lines) and each issued invoice is posted as a sales document in the
--      office's books (acc_office_invoices.doc_id): Libri i shitjes, the client's card (partner), the ledger. Payments are
--      the payments of that document, so the bank statement of the office pays them (partly or fully).
--      A cancelled invoice gets a credit note in the books. A contract period is billed only once (index of 0023).
--   5. Billing: a preview per month, issued with one click for many clients, or automatically when the office says so.
--   6. Periodic expenses of the office (rent, internet…): a purchase document each month in the office's books.
--   7. The month at a glance: billed, collected, still to collect, expenses, work waiting to be billed.
-- The existing contracts, invoices and payments are carried into the office's books by this migration.
-- The client app works before this migration too (the new pages say the migration is missing).

-- ---------------------------------------------------------------------
-- 1. The office's own company
-- ---------------------------------------------------------------------
alter table public.acc_clients add column if not exists is_office boolean not null default false;
create unique index if not exists acc_clients_is_office_idx on public.acc_clients (accountant_id) where is_office;

alter table public.accountants add column if not exists office_auto_billing boolean not null default false;
alter table public.accountants add column if not exists office_auto_billing_since date;

-- The office's company is seen by the office administrator only (not by the accountants and assistants of the team).
create or replace function public._acc_client_visible(p_client uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_accountant() and exists (
    select 1
    from public.acc_clients c
    join public.accountants a on a.user_id = auth.uid()
    where c.id = p_client
      and c.accountant_id = coalesce(a.office_id, a.user_id)
      and (a.office_id is null or a.role = 'admin' or (not c.is_office and (a.all_clients
           or exists (select 1 from public.acc_member_clients mc where mc.member_id = a.user_id and mc.client_id = c.id))))
  )
$$;

/** The office's company, created from the office profile the first time. */
create or replace function public._acc_office_company(p_office uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.accountants;
  v_id uuid;
begin
  select id into v_id from public.acc_clients where accountant_id = p_office and is_office;
  if v_id is not null then
    return v_id;
  end if;
  select * into o from public.accountants where user_id = p_office for update;
  -- a second call waiting on the lock finds the company the first one made
  select id into v_id from public.acc_clients where accountant_id = p_office and is_office;
  if v_id is not null then
    return v_id;
  end if;
  insert into public.acc_clients (accountant_id, name, nui, vat_number, vat_registered, address, city, phone, email, bank_name, iban,
                                  note, is_office)
  values (p_office, coalesce(nullif(trim(o.office_name), ''), 'Zyra e kontabilitetit'), o.office_nui, o.office_vat_no,
          o.office_vat_no is not null, o.office_address, o.office_city, o.office_phone, o.office_email, o.office_bank, o.office_iban,
          'Librat e zyrës – mbahen veçmas nga klientët.', true)
  returning id into v_id;
  return v_id;
end $$;

/** The office client as a customer in the office's books (its card). */
create or replace function public._acc_office_partner(p_company uuid, p_client uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.acc_clients;
  v_office uuid;
  v_id uuid;
begin
  select accountant_id into v_office from public.acc_clients where id = p_company;
  select * into c from public.acc_clients where id = p_client;
  select id into v_id from public.acc_partners
   where client_id = p_company and ((c.nui is not null and nui = c.nui) or lower(trim(name)) = lower(trim(c.name)))
   order by (c.nui is not null and nui = c.nui) desc, created_at
   limit 1;
  if v_id is null then
    insert into public.acc_partners (client_id, accountant_id, role, name, nui, fiscal_number, vat_number, address, city, phone, email)
    values (p_company, v_office, 'customer', c.name, c.nui, c.fiscal_number, c.vat_number, c.address, c.city, c.phone, c.email)
    returning id into v_id;
  end if;
  return v_id;
end $$;

-- The list of companies leaves out the office's own company.
create or replace function public.acc_clients_overview(p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := public._require_accountant();
  v_from date := date_trunc('month', coalesce(p_month, public._local_date()))::date;
  v_to date := (date_trunc('month', coalesce(p_month, public._local_date())) + interval '1 month - 1 day')::date;
begin
  return (
    select coalesce(jsonb_agg(row order by (row->>'active')::boolean desc, row->>'name'), '[]'::jsonb)
    from (
      select jsonb_build_object(
        'id', c.id, 'name', c.name, 'nui', c.nui, 'vat_number', c.vat_number, 'vat_registered', c.vat_registered,
        'city', c.city, 'activity', c.activity, 'note', c.note, 'active', c.active,
        'link_status', c.link_status, 'kasa_name', case when c.link_status = 'approved' then b.name end,
        'kasa_type', case when c.link_status = 'approved' then b.type end,
        'sales', coalesce(ms.gross, 0) + coalesce(ks.gross, 0),
        'docs', coalesce(ms.docs, 0) + coalesce(ks.docs, 0),
        'purchases', coalesce(mp.gross, 0) + coalesce(ke.gross, 0),
        'vat_out', coalesce(ms.vat, 0) + coalesce(ks.vat, 0),
        'vat_in', coalesce(mp.vat, 0) + coalesce(ke.vat, 0) + coalesce(kx.vat, 0),
        'corrections', coalesce(ks.corrections, 0),
        'offline', coalesce(ks.offline, 0),
        'last_activity', greatest((select max(d.updated_at) from public.acc_documents d where d.client_id = c.id), ks.last_at),
        'vat_status', case when not c.vat_registered then 'na'
                           else coalesce((select p.vat_status from public.acc_periods p where p.client_id = c.id and p.month = v_from), 'open') end
      ) as row
      from public.acc_clients c
      left join public.businesses b on b.id = c.kasa_business_id
      left join lateral (
        select sum(total) as gross, sum(vat_e + vat_d) as vat, count(*) as docs
        from public.acc_documents where client_id = c.id and kind = 'sale' and doc_date between v_from and v_to
      ) ms on true
      left join lateral (
        select sum(total) as gross, sum(vat_e + vat_d) as vat
        from public.acc_documents where client_id = c.id and kind = 'purchase' and doc_date between v_from and v_to
      ) mp on true
      left join lateral (
        select sum(s.total) as gross, sum(s.vat_total) as vat, count(*) filter (where s.kind = 'sale') as docs,
               count(*) filter (where s.kind <> 'sale') as corrections, count(*) filter (where s.offline) as offline,
               max(s.created_at) as last_at
        from public.sales s
        where c.link_status = 'approved' and b.active and s.business_id = c.kasa_business_id and s.sale_date between v_from and v_to
      ) ks on true
      left join lateral (
        select sum(e.total) as gross, sum(e.vat_total) as vat
        from public.stock_entries e
        where c.link_status = 'approved' and b.active and e.business_id = c.kasa_business_id and e.status = 'confirmed' and e.entry_date between v_from and v_to
      ) ke on true
      left join lateral (
        select sum(x.vat_total) as vat
        from public.expenses x
        where c.link_status = 'approved' and b.active and x.business_id = c.kasa_business_id and x.expense_date between v_from and v_to
      ) kx on true
      where c.accountant_id = v_me and not c.is_office and public._acc_client_visible(c.id)
    ) t
  );
end $$;

-- ---------------------------------------------------------------------
-- 2. Contracts: status and services
-- ---------------------------------------------------------------------
alter table public.acc_contracts add column if not exists status text not null default 'active';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'acc_contracts_status_check') then
    alter table public.acc_contracts add constraint acc_contracts_status_check check (status in ('active', 'suspended', 'ended'));
    update public.acc_contracts set status = 'suspended' where not active;
  end if;
end $$;
alter table public.acc_contracts add column if not exists status_date date;

/** active follows the status (the program before 0062 still sends active). */
create or replace function public._acc_contract_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.active is distinct from old.active and new.status is not distinct from old.status then
    new.status := case when new.active then 'active' else 'suspended' end;
  end if;
  new.active := new.status = 'active';
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.status_date := case when new.status = 'active' then null else public._local_date() end;
  end if;
  return new;
end $$;
revoke all on function public._acc_contract_status() from public, anon, authenticated;
drop trigger if exists acc_contracts_status on public.acc_contracts;
create trigger acc_contracts_status before insert or update on public.acc_contracts for each row execute function public._acc_contract_status();

create table if not exists public.acc_contract_services (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.acc_contracts (id) on delete cascade,
  position    int not null default 0,
  name        text not null check (length(trim(name)) between 1 and 200),
  included    boolean not null default true,                                   -- in the monthly fee
  price       numeric(14, 2) not null default 0 check (price >= 0),          -- with VAT, when billed apart
  vat_rate    numeric(5, 2) not null default 0 check (vat_rate in (0, 8, 18))
);
create index if not exists acc_contract_services_idx on public.acc_contract_services (contract_id, position);
alter table public.acc_contract_services enable row level security;
drop policy if exists acc_contract_services_own on public.acc_contract_services;
create policy acc_contract_services_own on public.acc_contract_services for select to authenticated
  using (exists (select 1 from public.acc_contracts k where k.id = contract_id and k.office_id = public._office_id())
         and public._acc_role() = 'admin' and public.is_accountant());

/** A contract as the program shows it: the row with its services. */
create or replace function public._acc_contract_json(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(k) - 'office_id' || jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'included', s.included, 'price', s.price, 'vat_rate', s.vat_rate)
                     order by s.position, s.name)
    from public.acc_contract_services s where s.contract_id = k.id), '[]'::jsonb))
  from public.acc_contracts k where k.id = p_id
$$;

-- p = {client_id, start_date, end_date, monthly_fee, vat_rate, services, billing_day, payment_days, status | active, note,
--      items?: [{name, included, price, vat_rate}]}
create or replace function public.acc_contract_save(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  c public.acc_clients := public._own_client((p->>'client_id')::uuid);
  v_status text := coalesce(nullif(p->>'status', ''), case when coalesce((p->>'active')::boolean, true) then 'active' else 'suspended' end);
  v_start date := coalesce(nullif(p->>'start_date', '')::date, public._local_date());
  v_end date := nullif(p->>'end_date', '')::date;
  v_id uuid;
  s jsonb;
  i int := 0;
begin
  if c.is_office then
    raise exception 'Zyra nuk lidh kontratë me veten' using errcode = '22023';
  end if;
  if v_status not in ('active', 'suspended', 'ended') then
    raise exception 'Statusi i kontratës nuk njihet' using errcode = '22023';
  end if;
  if v_end is not null and v_end < v_start then
    raise exception 'Kontrata nuk mund të mbarojë para se të fillojë' using errcode = '22023';
  end if;
  if v_status = 'ended' and v_end is null then
    v_end := greatest(v_start, public._local_date());
  end if;
  insert into public.acc_contracts (office_id, client_id, start_date, end_date, monthly_fee, vat_rate, services, billing_day, payment_days,
                                    status, active, note)
  values (v_office, c.id, v_start, v_end, round(coalesce((p->>'monthly_fee')::numeric, 0), 2), coalesce((p->>'vat_rate')::numeric, 0),
          nullif(trim(left(coalesce(p->>'services', ''), 500)), ''), coalesce((p->>'billing_day')::int, 1),
          coalesce((p->>'payment_days')::int, 15), v_status, v_status = 'active', nullif(trim(left(coalesce(p->>'note', ''), 1000)), ''))
  on conflict (client_id) do update
    set start_date = excluded.start_date, end_date = excluded.end_date, monthly_fee = excluded.monthly_fee, vat_rate = excluded.vat_rate,
        services = excluded.services, billing_day = excluded.billing_day, payment_days = excluded.payment_days,
        status = excluded.status, active = excluded.active, note = excluded.note, updated_at = now()
  returning id into v_id;
  if jsonb_typeof(p->'items') = 'array' then
    delete from public.acc_contract_services where contract_id = v_id;
    for s in select * from jsonb_array_elements(p->'items') loop
      continue when coalesce(trim(s->>'name'), '') = '';
      i := i + 1;
      if coalesce((s->>'vat_rate')::numeric, 0) not in (0, 8, 18) or coalesce((s->>'price')::numeric, 0) < 0 then
        raise exception 'Shërbimi "%" nuk është i saktë (çmimi ose TVSH)', s->>'name' using errcode = '22023';
      end if;
      insert into public.acc_contract_services (contract_id, position, name, included, price, vat_rate)
      values (v_id, i, left(trim(s->>'name'), 200), coalesce((s->>'included')::boolean, true),
              round(coalesce((s->>'price')::numeric, 0), 2), coalesce((s->>'vat_rate')::numeric, 0));
    end loop;
  end if;
  return v_id;
end $$;

/** Suspend, end or restart a contract: billing follows. */
create or replace function public.acc_contract_status(p_client uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
begin
  if p_status not in ('active', 'suspended', 'ended') then
    raise exception 'Statusi i kontratës nuk njihet' using errcode = '22023';
  end if;
  update public.acc_contracts
     set status = p_status,
         end_date = case when p_status = 'ended' then coalesce(end_date, greatest(start_date, public._local_date()))
                         when p_status = 'active' and end_date < public._local_date() then null else end_date end,
         updated_at = now()
   where client_id = p_client and office_id = v_office;
  if not found then
    raise exception 'Kontrata nuk u gjet' using errcode = 'P0002';
  end if;
end $$;

create or replace function public.acc_contracts_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'client_id', c.id, 'client_name', c.name, 'client_nui', c.nui, 'client_active', c.active,
      'contract', case when k.id is not null then public._acc_contract_json(k.id) end,
      'open', coalesce((select sum(i.total - i.paid) from public.acc_office_invoices i where i.client_id = c.id and i.status = 'open'), 0),
      'overdue', coalesce((select sum(i.total - i.paid) from public.acc_office_invoices i
                           where i.client_id = c.id and i.status = 'open' and i.due_date < public._local_date()), 0),
      'last_invoice', (select max(i.issue_date) from public.acc_office_invoices i where i.client_id = c.id and i.status <> 'cancelled'),
      'last_period', (select max(i.period) from public.acc_office_invoices i where i.client_id = c.id and i.status <> 'cancelled'),
      'pending_work', (select count(*) from public.acc_office_work w where w.client_id = c.id and w.status in ('pending', 'approved'))
    ) order by c.active desc, c.name)
    from public.acc_clients c
    left join public.acc_contracts k on k.client_id = c.id
    where c.accountant_id = v_office and not c.is_office
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 3. Work done
-- ---------------------------------------------------------------------
create table if not exists public.acc_office_work (
  id          uuid primary key default gen_random_uuid(),
  office_id   uuid not null references public.accountants (user_id) on delete cascade,
  client_id   uuid not null references public.acc_clients (id) on delete cascade,
  work_date   date not null,
  service     text not null check (length(trim(service)) between 1 and 200),
  description text check (description is null or length(description) <= 1000),
  quantity    numeric(12, 3) not null default 1 check (quantity > 0),
  unit_price  numeric(14, 2) not null default 0 check (unit_price >= 0),   -- with VAT
  vat_rate    numeric(5, 2) not null default 0 check (vat_rate in (0, 8, 18)),
  billing     text not null default 'next' check (billing in ('included', 'next', 'separate')),
  status      text not null default 'pending' check (status in ('done', 'pending', 'approved', 'billed')),
  invoice_id  uuid,
  created_by  uuid references auth.users (id) on delete set null,
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  created_at  timestamptz not null default now(),
  check ((billing = 'included') = (status = 'done')),
  check ((status = 'billed') = (invoice_id is not null))
);
create index if not exists acc_office_work_idx on public.acc_office_work (office_id, work_date desc);
create index if not exists acc_office_work_client_idx on public.acc_office_work (client_id, status);
alter table public.acc_office_work enable row level security;
drop policy if exists acc_office_work_own on public.acc_office_work;
create policy acc_office_work_own on public.acc_office_work for select to authenticated
  using (office_id = public._office_id() and public._acc_client_visible(client_id));

-- ---------------------------------------------------------------------
-- 4. Invoice lines, link with the office's books
-- ---------------------------------------------------------------------
alter table public.acc_office_invoices add column if not exists doc_id uuid references public.acc_documents (id) on delete set null;
alter table public.acc_office_invoices add column if not exists credit_doc_id uuid references public.acc_documents (id) on delete set null;
alter table public.acc_office_invoices add column if not exists source text not null default 'manual';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'acc_office_invoices_source_check') then
    alter table public.acc_office_invoices add constraint acc_office_invoices_source_check check (source in ('contract', 'work', 'manual'));
    update public.acc_office_invoices set source = 'contract' where period is not null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'acc_office_work_invoice_fkey') then
    alter table public.acc_office_work add constraint acc_office_work_invoice_fkey foreign key (invoice_id) references public.acc_office_invoices (id) on delete set null;
  end if;
end $$;
create index if not exists acc_office_invoices_doc_idx on public.acc_office_invoices (doc_id) where doc_id is not null;

create table if not exists public.acc_office_invoice_lines (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references public.acc_office_invoices (id) on delete cascade,
  position    int not null,
  kind        text not null default 'other' check (kind in ('fee', 'work', 'other')),
  description text not null,
  quantity    numeric(12, 3) not null default 1,
  unit_price  numeric(14, 2) not null,           -- with VAT
  vat_rate    numeric(5, 2) not null default 0,
  total       numeric(14, 2) not null,
  period      date,
  work_id     uuid references public.acc_office_work (id) on delete set null
);
create index if not exists acc_office_invoice_lines_idx on public.acc_office_invoice_lines (invoice_id, position);
alter table public.acc_office_invoice_lines enable row level security;
drop policy if exists acc_office_invoice_lines_own on public.acc_office_invoice_lines;
create policy acc_office_invoice_lines_own on public.acc_office_invoice_lines for select to authenticated
  using (exists (select 1 from public.acc_office_invoices i where i.id = invoice_id and i.office_id = public._office_id())
         and public._acc_role() = 'admin' and public.is_accountant());

-- The old invoices: one line each.
insert into public.acc_office_invoice_lines (invoice_id, position, kind, description, quantity, unit_price, vat_rate, total, period)
select i.id, 1, case when i.period is not null then 'fee' else 'other' end, i.description, 1, i.total, i.vat_rate, i.total, i.period
from public.acc_office_invoices i
where not exists (select 1 from public.acc_office_invoice_lines l where l.invoice_id = i.id);

/** Paid / status of an office invoice: from the payments of its document in the books (or, not posted, from 0023). */
create or replace function public._acc_office_inv_refresh(p_invoice uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  i public.acc_office_invoices;
  v_paid numeric;
begin
  select * into i from public.acc_office_invoices where id = p_invoice;
  if not found then
    return;
  end if;
  if i.doc_id is not null then
    select coalesce(sum(amount), 0) into v_paid from public.acc_payments where doc_id = i.doc_id;
  else
    select coalesce(sum(amount), 0) into v_paid from public.acc_office_payments where invoice_id = i.id;
  end if;
  update public.acc_office_invoices
     set paid = v_paid,
         status = case when status = 'cancelled' then 'cancelled' when v_paid >= total - 0.004 then 'paid' else 'open' end
   where id = i.id;
end $$;

/** A payment of a document in the office's books (by hand, from the bank statement) updates the office invoice. */
create or replace function public._acc_office_payment_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv uuid;
begin
  for v_inv in
    select i.id from public.acc_office_invoices i
    where i.doc_id is not null and i.doc_id in (case when tg_op <> 'DELETE' then new.doc_id end, case when tg_op <> 'INSERT' then old.doc_id end)
  loop
    perform public._acc_office_inv_refresh(v_inv);
  end loop;
  return null;
end $$;
revoke all on function public._acc_office_payment_sync() from public, anon, authenticated;
drop trigger if exists acc_payments_office on public.acc_payments;
create trigger acc_payments_office after insert or update or delete on public.acc_payments for each row execute function public._acc_office_payment_sync();

/** The document of an office invoice is changed only through the invoice (cancel there: a credit note follows). */
create or replace function public._acc_office_doc_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('acc.office_post', true) = 'on' then
    return coalesce(new, old);
  end if;
  if not exists (select 1 from public.acc_office_invoices i where i.doc_id = old.id and i.status <> 'cancelled') then
    return coalesce(new, old);
  end if;
  -- the whole company is being deleted
  if tg_op = 'DELETE' and not exists (select 1 from public.acc_clients where id = old.client_id) then
    return old;
  end if;
  if tg_op = 'DELETE' or new.total is distinct from old.total or new.doc_no is distinct from old.doc_no
     or new.doc_date is distinct from old.doc_date or new.partner_id is distinct from old.partner_id or new.kind is distinct from old.kind then
    raise exception 'Kjo faturë është lëshuar nga Kontabiliteti i zyrës → Faturimi; ndryshoje ose anuloje atje' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public._acc_office_doc_guard() from public, anon, authenticated;
drop trigger if exists acc_documents_office_guard on public.acc_documents;
create trigger acc_documents_office_guard before update or delete on public.acc_documents for each row execute function public._acc_office_doc_guard();

/** Posts an office invoice in the office's books: a sales document with its lines; payments of 0023 move with it. */
create or replace function public._acc_office_post(p_invoice uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  i public.acc_office_invoices;
  c public.acc_clients;
  v_company uuid;
  v_partner uuid;
  v_doc uuid;
  v_vat boolean;
  l record;
  g18 numeric := 0; g8 numeric := 0; g0 numeric := 0;
  ne numeric; nd numeric;
begin
  select * into i from public.acc_office_invoices where id = p_invoice for update;
  if not found or i.doc_id is not null or i.status = 'cancelled' then
    return i.doc_id;
  end if;
  v_company := public._acc_office_company(i.office_id);
  select vat_registered into v_vat from public.acc_clients where id = v_company;
  select * into c from public.acc_clients where id = i.client_id;
  if c.id is not null then
    v_partner := public._acc_office_partner(v_company, c.id);
  end if;
  for l in select * from public.acc_office_invoice_lines where invoice_id = i.id loop
    case l.vat_rate when 18 then g18 := g18 + l.total; when 8 then g8 := g8 + l.total; else g0 := g0 + l.total; end case;
  end loop;
  if g18 + g8 + g0 = 0 then
    g0 := i.total;      -- an old invoice without lines
    if i.vat_rate = 18 then g18 := g0; g0 := 0; elsif i.vat_rate = 8 then g8 := g0; g0 := 0; end if;
  end if;
  ne := round(g18 / 1.18, 2);
  nd := round(g8 / 1.08, 2);

  perform set_config('acc.office_post', 'on', true);
  insert into public.acc_documents (client_id, accountant_id, kind, doc_type, category, doc_date, due_date, doc_no, auto_number,
                                    partner_id, partner_name, partner_nui, partner_vat, partner_address, description, note, payment,
                                    export, net_e, vat_e, net_d, vat_d, amt_c, amt_a, vat_nd, discount_total, total, has_lines,
                                    seller_vat, created_by, updated_by)
  values (v_company, i.office_id, 'sale', 'invoice', 'services', i.issue_date, i.due_date, i.inv_no, false,
          v_partner, coalesce(c.name, i.client_name), coalesce(c.nui, i.client_nui), c.vat_number,
          nullif(concat_ws(', ', c.address, c.city), ''), left(i.description, 300), i.note, 'due',
          false, ne, g18 - ne, nd, g8 - nd, 0, g0, 0, 0, g18 + g8 + g0, true,
          v_vat, i.created_by, i.created_by)
  returning id into v_doc;
  insert into public.acc_document_lines (doc_id, position, description, unit, quantity, unit_price, discount_pct, vat_code, net)
  select v_doc, ln.position, left(ln.description, 300), 'shërbim', ln.quantity,
         round(ln.unit_price / (1 + ln.vat_rate / 100), 4), 0,
         case ln.vat_rate when 18 then 'E' when 8 then 'D' else 'A' end,
         round(ln.total / (1 + ln.vat_rate / 100), 2)
  from public.acc_office_invoice_lines ln where ln.invoice_id = i.id;
  update public.acc_office_invoices set doc_id = v_doc where id = i.id;
  -- payments recorded before (0023) move to the document
  insert into public.acc_payments (client_id, doc_id, pay_date, amount, method, note, created_by)
  select v_company, v_doc, x.pay_date, x.amount, x.method, x.note, x.created_by
  from public.acc_office_payments x where x.invoice_id = i.id;
  perform set_config('acc.office_post', 'off', true);
  perform public._acc_office_inv_refresh(i.id);
  return v_doc;
end $$;

/**
 * Issues one office invoice. p_lines = [{kind, description, quantity, unit_price (with VAT), vat_rate, period?, work_id?}].
 * A contract period (fee line with period) and a work are billed only once.
 */
create or replace function public._acc_office_issue(p_office uuid, p_client uuid, p_date date, p_due date, p_lines jsonb, p_note text, p_source text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.acc_clients;
  l jsonb;
  k int := 0;
  v_q numeric; v_price numeric; v_rate numeric; v_tot numeric;
  v_total numeric := 0; v_net numeric := 0;
  g18 numeric := 0; g8 numeric := 0; g0 numeric := 0;
  v_period date;
  v_first text;
  v_main_rate numeric;
  v_no text;
  v_id uuid;
  v_work uuid;
begin
  select * into c from public.acc_clients where id = p_client and accountant_id = p_office and not is_office;
  if not found then
    raise exception 'Klienti nuk u gjet' using errcode = 'P0002';
  end if;
  if p_date is null or p_date < date '2000-01-01' or p_date > public._local_date() + 366 then
    raise exception 'Data e faturës nuk është e saktë' using errcode = '22023';
  end if;
  if p_due is not null and p_due < p_date then
    raise exception 'Afati i pagesës nuk mund të jetë para datës së faturës' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Fatura nuk ka rreshta' using errcode = '22023';
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    k := k + 1;
    v_q := round(coalesce((l->>'quantity')::numeric, 1), 3);
    v_price := round(coalesce((l->>'unit_price')::numeric, 0), 2);
    v_rate := coalesce((l->>'vat_rate')::numeric, 0);
    if coalesce(trim(l->>'description'), '') = '' then
      raise exception 'Rreshti % nuk ka përshkrim', k using errcode = '22023';
    end if;
    if v_q <= 0 or v_price < 0 or v_rate not in (0, 8, 18) then
      raise exception 'Rreshti % nuk është i saktë (sasia, çmimi ose TVSH)', k using errcode = '22023';
    end if;
    v_tot := round(v_q * v_price, 2);
    v_total := v_total + v_tot;
    case v_rate when 18 then g18 := g18 + v_tot; when 8 then g8 := g8 + v_tot; else g0 := g0 + v_tot; end case;
    if l->>'kind' = 'fee' and nullif(l->>'period', '') is not null then
      v_period := date_trunc('month', (l->>'period')::date)::date;
    end if;
    v_first := coalesce(v_first, trim(l->>'description'));
  end loop;
  if v_total <= 0 then
    raise exception 'Shuma e faturës duhet të jetë më e madhe se 0' using errcode = '22023';
  end if;
  if v_period is not null and exists (select 1 from public.acc_office_invoices i where i.client_id = c.id and i.period = v_period and i.status <> 'cancelled') then
    raise exception 'Muaji % është faturuar tashmë për %', to_char(v_period, 'MM.YYYY'), c.name using errcode = '23505';
  end if;
  v_net := round(g18 / 1.18, 2) + round(g8 / 1.08, 2) + g0;
  v_main_rate := case when g18 >= greatest(g8, g0) and g18 > 0 then 18 when g8 >= g0 and g8 > 0 then 8 else 0 end;
  v_no := public._acc_office_inv_no(p_office, p_date);
  insert into public.acc_office_invoices (office_id, client_id, client_name, client_nui, inv_no, issue_date, due_date, period, description,
                                          vat_rate, net, vat, total, note, source, created_by)
  values (p_office, c.id, c.name, c.nui, v_no, p_date, p_due, v_period,
          left(v_first || case when k > 1 then ' + ' || (k - 1) || ' të tjera' else '' end, 300),
          v_main_rate, v_net, v_total - v_net, v_total, nullif(trim(left(coalesce(p_note, ''), 1000)), ''),
          coalesce(p_source, 'manual'), auth.uid())
  returning id into v_id;
  k := 0;
  for l in select * from jsonb_array_elements(p_lines) loop
    k := k + 1;
    v_work := nullif(l->>'work_id', '')::uuid;
    if v_work is not null then
      update public.acc_office_work set status = 'billed', invoice_id = v_id
       where id = v_work and client_id = c.id and status = 'approved' and invoice_id is null;
      if not found then
        raise exception 'Puna "%" nuk është e miratuar ose është faturuar tashmë', l->>'description' using errcode = '23505';
      end if;
    end if;
    insert into public.acc_office_invoice_lines (invoice_id, position, kind, description, quantity, unit_price, vat_rate, total, period, work_id)
    values (v_id, k, coalesce(nullif(l->>'kind', ''), 'other'), left(trim(l->>'description'), 300),
            round(coalesce((l->>'quantity')::numeric, 1), 3), round(coalesce((l->>'unit_price')::numeric, 0), 2),
            coalesce((l->>'vat_rate')::numeric, 0), round(round(coalesce((l->>'quantity')::numeric, 1), 3) * round(coalesce((l->>'unit_price')::numeric, 0), 2), 2),
            case when l->>'kind' = 'fee' then v_period end, v_work);
  end loop;
  perform public._acc_office_post(v_id);
  return jsonb_build_object('id', v_id, 'inv_no', v_no);
end $$;

-- An invoice by hand. p = {client_id, issue_date?, due_date?, description?, total?, vat_rate?, note?, lines?: [...]}
create or replace function public.acc_office_invoice_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  c public.acc_clients := public._own_client((p->>'client_id')::uuid);
  v_date date := coalesce(nullif(p->>'issue_date', '')::date, public._local_date());
  v_lines jsonb := p->'lines';
begin
  if jsonb_typeof(v_lines) is distinct from 'array' or jsonb_array_length(v_lines) = 0 then
    if coalesce(trim(p->>'description'), '') = '' then
      raise exception 'Shkruaj përshkrimin' using errcode = '22023';
    end if;
    v_lines := jsonb_build_array(jsonb_build_object(
      'kind', case when nullif(p->>'period', '') is not null then 'fee' else 'other' end, 'description', p->>'description', 'quantity', 1,
      'unit_price', coalesce((p->>'total')::numeric, 0), 'vat_rate', coalesce((p->>'vat_rate')::numeric, 0), 'period', p->>'period'));
  end if;
  return public._acc_office_issue(v_office, c.id, v_date, nullif(p->>'due_date', '')::date, v_lines, p->>'note',
                                  case when nullif(p->>'period', '') is not null then 'contract' else 'manual' end);
end $$;

-- Cancel: the work goes back to "approved", the contract month can be billed again, the books get a credit note.
create or replace function public.acc_office_invoice_cancel(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  i public.acc_office_invoices;
  d public.acc_documents;
  v_credit uuid;
  v_date date := public._local_date();
begin
  select * into i from public.acc_office_invoices where id = p_id and office_id = v_office and status = 'open' for update;
  if not found then
    raise exception 'Fatura nuk u gjet ose nuk është e hapur' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.acc_office_payments where invoice_id = i.id)
     or (i.doc_id is not null and exists (select 1 from public.acc_payments where doc_id = i.doc_id)) then
    raise exception 'Fatura ka pagesa – fshiji pagesat fillimisht' using errcode = '22023';
  end if;
  if i.doc_id is not null then
    select * into d from public.acc_documents where id = i.doc_id;
    insert into public.acc_documents (client_id, accountant_id, kind, doc_type, category, doc_date, due_date, doc_no, auto_number,
                                      partner_id, partner_name, partner_nui, partner_vat, partner_address, description, payment, ref_doc_id,
                                      export, net_e, vat_e, net_d, vat_d, amt_c, amt_a, vat_nd, discount_total, total, has_lines,
                                      seller_vat, created_by, updated_by)
    values (d.client_id, d.accountant_id, 'sale', 'credit_note', d.category, greatest(v_date, d.doc_date), null,
            public._acc_next_number(d.client_id, 'KR', extract(year from greatest(v_date, d.doc_date))::int), true,
            d.partner_id, d.partner_name, d.partner_nui, d.partner_vat, d.partner_address, left('Anulim i faturës ' || d.doc_no, 300), 'due', d.id,
            false, -d.net_e, -d.vat_e, -d.net_d, -d.vat_d, -d.amt_c, -d.amt_a, -d.vat_nd, 0, -d.total, false,
            d.seller_vat, auth.uid(), auth.uid())
    returning id into v_credit;
  end if;
  update public.acc_office_work set status = 'approved', invoice_id = null where invoice_id = i.id;
  update public.acc_office_invoices set status = 'cancelled', credit_doc_id = v_credit where id = i.id;
end $$;

-- p = {invoice_id, pay_date?, amount?, method?, note?}  (amount defaults to what is still open; partial payments too)
create or replace function public.acc_office_payment_add(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  i public.acc_office_invoices;
  v_amount numeric;
begin
  select * into i from public.acc_office_invoices where id = (p->>'invoice_id')::uuid and office_id = v_office for update;
  if not found or i.status = 'cancelled' then
    raise exception 'Fatura nuk u gjet' using errcode = 'P0002';
  end if;
  v_amount := round(coalesce(nullif(p->>'amount', '')::numeric, i.total - i.paid), 2);
  if v_amount <= 0 then
    raise exception 'Shuma duhet të jetë më e madhe se 0' using errcode = '22023';
  end if;
  if i.doc_id is null then
    perform public._acc_office_post(i.id);
    select * into i from public.acc_office_invoices where id = i.id;
  end if;
  if i.doc_id is not null then
    perform public.acc_save_payment(jsonb_build_object('doc_id', i.doc_id, 'amount', v_amount,
      'pay_date', coalesce(nullif(p->>'pay_date', '')::date, public._local_date()), 'method', coalesce(nullif(p->>'method', ''), 'bank'),
      'note', p->>'note'));
  else
    insert into public.acc_office_payments (invoice_id, pay_date, amount, method, note, created_by)
    values (i.id, coalesce(nullif(p->>'pay_date', '')::date, public._local_date()), v_amount, coalesce(p->>'method', 'bank'),
            nullif(trim(p->>'note'), ''), auth.uid());
    perform public._acc_office_inv_refresh(i.id);
  end if;
end $$;

create or replace function public.acc_office_payment_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  v_inv uuid;
begin
  if exists (select 1 from public.acc_payments x join public.acc_office_invoices i on i.doc_id = x.doc_id
             where x.id = p_id and i.office_id = v_office) then
    -- a payment from the bank statement goes back to "not matched"
    update public.acc_bank_lines set status = 'new', payment_id = null, doc_id = null where payment_id = p_id;
    delete from public.acc_payments where id = p_id;
    return;
  end if;
  delete from public.acc_office_payments x using public.acc_office_invoices i
  where x.id = p_id and i.id = x.invoice_id and i.office_id = v_office
  returning x.invoice_id into v_inv;
  if v_inv is null then
    raise exception 'Pagesa nuk u gjet' using errcode = 'P0002';
  end if;
  perform public._acc_office_inv_refresh(v_inv);
end $$;

/** Payments of an office invoice, from its document (or from 0023). */
create or replace function public._acc_office_inv_payments(p_invoice uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'pay_date', x.pay_date, 'amount', x.amount, 'method', x.method, 'note', x.note,
                                        'bank', exists (select 1 from public.acc_bank_lines b where b.payment_id = x.id)) order by x.pay_date)
    from public.acc_payments x join public.acc_office_invoices i on i.doc_id = x.doc_id where i.id = p_invoice
  ), (
    select jsonb_agg(jsonb_build_object('id', x.id, 'pay_date', x.pay_date, 'amount', x.amount, 'method', x.method, 'note', x.note, 'bank', false)
                     order by x.pay_date)
    from public.acc_office_payments x join public.acc_office_invoices i on i.id = x.invoice_id where i.id = p_invoice and i.doc_id is null
  ), '[]'::jsonb)
$$;

create or replace function public.acc_office_invoices_list(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
begin
  return coalesce((
    select jsonb_agg(to_jsonb(i) - 'office_id' || jsonb_build_object(
      'payments', public._acc_office_inv_payments(i.id),
      'doc_no', (select d.doc_no from public.acc_documents d where d.id = i.doc_id),
      'credit_no', (select d.doc_no from public.acc_documents d where d.id = i.credit_doc_id),
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('kind', l.kind, 'description', l.description, 'quantity', l.quantity,
                                                             'unit_price', l.unit_price, 'vat_rate', l.vat_rate, 'total', l.total, 'period', l.period)
                                          order by l.position), '[]'::jsonb)
                from public.acc_office_invoice_lines l where l.invoice_id = i.id)
    ) order by i.issue_date desc, i.inv_no desc)
    from public.acc_office_invoices i
    where i.office_id = v_office and i.issue_date between p_from and p_to
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- Work done: register, approve, bill
-- ---------------------------------------------------------------------
-- p = {id?, client_id, work_date, service, description?, quantity?, unit_price?, vat_rate?, billing}
create or replace function public.acc_office_work_save(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._require_accountant();
  c public.acc_clients := public._own_client((p->>'client_id')::uuid);
  v_admin boolean := public._acc_role() = 'admin';
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_billing text := coalesce(nullif(p->>'billing', ''), 'next');
  v_date date := coalesce(nullif(p->>'work_date', '')::date, public._local_date());
  w public.acc_office_work;
  v_status text;
begin
  if c.is_office then
    raise exception 'Puna regjistrohet për klientët e zyrës' using errcode = '22023';
  end if;
  if v_billing not in ('included', 'next', 'separate') then
    raise exception 'Mënyra e faturimit nuk njihet' using errcode = '22023';
  end if;
  if v_date < date '2000-01-01' or v_date > public._local_date() + 31 then
    raise exception 'Data e punës nuk është e saktë' using errcode = '22023';
  end if;
  if v_id is not null then
    select * into w from public.acc_office_work where id = v_id and office_id = v_office and public._acc_client_visible(client_id);
    if not found then
      raise exception 'Puna nuk u gjet' using errcode = 'P0002';
    end if;
    if w.status = 'billed' then
      raise exception 'Puna është faturuar; anulo faturën për ta ndryshuar' using errcode = '22023';
    end if;
    if w.status = 'approved' and not v_admin then
      raise exception 'Puna e miratuar ndryshohet nga administratori i zyrës' using errcode = '42501';
    end if;
  end if;
  v_status := case when v_billing = 'included' then 'done'
                   when v_admin and coalesce((p->>'approve')::boolean, w.status = 'approved') then 'approved'
                   else 'pending' end;
  if v_id is null then
    insert into public.acc_office_work (office_id, client_id, work_date, service, description, quantity, unit_price, vat_rate, billing, status,
                                        created_by, approved_by, approved_at)
    values (v_office, c.id, v_date, left(trim(p->>'service'), 200), nullif(trim(left(coalesce(p->>'description', ''), 1000)), ''),
            round(coalesce((p->>'quantity')::numeric, 1), 3), round(coalesce((p->>'unit_price')::numeric, 0), 2),
            coalesce((p->>'vat_rate')::numeric, 0), v_billing, v_status, auth.uid(),
            case when v_status = 'approved' then auth.uid() end, case when v_status = 'approved' then now() end)
    returning id into v_id;
  else
    update public.acc_office_work
       set client_id = c.id, work_date = v_date, service = left(trim(p->>'service'), 200),
           description = nullif(trim(left(coalesce(p->>'description', ''), 1000)), ''),
           quantity = round(coalesce((p->>'quantity')::numeric, 1), 3), unit_price = round(coalesce((p->>'unit_price')::numeric, 0), 2),
           vat_rate = coalesce((p->>'vat_rate')::numeric, 0), billing = v_billing, status = v_status,
           approved_by = case when v_status = 'approved' then coalesce(approved_by, auth.uid()) end,
           approved_at = case when v_status = 'approved' then coalesce(approved_at, now()) end
     where id = v_id;
  end if;
  if v_billing <> 'included' and round(coalesce((p->>'unit_price')::numeric, 0), 2) <= 0 then
    raise exception 'Shkruaj çmimin e punës që faturohet' using errcode = '22023';
  end if;
  return v_id;
end $$;

/** Approve (or send back) work billed apart: only the office administrator. */
create or replace function public.acc_office_work_approve(p_ids uuid[], p_approve boolean default true)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  v_n int;
begin
  update public.acc_office_work
     set status = case when p_approve then 'approved' else 'pending' end,
         approved_by = case when p_approve then auth.uid() end, approved_at = case when p_approve then now() end
   where id = any(p_ids) and office_id = v_office and status in ('pending', 'approved') and billing <> 'included';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.acc_office_work_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._require_accountant();
  w public.acc_office_work;
begin
  select * into w from public.acc_office_work where id = p_id and office_id = v_office and public._acc_client_visible(client_id);
  if not found then
    raise exception 'Puna nuk u gjet' using errcode = 'P0002';
  end if;
  if w.status = 'billed' then
    raise exception 'Puna është faturuar; anulo faturën fillimisht' using errcode = '22023';
  end if;
  if w.status = 'approved' and public._acc_role() <> 'admin' then
    raise exception 'Puna e miratuar fshihet nga administratori i zyrës' using errcode = '42501';
  end if;
  delete from public.acc_office_work where id = w.id;
end $$;

-- p_status: 'open' (not billed yet: pending + approved), 'all', or one status.
create or replace function public.acc_office_work_list(p_from date, p_to date, p_client uuid default null, p_status text default 'all')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._require_accountant();
begin
  return coalesce((
    select jsonb_agg(to_jsonb(w) - 'office_id' || jsonb_build_object(
      'client_name', c.name, 'total', round(w.quantity * w.unit_price, 2),
      'created_name', (select coalesce(a.full_name, a.email) from public.accountants a where a.user_id = w.created_by),
      'inv_no', (select i.inv_no from public.acc_office_invoices i where i.id = w.invoice_id)
    ) order by w.work_date desc, w.created_at desc)
    from public.acc_office_work w join public.acc_clients c on c.id = w.client_id
    where w.office_id = v_office and public._acc_client_visible(w.client_id)
      and (p_client is null or w.client_id = p_client)
      and (case when p_status = 'open' then w.status in ('pending', 'approved') and (w.work_date <= p_to)
                else w.work_date between p_from and p_to and (p_status = 'all' or w.status = p_status) end)
  ), '[]'::jsonb);
end $$;

/** Approved work billed apart: one invoice of its own (all the given works of one client). */
create or replace function public.acc_office_work_invoice(p_ids uuid[], p_date date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  v_client uuid;
  v_days int;
  v_date date := coalesce(p_date, public._local_date());
  v_lines jsonb;
begin
  select min(client_id::text)::uuid into v_client from public.acc_office_work where id = any(p_ids) and office_id = v_office;
  if v_client is null then
    raise exception 'Puna nuk u gjet' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.acc_office_work where id = any(p_ids) and (client_id <> v_client or status <> 'approved' or office_id <> v_office)) then
    raise exception 'Zgjidh punë të miratuara të një klienti' using errcode = '22023';
  end if;
  select coalesce(payment_days, 15) into v_days from public.acc_contracts where client_id = v_client;
  select jsonb_agg(jsonb_build_object('kind', 'work', 'description', w.service || coalesce(' – ' || w.description, ''), 'quantity', w.quantity,
                                      'unit_price', w.unit_price, 'vat_rate', w.vat_rate, 'work_id', w.id) order by w.work_date, w.created_at)
    into v_lines from public.acc_office_work w where w.id = any(p_ids);
  return public._acc_office_issue(v_office, v_client, v_date, v_date + coalesce(v_days, 15), v_lines, null, 'work');
end $$;

-- ---------------------------------------------------------------------
-- 5. Billing from the contracts
-- ---------------------------------------------------------------------
/** What would be billed for a month: per client the contract fee (period not billed, contract active) and approved work. */
create or replace function public._acc_office_billing(p_office uuid, p_month date)
returns table (client_id uuid, client_name text, bill_date date, payment_days int, fee numeric, vat_rate numeric, services text,
               billed_inv text, contract_status text, works jsonb, total numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with m as (select date_trunc('month', p_month)::date as m0, (date_trunc('month', p_month) + interval '1 month - 1 day')::date as m1),
  k as (
    select ct.client_id, ct.billing_day, ct.payment_days, ct.monthly_fee, ct.vat_rate, ct.services, ct.status,
           ct.status = 'active' and ct.monthly_fee > 0 and ct.start_date <= m.m1 and (ct.end_date is null or ct.end_date >= m.m0) as bills,
           (select i.inv_no from public.acc_office_invoices i where i.client_id = ct.client_id and i.period = m.m0 and i.status <> 'cancelled') as billed
    from public.acc_contracts ct, m where ct.office_id = p_office
  ),
  w as (
    select x.client_id, jsonb_agg(jsonb_build_object('id', x.id, 'work_date', x.work_date, 'service', x.service, 'description', x.description,
                                                    'quantity', x.quantity, 'unit_price', x.unit_price, 'vat_rate', x.vat_rate,
                                                    'total', round(x.quantity * x.unit_price, 2)) order by x.work_date) as works,
           sum(round(x.quantity * x.unit_price, 2)) as total
    from public.acc_office_work x, m
    where x.office_id = p_office and x.status = 'approved' and x.billing = 'next' and x.work_date <= m.m1
    group by x.client_id
  )
  select c.id, c.name,
         (select m.m0 + (coalesce(k.billing_day, 1) - 1) from m),
         coalesce(k.payment_days, 15),
         case when k.bills and k.billed is null then k.monthly_fee else 0 end,
         coalesce(k.vat_rate, 0), k.services, k.billed, k.status,
         coalesce(w.works, '[]'::jsonb),
         (case when k.bills and k.billed is null then k.monthly_fee else 0 end) + coalesce(w.total, 0)
  from public.acc_clients c
  left join k on k.client_id = c.id
  left join w on w.client_id = c.id
  where c.accountant_id = p_office and not c.is_office and c.active
    and ((k.bills and k.billed is null) or w.client_id is not null or k.billed is not null)
  order by c.name
$$;

create or replace function public.acc_office_billing_preview(p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
begin
  return coalesce((select jsonb_agg(to_jsonb(b) || jsonb_build_object('due', b.bill_date <= public._local_date()))
                   from public._acc_office_billing(v_office, p_month) b), '[]'::jsonb);
end $$;

/** Issues the invoices of a month for the given clients (all when null; p_only_due: only those whose billing date came). */
create or replace function public._acc_office_bill(p_office uuid, p_month date, p_clients uuid[], p_only_due boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b record;
  v_month date := date_trunc('month', p_month)::date;
  v_today date := public._local_date();
  v_date date;
  v_lines jsonb;
  r jsonb;
  v_done jsonb := '[]'::jsonb;
  v_skip jsonb := '[]'::jsonb;
begin
  for b in select * from public._acc_office_billing(p_office, v_month) x
           where x.total > 0 and (p_clients is null or x.client_id = any(p_clients)) and (not p_only_due or x.bill_date <= v_today)
  loop
    v_date := least(b.bill_date, v_today);
    v_lines := '[]'::jsonb;
    if b.fee > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('kind', 'fee',
        'description', coalesce(nullif(b.services, ''), 'Shërbime të kontabilitetit') || ' – ' || to_char(v_month, 'MM.YYYY'),
        'quantity', 1, 'unit_price', b.fee, 'vat_rate', b.vat_rate, 'period', v_month));
    end if;
    select v_lines || coalesce(jsonb_agg(jsonb_build_object('kind', 'work',
             'description', (x->>'service') || coalesce(' – ' || (x->>'description'), ''), 'quantity', (x->>'quantity')::numeric,
             'unit_price', (x->>'unit_price')::numeric, 'vat_rate', (x->>'vat_rate')::numeric, 'work_id', x->>'id')), '[]'::jsonb)
      into v_lines from jsonb_array_elements(b.works) x;
    begin
      r := public._acc_office_issue(p_office, b.client_id, v_date, v_date + b.payment_days, v_lines, null, case when b.fee > 0 then 'contract' else 'work' end);
      v_done := v_done || jsonb_build_array(r || jsonb_build_object('client_name', b.client_name));
    exception when others then
      v_skip := v_skip || jsonb_build_array(jsonb_build_object('client_name', b.client_name, 'reason', sqlerrm));
    end;
  end loop;
  return jsonb_build_object('issued', jsonb_array_length(v_done), 'invoices', v_done, 'skipped', v_skip);
end $$;

create or replace function public.acc_office_billing_issue(p_month date, p_clients uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public._acc_office_bill(public._acc_require_admin(), p_month, p_clients, false);
end $$;

-- The button of 0023 ("Fatura mujore nga kontratat") issues the same way.
create or replace function public.acc_office_bill_month(p_month date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
begin
  return (public._acc_office_bill(public._acc_require_admin(), p_month, null, false)->>'issued')::int;
end $$;

-- ---------------------------------------------------------------------
-- 6. Periodic expenses of the office
-- ---------------------------------------------------------------------
create table if not exists public.acc_office_expenses (
  id           uuid primary key default gen_random_uuid(),
  office_id    uuid not null references public.accountants (user_id) on delete cascade,
  supplier     text not null check (length(trim(supplier)) between 1 and 200),
  supplier_nui text,
  description  text not null check (length(trim(description)) between 1 and 300),
  category     text not null default 'operating',
  amount       numeric(14, 2) not null check (amount > 0),                  -- with VAT
  vat_rate     numeric(5, 2) not null default 0 check (vat_rate in (0, 8, 18)),
  day          int not null default 1 check (day between 1 and 28),
  start_date   date not null,
  end_date     date,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
create index if not exists acc_office_expenses_idx on public.acc_office_expenses (office_id);
alter table public.acc_office_expenses enable row level security;
drop policy if exists acc_office_expenses_own on public.acc_office_expenses;
create policy acc_office_expenses_own on public.acc_office_expenses for select to authenticated
  using (office_id = public._office_id() and public._acc_role() = 'admin' and public.is_accountant());

create or replace function public.acc_office_expense_save(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_cat text := coalesce(nullif(p->>'category', ''), 'operating');
begin
  if v_cat not in ('goods', 'services', 'assets', 'rent', 'utilities', 'wages', 'contributions', 'taxes', 'telecom', 'transport', 'maintenance',
                   'marketing', 'bank', 'fuel', 'vehicles', 'admin', 'operating', 'travel', 'representation', 'other') then
    v_cat := 'operating';
  end if;
  if v_id is null then
    insert into public.acc_office_expenses (office_id, supplier, supplier_nui, description, category, amount, vat_rate, day, start_date, end_date, active)
    values (v_office, trim(p->>'supplier'), nullif(regexp_replace(coalesce(p->>'supplier_nui', ''), '\s', '', 'g'), ''), trim(p->>'description'), v_cat,
            round((p->>'amount')::numeric, 2), coalesce((p->>'vat_rate')::numeric, 0), coalesce((p->>'day')::int, 1),
            coalesce(nullif(p->>'start_date', '')::date, date_trunc('month', public._local_date())::date), nullif(p->>'end_date', '')::date,
            coalesce((p->>'active')::boolean, true))
    returning id into v_id;
  else
    update public.acc_office_expenses
       set supplier = trim(p->>'supplier'), supplier_nui = nullif(regexp_replace(coalesce(p->>'supplier_nui', ''), '\s', '', 'g'), ''),
           description = trim(p->>'description'), category = v_cat, amount = round((p->>'amount')::numeric, 2),
           vat_rate = coalesce((p->>'vat_rate')::numeric, 0), day = coalesce((p->>'day')::int, 1),
           start_date = coalesce(nullif(p->>'start_date', '')::date, start_date), end_date = nullif(p->>'end_date', '')::date,
           active = coalesce((p->>'active')::boolean, true)
     where id = v_id and office_id = v_office;
    if not found then
      raise exception 'Shpenzimi nuk u gjet' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.acc_office_expense_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.acc_office_expenses where id = p_id and office_id = public._acc_require_admin();
end $$;

create or replace function public.acc_office_expenses_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  v_company uuid;
begin
  select id into v_company from public.acc_clients where accountant_id = v_office and is_office;
  return coalesce((
    select jsonb_agg(to_jsonb(e) - 'office_id' || jsonb_build_object(
      'last_doc', (select max(d.doc_date) from public.acc_documents d where d.client_id = v_company and d.billing_key like 'exp:' || e.id || ':%')
    ) order by e.active desc, e.supplier)
    from public.acc_office_expenses e where e.office_id = v_office
  ), '[]'::jsonb);
end $$;

/** Purchase documents of the periodic expenses for a month (once per expense and month: billing_key). */
create or replace function public._acc_office_expenses_post(p_office uuid, p_month date, p_only_due boolean)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid := public._acc_office_company(p_office);
  v_vat boolean;
  v_month date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  e public.acc_office_expenses;
  v_key text;
  v_date date;
  v_partner uuid;
  v_doc uuid;
  ne numeric; nd numeric; ve numeric; vd numeric; aa numeric; vnd numeric;
  v_n int := 0;
begin
  select vat_registered into v_vat from public.acc_clients where id = v_company;
  for e in select * from public.acc_office_expenses x
           where x.office_id = p_office and x.active and x.start_date <= v_end and (x.end_date is null or x.end_date >= v_month)
  loop
    v_key := 'exp:' || e.id || ':' || to_char(v_month, 'YYYY-MM');
    v_date := v_month + (e.day - 1);
    continue when p_only_due and v_date > public._local_date();
    continue when exists (select 1 from public.acc_documents where client_id = v_company and billing_key = v_key);
    continue when public._acc_month_locked(v_company, v_date);
    select id into v_partner from public.acc_partners
     where client_id = v_company and ((e.supplier_nui is not null and nui = e.supplier_nui) or lower(trim(name)) = lower(trim(e.supplier)))
     order by (e.supplier_nui is not null and nui = e.supplier_nui) desc limit 1;
    if v_partner is null then
      insert into public.acc_partners (client_id, accountant_id, role, name, nui)
      values (v_company, p_office, 'supplier', e.supplier, e.supplier_nui) returning id into v_partner;
    end if;
    ne := 0; nd := 0; ve := 0; vd := 0; aa := 0; vnd := 0;
    if e.vat_rate = 18 then ne := round(e.amount / 1.18, 2); ve := e.amount - ne;
    elsif e.vat_rate = 8 then nd := round(e.amount / 1.08, 2); vd := e.amount - nd;
    else aa := e.amount; end if;
    if not v_vat then      -- an office outside VAT does not deduct the VAT: it is a cost
      vnd := ve + vd; ve := 0; vd := 0;
    end if;
    insert into public.acc_documents (client_id, accountant_id, kind, doc_type, category, doc_date, due_date, doc_no, auto_number,
                                      partner_id, partner_name, partner_nui, description, payment, export,
                                      net_e, vat_e, net_d, vat_d, amt_c, amt_a, vat_nd, discount_total, total, has_lines, billing_key,
                                      created_by, updated_by)
    values (v_company, p_office, 'purchase', 'invoice', e.category, v_date, v_date, public._acc_next_number(v_company, 'SHP', extract(year from v_date)::int), true,
            v_partner, e.supplier, e.supplier_nui, left(e.description || ' – ' || to_char(v_month, 'MM.YYYY'), 300), 'due', false,
            ne, ve, nd, vd, 0, aa, vnd, 0, e.amount, false, v_key, auth.uid(), auth.uid())
    returning id into v_doc;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function public.acc_office_expenses_post(p_month date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public._acc_office_expenses_post(public._acc_require_admin(), p_month, false);
end $$;

-- ---------------------------------------------------------------------
-- Bank statement of the office: clear matches are made, the others wait for review
-- ---------------------------------------------------------------------
create or replace function public._acc_office_bank_match(p_office uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  l record;
  v_doc uuid;
  v_n int := 0;
  v_review int := 0;
begin
  select id into v_company from public.acc_clients where accountant_id = p_office and is_office;
  if v_company is null then
    return jsonb_build_object('matched', 0, 'review', 0);
  end if;
  for l in select * from public.acc_bank_lines where client_id = v_company and status = 'new' and amount > 0 order by line_date loop
    -- one open invoice whose number is in the text, or the only one of this amount from this customer
    select x.id into v_doc from (
      select d.id,
             (case when abs(bl.open - l.amount) < 0.01 then 2 else 0 end)
             + (case when length(d.doc_no) >= 3 and concat_ws(' ', l.description, l.reference) ilike '%' || d.doc_no || '%' then 3 else 0 end)
             + (case when d.partner_name is not null and length(d.partner_name) >= 4
                          and concat_ws(' ', l.counterparty, l.description) ilike '%' || split_part(d.partner_name, ' ', 1) || '%' then 1 else 0 end) as score,
             bl.open
      from public.acc_documents d join public.acc_doc_balances bl on bl.id = d.id
      where d.client_id = v_company and d.kind = 'sale' and d.doc_type <> 'credit_note' and bl.open >= 0.01
    ) x
    where x.score >= 3 and l.amount <= x.open + 0.01
      and (select count(*) from (
             select 1 from public.acc_documents d2 join public.acc_doc_balances b2 on b2.id = d2.id
             where d2.client_id = v_company and d2.kind = 'sale' and d2.doc_type <> 'credit_note' and b2.open >= 0.01
               and ((case when abs(b2.open - l.amount) < 0.01 then 2 else 0 end)
                    + (case when length(d2.doc_no) >= 3 and concat_ws(' ', l.description, l.reference) ilike '%' || d2.doc_no || '%' then 3 else 0 end)
                    + (case when d2.partner_name is not null and length(d2.partner_name) >= 4
                                 and concat_ws(' ', l.counterparty, l.description) ilike '%' || split_part(d2.partner_name, ' ', 1) || '%' then 1 else 0 end)) >= 3
           ) t) = 1;
    if v_doc is not null then
      begin
        perform public.acc_match_bank_line(l.id, v_doc);
        v_n := v_n + 1;
      exception when others then
        v_review := v_review + 1;
      end;
    else
      v_review := v_review + 1;
    end if;
    v_doc := null;
  end loop;
  return jsonb_build_object('matched', v_n, 'review', v_review);
end $$;

create or replace function public.acc_office_bank_match()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public._acc_office_bank_match(public._acc_require_admin());
end $$;

-- ---------------------------------------------------------------------
-- Opening the module: the office's company, old invoices posted, automatic billing and periodic expenses when due,
-- clear bank matches.
-- ---------------------------------------------------------------------
create or replace function public.acc_office_sync()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  o public.accountants;
  v_company uuid := public._acc_office_company(v_office);
  v_inv uuid;
  v_posted int := 0;
  v_billed int := 0;
  v_exp int := 0;
  v_month date := date_trunc('month', public._local_date())::date;
  m date;
  r jsonb;
  v_skip jsonb := '[]'::jsonb;
begin
  for v_inv in select id from public.acc_office_invoices where office_id = v_office and doc_id is null and status <> 'cancelled' order by issue_date loop
    begin
      perform public._acc_office_post(v_inv);
      v_posted := v_posted + 1;
    exception when others then
      null;   -- e.g. a closed month: stays outside the books, shown as not posted
    end;
  end loop;
  select * into o from public.accountants where user_id = v_office;
  foreach m in array array[(v_month - interval '1 month')::date, v_month] loop
    if o.office_auto_billing and m >= date_trunc('month', coalesce(o.office_auto_billing_since, v_month))::date then
      r := public._acc_office_bill(v_office, m, null, true);
      v_billed := v_billed + (r->>'issued')::int;
      v_skip := v_skip || (r->'skipped');
    end if;
    -- periodic expenses: from the month each was added
    v_exp := v_exp + public._acc_office_expenses_post(v_office, m, true);
  end loop;
  r := public._acc_office_bank_match(v_office);
  return jsonb_build_object('company_id', v_company, 'posted', v_posted, 'billed', v_billed, 'skipped', v_skip, 'expenses', v_exp,
                            'matched', (r->>'matched')::int, 'review', (r->>'review')::int);
end $$;

create or replace function public.acc_office_settings_save(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
begin
  update public.accountants
     set office_auto_billing = coalesce((p->>'auto_billing')::boolean, office_auto_billing),
         office_auto_billing_since = case when coalesce((p->>'auto_billing')::boolean, office_auto_billing) and not office_auto_billing
                                          then public._local_date() else office_auto_billing_since end
   where user_id = v_office;
end $$;

create or replace function public.acc_office_profile()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._require_accountant();
  o public.accountants;
begin
  select * into o from public.accountants where user_id = v_office;
  return jsonb_build_object('office_name', o.office_name, 'nui', o.office_nui, 'vat_no', o.office_vat_no, 'address', o.office_address,
                            'city', o.office_city, 'email', o.office_email, 'phone', o.office_phone, 'bank', o.office_bank, 'iban', o.office_iban,
                            'logo', o.office_logo, 'auto_billing', o.office_auto_billing,
                            'company_id', (select id from public.acc_clients where accountant_id = v_office and is_office));
end $$;

/** The office profile also updates the office's company (its seller details on the invoices). */
create or replace function public._acc_office_profile_company()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.acc_clients
     set name = coalesce(nullif(trim(new.office_name), ''), name), nui = new.office_nui, vat_number = new.office_vat_no,
         vat_registered = new.office_vat_no is not null, address = new.office_address, city = new.office_city,
         phone = new.office_phone, email = new.office_email, bank_name = new.office_bank, iban = new.office_iban, updated_at = now()
   where accountant_id = new.user_id and is_office;
  return null;
end $$;
revoke all on function public._acc_office_profile_company() from public, anon, authenticated;
drop trigger if exists accountants_office_company on public.accountants;
create trigger accountants_office_company after update of office_name, office_nui, office_vat_no, office_address, office_city, office_phone,
  office_email, office_bank, office_iban on public.accountants for each row execute function public._acc_office_profile_company();

-- ---------------------------------------------------------------------
-- 7. The month at a glance
-- ---------------------------------------------------------------------
create or replace function public.acc_office_overview(p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  v_company uuid;
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_today date := public._local_date();
begin
  select id into v_company from public.acc_clients where accountant_id = v_office and is_office;
  return jsonb_build_object(
    'company_id', v_company,
    'billed', coalesce((select sum(d.total) from public.acc_documents d where d.client_id = v_company and d.kind = 'sale' and d.doc_date between v_from and v_to), 0),
    'invoices', (select count(*) from public.acc_documents d where d.client_id = v_company and d.kind = 'sale' and d.doc_type = 'invoice' and d.doc_date between v_from and v_to),
    'collected', coalesce((select sum(x.amount) from public.acc_payments x join public.acc_documents d on d.id = x.doc_id
                           where d.client_id = v_company and d.kind = 'sale' and x.pay_date between v_from and v_to), 0),
    'to_collect', coalesce((select sum(b.open) from public.acc_doc_balances b where b.client_id = v_company and b.kind = 'sale' and b.open > 0.004), 0),
    'overdue', coalesce((select sum(b.open) from public.acc_doc_balances b where b.client_id = v_company and b.kind = 'sale' and b.open > 0.004 and b.due_date < v_today), 0),
    'expenses', coalesce((select sum(d.total) from public.acc_documents d where d.client_id = v_company and d.kind = 'purchase' and d.doc_date between v_from and v_to), 0),
    'expenses_open', coalesce((select sum(b.open) from public.acc_doc_balances b where b.client_id = v_company and b.kind = 'purchase' and b.open > 0.004), 0),
    'auto_billing', (select office_auto_billing from public.accountants where user_id = v_office),
    'to_bill', coalesce((select jsonb_agg(jsonb_build_object('client_id', b.client_id, 'client_name', b.client_name, 'fee', b.fee, 'total', b.total,
                                                            'bill_date', b.bill_date, 'works', jsonb_array_length(b.works)))
                         from public._acc_office_billing(v_office, v_from) b where b.total > 0), '[]'::jsonb),
    'work_waiting', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'client_id', w.client_id, 'client_name', c.name, 'work_date', w.work_date,
                                                                 'service', w.service, 'status', w.status, 'billing', w.billing,
                                                                 'total', round(w.quantity * w.unit_price, 2)) order by w.work_date)
                              from public.acc_office_work w join public.acc_clients c on c.id = w.client_id
                              where w.office_id = v_office and w.status in ('pending', 'approved') and w.work_date <= v_to), '[]'::jsonb),
    'debtors', coalesce((select jsonb_agg(t order by (t->>'open')::numeric desc) from (
                           select jsonb_build_object('partner_id', b.partner_id, 'name', max(d.partner_name), 'open', sum(b.open),
                                                     'overdue', sum(b.open) filter (where b.due_date < v_today)) as t
                           from public.acc_doc_balances b join public.acc_documents d on d.id = b.id
                           where b.client_id = v_company and b.kind = 'sale' and b.open > 0.004
                           group by b.partner_id order by sum(b.open) desc limit 10) s), '[]'::jsonb),
    'bank_review', (select count(*) from public.acc_bank_lines l where l.client_id = v_company and l.status = 'new'),
    'not_posted', (select count(*) from public.acc_office_invoices i where i.office_id = v_office and i.doc_id is null and i.status <> 'cancelled')
  );
end $$;

-- The client's page (Kontrata, detyrat…): the contract with its services.
create or replace function public.acc_client_contract(p_client uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.acc_clients := public._own_client(p_client);
begin
  if public._acc_role() <> 'admin' then return null; end if;
  return jsonb_build_object(
    'contract', (select public._acc_contract_json(k.id) from public.acc_contracts k where k.client_id = c.id),
    'open', coalesce((select sum(i.total - i.paid) from public.acc_office_invoices i where i.client_id = c.id and i.status = 'open'), 0),
    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'inv_no', i.inv_no, 'issue_date', i.issue_date, 'due_date', i.due_date,
                                                              'total', i.total, 'paid', i.paid, 'status', i.status, 'description', i.description)
                                           order by i.issue_date desc), '[]'::jsonb)
                 from (select * from public.acc_office_invoices where client_id = c.id order by issue_date desc limit 12) i));
end $$;

-- ---------------------------------------------------------------------
-- The existing invoices and payments go into the office's books now.
-- ---------------------------------------------------------------------
do $$
declare
  v_inv uuid;
begin
  for v_inv in select id from public.acc_office_invoices where doc_id is null and status <> 'cancelled' order by issue_date loop
    begin
      perform public._acc_office_post(v_inv);
    exception when others then
      raise notice 'Fatura % nuk u kalua në libra: %', v_inv, sqlerrm;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Rights
-- ---------------------------------------------------------------------
revoke all on function public._acc_office_company(uuid), public._acc_office_partner(uuid, uuid), public._acc_contract_json(uuid),
  public._acc_office_post(uuid), public._acc_office_issue(uuid, uuid, date, date, jsonb, text, text), public._acc_office_inv_payments(uuid),
  public._acc_office_billing(uuid, date), public._acc_office_bill(uuid, date, uuid[], boolean), public._acc_office_expenses_post(uuid, date, boolean),
  public._acc_office_bank_match(uuid), public._acc_office_inv_refresh(uuid) from public, anon, authenticated;
revoke all on function public.acc_contract_status(uuid, text), public.acc_office_work_save(jsonb), public.acc_office_work_approve(uuid[], boolean),
  public.acc_office_work_delete(uuid), public.acc_office_work_list(date, date, uuid, text), public.acc_office_work_invoice(uuid[], date),
  public.acc_office_billing_preview(date), public.acc_office_billing_issue(date, uuid[]), public.acc_office_expense_save(jsonb),
  public.acc_office_expense_delete(uuid), public.acc_office_expenses_list(), public.acc_office_expenses_post(date), public.acc_office_bank_match(),
  public.acc_office_sync(), public.acc_office_settings_save(jsonb), public.acc_office_overview(date) from public, anon;
grant execute on function public.acc_contract_status(uuid, text), public.acc_office_work_save(jsonb), public.acc_office_work_approve(uuid[], boolean),
  public.acc_office_work_delete(uuid), public.acc_office_work_list(date, date, uuid, text), public.acc_office_work_invoice(uuid[], date),
  public.acc_office_billing_preview(date), public.acc_office_billing_issue(date, uuid[]), public.acc_office_expense_save(jsonb),
  public.acc_office_expense_delete(uuid), public.acc_office_expenses_list(), public.acc_office_expenses_post(date), public.acc_office_bank_match(),
  public.acc_office_sync(), public.acc_office_settings_save(jsonb), public.acc_office_overview(date) to authenticated;
