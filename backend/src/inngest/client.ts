import { Inngest } from 'inngest';

/**
 * The app's Inngest client: sends events and owns the functions served at
 * /api/inngest. With INNGEST_DEV=1 (see .env) it talks to the local Dev
 * Server (../inngest, http://localhost:8288) instead of Inngest Cloud.
 */
export const inngest = new Inngest({ id: 'makbots' });
