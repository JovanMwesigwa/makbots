import { Injectable, type ExecutionContext } from '@nestjs/common';
import { AiExecutionContext, type AiContextType } from '@nestjs/ai';
import {
  AuthenticationRegistry,
  AuthenticationProvider,
} from '@nestjs/authentication';
import { UsersService, type PublicUser } from '../users/users.service.js';

/**
 * Who an agent function runs for when there's no request: a reply written
 * in the background (Inngest) acts for the conversation's user, which the
 * server passes as the call's `caller.user` (https://docs.nestjs.com/ai/tools#who-the-agent-acts-for).
 * Only server code sets it, never a client. The user is loaded again, so a
 * deleted user's agents stop acting for them at once.
 */
@Injectable()
export class AgentCallerAuth extends AuthenticationProvider<PublicUser> {
  constructor(
    private readonly users: UsersService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 1 });
  }

  async authenticate(context: ExecutionContext) {
    if (context.getType<AiContextType>() !== 'ai') return null;
    const call = AiExecutionContext.create(context);
    if (call.getRequest()) return null; // a request: the bearer token decides
    const caller = call.getContext().user as { id?: unknown } | undefined;
    if (typeof caller?.id !== 'string') return null;
    const user = await this.users.findById(caller.id);
    return user ? { user } : null;
  }
}
