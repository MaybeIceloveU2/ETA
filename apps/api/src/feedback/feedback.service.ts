import { BadRequestException, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { addressBucket } from '../auth/auth.logic.js';
import { pgError } from '../common/fields.js';
import { countInWindow } from '../common/rate-limit.js';
import { DRIZZLE, type Database } from '../db/database.module.js';
import { feedback } from '../db/schema.js';
import { REDIS } from '../redis/redis.module.js';
import {
  FEEDBACK_ADDRESS_WINDOW_S,
  FEEDBACK_PER_ADDRESS,
  FEEDBACK_PER_HOUR,
  FEEDBACK_PER_WIDE_PREFIX,
  feedbackAddressKey,
  feedbackHourKey,
  type FeedbackInput,
  UNKNOWN_REFERENCE,
} from './feedback.logic.js';

@Injectable()
export class FeedbackService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Stores one anonymous message (UC001). The sender's address is never written to the database. */
  async submit(input: FeedbackInput, ip: string): Promise<{ id: string }> {
    // Narrowest limits first: a blocked sender then does not use up anyone else's allowance
    const narrow = addressBucket(ip);
    const wide = addressBucket(ip, 48);
    await this.limit(feedbackAddressKey(narrow), FEEDBACK_PER_ADDRESS, FEEDBACK_ADDRESS_WINDOW_S);
    if (wide !== narrow) {
      await this.limit(
        feedbackAddressKey(wide),
        FEEDBACK_PER_WIDE_PREFIX,
        FEEDBACK_ADDRESS_WINDOW_S,
      );
    }
    const hourKey = feedbackHourKey(Date.now());
    if ((await countInWindow(this.redis, hourKey, 3600)) > FEEDBACK_PER_HOUR) {
      throw new HttpException(
        'We are receiving a lot of feedback right now. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    try {
      const [row] = await this.db
        .insert(feedback)
        .values({
          category: input.category,
          comment: input.comment,
          routeId: input.routeId ?? null,
          stopId: input.stopId ?? null,
        })
        .returning({ id: feedback.id });
      return row;
    } catch (err) {
      // Not stored, so it must not count against everyone's hourly total
      await this.redis.decr(hourKey);
      // The foreign keys check the line and stop in the same statement, so no lookup can race
      const { code, constraint } = pgError(err);
      if (code === '23503' && constraint && UNKNOWN_REFERENCE[constraint]) {
        throw new BadRequestException([UNKNOWN_REFERENCE[constraint]]);
      }
      throw err;
    }
  }

  private async limit(key: string, max: number, windowS: number) {
    if ((await countInWindow(this.redis, key, windowS)) > max) {
      throw new HttpException(
        'You have sent several messages in a short time. Try again in 10 minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
