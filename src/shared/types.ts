export interface ExportMetadata {
  exportDate: string;
  accountId: number;
  accountPhone: string;
  chats: ChatExportInfo[];
}

export interface ChatExportInfo {
  chatId: number;
  chatName: string;
  messageCount: number;
  mediaCount: number;
  exportedAt: string;
  lastMessageId?: number;
}

export interface ChatMessage {
  id: number;
  senderId: number | null;
  senderName: string;
  date: number;
  text: string;
  replyToMsgId: number | null;
  forwardFrom: string | null;
  mediaType: string | null;
  mediaFile: string | null;
}

export interface SessionInfo {
  hash: string;
  deviceModel: string;
  platform: string;
  systemVersion: string;
  apiId: number;
  appName: string;
  appVersion: string;
  dateCreated: number;
  dateActive: number;
  ip: string;
  country: string;
  region: string;
  current: boolean;
}

export interface GiftInfo {
  id: string;
  title: string;
  fromUser: string;
  fromUserId: number;
  date: number;
  stars: string;
  convertStars: string;
  slug: string;
  isUnique: boolean;
}

export interface ChannelInfo {
  id: number;
  title: string;
  username: string | null;
  participantCount: number;
  isCreator: boolean;
  adminRights: boolean;
}

export interface ContactInfo {
  id: number;
  firstName: string;
  lastName: string;
  username: string | null;
  phone: string | null;
}

export interface GroupInfo {
  id: number;
  title: string;
  participantCount: number;
  isCreator: boolean;
  isAdmin: boolean;
  isSupergroup: boolean;
}

export interface WipeConfig {
  chats_to_delete: number[];
  groups_to_leave: number[];
  clear_saved_messages: boolean;
  remove_profile_photo: boolean;
  clear_bio: boolean;
}

export interface PaginatedSelection {
  items: { id: number; label: string }[];
  page: number;
  pageSize: number;
  callbackPrefix: string;
}

export type AuthState =
  | "idle"
  | "awaiting_code"
  | "awaiting_2fa"
  | "authenticated"
  | "error";
