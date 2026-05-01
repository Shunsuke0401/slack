import type { UserId } from "./auth.js";
import type { WorkspaceId } from "./workspace.js";

export type ChannelId = string;
export type ChannelVisibility = "public" | "private" | "dm";
export type ChannelRole = "channel_admin" | "member";

export interface Channel {
  id: ChannelId;
  workspace_id: WorkspaceId;
  name: string;
  visibility: ChannelVisibility;
  created_by: UserId;
  archived_at: string | null;
}

export interface ChannelMember {
  channel_id: ChannelId;
  user_id: UserId;
  role: ChannelRole;
  joined_at: string;
  last_read_message_id: string | null;
}

export interface CreateChannelRequest {
  workspace_id: WorkspaceId;
  name: string;
  visibility: Exclude<ChannelVisibility, "dm">;
}
