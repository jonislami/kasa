-- 0060 – KontoSef Kontabilist:
--   1. "Dokumentet e kompanisë" (acc_company_docs): the company's own documents – vehicle registrations, contracts,
--      business certificates, insurance policies… – with a name, a category, a reference (plate, policy no.),
--      issue and expiry dates. The files are in the storage bucket acc-files under the client's folder.
--   2. The bank account a sales invoice is to be paid into (acc_documents.pay_account_id, one of the company's bank
--      accounts in acc_money_accounts); mass billing takes the company's first bank account.
-- The client app works before this migration too (the new parts say the migration is missing).

-- ---------------------------------------------------------------------
-- 1. Company documents
-- ---------------------------------------------------------------------
create table if not exists public.acc_company_docs (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references public.acc_clients (id) on delete cascade,
  accountant_id uuid not null references public.accountants (user_id) on delete cascade,
  name          text not null check (length(trim(name)) > 0 and length(name) <= 200),
  category      text not null default 'other'
                check (category in ('vehicle', 'contract', 'certificate', 'insurance', 'license', 'property', 'bank', 'employee', 'other')),
  reference     text check (reference is null or length(reference) <= 100),
  issued_on     date,
  expires_on    date,
  note          text check (note is null or length(note) <= 1000),
  path          text not null,
  file_name     text not null,
  mime          text,
  size_bytes    bigint,
  created_at    timestamptz not null default now(),
  created_by    uuid,
  updated_at    timestamptz not null default now()
);
create index if not exists acc_company_docs_client_idx on public.acc_company_docs (client_id, category, name);
create index if not exists acc_company_docs_expiry_idx on public.acc_company_docs (client_id, expires_on) where expires_on is not null;
alter table public.acc_company_docs enable row level security;
drop policy if exists acc_company_docs_own on public.acc_company_docs;
create policy acc_company_docs_own on public.acc_company_docs for select to authenticated using (public._acc_client_visible(client_id));
revoke insert, update, delete on public.acc_company_docs from anon, authenticated;

/** A new document (with its uploaded file: path, file_name, mime, size_bytes) or new details of one (id). */
create or replace function public.acc_company_doc_save(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_old public.acc_company_docs;
  c public.acc_clients;
  v_name text := nullif(trim(coalesce(p->>'name', '')), '');
  v_cat text := coalesce(nullif(p->>'category', ''), 'other');
begin
  if v_id is not null then
    select * into v_old from public.acc_company_docs where id = v_id;
    if not found then
      raise exception 'Dokumenti nuk u gjet' using errcode = 'P0002';
    end if;
    c := public._own_client(v_old.client_id);
  else
    c := public._own_client((p->>'client_id')::uuid);
    if nullif(p->>'path', '') is null or split_part(p->>'path', '/', 1) <> c.id::text then
      raise exception 'Skedari nuk është në dosjen e kompanisë' using errcode = '22023';
    end if;
  end if;
  if v_name is null then
    raise exception 'Shkruaj emrin e dokumentit' using errcode = '22023';
  end if;
  if nullif(p->>'expires_on', '') is not null and nullif(p->>'issued_on', '') is not null and (p->>'expires_on')::date < (p->>'issued_on')::date then
    raise exception 'Data e skadimit nuk mund të jetë para datës së lëshimit' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.acc_company_docs (client_id, accountant_id, name, category, reference, issued_on, expires_on, note, path, file_name, mime, size_bytes, created_by)
    values (c.id, c.accountant_id, left(v_name, 200), v_cat, nullif(left(trim(coalesce(p->>'reference', '')), 100), ''),
            nullif(p->>'issued_on', '')::date, nullif(p->>'expires_on', '')::date, nullif(left(trim(coalesce(p->>'note', '')), 1000), ''),
            p->>'path', left(coalesce(nullif(p->>'file_name', ''), 'dokument'), 200), nullif(p->>'mime', ''), nullif(p->>'size_bytes', '')::bigint, auth.uid())
    returning id into v_id;
  else
    update public.acc_company_docs set
      name = left(v_name, 200), category = v_cat,
      reference = nullif(left(trim(coalesce(p->>'reference', '')), 100), ''),
      issued_on = nullif(p->>'issued_on', '')::date, expires_on = nullif(p->>'expires_on', '')::date,
      note = nullif(left(trim(coalesce(p->>'note', '')), 1000), ''), updated_at = now()
    where id = v_id;
  end if;
  return v_id;
end $$;
revoke all on function public.acc_company_doc_save(jsonb) from public, anon;
grant execute on function public.acc_company_doc_save(jsonb) to authenticated;

/** Removes a document; returns the file path, which the app then removes from storage. */
create or replace function public.acc_company_doc_delete(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.acc_company_docs;
begin
  select * into d from public.acc_company_docs where id = p_id;
  if not found then
    raise exception 'Dokumenti nuk u gjet' using errcode = 'P0002';
  end if;
  perform public._own_client(d.client_id);
  if coalesce(public._acc_role(), '') = 'assistant' then
    raise exception 'Dokumentin e fshin administratori ose kontabilisti' using errcode = '42501';
  end if;
  delete from public.acc_company_docs where id = p_id;
  return d.path;
end $$;
revoke all on function public.acc_company_doc_delete(uuid) from public, anon;
grant execute on function public.acc_company_doc_delete(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 2. The bank account of a sales invoice
-- ---------------------------------------------------------------------
alter table public.acc_documents add column if not exists pay_account_id uuid references public.acc_money_accounts (id) on delete set null;

/** Sets (or clears, null) the bank account the customer is to pay into. */
create or replace function public.acc_set_doc_account(p_doc uuid, p_account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.acc_documents;
begin
  select * into d from public.acc_documents where id = p_doc;
  if not found then
    raise exception 'Dokumenti nuk u gjet' using errcode = 'P0002';
  end if;
  perform public._own_client(d.client_id);
  if p_account is not null and not exists (
    select 1 from public.acc_money_accounts a where a.id = p_account and a.client_id = d.client_id and a.kind = 'bank'
  ) then
    raise exception 'Llogaria bankare nuk është e kësaj kompanie' using errcode = '22023';
  end if;
  update public.acc_documents set pay_account_id = p_account where id = p_doc;
end $$;
revoke all on function public.acc_set_doc_account(uuid, uuid) from public, anon;
grant execute on function public.acc_set_doc_account(uuid, uuid) to authenticated;

-- mass billing (0059): the invoices take the company's first active bank account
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
  v_bank uuid := (select a.id from public.acc_money_accounts a where a.client_id = c.id and a.kind = 'bank' and a.active order by a.created_at limit 1);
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
      update public.acc_documents set billing_key = v_key, pay_account_id = v_bank where id = (r->>'id')::uuid;
      created := created || jsonb_build_object('partner_id', v_pid, 'name', v_p.name, 'doc_id', r->>'id', 'doc_no', r->>'doc_no');
    exception when others then
      failed := failed || jsonb_build_object('partner_id', v_pid, 'name', v_p.name, 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('key', v_key, 'month', v_month, 'created', created, 'skipped', skipped, 'failed', failed);
end $$;
revoke all on function public.acc_bill_recurring(uuid, date, uuid[], date, int) from public, anon;
grant execute on function public.acc_bill_recurring(uuid, date, uuid[], date, int) to authenticated;
