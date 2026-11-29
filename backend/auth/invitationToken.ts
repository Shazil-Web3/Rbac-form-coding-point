// Invitation links: a signed token that carries the invited person's e-mail, role, department, site and
// organization, valid for 7 days. It is signed with ENCRYPTION_KEY and checked again in dbOps.checkInvitation.
import jwt from "jsonwebtoken";
import { ENCRYPTION_KEY, JWT_AUDIENCE, JWT_ISSUER } from "../config/authSettings";

interface InvitationData {
  email: string;
  role?: string;
  department?: string | null;
  site?: string | null;
  orgId: number | string | undefined;
}

export const generateInvitationToken = (data: InvitationData): string => {
  // Only include necessary fields and set expiration
  const tokenData = {
    email: data.email,
    role: data.role,
    department: data.department,
    site: data.site,
    orgId: data.orgId,
    iss: JWT_ISSUER,
    aud: JWT_AUDIENCE,
    exp: Math.floor(Date.now() / 1000) + (7 * 24 * 60 * 60), // 7 days expiration
  };

  return jwt.sign(tokenData, ENCRYPTION_KEY, { algorithm: "HS256" });
};
