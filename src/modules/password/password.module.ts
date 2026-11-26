import { Module } from '@nestjs/common';
import { PasswordController } from './controllers/password.controller.js';
import { PasswordResetService } from './services/password-reset.service.js';

/** "Forgot password": emailed verification code → new password. */
@Module({
  controllers: [PasswordController],
  providers: [PasswordResetService],
})
export class PasswordModule {}
