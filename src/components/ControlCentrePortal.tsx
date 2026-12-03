import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Briefcase,
  Building2,
  ClipboardCheck,
  FileText,
  FolderKanban,
  Gavel,
  Globe,
  HelpCircle,
  KeyRound,
  Landmark,
  LayoutDashboard,
  Link2,
  Lock,
  LogOut,
  Mail,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  Server,
  Settings2,
  ShieldCheck,
  UserCheck,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getDepartmentDefinition } from '../lib/controlCentreCatalog';
import type {
  AccountApplicationRecord,
  AdminAutoApprovalSettings,
  Announcement,
  ApiKeyRecord,
  ApiRequestLogRecord,
  Assignment,
  Bid,
  CentralEmailSettings,
  ConnectedAppRecord,
  DepartmentId,
  DisputeRecord,
  EmailDeliveryLog,
  FinancialAuditLog,
  FinancialPlatformConfig,
  LedgerTransaction,
  MarketplaceTask,
  OperationalAuditLog,
  PlatformGlobalSettings,
  PolicyAcceptanceRecord,
  PolicyCategory,
  PolicyDocument,
  PolicyRegistryManifest,
  PolicyRevision,
  SecurityEvent,
  StaffInvitationRecord,
  StaffLoginHistoryEntry,
  StaffMemberRecord,
  StaffPermissionAction,
  StaffWorkplaceRecord,
  SupportTicket,
  TaskApprovalTimer,
  TaskCategoryConfig,
  TaskCorrection,
  TaskSourceConfig,
  TaskSourceImport,
  TaskSubmission,
  UserPrivate,
  WalletLedgerEntry,
  WebhookEndpointRecord,
  WebhookLogRecord,
  WithdrawalRequest,
} from '../types/marketplace';
import { AdminFinancialControlPages } from './AdminFinancialControlPages';
import { AdminOperationsPages } from './AdminOperationsPages';
import { AdminPolicyControlPages } from './AdminPolicyControlPages';
import {
  ActivityLogsModule,
  ApiAndAppsManagementModule,
  BidsAssignmentsDisputesModule,
  ControlOverviewModule,
  FileDocumentRegistryModule,
  InstitutionMonitoringModule,
  PlatformGlobalSettingsModule,
  ReportsExportModule,
  SecurityManagementModule,
  StaffInvitationsModule,
  SystemHealthModule,
  UserAndClientManagementModule,
} from './ControlCentreModules';
import { ControlCentrePages } from './ControlCentrePages';

export type ControlModuleId =
  | 'overview'
  | 'users'
  | 'clients'
  | 'staff'
  | 'security'
  | 'tasks'
  | 'bids'
  | 'finance'
  | 'api'
  | 'apps'
  | 'communications'
  | 'policies'
  | 'support'
  | 'files'
  | 'institutions'
  | 'logs'
  | 'reports'
  | 'health'
  | 'settings';

interface ControlNavItem {
  id: ControlModuleId;
  label: string;
  section: string;
  icon: LucideIcon;
  departments?: DepartmentId[];
  superAdminOnly?: boolean;
}

