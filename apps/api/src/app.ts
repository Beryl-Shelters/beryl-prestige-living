import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import type { AuthConfig } from "./auth/config.js";
import { authErrorHandler, unavailable } from "./auth/errors.js";
import { SupabaseAuthGateway, type AuthGateway } from "./auth/gateway.js";
import { authRouter } from "./auth/routes.js";
import { dashboardRouter } from "./dashboard/routes.js";
import type { DashboardRepository } from "./dashboard/repository.js";
import { listingsRouter } from "./listings/routes.js";
import { SupabaseListingsRepository, type ListingsRepository } from "./listings/repository.js";
import { CloudinaryStorage, type MediaStorage } from "./listings/media.js";
import { MessagesDashboardRepository } from "./messages/dashboard-repository.js";
import { analyticsRouter } from "./dashboard/analytics-routes.js";
import { SupabaseAnalyticsRepository, type AnalyticsRepository, type CategoryPerformanceRepository } from "./dashboard/analytics-repository.js";
import { messagesRouter } from "./messages/routes.js";
import { SupabaseTicketsRepository, type TicketsRepository } from "./messages/repository.js";
import { purchasedPropertiesRouter } from "./properties/routes.js";
import { SupabasePurchasedPropertiesRepository, type PurchasedPropertiesRepository } from "./properties/repository.js";
import { referralsRouter } from "./referrals/routes.js";
import { SupabaseReferralsRepository, type ReferralsRepository } from "./referrals/repository.js";
import { settingsRouter } from "./settings/routes.js";
import { SupabaseSettingsRepository,type SettingsRepository } from "./settings/repository.js";
import { kycRouter } from "./kyc/routes.js";
import { SupabaseKycRepository,type KycRepository } from "./kyc/repository.js";
import { publicAnalyticsRouter } from "./public-analytics/routes.js";
import { SupabasePublicAnalyticsRepository, type PublicAnalyticsRepository } from "./public-analytics/repository.js";
import { publicSupportRouter } from "./public-support/routes.js";
import { SupabasePublicSupportRepository, type PublicSupportRepository } from "./public-support/repository.js";
import { publicCareersRouter } from "./public-careers/routes.js";
import { SupabaseCareerApplicationsRepository, type CareerApplicationsRepository } from "./public-careers/repository.js";
import { publicPropertiesRouter } from "./public-properties/routes.js";
import { SupabasePublicPropertiesRepository, type PublicPropertiesRepository } from "./public-properties/repository.js";
import { savedPropertiesRouter } from "./saved-properties/routes.js";
import { SupabaseSavedPropertiesRepository, type SavedPropertiesRepository } from "./saved-properties/repository.js";
import { publicInquiriesRouter } from "./public-inquiries/routes.js";
import { SupabasePublicInquiriesRepository, type PublicInquiriesRepository } from "./public-inquiries/repository.js";
import { publicSellAssistanceRouter } from "./public-sell-assistance/routes.js";
import { SupabaseSellAssistanceRepository, type SellAssistanceRepository } from "./public-sell-assistance/repository.js";
import { publicBuyAssistanceRouter } from "./public-buy-assistance/routes.js";
import { SupabaseBuyAssistanceRepository, type BuyAssistanceRepository } from "./public-buy-assistance/repository.js";
import { publicPropertyViewingsRouter } from "./public-viewings/routes.js";
import { SupabasePropertyViewingsRepository, type PropertyViewingsRepository } from "./public-viewings/repository.js";
import type { AdminConfig } from "./admin/config.js";
import { ResendAdminInvitationEmail, type AdminInvitationEmail } from "./admin/email.js";
import { SupabaseAdminIdentity, type AdminIdentity } from "./admin/identity.js";
import { SupabaseAdminRepository, type AdminRepository } from "./admin/repository.js";
import { adminRouter } from "./admin/routes.js";
import { SupabaseAdminWorkflowRepository, type AdminWorkflowRepository } from "./admin/workflow-repository.js";
import { createOpenApiDocument, swaggerAssets, swaggerPage } from "./api-docs.js";
import { SupabaseAdminCustomersRepository, type AdminCustomersRepository } from "./admin/customers-repository.js";
import { SupabaseAdminPropertiesRepository, type AdminPropertiesRepository } from "./admin/properties-repository.js";
import { SupabaseAdminLeadsRepository, type AdminLeadsRepository } from "./admin/leads-repository.js";
import { SupabaseAdminPurchasesRepository, type AdminPurchasesRepository } from "./admin/purchases-repository.js";
import { SupabaseAdminReferrersRepository, type AdminReferrersRepository } from "./admin/referrers-repository.js";
import { ResendMandateEmail, type MandateEmail } from "./listings/mandate-email.js";

