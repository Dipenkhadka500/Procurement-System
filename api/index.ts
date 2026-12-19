import { getDb } from '../database/db.ts';
import { createBackendApp } from '../backend/src/app.ts';

// Ensure schema migrations & initial seed data exist before handling any serverless request
getDb();

const app = createBackendApp();

export default app;
