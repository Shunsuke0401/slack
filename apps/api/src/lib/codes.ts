import { randomBytes } from "node:crypto";

const USER_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateDeviceCode(): string {
  return randomBytes(32).toString("base64url");
}

export function generateUserCode(): string {
  const chars: string[] = [];
  for (let i = 0; i < 8; i++) {
    const byte = randomBytes(1)[0]!;
    chars.push(USER_CODE_ALPHABET[byte % USER_CODE_ALPHABET.length]!);
  }
  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}
