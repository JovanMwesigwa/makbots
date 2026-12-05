import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { ToolsModule } from '../tools/tools.module.js';
import { UsersModule } from '../users/users.module.js';
import { ScheduleActions } from './schedule.actions.js';
import { ScheduleTools } from './schedule.tools.js';
import { ScheduleQueue } from './schedule-queue.js';
import { ScheduleRunFunction } from './schedule-run.function.js';
import { SchedulesController } from './schedules.controller.js';
import { SchedulesService } from './schedules.service.js';

/**
 * Schedules: what agents do on a timetable, run by the `schedule-run`
 * Inngest function (ScheduleRunFunction, served by main.ts). Made in the
 * Schedules app, or proposed by an agent in the chat and approved there.
 */
@Module({
  imports: [ConversationsModule, ToolsModule, UsersModule],
  controllers: [SchedulesController],
  providers: [
    SchedulesService,
    ScheduleQueue,
    ScheduleRunFunction,
    // Proposing one from the chat (schedule_create), and creating it once approved.
    ScheduleTools,
    ScheduleActions,
  ],
  exports: [ScheduleRunFunction],
})
export class SchedulesModule {}
