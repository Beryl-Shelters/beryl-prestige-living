import { z } from "zod";

const text = (name: string, max: number) => z.string().trim().min(1, `${name} is required.`).max(max, `${name} must be at most ${max} characters.`);
export const createTicketInput = z.object({ subject: text("Subject",160), message: text("Message",3000) }).strict();
export const replyInput = z.object({ message: text("Message",3000) }).strict();
export const attachmentCreateInput=z.object({subject:text("Subject",160),message:z.string().trim().max(3000)}).strict();
export const attachmentReplyInput=z.object({message:z.string().trim().max(3000)}).strict();
export const readInput = z.object({ throughMessageId: z.uuid() }).strict();
export const ticketQuery = z.object({ q: z.string().trim().max(100).default("") }).strict();
export type TicketAttachment={id:string;filename:string;mimeType:string;sizeBytes:number};
export type TicketMessage = { id: string; senderType: "CUSTOMER" | "SUPPORT"; body: string; createdAt: string; readByCustomerAt: string | null; adminName?:string|null; attachments:TicketAttachment[] };
export type TicketStatus="OPEN"|"RESOLVED";
export type TicketSummary = { id: string; ticketNumber: string; subject: string; status:TicketStatus; resolvedAt:string|null; latestMessagePreview: string; lastActivityAt: string; unread: boolean };
export type TicketDetail = { id: string; ticketNumber: string; subject: string; status:TicketStatus; resolvedAt:string|null; createdAt: string; lastActivityAt: string; assignedAdminName?:string|null; messages: TicketMessage[] };
