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
    // Per address first: a blocked sender then does not use up everyone's hourly allowance
    const fromAddress = await countInWindow(
      this.redis,
      feedbackAddressKey(addressBucket(ip)),
      FEEDBACK_ADDRESS_WINDOW_S,
    );
    if (fromAddress > FEEDBACK_PER_ADDRESS) {
      throw new HttpException(
        'You have sent several messages in a short time. Try again in 10 minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const thisHour = await countInWindow(this.redis, feedbackHourKey(Date.now()), 3600);
    if (thisHour > FEEDBACK_PER_HOUR) {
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
      // The foreign keys check the line and stop in the same statement, so no lookup can race
      const { code, constraint } = pgError(err);
      if (code === '23503' && constraint && UNKNOWN_REFERENCE[constraint]) {
        throw new BadRequestException([UNKNOWN_REFERENCE[constraint]]);
      }
      throw err;
    }
  }
}