const ALL_CONTROL_MODULES: ControlNavItem[] = [
  { id: 'overview', label: 'Overview & Health', section: 'Command', icon: LayoutDashboard, superAdminOnly: true },
  { id: 'users', label: 'User Management', section: 'Directory', icon: Users, departments: ['user_management'] },
  { id: 'clients', label: 'Client Management', section: 'Directory', icon: Briefcase, departments: ['client_management'] },
  { id: 'staff', label: 'Staff & Invitations', section: 'Directory', icon: UserCheck, superAdminOnly: true },
  { id: 'security', label: 'Security & Access', section: 'Directory', icon: Lock, superAdminOnly: true },
  { id: 'tasks', label: 'Task Monitoring', section: 'Operations', icon: FolderKanban, departments: ['task_monitoring'] },
  { id: 'bids', label: 'Bids & 90m Review', section: 'Operations', icon: Gavel, departments: ['bids_assignments'] },
  { id: 'finance', label: 'Finance Control', section: 'Financials', icon: Wallet, departments: ['finance_control'] },
  { id: 'institutions', label: 'Institutions & Rails', section: 'Financials', icon: Landmark, departments: ['finance_control'] },
  { id: 'api', label: 'API Management', section: 'Integrations', icon: KeyRound, departments: ['api_management'] },
  { id: 'apps', label: 'Connected Apps', section: 'Integrations', icon: Link2, departments: ['api_management'] },
  { id: 'communications', label: 'Email & Comms', section: 'Governance', icon: Mail, departments: ['platform_settings'] },
  { id: 'policies', label: 'Policies & Legal', section: 'Governance', icon: Scale, departments: ['platform_settings'] },
  { id: 'support', label: 'Disputes & Support', section: 'Governance', icon: HelpCircle, departments: ['bids_assignments', 'client_management'] },
  { id: 'files', label: 'File Registry', section: 'Governance', icon: FileText, departments: ['task_monitoring', 'bids_assignments'] },
  { id: 'logs', label: 'Activity Logs', section: 'Audit & Config', icon: Activity, departments: ['activity_logs', 'user_management'] },
  { id: 'reports', label: 'Reports & Export', section: 'Audit & Config', icon: ClipboardCheck, departments: ['activity_logs', 'finance_control', 'user_management'] },
  { id: 'health', label: 'System Health', section: 'Audit & Config', icon: Server, departments: ['activity_logs', 'platform_settings', 'api_management'] },
  { id: 'settings', label: 'Platform Settings', section: 'Audit & Config', icon: Settings2, departments: ['platform_settings'] },
];

function defaultModuleForDepartment(dept: DepartmentId): ControlModuleId {
  switch (dept) {
    case 'user_management':
      return 'users';
    case 'client_management':
      return 'clients';
    case 'task_monitoring':
      return 'tasks';
    case 'bids_assignments':
      return 'bids';
    case 'finance_control':
      return 'finance';
    case 'api_management':
      return 'api';
    case 'activity_logs':
      return 'logs';
    case 'platform_settings':
      return 'settings';
    default:
      return 'users';
  }
}

export interface ControlCentrePortalProps {
  portalMode: 'control_centre' | 'department_workplace';
  platformSettings: PlatformGlobalSettings;
  onPlatformSettingsUpdated: (next: PlatformGlobalSettings) => void;
  registeredUsers: UserPrivate[];
  accountApplications: AccountApplicationRecord[];
  allTasks: MarketplaceTask[];
  taskCategories: TaskCategoryConfig[];
  taskSources: TaskSourceConfig[];
  taskSourceImports: TaskSourceImport[];
  submissions: TaskSubmission[];
  timers: TaskApprovalTimer[];
  corrections: TaskCorrection[];
  autoApprovalSettings: AdminAutoApprovalSettings;
  bids: Bid[];
  assignments: Assignment[];
  allWithdrawals: WithdrawalRequest[];
  allTransactions: LedgerTransaction[];
  allWalletLedger: WalletLedgerEntry[];
  financialConfig: FinancialPlatformConfig;
  financialAuditLogs: FinancialAuditLog[];
  emailSettings: CentralEmailSettings;
  emailLogs: EmailDeliveryLog[];
  policies: PolicyDocument[];
  policyCategories: PolicyCategory[];
  policyRevisions: PolicyRevision[];
  policyManifest: PolicyRegistryManifest | null;
  allPolicyAcceptances: PolicyAcceptanceRecord[];
  announcements: Announcement[];
  operationalAuditLogs: OperationalAuditLog[];
  securityEvents: SecurityEvent[];
  staffMembers: StaffMemberRecord[];
  staffInvitations: StaffInvitationRecord[];
  staffWorkplaces?: StaffWorkplaceRecord[];
  staffLoginHistory: StaffLoginHistoryEntry[];
  supportTickets: SupportTicket[];
  disputes: DisputeRecord[];
  connectedApps: ConnectedAppRecord[];
  apiKeys: ApiKeyRecord[];
  webhookEndpoints: WebhookEndpointRecord[];
  apiRequestLogs: ApiRequestLogRecord[];
  webhookLogs: WebhookLogRecord[];
  onOpenPublicPolicy: (slug?: string | null) => void;
  onNavigatePublicHome: () => void;
  onSignOut: () => void;
}

