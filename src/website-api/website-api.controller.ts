import {
  Controller,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  ParseIntPipe,
  Req,
  Res,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { WebsiteApiService } from './website-api.service';
import { rootConfig } from '../config/config.module';

@Controller('api/v1')
export class WebsiteApiController {
  private readonly hits = new Map<string, { count: number; reset: number }>();
  constructor(private readonly feed: WebsiteApiService) {}

  private prepare(origin: string, request: Request, response: Response) {
    const allowed = rootConfig.websiteOrigin;
    if (allowed && origin === allowed) {
      response.setHeader('Access-Control-Allow-Origin', allowed);
      response.setHeader('Vary', 'Origin');
    }
    response.setHeader('Cache-Control', 'public, max-age=60');
    const ip = request.ip;
    const now = Date.now();
    const hit = this.hits.get(ip);
    if (this.hits.size > 10000) this.hits.clear();
    if (!hit || now >= hit.reset) this.hits.set(ip, { count: 1, reset: now + 60000 });
    else if (++hit.count > 60) throw new HttpException('Request limit exceeded', HttpStatus.TOO_MANY_REQUESTS);
  }

  @Get('championships')
  async championships(
    @Headers('origin') origin: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.prepare(origin, req, res);
    return this.feed.championships();
  }

  @Get('championships/:id')
  async championship(
    @Param('id', ParseIntPipe) id: number,
    @Headers('origin') origin: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.prepare(origin, req, res);
    if (id < 1) throw new NotFoundException();
    return this.feed.championshipById(id);
  }

  @Get('events')
  async events(@Headers('origin') origin: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.prepare(origin, req, res);
    return this.feed.events();
  }

  @Get('events/:id')
  async event(
    @Param('id', ParseIntPipe) id: number,
    @Headers('origin') origin: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.prepare(origin, req, res);
    if (id < 1) throw new NotFoundException();
    return this.feed.eventById(id);
  }

  @Get('calendar')
  async calendar(@Headers('origin') origin: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.prepare(origin, req, res);
    return this.feed.calendar();
  }
}
