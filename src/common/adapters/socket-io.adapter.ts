import { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { ServerOptions } from 'socket.io';

/**
 * Socket.IO adapter that applies the same CORS origins as the REST API.
 * Transports default to WebSocket with HTTP long-polling fallback.
 */
export class SocketIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly corsOrigins: string[],
  ) {
    super(app);
  }

  createIOServer(port: number, options?: ServerOptions) {
    return super.createIOServer(port, {
      ...options,
      cors: { origin: this.corsOrigins, credentials: true },
      // Keep payloads bounded: a 4000-char message plus metadata fits comfortably.
      maxHttpBufferSize: 64 * 1024,
    });
  }
}
