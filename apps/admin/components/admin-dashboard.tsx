"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { adminApi } from "../lib/api";
import type { AdminAccountRow, AdminInvitationRow, AdminTicketPage } from "../lib/admin-workflow-api";
import { AdminAppShell, useAdminAccount } from "./admin-app-shell";
import { InviteAdminDialog } from "./invite-admin-dialog";

function DashboardContent() {
  const admin=useAdminAccount();
  const [inviteOpen,setInviteOpen]=useState(false);
  const [accounts,setAccounts]=useState<AdminAccountRow[]>([]);
  const [invitations,setInvitations]=useState<AdminInvitationRow[]>([]);
  const [ticketCounts,setTicketCounts]=useState({open:0,unassigned:0});
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState<string|null>(null);
  const [revision,setRevision]=useState(0);
  const close=useCallback(()=>{setInviteOpen(false);setRevision(value=>value+1);},[]);

  useEffect(()=>{
    let active=true;
    Promise.all([adminApi<{items:AdminAccountRow[]}>("/accounts"),adminApi<{items:AdminInvitationRow[]}>("/invitations"),adminApi<AdminTicketPage>("/tickets")])
      .then(([team,invites,inbox])=>{if(active){setAccounts(team.items);setInvitations(invites.items);setTicketCounts({open:inbox.open,unassigned:inbox.unassigned});setError("");}})
      .catch(reason=>{if(active)setError(reason instanceof Error?reason.message:"Could not load the dashboard.");})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[revision]);

  async function changeAccess(target:AdminAccountRow,action:"SUSPEND"|"RESTORE"|"REMOVE"){
    if(busy)return;
    const verb=action==="SUSPEND"?"suspend":action==="RESTORE"?"restore":"permanently remove access for";
    if(!window.confirm(`Are you sure you want to ${verb} ${target.fullName}?${action==="REMOVE"?" Their account record will remain for audit, but access cannot be restored.":""}`))return;
    setBusy(target.userId);setError("");
    try{
      await adminApi(`/accounts/${target.userId}/access`,{method:"POST",body:JSON.stringify({action})});
      setRevision(value=>value+1);
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not change admin access.");}
    finally{setBusy(null);}
  }

  async function revokeInvitation(invitation:AdminInvitationRow){
    if(busy||invitation.status==="REVOKED")return;
    if(!window.confirm(`Revoke the invitation for ${invitation.email}? Its setup link will stop working.`))return;
    setBusy(invitation.id);setError("");
    try{
      await adminApi(`/invitations/${invitation.id}/revoke`,{method:"POST",body:"{}"});
      setRevision(value=>value+1);
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not revoke this invitation.");}
    finally{setBusy(null);}
  }

  return <main className="admin-dashboard-page">
    <header className="admin-page-heading"><span className="eyebrow">Beryl Shelter</span><h1>Admin Portal</h1><p>Manage Beryl Shelter operations from one secure workspace.</p></header>
    {error&&<p className="admin-data-error" role="alert">{error} <button type="button" onClick={()=>setRevision(value=>value+1)}>Try again</button></p>}
    <div className="admin-overview-grid" aria-busy={loading}>
      <article><span>Open tickets</span><strong>{loading?"—":ticketCounts.open}</strong><Link href="/dashboard/tickets">Open inbox</Link></article>
      <article><span>Unassigned tickets</span><strong>{loading?"—":ticketCounts.unassigned}</strong><Link href="/dashboard/tickets">Review queue</Link></article>
      <article><span>Active administrators</span><strong>{loading?"—":accounts.filter(account=>account.active).length}</strong><span>Across the admin team</span></article>
    </div>
    <section className="admin-card admin-team-card" aria-label="Admin team">
      <div className="admin-team-heading"><div><h2>Admin team</h2><p>{admin.role==="SUPER_ADMIN"?"Track invitations and manage administrator access. Removed accounts remain visible for audit.":"Find an available colleague to assign a customer ticket."}</p></div>{admin.role==="SUPER_ADMIN"&&<button type="button" onClick={()=>setInviteOpen(true)}>Invite Admin</button>}</div>
      {loading?<p>Loading team…</p>:!accounts.length&&!invitations.length?<p>No administrators found.</p>:<div className="admin-team-table-wrap"><table className="admin-team-table"><thead><tr><th scope="col">Administrator</th><th scope="col">Department</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead><tbody>{invitations.map(invitation=><tr key={`invite:${invitation.id}`}><td><strong>{invitation.fullName}</strong><small>{invitation.email}</small></td><td>{invitation.department==="TECH"?"Tech":"Management"}</td><td>{invitation.role==="SUPER_ADMIN"?"Super Admin":"Admin"}</td><td><span className={`admin-access-status ${invitation.status.toLowerCase()}`}>{invitation.status==="PENDING"?"Pending":invitation.status==="EXPIRED"?"Expired":"Revoked"}</span>{invitation.status==="PENDING"&&<small>Link expires {new Date(invitation.expiresAt).toLocaleDateString("en-GB")}</small>}</td><td className="admin-team-actions">{invitation.status!=="REVOKED"&&<button className="danger" type="button" disabled={!!busy} onClick={()=>void revokeInvitation(invitation)}>Revoke invite</button>}</td></tr>)}{accounts.map(account=><tr key={account.userId}><td><strong>{account.fullName}</strong>{account.email&&<small>{account.email}</small>}</td><td>{account.department==="TECH"?"Tech":"Management"}</td><td>{account.role==="SUPER_ADMIN"?"Super Admin":"Admin"}</td><td><span className={`admin-access-status ${account.removedAt?"removed":account.active?"active":"suspended"}`}>{account.removedAt?"Removed":account.active?"Active":"Suspended"}</span></td><td className="admin-team-actions">{admin.role==="SUPER_ADMIN"&&account.userId!==admin.userId&&!account.removedAt&&<>{account.active?<button type="button" disabled={!!busy} onClick={()=>void changeAccess(account,"SUSPEND")}>Suspend</button>:<button type="button" disabled={!!busy} onClick={()=>void changeAccess(account,"RESTORE")}>Restore</button>}<button className="danger" type="button" disabled={!!busy} onClick={()=>void changeAccess(account,"REMOVE")}>Remove access</button></>}</td></tr>)}</tbody></table></div>}
    </section>
    <InviteAdminDialog open={inviteOpen} onClose={close}/>
  </main>;
}

export function AdminDashboard(){return <AdminAppShell><DashboardContent/></AdminAppShell>;}
