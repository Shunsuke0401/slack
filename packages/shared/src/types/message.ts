import type { UserId } from "./auth.js";
import type { ChannelId } from "./channel.js";
import type { WorkspaceId } from "./workspace.js";

export type MessageId = string;

export interface Message {
  id: MessageId;
  channel_id: ChannelId;
  author_user_id: UserId;
  text: string;
  created_at: string;
  mentions: UserId[];
}

export interface SendMessageRequest {
  channel_id: ChannelId;
  text: string;
  mentions?: UserId[];
}

export interface SendDmRequest {
  recipient_user_id: UserId;
  text: string;
}

export interface ListMessagesRequest {
  channel_id: ChannelId;
  before?: MessageId;
  after?: MessageId;
  limit?: number;
}

export interface UnreadSummary {
  channel_id: ChannelId;
  channel_name: string;
  workspace_id: WorkspaceId;
  unread_count: number;
  latest: Message | null;
}

export interface WaitForMessagesRequest {
  workspace_id?: WorkspaceId;
  timeout_seconds?: number;
}
