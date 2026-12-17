import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('version', () => {
    it('reports the deployed version, or null outside a deploy', () => {
      const before = process.env.DEPLOY_VERSION;
      delete process.env.DEPLOY_VERSION;
      expect(appController.version()).toEqual({ version: null });
      process.env.DEPLOY_VERSION = 'v-1';
      expect(appController.version()).toEqual({ version: 'v-1' });
      if (before === undefined) delete process.env.DEPLOY_VERSION;
      else process.env.DEPLOY_VERSION = before;
    });
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });
  });
});
