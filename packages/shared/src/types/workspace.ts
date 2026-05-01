import type { UserId } from "./auth.js";

export type WorkspaceId = string;
export type InviteId = string;
export type InviteCode = string;
export type WorkspaceRole = "owner" | "admin" | "member";

export interface Workspace {
  id: WorkspaceId;
  slug: string;
  name: string;
  owner_user_id: UserId;
  created_at: string;
}

export interface WorkspaceMember {
  workspace_id: WorkspaceId;
  user_id: UserId;
  role: WorkspaceRole;
  username: string;
  joined_at: string;
}

export interface WorkspaceInvite {
  id: InviteId;
  workspace_id: WorkspaceId;
  email: string;
  role: WorkspaceRole;
  expires_at: string;
  created_by_user_id: UserId;
  redeemed_by_user_id: UserId | null;
}

export interface CreateWorkspaceRequest {
  name: string;
  slug: string;
}

export interface InviteMemberRequest {
  email: string;
  role?: WorkspaceRole;
}

export interface RedeemInviteRequest {
  code: InviteCode;
}
