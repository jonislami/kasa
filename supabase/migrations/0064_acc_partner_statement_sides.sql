-- =====================================================================
-- 0064 – Kontabilisti: kartela e partnerit për të dyja anët.
--   A partner can be customer and supplier: acc_partner_statement returns the balance before the period also per
--   side (opening_sale, opening_purchase), so the card shows "si klient", "si furnitor" and the net of both.
--   Same parameters and fields as before (+ two), so the live client keeps working.
-- =====================================================================
-- ---------------------------------------------------------------------
-- Kartela e partnerit: the balance before the period also per side (a partner can be customer and supplier),
--    so the card can show "as customer", "as supplier" and the net of both. Same result as before + two fields.
-- ---------------------------------------------------------------------
create or replace function public.acc_partner_statement(p_partner uuid, p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  pt public.acc_partners;
  v_open numeric;
  v_open_sale numeric;
  v_open_purchase numeric;
begin
  select * into pt from public.acc_partners where id = p_partner and accountant_id = public._require_accountant();
  if not found then
    raise exception 'Partneri nuk u gjet' using errcode = 'P0002';
  end if;
  -- before the period, per side: + what the partner owes us (sales) / what we owe the partner (purchases)
  select coalesce(sum(d.total) filter (where d.kind = 'sale'), 0), coalesce(sum(d.total) filter (where d.kind = 'purchase'), 0)
    into v_open_sale, v_open_purchase
    from public.acc_documents d where d.partner_id = pt.id and d.kind in ('sale', 'purchase') and d.doc_date < p_from;
  select v_open_sale - coalesce(sum(x.amount * sign(d.total)) filter (where d.kind = 'sale'), 0),
         v_open_purchase - coalesce(sum(x.amount * sign(d.total)) filter (where d.kind = 'purchase'), 0)
    into v_open_sale, v_open_purchase
    from public.acc_payments x join public.acc_documents d on d.id = x.doc_id
   where d.partner_id = pt.id and d.kind in ('sale', 'purchase') and x.pay_date < p_from;
  -- as before: both sides added together (kept for older clients)
  select coalesce(sum(d.total), 0) - coalesce((select sum(x.amount * sign(d2.total))
                                               from public.acc_payments x join public.acc_documents d2 on d2.id = x.doc_id
                                               where d2.partner_id = pt.id and d2.kind <> 'proforma' and x.pay_date < p_from), 0)
    into v_open
  from public.acc_documents d where d.partner_id = pt.id and d.kind <> 'proforma' and d.doc_date < p_from;
  return jsonb_build_object(
    'partner', to_jsonb(pt) - 'accountant_id',
    'from', p_from, 'to', p_to, 'opening', v_open,
    'opening_sale', v_open_sale, 'opening_purchase', v_open_purchase,
    'rows', (
      select coalesce(jsonb_agg(r order by r->>'date', r->>'sort'), '[]'::jsonb) from (
        select jsonb_build_object('date', d.doc_date, 'sort', '1' || d.created_at, 'type', d.doc_type, 'kind', d.kind, 'doc_id', d.id,
                                  'doc_no', d.doc_no, 'debit', case when d.total > 0 then d.total else 0 end,
                                  'credit', case when d.total < 0 then -d.total else 0 end, 'text', d.description) as r
        from public.acc_documents d where d.partner_id = pt.id and d.kind <> 'proforma' and d.doc_date between p_from and p_to
        union all
        select jsonb_build_object('date', x.pay_date, 'sort', '2' || x.created_at, 'type', 'payment', 'kind', d.kind, 'doc_id', d.id,
                                  'doc_no', d.doc_no, 'debit', case when d.total < 0 then x.amount else 0 end,
                                  'credit', case when d.total >= 0 then x.amount else 0 end,
                                  'text', case x.method when 'cash' then 'Pagesë me kesh' else 'Pagesë me bankë' end || coalesce(' · ' || x.reference, ''))
        from public.acc_payments x join public.acc_documents d on d.id = x.doc_id
        where d.partner_id = pt.id and d.kind <> 'proforma' and x.pay_date between p_from and p_to
      ) t(r)
    )
  );
end $$;
