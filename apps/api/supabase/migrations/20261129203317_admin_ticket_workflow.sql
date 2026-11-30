begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Keep historical administrators and messages for audit; removal revokes access.
alter table public.admin_profiles add column removed_at timestamptz;
alter table public.customer_tickets
  add column assigned_admin_id uuid references public.admin_profiles(user_id) on delete restrict,
  add column assigned_department text check (assigned_department in ('TECH','MANAGEMENT')),
  add column picked_up_by uuid references public.admin_profiles(user_id) on delete restrict,
  add column picked_up_at timestamptz;
alter table public.customer_tickets add constraint ticket_pickup_state
  check ((picked_up_by is null) = (picked_up_at is null));
create index customer_tickets_admin_activity on public.customer_tickets(updated_at desc,id desc);
create index customer_tickets_open_assignee on public.customer_tickets(assigned_admin_id)
  where status='OPEN' and assigned_admin_id is not null;
alter table public.customer_ticket_messages
  add column admin_user_id uuid references public.admin_profiles(user_id) on delete restrict;
create index customer_ticket_messages_admin_author on public.customer_ticket_messages(admin_user_id)
  where admin_user_id is not null;

create or replace function public.guard_customer_ticket_message() returns trigger
language plpgsql set search_path=public,pg_temp as $$
declare v_activity timestamptz;
begin
  if tg_op='INSERT' then
    select updated_at into v_activity from public.customer_tickets where id=new.ticket_id for update;
    if not found then raise exception using errcode='23503',message='Ticket not found'; end if;
    new.created_at:=greatest(clock_timestamp(),v_activity+interval '1 microsecond');
    new.read_by_customer_at:=null;
    update public.customer_tickets set updated_at=new.created_at where id=new.ticket_id;
  elsif (new.id,new.ticket_id,new.sender_type,new.body,new.created_at,new.admin_user_id) is distinct from
        (old.id,old.ticket_id,old.sender_type,old.body,old.created_at,old.admin_user_id)
     or (old.read_by_customer_at is not null and new.read_by_customer_at is distinct from old.read_by_customer_at) then
    raise exception using errcode='23514',message='Message is immutable';
  end if;
  return new;
end $$;

create table public.admin_access_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.admin_profiles(user_id),
  target_id uuid not null references public.admin_profiles(user_id),
  action text not null check (action in ('SUSPEND','RESTORE','REMOVE')),
  created_at timestamptz not null default clock_timestamp()
);
alter table public.admin_access_events enable row level security;
revoke all on public.admin_access_events from public,anon,authenticated,service_role;

create table public.customer_ticket_typing (
  ticket_id uuid not null references public.customer_tickets(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  actor_type text not null check (actor_type in ('CUSTOMER','ADMIN')),
  expires_at timestamptz not null,
  primary key (ticket_id,actor_id,actor_type)
);
create index ticket_typing_expiry on public.customer_ticket_typing(expires_at);
alter table public.customer_ticket_typing enable row level security;
revoke all on public.customer_ticket_typing from public,anon,authenticated,service_role;

create function public.list_admin_accounts(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_super boolean; v_rows jsonb;
begin
  select admin_role='SUPER_ADMIN' into v_super from public.admin_profiles where user_id=p_actor and active and removed_at is null;
  if not found then raise exception using errcode='42501',message='Active Admin required'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('userId',a.user_id,'fullName',a.full_name,
    'email',case when v_super then a.email else null end,'department',a.department,'role',a.admin_role,
    'active',a.active,'removedAt',a.removed_at,'acceptedAt',a.accepted_at)
    order by a.full_name,a.user_id),'[]'::jsonb) into v_rows
    from public.admin_profiles a where v_super or (a.active and a.removed_at is null);
  return jsonb_build_object('items',v_rows);
end $$;

