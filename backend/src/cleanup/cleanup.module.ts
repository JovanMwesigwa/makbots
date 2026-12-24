import { Module } from '@nestjs/common';
import { CleanupService } from './cleanup.service.js';

/** Deletes old chat history and spent sign-ins, on the heartbeat (see CleanupService). */
@Module({
  providers: [CleanupService],
  exports: [CleanupService],
})
export class CleanupModule {}
