import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url:
      process.env.POC_DATABASE_URL ??
      "postgres://hive_app:app@127.0.0.1:54329/hive_poc",
  },
});