create function public.set_admin_access(p_actor uuid,p_target uuid,p_action text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_target public.admin_profiles%rowtype; v_result jsonb;
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor and active and removed_at is null and admin_role='SUPER_ADMIN')
    then raise exception using errcode='42501',message='Super Admin required'; end if;
  if p_target=p_actor or p_action not in ('SUSPEND','RESTORE','REMOVE') then
    raise exception using errcode='23514',message='Invalid admin access change'; end if;
  select * into v_target from public.admin_profiles where user_id=p_target for update;
  if not found then raise exception using errcode='P0002',message='Admin not found'; end if;
  if v_target.admin_role='SUPER_ADMIN' and v_target.active and p_action in ('SUSPEND','REMOVE') and
    (select count(*) from public.admin_profiles where admin_role='SUPER_ADMIN' and active and removed_at is null)<=1 then
    raise exception using errcode='23514',message='The last active Super Admin cannot be disabled'; end if;
  if v_target.removed_at is not null or (p_action='RESTORE' and v_target.active) or
     (p_action in ('SUSPEND','REMOVE') and not v_target.active) then
    raise exception using errcode='23514',message='Admin access is already in that state'; end if;
  update public.admin_profiles set active=p_action='RESTORE',
    removed_at=case when p_action='REMOVE' then clock_timestamp() else removed_at end
    where user_id=p_target;
  if p_action<>'RESTORE' then
    delete from public.admin_auth_sessions where user_id=p_target;
    update public.customer_tickets set assigned_admin_id=null,picked_up_by=null,picked_up_at=null,
      updated_at=clock_timestamp() where assigned_admin_id=p_target and status='OPEN';
  end if;
  insert into public.admin_access_events(actor_id,target_id,action) values(p_actor,p_target,p_action);
  select jsonb_build_object('userId',user_id,'fullName',full_name,'email',email,'department',department,
    'role',admin_role,'active',active,'removedAt',removed_at,'acceptedAt',accepted_at) into v_result
    from public.admin_profiles where user_id=p_target;
  return v_result;
end $$;

create function public.list_admin_tickets(p_actor uuid,p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_rows jsonb; v_total integer; v_open integer; v_unassigned integer;
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor and active and removed_at is null)
    then raise exception using errcode='42501',message='Active Admin required'; end if;
  if p_offset is null or p_offset<0 or p_offset>1000000 then
    raise exception using errcode='23514',message='Invalid ticket page'; end if;
  select count(*),count(*) filter(where status='OPEN'),
    count(*) filter(where status='OPEN' and assigned_admin_id is null)
    into v_total,v_open,v_unassigned from public.customer_tickets;
  select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'ticketNumber',q.ticket_number::text,
    'subject',q.subject,'status',q.status,'lastActivityAt',q.updated_at,
    'customerName',q.customer_name,'assignedAdminId',q.assigned_admin_id,'assignedAdminName',q.admin_name,
    'assignedDepartment',q.assigned_department,
    'latestMessagePreview',q.preview) order by q.updated_at desc,q.id desc),'[]'::jsonb) into v_rows
  from (select t.*,btrim(concat_ws(' ',c.first_name,c.last_name)) as customer_name,
    a.full_name as admin_name,
    (select coalesce(nullif(left(m.body,160),''),att.filename) from public.customer_ticket_messages m
      left join public.customer_ticket_attachments att on att.message_id=m.id
      where m.ticket_id=t.id order by m.created_at desc,m.id desc limit 1) as preview
    from public.customer_tickets t join public.customer_profiles c on c.id=t.user_id
    left join public.admin_profiles a on a.user_id=t.assigned_admin_id
    order by t.updated_at desc,t.id desc limit 100 offset p_offset) q;
  return jsonb_build_object('items',v_rows,'total',v_total,'open',v_open,
    'unassigned',v_unassigned,'hasMore',v_total>p_offset+100);
end $$;

create function public.read_admin_ticket(p_actor uuid,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_result jsonb;
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor and active and removed_at is null)
    then raise exception using errcode='42501',message='Active Admin required'; end if;
  select jsonb_build_object('id',t.id,'ticketNumber',t.ticket_number::text,'subject',t.subject,
    'status',t.status,'createdAt',t.created_at,'lastActivityAt',t.updated_at,'resolvedAt',t.resolved_at,
    'customerName',btrim(concat_ws(' ',c.first_name,c.last_name)),'customerEmail',c.email,
    'assignedAdminId',t.assigned_admin_id,'assignedAdminName',assignee.full_name,
    'assignedDepartment',t.assigned_department,
    'pickedUpBy',t.picked_up_by,
    'messages',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'senderType',m.sender_type,
      'body',m.body,'createdAt',m.created_at,'readByCustomerAt',m.read_by_customer_at,
      'adminName',author.full_name,'attachments',coalesce((select jsonb_agg(jsonb_build_object(
        'id',att.id,'filename',att.filename,'mimeType',att.mime_type,'sizeBytes',att.size_bytes))
        from public.customer_ticket_attachments att where att.message_id=m.id),'[]'::jsonb)) order by m.created_at,m.id)
      from public.customer_ticket_messages m left join public.admin_profiles author on author.user_id=m.admin_user_id
      where m.ticket_id=t.id),'[]'::jsonb)) into v_result
    from public.customer_tickets t join public.customer_profiles c on c.id=t.user_id
    left join public.admin_profiles assignee on assignee.user_id=t.assigned_admin_id where t.id=p_id;
  if v_result is null then raise exception using errcode='P0002',message='Ticket not found'; end if;
  return v_result;
end $$;

