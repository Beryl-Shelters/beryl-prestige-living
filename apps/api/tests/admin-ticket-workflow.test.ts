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
  await db.exec("reset role");
});
