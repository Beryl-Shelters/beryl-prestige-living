import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { rateLimit } from "express-rate-limit";
import type { AuthConfig } from "../auth/config.js";
import { AuthError } from "../auth/errors.js";
import { normalizePhone } from "../auth/validation.js";
import type { MediaStorage } from "../listings/media.js";
import type { AdminConfig } from "./config.js";
import {
  adminCustomerDirectoryQuerySchema,
  adminCustomerIdSchema,
} from "./customers-model.js";
import type { AdminCustomersRepository } from "./customers-repository.js";
import { AdminCustomersService } from "./customers-service.js";
import type { AdminInvitationEmail } from "./email.js";
import type { AdminIdentity } from "./identity.js";
import {
  adminLeadIdSchema,
  adminLeadQuerySchema,
  adminLeadTransitionSchema,
} from "./leads-model.js";
import type { AdminLeadsRepository } from "./leads-repository.js";
import { AdminLeadsService } from "./leads-service.js";
import {
  acceptInvitationSchema,
  adminLoginSchema,
  invitationTokenSchema,
  inviteAdminSchema,
} from "./model.js";
import {
  adminPropertyCodeSchema,
  adminPropertyDocumentIdSchema,
  adminPropertyQuerySchema,
  adminPropertyRejectionSchema,
  adminPropertyVersionSchema,
  adminMandateReviewSchema,
} from "./properties-model.js";
import type { AdminPropertiesRepository } from "./properties-repository.js";
import { AdminPropertiesService } from "./properties-service.js";
import {
  adminCompletedPurchaseSchema,
  adminReferralCodeSchema,
  adminReferralValidationSchema,
} from "./purchases-model.js";
import type { AdminPurchasesRepository } from "./purchases-repository.js";
import { AdminPurchasesService } from "./purchases-service.js";
import {
  adminCommissionIdSchema,
  adminPaymentIdSchema,
  adminPaymentRequestSchema,
  adminReferrerDetailQuerySchema,
  adminReferrerIdSchema,
  adminReferrerQuerySchema,
} from "./referrers-model.js";
import type { AdminReferrersRepository } from "./referrers-repository.js";
import { AdminReferrersService } from "./referrers-service.js";
import { readPaymentReceipt } from "./referrers-uploads.js";
import type { AdminRepository } from "./repository.js";
import { AdminInvitationService } from "./service.js";
import { AdminSessions } from "./sessions.js";
import type { AdminWorkflowRepository } from "./workflow-repository.js";
import { z } from "zod";

const wrap =
  (handler: (request: Request, response: Response) => Promise<void>) =>
  (request: Request, response: Response, next: NextFunction) => {
    void handler(request, response).catch(next);
  };
const limited = (limit: number) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests. Please try again later.",
      },
    },
  });

