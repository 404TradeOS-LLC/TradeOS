import type { LucideIcon } from "lucide-react";
import {
  Bell,
  Bot,
  Briefcase,
  Building2,
  FileStack,
  KeyRound,
  Palette,
  Receipt,
  Scale,
  SearchCheck,
  Settings2,
  Shield,
  SwatchBook,
  Users,
  Wrench,
} from "lucide-react";
import { defaultTradeOsSettingsDraft, type TradeOsSettingsDraft } from "@/lib/settings";

export type SettingsFieldKind = "text" | "textarea" | "select" | "toggle" | "color";

export interface SettingsFieldOption {
  label: string;
  value: string;
}

export interface SettingsFieldDefinition {
  key: keyof TradeOsSettingsDraft;
  kind: SettingsFieldKind;
  label: string;
  description: string;
  placeholder?: string;
  options?: SettingsFieldOption[];
  keywords?: string[];
  /**
   * Capability truth: a disabled field names a channel with no delivery
   * path behind it. It stays visible and honest instead of accepting a
   * preference the product cannot honor. Remove only when the delivery
   * path is built and staging-proved.
   */
  disabled?: boolean;
}

export interface SettingsAssetDefinition {
  key: keyof TradeOsSettingsDraft;
  label: string;
  description: string;
  accept: string;
  keywords?: string[];
}

export interface SettingsStatusItem {
  label: string;
  value: string;
  tone?: "default" | "good" | "warn";
  description?: string;
}

export interface SettingsRecordRow {
  title: string;
  subtitle: string;
  meta: string;
  status?: string;
}

export type SettingsCardDefinition =
  | {
      kind: "fields";
      id: string;
      title: string;
      description: string;
      columns?: 1 | 2;
      fields: SettingsFieldDefinition[];
      sampleData?: boolean;
    }
  | {
      kind: "assets";
      id: string;
      title: string;
      description: string;
      assets: SettingsAssetDefinition[];
      sampleData?: boolean;
    }
  | {
      kind: "status";
      id: string;
      title: string;
      description: string;
      items: SettingsStatusItem[];
      sampleData?: boolean;
    }
  | {
      kind: "records";
      id: string;
      title: string;
      description: string;
      rows: SettingsRecordRow[];
      sampleData?: boolean;
    }
  | {
      kind: "preview";
      id: string;
      title: string;
      description: string;
      preview: "branding" | "documents" | "email";
      sampleData?: boolean;
    };

export interface SettingsSectionDefinition {
  id: string;
  title: string;
  description: string;
  summary: string;
  icon: LucideIcon;
  keywords: string[];
  stats: SettingsStatusItem[];
  cards: SettingsCardDefinition[];
}

export const initialSettingsDraft: TradeOsSettingsDraft = defaultTradeOsSettingsDraft;

const commonCurrencyOptions = [
  { label: "US Dollar (USD)", value: "USD" },
  { label: "Canadian Dollar (CAD)", value: "CAD" },
  { label: "Euro (EUR)", value: "EUR" },
];

const field = (definition: SettingsFieldDefinition) => definition;

