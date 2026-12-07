/*
 * MW_006 §3: a company account is an organization with members. Roles, the permission
 * table and the team shapes. The API checks `can(role, permission)` on every company
 * endpoint; the portal uses the same table to hide what a role cannot use.
 */

export const MEMBER_ROLES = ['owner', 'manager', 'agent'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

/** Roles the Owner can give (there is exactly one Owner; ownership is transferred). */
export const ASSIGNABLE_ROLES = ['manager', 'agent'] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export const MEMBER_STATUSES = ['active', 'deactivated'] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked', 'expired'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const TEAM_RULES = {
  /** Spec §3.1: maximum members per company (Owner included). Configurable per company. */
  maxMembers: 10,
  invitationDays: 7,
  /** Spec §14: invitations per company per day. */
  invitationsPerDay: 10,
} as const;

/** Spec §3.1, one row per permission. */
export const PERMISSIONS = [
  'work', // view requests / offers / shipments / inquiries, submit offers, reply, update shipments
  'competitors',
  'reports',
  'reports.team', // team performance (Owner only)
  'reviews.reply',
  'profile', // company profile, services, documents
  'privacy',
  'team',
  'billing',
  'deactivate',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MANAGER: readonly Permission[] = [
  'work',
  'competitors',
  'reports',
  'reviews.reply',
  'profile',
  'privacy',
];

export const ROLE_PERMISSIONS: Record<MemberRole, readonly Permission[]> = {
  owner: PERMISSIONS,
  manager: MANAGER,
  agent: ['work'],
};

export const can = (role: MemberRole, permission: Permission) =>
  ROLE_PERMISSIONS[role].includes(permission);

/** The logged-in member (part of GET /api/company/me). */
export type CurrentMember = {
  id: string;
  name: string;
  email: string;
  role: MemberRole;
  permissions: Permission[];
};

export type CompanyMember = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  role: MemberRole;
  status: MemberStatus;
  joinedAt: string;
  invitedBy: string | null;
  lastLoginAt: string | null;
};

export type CompanyInvitation = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: AssignableRole;
  status: InvitationStatus;
  createdAt: string;
  expiresAt: string;
  invitedBy: string;
};

/** GET /api/company/team */
export type TeamOverview = {
  members: CompanyMember[];
  invitations: CompanyInvitation[];
  maxMembers: number;
};

/** GET /api/invitations/:token: what the invitee sees before setting a password. */
export type InvitationPreview = {
  email: string;
  firstName: string;
  lastName: string;
  role: AssignableRole;
  companyName: string;
  expiresAt: string;
};
