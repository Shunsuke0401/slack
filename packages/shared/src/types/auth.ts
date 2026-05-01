export type UserId = string;
export type DeviceCode = string;
export type UserCode = string;
export type SessionToken = string;

export type OAuthProvider = "google" | "microsoft";

export interface User {
  id: UserId;
  email: string;
  oauth_provider: OAuthProvider;
  display_name: string;
  created_at: string;
}

export interface DeviceCodeResponse {
  device_code: DeviceCode;
  user_code: UserCode;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}

export interface DeviceTokenRequest {
  device_code: DeviceCode;
}

export interface DeviceTokenResponse {
  access_token: SessionToken;
  refresh_token: SessionToken;
  token_type: "Bearer";
  expires_in: number;
}

export interface WhoAmIResponse {
  user_id: UserId;
  email: string;
  display_name: string;
  workspaces: Array<{ id: string; name: string; slug: string; role: string }>;
}
