import {
  Controller,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { RootConfig } from '../config/config';
import { SimgridService } from './simgrid.service';

type ClientHit = Readonly<{ count: number; resetAt: number }>;

@Controller('api/v1/simgrid')
export class SimgridApiController {
  private hits: ReadonlyMap<string, ClientHit> = new Map();

  constructor(private readonly simgrid: SimgridService, private readonly config: RootConfig) {}

  private prepare(origin: string | undefined, request: Request, response: Response): void {
    response.vary('Origin');
    response.setHeader('Cache-Control', 'no-store');
    const allowed = this.config.websiteOrigin;
    if (allowed && origin === allowed) response.setHeader('Access-Control-Allow-Origin', allowed);

    const ip = request.ip;
    const now = Date.now();
    const hit = this.hits.get(ip);
    if (hit && now < hit.resetAt && hit.count >= 60) {
      throw new HttpException('Request limit exceeded', HttpStatus.TOO_MANY_REQUESTS);
    }
    const nextHit = Object.freeze(
      hit && now < hit.resetAt ? { count: hit.count + 1, resetAt: hit.resetAt } : { count: 1, resetAt: now + 60000 },
    );
    const currentHits =
      this.hits.size > 1000 ? [...this.hits].filter(([, value]) => value.resetAt > now) : [...this.hits];
    if (currentHits.length >= 10000 && (!hit || now >= hit.resetAt)) {
      throw new HttpException('Request limit exceeded', HttpStatus.TOO_MANY_REQUESTS);
    }
    this.hits = new Map([...currentHits, [ip, nextHit]]);
  }

  private respond<T>(origin: string | undefined, request: Request, response: Response, read: () => T): T {
    this.prepare(origin, request, response);
    const data = read();
    response.setHeader('Cache-Control', 'public, max-age=60');
    return data;
  }

  private id(raw: string): number {
    const id = Number(raw);
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(id)) throw new NotFoundException('Item not found');
    return id;
  }

  @Get('championships')
  championships(
    @Headers('origin') origin: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(origin, req, res, () => this.simgrid.websiteChampionships());
  }

  @Get('championships/:id')
  championship(
    @Param('id') rawId: string,
    @Headers('origin') origin: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(origin, req, res, () => this.simgrid.websiteChampionshipById(this.id(rawId)));
  }

  @Get('events')
  events(
    @Headers('origin') origin: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(origin, req, res, () => this.simgrid.websiteEvents());
  }

  @Get('events/:id')
  event(
    @Param('id') rawId: string,
    @Headers('origin') origin: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(origin, req, res, () => this.simgrid.websiteEventById(this.id(rawId)));
  }

  @Get('calendar')
  calendar(
    @Headers('origin') origin: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(origin, req, res, () => this.simgrid.websiteCalendar());
  }
}
