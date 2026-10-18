import { Global, Module } from "@nestjs/common";
import { type AppConfig, CONFIG, loadConfig } from "./config";

@Global()
@Module({})
export class ConfigModule {
  static forRoot(config: AppConfig = loadConfig()) {
    return {
      module: ConfigModule,
      providers: [{ provide: CONFIG, useValue: config }],
      exports: [CONFIG],
    };
  }
}
