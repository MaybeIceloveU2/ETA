import { BadRequestException, Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { JsonBodyGuard } from '../auth/auth.guards.js';
import { checkFeedback } from './feedback.logic.js';
import { FeedbackService } from './feedback.service.js';

@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  /** POST /api/feedback { category, comment, routeId?, stopId? } — anyone, no account (FR1) */
  @Post()
  @UseGuards(JsonBodyGuard)
  submit(@Body() body: unknown, @Req() req: Request) {
    const input = checkFeedback(body);
    if (!input.ok) throw new BadRequestException(input.errors);
    return this.feedback.submit(input.value, req.ip ?? 'unknown');
  }
}
