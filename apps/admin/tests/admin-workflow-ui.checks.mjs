import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const origin="http://127.0.0.1:3031";
const require=createRequire(import.meta.url);
const server=spawn(process.execPath,[require.resolve("next/dist/bin/next"),"dev","-H","127.0.0.1","-p","3031"],{cwd:resolve(import.meta.dirname,".."),env:{...process.env,NEXT_PUBLIC_API_BASE_URL:origin},stdio:["ignore","pipe","pipe"]});
let output="";server.stdout.on("data",chunk=>output+=chunk);server.stderr.on("data",chunk=>output+=chunk);
async function ready(){for(let i=0;i<40;i++){try{if((await fetch(`${origin}/login`)).ok)return;}catch{}await delay(500);}throw new Error(output);}

const admins=[
  {userId:"11111111-1111-4111-8111-111111111111",fullName:"Super Admin",email:"super@example.test",department:"MANAGEMENT",role:"SUPER_ADMIN",active:true,removedAt:null,acceptedAt:"2026-10-01T00:00:00Z"},
  {userId:"22222222-2222-4222-8222-222222222222",fullName:"Tech Admin",email:"tech@example.test",department:"TECH",role:"ADMIN",active:true,removedAt:null,acceptedAt:"2026-10-02T00:00:00Z"},
];
const ticket={id:"33333333-3333-4333-8333-333333333333",ticketNumber:"42",subject:"Viewing question",status:"OPEN",lastActivityAt:"2026-11-29T12:00:00Z",createdAt:"2026-11-29T11:00:00Z",resolvedAt:null,customerName:"Ada Okafor",customerEmail:"ada@example.test",assignedAdminId:null,assignedAdminName:null,assignedDepartment:null,pickedUpBy:null,latestMessagePreview:"Can I view tomorrow?",messages:[{id:"44444444-4444-4444-8444-444444444444",senderType:"CUSTOMER",body:"Can I view tomorrow?",createdAt:"2026-11-29T11:00:00Z",adminName:null,attachments:[]}]};
function reply(data,status=200){return{status,contentType:"application/json",body:JSON.stringify(status<400?{success:true,data}:{success:false,error:data})};}
async function setup(context,role){
  const invitations=[{id:"55555555-5555-4555-8555-555555555555",fullName:"Invited Admin",email:"invited@example.test",department:"TECH",role:"ADMIN",invitedAt:"2026-11-29T12:00:00Z",expiresAt:"2026-12-01T12:00:00Z",status:"PENDING"}];
  await context.route("**/api/v1/admin/**",async route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname.replace("/api/v1/admin","");
    const body=request.method()==="POST"?request.postDataJSON():{};
    const user=role==="SUPER_ADMIN"?admins[0]:admins[1];
    if(path==="/auth/me")return route.fulfill(reply({admin:{...user,phone:"+2348000000000"}}));
    if(path==="/accounts")return route.fulfill(reply({items:role==="SUPER_ADMIN"?admins:admins.filter(item=>item.active).map(item=>({...item,email:null}))}));
    if(path==="/invitations")return route.fulfill(reply({items:role==="SUPER_ADMIN"?invitations:[]}));
    if(path===`/invitations/${invitations[0].id}/revoke`){invitations[0].status="REVOKED";return route.fulfill(reply({invitation:{id:invitations[0].id,status:"REVOKED"}}));}
    const account=path.match(/^\/accounts\/([^/]+)\/access$/);
    if(account){if(role!=="SUPER_ADMIN")return route.fulfill(reply({code:"ADMIN_ACCESS_FORBIDDEN",message:"Forbidden"},403));const target=admins.find(item=>item.userId===account[1]);if(!target)return route.fulfill(reply({code:"NOT_FOUND",message:"Missing"},404));target.active=body.action==="RESTORE";target.removedAt=body.action==="REMOVE"?new Date().toISOString():null;return route.fulfill(reply({admin:target}));}
    if(path==="/tickets")return route.fulfill(reply({items:[ticket],total:1,open:ticket.status==="OPEN"?1:0,unassigned:ticket.status==="OPEN"&&!ticket.assignedAdminId?1:0,hasMore:false}));
    if(path===`/tickets/${ticket.id}`)return route.fulfill(reply({ticket}));
    if(path===`/tickets/${ticket.id}/typing`)return route.fulfill(reply(request.method()==="GET"?{typing:true,name:"Ada Okafor"}:{typing:body.typing}));
    if(path===`/tickets/${ticket.id}/claim`){ticket.assignedAdminId=user.userId;ticket.assignedAdminName=user.fullName;ticket.pickedUpBy=user.userId;return route.fulfill(reply({ticket}));}
    if(path===`/tickets/${ticket.id}/assign`){const target=admins.find(item=>item.userId===body.adminId);ticket.assignedAdminId=target.userId;ticket.assignedAdminName=target.fullName;ticket.pickedUpBy=null;return route.fulfill(reply({ticket}));}
    if(path===`/tickets/${ticket.id}/department`){ticket.assignedAdminId=null;ticket.assignedAdminName=null;ticket.assignedDepartment=body.department;ticket.pickedUpBy=null;return route.fulfill(reply({ticket}));}
    if(path===`/tickets/${ticket.id}/messages`){ticket.messages.push({id:crypto.randomUUID(),senderType:"SUPPORT",body:body.message,createdAt:new Date().toISOString(),adminName:user.fullName,attachments:[]});ticket.assignedAdminId=user.userId;ticket.assignedAdminName=user.fullName;ticket.pickedUpBy=user.userId;ticket.latestMessagePreview=body.message;return route.fulfill(reply({ticket},201));}
    if(path===`/tickets/${ticket.id}/resolve`){ticket.status="RESOLVED";ticket.resolvedAt=new Date().toISOString();return route.fulfill(reply({ticket}));}
    return route.abort();
  });
}

