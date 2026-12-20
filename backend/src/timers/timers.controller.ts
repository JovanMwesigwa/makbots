import {
  Controller,
  Headers,
  HttpCode,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { HEARTBEAT_HEADER, isHeartbeat } from './heartbeat-signature.js';
import { TimersService } from './timers.service.js';

/**
 * The api-worker's heartbeat (its Durable Object alarm, every 15 s): runs
 * what's due. Not for anyone else: the Worker refuses /internal/ from
 * outside, and the request must carry its signature (else 404, as if it
 * weren't here).
 */
@Controller('internal')
export class TimersController {
  constructor(private readonly timers: TimersService) {}

  @Post('heartbeat')
  @Public()
  @HttpCode(200)
  async heartbeat(@Headers(HEARTBEAT_HEADER) signature: string | undefined) {
    if (!isHeartbeat(signature, process.env.JWT_SECRET))
      throw new NotFoundException();
    return { ran: await this.timers.heartbeat() };
  }
}
