-- =====================================================================
-- 0065 – KontoSef Kontabilist: departments, roles and permissions of the team members.
--   For a company that keeps its books in-house with the duties split: Zyra e financave, Arkëtarët, Burimet
--   njerëzore, Shitja. The office admin gives each member one or more departments (they fill the permissions) and
--   adds or removes single permissions; permissions are per action (e.g. view / issue / correct an invoice; prepare /
--   file at ATK / pay a tax).
--   * acc_permissions: the catalog (key, area, label). acc_member_perms: departments + permissions of a member.
--     No row = full access as before (older accounts keep working until the admin sets their permissions);
--     the office admin always has everything.
--   * Writes: a BEFORE trigger on every table of the books (_acc_perm_guard) checks the permission of the action,
--     whatever RPC writes – the same way the assistant guard of 0022 works (which steps aside for members with
--     permissions).
--   * Reads: RLS of the sensitive tables + a check at the start of the read RPCs of each module (acc_perm_rpc;
--     _acc_apply_rpc_perms() puts it back – call it at the end of any later migration that recreates one of them).
--   * History: acc_activity (who, when, what) now also for leaves, attendance, dossier files, company documents,
--     vehicles, cash accounts, WR, e-mailed invoices and permission changes.
--   * Cash: every cash movement has a reason and the responsible person (inkasanti / who takes the money);
--     the cash book shows them with who registered the movement.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Catalog and member permissions
-- ---------------------------------------------------------------------
create table if not exists public.acc_permissions (
  key   text primary key,
  area  text not null,
  label text not null,
  sort  int not null default 0
);
alter table public.acc_permissions enable row level security;
drop policy if exists acc_permissions_read on public.acc_permissions;
create policy acc_permissions_read on public.acc_permissions for select to authenticated using (true);
revoke insert, update, delete on public.acc_permissions from anon, authenticated;
grant select on public.acc_permissions to authenticated;

insert into public.acc_permissions (key, area, label, sort) values
  ('partners.view',   'Financat', 'Shiko klientët dhe furnitorët', 10),
  ('partners.edit',   'Financat', 'Regjistro dhe ndrysho klientët dhe furnitorët', 11),
  ('sales.view',      'Financat', 'Shiko faturat e shitjes', 20),
  ('sales.issue',     'Financat', 'Lësho fatura shitjeje dhe proforma', 21),
  ('sales.correct',   'Financat', 'Korrigjo, anulo ose fshi faturat e shitjes', 22),
  ('purchases.view',  'Financat', 'Shiko blerjet dhe shpenzimet', 30),
  ('purchases.edit',  'Financat', 'Regjistro blerjet dhe shpenzimet', 31),
  ('payments.edit',   'Financat', 'Regjistro pagesat e faturave', 40),
  ('bank.edit',       'Financat', 'Banka: llogaritë, ekstraktet dhe rakordimi', 41),
  ('ledger.view',     'Financat', 'Shiko librin kontabël', 50),
  ('ledger.edit',     'Financat', 'Regjistrime në ditar, plani kontabël, mjetet, kreditë', 51),
  ('period.close',    'Financat', 'Mbyll ose hap muajin', 52),
  ('reports.view',    'Financat', 'Raportet financiare periodike dhe vjetore', 60),
  ('inventory.view',  'Financat', 'Shiko artikujt dhe stokun', 70),
  ('inventory.edit',  'Financat', 'Hyrje dhe dalje stoku, inventarizimi', 71),
  ('kasa.view',       'Financat', 'Shitjet dhe stoku i arkës KontoSef', 72),
  ('tax.view',        'Tatimet', 'Shiko tatimet dhe librat e ATK-së', 80),
  ('tax.prepare',     'Tatimet', 'Përgatit deklaratat tatimore', 81),
  ('tax.file',        'Tatimet', 'Dorëzo deklaratat në ATK', 82),
  ('tax.pay',         'Tatimet', 'Regjistro pagesën e tatimit', 83),
  ('payroll.view',    'Pagat', 'Shiko pagat', 90),
  ('payroll.prepare', 'Pagat', 'Përgatit listën e pagave', 91),
  ('payroll.file',    'Pagat', 'Konfirmo dhe dorëzo pagat në ATK', 92),
  ('payroll.pay',     'Pagat', 'Regjistro pagesën e pagave dhe kontributeve', 93),
  ('cash.view',       'Arka', 'Shiko arkën dhe lëvizjet', 100),
  ('cash.in',         'Arka', 'Regjistro hyrjet në arkë (dorëzimet e inkasantëve)', 101),
  ('cash.out',        'Arka', 'Regjistro daljet dhe tërheqjet nga arka', 102),
  ('cash.transfer',   'Arka', 'Transfero para nga arka në bankë', 103),
  ('hr.view',         'Personeli', 'Shiko punonjësit', 110),
  ('hr.edit',         'Personeli', 'Shto dhe ndrysho punonjësit dhe kontratat e punës', 111),
  ('hr.leave',        'Personeli', 'Kërkesat dhe vendimet për pushim', 112),
  ('hr.attendance',   'Personeli', 'Vijueshmëria dhe mungesat', 113),
  ('hr.files',        'Personeli', 'Dosja e punonjësit (dokumentet, fotografia)', 114),
  ('sales.email',     'Shitja', 'Dërgo faturat me email te klientët', 120),
  ('debts.view',      'Shitja', 'Përcjell pagesat, borxhin dhe faturat e vonuara', 121),
  ('contracts.edit',  'Shitja', 'Kontratat me klientët', 122),
  ('company.edit',    'Kompania', 'Të dhënat dhe cilësimet e kompanisë', 130),
  ('docs.view',       'Kompania', 'Shiko dokumentet e kompanisë dhe arkivën', 131),
  ('docs.edit',       'Kompania', 'Ngarko dhe ndrysho dokumentet e kompanisë', 132),
  ('vehicles.view',   'Kompania', 'Shiko automjetet', 133),
  ('vehicles.edit',   'Kompania', 'Regjistro automjetet dhe servisimet', 134)
