import { Global, Module } from "@nestjs/common";
import { DB, TenantTx, dbProvider } from "./database";

@Global()
@Module({
  providers: [dbProvider(), TenantTx],
  // DB fica exposto só para o que não é dado de tenant (tenants/users na
  // inicialização da autenticação local, KAN-75).
  exports: [TenantTx, DB],
})
export class DatabaseModule {}
