import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard, JsonBodyGuard, SessionGuard } from '../auth/auth.guards.js';
import { checkFeedbackQuery, checkStatusChange } from '../feedback/feedback.logic.js';
import { checkRouteChange, checkVehicle } from './admin.logic.js';
import { AdminService } from './admin.service.js';

/** Fleet, routes and feedback review (FR6-FR8). Every endpoint needs a logged-in admin (NFR2.1). */
@Controller('admin')
@UseGuards(SessionGuard, AdminGuard)
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  /** GET /api/admin/vehicles — the whole fleet, with plate, tracker and current load */
  @Get('vehicles')
  listVehicles() {
    return this.admin.listVehicles();
  }

  /** POST /api/admin/vehicles { label, plateNumber, capacity, trackerId, isActive? } */
  @Post('vehicles')
  @UseGuards(JsonBodyGuard)
  createVehicle(@Body() body: unknown) {
    const input = checkVehicle(body, false);
    if (!input.ok) throw new BadRequestException(input.errors);
    return this.admin.createVehicle(input.value);
  }

  /** PATCH /api/admin/vehicles/:id — any of the fields; isActive: false deactivates */
  @Patch('vehicles/:id')
  @UseGuards(JsonBodyGuard)
  updateVehicle(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = checkVehicle(body, true);
    if (!input.ok) throw new BadRequestException(input.errors);
    return this.admin.updateVehicle(id, input.value);
  }

  /** GET /api/admin/routes — every route, also inactive ones */
  @Get('routes')
  listRoutes() {
    return this.admin.listRoutes();
  }

  /** PATCH /api/admin/routes/:id { shortName?, longName?, color?, isActive? } */
  @Patch('routes/:id')
  @UseGuards(JsonBodyGuard)
  updateRoute(@Param('id') id: string, @Body() body: unknown) {
    const input = checkRouteChange(body);
    if (!input.ok) throw new BadRequestException(input.errors);
    return this.admin.updateRoute(id, input.value);
  }

  /** GET /api/admin/feedback?status=&routeId=&before=&limit= — newest first, nextBefore for more */
  @Get('feedback')
  listFeedback(@Query() query: Record<string, unknown>) {
    const input = checkFeedbackQuery(query);
    if (!input.ok) throw new BadRequestException(input.errors);
    return this.admin.listFeedback(input.value);
  }

  /** PATCH /api/admin/feedback/:id { status } — open, in_review or resolved */
  @Patch('feedback/:id')
  @UseGuards(JsonBodyGuard)
  updateFeedback(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const input = checkStatusChange(body);
    if (!input.ok) throw new BadRequestException(input.errors);
    return this.admin.updateFeedbackStatus(id, input.value.status);
  }

  /** DELETE /api/admin/vehicles/:id — 204, or 409 if it already has history */
  @Delete('vehicles/:id')
  @HttpCode(204)
  deleteVehicle(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.deleteVehicle(id);
  }
}
