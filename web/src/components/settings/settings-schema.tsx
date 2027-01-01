import type { LucideIcon } from "lucide-react";
import { Bot, Building2, Palette, Shield, SwatchBook, UserRound, Users } from "lucide-react";
import { defaultTradeOsSettingsDraft, type TradeOsSettingsDraft } from "@/lib/settings";

export type SettingsFieldKind = "text" | "textarea" | "select" | "toggle" | "color";

export interface SettingsFieldOption { label: string; value: string; }

export interface SettingsFieldDefinition {
  key: keyof TradeOsSettingsDraft;
  kind: SettingsFieldKind;
  label: string;
  description: string;
  placeholder?: string;
  options?: SettingsFieldOption[];
  keywords?: string[];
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

export interface SettingsRecordRow { title: string; subtitle: string; meta: string; status?: string; }

export interface SettingsLinkItem { label: string; description: string; href: string; }

export type SettingsCardDefinition =
  | { kind: "fields"; id: string; title: string; description: string; columns?: 1 | 2; fields: SettingsFieldDefinition[]; sampleData?: boolean }
  | { kind: "assets"; id: string; title: string; description: string; assets: SettingsAssetDefinition[]; sampleData?: boolean }
  | { kind: "status"; id: string; title: string; description: string; items: SettingsStatusItem[]; sampleData?: boolean }
  | { kind: "records"; id: string; title: string; description: string; rows: SettingsRecordRow[]; sampleData?: boolean }
  | { kind: "links"; id: string; title: string; description: string; links: SettingsLinkItem[]; sampleData?: boolean }
  | { kind: "preview"; id: string; title: string; description: string; preview: "branding" | "documents" | "email"; sampleData?: boolean };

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
const field = (definition: SettingsFieldDefinition) => definition;

/**
 * Lane F simplification (pages-complexity-audit candidate 3): 15 sections
 * -> 7. Only controls with a real consumer stay editable here. Brand and
 * document identity live in Brand Studio, the single BrandProfile editor;
 * this page links there instead of re-editing the same record. Write-only
 * controls (communication toggles, template pickers, security/API policy
 * theatre, CRM/estimating workflow fields, overhead/profit/waste/material/
 * supplier defaults, developer "Not exposed" rows) are cut from the UI
 * only: stored values are retained because saves now send changed keys
 * only and the server preserves omitted keys.
 */
export const settingsSections: SettingsSectionDefinition[] = [
  {
    id: "company",
    title: "Company",
    description: "Workspace defaults. Company name, contact, logo, and document identity are edited in Brand Studio.",
    summary: "Timezone and workspace defaults.",
    icon: Building2,
    keywords: ["timezone", "company", "workspace"],
    stats: [],
    cards: [
      {
        kind: "fields",
        id: "company-workspace",
        title: "Workspace Defaults",
        description: "Timezone drives scheduling and day-boundary math. Everything about how your company looks on documents lives in Brand Studio.",
        columns: 2,
        fields: [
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
        ],
      },
      {
        kind: "links",
        id: "company-brand-link",
        title: "Company identity & documents",
        description: "Name, address, phone, license, insurance, logos, colors, and typography have one editor: Brand Studio.",
        links: [
          { label: "Open Brand Studio", description: "The single editor for your company and document identity.", href: "/brand-studio" },
        ],
      },
    ],
  },
  {
    id: "brand-documents",
    title: "Brand & Documents",
    description: "Branding and document defaults live in Brand Studio — one BrandProfile editor, not two.",
    summary: "Link to Brand Studio.",
    icon: Palette,
    keywords: ["branding", "logo", "colors", "typography", "documents", "pdf", "proposal style", "invoice style", "estimator"],
    stats: [],
    cards: [
      {
        kind: "fields",
        id: "brand-documents-estimator",
        title: "Document Estimator",
        description: "Default Estimator block (name, mobile, email) on proposals, contracts, and invoices. Leave the name blank for no block. Proposals and contracts keep the estimator recorded when sent or created; invoices and older documents without a recorded estimator show the current default when re-rendered.",
        columns: 2,
        fields: [
          field({
            key: "estimatorName",
            kind: "text",
            label: "Estimator name",
            description: "Printed under the Estimator heading. Blank means no Estimator block.",
            keywords: ["estimator", "name"],
          }),
          field({
            key: "estimatorMobile",
            kind: "text",
            label: "Estimator mobile",
            description: "Mobile number printed under the estimator name.",
            keywords: ["estimator", "mobile", "phone"],
          }),
          field({
            key: "estimatorEmail",
            kind: "text",
            label: "Estimator email",
            description: "Email printed under the estimator mobile.",
            keywords: ["estimator", "email"],
          }),
        ],
      },
      {
        kind: "links",
        id: "brand-studio-link",
        title: "Brand Studio",
        description: "Logos, colors, typography, trust signals, contact details, and document branding are edited in one place so Settings and Brand Studio can never overwrite each other.",
        links: [
          { label: "Open Brand Studio", description: "Edit the brand profile every customer-facing document inherits.", href: "/brand-studio" },
        ],
      },
    ],
  },
  {
    id: "costbook",
    title: "Pricing",
    description: "Defaults that shape every estimate before job-specific pricing overrides them.",
    summary: "Labor and markup defaults, pricing policy, payment schedule defaults.",
    icon: SwatchBook,
    keywords: ["labor rate", "markup", "pricing policy", "payment schedule", "supplier", "abc"],
    stats: [],
    cards: [
      {
        kind: "fields",
        id: "costbook-pricing",
        title: "Pricing Defaults",
        description: "These values establish baseline economics for every estimate.",
        columns: 2,
        fields: [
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
        ],
      },
    ],
  },
  {
    id: "team",
    title: "Team & Access",
    description: "People, roles, and workspace access using the current membership model.",
    summary: "Team directory and permission profiles.",
    icon: Users,
    keywords: ["users", "seats", "invite", "teammates", "permissions", "roles", "authorization", "admin"],
    stats: [],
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
    id: "ai",
    title: "Athena",
    description: "Athena organization policy, draft status, and saved memory.",
    summary: "Organization policy and memory.",
    icon: Bot,
    keywords: ["athena", "memory", "knowledge", "policy"],
    stats: [],
    cards: [
      {
        kind: "status",
        id: "ai-configuration-availability",
        title: "Athena configuration",
        description: "Previously saved values are retained. Athena follows deployment configuration and existing permissions; there are no provider, model, or budget controls to set here.",
        items: [
          { label: "Provider, model, and budget controls", value: "Unavailable" },
        ],
      },
    ],
  },
  {
    id: "account",
    title: "Account & Security",
    description: "Sign-in security, your TradeOS subscription, and customer card payments.",
    summary: "Security, subscription, and payments.",
    icon: Shield,
    keywords: ["security", "password", "mfa", "totp", "billing", "subscription", "payments", "stripe"],
    stats: [],
    cards: [
      {
        kind: "links",
        id: "account-links",
        title: "Account",
        description: "Each of these opens its dedicated page. There are no policy toggles here that nothing enforces.",
        links: [
          { label: "Security", description: "Two-factor authentication (TOTP) enrollment for your sign-in.", href: "/settings/security" },
          { label: "TradeOS subscription", description: "Your plan and subscription billing.", href: "/settings/billing" },
          { label: "Customer card payments", description: "Stripe Connect onboarding so customers can pay by card.", href: "/settings/payments" },
        ],
      },
    ],
  },
  {
    id: "personal",
    title: "Personal",
    description: "Preferences that apply to you on this device, not the whole workspace.",
    summary: "Per-device display preferences.",
    icon: UserRound,
    keywords: ["personal", "hero", "today", "display"],
    stats: [],
    cards: [
      {
        kind: "status",
        id: "personal-device",
        title: "This device",
        description: "The Today hero style below is stored per device and does not change the workspace for anyone else.",
        items: [
          { label: "Today hero style", value: "Per device" },
        ],
      },
    ],
  },
];
