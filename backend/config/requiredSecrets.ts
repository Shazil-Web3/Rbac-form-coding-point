// Fail-closed check at startup: the server refuses to start when a secret is missing or empty,
// instead of running with tokens that cannot be verified.
const REQUIRED_SECRETS = ["ACCESS_SECRET", "REFRESH_SECRET", "ENCRYPTION_KEY"] as const;

export function assertRequiredSecretsAreSet(): void {
  for (const secretName of REQUIRED_SECRETS) {
    if (!process.env[secretName] || !String(process.env[secretName]).trim()) {
      console.error(`FATAL: Required environment variable "${secretName}" is missing or empty. Server exiting.`);
      process.exit(1);
    }
  }
}
