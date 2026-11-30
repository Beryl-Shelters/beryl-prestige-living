import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("admin ticket workflow preserves customer ownership and enforces access",async t=>{
  const db=new PGlite();t.after(()=>db.close());
  await db.exec("create schema auth; create function auth.uid() returns uuid language sql stable as 'select null::uuid'; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb default '{}',raw_user_meta_data jsonb default '{}'); create role anon; create role authenticated; create role service_role bypassrls;");
  for(const file of [
    "202609060001_customer_auth_foundation.sql",
    "202609110001_customer_tickets.sql",
    "202609120001_ticket_attachments_overview.sql",
    "202609270001_customer_ticket_lifecycle.sql",
    "202609270003_admin_invitations.sql",
    "20261129203317_admin_ticket_workflow.sql",
    "202611300001_admin_invitation_status.sql",
  ])await db.exec(await readFile(new URL(`../supabase/migrations/${file}`,import.meta.url),"utf8"));
  const superId=randomUUID(),adminId=randomUUID(),customerId=randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values($1,'super@example.test',now(),$2),($3,'admin@example.test',now(),$2)",[superId,{account_domain:"ADMIN"},adminId]);
  await db.query("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,'customer@example.test',now(),$2)",[customerId,{first_name:"Ada",last_name:"Okafor",country_code:"+234",phone_number:"8031234567",phone_number_normalized:"+2348031234567",account_type:"INVESTOR",profile_type:"PERSONAL"}]);
  await db.query("insert into admin_profiles(user_id,full_name,email,phone_normalized,department,admin_role,accepted_at) values($1,'Super Admin','super@example.test','+2348031111111','MANAGEMENT','SUPER_ADMIN',now()),($2,'Tech Admin','admin@example.test','+2348032222222','TECH','ADMIN',now())",[superId,adminId]);
  const rpc=async<T>(name:string,args:unknown[]):Promise<T>=>
    (await db.query<{value:T}>(`select public.${name}(${args.map((_,index)=>`$${index+1}`).join(",")}) as value`,args)).rows[0]!.value;
  const ticket=await rpc<{id:string}>("create_customer_ticket",[customerId,"Need help","Hello there"]);
  const team=await rpc<{items:{email:string|null}[]}>("list_admin_accounts",[adminId]);
  assert.equal(team.items.every(item=>item.email===null),true);
  const inviteHash="a".repeat(64);
  const pending=await rpc<{id:string}>("reserve_admin_invitation",[superId,"Pending Admin","pending@example.test","+2348033333333","TECH","ADMIN",inviteHash,172800]);
  const listed=await rpc<{items:{id:string;email:string;status:string}[]}>("list_admin_invitations",[superId]);
  assert.deepEqual(listed.items.map(item=>({id:item.id,email:item.email,status:item.status})),[{id:pending.id,email:"pending@example.test",status:"PENDING"}]);
  assert.equal((await rpc<{items:unknown[]}>("list_admin_invitations",[adminId])).items.length,0);
  await assert.rejects(rpc("revoke_admin_invitation",[adminId,pending.id]),/Pending invitation not found/);
  await db.query("update admin_invitations set expires_at=now()-interval '1 second' where id=$1",[pending.id]);
  assert.equal((await rpc<{items:{status:string}[]}>("list_admin_invitations",[superId])).items[0]?.status,"EXPIRED");
  await rpc("revoke_admin_invitation",[superId,pending.id]);
  assert.equal((await rpc<{items:{status:string}[]}>("list_admin_invitations",[superId])).items[0]?.status,"REVOKED");
  await assert.rejects(rpc("preview_admin_invitation",[inviteHash]),/invalid or expired/);
  await assert.rejects(rpc("revoke_admin_invitation",[superId,pending.id]),/already revoked/);
  const inviteeId=randomUUID(),nextHash="b".repeat(64),claim=randomUUID();
  await db.query("insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values($1,'pending@example.test',now(),$2)",[inviteeId,{account_domain:"ADMIN_INVITED"}]);
  await rpc("reserve_admin_invitation",[superId,"Pending Admin","pending@example.test","+2348033333333","TECH","ADMIN",nextHash,172800]);
  await db.query("update admin_invitations set auth_user_id=$2 where id=$1",[pending.id,inviteeId]);
  await rpc("claim_admin_invitation",[nextHash,claim]);
  await assert.rejects(rpc("revoke_admin_invitation",[superId,pending.id]),/acceptance is in progress/);
  await rpc("accept_admin_invitation",[nextHash,claim,inviteeId]);
  assert.equal((await rpc<{items:unknown[]}>("list_admin_invitations",[superId])).items.length,0);
  assert.equal((await rpc<{items:{email:string}[]}>("list_admin_accounts",[superId])).items.some(item=>item.email==="pending@example.test"),true);
  await assert.rejects(rpc("revoke_admin_invitation",[superId,pending.id]),/Pending invitation not found/);
  const senderInvite=randomUUID();
  await db.query("insert into admin_invitations(id,email,full_name,phone_normalized,department,admin_role,token_hash,expires_at,invited_by) values($1,'sender@example.test','Sender Invite','+2348034444444','TECH','ADMIN',$2,now()+interval '2 days',$3)",[senderInvite,"c".repeat(64),adminId]);
  assert.equal((await rpc<{items:{id:string}[]}>("list_admin_invitations",[adminId])).items[0]?.id,senderInvite);
  await rpc("revoke_admin_invitation",[adminId,senderInvite]);
  assert.equal((await rpc<{items:{status:string}[]}>("list_admin_invitations",[adminId])).items[0]?.status,"REVOKED");
  const inbox=await rpc<{items:unknown[];total:number;open:number;unassigned:number;hasMore:boolean}>("list_admin_tickets",[adminId]);
  assert.equal(inbox.items.length,1);
  assert.deepEqual([inbox.total,inbox.open,inbox.unassigned,inbox.hasMore],[1,1,1,false]);
  assert.equal((await rpc<{items:unknown[]}>("list_admin_tickets",[adminId,1])).items.length,0);
  await assert.rejects(rpc("set_admin_access",[adminId,superId,"SUSPEND"]),/Super Admin required/);
  await assert.rejects(rpc("set_admin_access",[superId,superId,"SUSPEND"]),/Invalid admin access change/);
  const routed=await rpc<{assignedDepartment:string;assignedAdminId:string|null}>("route_admin_ticket_department",[superId,ticket.id,"TECH"]);
  assert.deepEqual({department:routed.assignedDepartment,admin:routed.assignedAdminId},{department:"TECH",admin:null});
  await rpc("assign_admin_ticket",[superId,ticket.id,adminId]);
  assert.equal((await rpc<{assignedAdminName:string;headed?:string}>("read_customer_ticket",[customerId,ticket.id])).assignedAdminName,null);
  await rpc("claim_admin_ticket",[adminId,ticket.id]);
  assert.equal((await rpc<{assignedAdminName:string}>("read_customer_ticket",[customerId,ticket.id])).assignedAdminName,"Tech Admin");
  await rpc("set_ticket_typing",[adminId,ticket.id,"ADMIN",true]);
  assert.deepEqual(await rpc("read_ticket_typing",[customerId,ticket.id,"CUSTOMER"]),{typing:true,name:"Tech Admin"});
  const reply=await rpc<{messages:{senderType:string;adminName:string|null}[]}>("reply_admin_ticket",[adminId,ticket.id,"We can help."]);
  assert.equal(reply.messages.at(-1)?.adminName,"Tech Admin");
  assert.equal((await rpc<{messages:{adminName:string|null}[]}>("read_customer_ticket",[customerId,ticket.id])).messages.at(-1)?.adminName,"Tech Admin");
  await rpc("set_admin_access",[superId,adminId,"SUSPEND"]);
  assert.equal((await rpc<{items:{assignedAdminId:string|null}[]}>("list_admin_tickets",[superId])).items[0]?.assignedAdminId,null);
  await assert.rejects(rpc("read_admin_ticket",[adminId,ticket.id]),/Active Admin required/);
  await rpc("set_admin_access",[superId,adminId,"RESTORE"]);
  await rpc("resolve_admin_ticket",[superId,ticket.id]);
  await assert.rejects(rpc("reply_admin_ticket",[adminId,ticket.id,"Too late"]),/Ticket is resolved/);
  await rpc("set_admin_access",[superId,adminId,"REMOVE"]);
  await assert.rejects(rpc("set_admin_access",[superId,adminId,"RESTORE"]),/already in that state/);
  assert.equal((await rpc<{items:{removedAt:string|null}[]}>("list_admin_accounts",[superId])).items.filter(item=>item.removedAt).length,1);
  await db.exec("set role anon");
  await assert.rejects(rpc("list_admin_tickets",[superId]));
  await assert.rejects(rpc("list_admin_invitations",[superId]));
  await assert.rejects(rpc("revoke_admin_invitation",[superId,pending.id]));
  await db.exec("reset role");
});
