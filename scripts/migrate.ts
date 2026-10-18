import { SQL } from "bun";
import { migrateDown, migrateUp } from "../src/db/migrate";

// Uso: DATABASE_URL=postgres://... bun scripts/migrate.ts up | down [n]
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(2);
}
const [cmd, arg] = process.argv.slice(2);
const db = new SQL(url);
try {
  if (cmd === "up") {
    console.log("applied:", await migrateUp(db));
  } else if (cmd === "down") {
    console.log("reverted:", await migrateDown(db, Number(arg ?? 1)));
  } else {
    console.error("usage: migrate.ts up | down [n]");
    process.exitCode = 2;
  }
} finally {
  await db.close();
}
