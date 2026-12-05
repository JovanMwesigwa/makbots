import type { PublicUser } from '../users/users.service.js';

// Types @CurrentUser(), AuthenticationContext and the providers with our user.
declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: PublicUser;
  }
}
