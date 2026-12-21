export type Role = "host" | "guest";

export type FpsMode = 30 | 60;

export interface ControlState {
  hostId: string | null;
  controllerId: string | null;
  pendingRequestId: string | null;
}

export interface Profile {
  id: string;
  email: string | null;
  username: string | null;
  avatar_url: string | null;
}

export interface Room {
  id: string;
  name: string;
  invite_code: string;
  is_live: boolean;
  control_url: string | null;
  whep_url: string | null;
  cover_url: string | null;
  created_by: string | null;
  created_at: string;
  last_active_at: string;
  session_started_at: string | null;
}

export interface ChatMessage {
  id: string;
  room_id: string;
  sender: string;
  role: Role;
  type: "text" | "gif" | "sticker";
  content: string;
  created_at: string;
}
