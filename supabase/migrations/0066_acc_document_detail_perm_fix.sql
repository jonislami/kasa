-- =====================================================================
-- 0066 – Fix of 0065: opening a document (acc_document_detail) failed with
--   'column reference "d.kind" is ambiguous': the permission check used the alias "d",
--   which is also the function's own variable. The check now uses its own alias.
-- =====================================================================
update public.acc_perm_rpc
   set check_sql = 'public._acc_require_doc_read((select x_doc.kind from public.acc_documents x_doc where x_doc.id = p_id))'
 where fn = 'acc_document_detail';

select public._acc_apply_rpc_perms();
