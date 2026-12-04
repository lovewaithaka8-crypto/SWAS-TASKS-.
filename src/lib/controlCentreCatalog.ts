import type {
  DepartmentId,
  PlatformGlobalSettings,
  StaffPermissionAction,
} from '../types/marketplace';

export interface DepartmentDefinition {
  id: DepartmentId;
  label: string;
  workplaceTitle: string;
  workplaceDescription: string;
  roleTitles: string[];
  defaultPermissions: StaffPermissionAction[];
}

export const DEPARTMENTS_CATALOG: DepartmentDefinition[] = [
  {
    id: 'user_management',
    label: 'User Management',
    workplaceTitle: 'User Accounts & Security Workplace',
    workplaceDescription:
      'Worker onboarding, identity verification, registration approvals, suspensions, and login security.',
    roleTitles: [
      'User Operations Officer',
      'Verification Specialist',
      'Trust & Safety Reviewer',
      'User Management Admin',
    ],
    defaultPermissions: ['view', 'edit', 'approve', 'reject', 'suspend', 'export'],
  },
  {
    id: 'client_management',
    label: 'Client Management',
    workplaceTitle: 'Client Operations & Enterprise Workplace',
    workplaceDescription:
      'Client onboarding, business verification, client task oversight, and enterprise support tickets.',
    roleTitles: [
      'Client Onboarding Officer',
      'Enterprise Client Manager',
      'Client Support Lead',
      'Client Management Admin',
    ],
    defaultPermissions: ['view', 'edit', 'approve', 'reject', 'export'],
  },
  {
    id: 'task_monitoring',
    label: 'Task Monitoring',
    workplaceTitle: 'Task Moderation & Sources Workplace',
    workplaceDescription:
      'Task publication moderation, configurable categories, and authorized GWENO HUB / partner imports.',
    roleTitles: [
      'Task Quality Moderator',
      'Category Curator',
      'Policy Compliance Reviewer',
      'Task Moderator',
    ],
    defaultPermissions: ['view', 'create', 'edit', 'approve', 'reject', 'export'],
  },
  {
    id: 'bids_assignments',
    label: 'Bids & Assignments',
    workplaceTitle: 'Workforce Operations & 90-Min Review Workplace',
    workplaceDescription:
      'Bids monitoring, active assignments, 90-minute review queue, corrections, holds, and dispute resolution.',
    roleTitles: [
      'Workforce Operations Coordinator',
      'Dispute Resolution Officer',
      'Submission Auditor',
      'Workforce Operations Admin',
    ],
    defaultPermissions: ['view', 'edit', 'approve', 'reject', 'export'],
  },
  {
    id: 'finance_control',
    label: 'Finance Control',
    workplaceTitle: 'SWAS Finance & Payouts Workplace',
    workplaceDescription:
      'KES/multi-currency wallets, deposits, transactions, withdrawals, institutions, and financial reconciliation.',
    roleTitles: [
      'Finance Analyst',
      'Withdrawal Review Officer',
      'Reconciliation Specialist',
      'Finance Admin',
    ],
    defaultPermissions: ['view', 'approve', 'reject', 'export', 'manage'],
  },
  {
    id: 'api_management',
    label: 'API Management',
    workplaceTitle: 'API Keys & Integrations Workplace',
    workplaceDescription:
      'Connected applications, scoped API keys, rate limits, webhooks, and request telemetry.',
    roleTitles: [
      'Integration Engineer',
      'Webhook Operator',
      'API Security Specialist',
      'API Administrator',
    ],
    defaultPermissions: ['view', 'create', 'edit', 'revoke', 'manage'],
  },
  {
    id: 'activity_logs',
    label: 'Activity Logs',
    workplaceTitle: 'Monitoring & Audit Records Workplace',
    workplaceDescription:
      'Immutable platform audit trails, security alerts, staff access history, and compliance exports.',
    roleTitles: [
      'Compliance Auditor',
      'Security Analyst',
      'Audit Trail Reviewer',
      'Audit Administrator',
    ],
    defaultPermissions: ['view', 'export'],
  },
  {
    id: 'platform_settings',
    label: 'Platform Settings',
    workplaceTitle: 'Platform Configuration & Governance Workplace',
    workplaceDescription:
      'Website branding, commission rules, registration controls, maintenance mode, and legal policies.',
    roleTitles: [
      'Platform Operations Specialist',
      'Policy & Legal Editor',
      'Configuration Lead',
      'Platform Configuration Admin',
    ],
    defaultPermissions: ['view', 'edit', 'manage'],
  },
];

export const ALL_STAFF_PERMISSIONS: { id: StaffPermissionAction; label: string }[] = [
  { id: 'view', label: 'View Records' },
  { id: 'create', label: 'Create Items' },
  { id: 'edit', label: 'Edit / Moderate' },
  { id: 'approve', label: 'Approve' },
  { id: 'reject', label: 'Reject' },
  { id: 'suspend', label: 'Suspend / Hold' },
  { id: 'revoke', label: 'Revoke Access / Keys' },
  { id: 'export', label: 'Export Reports' },
  { id: 'manage', label: 'Full Dept Manage' },
];

export const API_SCOPES_CATALOG = [
  'public:config:read',
  'tasks:read',
  'tasks:write',
  'users:read',
  'clients:read',
  'bids:read',
  'assignments:read',
  'finance:read',
  'payouts:create',
  'payouts:read',
  'webhooks:write',
] as const;

export function getDepartmentDefinition(id: DepartmentId): DepartmentDefinition {
  return (
    DEPARTMENTS_CATALOG.find((d) => d.id === id) || DEPARTMENTS_CATALOG[0]
  );
}

export function buildDefaultPlatformSettings(): PlatformGlobalSettings {
  return {
    id: 'global',
    siteName: 'SWAS TASKS',
    tagline: 'Two-Sided Task Marketplace · Settled in Kenyan Shillings (KES)',
    logoUrl: '',
    backgroundUrl: '',
    officialEmail: 'swastaskorg@gmail.com',
    supportPhone: '+254 700 000 000',
    themeSettings: {
      accentColor: 'royal',
      compactMode: false,
    },
    maintenanceMode: {
      enabled: false,
      headline: 'Scheduled Platform Maintenance',
      message:
        'SWAS TASKS is performing a brief operational upgrade to ensure fast and reliable task settlement. Normal workspace access will resume shortly.',
      estimatedReturn: 'Less than 30 minutes',
    },
    financeSettings: {
      platformCommissionPercent: 10,
      minWithdrawalKes: 100,
      defaultCurrency: 'KES',
    },
    registrationSettings: {
      allowWorkerSignup: true,
      allowClientSignup: true,
      requireAdminApproval: true,
      allowTaskPosting: true,
    },
    updatedBy: 'system',
    updatedAtMs: 0,
  };
}
