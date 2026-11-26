import { Module } from '@nestjs/common';
import { AdminsController } from './controllers/admins.controller.js';
import { UsersController } from './controllers/users.controller.js';
import { UsersService } from './services/users.service.js';

@Module({
  controllers: [UsersController, AdminsController],
  providers: [UsersService],
})
export class UsersModule {}
