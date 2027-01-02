/**
 * Supabase database TLS — verified, never no-verify.
 *
 * Supabase signs its database certificates (direct host and the shared
 * Supavisor pooler alike) with a private root, "Supabase Root 2021 CA",
 * that Node's trust store does not ship. Since Prisma 7 the pool is
 * node-pg, and node-pg treats `sslmode=require` (and prefer/verify-ca)
 * as verify-full against Node's built-in CAs — so every Supabase
 * connection carrying `sslmode=require` fails with "self-signed
 * certificate in certificate chain" (Render staging + the CI knowledge
 * importer, 2027-01-02). Prisma 6's engine treated require as
 * encrypt-only, which is why this only surfaced after the Prisma 7 cut.
 *
 * The fix is to supply Supabase's public root CA to pg as
 * `ssl: { ca, rejectUnauthorized: true }` — full chain + hostname
 * verification against exactly that root. The certificate below is the
 * public `prod-ca-2021.crt` Supabase offers for download in Database
 * settings → SSL Configuration (same certificate for every project and
 * the shared pooler); it is a public CA certificate, not a secret.
 * SHA-256 fingerprint:
 *   80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:
 *   82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA
 * Valid 2021-04-28 → 2031-04-26. The identical PEM is committed at
 * app/db/prod-ca-2021.crt for libpq consumers (psql acceptance probes
 * in scripts/knowledge-import-run.mjs use PGSSLMODE=verify-full +
 * PGSSLROOTCERT); a unit test pins the two copies byte-identical and
 * pins the fingerprint, so rotation is a deliberate, reviewed change.
 *
 * node-pg trap this module exists to avoid: when the connection string
 * contains `sslmode`/`sslcert`/`sslkey`/`sslrootcert`, pg-connection-
 * string builds the ssl object from the URL and silently discards an
 * `ssl` option passed alongside it — the CA would never reach the TLS
 * socket. So the ssl* parameters are stripped from the URL handed to
 * the pool and TLS is configured in exactly one place: the ssl object.
 */

export const SUPABASE_ROOT_CA_PEM = `-----BEGIN CERTIFICATE-----
MIIDxDCCAqygAwIBAgIUbLxMod62P2ktCiAkxnKJwtE9VPYwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIxMDQyODEwNTY1M1oXDTMxMDQyNjEwNTY1M1ow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqQXW
QyHOB+qR2GJobCq/CBmQ40G0oDmCC3mzVnn8sv4XNeWtE5XcEL0uVih7Jo4Dkx1Q
DmGHBH1zDfgs2qXiLb6xpw/CKQPypZW1JssOTMIfQppNQ87K75Ya0p25Y3ePS2t2
GtvHxNjUV6kjOZjEn2yWEcBdpOVCUYBVFBNMB4YBHkNRDa/+S4uywAoaTWnCJLUi
cvTlHmMw6xSQQn1UfRQHk50DMCEJ7Cy1RxrZJrkXXRP3LqQL2ijJ6F4yMfh+Gyb4
O4XajoVj/+R4GwywKYrrS8PrSNtwxr5StlQO8zIQUSMiq26wM8mgELFlS/32Uclt
NaQ1xBRizkzpZct9DwIDAQABo2AwXjALBgNVHQ8EBAMCAQYwHQYDVR0OBBYEFKjX
uXY32CztkhImng4yJNUtaUYsMB8GA1UdIwQYMBaAFKjXuXY32CztkhImng4yJNUt
aUYsMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAB8spzNn+4VU
tVxbdMaX+39Z50sc7uATmus16jmmHjhIHz+l/9GlJ5KqAMOx26mPZgfzG7oneL2b
VW+WgYUkTT3XEPFWnTp2RJwQao8/tYPXWEJDc0WVQHrpmnWOFKU/d3MqBgBm5y+6
jB81TU/RG2rVerPDWP+1MMcNNy0491CTL5XQZ7JfDJJ9CCmXSdtTl4uUQnSuv/Qx
Cea13BX2ZgJc7Au30vihLhub52De4P/4gonKsNHYdbWjg7OWKwNv/zitGDVDB9Y2
CMTyZKG3XEu5Ghl1LEnI3QmEKsqaCLv12BnVjbkSeZsMnevJPs1Ye6TjjJwdik5P
o/bKiIz+Fq8=
-----END CERTIFICATE-----
`;

/** Hosts whose database certificates chain to the Supabase private root. */
export function isSupabaseDatabaseHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host.endsWith(".pooler.supabase.com") ||
    host.endsWith(".pooler.supabase.co") ||
    host.endsWith(".supabase.co")
  );
}

export interface PgTlsResolution {
  /** Connection string with ssl* parameters removed when `ssl` is set. */
  connectionString: string;
  /** pg ssl option; undefined leaves pg's URL/default behavior untouched. */
  ssl?: { ca?: string; rejectUnauthorized: true };
}

const SSL_URL_PARAMS = ["sslmode", "sslcert", "sslkey", "sslrootcert", "sslaccept"];

/**
 * Resolve the TLS configuration for one pg pool.
 *
 * - Supabase database host (pooler or direct): always TLS with full
 *   verification against the Supabase root CA, whatever sslmode the URL
 *   carried (require / verify-full / no-verify / absent / disable all
 *   become verified TLS — a Supabase host is never reached in plaintext
 *   or unverified through this factory). The one exception is a URL
 *   carrying a client certificate (sslcert/sslkey): that is an explicit
 *   mTLS configuration pg must read from the URL, so it is left alone.
 * - Other hosts asking for TLS (sslmode require/prefer/verify-ca/
 *   verify-full): verified TLS against Node's built-in CAs, ssl*
 *   stripped so the ssl object is not discarded. An explicit
 *   sslrootcert/sslcert/sslkey on a non-Supabase URL is left for pg to
 *   honor from the URL.
 * - Everything else (local/CI plaintext, sslmode=disable/no-verify on a
 *   non-Supabase host, malformed URL): untouched.
 */
export function resolvePgTls(connectionString: string): PgTlsResolution {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return { connectionString };
  }

  const hasClientCert = url.searchParams.has("sslcert") || url.searchParams.has("sslkey");
  if (hasClientCert) return { connectionString };

  if (isSupabaseDatabaseHost(url.hostname)) {
    for (const param of SSL_URL_PARAMS) url.searchParams.delete(param);
    return {
      connectionString: url.toString(),
      ssl: { ca: SUPABASE_ROOT_CA_PEM, rejectUnauthorized: true },
    };
  }

  const sslmode = url.searchParams.get("sslmode");
  const wantsVerifiedTls =
    sslmode === "require" ||
    sslmode === "prefer" ||
    sslmode === "verify-ca" ||
    sslmode === "verify-full";
  if (!wantsVerifiedTls || url.searchParams.has("sslrootcert")) {
    return { connectionString };
  }
  for (const param of SSL_URL_PARAMS) url.searchParams.delete(param);
  return { connectionString: url.toString(), ssl: { rejectUnauthorized: true } };
}
