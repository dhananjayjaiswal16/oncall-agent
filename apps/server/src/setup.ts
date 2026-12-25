/** Run once before the other processes, with the database owner's address. */
import { loadSetupConfig } from "./config.js";
import { migrate } from "./database/migrations.js";
import { postgres } from "./database/postgres.js";
import { createRoles } from "./database/roles.js";

const config = loadSetupConfig(process.env);
const db = postgres(config.databaseUrl, (error) => console.error(error.message));
await migrate(db);
await createRoles(db, config.passwords);
await db.end();
console.log("database ready");