create function public.claim_admin_ticket(p_actor uuid,p_id uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor and active and removed_at is null)
    then raise exception using errcode='42501',message='Active Admin required'; end if;
  update public.customer_tickets set assigned_admin_id=p_actor,
    assigned_department=(select department from public.admin_profiles where user_id=p_actor),
    picked_up_by=p_actor,picked_up_at=clock_timestamp(),updated_at=clock_timestamp()
    where id=p_id and status='OPEN';
  if not found then raise exception using errcode='PT409',message='Ticket is resolved or missing'; end if;
  return public.read_admin_ticket(p_actor,p_id);
end $$;

create function public.assign_admin_ticket(p_actor uuid,p_id uuid,p_target uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor and active and removed_at is null)
    then raise exception using errcode='42501',message='Active Admin required'; end if;
  if not exists(select 1 from public.admin_profiles where user_id=p_target and active and removed_at is null)
    then raise exception using errcode='23514',message='Choose an active Admin'; end if;
  update public.customer_tickets set assigned_admin_id=p_target,
    assigned_department=(select department from public.admin_profiles where user_id=p_target),
    picked_up_by=case when p_target=p_actor then p_actor else null end,
    picked_up_at=case when p_target=p_actor then clock_timestamp() else null end,
    updated_at=clock_timestamp() where id=p_id and status='OPEN';
  if not found then raise exception using errcode='PT409',message='Ticket is resolved or missing'; end if;
  return public.read_admin_ticket(p_actor,p_id);
end $$;

create function public.route_admin_ticket_department(p_actor uuid,p_id uuid,p_department text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor and active and removed_at is null)
    then raise exception using errcode='42501',message='Active Admin required'; end if;
  if p_department not in ('TECH','MANAGEMENT') then
    raise exception using errcode='23514',message='Choose a department'; end if;
  update public.customer_tickets set assigned_admin_id=null,assigned_department=p_department,
    picked_up_by=null,picked_up_at=null,updated_at=clock_timestamp()
    where id=p_id and status='OPEN';
  if not found then raise exception using errcode='PT409',message='Ticket is resolved or missing'; end if;
  return public.read_admin_ticket(p_actor,p_id);
end $$;

create function public.reply_admin_ticket(p_actor uuid,p_id uuid,p_message text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_status text;
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor and active and removed_at is null)
    then raise exception using errcode='42501',message='Active Admin required'; end if;
  select status into v_status from public.customer_tickets where id=p_id for update;
  if not found then raise exception using errcode='P0002',message='Ticket not found'; end if;
  if v_status='RESOLVED' then raise exception using errcode='PT409',message='Ticket is resolved'; end if;
  if p_message is null or char_length(btrim(p_message)) not between 1 and 3000 then
    raise exception using errcode='23514',message='Enter a message'; end if;
  update public.customer_tickets set assigned_admin_id=p_actor,
    assigned_department=(select department from public.admin_profiles where user_id=p_actor),
    picked_up_by=p_actor,picked_up_at=clock_timestamp() where id=p_id;
  insert into public.customer_ticket_messages(ticket_id,sender_type,body,admin_user_id)
    values(p_id,'SUPPORT',btrim(p_message),p_actor);
  return public.read_admin_ticket(p_actor,p_id);
end $$;

create function public.resolve_admin_ticket(p_actor uuid,p_id uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor and active and removed_at is null)
    then raise exception using errcode='42501',message='Active Admin required'; end if;
  update public.customer_tickets set status='RESOLVED',resolved_at=clock_timestamp(),updated_at=clock_timestamp()
    where id=p_id and status='OPEN';
  if not found then raise exception using errcode='PT409',message='Ticket is already resolved or missing'; end if;
  return public.read_admin_ticket(p_actor,p_id);
end $$;

create function public.read_admin_ticket_attachment(p_actor uuid,p_id uuid,p_attachment uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_result jsonb;
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor and active and removed_at is null)
    then raise exception using errcode='42501',message='Active Admin required'; end if;
  select jsonb_build_object('public_id',a.public_id,'resource_type','raw','delivery_type','authenticated',
    'url','','mime_type',a.mime_type,'size_bytes',a.size_bytes,'filename',a.filename)
    into v_result from public.customer_ticket_attachments a
    join public.customer_ticket_messages m on m.id=a.message_id where m.ticket_id=p_id and a.id=p_attachment;
  if v_result is null then raise exception using errcode='P0002',message='Attachment not found'; end if;
  return v_result;
end $$;

