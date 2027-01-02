import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  SUPABASE_ROOT_CA_PEM,
  isSupabaseDatabaseHost,
  resolvePgTls,
} from "../db/supabaseTls";

/**
 * Supabase database TLS contract (2027-01-02): node-pg treats
 * sslmode=require as verify-full against Node's CAs, which do not ship
 * Supabase's private root — Render staging and the CI knowledge
 * importer failed with "self-signed certificate in certificate chain"
 * after Prisma 7. The factory must supply the public Supabase root CA
 * with rejectUnauthorized: true and strip ssl* from the URL (pg
 * silently discards an ssl option when the URL carries sslmode).
 * Downgrading to no-verify must fail these tests.
 */
describe("Supabase root CA", () => {
  it("is the public Supabase Root 2021 CA, fingerprint-pinned", () => {
    const cert = new X509Certificate(SUPABASE_ROOT_CA_PEM);
    expect(cert.subject).toContain("CN=Supabase Root 2021 CA");
    expect(cert.issuer).toBe(cert.subject);
    expect(cert.ca).toBe(true);
    expect(cert.fingerprint256).toBe(
      "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA",
    );
    expect(new Date(cert.validTo).getUTCFullYear()).toBe(2031);
  });

  it("matches the committed prod-ca-2021.crt libpq consumers use", () => {
    const committed = readFileSync(
      path.join(__dirname, "..", "db", "prod-ca-2021.crt"),
      "utf8",
    );
    expect(committed).toBe(SUPABASE_ROOT_CA_PEM);
  });
});

describe("resolvePgTls", () => {
  const pooler =
    "postgresql://tradeos_app.ref:p%40ss@aws-0-us-east-2.pooler.supabase.com:6543/postgres";

  it.each([
    "?sslmode=require",
    "?sslmode=verify-full",
    "?sslmode=no-verify",
    "?sslmode=disable",
    "",
  ])("verifies Supabase pooler TLS against the root CA (%s)", (query) => {
    const resolved = resolvePgTls(`${pooler}${query}`);
    expect(resolved.ssl).toEqual({
      ca: SUPABASE_ROOT_CA_PEM,
      rejectUnauthorized: true,
    });
    const parsed = new URL(resolved.connectionString);
    expect(parsed.hostname).toBe("aws-0-us-east-2.pooler.supabase.com");
    expect(parsed.port).toBe("6543");
    expect(parsed.username).toBe("tradeos_app.ref");
    expect(parsed.password).toBe("p%40ss");
    // ssl* must be gone or pg discards the ssl object (and the CA).
    expect(parsed.searchParams.has("sslmode")).toBe(false);
    expect(parsed.searchParams.has("sslrootcert")).toBe(false);
  });

  it("verifies the direct Supabase host and preserves other params", () => {
    const resolved = resolvePgTls(
      "postgresql://postgres:pw@db.abcdefghijklmnopqrst.supabase.co:5432/postgres?schema=public&sslmode=require&sslaccept=strict&pgbouncer=true&connection_limit=1",
    );
    expect(resolved.ssl?.rejectUnauthorized).toBe(true);
    expect(resolved.ssl?.ca).toBe(SUPABASE_ROOT_CA_PEM);
    const parsed = new URL(resolved.connectionString);
    expect(parsed.searchParams.get("schema")).toBe("public");
    expect(parsed.searchParams.get("pgbouncer")).toBe("true");
    expect(parsed.searchParams.has("sslaccept")).toBe(false);
  });

  it("leaves an explicit client-certificate URL for pg to honor", () => {
    const url = `${pooler}?sslmode=verify-full&sslcert=/tmp/client.crt&sslkey=/tmp/client.key`;
    expect(resolvePgTls(url)).toEqual({ connectionString: url });
  });

  it("verifies non-Supabase TLS against Node's built-in CAs", () => {
    const resolved = resolvePgTls(
      "postgresql://user:pw@db.example.com:5432/app?sslmode=require",
    );
    expect(resolved.ssl).toEqual({ rejectUnauthorized: true });
    expect(new URL(resolved.connectionString).searchParams.has("sslmode")).toBe(false);
  });

  it("leaves local/CI plaintext and explicit non-Supabase modes untouched", () => {
    for (const url of [
      "postgresql://user:pw@127.0.0.1:5432/app",
      "postgresql://user:pw@localhost:5432/app?sslmode=disable",
      "postgresql://user:pw@db.example.com:5432/app?sslmode=no-verify",
      "postgresql://user:pw@db.example.com:5432/app?sslmode=verify-full&sslrootcert=/tmp/ca.crt",
      "not a database URL",
    ]) {
      expect(resolvePgTls(url)).toEqual({ connectionString: url });
    }
  });

  it("recognizes only Supabase database hosts", () => {
    expect(isSupabaseDatabaseHost("aws-0-us-east-2.pooler.supabase.com")).toBe(true);
    expect(isSupabaseDatabaseHost("db.abcdefghijklmnopqrst.supabase.co")).toBe(true);
    expect(isSupabaseDatabaseHost("abcdefghijklmnopqrst.supabase.co")).toBe(true);
    expect(isSupabaseDatabaseHost("pooler.supabase.com.evil.example")).toBe(false);
    expect(isSupabaseDatabaseHost("db.example.com")).toBe(false);
  });
});
