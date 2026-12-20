import { Global, Module } from '@nestjs/common';
import { TimersController } from './timers.controller.js';
import { TimersService } from './timers.service.js';

/** Work due at a time, run by the heartbeat (see TimersService). */
@Global()
@Module({
  controllers: [TimersController],
  providers: [TimersService],
  exports: [TimersService],
})
export class TimersModule {}