create function public.set_ticket_typing(p_actor uuid,p_id uuid,p_type text,p_typing boolean) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if p_type='ADMIN' then
    if not exists(select 1 from public.admin_profiles where user_id=p_actor and active and removed_at is null)
      then raise exception using errcode='42501',message='Active Admin required'; end if;
  elsif p_type='CUSTOMER' then
    if not exists(select 1 from public.customer_tickets where id=p_id and user_id=p_actor)
      then raise exception using errcode='42501',message='Ticket access denied'; end if;
  else raise exception using errcode='23514',message='Invalid typing actor'; end if;
  if not exists(select 1 from public.customer_tickets where id=p_id and status='OPEN') then
    raise exception using errcode='PT409',message='Ticket is resolved'; end if;
  if p_typing then
    insert into public.customer_ticket_typing(ticket_id,actor_id,actor_type,expires_at)
      values(p_id,p_actor,p_type,clock_timestamp()+interval '6 seconds')
      on conflict(ticket_id,actor_id,actor_type) do update set expires_at=excluded.expires_at;
  else delete from public.customer_ticket_typing where ticket_id=p_id and actor_id=p_actor and actor_type=p_type; end if;
end $$;

create function public.read_ticket_typing(p_actor uuid,p_id uuid,p_type text) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_result jsonb;
begin
  if p_type='ADMIN' then
    if not exists(select 1 from public.admin_profiles where user_id=p_actor and active and removed_at is null)
      then raise exception using errcode='42501',message='Active Admin required'; end if;
  elsif p_type='CUSTOMER' then
    if not exists(select 1 from public.customer_tickets where id=p_id and user_id=p_actor)
      then raise exception using errcode='42501',message='Ticket access denied'; end if;
  else raise exception using errcode='23514',message='Invalid typing actor'; end if;
  select jsonb_build_object('typing',exists(select 1 from public.customer_ticket_typing y
    join public.customer_tickets t on t.id=y.ticket_id
    where y.ticket_id=p_id and y.actor_type<>p_type and y.expires_at>clock_timestamp()
      and (p_type='ADMIN' or t.picked_up_by=y.actor_id)),
    'name',case when p_type='CUSTOMER' then (select a.full_name from public.customer_ticket_typing y
      join public.admin_profiles a on a.user_id=y.actor_id
      join public.customer_tickets t on t.id=y.ticket_id and t.picked_up_by=y.actor_id
      where y.ticket_id=p_id and y.actor_type='ADMIN'
        and y.expires_at>clock_timestamp() order by y.expires_at desc limit 1) else null end) into v_result;
  return v_result;
end $$;

-- Existing customer RPC retains the ownership check and gains agent attribution.
create or replace function public.read_customer_ticket(p_owner uuid,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_result jsonb;
begin
  select jsonb_build_object('id',t.id,'ticketNumber',t.ticket_number::text,'subject',t.subject,
    'status',t.status,'resolvedAt',t.resolved_at,'createdAt',t.created_at,'lastActivityAt',t.updated_at,
    'assignedAdminName',case when t.picked_up_by is not null then assignee.full_name else null end,
    'messages',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'senderType',m.sender_type,'body',m.body,
      'createdAt',m.created_at,'readByCustomerAt',m.read_by_customer_at,'adminName',author.full_name,
      'attachments',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'filename',a.filename,'mimeType',a.mime_type,'sizeBytes',a.size_bytes))
        from public.customer_ticket_attachments a where a.message_id=m.id),'[]'::jsonb)) order by m.created_at,m.id)
      from public.customer_ticket_messages m left join public.admin_profiles author on author.user_id=m.admin_user_id
      where m.ticket_id=t.id),'[]'::jsonb)) into v_result
    from public.customer_tickets t left join public.admin_profiles assignee on assignee.user_id=t.picked_up_by
    where t.id=p_id and t.user_id=p_owner;
  if v_result is null then raise exception using errcode='P0002',message='Ticket not found'; end if;
  return v_result;
end $$;

revoke all on function public.list_admin_accounts(uuid),public.set_admin_access(uuid,uuid,text),
  public.list_admin_tickets(uuid,integer),public.read_admin_ticket(uuid,uuid),public.claim_admin_ticket(uuid,uuid),
  public.assign_admin_ticket(uuid,uuid,uuid),public.route_admin_ticket_department(uuid,uuid,text),
  public.reply_admin_ticket(uuid,uuid,text),
  public.resolve_admin_ticket(uuid,uuid),public.read_admin_ticket_attachment(uuid,uuid,uuid),
  public.set_ticket_typing(uuid,uuid,text,boolean),public.read_ticket_typing(uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function public.list_admin_accounts(uuid),public.set_admin_access(uuid,uuid,text),
  public.list_admin_tickets(uuid,integer),public.read_admin_ticket(uuid,uuid),public.claim_admin_ticket(uuid,uuid),
  public.assign_admin_ticket(uuid,uuid,uuid),public.route_admin_ticket_department(uuid,uuid,text),
  public.reply_admin_ticket(uuid,uuid,text),
  public.resolve_admin_ticket(uuid,uuid),public.read_admin_ticket_attachment(uuid,uuid,uuid),
  public.set_ticket_typing(uuid,uuid,text,boolean),public.read_ticket_typing(uuid,uuid,text)
  to service_role;
commit;
