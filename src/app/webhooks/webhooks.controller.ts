import {
  Controller,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
  type RawBodyRequest,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
import { type AppConfig, CONFIG } from "../config/config";
import { verifyGithubSignature } from "./github-signature";

@Controller("webhooks")
export class WebhooksController {
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}

  @Post("github")
  @HttpCode(202)
  github(
    @Req() req: RawBodyRequest<Request>,
    @Headers("x-hub-signature-256") signature: string | undefined,
  ) {
    // KAN-111: com a integração GitHub desligada a rota se comporta como
    // inexistente e não processa nada do corpo.
    const secret = this.config.githubWebhookSecret;
    if (!this.config.githubEnabled || !secret) {
      throw new NotFoundException();
    }
    const raw = req.rawBody;
    if (!raw || !verifyGithubSignature(secret, raw, signature)) {
      // Mensagem única: não revela se faltou o corpo ou se a assinatura não bateu.
      throw new UnauthorizedException("invalid signature");
    }
    return { accepted: true };
  }
}
