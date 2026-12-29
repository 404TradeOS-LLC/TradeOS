import * as fs from "node:fs";
import * as path from "node:path";

// Dec 27, 2026 backend-deletions audit (held draft): caller-less duplicate
// database CRUD stacks and the caller-less intelligence surface were
// removed after zero-caller verification across web, api, tests, and open
// drafts. This contract pins both halves: the deleted mounts stay gone and
// every endpoint with a verified caller stays registered.
const backend = path.resolve(__dirname, "../backend");
const read = (relative: string) => fs.readFileSync(path.join(backend, relative), "utf8");
const exists = (relative: string) => fs.existsSync(path.join(backend, relative));

describe("backend deletions: duplicate database CRUD stacks", () => {
  const server = read("server.ts");

  it("does not mount the deleted legacy catalog stacks", () => {
    for (const mount of ["/api/v1/labor-rates", "/api/v1/materials", "/api/v1/suppliers", "/api/v1/equipment"]) {
      expect(server).not.toContain(`app.use("${mount}"`);
    }
    for (const file of [
      "routes/laborDatabase.routes.ts",
      "routes/materialDatabase.routes.ts",
      "routes/supplierDatabase.routes.ts",
      "routes/equipmentDatabase.routes.ts",
      "controllers/laborDatabase.controller.ts",
      "controllers/materialDatabase.controller.ts",
      "controllers/supplierDatabase.controller.ts",
      "controllers/equipmentDatabase.controller.ts",
    ]) {
      expect(exists(file)).toBe(false);
    }
  });

  it("keeps only the caller-backed cost-database search alias", () => {
    const routes = read("routes/costDatabase.routes.ts");
    expect(server).toContain('app.use("/api/v1/cost-database", costDatabaseSearchRouter)');
    expect(routes).toContain('costDatabaseSearchRouter.get("/cost-items/search"');
    expect(routes).not.toContain("costDatabaseRouter");
  });

  it("keeps only the caller-backed assemblies alias subset", () => {
    const routes = read("routes/assembliesDatabase.routes.ts");
    for (const kept of [
      'assembliesDatabaseRouter.get("/search"',
      'assembliesDatabaseRouter.get("/starter-catalog"',
      'assembliesDatabaseRouter.post("/starter-catalog/install"',
      'assembliesDatabaseRouter.get("/"',
      'assembliesDatabaseRouter.post("/"',
      'assembliesDatabaseRouter.get("/:id/unit-cost"',
      'assembliesDatabaseRouter.get("/:id/items"',
      'assembliesDatabaseRouter.post("/:id/items"',
    ]) {
      expect(routes).toContain(kept);
    }
    for (const deleted of [
      'assembliesDatabaseRouter.get("/templates"',
      "mapping-suggestions\"",
      "recipe-upgrade\"",
      'assembliesDatabaseRouter.get("/:id"',
      'assembliesDatabaseRouter.patch("/:id"',
      'assembliesDatabaseRouter.delete("/:id"',
    ]) {
      expect(routes).not.toContain(deleted);
    }
  });
});

describe("backend deletions: intelligence surface", () => {
  it("keeps the six caller-backed endpoints and drops the other 21", () => {
    const routes = read("routes/intelligence.routes.ts");
    for (const kept of ["/financial-summary", "/search", "/activity", "/recent-items"]) {
      expect(routes).toContain(`"${kept}"`);
    }
    for (const deleted of [
      "/notifications",
      "/attachments",
      "/comments",
      "/tags",
      "/tag-assignments",
      "/saved-views",
      "/feature-flags",
    ]) {
      expect(routes).not.toContain(`"${deleted}"`);
    }
  });
});

describe("backend deletions: orphan modules", () => {
  it("removes the caller-less quickbooks and trainingless demo modules", () => {
    const modules = path.resolve(__dirname, "../modules");
    expect(fs.existsSync(path.join(modules, "quickbooks"))).toBe(false);
    expect(fs.existsSync(path.join(modules, "trainingless-estimate-demo"))).toBe(false);
    const packageJson = fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8");
    expect(packageJson).not.toContain("trainingless");
  });
});
