import { Logger } from '@nestjs/common';
import { type OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { LiveStore } from './live-store.js';
import type { LiveVehicle } from './telemetry.logic.js';

export const LIVE_NAMESPACE = '/live';

/** Server → client events on the /live namespace. */
export const LiveEvents = {
  /** Sent once on connect: every vehicle currently on the road. */
  snapshot: 'vehicles:snapshot',
  /** Sent whenever one vehicle reports a new position. */
  update: 'vehicle:update',
} as const;

/**
 * Pushes vehicle positions to every connected passenger app (UC004).
 * Push instead of polling keeps the map within the 5-second freshness target (NFR1.1)
 * without every phone asking the server for data every second.
 */
@WebSocketGateway({ namespace: LIVE_NAMESPACE, cors: { origin: true } })
export class LiveGateway implements OnGatewayConnection {
  private readonly logger = new Logger(LiveGateway.name);

  @WebSocketServer()
  private readonly server: Namespace;

  constructor(private readonly store: LiveStore) {}

  async handleConnection(client: Socket) {
    client.emit(LiveEvents.snapshot, await this.store.all());
    this.logger.debug(`client connected (${this.server.sockets.size} online)`);
  }

  broadcast(vehicle: LiveVehicle) {
    this.server.emit(LiveEvents.update, vehicle);
  }
}
