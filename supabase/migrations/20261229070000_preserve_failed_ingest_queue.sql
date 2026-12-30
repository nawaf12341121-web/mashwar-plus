-- Keep failed ingest messages available for diagnosis and manual recovery.
-- Successful queue rows are still purged after 24 hours.
-- Failed rows are retained for 30 days; pending rows are never purged by this function.
create or replace function public.cleanup_expired_ingest_data()
returns table(deleted_queue integer, deleted_unlinked_messages integer)
language plpgsql
set search_path to ''
as $function$
begin
  delete from public.ingest_queue
  where
    (status = 'processed' and created_at < now() - interval '24 hours')
    or
    (status = 'failed' and created_at < now() - interval '30 days');
  get diagnostics deleted_queue = row_count;

  delete from public.incoming_messages im
  where im.created_at < now() - interval '24 hours'
    and not exists (
      select 1
      from public.trips t
      where t.incoming_message_id = im.id
    );
  get diagnostics deleted_unlinked_messages = row_count;

  return next;
end;
$function$;