export const settingsSections: SettingsSectionDefinition[] = [
  {
    id: "general",
    title: "General",
    description: "Core company defaults that shape the entire workspace.",
    summary: "Location, language, display, and theme preferences.",
    icon: Settings2,
    keywords: ["timezone", "currency", "theme", "language", "accent"],
    stats: [
      { label: "Workspace", value: "Organization settings" },
      { label: "Theme", value: initialSettingsDraft.theme },
      { label: "Locale", value: `${initialSettingsDraft.language} / ${initialSettingsDraft.currency}` },
    ],
    cards: [
      {
        kind: "fields",
        id: "general-workspace",
        title: "Workspace Defaults",
        description: "These values drive formatting, scheduling, and document defaults across TradeOS.",
        columns: 2,
        fields: [
          field({
            key: "companyName",
            kind: "text",
            label: "Company name",
            description: "Shown in navigation, documents, and customer-facing experiences.",
            keywords: ["business name", "org name"],
          }),
          field({
            key: "timezone",
            kind: "select",
            label: "Timezone",
            description: "Used for reminders, site visit timing, and audit events.",
            options: [
              { label: "Eastern - Indianapolis", value: "America/Indiana/Indianapolis" },
              { label: "Central - Chicago", value: "America/Chicago" },
              { label: "Mountain - Denver", value: "America/Denver" },
              { label: "Pacific - Los Angeles", value: "America/Los_Angeles" },
            ],
          }),
          field({
            key: "currency",
            kind: "select",
            label: "Currency",
            description: "Default pricing currency for estimates, invoices, and reports.",
            options: commonCurrencyOptions,
          }),
          field({
            key: "units",
            kind: "select",
            label: "Units",
            description: "Controls measurement defaults inside intake and estimating.",
            options: [
              { label: "Imperial", value: "Imperial" },
              { label: "Metric", value: "Metric" },
            ],
          }),
          field({
            key: "language",
            kind: "select",
            label: "Language",
            description: "Default authoring language for internal UI and generated content.",
            options: [
              { label: "English (US)", value: "en-US" },
              { label: "English (Canada)", value: "en-CA" },
              { label: "Spanish (US)", value: "es-US" },
            ],
          }),
          field({
            key: "dateFormat",
            kind: "select",
            label: "Date format",
            description: "How dates render in the UI and customer-facing documents.",
            options: [
              { label: "Jul 3, 2026", value: "MMM d, yyyy" },
              { label: "07/03/2026", value: "MM/dd/yyyy" },
              { label: "2026-07-03", value: "yyyy-MM-dd" },
            ],
          }),
          field({
            key: "theme",
            kind: "select",
            label: "Theme",
            description: "Controls default light, dark, or system appearance.",
            options: [
              { label: "System", value: "System" },
              { label: "Light", value: "Light" },
              { label: "Dark", value: "Dark" },
            ],
          }),
          field({
            key: "accentColor",
            kind: "color",
            label: "Accent color",
            description: "Used for CTA emphasis and selected navigation states.",
            keywords: ["highlight", "brand accent"],
          }),
        ],
      },
    ],
  },
  {
    id: "company",
    title: "Company",
    description: "Identity and business details used throughout TradeOS.",
    summary: "Contact info, licensing, insurance, and business profile.",
    icon: Building2,
    keywords: ["logo", "address", "phone", "website", "tax", "license", "insurance"],
    stats: [{ label: "Profile", value: "Organization settings" }],
    cards: [
      {
        kind: "assets",
        id: "company-assets",
        title: "Identity Assets",
        description: "Keep logos and icons ready for the app shell, documents, and portals.",
        assets: [
          { key: "logoUrl", label: "Logo", description: "Primary light-surface logo.", accept: "image/png,image/jpeg,image/webp,image/gif,image/x-icon", keywords: ["logo"] },
          { key: "darkLogoUrl", label: "Dark logo", description: "Optimized for dark backgrounds.", accept: "image/png,image/jpeg,image/webp,image/gif,image/x-icon", keywords: ["dark logo"] },
          { key: "iconUrl", label: "Favicon / Icon", description: "Shown in tabs, shortcuts, and compact UI.", accept: "image/png,image/jpeg,image/webp,image/gif,image/x-icon", keywords: ["favicon", "icon"] },
        ],
      },
      {
        kind: "fields",
        id: "company-profile",
        title: "Business Profile",
        description: "This information powers documents, signatures, and trust signals.",
        columns: 2,
        fields: [
          field({
            key: "address",
            kind: "textarea",
            label: "Address",
            description: "Primary business mailing address.",
          }),
          field({
            key: "phone",
            kind: "text",
            label: "Phone",
            description: "Primary customer-facing phone number.",
          }),
          field({
            key: "website",
            kind: "text",
            label: "Website",
            description: "Canonical website used in email signatures and docs.",
          }),
          field({
            key: "taxId",
            kind: "text",
            label: "Tax ID",
            description: "Business tax identifier for billing and exports.",
          }),
          field({
            key: "licenseNumber",
            kind: "text",
            label: "License numbers",
            description: "State or municipality contractor credentials.",
          }),
          field({
            key: "insuranceProvider",
            kind: "text",
            label: "Insurance provider",
            description: "Primary carrier name for trust and compliance docs.",
          }),
          field({
            key: "insurancePolicy",
            kind: "text",
            label: "Insurance policy",
            description: "Primary policy number used in contracts and COIs.",
          }),
        ],
      },
    ],
  },
  {
    id: "team",
    title: "Team & Access",
    description: "People, roles, and workspace access using the current membership model.",
    summary: "Permission-aware team and access posture.",
    icon: Users,
    keywords: ["users", "seats", "invite", "teammates"],
    stats: [{ label: "Directory", value: "Live membership" }],
    cards: [
      {
        kind: "records",
        id: "team-directory",
        title: "Active Team",
        description: "Live organization membership from the current workspace.",
        rows: [],
      },
    ],
  },
  {
    id: "roles-permissions",
    title: "Roles & Permissions",
    description: "Permission boundaries for estimators, project managers, and admins.",
    summary: "Role policy snapshots and access posture.",
    icon: Scale,
    keywords: ["permissions", "roles", "authorization", "admin"],
    stats: [{ label: "Profiles", value: "Live membership model" }],
    cards: [
      {
        kind: "records",
        id: "roles-summary",
        title: "Permission Profiles",
        description: "Live role inventory based on the current membership model.",
        rows: [],
      },
    ],
  },
  {
    id: "branding",
    title: "Branding",
    description: "Control how TradeOS looks across PDFs, emails, and portals.",
    summary: "Assets, colors, typography, and branded previews.",
    icon: Palette,
    keywords: ["branding", "logo", "colors", "typography", "proposal style", "invoice style"],
    stats: [
      { label: "Preview mode", value: "Live", tone: "good" },
      { label: "Primary color", value: initialSettingsDraft.brandPrimary },
      { label: "Accent", value: initialSettingsDraft.brandSecondary },
    ],
    cards: [
      {
        kind: "assets",
        id: "branding-assets",
        title: "Brand Asset Library",
        description: "Upload every surface TradeOS needs to feel like your company.",
        assets: [
          { key: "logoUrl", label: "Logo", description: "Default brand mark.", accept: "image/png,image/jpeg,image/webp,image/gif,image/x-icon", keywords: ["logo"] },
          { key: "darkLogoUrl", label: "Dark logo", description: "For dark PDFs and portals.", accept: "image/png,image/jpeg,image/webp,image/gif,image/x-icon", keywords: ["dark logo"] },
          { key: "iconUrl", label: "Icon", description: "Compact app and favicon mark.", accept: "image/png,image/jpeg,image/webp,image/gif,image/x-icon", keywords: ["favicon", "icon"] },
          { key: "watermarkUrl", label: "Watermark", description: "Optional faint document backdrop.", accept: "image/png,image/jpeg,image/webp,image/gif,image/x-icon", keywords: ["watermark"] },
        ],
      },
      {
        kind: "fields",
        id: "branding-system",
        title: "Brand System",
        description: "Document and communication styling used by estimates, proposals, invoices, and contracts.",
        columns: 2,
        fields: [
          field({
            key: "brandPrimary",
            kind: "color",
            label: "Brand primary",
            description: "Core dark tone for headings and dividers.",
          }),
          field({
            key: "brandSecondary",
            kind: "color",
            label: "Brand accent",
            description: "Highlight color for CTAs and totals.",
          }),
          field({
            key: "typography",
            kind: "select",
            label: "Typography",
            description: "Primary type family for PDFs and customer emails.",
            options: [
              { label: "Geist Sans", value: "Geist Sans" },
              { label: "IBM Plex Sans", value: "IBM Plex Sans" },
              { label: "Avenir Next", value: "Avenir Next" },
            ],
          }),
          field({
            key: "pdfAppearance",
            kind: "select",
            label: "PDF appearance",
            description: "Controls density, contrast, and visual framing.",
            options: [
              { label: "High contrast", value: "High contrast" },
              { label: "Minimal", value: "Minimal" },
              { label: "Presentation", value: "Presentation" },
            ],
          }),
          field({
            key: "emailSignature",
            kind: "textarea",
            label: "Email signature",
            description: "Appended to notifications and outbound messages.",
            keywords: ["signature", "email footer"],
          }),
          field({
            key: "proposalStyle",
            kind: "select",
            label: "Proposal styling",
            description: "Sets hierarchy, spacing, and hero treatment for proposals.",
            options: [
              { label: "Modern", value: "Modern" },
              { label: "Classic", value: "Classic" },
              { label: "Editorial", value: "Editorial" },
            ],
            keywords: ["proposal", "styling"],
          }),
          field({
            key: "invoiceStyle",
            kind: "select",
            label: "Invoice styling",
            description: "Controls density and emphasis in billing documents.",
            options: [
              { label: "Compact", value: "Compact" },
              { label: "Balanced", value: "Balanced" },
              { label: "Detailed", value: "Detailed" },
            ],
            keywords: ["invoice"],
          }),
          field({
            key: "contractStyle",
            kind: "select",
            label: "Contract styling",
            description: "Determines legal document presentation.",
            options: [
              { label: "Formal", value: "Formal" },
              { label: "Balanced", value: "Balanced" },
              { label: "Minimal", value: "Minimal" },
            ],
            keywords: ["contract"],
          }),
        ],
      },
      {
        kind: "preview",
        id: "branding-preview",
        title: "Live Preview",
        description: "See the current brand system applied to customer-facing surfaces.",
        preview: "branding",
      },
    ],
  },
  {
    id: "costbook",
    title: "Pricing",
    description: "Defaults that shape every estimate before job-specific pricing overrides them.",
    summary: "Labor, markup, overhead, waste, materials, and supplier defaults.",
    icon: SwatchBook,
    keywords: ["labor rate", "markup", "overhead", "profit", "regional pricing", "supplier"],
    stats: [
      { label: "Region", value: initialSettingsDraft.costRegion },
      { label: "Labor rate", value: `$${initialSettingsDraft.laborRate}/hr` },
      { label: "Margin profile", value: `${initialSettingsDraft.markupPercent}% markup` },
    ],
    cards: [
      {
        kind: "fields",
        id: "costbook-pricing",
        title: "Pricing Engine Defaults",
        description: "These values establish baseline economics for every estimate.",
        columns: 2,
        fields: [
          field({
            key: "costRegion",
            kind: "text",
            label: "Regional pricing",
            description: "Default market area that anchors labor and material assumptions.",
          }),
          field({
            key: "laborRate",
            kind: "text",
            label: "Labor rate",
            description: "Blended labor burden per hour.",
            keywords: ["labor", "hourly rate"],
          }),
          field({
            key: "markupPercent",
            kind: "text",
            label: "Markup",
            description: "Standard markup applied to estimate totals.",
          }),
          field({
            key: "overheadPercent",
            kind: "text",
            label: "Overhead",
            description: "Overhead recovery percentage built into pricing.",
          }),
          field({
            key: "profitPercent",
            kind: "text",
            label: "Profit",
            description: "Target profit percentage for default pricing.",
          }),
          field({
            key: "wasteFactor",
            kind: "text",
            label: "Waste factors",
            description: "Default waste applied to materials and assemblies.",
          }),
          field({
            key: "materialDefault",
            kind: "text",
            label: "Material defaults",
            description: "Default material family used for common estimate seeds.",
          }),
          field({
            key: "supplierPreference",
            kind: "text",
            label: "Supplier preferences",
            description: "Preferred supplier stack for recommendations and sourcing.",
          }),
        ],
      },
    ],
  },
  {
    id: "ai",
    title: "Athena",
    description: "See which Athena controls are available in workspace settings.",
    summary: "Workspace configuration availability.",
    icon: Bot,
    keywords: ["model", "provider", "temperature", "budget", "ocr", "transcription", "auto-estimate"],
    stats: [],
    cards: [
      {
        kind: "status",
        id: "ai-configuration-availability",
        title: "Athena configuration",
        description: "Previously saved values are retained. Athena currently follows deployment configuration and existing permissions.",
        items: [
          { label: "Provider, model, and temperature controls", value: "Unavailable" },
          { label: "Monthly budget and prompt template controls", value: "Unavailable" },
          { label: "Athena permission and automatic estimate controls", value: "Unavailable" },
          { label: "Transcription and document recognition controls", value: "Unavailable" },
        ],
      },
    ],
  },
  {
    id: "knowledge-engine",
    title: "Knowledge Engine",
    description: "Live read-only counts from the shared document index Athena cites.",
    summary: "Published reference passages, counted live.",
    icon: SearchCheck,
    keywords: ["index", "embeddings", "cache", "runtime", "knowledge", "passages", "references"],
    stats: [],
    cards: [
      {
        kind: "status",
        id: "knowledge-diagnostics",
        title: "Knowledge Engine controls",
        description: "Previously saved values are retained. Counts above are read live; nothing here changes the index.",
        items: [
          { label: "Embeddings and cache controls", value: "Unavailable" },
        ],
      },
    ],
  },
  {
    id: "estimating",
    title: "Estimating",
    description: "Workflows and approval rules that govern estimate output.",
    summary: "Approval chain and default estimate package.",
    icon: Receipt,
    keywords: ["estimate", "approval", "pricing", "automation"],
    stats: [
      { label: "Approval flow", value: initialSettingsDraft.estimateApprovalFlow },
      { label: "Default template", value: initialSettingsDraft.proposalTemplate },
    ],
    cards: [
      {
        kind: "fields",
        id: "estimating-workflow",
        title: "Estimate Workflow",
        description: "Keep estimating consistent across teams and job types.",
        columns: 2,
        fields: [
          field({
            key: "estimateApprovalFlow",
            kind: "text",
            label: "Approval flow",
            description: "Ordered review chain before estimates become proposal-ready.",
          }),
          field({
            key: "proposalTemplate",
            kind: "text",
            label: "Default estimate package",
            description: "Template family used for the most common jobs.",
          }),
        ],
      },
    ],
  },
  {
    id: "crm",
    title: "CRM",
    description: "Project-first operating defaults for lead and customer flows.",
    summary: "Pipeline posture and customer handoff defaults.",
    icon: Briefcase,
    keywords: ["crm", "pipeline", "lead", "customer"],
    stats: [
      { label: "Operating model", value: initialSettingsDraft.crmPipelineMode, tone: "good" },
      { label: "Lead routing", value: "Manual review" },
      { label: "Customer sync", value: "Instant" },
    ],
    cards: [
      {
        kind: "fields",
        id: "crm-workflow",
        title: "CRM Workflow",
        description: "Keep the workspace aligned with TradeOS's project-centered operating model.",
        fields: [
          field({
            key: "crmPipelineMode",
            kind: "select",
            label: "Pipeline mode",
            description: "Controls whether your operating model centers on projects or traditional deals.",
            options: [
              { label: "Project-first", value: "Project-first" },
              { label: "Lead-first", value: "Lead-first" },
            ],
          }),
        ],
      },
    ],
  },
  {
    id: "documents",
    title: "Documents",
    description: "Customer-facing document defaults and preview controls.",
    summary: "Package selection, styling, and branded output defaults.",
    icon: FileStack,
    keywords: ["documents", "pdf", "invoice", "proposal", "contract", "change order", "purchase order"],
    stats: [
      { label: "Templates", value: "6 active" },
      { label: "Preview", value: "Branded", tone: "good" },
      { label: "Output", value: initialSettingsDraft.pdfAppearance },
    ],
    cards: [
      {
        kind: "fields",
        id: "document-templates",
        title: "Document Defaults",
        description: "Choose the primary template per document type.",
        columns: 2,
        fields: [
          field({
            key: "proposalTemplate",
            kind: "text",
            label: "Estimates / Proposals",
            description: "Default package for estimates and proposal exports.",
            keywords: ["estimate template", "proposal"],
          }),
          field({
            key: "contractTemplate",
            kind: "text",
            label: "Contracts",
            description: "Default contract template family.",
            keywords: ["contract"],
          }),
          field({
            key: "invoiceTemplate",
            kind: "text",
            label: "Invoices",
            description: "Default invoice presentation and structure.",
            keywords: ["invoice"],
          }),
          field({
            key: "changeOrderTemplate",
            kind: "text",
            label: "Change Orders",
            description: "Template used when scope or pricing changes mid-project.",
          }),
          field({
            key: "purchaseOrderTemplate",
            kind: "text",
            label: "Purchase Orders",
            description: "Default supplier purchase order format.",
          }),
        ],
      },
      {
        kind: "preview",
        id: "documents-preview",
        title: "Branded Document Preview",
        description: "Preview how your selected styles and templates come together.",
        preview: "documents",
      },
    ],
  },
  {
    id: "notifications",
    title: "Communication",
    description: "How teams and customers hear about the work that matters.",
    summary: "Email, SMS, reminders, digests, and project alert preferences.",
    icon: Bell,
    keywords: ["email", "sms", "push", "reminders", "digest", "smtp"],
    stats: [
      { label: "Email", value: initialSettingsDraft.emailNotifications ? "Enabled" : "Disabled", tone: "good" },
      { label: "SMS", value: initialSettingsDraft.smsNotifications ? "Enabled" : "Disabled" },
      { label: "Digest", value: initialSettingsDraft.dailyDigest ? "Daily" : "Off" },
    ],
    cards: [
      {
        kind: "fields",
        id: "notification-channels",
        title: "Notification Channels",
        description: "Choose which channels stay active and how often reminders fire.",
        columns: 2,
        fields: [
          field({
            key: "emailNotifications",
            kind: "toggle",
            label: "Email",
            description: "Send project updates and workflow reminders by email.",
            keywords: ["smtp", "email delivery"],
          }),
          field({
            key: "smsNotifications",
            kind: "toggle",
            label: "SMS",
            description: "Send reminders and urgent alerts by text.",
          }),
          field({
            key: "pushNotifications",
            kind: "toggle",
            label: "Push (not available yet)",
            description:
              "No push delivery is connected yet, so this stays off. Email and digest are unaffected.",
            disabled: true,
          }),
          field({
            key: "reminderTiming",
            kind: "select",
            label: "Reminder timing",
            description: "Default lead time for due-date reminders.",
            options: [
              { label: "1 hour before", value: "1 hour before" },
              { label: "24 hours before", value: "24 hours before" },
              { label: "48 hours before", value: "48 hours before" },
            ],
          }),
          field({
            key: "dailyDigest",
            kind: "toggle",
            label: "Daily digest",
            description: "Send a summary of due work and open approvals each morning.",
          }),
          field({
            key: "projectAlerts",
            kind: "toggle",
            label: "Project alerts",
            description: "Notify the team when project status, tasks, or documents change.",
          }),
          field({
            key: "paymentReminders",
            kind: "toggle",
            label: "Payment reminders",
            description: "Remind customers about outstanding invoices automatically.",
          }),
        ],
      },
    ],
  },
  {
    id: "api-keys",
    title: "API Keys",
    description: "Token surfaces for service integrations and developer workflows.",
    summary: "Scoped keys, expiry posture, and rotation guidance.",
    icon: KeyRound,
    keywords: ["api keys", "tokens", "credentials", "secret"],
    stats: [
      { label: "Issued keys", value: "Not exposed" },
      { label: "Rotation policy", value: initialSettingsDraft.apiTokenPolicy },
    ],
    cards: [
      {
        kind: "fields",
        id: "api-policy",
        title: "Token Policy",
        description: "Workspace-wide defaults for API key issuance and rotation.",
        fields: [
          field({
            key: "apiTokenPolicy",
            kind: "select",
            label: "API token management",
            description: "Default expiry and rotation posture for issued keys.",
            options: [
              { label: "30-day expiry", value: "30-day expiry" },
              { label: "90-day expiry", value: "90-day expiry" },
              { label: "Manual rotation", value: "Manual rotation" },
            ],
          }),
        ],
      },
    ],
  },
  {
    id: "security",
    title: "Security",
    description: "Policies and visibility for keeping the workspace safe.",
    summary: "Password, MFA, sessions, logins, and device posture.",
    icon: Shield,
    keywords: ["security", "password", "mfa", "sessions", "login history", "devices"],
    stats: [
      { label: "MFA", value: initialSettingsDraft.mfaRequired ? "Required" : "Optional", tone: "good" },
      { label: "Sessions", value: "Not exposed" },
    ],
    cards: [
      {
        kind: "fields",
        id: "security-policies",
        title: "Security Policies",
        description: "Core policies for authentication and workspace access.",
        columns: 2,
        fields: [
          field({
            key: "passwordPolicy",
            kind: "select",
            label: "Password policy",
            description: "Default password complexity requirement.",
            options: [
              { label: "10 characters", value: "10 characters" },
              { label: "12 characters + mixed case", value: "12 characters + mixed case" },
              { label: "14 characters + symbols", value: "14 characters + symbols" },
            ],
          }),
          field({
            key: "mfaRequired",
            kind: "toggle",
            label: "MFA",
            description: "Require multi-factor auth for every team member.",
          }),
          field({
            key: "sessionTimeout",
            kind: "select",
            label: "Session management",
            description: "Maximum idle session age before re-authentication is required.",
            options: [
              { label: "8 hours", value: "8 hours" },
              { label: "12 hours", value: "12 hours" },
              { label: "24 hours", value: "24 hours" },
            ],
          }),
          field({
            key: "loginAlerts",
            kind: "toggle",
            label: "Login history alerts",
            description: "Email admins when new devices or suspicious logins appear.",
          }),
        ],
      },
    ],
  },
  {
    id: "developer",
    title: "Developer",
    description: "Operational metadata for debugging, environment awareness, and release posture.",
    summary: "Versioning, environment, flags, and health context.",
    icon: Wrench,
    keywords: ["version", "environment", "git commit", "build", "database", "feature flags", "health"],
    stats: [
      { label: "Health", value: "Not exposed" },
    ],
    cards: [
      {
        kind: "status",
        id: "developer-metadata",
        title: "Runtime Metadata",
        description: "Server-provided build details. Values not exposed by a diagnostics source are labelled as such.",
        items: [
          { label: "Version", value: "Not exposed", description: "Shown from server metadata when available." },
          { label: "Environment", value: "Not exposed", description: "Shown from server metadata when available." },
          { label: "Git commit", value: "Not exposed", description: "Shown from deployment metadata when available." },
          { label: "Build number", value: "Not exposed", description: "Shown from deployment metadata when available." },
          { label: "Database version", value: "Not exposed", description: "No diagnostics source exposes this yet." },
          { label: "Feature flags", value: "Not exposed", description: "No diagnostics source exposes this yet." },
          { label: "Health status", value: "Not exposed", description: "No live health claim is shown until a diagnostics source exposes it." },
        ],
      },
    ],
  },
];
