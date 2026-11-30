begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Keep unaccepted invitations visible, including expired and revoked links.
-- Accepted invitations are represented by their admin_profiles row instead.
create function public.list_admin_invitations(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_super boolean; v_items jsonb;
begin
  select admin_role='SUPER_ADMIN' into v_super from public.admin_profiles
    where user_id=p_actor and active and removed_at is null;
  if not found then raise exception using errcode='42501',message='Active Admin required'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',i.id,'fullName',i.full_name,'email',i.email,'department',i.department,
    'role',i.admin_role,'invitedAt',i.created_at,'expiresAt',i.expires_at,
    'status',case when i.revoked_at is not null then 'REVOKED'
      when i.expires_at<=clock_timestamp() then 'EXPIRED' else 'PENDING' end)
    order by i.created_at desc,i.id desc),'[]'::jsonb) into v_items
  from public.admin_invitations i
  where i.accepted_at is null and (v_super or i.invited_by=p_actor);
  return jsonb_build_object('items',v_items);
end $$;

create function public.revoke_admin_invitation(p_actor uuid,p_id uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_invitation public.admin_invitations%rowtype;
begin
  if not exists(select 1 from public.admin_profiles where user_id=p_actor and active
    and removed_at is null) then
    raise exception using errcode='42501',message='Active Admin required';
  end if;
  select i.* into v_invitation from public.admin_invitations i
    where i.id=p_id and (i.invited_by=p_actor or exists(
      select 1 from public.admin_profiles a where a.user_id=p_actor and a.admin_role='SUPER_ADMIN'))
    for update;
  if not found or v_invitation.accepted_at is not null then
    raise exception using errcode='P0002',message='Pending invitation not found';
  end if;
  if v_invitation.revoked_at is not null then
    raise exception using errcode='PI409',message='Invitation is already revoked';
  end if;
  if v_invitation.acceptance_claim_until>clock_timestamp() then
    raise exception using errcode='PI409',message='Invitation acceptance is in progress';
  end if;
  update public.admin_invitations set revoked_at=clock_timestamp(),
    acceptance_claim=null,acceptance_claim_until=null,updated_at=clock_timestamp()
    where id=p_id;
  return jsonb_build_object('id',p_id,'status','REVOKED');
end $$;

revoke all on function public.list_admin_invitations(uuid),
  public.revoke_admin_invitation(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.list_admin_invitations(uuid),
  public.revoke_admin_invitation(uuid,uuid) to service_role;
commit;
