import { Controller, Get } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @Public()
  getHello(): string {
    return this.appService.getHello();
  }

  /** The deployed version (the API Worker's version id): a deploy waits for it before syncing Inngest. */
  @Get('version')
  @Public()
  version(): { version: string | null } {
    return { version: process.env.DEPLOY_VERSION ?? null };
  }
}
