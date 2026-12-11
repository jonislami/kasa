-- 0067: "Puna e sotme" – what the office has to do today, across every company the member sees.
--
-- acc_today_work(p_today) returns in one call:
--   * receivable / payable: open amounts of all visible companies (totals and overdue part) and, per company,
--     the invoices due by the end of the week (late ones included);
--   * checks: purchase invoices of the last 120 days that are missing the supplier's NUI or the invoice number
--     (the ATK purchase book needs both), each with the deadline of its book (the 20th of the next month);
--   * clients: the members assigned to each company (the "responsible worker" of the list).
-- Each part follows the member's permissions (0065); a part they may not read comes back empty.
-- Tax deadlines, tasks and document requests are read by the client from the existing RPCs.

create or replace function public.acc_today_work(p_today date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_office uuid := public._require_accountant();
  v_today date := coalesce(p_today, public._local_date());
  v_week date := coalesce(p_today, public._local_date()) + 7;
  v_recv boolean := public._acc_can_any(array['debts.view', 'sales.view', 'reports.view']);
  v_pay boolean := public._acc_can_any(array['debts.view', 'purchases.view', 'reports.view']);
  v_check boolean := public._acc_doc_read_ok('purchase');
begin
  return (
    with cl as (
      select c.id, c.name
      from public.acc_clients c
      where c.accountant_id = v_office and c.active and not coalesce(c.is_office, false) and public._acc_client_visible(c.id)
    ),
    open_docs as (
      select b.client_id, b.kind, b.due_date, b.open
      from public.acc_doc_balances b
      join cl on cl.id = b.client_id
      where b.kind in ('sale', 'purchase') and abs(b.open) >= 0.005
        and ((b.kind = 'sale' and v_recv) or (b.kind = 'purchase' and v_pay))
    ),
    per_client as (
      select client_id, kind,
             count(*) filter (where due_date <= v_week) as n_week,
             coalesce(sum(open) filter (where due_date <= v_week), 0) as amt_week,
             count(*) filter (where due_date < v_today) as n_late,
             coalesce(sum(open) filter (where due_date < v_today), 0) as amt_late,
             min(due_date) filter (where due_date <= v_week) as first_due
      from open_docs group by client_id, kind
    ),
    checks as (
      select d.id, d.client_id, d.doc_no, d.doc_date, d.partner_name, d.total,
             case when coalesce(trim(d.partner_nui), '') = '' then 'nui' else 'no' end as issue
      from public.acc_documents d
      join cl on cl.id = d.client_id
      where v_check and d.kind = 'purchase' and d.doc_type = 'invoice'
        and d.doc_date >= v_today - 120 and d.doc_date <= v_today
        and d.category not in ('wages', 'contributions', 'taxes', 'bank')
        and (coalesce(trim(d.partner_nui), '') = '' or coalesce(trim(d.doc_no), '') = '')
      order by d.doc_date
      limit 300
    )
    select jsonb_build_object(
      'today', v_today,
      'week_end', v_week,
      'can', jsonb_build_object('receivable', v_recv, 'payable', v_pay, 'checks', v_check),
      'receivable', jsonb_build_object(
        'total', coalesce((select sum(open) from open_docs where kind = 'sale'), 0),
        'overdue', coalesce((select sum(open) from open_docs where kind = 'sale' and due_date < v_today), 0)),
      'payable', jsonb_build_object(
        'total', coalesce((select sum(open) from open_docs where kind = 'purchase'), 0),
        'overdue', coalesce((select sum(open) from open_docs where kind = 'purchase' and due_date < v_today), 0)),
      'due', coalesce((
        select jsonb_agg(jsonb_build_object('client_id', p.client_id, 'kind', p.kind, 'count', p.n_week, 'amount', p.amt_week,
                                            'late_count', p.n_late, 'late_amount', p.amt_late, 'first_due', p.first_due)
                         order by p.first_due)
        from per_client p where p.n_week > 0), '[]'::jsonb),
      'checks', coalesce((
        select jsonb_agg(jsonb_build_object('doc_id', k.id, 'client_id', k.client_id, 'doc_no', k.doc_no, 'doc_date', k.doc_date,
                                            'partner_name', k.partner_name, 'total', k.total, 'issue', k.issue,
                                            'due', (date_trunc('month', k.doc_date) + interval '1 month' + interval '19 days')::date))
        from checks k), '[]'::jsonb),
      'clients', coalesce((
        select jsonb_agg(jsonb_build_object('id', cl.id, 'name', cl.name, 'workers', coalesce((
                 select jsonb_agg(coalesce(nullif(trim(a.full_name), ''), a.email) order by a.full_name)
                 from public.acc_member_clients mc join public.accountants a on a.user_id = mc.member_id
                 where mc.client_id = cl.id and a.active), '[]'::jsonb)) order by cl.name)
        from cl), '[]'::jsonb)
    )
  );
end $$;

revoke execute on function public.acc_today_work(date) from public, anon;
grant execute on function public.acc_today_work(date) to authenticated;
