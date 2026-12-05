import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
if (!adminUrl) throw new Error("TEST_DATABASE_ADMIN_URL is required for Team & Time RLS tests");
const admin = new PrismaClient({ datasources: { db: { url: adminUrl } } });
const rawMigration = readFileSync(
  resolve(__dirname, "../prisma/migrations/20261030010000_force_team_time_rls/migration.sql"), "utf8",
);
const requiredTables = ["team_time_events", "team_time_profiles", "team_time_shifts"];

afterAll(async () => admin.$disconnect());

test("missing Team & Time foundation fails closed without an applied-looking no-op", async () => {
  const schema = `p0_force_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const migration = rawMigration.replaceAll("public.", `${schema}.`);
  await expect(admin.$transaction(async tx => {
    await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    await tx.$executeRawUnsafe(migration);
  }, { timeout: 30_000 })).rejects.toThrow(/Team & Time schema missing/);
  const rows = await admin.$queryRawUnsafe<Array<{ exists: boolean }>>(
    `SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='${schema}') AS exists`,
  );
  expect(rows[0]?.exists).toBe(false);
});

test("FORCE migration is repeatable with absent policies; non-bypass roles still see zero rows", async () => {
  const schema = `p0_force_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const migration = rawMigration.replaceAll("public.", `${schema}.`);
  await expect(admin.$transaction(async tx => {
    await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    for (const table of requiredTables) {
      await tx.$executeRawUnsafe(`CREATE TABLE "${schema}"."${table}" (id integer PRIMARY KEY)`);
      await tx.$executeRawUnsafe(`INSERT INTO "${schema}"."${table}" (id) VALUES (1)`);
    }
    await tx.$executeRawUnsafe(migration);
    await tx.$executeRawUnsafe(migration);

    const states = await tx.$queryRawUnsafe<Array<{
      relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean; policies: bigint;
    }>>(`
      SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,
        (SELECT count(*) FROM pg_policy p WHERE p.polrelid=c.oid) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='${schema}' AND c.relkind='r'
      ORDER BY c.relname
    `);
    expect(states.map(s => s.relname)).toEqual(requiredTables);
    expect(states.every(s => s.relrowsecurity && s.relforcerowsecurity && s.policies === 0n)).toBe(true);

    // Grant fixture access so the RLS policy default-deny, not table ACLs,
    // is what blocks the non-bypass application role.
    await tx.$executeRawUnsafe(`GRANT USAGE ON SCHEMA "${schema}" TO tradeos_app`);
    await tx.$executeRawUnsafe(`GRANT SELECT ON ALL TABLES IN SCHEMA "${schema}" TO tradeos_app`);
    const ownerRows = await tx.$queryRawUnsafe<Array<{ count: bigint }>>(
      `SELECT count(*) AS count FROM "${schema}"."team_time_shifts"`,
    );
    expect(ownerRows[0]?.count).toBe(1n); // administrative test role
    await tx.$executeRawUnsafe("SET LOCAL ROLE tradeos_app");
    const appRows = await tx.$queryRawUnsafe<Array<{ count: bigint }>>(
      `SELECT count(*) AS count FROM "${schema}"."team_time_shifts"`,
    );
    expect(appRows[0]?.count).toBe(0n);
    await tx.$executeRawUnsafe("RESET ROLE");
    throw new Error("ROLL_BACK_RLS_FIXTURE");
  }, { timeout: 30_000 })).rejects.toThrow("ROLL_BACK_RLS_FIXTURE");

  const after = await admin.$queryRawUnsafe<Array<{ exists: boolean }>>(
    `SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='${schema}') AS exists`,
  );
  expect(after[0]?.exists).toBe(false);
});

