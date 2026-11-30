import { Controller, Get, Req, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { LiveHubService } from './live-hub.service';

const KEEP_ALIVE_MS = 20_000;
/** Streams end after this and the app reconnects with a fresh access token. */
const MAX_LIFETIME_MS = 25 * 60 * 1000;

/**
 * Server-sent events. It carries no data, only "something changed, refresh now" signals, so a
 * stream that outlives its access token leaks nothing. The apps send the token in a header
 * (fetch streaming), never in the URL.
 */
@Controller('live')
@UseGuards(AuthGuard('jwt'))
@SkipThrottle()
export class LiveController {
  constructor(private readonly hub: LiveHubService) {}

  @Get()
  stream(@Req() request: Request & { user: { id: string } }, @Res() response: Response) {
    response.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders();
    let closed = false;
    const write = (text: string) => { if (!closed) response.write(text); };
    const unsubscribe = this.hub.subscribe(request.user.id, (event, data) => {
      if (event === 'close') return end();
      write(`event: ${event}\ndata: ${JSON.stringify(data ?? {})}\n\n`);
    });
    const keepAlive = setInterval(() => write(': keep-alive\n\n'), KEEP_ALIVE_MS);
    const lifetime = setTimeout(() => end(), MAX_LIFETIME_MS);
    function end() {
      if (closed) return;
      closed = true;
      clearInterval(keepAlive);
      clearTimeout(lifetime);
      unsubscribe();
      response.end();
    }
    request.on('close', end);
    // Tells the app the stream is up; it refreshes once so nothing sent while it was away is missed.
    write('event: ready\ndata: {}\n\n');
  }
}
