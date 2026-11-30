export type AdminAccountRow={userId:string;fullName:string;email:string|null;department:"TECH"|"MANAGEMENT";role:"ADMIN"|"SUPER_ADMIN";active:boolean;removedAt:string|null;acceptedAt:string};
export type AdminInvitationRow={id:string;fullName:string;email:string;department:"TECH"|"MANAGEMENT";role:"ADMIN"|"SUPER_ADMIN";invitedAt:string;expiresAt:string;status:"PENDING"|"EXPIRED"|"REVOKED"};
export type AdminTicketRow={id:string;ticketNumber:string;subject:string;status:"OPEN"|"RESOLVED";lastActivityAt:string;customerName:string;assignedAdminId:string|null;assignedAdminName:string|null;assignedDepartment:"TECH"|"MANAGEMENT"|null;latestMessagePreview:string|null};
export type AdminTicketPage={items:AdminTicketRow[];total:number;open:number;unassigned:number;hasMore:boolean};
export type AdminTicketAttachment={id:string;filename:string;mimeType:string;sizeBytes:number};
export type AdminTicketDetail=AdminTicketRow&{customerEmail:string;createdAt:string;resolvedAt:string|null;pickedUpBy:string|null;messages:{id:string;senderType:"CUSTOMER"|"SUPPORT";body:string;createdAt:string;adminName:string|null;attachments:AdminTicketAttachment[]}[]};
