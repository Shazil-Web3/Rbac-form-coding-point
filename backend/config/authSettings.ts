// Token lifetime and identity settings shared by login, token refresh and invitation links.

/** Life of an access token. */
export const ACCESS_TOKEN_EXPIRY = "15m";
/** Life of a refresh token, in days. */
export const REFRESH_TOKEN_EXPIRY_DAYS = 7;
/** `iss` / `aud` claims written into (and expected in) our tokens. */
export const JWT_ISSUER = "custom-docx-api";
export const JWT_AUDIENCE = "custom-docx-app";
/**
 * A valid-looking bcrypt hash that no password matches. Login compares against it when the e-mail is unknown,
 * so a wrong e-mail and a wrong password take the same time (no user enumeration by timing).
 */
export const DUMMY_BCRYPT_HASH = "$2b$10$e7f093n98e7fnwef098wenf098w7ef098we7f098we7f098w7e";
/** Secret that signs invitation links. */
export const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY;