export interface AppConfig {
  webAppUrl: string | undefined;
  auth?: AuthConfig | undefined;
  admin?: AdminConfig | undefined;
  adminRepository?: AdminRepository;
  adminCustomersRepository?: AdminCustomersRepository;
  adminPropertiesRepository?: AdminPropertiesRepository;
  adminLeadsRepository?: AdminLeadsRepository;
  adminPurchasesRepository?: AdminPurchasesRepository;
  adminReferrersRepository?: AdminReferrersRepository;
  adminWorkflowRepository?: AdminWorkflowRepository;
  adminIdentity?: AdminIdentity;
  adminEmail?: AdminInvitationEmail;
  gateway?: AuthGateway;
  dashboardRepository?: DashboardRepository;
  analyticsRepository?: AnalyticsRepository;
  categoryPerformanceRepository?: CategoryPerformanceRepository;
  ticketsRepository?: TicketsRepository;
  listingsRepository?: ListingsRepository;
  mediaStorage?: MediaStorage;
  purchasedPropertiesRepository?: PurchasedPropertiesRepository;
  referralsRepository?: ReferralsRepository;
  settingsRepository?: SettingsRepository;
  kycRepository?: KycRepository;
  publicAnalyticsRepository?: PublicAnalyticsRepository;
  publicSupportRepository?: PublicSupportRepository;
  careerApplicationsRepository?: CareerApplicationsRepository;
  publicPropertiesRepository?: PublicPropertiesRepository;
  savedPropertiesRepository?: SavedPropertiesRepository;
  publicInquiriesRepository?: PublicInquiriesRepository;
  sellAssistanceRepository?: SellAssistanceRepository;
  buyAssistanceRepository?: BuyAssistanceRepository;
  propertyViewingsRepository?: PropertyViewingsRepository;
  trustProxyHops?: number;
  enableApiDocs?: boolean;
  mandateEmail?: MandateEmail;
}