export function ControlCentrePortal({
  portalMode,
  platformSettings,
  onPlatformSettingsUpdated,
  registeredUsers,
  accountApplications,
  allTasks,
  taskCategories,
  taskSources,
  taskSourceImports,
  submissions,
  timers,
  corrections,
  autoApprovalSettings,
  bids,
  assignments,
  allWithdrawals,
  allTransactions,
  allWalletLedger,
  financialConfig,
  financialAuditLogs,
  emailSettings,
  emailLogs,
  policies,
  policyCategories,
  policyRevisions,
  policyManifest,
  allPolicyAcceptances,
  announcements,
  operationalAuditLogs,
  securityEvents,
  staffMembers,
  staffInvitations,
  staffWorkplaces = [],
  staffLoginHistory,
  supportTickets,
  disputes,
  connectedApps,
  apiKeys,
  webhookEndpoints,
  apiRequestLogs,
  webhookLogs,
  onOpenPublicPolicy,
  onNavigatePublicHome,
  onSignOut,
}: ControlCentrePortalProps) {
  const {
    firebaseUser,
    isSuperAdmin,
    staffProfile,
    authorizedWorkspaces,
    activeWorkspace,
    switchWorkspace,
  } = useAuth();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const staffDepts = useMemo<DepartmentId[]>(() => {
    if (!staffProfile) return [];
    const extra = Array.isArray(staffProfile.additionalDepartments)
      ? staffProfile.additionalDepartments
      : [];
    return Array.from(new Set([staffProfile.department, ...extra]));
  }, [staffProfile]);

  const isFullControl = portalMode === 'control_centre' && isSuperAdmin;

  const visibleModules = useMemo(() => {
    if (isFullControl) return ALL_CONTROL_MODULES;
    return ALL_CONTROL_MODULES.filter((item) => {
      if (item.superAdminOnly) return false;
      if (!item.departments) return false;
      return item.departments.some((d) => staffDepts.includes(d));
    });
  }, [isFullControl, staffDepts]);

  const initialModule: ControlModuleId = useMemo(() => {
    if (isFullControl) return 'overview';
    if (staffProfile) return defaultModuleForDepartment(staffProfile.department);
    return visibleModules[0]?.id || 'users';
  }, [isFullControl, staffProfile, visibleModules]);

  const [activeModule, setActiveModule] = useState<ControlModuleId>(initialModule);

  useEffect(() => {
    if (!visibleModules.some((m) => m.id === activeModule)) {
      setActiveModule(initialModule);
    }
  }, [visibleModules, activeModule, initialModule]);

  const canDo = (action: StaffPermissionAction): boolean => {
    if (isFullControl) return true;
    if (!staffProfile || staffProfile.status !== 'ACTIVE') return false;
    const perms = Array.isArray(staffProfile.permissions) ? staffProfile.permissions : [];
    return perms.includes('manage') || perms.includes(action);
  };

  const activeDef =
    visibleModules.find((m) => m.id === activeModule) || visibleModules[0];
  const deptHeader = staffProfile
    ? getDepartmentDefinition(staffProfile.department)
    : null;

  const sections = useMemo(() => {
    const grouped: Record<string, ControlNavItem[]> = {};
    visibleModules.forEach((m) => {
      if (!grouped[m.section]) grouped[m.section] = [];
      grouped[m.section].push(m);
    });
    return Object.entries(grouped);
  }, [visibleModules]);

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-[#102B50] border-r border-white/10 text-slate-200">
      <div className="h-16 px-4 flex items-center justify-between border-b border-white/10">
        {!collapsed && (
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={platformSettings.logoUrl || '/swas-logo.png'}
              alt={platformSettings.siteName}
              className="w-8 h-8 rounded-lg object-contain bg-white p-1 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-white truncate font-display">
                {isFullControl ? 'CONTROL CENTRE' : deptHeader?.label || 'WORKPLACE'}
              </p>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-200 truncate">
                {isFullControl ? 'Super Admin' : staffProfile?.roleTitle || 'Staff'}
              </p>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-label="Toggle sidebar width"
          className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto swas-sidebar-scroll px-2.5 py-4 space-y-4">
        {sections.map(([sectionName, items]) => (
          <div key={sectionName} className="space-y-1">
            {!collapsed && (
              <p className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {sectionName}
              </p>
            )}
            {items.map((item) => {
              const Icon = item.icon;
              const isActive = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  onClick={() => {
                    setActiveModule(item.id);
                    setMobileOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg typo-nav transition cursor-pointer ${
                    isActive
                      ? 'bg-[#1265C8] text-white shadow-sm'
                      : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-white/10 space-y-1.5">
        <button
          type="button"
          onClick={onNavigatePublicHome}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12px] font-medium text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
        >
          <Globe className="w-4 h-4 shrink-0" />
          {!collapsed && <span>View Public Site</span>}
        </button>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12px] font-medium text-red-300 hover:bg-red-950/50 cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Sign Out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F3F6FA] text-[#42556F] flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-all duration-200 ${
          collapsed ? 'w-[72px]' : 'w-[260px]'
        }`}
      >
        <div className="sticky top-0 h-screen">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[260px] h-full relative z-10">{renderSidebarContent()}</div>
          <div
            className="flex-1 bg-slate-900/50"
            onClick={() => setMobileOpen(false)}
          />
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMobileOpen(false)}
            className="fixed top-4 right-4 z-20 w-9 h-9 rounded-full bg-white border border-slate-200 text-[#172B46] flex items-center justify-center shadow-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Portal Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 md:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[#F3F6FA] border border-slate-200 text-[#172B46] cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#1265C8]">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {isFullControl ? 'Central Control Centre' : deptHeader?.workplaceTitle}
                </span>
              </div>
              <h1 className="typo-page-heading text-[#172B46] truncate">
                {activeDef?.label || 'Operations'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {authorizedWorkspaces.length > 1 && (
              <select
                aria-label="Switch Authorized Workspace"
                value={activeWorkspace || portalMode}
                onChange={(e) =>
                  switchWorkspace(e.target.value as typeof authorizedWorkspaces[number]['id'])
                }
                className="text-[12px] font-semibold bg-[#F3F6FA] border border-slate-300 text-[#172B46] rounded-lg px-2.5 py-1.5 cursor-pointer"
              >
                {authorizedWorkspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label}
                  </option>
                ))}
              </select>
            )}
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F3F6FA] border border-slate-200 text-[12px]">
              <Building2 className="w-3.5 h-3.5 text-[#1265C8]" />
              <span className="text-[#172B46] font-medium truncate max-w-[180px]">
                {firebaseUser?.email}
              </span>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {activeModule === 'overview' && isFullControl && (
            <ControlOverviewModule
              registeredUsers={registeredUsers}
              allTasks={allTasks}
              submissions={submissions}
              bids={bids}
              assignments={assignments}
              allWithdrawals={allWithdrawals}
              disputes={disputes}
              supportTickets={supportTickets}
              staffMembers={staffMembers}
              platformSettings={platformSettings}
              onOpenSection={(id) => setActiveModule(id as ControlModuleId)}
            />
          )}

          {activeModule === 'users' && (
            <UserAndClientManagementModule
              registeredUsers={registeredUsers}
              accountApplications={accountApplications}
              supportTickets={supportTickets}
              mode="all_users"
              canEdit={canDo('edit')}
              canApprove={canDo('approve')}
              canSuspend={canDo('suspend')}
            />
          )}

          {activeModule === 'clients' && (
            <UserAndClientManagementModule
              registeredUsers={registeredUsers}
              accountApplications={accountApplications}
              supportTickets={supportTickets}
              mode="clients_only"
              canEdit={canDo('edit')}
              canApprove={canDo('approve')}
              canSuspend={canDo('suspend')}
            />
          )}

          {activeModule === 'staff' && isFullControl && (
            <StaffInvitationsModule
              staffMembers={staffMembers}
              staffInvitations={staffInvitations}
              staffWorkplaces={staffWorkplaces}
              loginHistory={staffLoginHistory}
            />
          )}

          {activeModule === 'security' && isFullControl && (
            <SecurityManagementModule
              staffMembers={staffMembers}
              securityEvents={securityEvents}
              apiKeys={apiKeys}
              onOpenSection={(id) => setActiveModule(id as ControlModuleId)}
            />
          )}

          {activeModule === 'tasks' && (
            <AdminOperationsPages
              registeredUsers={registeredUsers}
              accountApplications={accountApplications}
              allTasks={allTasks}
              taskCategories={taskCategories}
              taskSources={taskSources}
              taskSourceImports={taskSourceImports}
              submissions={submissions}
              timers={timers}
              corrections={corrections}
              autoApprovalSettings={autoApprovalSettings}
              allWithdrawals={allWithdrawals}
              allWalletLedger={allWalletLedger}
              announcements={announcements}
              auditLogs={operationalAuditLogs}
              securityEvents={securityEvents}
              allowDepartmentAccess={true}
              initialTab="tasks_categories"
            />
          )}

          {activeModule === 'bids' && (
            <div className="space-y-6">
              <AdminOperationsPages
                registeredUsers={registeredUsers}
                accountApplications={accountApplications}
                allTasks={allTasks}
                taskCategories={taskCategories}
                taskSources={taskSources}
                taskSourceImports={taskSourceImports}
                submissions={submissions}
                timers={timers}
                corrections={corrections}
                autoApprovalSettings={autoApprovalSettings}
                allWithdrawals={allWithdrawals}
                allWalletLedger={allWalletLedger}
                announcements={announcements}
                auditLogs={operationalAuditLogs}
                securityEvents={securityEvents}
                allowDepartmentAccess={true}
                initialTab="submissions"
              />
              <BidsAssignmentsDisputesModule
                bids={bids}
                assignments={assignments}
                disputes={disputes}
                supportTickets={supportTickets}
                canEdit={canDo('edit')}
              />
            </div>
          )}

          {activeModule === 'finance' && (
            <AdminFinancialControlPages
              financialConfig={financialConfig}
              allWithdrawals={allWithdrawals}
              allTransactions={allTransactions}
              auditLogs={financialAuditLogs}
              allowDepartmentAccess={true}
            />
          )}

          {activeModule === 'institutions' && (
            <InstitutionMonitoringModule
              financialConfig={financialConfig}
              allWithdrawals={allWithdrawals}
            />
          )}

          {(activeModule === 'api' || activeModule === 'apps') && (
            <ApiAndAppsManagementModule
              connectedApps={connectedApps}
              apiKeys={apiKeys}
              webhookEndpoints={webhookEndpoints}
              apiRequestLogs={apiRequestLogs}
              webhookLogs={webhookLogs}
              canCreate={canDo('create')}
              canRevoke={canDo('revoke')}
            />
          )}

          {activeModule === 'communications' && (
            <ControlCentrePages
              route="platform-settings"
              emailSettings={emailSettings}
              emailLogs={emailLogs}
              onNavigate={(targetRoute) => {
                const routeToModule: Record<string, ControlModuleId> = {
                  'admin-operations': 'bids',
                  'policy-control': 'policies',
                  'financial-control': 'finance',
                  'platform-settings': 'settings',
                  'staff-management': 'staff',
                  dashboard: 'overview',
                };
                const targetModule = routeToModule[targetRoute] || 'overview';
                if (visibleModules.some((m) => m.id === targetModule)) {
                  setActiveModule(targetModule);
                }
              }}
              onOpenPublicPolicy={onOpenPublicPolicy}
              allowDepartmentAccess={true}
            />
          )}

          {activeModule === 'policies' && (
            <AdminPolicyControlPages
              categories={policyCategories}
              policies={policies}
              revisions={policyRevisions}
              manifest={policyManifest}
              allAcceptances={allPolicyAcceptances}
              registeredUsers={registeredUsers}
            />
          )}

          {activeModule === 'support' && (
            <BidsAssignmentsDisputesModule
              bids={bids}
              assignments={assignments}
              disputes={disputes}
              supportTickets={supportTickets}
              canEdit={canDo('edit')}
            />
          )}

          {activeModule === 'files' && (
            <FileDocumentRegistryModule submissions={submissions} tasks={allTasks} />
          )}

          {activeModule === 'logs' && (
            <ActivityLogsModule
              operationalAuditLogs={operationalAuditLogs}
              financialAuditLogs={financialAuditLogs}
              securityEvents={securityEvents}
              emailLogs={emailLogs}
              staffLoginHistory={staffLoginHistory}
            />
          )}

          {activeModule === 'reports' && (
            <ReportsExportModule
              registeredUsers={registeredUsers}
              allTasks={allTasks}
              submissions={submissions}
              allWithdrawals={allWithdrawals}
              auditLogsCount={operationalAuditLogs.length}
            />
          )}

          {activeModule === 'health' && (
            <SystemHealthModule onOpenSection={(id) => setActiveModule(id as ControlModuleId)} />
          )}

          {activeModule === 'settings' && (
            <PlatformGlobalSettingsModule
              platformSettings={platformSettings}
              canEdit={canDo('edit')}
              onSettingsUpdated={onPlatformSettingsUpdated}
            />
          )}
        </main>
      </div>
    </div>
  );
}
