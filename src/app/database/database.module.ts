import { Global, Module } from "@nestjs/common";
import { TenantTx, dbProvider } from "./database";

@Global()
@Module({
  providers: [dbProvider(), TenantTx],
  exports: [TenantTx],
})
export class DatabaseModule {}
