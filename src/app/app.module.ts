import { Module } from "@nestjs/common";
import type { AppConfig } from "./config/config";
import { ConfigModule } from "./config/config.module";
import { DatabaseModule } from "./database/database.module";
import { HealthController } from "./health/health.controller";
import { JobsController } from "./jobs/jobs.controller";
import { WebhooksController } from "./webhooks/webhooks.controller";

@Module({})
export class AppModule {
  static forRoot(config?: AppConfig) {
    return {
      module: AppModule,
      imports: [ConfigModule.forRoot(config), DatabaseModule],
      controllers: [HealthController, JobsController, WebhooksController],
    };
  }
}
