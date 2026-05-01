export type ApiErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INVALID_INPUT"
  | "RATE_LIMITED"
  | "EMAIL_MISMATCH"
  | "INVITE_EXPIRED"
  | "INVITE_ALREADY_REDEEMED"
  | "DEVICE_CODE_PENDING"
  | "DEVICE_CODE_EXPIRED"
  | "DEVICE_CODE_DENIED"
  | "INTERNAL";

export interface ApiError {
  code: ApiErrorCode;
  message: string;
  details?: Record<string, unknown>;
}