let browser;
try{
  await ready();browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true});
  const context=await browser.newContext({serviceWorkers:"block"});await setup(context,"SUPER_ADMIN");
  const page=await context.newPage();page.on("dialog",dialog=>void dialog.accept());
  await page.goto(origin);await page.getByRole("heading",{name:"Admin team"}).waitFor();
  await page.getByText("tech@example.test").waitFor();
  await page.getByText("invited@example.test").waitFor();
  await page.getByText("Pending",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Revoke invite"}).click();
  await page.getByText("Revoked",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Suspend"}).click();await page.getByText("Suspended",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Restore"}).click();await page.getByText("Active",{exact:true}).first().waitFor();
  await page.getByRole("link",{name:"Customer Tickets"}).click();
  await page.getByRole("heading",{name:"Customer Tickets"}).waitFor();
  await page.getByRole("button",{name:/#42 · Viewing question/}).click();
  await page.getByRole("heading",{name:"Viewing question"}).waitFor();
  await page.getByText("Ada Okafor is typing…").waitFor();
  await page.getByRole("button",{name:"Pick up ticket"}).click();
  await page.getByText("Super Admin",{exact:true}).first().waitFor();
  await page.getByRole("combobox",{name:"Route ticket to department"}).selectOption("TECH");
  await page.getByText("Tech queue").first().waitFor();
  await page.getByRole("combobox",{name:"Assign ticket to admin"}).selectOption(admins[1].userId);
  await page.getByText("Tech Admin",{exact:true}).first().waitFor();
  await page.getByLabel("Reply to customer").fill("We can arrange a viewing.");
  await page.getByRole("button",{name:"Send reply"}).click();
  await page.getByText("We can arrange a viewing.").waitFor();
  await page.getByRole("button",{name:"Resolve",exact:true}).click();
  await page.getByText("This ticket is resolved.").waitFor();
  for(const width of [1440,390]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`overflow at ${width}`);}
  await context.close();
  const regular=await browser.newContext({serviceWorkers:"block"});await setup(regular,"ADMIN");
  const adminPage=await regular.newPage();await adminPage.goto(origin);await adminPage.getByRole("heading",{name:"Admin team"}).waitFor();
  assert.equal(await adminPage.getByRole("button",{name:"Invite Admin"}).count(),0);
  assert.equal(await adminPage.locator(".admin-team-table").getByText("tech@example.test").count(),0);
  assert.equal(await adminPage.getByRole("button",{name:"Suspend"}).count(),0);
  assert.equal(await adminPage.getByRole("link",{name:"Customer Tickets"}).count(),1);
  await regular.close();
  const manyTickets=Array.from({length:197},(_,index)=>({
    ...ticket,id:`${String(index+1).padStart(8,"0")}-3333-4333-8333-333333333333`,
    ticketNumber:String(197-index),subject:`Ticket ${197-index}`,status:"OPEN",
    latestMessagePreview:`Message ${197-index}`,
  }));
  const crowded=await browser.newContext({serviceWorkers:"block",viewport:{width:1365,height:520}});
  await setup(crowded,"SUPER_ADMIN");
  await crowded.route("**/api/v1/admin/tickets*",route=>{
    const offset=Number(new URL(route.request().url()).searchParams.get("offset")??0);
    return route.fulfill(reply({items:manyTickets.slice(offset,offset+100),total:197,open:197,unassigned:197,hasMore:offset+100<197}));
  });
  const crowdedPage=await crowded.newPage();
  await crowdedPage.goto(`${origin}/dashboard/tickets`);
  await crowdedPage.getByText("197 open").waitFor();
  const ticketRows=crowdedPage.locator(".admin-ticket-rows");
  assert.equal(await ticketRows.locator(":scope > button:not(.admin-ticket-more)").count(),100);
  const dimensions=await ticketRows.evaluate(element=>({viewport:element.clientHeight,content:element.scrollHeight}));
  assert(dimensions.viewport>0&&dimensions.viewport<dimensions.content,"Ticket list must have a bounded scroll area");
  await ticketRows.evaluate(element=>{element.scrollTop=element.scrollHeight;});
  assert((await ticketRows.evaluate(element=>element.scrollTop))>0,"Ticket list should scroll to later tickets");
  await crowdedPage.getByRole("button",{name:"Load more tickets"}).click();
  await crowdedPage.getByRole("button",{name:/#1 · Ticket 1/}).waitFor();
  assert.equal(await ticketRows.locator(":scope > button:not(.admin-ticket-more)").count(),197);
  assert.equal(await crowdedPage.getByRole("button",{name:"Load more tickets"}).count(),0);
  await crowdedPage.getByRole("button",{name:/#1 · Ticket 1/}).scrollIntoViewIfNeeded();
  assert((await ticketRows.evaluate(element=>element.scrollTop))>0,"Final ticket should be reachable by scrolling");
  await crowdedPage.setViewportSize({width:390,height:700});
  assert.equal(await crowdedPage.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,"Mobile inbox should not overflow horizontally");
  await ticketRows.evaluate(element=>{element.scrollTop=0;});
  await crowdedPage.getByRole("button",{name:/#1 · Ticket 1/}).scrollIntoViewIfNeeded();
  assert((await ticketRows.evaluate(element=>element.scrollTop))>0,"Final ticket should also be reachable on mobile");
  await crowded.close();
  console.log("Admin team permissions and shared ticket inbox passed in browser");
}finally{await browser?.close();server.kill();}
