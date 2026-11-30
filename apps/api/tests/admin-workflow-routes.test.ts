import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { authConfigSchema } from "../src/auth/config.js";
import { AuthCipher, hashToken } from "../src/auth/crypto.js";
import { adminConfigSchema } from "../src/admin/config.js";
import type { AdminRepository, AdminProfile, StoredAdminSession } from "../src/admin/repository.js";
import type { AdminIdentity } from "../src/admin/identity.js";
import type { AdminWorkflowRepository, AdminTicketDetail } from "../src/admin/workflow-repository.js";

test("admin workflow routes authenticate, authorize and derive the actor from the session",async t=>{
  const auth=authConfigSchema.parse({webOrigin:"http://localhost:3000",apiOrigin:"http://localhost:4000",supabaseUrl:"https://example.supabase.co",anonKey:"anon",serviceKey:"service",encryptionKey:randomBytes(32).toString("base64"),cookieSecure:false,production:false});
  const admin=adminConfigSchema.parse({appOrigin:"http://localhost:3001",resendApiKey:"test",inviteFrom:"Beryl <admin@example.test>",production:false});
  const superId=randomUUID(),regularId=randomUUID(),ticketId=randomUUID(),invitationId=randomUUID(),token="workflow-test-token";
  const profiles=new Map<string,AdminProfile>([
    [superId,{userId:superId,fullName:"Super Admin",email:"super@example.test",phone:"+2348031111111",department:"MANAGEMENT",role:"SUPER_ADMIN",active:true}],
    [regularId,{userId:regularId,fullName:"Tech Admin",email:"tech@example.test",phone:"+2348032222222",department:"TECH",role:"ADMIN",active:true}],
  ]);
  let caller=regularId;
  const stored:StoredAdminSession={token_hash:hashToken(token),user_id:regularId,encrypted_tokens:new AuthCipher(auth.encryptionKey).seal({userId:regularId,accessToken:"token",refreshToken:"refresh",expiresAt:Date.now()/1000+3600},"admin-provider-tokens"),expires_at:new Date(Date.now()+3600000).toISOString(),refresh_lock:null};
  const repository={profile:async(id:string)=>profiles.get(id)??null,readSession:async(hash:string)=>hash===stored.token_hash?{...stored,user_id:caller,encrypted_tokens:new AuthCipher(auth.encryptionKey).seal({userId:caller,accessToken:"token",refreshToken:"refresh",expiresAt:Date.now()/1000+3600},"admin-provider-tokens")}:null} as unknown as AdminRepository;
  const identity={validate:async()=>{}} as unknown as AdminIdentity;
  const detail={id:ticketId,ticketNumber:"42",subject:"Help",status:"OPEN",lastActivityAt:new Date().toISOString(),createdAt:new Date().toISOString(),resolvedAt:null,customerName:"Ada",customerEmail:"ada@example.test",assignedAdminId:null,assignedAdminName:null,assignedDepartment:null,pickedUpBy:null,latestMessagePreview:"Hello",messages:[]} as AdminTicketDetail;
  const calls:{action:string;actor:string;value?:string}[]=[];
  const workflow={
    accounts:async(actor:string)=>{calls.push({action:"accounts",actor});return{items:[]};},
    invitations:async(actor:string)=>{calls.push({action:"invitations",actor});return{items:[]};},
    revokeInvitation:async(actor:string,id:string)=>{calls.push({action:"revokeInvitation",actor,value:id});return{id,status:"REVOKED"};},
    access:async(actor:string,target:string,action:string)=>{calls.push({action,actor,value:target});return{userId:target};},
    tickets:async(actor:string,offset:number)=>{calls.push({action:"tickets",actor,value:String(offset)});return{items:[],total:0,open:0,unassigned:0,hasMore:false};},
    ticket:async(actor:string,id:string)=>{calls.push({action:"ticket",actor,value:id});return detail;},
    claim:async(actor:string,id:string)=>{calls.push({action:"claim",actor,value:id});return detail;},
    assign:async(actor:string,id:string,target:string)=>{calls.push({action:"assign",actor,value:target});return detail;},
    routeDepartment:async(actor:string,id:string,department:string)=>{calls.push({action:"department",actor,value:department});return detail;},
    reply:async(actor:string,id:string,message:string)=>{calls.push({action:"reply",actor,value:message});return detail;},
    resolve:async(actor:string,id:string)=>{calls.push({action:"resolve",actor,value:id});return detail;},
    typing:async(actor:string)=>{calls.push({action:"typing",actor});return{typing:false,name:null};},
    setTyping:async(actor:string,id:string)=>{calls.push({action:"setTyping",actor,value:id});},
  } as unknown as AdminWorkflowRepository;
  const server=createApp({webAppUrl:auth.webOrigin,auth,admin,adminRepository:repository,adminIdentity:identity,adminWorkflowRepository:workflow}).listen(0,"127.0.0.1");
  await new Promise<void>(resolve=>server.once("listening",resolve));
  t.after(()=>new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();}));
  const address=server.address();assert(address&&typeof address!=="string");
  async function request(path:string,body?:object,cookie=true,origin=admin.appOrigin){const response=await fetch(`http://127.0.0.1:${address.port}/api/v1/admin${path}`,{method:body?"POST":"GET",headers:{Origin:origin,"Content-Type":"application/json",...(cookie?{Cookie:`beryl_admin=${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});return{status:response.status,payload:await response.json()};}
  assert.equal((await request("/tickets",undefined,false)).status,401);
  assert.equal((await request("/invitations",undefined,false)).status,401);
  assert.equal((await request("/invitations")).status,200);
  assert.equal(calls.at(-1)?.actor,regularId);
  assert.equal((await request(`/invitations/${invitationId}/revoke`,{},false)).status,401);
  assert.equal((await request("/invitations/not-a-uuid/revoke",{})).status,400);
  assert.equal((await request(`/invitations/${invitationId}/revoke`,{})).status,200);
  assert.deepEqual(calls.at(-1),{action:"revokeInvitation",actor:regularId,value:invitationId});
  assert.equal((await request("/tickets")).status,200);
  assert.equal(calls.at(-1)?.actor,regularId);
  assert.equal(calls.at(-1)?.value,"0");
  assert.equal((await request("/tickets?offset=100")).status,200);
  assert.equal(calls.at(-1)?.value,"100");
  assert.equal((await request(`/accounts/${superId}/access`,{action:"SUSPEND"})).status,403);
  assert.equal((await request(`/tickets/${ticketId}/assign`,{adminId:superId,actorId:superId})).status,400);
  assert.equal((await request(`/tickets/${ticketId}/assign`,{adminId:superId})).status,200);
  assert.equal(calls.at(-1)?.actor,regularId);
  assert.equal((await request(`/tickets/${ticketId}/department`,{department:"TECH"})).status,200);
  assert.equal((await request(`/tickets/${ticketId}/messages`,{message:"Hello"})).status,201);
  assert.equal((await request(`/tickets/${ticketId}/typing`)).status,200);
  assert.equal((await request(`/tickets/${ticketId}/typing`,{typing:true})).status,200);
  assert.equal((await request(`/tickets/${ticketId}/resolve`,{},true,"https://evil.example")).status,403);
  caller=superId;
  assert.equal((await request(`/accounts/${regularId}/access`,{action:"SUSPEND"})).status,200);
  assert.equal(calls.at(-1)?.actor,superId);
});
