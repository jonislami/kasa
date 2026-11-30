-- 0061 – KontoSef Kontabilist: the sales invoice follows the VAT status of the company (Ligji nr. 05/L-037 për TVSH,
-- nenet 45 dhe 46).
--   acc_documents.seller_vat     – was the company registered for VAT when the document was issued (kept, so an invoice
--                                  keeps its format when the company's status changes later); set by a trigger.
--   acc_documents.supply_date    – the date of the supply, or of the advance payment received (neni 45, 1.7), when it
--   acc_documents.supply_kind      differs from the date of issue: 'supply' | 'advance'.
--   acc_documents.vat_legal_ref  – the provision of the law for an exempt supply ("art27|1.8": article | paragraph).
-- The client app works before this migration too (the invoice then takes the company's current status).

alter table public.acc_documents add column if not exists seller_vat boolean;
alter table public.acc_documents add column if not exists supply_date date;
alter table public.acc_documents add column if not exists supply_kind text;
alter table public.acc_documents add column if not exists vat_legal_ref text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'acc_documents_supply_kind_check') then
    alter table public.acc_documents add constraint acc_documents_supply_kind_check check (supply_kind is null or supply_kind in ('supply', 'advance'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'acc_documents_vat_legal_ref_check') then
    alter table public.acc_documents add constraint acc_documents_vat_legal_ref_check check (vat_legal_ref is null or length(vat_legal_ref) <= 120);
  end if;
end $$;

/** A new document keeps the VAT status the company had when it was issued. */
create or replace function public._acc_doc_seller_vat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.seller_vat is null then
    select c.vat_registered into new.seller_vat from public.acc_clients c where c.id = new.client_id;
  end if;
  return new;
end $$;
revoke all on function public._acc_doc_seller_vat() from public, anon, authenticated;
drop trigger if exists acc_documents_seller_vat on public.acc_documents;
create trigger acc_documents_seller_vat before insert on public.acc_documents for each row execute function public._acc_doc_seller_vat();

/** Date of supply / advance and the legal provision of an exemption, on a sales invoice or proforma. */
create or replace function public.acc_set_doc_vat_details(p_doc uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.acc_documents;
  v_kind text := nullif(p->>'supply_kind', '');
  v_date date := nullif(p->>'supply_date', '')::date;
  v_ref text := nullif(left(trim(coalesce(p->>'vat_legal_ref', '')), 120), '');
begin
  select * into d from public.acc_documents where id = p_doc;
  if not found then
    raise exception 'Dokumenti nuk u gjet' using errcode = 'P0002';
  end if;
  perform public._own_client(d.client_id);
  if d.kind = 'purchase' then
    raise exception 'Vetëm për faturat e shitjes' using errcode = '22023';
  end if;
  if v_kind is not null and v_kind not in ('supply', 'advance') then
    raise exception 'Lloji i datës nuk njihet' using errcode = '22023';
  end if;
  update public.acc_documents set
    supply_date = v_date,
    supply_kind = case when v_date is null then null else coalesce(v_kind, 'supply') end,
    vat_legal_ref = v_ref
  where id = p_doc;
end $$;
revoke all on function public.acc_set_doc_vat_details(uuid, jsonb) from public, anon;
grant execute on function public.acc_set_doc_vat_details(uuid, jsonb) to authenticated;
