import { createPrismaClient } from "./db/createPrismaClient";
const p = createPrismaClient(undefined); p.organizationSettings.findMany();
