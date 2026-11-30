"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { adminApi } from "../lib/api";
import type { AdminAccountRow, AdminTicketAttachment, AdminTicketDetail, AdminTicketPage, AdminTicketRow } from "../lib/admin-workflow-api";
import { AdminAppShell } from "./admin-app-shell";

const timestamp=(value:string)=>new Date(value).toLocaleString("en-GB",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});
const apiBase=process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/,"")??"";

function InboxContent(){
  const [tickets,setTickets]=useState<AdminTicketRow[]>([]);
  const [openCount,setOpenCount]=useState(0);
  const [hasMore,setHasMore]=useState(false);
  const [loadingMore,setLoadingMore]=useState(false);
  const loadedCount=useRef(0);
  const [team,setTeam]=useState<AdminAccountRow[]>([]);
  const [selected,setSelected]=useState<string|null>(null);
  const [detail,setDetail]=useState<AdminTicketDetail|null>(null);
  const [search,setSearch]=useState("");
  const [filter,setFilter]=useState<"OPEN"|"ALL"|"RESOLVED">("OPEN");
  const [message,setMessage]=useState("");
  const [customerTyping,setCustomerTyping]=useState(false);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [revision,setRevision]=useState(0);
  const hasDraft=Boolean(message.trim());

  const refresh=useCallback(async()=>{
    return adminApi<AdminTicketPage>("/tickets");
  },[]);
  const refreshDetail=useCallback(async(id:string)=>{
    const result=await adminApi<{ticket:AdminTicketDetail}>(`/tickets/${id}`);
    return result.ticket;
  },[]);

  useEffect(()=>{
    let alive=true,busy=false;
    const update=()=>{if(document.visibilityState!=="visible"||busy)return;busy=true;void refresh().then(inbox=>{if(alive){setTickets(previous=>[...inbox.items,...previous.filter(item=>!inbox.items.some(recent=>recent.id===item.id))]);loadedCount.current=Math.max(loadedCount.current,inbox.items.length);setOpenCount(inbox.open);setHasMore(inbox.total>loadedCount.current);setError("");setLoading(false);}}).catch(reason=>{if(alive){setError(reason instanceof Error?reason.message:"Could not load tickets.");setLoading(false);}}).finally(()=>{busy=false;});};
    update();const timer=window.setInterval(update,2500);
    document.addEventListener("visibilitychange",update);
    return()=>{alive=false;window.clearInterval(timer);document.removeEventListener("visibilitychange",update);};
  },[refresh,revision]);
  useEffect(()=>{
    let alive=true;
    void adminApi<{items:AdminAccountRow[]}>("/accounts").then(accounts=>{if(alive)setTeam(accounts.items);}).catch(reason=>{if(alive)setError(reason instanceof Error?reason.message:"Could not load the admin directory.");});
    return()=>{alive=false;};
  },[]);
  useEffect(()=>{
    if(!selected)return;
    let alive=true,busy=false;
    const update=()=>{if(document.visibilityState!=="visible"||busy)return;busy=true;void refreshDetail(selected).then(ticket=>{if(alive)setDetail(ticket);}).catch(reason=>{if(alive)setError(reason instanceof Error?reason.message:"Could not load this ticket.");}).finally(()=>{busy=false;});};
    update();const timer=window.setInterval(update,2500);
    document.addEventListener("visibilitychange",update);
    return()=>{alive=false;window.clearInterval(timer);document.removeEventListener("visibilitychange",update);};
  },[selected,refreshDetail,revision]);
  useEffect(()=>{
    if(!selected||detail?.status!=="OPEN")return;
    const update=()=>{if(document.visibilityState!=="visible")return;void adminApi<{typing:boolean}>(`/tickets/${selected}/typing`).then(state=>setCustomerTyping(state.typing)).catch(()=>setCustomerTyping(false));};
    update();const timer=window.setInterval(update,1500);
    return()=>window.clearInterval(timer);
  },[selected,detail?.status]);
  useEffect(()=>{
    if(!selected||!hasDraft||detail?.status!=="OPEN")return;
    const pulse=()=>{if(document.visibilityState!=="visible")return;void adminApi(`/tickets/${selected}/typing`,{method:"POST",body:JSON.stringify({typing:true})}).catch(()=>{});};
    pulse();const timer=window.setInterval(pulse,3500);
    return()=>{window.clearInterval(timer);void adminApi(`/tickets/${selected}/typing`,{method:"POST",body:JSON.stringify({typing:false})}).catch(()=>{});};
  },[selected,hasDraft,detail?.status]);

  async function act(path:string,body?:object){
    if(!selected||busy)return;
    setBusy(true);setError("");
    try{
      const result=await adminApi<{ticket:AdminTicketDetail}>(`/tickets/${selected}/${path}`,{method:"POST",body:JSON.stringify(body??{})});
      setDetail(result.ticket);setRevision(value=>value+1);
      if(path==="messages")setMessage("");
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not update this ticket.");}
    finally{setBusy(false);}
  }
  function send(event:FormEvent<HTMLFormElement>){event.preventDefault();if(message.trim())void act("messages",{message:message.trim()});}
  async function download(attachment:AdminTicketAttachment){
    if(!selected||!apiBase)return;
    setError("");
    try{
      const response=await fetch(`${apiBase}/api/v1/admin/tickets/${selected}/attachments/${attachment.id}`,{credentials:"include",cache:"no-store"});
      if(!response.ok)throw new Error("Could not download the attachment.");
      const url=URL.createObjectURL(await response.blob());const link=document.createElement("a");
      link.href=url;link.download=attachment.filename;document.body.append(link);link.click();link.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not download the attachment.");}
  }
  async function loadMore(){
    if(loadingMore||!hasMore)return;
    setLoadingMore(true);
    try{
      const page=await adminApi<AdminTicketPage>(`/tickets?offset=${loadedCount.current}`);
      loadedCount.current+=page.items.length;
      setTickets(previous=>[...previous,...page.items.filter(item=>!previous.some(existing=>existing.id===item.id))]);
      setHasMore(page.total>loadedCount.current);
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not load more tickets.");}
    finally{setLoadingMore(false);}
  }
  const rows=tickets.filter(ticket=>(filter==="ALL"||ticket.status===filter)&&`${ticket.ticketNumber} ${ticket.subject} ${ticket.customerName}`.toLowerCase().includes(search.toLowerCase()));
  return <main className="admin-ticket-page">
    <header className="admin-page-heading"><span className="eyebrow">Customer care</span><h1>Customer Tickets</h1><p>Every active administrator can help with an open ticket or hand it to a colleague.</p></header>
    {error&&<p className="admin-data-error" role="alert">{error} <button type="button" onClick={()=>setRevision(value=>value+1)}>Try again</button></p>}
    <div className={`admin-ticket-workspace${selected?" has-selection":""}`}>
      <aside className="admin-ticket-list" aria-label="Ticket inbox">
        <div className="admin-ticket-list-header"><h2>Inbox</h2><span>{openCount} open</span></div>
        <label className="admin-ticket-search">Search tickets<input value={search} onChange={event=>setSearch(event.target.value)} placeholder="Number, subject or customer" /></label>
        <div className="admin-ticket-filters" role="group" aria-label="Ticket status">{(["OPEN","ALL","RESOLVED"] as const).map(value=><button key={value} type="button" aria-pressed={filter===value} onClick={()=>setFilter(value)}>{value==="ALL"?"All":value==="OPEN"?"Open":"Resolved"}</button>)}</div>
        <div className="admin-ticket-rows" aria-busy={loading} tabIndex={0} aria-label="Ticket list">{loading?<p>Loading tickets…</p>:rows.length===0?<p>No tickets in this view{hasMore?" yet—load more to continue searching":""}.</p>:rows.map(ticket=><button key={ticket.id} type="button" className={selected===ticket.id?"selected":""} aria-pressed={selected===ticket.id} onClick={()=>{setSelected(ticket.id);setDetail(null);setMessage("");setCustomerTyping(false);}}><span className="admin-ticket-row-top"><strong>#{ticket.ticketNumber} · {ticket.subject}</strong><time dateTime={ticket.lastActivityAt}>{timestamp(ticket.lastActivityAt)}</time></span><span>{ticket.customerName} · {ticket.assignedAdminName??(ticket.assignedDepartment?`${ticket.assignedDepartment==="TECH"?"Tech":"Management"} queue`:"Unassigned")}</span><small>{ticket.latestMessagePreview??"No messages"}</small></button>)}
          {hasMore&&<button className="admin-ticket-more" type="button" disabled={loadingMore} onClick={()=>void loadMore()}>{loadingMore?"Loading…":"Load more tickets"}</button>}
        </div>
      </aside>
      <section className="admin-ticket-detail" aria-label="Selected ticket">
        {selected&&<button className="admin-ticket-back" type="button" onClick={()=>{setSelected(null);setDetail(null);setCustomerTyping(false);}}>← Back to inbox</button>}
        {!selected?<div className="admin-ticket-empty"><h2>Select a ticket</h2><p>Choose a conversation to review its history and respond.</p></div>:!detail||detail.id!==selected?<p className="admin-ticket-empty">Loading conversation…</p>:<>
          <header className="admin-ticket-detail-header"><div><span className="eyebrow">Ticket #{detail.ticketNumber}</span><h2>{detail.subject}</h2><p>{detail.customerName} · {detail.customerEmail}</p></div><span className={`admin-access-status ${detail.status==="OPEN"?"active":"suspended"}`}>{detail.status==="OPEN"?"Open":"Resolved"}</span></header>
          {detail.status==="OPEN"&&<div className="admin-ticket-tools"><span>Assigned to <strong>{detail.assignedAdminName??(detail.assignedDepartment?`${detail.assignedDepartment==="TECH"?"Tech":"Management"} queue`:"No one yet")}</strong></span><button type="button" disabled={busy} onClick={()=>void act("claim")}>{detail.assignedAdminId?"Pick up / Take over":"Pick up ticket"}</button><label>Assign to<select aria-label="Assign ticket to admin" value={detail.assignedAdminId??""} disabled={busy} onChange={event=>{if(event.target.value)void act("assign",{adminId:event.target.value});}}><option value="">Choose admin</option>{team.filter(account=>account.active).map(account=><option key={account.userId} value={account.userId}>{account.fullName} · {account.department==="TECH"?"Tech":"Management"}</option>)}</select></label><label>Route to<select aria-label="Route ticket to department" value={detail.assignedAdminId?"":detail.assignedDepartment??""} disabled={busy} onChange={event=>{if(event.target.value)void act("department",{department:event.target.value});}}><option value="">Choose department</option><option value="TECH">Tech</option><option value="MANAGEMENT">Management</option></select></label><button type="button" disabled={busy} onClick={()=>{if(window.confirm("Resolve this ticket? The customer will no longer be able to reply."))void act("resolve");}}>Resolve</button></div>}
          <div className="admin-ticket-history" role="log" aria-label="Ticket messages">{detail.messages.map(item=><article key={item.id} className={item.senderType==="SUPPORT"?"support":"customer"}><span className="admin-ticket-sender">{item.senderType==="SUPPORT"?item.adminName??"Support team":detail.customerName}</span>{item.body&&<p>{item.body}</p>}{item.attachments.map(attachment=><button key={attachment.id} type="button" onClick={()=>void download(attachment)}>Download {attachment.filename}</button>)}<time dateTime={item.createdAt}>{timestamp(item.createdAt)}</time></article>)}</div>
          {customerTyping&&detail.status==="OPEN"&&<p className="admin-ticket-typing" role="status">{detail.customerName} is typing…</p>}
          {detail.status==="OPEN"?<form className="admin-ticket-compose" onSubmit={send}><label htmlFor="admin-ticket-message">Reply to customer</label><textarea id="admin-ticket-message" value={message} onChange={event=>setMessage(event.target.value)} rows={3} maxLength={3000} disabled={busy}/><button type="submit" disabled={busy||!message.trim()}>{busy?"Sending…":"Send reply"}</button></form>:<p className="admin-ticket-closed">This ticket is resolved. The customer can start a new ticket if they need more help.</p>}
        </>}
      </section>
    </div>
  </main>;
}

export function AdminTicketInbox(){return <AdminAppShell><InboxContent/></AdminAppShell>;}
