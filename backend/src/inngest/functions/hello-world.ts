import { inngest } from '../client.js';

/**
 * Sample function to check the setup: invoke it from the Dev Server UI
 * (Functions → hello-world → Invoke) with `{"data": {"email": "you@example.com"}}`,
 * or send the `test/hello.world` event.
 */
export const helloWorld = inngest.createFunction(
  { id: 'hello-world', triggers: [{ event: 'test/hello.world' }] },
  async ({ event, step }) => {
    await step.sleep('wait-a-moment', '1s');
    return { message: `Hello ${event.data.email}!` };
  },
);