test("migrated source-controlled Team & Time foundation precedes FORCE with audited indexes", async () => {
  const tables = await admin.$queryRawUnsafe<Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>>(
    `SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('team_time_events','team_time_profiles','team_time_shifts')
    ORDER BY c.relname`,
  );
  expect(tables.map(r => r.relname)).toEqual(requiredTables);
  expect(tables.every(r => r.relrowsecurity && r.relforcerowsecurity)).toBe(true);
  const trigger = await admin.$queryRawUnsafe<Array<{ count: bigint }>>(
    `SELECT count(*) AS count FROM pg_trigger
    WHERE tgrelid='public.team_time_shifts'::regclass
      AND tgname='team_time_shift_audit' AND NOT tgisinternal`,
  );
  expect(trigger[0]?.count).toBe(1n);
  // FORCE RLS blocks even the table owner, so the SECURITY DEFINER audit
  // trigger can only write team_time_events if its owner is a superuser or
  // holds BYPASSRLS. On Supabase that owner is postgres; the CI test database
  // is likewise provisioned with postgres as admin.
  const owner = await admin.$queryRawUnsafe<Array<{ prosecdef: boolean; can_bypass: boolean }>>(
    `SELECT p.prosecdef, (r.rolsuper OR r.rolbypassrls) AS can_bypass
    FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
    WHERE p.pronamespace = 'tradeos_private'::regnamespace
      AND p.proname = 'audit_team_time_shift'`,
  );
  expect(owner).toHaveLength(1);
  expect(owner[0]?.prosecdef).toBe(true);
  expect(owner[0]?.can_bypass).toBe(true);
});

test("live points are private, removed on clock-out, and cannot be restarted on a closed shift", async () => {
  const orgId = randomUUID(), userId = randomUUID(), customerId = randomUUID();
  const projectId = randomUUID(), jobId = randomUUID(), shiftId = randomUUID(), shareId = randomUUID();
  const serviceAddressId = randomUUID();
  await expect(admin.$transaction(async (tx) => {
    await tx.organization.create({ data: { id: orgId, name: "Crew GPS test" } });
    await tx.appUser.create({ data: { id: userId, authSubject: userId, email: `${userId}@example.com` } });
    await tx.customer.create({ data: { id: customerId, orgId, name: "Synthetic customer" } });
    await tx.project.create({ data: { id: projectId, orgId, customerId, name: "Synthetic project" } });
    await tx.serviceAddress.create({ data: { id: serviceAddressId, orgId, customerId, label: "Site", addressLine1: "1 Test Street", city: "Indianapolis", state: "IN", postalCode: "46201" } });
    await tx.job.create({ data: {
      id: jobId, orgId, customerId, projectId, serviceAddressId, createdById: userId, jobNumber: `GPS-${jobId.slice(0, 8)}`,
      title: "Synthetic site", jobType: "Punch list", status: "scheduled", priority: "normal",
    } });
    await tx.$executeRaw`INSERT INTO public.team_time_shifts
      (id, org_id, worker_user_id, job_id, last_actor_id, last_action)
      VALUES (${shiftId}::uuid, ${orgId}::uuid, ${userId}::uuid, ${jobId}::uuid, ${userId}::uuid, 'clock_in')`;
    const insertPoint = (id = shareId) => tx.$executeRaw`INSERT INTO public.team_time_live_locations
      (shift_id, share_id, latitude, longitude, accuracy_meters) VALUES
      (${shiftId}::uuid, ${id}::uuid, 39.4, -87.4, 12)`;
    const lateShare = randomUUID();
    const stop = (id: string) => tx.$queryRaw`SELECT public.stop_team_time_location(${shiftId}::uuid, ${id}::uuid)::text`;
    await stop(lateShare);
    expect(await insertPoint(lateShare)).toBe(0);
    await insertPoint();
    await stop(shareId);
    expect(await insertPoint()).toBe(0);
    await insertPoint(randomUUID());
    const [policy] = await tx.$queryRaw<Array<{ forced: boolean; can_read: boolean }>>`
      SELECT relrowsecurity AND relforcerowsecurity AS forced,
        has_table_privilege('tradeos_app', 'public.team_time_live_locations', 'SELECT') AS can_read
      FROM pg_class WHERE oid = 'public.team_time_live_locations'::regclass`;
    expect(policy).toEqual({ forced: true, can_read: false });
    const [event] = await tx.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int FROM public.team_time_events WHERE shift_id = ${shiftId}::uuid`;
    expect(event.count).toBe(1);
    await tx.$executeRaw`UPDATE public.team_time_shifts
      SET ended_at = started_at + interval '1 hour', status = 'pending', last_action = 'clock_out'
      WHERE id = ${shiftId}::uuid`;
    const [point] = await tx.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int FROM public.team_time_live_locations WHERE shift_id = ${shiftId}::uuid`;
    expect(point.count).toBe(0);
    const [stops] = await tx.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int FROM public.team_time_location_stops WHERE shift_id = ${shiftId}::uuid`;
    expect(stops.count).toBe(0);
    await insertPoint();
  })).rejects.toThrow(/Location sharing requires an open shift/);
});