export function createApp(config: AppConfig): Express {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxyHops ?? 0);
  if (config.enableApiDocs) {
    app.get("/api-docs/openapi.json", (request, response) => {
      const serverUrl = `${request.protocol}://${request.get("host")}`;
      response.json(createOpenApiDocument(serverUrl));
    });
    app.use("/api-docs", swaggerAssets, swaggerPage);
  }
  app.use(helmet());
  const allowedOrigins=new Set([config.auth?.webOrigin,config.webAppUrl,config.admin?.appOrigin].filter((value):value is string=>Boolean(value)));
  app.use(cors({ origin:(origin,callback)=>callback(null,!origin||allowedOrigins.has(origin)), credentials: true, methods: ["GET", "POST", "PATCH", "DELETE"], allowedHeaders: ["Content-Type","Authorization","X-Beryl-Client","X-Beryl-Verify-Token","X-Beryl-Forgot-Token","X-Beryl-Recovery-Token","X-Beryl-OAuth-Token"] }));
  app.use(express.json({ limit: "16kb" }));

  app.get("/health", (_request, response) => {
    response.status(200).json({
      success: true,
      service: "beryl-shelter-api",
    });
  });

  if (config.auth) {
    const storage = config.mediaStorage ?? new CloudinaryStorage();
    app.use("/api/v1/public", publicAnalyticsRouter(config.auth, config.publicAnalyticsRepository ?? new SupabasePublicAnalyticsRepository(config.auth)));
    app.use("/api/v1/public/support", publicSupportRouter(config.auth, config.publicSupportRepository ?? new SupabasePublicSupportRepository(config.auth)));
    app.use("/api/v1/public/careers", publicCareersRouter(config.auth, config.careerApplicationsRepository ?? new SupabaseCareerApplicationsRepository(config.auth), storage));
    app.use("/api/v1/public/properties", publicPropertiesRouter(config.publicPropertiesRepository ?? new SupabasePublicPropertiesRepository(config.auth)));
    app.use("/api/v1/public/inquiries", publicInquiriesRouter(config.auth,config.publicInquiriesRepository??new SupabasePublicInquiriesRepository(config.auth)));
    app.use("/api/v1/public/sell-assistance", publicSellAssistanceRouter(config.auth, config.sellAssistanceRepository ?? new SupabaseSellAssistanceRepository(config.auth), storage));
    app.use("/api/v1/public/buy-assistance", publicBuyAssistanceRouter(config.auth, config.buyAssistanceRepository ?? new SupabaseBuyAssistanceRepository(config.auth), storage));
    app.use("/api/v1/public/property-viewings", publicPropertyViewingsRouter(config.auth, config.propertyViewingsRepository ?? new SupabasePropertyViewingsRepository(config.auth)));
    const gateway = config.gateway ?? new SupabaseAuthGateway(config.auth);
    const listings = config.listingsRepository ?? new SupabaseListingsRepository(config.auth);
    const tickets = config.ticketsRepository ?? new SupabaseTicketsRepository(config.auth);
    app.use("/api/v1/auth", authRouter(config.auth, gateway));
    app.use("/api/v1/dashboard", dashboardRouter(config.auth, gateway, config.dashboardRepository ?? new MessagesDashboardRepository(tickets,owner=>listings.recent(owner))));
    app.use("/api/v1/dashboard/analytics", analyticsRouter(config.auth, gateway, config.analyticsRepository ?? new SupabaseAnalyticsRepository(config.auth), config.categoryPerformanceRepository));
    app.use("/api/v1/dashboard/properties", purchasedPropertiesRouter(config.auth, gateway, config.purchasedPropertiesRepository ?? new SupabasePurchasedPropertiesRepository(config.auth)));
    app.use("/api/v1/dashboard/referrals", referralsRouter(config.auth,gateway,config.referralsRepository??new SupabaseReferralsRepository(config.auth)));
    app.use("/api/v1/saved-properties", savedPropertiesRouter(config.auth, gateway, config.savedPropertiesRepository ?? new SupabaseSavedPropertiesRepository(config.auth)));
    app.use("/api/v1/dashboard/settings", settingsRouter(config.auth,gateway,config.settingsRepository??new SupabaseSettingsRepository(config.auth),storage));
    app.use("/api/v1/dashboard/kyc",kycRouter(config.auth,gateway,config.kycRepository??new SupabaseKycRepository(config.auth),storage));
    const mandateEmail=config.mandateEmail??(config.admin?new ResendMandateEmail(config.admin,config.webAppUrl??config.auth.webOrigin):undefined);
    app.use("/api/v1/listings", listingsRouter(config.auth, gateway, listings, storage,mandateEmail));
    const adminWorkflow=config.adminWorkflowRepository??new SupabaseAdminWorkflowRepository(config.auth);
    app.use("/api/v1/messages", messagesRouter(config.auth,gateway,tickets,storage,adminWorkflow));
    if(config.admin)app.use("/api/v1/admin",adminRouter(config.auth,config.admin,config.adminRepository??new SupabaseAdminRepository(config.auth),config.adminCustomersRepository??new SupabaseAdminCustomersRepository(config.auth),config.adminPropertiesRepository??new SupabaseAdminPropertiesRepository(config.auth),config.adminLeadsRepository??new SupabaseAdminLeadsRepository(config.auth),config.adminPurchasesRepository??new SupabaseAdminPurchasesRepository(config.auth),config.adminReferrersRepository??new SupabaseAdminReferrersRepository(config.auth),storage,config.adminIdentity??new SupabaseAdminIdentity(config.auth),config.adminEmail??new ResendAdminInvitationEmail(config.admin),adminWorkflow));
  } else app.use(["/api/v1/auth", "/api/v1/dashboard", "/api/v1/listings", "/api/v1/messages"], (_request, _response, next) => next(unavailable()));
  if(!config.auth||!config.admin)app.use("/api/v1/admin",(_request,_response,next)=>next(unavailable()));
  app.use(authErrorHandler);
  return app;
}