on conflict (key) do update set area = excluded.area, label = excluded.label, sort = excluded.sort;

create table if not exists public.acc_member_perms (
  member_id   uuid primary key references public.accountants (user_id) on delete cascade,
  departments text[] not null default '{}',
  perms       text[] not null default '{}',
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null
);
alter table public.acc_member_perms enable row level security;
drop policy if exists acc_member_perms_read on public.acc_member_perms;
create policy acc_member_perms_read on public.acc_member_perms for select to authenticated
  using (member_id = auth.uid() or (public._acc_role() = 'admin'
         and exists (select 1 from public.accountants m where m.user_id = member_id and m.office_id = public._office_id())));
revoke all on public.acc_member_perms from anon, authenticated;
grant select on public.acc_member_perms to authenticated;

-- May the current user do this? Admin (and anyone without a permissions row) – yes.
create or replace function public._acc_can(p_perm text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.uid() is null then true
    when coalesce(public._acc_role(), '') = 'admin' then true
    else coalesce((select p_perm = any (m.perms) from public.acc_member_perms m where m.member_id = auth.uid()), true)
  end
$$;

create or replace function public._acc_can_any(p_perms text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.uid() is null then true
    when coalesce(public._acc_role(), '') = 'admin' then true
    else coalesce((select m.perms && p_perms from public.acc_member_perms m where m.member_id = auth.uid()), true)
  end
$$;

create or replace function public._acc_require_any(p_perms text[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public._acc_can_any(p_perms) then
    raise exception 'Nuk ke leje për këtë veprim: %',
      coalesce((select label from public.acc_permissions where key = p_perms[1]), p_perms[1])
      using errcode = '42501', hint = 'permission';
  end if;
end $$;

-- Reading documents: sales for those who work with sales, purchases for those who work with purchases.
create or replace function public._acc_doc_read_ok(p_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_kind in ('sale', 'proforma') then public._acc_can_any(array['sales.view', 'debts.view', 'reports.view', 'ledger.view', 'tax.view', 'payments.edit'])
    when p_kind = 'purchase' then public._acc_can_any(array['purchases.view', 'reports.view', 'ledger.view', 'tax.view', 'payments.edit'])
    else public._acc_can_any(array['sales.view', 'purchases.view', 'debts.view', 'reports.view', 'ledger.view', 'tax.view', 'payments.edit'])
  end
$$;

create or replace function public._acc_require_doc_read(p_kind text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public._acc_doc_read_ok(p_kind) then
    raise exception 'Nuk ke leje të shohësh këto dokumente' using errcode = '42501', hint = 'permission';
  end if;
end $$;

revoke execute on function public._acc_can(text), public._acc_can_any(text[]), public._acc_require_any(text[]),
  public._acc_doc_read_ok(text), public._acc_require_doc_read(text) from public, anon;
grant execute on function public._acc_can(text), public._acc_can_any(text[]), public._acc_require_any(text[]),
  public._acc_doc_read_ok(text), public._acc_require_doc_read(text) to authenticated;

-- The admin sets a member's departments and permissions; p_perms null = full access (no row).
-- Each action brings its "view" permission (sales.issue → sales.view).
create or replace function public.acc_member_perms_save(p_member uuid, p_departments text[], p_perms text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._acc_require_admin();
  m public.accountants;
  v_perms text[];
  v_deps text[];
begin
  select * into m from public.accountants where user_id = p_member and office_id = v_office;
  if not found then
    raise exception 'Anëtari nuk u gjet (pronari i zyrës ka gjithmonë qasje të plotë)' using errcode = 'P0002';
  end if;
  if p_perms is null or m.role = 'admin' then
    delete from public.acc_member_perms where member_id = m.user_id;
    insert into public.acc_activity (office_id, user_id, entity, entity_id, action, label)
    values (v_office, auth.uid(), 'acc_member_perms', m.user_id::text, 'update', left(m.full_name || ' · qasje e plotë', 200));
    return;
  end if;
  select coalesce(array_agg(distinct d order by d), '{}') into v_deps
    from unnest(coalesce(p_departments, '{}')) d where d in ('finance', 'cashier', 'hr', 'sales');
  select coalesce(array_agg(distinct k order by k), '{}') into v_perms
    from (select x as k from unnest(p_perms) x
          union select split_part(x, '.', 1) || '.view' from unnest(p_perms) x) q
   where k in (select key from public.acc_permissions);
  insert into public.acc_member_perms (member_id, departments, perms, updated_at, updated_by)
  values (m.user_id, v_deps, v_perms, now(), auth.uid())
  on conflict (member_id) do update set departments = excluded.departments, perms = excluded.perms, updated_at = now(), updated_by = auth.uid();
  insert into public.acc_activity (office_id, user_id, entity, entity_id, action, label)
  values (v_office, auth.uid(), 'acc_member_perms', m.user_id::text, 'update',
          left(concat_ws(' · ', m.full_name,
                         nullif(array_to_string(array(select case d when 'finance' then 'Financat' when 'cashier' then 'Arkëtar'
                                                                    when 'hr' then 'Personeli' when 'sales' then 'Shitja' end
                                                      from unnest(v_deps) d), ', '), ''),
                         cardinality(v_perms) || ' leje'), 200));
end $$;
revoke execute on function public.acc_member_perms_save(uuid, text[], text[]) from public, anon;
grant execute on function public.acc_member_perms_save(uuid, text[], text[]) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Session and team lists carry the permissions
-- ---------------------------------------------------------------------
create or replace function public.acc_me()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'is_accountant', public.is_accountant(),
    'accountant', (select jsonb_build_object('full_name', a.full_name, 'email', a.email,
                                              'office_name', coalesce(o.office_name, a.office_name),
                                              'phone', a.phone, 'active', a.active and o.active,
                                              'role', case when a.office_id is null then 'admin' else a.role end,
                                              'is_owner', a.office_id is null,
                                              'office_id', o.user_id)
                   from public.accountants a join public.accountants o on o.user_id = coalesce(a.office_id, a.user_id)
                   where a.user_id = auth.uid()),
    'mfa_required', coalesce((select o.require_mfa and coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2'
                              from public.accountants a join public.accountants o on o.user_id = coalesce(a.office_id, a.user_id)
                              where a.user_id = auth.uid()), false),
    'has_business', exists (select 1 from public.profiles p where p.id = auth.uid()),
    'portal_clients', (select count(*) from public._portal_clients()),
    -- null = everything (admin, or a member without permissions set)
    'perms', case when coalesce(public._acc_role(), '') = 'admin' then null
                  else (select to_jsonb(m.perms) from public.acc_member_perms m where m.member_id = auth.uid()) end,
    'departments', (select to_jsonb(m.departments) from public.acc_member_perms m where m.member_id = auth.uid())
  )
$$;

create or replace function public.acc_office()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._require_accountant();
  v_admin boolean := public._acc_role() = 'admin';
  o public.accountants;
begin
  select * into o from public.accountants where user_id = v_office;
  return jsonb_build_object(
    'office_id', o.user_id, 'office_name', o.office_name, 'require_mfa', o.require_mfa, 'is_admin', v_admin,
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', a.user_id, 'full_name', a.full_name, 'email', a.email, 'phone', a.phone,
        'role', case when a.office_id is null then 'admin' else a.role end, 'is_owner', a.office_id is null,
        'active', a.active, 'all_clients', a.office_id is null or a.role = 'admin' or a.all_clients, 'created_at', a.created_at,
        'clients', case when v_admin then (select coalesce(jsonb_agg(mc.client_id), '[]'::jsonb) from public.acc_member_clients mc where mc.member_id = a.user_id) end,
        'last_sign_in_at', case when v_admin then u.last_sign_in_at end,
        'mfa', case when v_admin then exists (select 1 from auth.mfa_factors f where f.user_id = a.user_id and f.status = 'verified') end,
        'departments', case when v_admin then (select to_jsonb(mp.departments) from public.acc_member_perms mp where mp.member_id = a.user_id) end,
        'perms', case when v_admin then (select to_jsonb(mp.perms) from public.acc_member_perms mp where mp.member_id = a.user_id) end
      ) order by a.office_id nulls first, a.full_name), '[]'::jsonb)
      from public.accountants a
      left join auth.users u on u.id = a.user_id
      where (a.user_id = v_office or a.office_id = v_office) and (v_admin or a.active)
    ));
end $$;

-- ---------------------------------------------------------------------
-- 3. Writes: the permission of each action, on the tables
-- ---------------------------------------------------------------------
-- the assistant guard of 0022 steps aside for members with permissions (their permissions decide)
do $$
declare
  def text := pg_get_functiondef('public._acc_role_guard()'::regprocedure);
begin
  if position('acc_member_perms' in def) = 0 then
    def := regexp_replace(def, '(\mbegin\M[ \t\r]*\n)',
      E'\\1  if exists (select 1 from public.acc_member_perms where member_id = auth.uid()) then return coalesce(new, old); end if;\n');
    if position('acc_member_perms' in def) = 0 then raise exception '0065: _acc_role_guard not patched'; end if;
    execute def;
  end if;
end $$;

create or replace function public._acc_perm_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  o jsonb;
  ch text[] := '{}';
  v_new boolean;           -- inserted now, or written again in the transaction that inserted it
  v_kind text;
  v_doc record;
begin
  if auth.uid() is null or current_setting('acc.restoring', true) = 'on' then return coalesce(new, old); end if;
  if not exists (select 1 from public.acc_member_perms where member_id = auth.uid()) then return coalesce(new, old); end if;
  if coalesce(public._acc_role(), '') = 'admin' then return coalesce(new, old); end if;
  r := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  if tg_op = 'UPDATE' then
    o := to_jsonb(old);
    select coalesce(array_agg(k), '{}') into ch from jsonb_object_keys(r) k
     where r -> k is distinct from o -> k and k not in ('updated_at', 'updated_by');
    if cardinality(ch) = 0 then return new; end if;
  end if;
  v_new := tg_op = 'INSERT' or (tg_op = 'UPDATE' and (o ->> 'created_at') is not null and (o ->> 'created_at')::timestamptz = now());

  case tg_table_name
  when 'acc_partners' then
    perform public._acc_require_any(array['partners.edit']);
  when 'acc_documents' then
    if tg_op = 'UPDATE' and not v_new and ch <@ array['atk_category', 'vat_flag', 'vat_legal_ref', 'pay_account_id', 'converted_to', 'billing_key', 'seller_vat'] then
      perform public._acc_require_any(array['sales.correct', 'sales.issue', 'purchases.edit', 'ledger.edit', 'tax.prepare']);
    elsif r ->> 'kind' = 'purchase' then
      perform public._acc_require_any(array['purchases.edit']);
    elsif v_new and coalesce(r ->> 'doc_type', 'invoice') in ('invoice', 'debit_note') then
      perform public._acc_require_any(array['sales.issue']);
    else
      perform public._acc_require_any(array['sales.correct']);   -- change, delete, credit note
    end if;
  when 'acc_payments' then
    select kind, (created_at = now()) as fresh into v_doc from public.acc_documents where id = (r ->> 'doc_id')::uuid;
    if tg_op = 'INSERT' and coalesce(v_doc.fresh, false) then
      perform public._acc_require_any(case when v_doc.kind = 'purchase' then array['purchases.edit'] else array['sales.issue'] end);
    else
      perform public._acc_require_any(array['payments.edit']);
    end if;
  when 'acc_transactions' then
    select kind into v_kind from public.acc_money_accounts where id = (r ->> 'account_id')::uuid;
    if r ->> 'transfer_group' is not null then
      if v_kind = 'cash' or exists (select 1 from public.acc_transactions t join public.acc_money_accounts a on a.id = t.account_id
                                    where t.transfer_group = (r ->> 'transfer_group')::uuid and a.kind = 'cash') then
        perform public._acc_require_any(array['cash.transfer', 'bank.edit']);
      else
        perform public._acc_require_any(array['bank.edit']);
      end if;
    elsif v_kind = 'cash' then
      perform public._acc_require_any(case when (r ->> 'amount')::numeric > 0 then array['cash.in'] else array['cash.out'] end);
    else
      perform public._acc_require_any(array['bank.edit']);
    end if;
  when 'acc_money_accounts', 'acc_bank_lines' then
    perform public._acc_require_any(array['bank.edit']);
  when 'acc_journal_entries', 'acc_coa', 'acc_assets', 'acc_loans' then
    perform public._acc_require_any(array['ledger.edit']);
  when 'acc_periods' then
    if (tg_op = 'INSERT' and coalesce((r ->> 'books_locked')::boolean, false)) or 'books_locked' = any (ch) then
      perform public._acc_require_any(array['period.close']);
    end if;
    if (tg_op = 'INSERT' and r ->> 'vat_status' = 'filed') or 'vat_status' = any (ch) then
      perform public._acc_require_any(array['tax.file']);
    end if;
    if tg_op = 'DELETE' or (tg_op = 'UPDATE' and not ch <@ array['books_locked', 'vat_status', 'closed_at']) then
      perform public._acc_require_any(array['tax.prepare', 'period.close']);
    end if;
  when 'acc_vat_returns', 'acc_tax_filings' then
    if (tg_op = 'INSERT' and r ->> 'status' in ('filed', 'paid')) or (tg_op = 'DELETE' and r ->> 'status' in ('filed', 'paid'))
       or ch && array['status', 'filed_at', 'reference'] then
      if tg_op <> 'UPDATE' or 'filed_at' = any (ch) or 'reference' = any (ch)
         or (r ->> 'status') = 'filed' or (o ->> 'status') = 'filed' and (r ->> 'status') = 'draft' then
        perform public._acc_require_any(array['tax.file']);
      end if;
    end if;
    if (tg_op = 'INSERT' and (r ->> 'paid_at') is not null) or ch && array['paid_at', 'paid_amount']
       or (r ->> 'status') = 'paid' and (o ->> 'status') is distinct from 'paid' then
      perform public._acc_require_any(array['tax.pay']);
    end if;
    if tg_op = 'INSERT' or tg_op = 'DELETE' or not ch <@ array['status', 'filed_at', 'reference', 'paid_at', 'paid_amount'] then
      perform public._acc_require_any(array['tax.prepare']);
    end if;
  when 'acc_wr_forms' then
    perform public._acc_require_any(array['tax.prepare']);
  when 'acc_payroll_runs' then
    if ch && array['status', 'filed_at', 'reference'] or (tg_op = 'DELETE' and r ->> 'status' <> 'draft') then
      perform public._acc_require_any(array['payroll.file']);
    end if;
    if 'paid_at' = any (ch) then
      perform public._acc_require_any(array['payroll.pay']);
    end if;
    if tg_op <> 'UPDATE' or not ch <@ array['status', 'filed_at', 'reference', 'paid_at'] then
      perform public._acc_require_any(array['payroll.prepare']);
    end if;
  when 'acc_payroll_lines' then
    perform public._acc_require_any(array['payroll.prepare']);
  when 'acc_employees' then
    if tg_op = 'UPDATE' and ch <@ array['photo_path'] then
      perform public._acc_require_any(array['hr.files', 'hr.edit']);
    elsif tg_op = 'UPDATE' then
      perform public._acc_require_any(array['hr.edit', 'payroll.prepare']);
    else
      perform public._acc_require_any(array['hr.edit']);
    end if;
  when 'acc_leaves' then
    perform public._acc_require_any(array['hr.leave']);
  when 'acc_attendance' then
    perform public._acc_require_any(array['hr.attendance']);
  when 'acc_employee_files' then
    perform public._acc_require_any(array['hr.files']);
  when 'acc_items' then
    perform public._acc_require_any(case when tg_op = 'INSERT' then array['inventory.edit', 'purchases.edit'] else array['inventory.edit'] end);
  when 'acc_warehouses', 'acc_stocktakes', 'acc_stocktake_lines' then
    perform public._acc_require_any(array['inventory.edit']);
  when 'acc_stock_moves' then
    -- moves of a purchase invoice (purchase → stock) are part of registering the purchase
    if r ->> 'doc_id' is not null and tg_op = 'INSERT' then
      perform public._acc_require_any(array['inventory.edit', 'purchases.edit']);
    else
      perform public._acc_require_any(array['inventory.edit']);
    end if;
  when 'acc_company_docs' then
    if r ->> 'category' = 'contract' and (o is null or o ->> 'category' = 'contract') then
      perform public._acc_require_any(array['docs.edit', 'contracts.edit']);
    else
      perform public._acc_require_any(array['docs.edit']);
    end if;
  when 'acc_files' then
    perform public._acc_require_any(array['docs.edit', 'purchases.edit', 'sales.issue', 'sales.correct']);
  when 'acc_vehicles', 'acc_vehicle_services' then
    perform public._acc_require_any(array['vehicles.edit']);
  when 'acc_clients' then
    if tg_op = 'UPDATE' then
      perform public._acc_require_any(array['company.edit', 'tax.prepare']);
    else
      perform public._acc_require_any(array['company.edit']);
    end if;
  when 'acc_client_brand' then
    perform public._acc_require_any(array['company.edit']);
  when 'acc_custom_codes' then
    perform public._acc_require_any(array['company.edit', 'sales.issue', 'purchases.edit']);
  when 'acc_scans' then
    perform public._acc_require_any(array['purchases.edit', 'sales.issue']);
  when 'acc_recurring_items' then
    perform public._acc_require_any(array['sales.issue']);
  when 'acc_email_log' then
    if tg_op = 'INSERT' and r ->> 'kind' = 'sales_invoice' then
      perform public._acc_require_any(array['sales.email']);
    end if;
  else
    null;
  end case;
  return coalesce(new, old);
end $$;
revoke execute on function public._acc_perm_guard() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['acc_partners', 'acc_documents', 'acc_payments', 'acc_transactions', 'acc_money_accounts', 'acc_bank_lines',
                           'acc_journal_entries', 'acc_coa', 'acc_assets', 'acc_loans', 'acc_periods', 'acc_vat_returns', 'acc_tax_filings',
                           'acc_wr_forms', 'acc_payroll_runs', 'acc_payroll_lines', 'acc_employees', 'acc_leaves', 'acc_attendance',
                           'acc_employee_files', 'acc_items', 'acc_warehouses', 'acc_stocktakes', 'acc_stocktake_lines', 'acc_stock_moves',
                           'acc_company_docs', 'acc_files', 'acc_vehicles', 'acc_vehicle_services', 'acc_clients', 'acc_client_brand',
                           'acc_custom_codes', 'acc_scans', 'acc_recurring_items', 'acc_email_log']
  loop
    execute format('drop trigger if exists acc_perm_guard on public.%I', t);
    execute format('create trigger acc_perm_guard before insert or update or delete on public.%I for each row execute function public._acc_perm_guard()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 4. Reads: RLS of the sensitive tables
-- ---------------------------------------------------------------------
do $$
declare
  x record;
begin
  for x in select * from (values
      ('acc_employees', 'array[''hr.view'', ''payroll.view'', ''hr.files'']'),
      ('acc_employee_history', 'array[''hr.view'']'),
      ('acc_leaves', 'array[''hr.view'', ''hr.leave'', ''payroll.view'']'),
      ('acc_attendance', 'array[''hr.view'', ''hr.attendance'', ''payroll.view'']'),
      ('acc_payroll_runs', 'array[''payroll.view'']'),
      ('acc_vat_returns', 'array[''tax.view'']'),
      ('acc_tax_filings', 'array[''tax.view'']'),
      ('acc_wr_forms', 'array[''tax.view'']'),
      ('acc_vehicles', 'array[''vehicles.view'']'),
      ('acc_vehicle_services', 'array[''vehicles.view'']'),
      ('acc_transactions', 'array[''cash.view'', ''bank.edit'', ''reports.view'', ''ledger.view'']'),
      ('acc_bank_lines', 'array[''bank.edit'']'),
      ('acc_journal_entries', 'array[''ledger.view'', ''reports.view'']')
    ) v(t, perms)
  loop
    execute format('drop policy if exists %I on public.%I', x.t || '_own', x.t);
    execute format('create policy %I on public.%I for select to authenticated using (public._acc_client_visible(client_id) and public._acc_can_any(%s))',
                   x.t || '_own', x.t, x.perms);
  end loop;
end $$;

drop policy if exists acc_employee_files_own on public.acc_employee_files;
create policy acc_employee_files_own on public.acc_employee_files for select to authenticated
  using (public._acc_client_visible(client_id) and public._acc_file_access_ok(access) and public._acc_can_any(array['hr.files']));
drop policy if exists acc_payroll_lines_own on public.acc_payroll_lines;
create policy acc_payroll_lines_own on public.acc_payroll_lines for select to authenticated
  using (public._acc_can_any(array['payroll.view'])
         and exists (select 1 from public.acc_payroll_runs r where r.id = run_id and public._acc_client_visible(r.client_id)));
drop policy if exists acc_journal_lines_own on public.acc_journal_lines;
create policy acc_journal_lines_own on public.acc_journal_lines for select to authenticated
  using (public._acc_can_any(array['ledger.view', 'reports.view'])
         and exists (select 1 from public.acc_journal_entries e where e.id = entry_id and public._acc_client_visible(e.client_id)));
drop policy if exists acc_documents_own on public.acc_documents;
create policy acc_documents_own on public.acc_documents for select to authenticated
  using (public._acc_client_visible(client_id) and public._acc_doc_read_ok(kind));
drop policy if exists acc_document_lines_own on public.acc_document_lines;
create policy acc_document_lines_own on public.acc_document_lines for select to authenticated
  using (exists (select 1 from public.acc_documents d where d.id = doc_id and public._acc_client_visible(d.client_id) and public._acc_doc_read_ok(d.kind)));
drop policy if exists acc_company_docs_own on public.acc_company_docs;
create policy acc_company_docs_own on public.acc_company_docs for select to authenticated
  using (public._acc_client_visible(client_id)
         and (public._acc_can_any(array['docs.view']) or (category = 'contract' and public._acc_can_any(array['contracts.edit']))));

-- the employees' folder in the storage: photos for who sees the employees, the dossier for who has it
create or replace function public._acc_storage_ok(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (storage.foldername(p_name))[2] is distinct from 'punonjesit' then true
    when p_name like '%/foto-%' then public._acc_can_any(array['hr.view', 'payroll.view', 'hr.files'])
    else public._acc_can_any(array['hr.files'])
         and exists (select 1 from public.acc_employee_files f where f.path = p_name and public._acc_file_access_ok(f.access))
  end
$$;

-- ---------------------------------------------------------------------
-- 5. Reads: a check at the start of the read RPCs of each module
-- ---------------------------------------------------------------------
create table if not exists public.acc_perm_rpc (
  fn        text primary key,
  check_sql text not null
);
alter table public.acc_perm_rpc enable row level security;
revoke all on public.acc_perm_rpc from anon, authenticated;

insert into public.acc_perm_rpc (fn, check_sql) values
  ('acc_documents_list',        'public._acc_require_doc_read(p_kind)'),
  ('acc_document_detail',       'public._acc_require_doc_read((select x_doc.kind from public.acc_documents x_doc where x_doc.id = p_id))'),
  ('acc_general_ledger',        'public._acc_require_any(array[''ledger.view'', ''reports.view''])'),
  ('acc_trial_balance',         'public._acc_require_any(array[''ledger.view'', ''reports.view''])'),
  ('acc_journal',               'public._acc_require_any(array[''ledger.view''])'),
  ('acc_journal_entry',         'public._acc_require_any(array[''ledger.view''])'),
  ('acc_assets_list',           'public._acc_require_any(array[''ledger.view''])'),
  ('acc_loans_list',            'public._acc_require_any(array[''ledger.view'', ''bank.edit'', ''cash.view''])'),
  ('acc_financial_statements',  'public._acc_require_any(array[''reports.view''])'),
  ('acc_category_turnover',     'public._acc_require_any(array[''reports.view''])'),
  ('acc_client_dashboard',      'public._acc_require_any(array[''reports.view''])'),
  ('acc_cash_flow',             'public._acc_require_any(array[''reports.view'', ''cash.view'', ''bank.edit''])'),
  ('acc_account_ledger',        'public._acc_require_any(array[''cash.view'', ''bank.edit''])'),
  ('acc_bank_lines_list',       'public._acc_require_any(array[''bank.edit''])'),
  ('acc_debts',                 'public._acc_require_any(array[''debts.view'', ''sales.view'', ''purchases.view'', ''reports.view''])'),
  ('acc_partner_balances',      'public._acc_require_any(array[''debts.view'', ''sales.view'', ''purchases.view'', ''reports.view''])'),
  ('acc_partner_statement',     'public._acc_require_any(array[''debts.view'', ''sales.view'', ''purchases.view'', ''reports.view'', ''partners.view''])'),
  ('acc_payroll',               'public._acc_require_any(array[''payroll.view''])'),
  ('acc_payroll_year',          'public._acc_require_any(array[''payroll.view''])'),
  ('acc_employees_list',        'public._acc_require_any(array[''hr.view'', ''payroll.view''])'),
  ('acc_employee_history_list', 'public._acc_require_any(array[''hr.view''])'),
  ('acc_attendance_month',      'public._acc_require_any(array[''hr.view'', ''hr.attendance'', ''payroll.view''])'),
  ('acc_next_leave_decision_no','public._acc_require_any(array[''hr.leave''])'),
  ('acc_vat_book',              'public._acc_require_any(array[''tax.view''])'),
  ('acc_vat_book_range',        'public._acc_require_any(array[''tax.view''])'),
  ('acc_vat_form',              'public._acc_require_any(array[''tax.view''])'),
  ('acc_tax_overview',          'public._acc_require_any(array[''tax.view''])'),
  ('acc_wr_get',                'public._acc_require_any(array[''tax.view''])'),
  ('acc_stock_moves_list',      'public._acc_require_any(array[''inventory.view''])'),
  ('acc_stock_docs',            'public._acc_require_any(array[''inventory.view''])'),
  ('acc_stock_doc_lines',       'public._acc_require_any(array[''inventory.view''])'),
  ('acc_stocktakes_list',       'public._acc_require_any(array[''inventory.view''])'),
  ('acc_stocktake',             'public._acc_require_any(array[''inventory.view''])'),
  ('acc_scans_list',            'public._acc_require_any(array[''purchases.edit'', ''sales.issue''])'),
  ('acc_doc_email_log',         'public._acc_require_any(array[''sales.view''])'),
  ('acc_doc_email_default',     'public._acc_require_any(array[''sales.email''])'),
  ('acc_archive_list',          'public._acc_require_any(array[''docs.view''])'),
  ('acc_client_backup',         'public._acc_require_any(array[''company.edit''])'),
  ('acc_kasa_stock_entry',      'public._acc_require_any(array[''inventory.edit''])')
on conflict (fn) do update set check_sql = excluded.check_sql;

-- Puts the check of acc_perm_rpc as the first statement of each listed plpgsql function (again after a migration
-- recreated one). Returns how many functions were patched.
create or replace function public._acc_apply_rpc_perms()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  x record;
  f record;
  def text;
  n int := 0;
begin
  for x in select * from public.acc_perm_rpc loop
    for f in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace join pg_language l on l.oid = p.prolang
              where s.nspname = 'public' and p.proname = x.fn and l.lanname = 'plpgsql'
    loop
      def := pg_get_functiondef(f.oid);
      def := regexp_replace(def, E'[ \\t]*perform [^\\n]*-- acc_perm[^\\n]*\\n', '', 'g');   -- an older check
      def := regexp_replace(def, E'(\\mbegin\\M[ \\t\\r]*\\n)', E'\\1  perform ' || replace(x.check_sql, '\', '\\') || E'; -- acc_perm\n');
      if position('-- acc_perm' in def) = 0 then
        raise exception '0065: % not patched', x.fn;
      end if;
      execute def;
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function public._acc_apply_rpc_perms() from public, anon, authenticated;
select public._acc_apply_rpc_perms();

-- ---------------------------------------------------------------------
-- 6. Cash: reason and responsible person of every movement
-- ---------------------------------------------------------------------
alter table public.acc_transactions add column if not exists person text;

create or replace function public.acc_save_transaction(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.acc_money_accounts := public._own_account((p->>'account_id')::uuid);
  b public.acc_money_accounts;
  v_amount numeric := round(coalesce((p->>'amount')::numeric, 0), 2);
  v_date date := coalesce(nullif(p->>'tx_date', '')::date, public._local_date());
  v_cat text := coalesce(nullif(p->>'category', ''), 'other');
  v_group uuid;
  v_id uuid;
  v_partner uuid := nullif(p->>'partner_id', '')::uuid;
  v_loan uuid := nullif(p->>'loan_id', '')::uuid;
  v_desc text := nullif(trim(left(coalesce(p->>'description', ''), 300)), '');
  v_person text := nullif(trim(left(coalesce(p->>'person', ''), 120)), '');
begin
  if v_amount = 0 then
    raise exception 'Shkruaj shumën' using errcode = '22023';
  end if;
  if v_cat not in ('income', 'owner', 'loan', 'interest', 'wages', 'taxes', 'vat', 'contributions', 'bank_fee', 'transfer', 'other') then
    raise exception 'Kategoria nuk njihet' using errcode = '22023';
  end if;
  if v_partner is not null and not exists (select 1 from public.acc_partners where id = v_partner and client_id = a.client_id) then
    raise exception 'Partneri nuk u gjet' using errcode = 'P0002';
  end if;
  if v_loan is not null and not exists (select 1 from public.acc_loans where id = v_loan and client_id = a.client_id) then
    raise exception 'Kredia nuk u gjet' using errcode = 'P0002';
  end if;
  if v_cat = 'transfer' then
    b := public._own_account((p->>'to_account_id')::uuid);
    if b.client_id <> a.client_id or b.id = a.id then
      raise exception 'Zgjidh një llogari tjetër të së njëjtës kompani' using errcode = '22023';
    end if;
  end if;
  -- the cash book: every movement says why and who is responsible (the cash form sends "person"; older
  -- clients and internal callers that do not are left as before)
  if p ? 'person' and (a.kind = 'cash' or coalesce(b.kind, '') = 'cash') then
    if v_desc is null and v_cat <> 'transfer' then
      raise exception 'Shkruaj arsyen e lëvizjes së arkës' using errcode = '22023';
    end if;
    if v_person is null then
      raise exception 'Shkruaj punëtorin përgjegjës (inkasantin ose kush i merr paratë)' using errcode = '22023';
    end if;
  end if;
  if v_cat = 'transfer' then
    v_group := gen_random_uuid();
    insert into public.acc_transactions (client_id, account_id, tx_date, amount, category, description, reference, transfer_group, person, created_by)
    values (a.client_id, a.id, v_date, -abs(v_amount), 'transfer', coalesce(v_desc, 'Transfer në ' || b.name), nullif(trim(p->>'reference'), ''), v_group, v_person, auth.uid())
    returning id into v_id;
    insert into public.acc_transactions (client_id, account_id, tx_date, amount, category, description, reference, transfer_group, person, created_by)
    values (a.client_id, b.id, v_date, abs(v_amount), 'transfer', coalesce(v_desc, 'Transfer nga ' || a.name), nullif(trim(p->>'reference'), ''), v_group, v_person, auth.uid());
    return v_id;
  end if;
  insert into public.acc_transactions (client_id, account_id, tx_date, amount, category, description, reference, partner_id, loan_id, person, created_by)
  values (a.client_id, a.id, v_date, v_amount, v_cat, v_desc, nullif(trim(left(coalesce(p->>'reference', ''), 100)), ''), v_partner, v_loan, v_person, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.acc_account_ledger(p_account uuid, p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  a public.acc_money_accounts := public._own_account(p_account);
begin
  return jsonb_build_object(
    'account', to_jsonb(a) - 'accountant_id',
    'opening', public._acc_balance(a.id, p_from - 1),
    'closing', public._acc_balance(a.id, p_to),
    'rows', (
      select coalesce(jsonb_agg(r order by r->>'date', r->>'at'), '[]'::jsonb) from (
        select jsonb_build_object('date', x.pay_date, 'at', x.created_at, 'source', 'payment', 'id', x.id, 'doc_id', d.id,
                                  'amount', public._acc_pay_sign(d.kind, d.doc_type) * x.amount,
                                  'text', concat_ws(' · ', case d.kind when 'sale' then 'Arkëtim' else 'Pagesë' end || ' ' || coalesce(d.doc_no, ''), d.partner_name),
                                  'reference', x.reference, 'category', case d.kind when 'sale' then 'customer' else 'supplier' end,
                                  'by', (select ac.full_name from public.accountants ac where ac.user_id = x.created_by)) as r
        from public.acc_payments x join public.acc_documents d on d.id = x.doc_id
        where x.account_id = a.id and x.pay_date between p_from and p_to
        union all
        select jsonb_build_object('date', t.tx_date, 'at', t.created_at, 'source', 'tx', 'id', t.id, 'doc_id', null,
                                  'amount', t.amount, 'text', coalesce(t.description, ''), 'reference', t.reference,
                                  'category', t.category, 'transfer_group', t.transfer_group, 'loan_id', t.loan_id,
                                  'partner', (select p.name from public.acc_partners p where p.id = t.partner_id),
                                  'person', t.person,
                                  'by', (select ac.full_name from public.accountants ac where ac.user_id = t.created_by))
        from public.acc_transactions t where t.account_id = a.id and t.tx_date between p_from and p_to
      ) q(r)
    )
  );
end $$;
-- acc_account_ledger was just recreated: its permission check back
select public._acc_apply_rpc_perms();

-- ---------------------------------------------------------------------
-- 7. History: more tables, the responsible person of cash movements, e-mailed invoices
-- ---------------------------------------------------------------------
do $$
declare
  def text := pg_get_functiondef('public._acc_log()'::regprocedure);
begin
  if position('r->>''subject''' in def) = 0 then
    def := replace(def, 'r->>''file_name'',', 'r->>''file_name'', r->>''subject'',');
    def := replace(def, 'coalesce(r->>''id'', r->>''month'')', 'coalesce(r->>''id'', r->>''month'', r->>''employee_id'')');
    def := replace(def, '  insert into public.acc_activity (office_id, client_id, user_id, entity, entity_id, action, label, amount)',
      E'  if tg_table_name = ''acc_transactions'' and (r->>''person'') is not null then\n'
      || E'    v_label := concat_ws('' · '', v_label, ''përgjegjës: '' || (r->>''person''));\n'
      || E'  end if;\n'
      || E'  if tg_table_name in (''acc_attendance'', ''acc_leaves'', ''acc_employee_files'') then\n'
      || E'    v_label := concat_ws('' · '', (select e.first_name || '' '' || e.last_name from public.acc_employees e where e.id = (r->>''employee_id'')::uuid),\n'
      || E'                         r->>''day'', r->>''status'', r->>''kind'', r->>''from_date'', r->>''to_date'', r->>''file_name'');\n'
      || E'  end if;\n'
      || E'  insert into public.acc_activity (office_id, client_id, user_id, entity, entity_id, action, label, amount)');
    if position('r->>''subject''' in def) = 0 or position('përgjegjës' in def) = 0 then
      raise exception '0065: _acc_log not patched';
    end if;
    execute def;
  end if;
end $$;

do $$
declare
  t text;
begin
  foreach t in array array['acc_leaves', 'acc_attendance', 'acc_employee_files', 'acc_company_docs', 'acc_vehicles', 'acc_vehicle_services',
                           'acc_money_accounts', 'acc_wr_forms', 'acc_coa']
  loop
    execute format('drop trigger if exists acc_log on public.%I', t);
    execute format('create trigger acc_log after insert or update or delete on public.%I for each row execute function public._acc_log()', t);
  end loop;
end $$;
drop trigger if exists acc_log on public.acc_email_log;
create trigger acc_log after insert on public.acc_email_log for each row execute function public._acc_log();
