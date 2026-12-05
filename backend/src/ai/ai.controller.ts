import { Controller, Get } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { AI_PROVIDERS } from './ai-providers.js';

@Controller('ai')
export class AiController {
  /** Providers an organisation can connect, with suggested models. */
  @Get('providers')
  @Can.Anyone()
  providers() {
    return AI_PROVIDERS;
  }
}
