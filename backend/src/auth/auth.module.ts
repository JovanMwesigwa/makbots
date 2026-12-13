import { Module } from '@nestjs/common';
import { OrganisationsModule } from '../organisations/organisations.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { GoogleSignIn } from './google-sign-in.js';
import { AgentCallerAuth } from './agent-caller.provider.js';
import { JwtAuth } from './jwt-auth.provider.js';
import { PrismaRefreshTokenStore } from './prisma-refresh-token.store.js';

@Module({
  // OrganisationsModule: registration creates the user's default organisation.
  imports: [UsersModule, OrganisationsModule],
  controllers: [AuthController],
  // AgentCallerAuth: agent functions run in the background for a conversation's user.
  providers: [
    AuthService,
    GoogleSignIn,
    JwtAuth,
    AgentCallerAuth,
    PrismaRefreshTokenStore,
  ],
})
export class AuthModule {}