export function adminRouter(
  auth: AuthConfig,
  config: AdminConfig,
  repository: AdminRepository,
  customersRepository: AdminCustomersRepository,
  propertiesRepository: AdminPropertiesRepository,
  leadsRepository: AdminLeadsRepository,
  purchasesRepository: AdminPurchasesRepository,
  referrersRepository: AdminReferrersRepository,
  storage: MediaStorage,
  identity: AdminIdentity,
  email: AdminInvitationEmail,
  workflow?: AdminWorkflowRepository,
) {
  const router = Router(),
    sessions = new AdminSessions(auth, repository, identity),
    service = new AdminInvitationService(config, repository, identity, email),
    customers = new AdminCustomersService(customersRepository),
    properties = new AdminPropertiesService(propertiesRepository),
    leads = new AdminLeadsService(leadsRepository),
    purchases = new AdminPurchasesService(purchasesRepository),
    referrers = new AdminReferrersService(referrersRepository, storage);
  router.use((request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    response.vary("Cookie");
    if (
      request.method !== "GET" &&
      (request.headers.origin !== config.appOrigin ||
        !(request.is("application/json") || request.is("multipart/form-data")))
    )
      return next(
        new AuthError(
          403,
          "UNTRUSTED_ORIGIN",
          "This request is not permitted.",
        ),
      );
    next();
  });
  router.post(
    "/auth/login",
    limited(12),
    wrap(async (request, response) => {
      const input = adminLoginSchema.parse(request.body),
        tokens = await identity.login(input.email, input.password),
        profile = await repository.profile(tokens.userId);
      if (!profile?.active)
        throw new AuthError(401, "INVALID_CREDENTIALS", "Invalid credentials.");
      await sessions.establish(request, response, tokens);
      response.json({ success: true, data: { admin: profile } });
    }),
  );
  router.get(
    "/auth/me",
    wrap(async (request, response) => {
      response.json({
        success: true,
        data: { admin: await sessions.account(request) },
      });
    }),
  );
  router.post(
    "/auth/logout",
    wrap(async (request, response) => {
      await sessions.logout(request, response);
      response.json({ success: true, data: {} });
    }),
  );
  router.get(
    "/customers",
    wrap(async (request, response) => {
      await sessions.account(request);
      response.json({
        success: true,
        data: await customers.directory(
          adminCustomerDirectoryQuerySchema.parse(request.query),
        ),
      });
    }),
  );
  router.get(
    "/customers/:customerId",
    wrap(async (request, response) => {
      await sessions.account(request);
      response.json({
        success: true,
        data: {
          customer: await customers.detail(
            adminCustomerIdSchema.parse(request.params.customerId),
          ),
        },
      });
    }),
  );
  router.get(
    "/properties",
    wrap(async (request, response) => {
      await sessions.account(request);
      response.json({
        success: true,
        data: await properties.directory(
          adminPropertyQuerySchema.parse(request.query),
        ),
      });
    }),
  );
  router.get(
    "/properties/:propertyCode",
    wrap(async (request, response) => {
      await sessions.account(request);
      const code = adminPropertyCodeSchema.parse(request.params.propertyCode);
      response.json({
        success: true,
        data: { property: await properties.detail(code) },
      });
    }),
  );
  router.post(
    "/properties/:propertyCode/approve",
    limited(30),
    wrap(async (request, response) => {
      const caller = await sessions.account(request),
        code = adminPropertyCodeSchema.parse(request.params.propertyCode),
        input = adminPropertyVersionSchema.parse(request.body);
      await properties.approve(code, caller.userId, input.version);
      response.json({
        success: true,
        data: { property: await properties.detail(code) },
      });
    }),
  );
  router.post(
    "/properties/:propertyCode/reject",
    limited(30),
    wrap(async (request, response) => {
      const caller = await sessions.account(request),
        code = adminPropertyCodeSchema.parse(request.params.propertyCode),
        input = adminPropertyRejectionSchema.parse(request.body);
      await properties.reject(code, caller.userId, input.version, input.reason);
      response.json({
        success: true,
        data: { property: await properties.detail(code) },
      });
    }),
  );
  router.get(
    "/properties/:propertyCode/documents/:documentId",
    wrap(async (request, response) => {
      await sessions.account(request);
      const code = adminPropertyCodeSchema.parse(request.params.propertyCode),
        document = await properties.document(
          code,
          adminPropertyDocumentIdSchema.parse(request.params.documentId),
          false,
        ),
        bytes = await storage.download(document);
      response.setHeader("Content-Type", document.mime_type);
      response.setHeader(
        "Content-Disposition",
        `attachment; filename="property-document-${request.params.documentId}"`,
      );
      response.send(Buffer.from(bytes));
    }),
  );
  router.get(
    "/properties/:propertyCode/mandate/documents/:documentId",
    wrap(async (request, response) => {
      await sessions.account(request);
      const code = adminPropertyCodeSchema.parse(request.params.propertyCode),
        document = await properties.document(
          code,
          adminPropertyDocumentIdSchema.parse(request.params.documentId),
          true,
        ),
        bytes = await storage.download(document);
      response.setHeader("Content-Type", document.mime_type);
      response.setHeader(
        "Content-Disposition",
        `attachment; filename="mandate-document-${request.params.documentId}"`,
      );
      response.send(Buffer.from(bytes));
    }),
  );
  router.get(
    "/properties/:propertyCode/mandate/signature",
    wrap(async (request, response) => {
      await sessions.account(request);
      const document = await properties.signature(
          adminPropertyCodeSchema.parse(request.params.propertyCode),
        ),
        bytes = await storage.download(document);
      response.setHeader("Content-Type", document.mime_type);
      response.setHeader(
        "Content-Disposition",
        "attachment; filename=mandate-signature.png",
      );
      response.send(Buffer.from(bytes));
    }),
  );
  router.get(
    "/properties/:propertyCode/signed-mandates/documents/:documentId",
    wrap(async (request, response) => {
      await sessions.account(request);
      const document = await properties.physicalDocument(
          adminPropertyCodeSchema.parse(request.params.propertyCode),
          adminPropertyDocumentIdSchema.parse(request.params.documentId),
        ),
        bytes = await storage.download(document);
      response.setHeader("Content-Type", document.mime_type);
      response.setHeader("Content-Disposition", `attachment; filename="signed-sales-mandate-${request.params.documentId}"`);
      response.send(Buffer.from(bytes));
    }),
  );
  router.post(
    "/properties/:propertyCode/signed-mandates/review",
    limited(30),
    wrap(async (request, response) => {
      const caller = await sessions.account(request),
        code = adminPropertyCodeSchema.parse(request.params.propertyCode),
        input = adminMandateReviewSchema.parse(request.body);
      await properties.reviewMandate(code, input.submissionId, caller.userId, input.action, input.reason);
      response.json({ success: true, data: { property: await properties.detail(code) } });
    }),
  );
  router.get(
    "/leads",
    wrap(async (request, response) => {
      await sessions.account(request);
      response.json({
        success: true,
        data: await leads.directory(adminLeadQuerySchema.parse(request.query)),
      });
    }),
  );
  router.get(
    "/leads/:leadId",
    wrap(async (request, response) => {
      await sessions.account(request);
      response.json({
        success: true,
        data: {
          lead: await leads.detail(
            adminLeadIdSchema.parse(request.params.leadId),
          ),
        },
      });
    }),
  );
  router.post(
    "/leads/:leadId/stage",
    limited(40),
    wrap(async (request, response) => {
      const caller = await sessions.account(request),
        publicId = adminLeadIdSchema.parse(request.params.leadId),
        input = adminLeadTransitionSchema.parse(request.body);
      await leads.move(publicId, caller.userId, input.stage, input.version);
      response.json({
        success: true,
        data: { lead: await leads.detail(publicId) },
      });
    }),
  );
  router.get(
    "/referrers",
    wrap(async (request, response) => {
      await sessions.account(request);
      response.json({
        success: true,
        data: await referrers.directory(
          adminReferrerQuerySchema.parse(request.query),
        ),
      });
    }),
  );
  router.get(
    "/referrers/commissions/:commissionId/payment",
    wrap(async (request, response) => {
      const caller = await sessions.account(request);
      response.json({
        success: true,
        data: {
          payment: await referrers.preview(
            caller.userId,
            adminCommissionIdSchema.parse(request.params.commissionId),
          ),
        },
      });
    }),
  );
  router.post(
    "/referrers/commissions/:commissionId/payment",
    limited(20),
    wrap(async (request, response) => {
      const caller = await sessions.account(request),
        commission = adminCommissionIdSchema.parse(request.params.commissionId),
        upload = await readPaymentReceipt(request),
        input = adminPaymentRequestSchema.parse(upload.data);
      response
        .status(201)
        .json({
          success: true,
          data: {
            payment: await referrers.pay(
              input.requestId,
              caller.userId,
              commission,
              upload.file,
            ),
          },
        });
    }),
  );
  router.get(
    "/referrers/payments/:paymentId/receipt",
    wrap(async (request, response) => {
      const caller = await sessions.account(request),
        payment = adminPaymentIdSchema.parse(request.params.paymentId),
        asset = await referrers.receipt(caller.userId, payment),
        bytes = await storage.download(asset),
        extension =
          asset.mime_type === "application/pdf"
            ? "pdf"
            : asset.mime_type === "image/png"
              ? "png"
              : "jpg";
      response.setHeader("Content-Type", asset.mime_type);
      response.setHeader(
        "Content-Disposition",
        `attachment; filename="payment-receipt-${payment}.${extension}"`,
      );
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.send(Buffer.from(bytes));
    }),
  );
  router.use("/referrers/withdrawals", (_request, response) => {
    response.status(404).json({
      success: false,
      error: {
        code: "NOT_FOUND",
        message: "This endpoint is not available.",
      },
    });
  });
  router.get(
    "/referrers/:referrerId",
    wrap(async (request, response) => {
      await sessions.account(request);
      const id = adminReferrerIdSchema.parse(request.params.referrerId),
        query = adminReferrerDetailQuerySchema.parse(request.query);
      response.json({
        success: true,
        data: {
          referrer: await referrers.detail(id, query.page, query.pageSize),
        },
      });
    }),
  );
  router.get(
    "/referral-links/:referralCode/validation",
    wrap(async (request, response) => {
      const caller = await sessions.account(request),
        code = adminReferralCodeSchema.parse(request.params.referralCode),
        input = adminReferralValidationSchema.parse(request.query);
      response.json({
        success: true,
        data: {
          referral: await purchases.validate(
            caller.userId,
            code,
            input.customerId,
            input.propertyCode,
            input.closedAt,
          ),
        },
      });
    }),
  );
  router.post(
    "/completed-purchases",
    limited(30),
    wrap(async (request, response) => {
      const caller = await sessions.account(request),
        input = adminCompletedPurchaseSchema.parse(request.body);
      response
        .status(201)
        .json({
          success: true,
          data: await purchases.record(caller.userId, input),
        });
    }),
  );
  router.post(
    "/invitations/validate",
    limited(30),
    wrap(async (request, response) => {
      const { token } = invitationTokenSchema.parse(request.body);
      response.json({
        success: true,
        data: { invitation: await service.preview(token) },
      });
    }),
  );
  router.post(
    "/invitations/accept",
    limited(10),
    wrap(async (request, response) => {
      const input = acceptInvitationSchema.parse(request.body),
        admin = await service.accept(input.token, input.password);
      response.json({ success: true, data: { admin } });
    }),
  );
  router.post(
    "/invitations",
    limited(20),
    wrap(async (request, response) => {
      const caller = await sessions.account(request);
      if (caller.role !== "SUPER_ADMIN")
        throw new AuthError(
          403,
          "ADMIN_INVITE_FORBIDDEN",
          "Only a Super Admin may invite administrators.",
        );
      const input = inviteAdminSchema.parse(request.body),
        phone = normalizePhone(input.phoneNumber, "+234"),
        result = await service.invite(caller.userId, { ...input, phone });
      response
        .status(201)
        .json({ success: true, data: { invitation: result } });
    }),
  );
  router.get("/invitations",wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Admin invitations are unavailable.");
    const caller=await sessions.account(request);
    response.json({success:true,data:await workflow.invitations(caller.userId)});
  }));
  router.post("/invitations/:invitationId/revoke",limited(20),wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Admin invitations are unavailable.");
    const caller=await sessions.account(request);
    const id=z.uuid().parse(request.params.invitationId);
    response.json({success:true,data:{invitation:await workflow.revokeInvitation(caller.userId,id)}});
  }));
  const ticketId=(request:Request)=>z.uuid().parse(request.params.ticketId);
  router.get("/accounts",wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Admin directory is unavailable.");
    const caller=await sessions.account(request);
    response.json({success:true,data:await workflow.accounts(caller.userId)});
  }));
  router.post("/accounts/:adminId/access",limited(20),wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Admin access controls are unavailable.");
    const caller=await sessions.account(request);
    if(caller.role!=="SUPER_ADMIN")throw new AuthError(403,"ADMIN_ACCESS_FORBIDDEN","Only a Super Admin may change admin access.");
    const target=z.uuid().parse(request.params.adminId);
    const {action}=z.object({action:z.enum(["SUSPEND","RESTORE","REMOVE"])}).strict().parse(request.body);
    response.json({success:true,data:{admin:await workflow.access(caller.userId,target,action)}});
  }));
  router.get("/tickets",wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Ticket inbox is unavailable.");
    const caller=await sessions.account(request);
    const {offset}=z.object({offset:z.coerce.number().int().min(0).max(1000000).default(0)}).parse(request.query);
    response.json({success:true,data:await workflow.tickets(caller.userId,offset)});
  }));
  router.get("/tickets/:ticketId",wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Ticket inbox is unavailable.");
    const caller=await sessions.account(request);
    response.json({success:true,data:{ticket:await workflow.ticket(caller.userId,ticketId(request))}});
  }));
  router.post("/tickets/:ticketId/claim",limited(30),wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Ticket inbox is unavailable.");
    const caller=await sessions.account(request);
    response.json({success:true,data:{ticket:await workflow.claim(caller.userId,ticketId(request))}});
  }));
  router.post("/tickets/:ticketId/assign",limited(30),wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Ticket inbox is unavailable.");
    const caller=await sessions.account(request);
    const {adminId}=z.object({adminId:z.uuid()}).strict().parse(request.body);
    response.json({success:true,data:{ticket:await workflow.assign(caller.userId,ticketId(request),adminId)}});
  }));
  router.post("/tickets/:ticketId/department",limited(30),wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Ticket inbox is unavailable.");
    const caller=await sessions.account(request);
    const {department}=z.object({department:z.enum(["TECH","MANAGEMENT"])}).strict().parse(request.body);
    response.json({success:true,data:{ticket:await workflow.routeDepartment(caller.userId,ticketId(request),department)}});
  }));
  router.post("/tickets/:ticketId/messages",limited(40),wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Ticket inbox is unavailable.");
    const caller=await sessions.account(request);
    const {message}=z.object({message:z.string().trim().min(1).max(3000)}).strict().parse(request.body);
    response.status(201).json({success:true,data:{ticket:await workflow.reply(caller.userId,ticketId(request),message)}});
  }));
  router.post("/tickets/:ticketId/resolve",limited(30),wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Ticket inbox is unavailable.");
    const caller=await sessions.account(request);
    response.json({success:true,data:{ticket:await workflow.resolve(caller.userId,ticketId(request))}});
  }));
  router.get("/tickets/:ticketId/typing",wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Ticket inbox is unavailable.");
    const caller=await sessions.account(request);
    response.json({success:true,data:await workflow.typing(caller.userId,ticketId(request),"ADMIN")});
  }));
  router.post("/tickets/:ticketId/typing",limited(120),wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Ticket inbox is unavailable.");
    const caller=await sessions.account(request);
    const {typing}=z.object({typing:z.boolean()}).strict().parse(request.body);
    await workflow.setTyping(caller.userId,ticketId(request),"ADMIN",typing);
    response.json({success:true,data:{typing}});
  }));
  router.get("/tickets/:ticketId/attachments/:attachmentId",wrap(async(request,response)=>{
    if(!workflow)throw new AuthError(503,"ADMIN_WORKFLOW_UNAVAILABLE","Ticket inbox is unavailable.");
    const caller=await sessions.account(request);
    const asset=await workflow.attachment(caller.userId,ticketId(request),z.uuid().parse(request.params.attachmentId));
    const bytes=await storage.download(asset);
    const extension=asset.mime_type==="application/pdf"?"pdf":asset.mime_type==="image/png"?"png":asset.mime_type==="image/webp"?"webp":"jpg";
    response.setHeader("Content-Type",asset.mime_type);
    response.setHeader("Content-Disposition",`attachment; filename="attachment-${request.params.attachmentId}.${extension}"`);
    response.setHeader("X-Content-Type-Options","nosniff");
    response.send(Buffer.from(bytes));
  }));
  return router;
}
