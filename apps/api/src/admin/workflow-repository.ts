import { createClient } from "@supabase/supabase-js";
import type { AuthConfig } from "../auth/config.js";
import { AuthError } from "../auth/errors.js";
import type { TicketAsset } from "../messages/repository.js";

export type AdminAccountRow = { userId:string; fullName:string; email:string|null; department:"TECH"|"MANAGEMENT"; role:"ADMIN"|"SUPER_ADMIN"; active:boolean; removedAt:string|null; acceptedAt:string };
export type AdminInvitationRow = { id:string; fullName:string; email:string; department:"TECH"|"MANAGEMENT"; role:"ADMIN"|"SUPER_ADMIN"; invitedAt:string; expiresAt:string; status:"PENDING"|"EXPIRED"|"REVOKED" };
export type AdminTicketRow = { id:string; ticketNumber:string; subject:string; status:"OPEN"|"RESOLVED"; lastActivityAt:string; customerName:string; assignedAdminId:string|null; assignedAdminName:string|null; assignedDepartment:"TECH"|"MANAGEMENT"|null; latestMessagePreview:string|null };
export type AdminTicketDetail = AdminTicketRow & { customerEmail:string; createdAt:string; resolvedAt:string|null; pickedUpBy:string|null; messages:{id:string;senderType:"CUSTOMER"|"SUPPORT";body:string;createdAt:string;adminName:string|null;attachments:{id:string;filename:string;mimeType:string;sizeBytes:number}[]}[] };
export type AdminTicketPage = {items:AdminTicketRow[];total:number;open:number;unassigned:number;hasMore:boolean};
export type TypingState = {typing:boolean;name:string|null};
export interface AdminWorkflowRepository {
  accounts(actor:string):Promise<{items:AdminAccountRow[]}>;
  invitations(actor:string):Promise<{items:AdminInvitationRow[]}>;
  revokeInvitation(actor:string,id:string):Promise<{id:string;status:"REVOKED"}>;
  access(actor:string,target:string,action:"SUSPEND"|"RESTORE"|"REMOVE"):Promise<AdminAccountRow>;
  tickets(actor:string,offset:number):Promise<AdminTicketPage>;
  ticket(actor:string,id:string):Promise<AdminTicketDetail>;
  claim(actor:string,id:string):Promise<AdminTicketDetail>;
  assign(actor:string,id:string,target:string):Promise<AdminTicketDetail>;
  routeDepartment(actor:string,id:string,department:"TECH"|"MANAGEMENT"):Promise<AdminTicketDetail>;
  reply(actor:string,id:string,message:string):Promise<AdminTicketDetail>;
  resolve(actor:string,id:string):Promise<AdminTicketDetail>;
  attachment(actor:string,id:string,attachment:string):Promise<TicketAsset>;
  setTyping(actor:string,id:string,type:"ADMIN"|"CUSTOMER",typing:boolean):Promise<void>;
  typing(actor:string,id:string,type:"ADMIN"|"CUSTOMER"):Promise<TypingState>;
}

function check(error:{code?:string;message?:string}|null) {
  if(!error)return;
  if(error.code==="42501")throw new AuthError(403,"ADMIN_WORKFLOW_FORBIDDEN","You do not have access to this action.");
  if(error.code==="P0002")throw new AuthError(404,"WORKFLOW_NOT_FOUND",error.message??"Not found.");
  if(error.code==="PT409")throw new AuthError(409,"TICKET_CLOSED","This ticket is no longer open.");
  if(error.code==="PI409")throw new AuthError(409,"INVITATION_CONFLICT",error.message??"This invitation cannot be revoked.");
  if(error.code==="23514")throw new AuthError(400,"INVALID_WORKFLOW_ACTION",error.message??"Check the requested action.");
  throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","This feature is temporarily unavailable.");
}

export class SupabaseAdminWorkflowRepository implements AdminWorkflowRepository {
  private readonly db;
  constructor(config:AuthConfig){this.db=createClient(config.supabaseUrl,config.serviceKey,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:init?.signal??AbortSignal.timeout(15000)})}});}
  private async rpc<T>(name:string,args:Record<string,unknown>):Promise<T>{const {data,error}=await this.db.rpc(name,args);check(error);return data as T;}
  accounts(actor:string){return this.rpc<{items:AdminAccountRow[]}>("list_admin_accounts",{p_actor:actor});}
  invitations(actor:string){return this.rpc<{items:AdminInvitationRow[]}>("list_admin_invitations",{p_actor:actor});}
  revokeInvitation(actor:string,id:string){return this.rpc<{id:string;status:"REVOKED"}>("revoke_admin_invitation",{p_actor:actor,p_id:id});}
  access(actor:string,target:string,action:"SUSPEND"|"RESTORE"|"REMOVE"){return this.rpc<AdminAccountRow>("set_admin_access",{p_actor:actor,p_target:target,p_action:action});}
  tickets(actor:string,offset:number){return this.rpc<AdminTicketPage>("list_admin_tickets",{p_actor:actor,p_offset:offset});}
  ticket(actor:string,id:string){return this.rpc<AdminTicketDetail>("read_admin_ticket",{p_actor:actor,p_id:id});}
  claim(actor:string,id:string){return this.rpc<AdminTicketDetail>("claim_admin_ticket",{p_actor:actor,p_id:id});}
  assign(actor:string,id:string,target:string){return this.rpc<AdminTicketDetail>("assign_admin_ticket",{p_actor:actor,p_id:id,p_target:target});}
  routeDepartment(actor:string,id:string,department:"TECH"|"MANAGEMENT"){return this.rpc<AdminTicketDetail>("route_admin_ticket_department",{p_actor:actor,p_id:id,p_department:department});}
  reply(actor:string,id:string,message:string){return this.rpc<AdminTicketDetail>("reply_admin_ticket",{p_actor:actor,p_id:id,p_message:message});}
  resolve(actor:string,id:string){return this.rpc<AdminTicketDetail>("resolve_admin_ticket",{p_actor:actor,p_id:id});}
  attachment(actor:string,id:string,attachment:string){return this.rpc<TicketAsset>("read_admin_ticket_attachment",{p_actor:actor,p_id:id,p_attachment:attachment});}
  async setTyping(actor:string,id:string,type:"ADMIN"|"CUSTOMER",typing:boolean){await this.rpc("set_ticket_typing",{p_actor:actor,p_id:id,p_type:type,p_typing:typing});}
  typing(actor:string,id:string,type:"ADMIN"|"CUSTOMER"){return this.rpc<TypingState>("read_ticket_typing",{p_actor:actor,p_id:id,p_type:type});}
}
