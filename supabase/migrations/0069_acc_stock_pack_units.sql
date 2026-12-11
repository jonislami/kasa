-- 0069 – Kontabilisti: pieces of a pack into stock ("Copë në pako").
-- A purchase line bought by the pack (e.g. 3 pako "Peja 0.33L 1/24") can go into stock by the piece: the client
-- sends qty in pieces (72) and unit_cost per piece without VAT (net / 72).
--   * acc_stock_post_doc: optional lines[].unit_cost (purchase) for the move and a new item's purchase price;
--     without it the cost stays line net / line quantity, as before.
--   * acc_stock_doc_lines: doc.unit_cost_ok = true, so the client knows the server takes it.
-- Safe for the live client: same names and arguments.

create or replace function public.acc_stock_doc_lines(p_doc uuid)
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
  return jsonb_build_object(
    'doc', jsonb_build_object('id', d.id, 'kind', d.kind, 'doc_type', d.doc_type, 'doc_no', d.doc_no, 'doc_date', d.doc_date, 'partner_name', d.partner_name,
                              'category', d.category,
                              -- the server takes a cost per stock unit (pieces of a pack), 0069
                              'unit_cost_ok', true),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'description', l.description, 'unit', l.unit, 'quantity', l.quantity, 'unit_price', l.unit_price, 'net', l.net, 'vat_code', l.vat_code,
        'category_code', l.category_code,
        'posted', exists (select 1 from public.acc_stock_moves m where m.doc_line_id = l.id),
        'item_id', coalesce(
           (select m.item_id from public.acc_stock_moves m where m.doc_line_id = l.id),
           (select i.id from public.acc_items i where i.client_id = d.client_id and i.active and i.sku is not null
              and position(lower(i.sku) in lower(l.description)) > 0 order by length(i.sku) desc limit 1),
           (select i.id from public.acc_items i where i.client_id = d.client_id and i.active and lower(i.name) = lower(trim(l.description)) limit 1))
      ) order by l.position)
      from public.acc_document_lines l where l.doc_id = d.id
    ), '[]'::jsonb));
end $$;

create or replace function public.acc_stock_post_doc(p jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.acc_documents;
  v_wh uuid;
  l jsonb;
  dl public.acc_document_lines;
  v_item uuid;
  v_qty numeric;
  v_sign int;
  v_n int := 0;
begin
  select * into d from public.acc_documents where id = (p->>'doc_id')::uuid for update;
  if not found then raise exception 'Fatura nuk u gjet' using errcode = 'P0002'; end if;
  perform public._own_client(d.client_id);
  if d.kind not in ('sale', 'purchase') then raise exception 'Vetëm faturat e shitjes dhe të blerjes' using errcode = '22023'; end if;
  v_wh := public._acc_warehouse_of(d.client_id, nullif(p->>'warehouse_id', '')::uuid);
  v_sign := (case when d.kind = 'purchase' then 1 else -1 end) * (case when d.doc_type = 'credit_note' then -1 else 1 end);
  for l in select * from jsonb_array_elements(coalesce(p->'lines', '[]'::jsonb))
  loop
    select * into dl from public.acc_document_lines where id = (l->>'line_id')::uuid and doc_id = d.id;
    if not found then raise exception 'Rreshti nuk u gjet' using errcode = 'P0002'; end if;
    -- a line goes into stock once
    continue when exists (select 1 from public.acc_stock_moves where doc_line_id = dl.id);
    v_item := nullif(l->>'item_id', '')::uuid;
    if v_item is null and l ? 'new_item' then
      v_item := public.acc_item_save(jsonb_build_object(
        'client_id', d.client_id, 'name', coalesce(nullif(trim(l->'new_item'->>'name'), ''), dl.description),
        'sku', l->'new_item'->>'sku', 'barcode', l->'new_item'->>'barcode',
        'unit', coalesce(nullif(l->'new_item'->>'unit', ''), dl.unit), 'vat_code', dl.vat_code,
        'purchase_price', case when d.kind = 'purchase' and nullif(l->>'unit_cost', '') is not null then round(greatest((l->>'unit_cost')::numeric, 0), 4)
                               when d.kind = 'purchase' and dl.quantity <> 0 then round(dl.net / dl.quantity, 4) else 0 end,
        'sale_price', case
                        when nullif(l->'new_item'->>'sale_price', '') is not null then round(greatest((l->'new_item'->>'sale_price')::numeric, 0), 2)
                        when d.kind = 'sale' and dl.quantity <> 0
                          then round(dl.net / dl.quantity * (1 + case dl.vat_code when 'E' then 0.18 when 'D' then 0.08 else 0 end), 2)
                        else 0 end));
    end if;
    continue when v_item is null;
    if not exists (select 1 from public.acc_items where id = v_item and client_id = d.client_id) then
      raise exception 'Artikulli nuk u gjet' using errcode = 'P0002';
    end if;
    v_qty := coalesce(nullif(l->>'qty', '')::numeric, dl.quantity);
    continue when v_qty = 0;
    insert into public.acc_stock_moves (client_id, item_id, warehouse_id, move_date, kind, qty, unit_cost, doc_id, doc_line_id, note, created_by)
    values (d.client_id, v_item, v_wh, d.doc_date, case when v_sign > 0 then 'in' else 'out' end, v_sign * abs(v_qty),
            case when v_sign > 0 and nullif(l->>'unit_cost', '') is not null then round(greatest((l->>'unit_cost')::numeric, 0), 4)
                 when v_sign > 0 and dl.quantity <> 0 then round(abs(dl.net / dl.quantity), 4) end,
            d.id, dl.id, left(coalesce(d.doc_no, '') || ' ' || dl.description, 200), auth.uid());
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- acc_stock_doc_lines is in acc_perm_rpc: put its permission check back
select public._acc_apply_rpc_perms();
