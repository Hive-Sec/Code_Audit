import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from "@nestjs/common";
import { WorkerHost } from "../worker/host";
import { securityHeaders } from "./auth/api-error";
import {
  AuthController,
  MeController,
  UsersController,
} from "./auth/auth.controller";
import { LocalAuthService } from "./auth/local-auth.service";
import type { AppConfig } from "./config/config";
import { ConfigModule } from "./config/config.module";
import { DatabaseModule } from "./database/database.module";
import { HealthController } from "./health/health.controller";
import { JobsController } from "./jobs/jobs.controller";
import { ProjectsController } from "./projects/projects.controller";
import { WebhooksController } from "./webhooks/webhooks.controller";

@Module({})
export class AppModule implements NestModule {
  static forRoot(config?: AppConfig) {
    return {
      module: AppModule,
      imports: [ConfigModule.forRoot(config), DatabaseModule],
      controllers: [
        HealthController,
        JobsController,
        WebhooksController,
        AuthController,
        MeController,
        UsersController,
        ProjectsController,
      ],
      // WorkerHost: para o worker em processo antes do banco fechar (KAN-95).
      providers: [LocalAuthService, WorkerHost],
    };
  }

  // Cabeçalhos de segurança só nas rotas novas (KAN-75); as antigas ficam como estão.
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(securityHeaders)
      .forRoutes(
        AuthController,
        MeController,
        UsersController,
        ProjectsController,
        JobsController,
      );
  }
}
