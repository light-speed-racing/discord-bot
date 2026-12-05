import { HttpService } from '@nestjs/axios';
import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';

type RecordValue = Record<string, unknown>;
type PublicRace = {
  id: number;
  championshipId: number;
  name: string | null;
  track: string | null;
  startsAt: string | null;
  ended: boolean | null;
};
type PublicChampionship = {
  id: number;
  name: string;
  game: string | null;
  startDate: string | null;
  endDate: string | null;
  image: string | null;
  url: string | null;
  registrationOpen: boolean | null;
  roundCount: number | null;
  races: PublicRace[];
};

const object = (value: unknown): RecordValue | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as RecordValue) : null;
const string = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const number = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
const boolean = (value: unknown): boolean | null =>
  typeof value === 'boolean' ? value : value === 1 ? true : value === 0 ? false : null;
const date = (value: unknown): string | null => {
  const raw = string(value);
  return raw && !Number.isNaN(Date.parse(raw)) ? new Date(raw).toISOString() : null;
};

@Injectable()
export class WebsiteApiService {
  private readonly logger = new Logger(WebsiteApiService.name);
  private readonly ttlMs = 5 * 60 * 1000;
  private cache: { data: PublicChampionship[]; expiresAt: number } | null = null;
  private pending: Promise<PublicChampionship[]> | null = null;
  private gridRequests = 0;
  private requestWindow = 0;

  constructor(private readonly http: HttpService) {}

  private race(value: unknown, championshipId: number): PublicRace | null {
    const item = object(value);
    const id = number(item?.id);
    if (id === null || id < 1) return null;
    return {
      id,
      championshipId,
      name: string(item.race_name),
      track: string(item.track),
      startsAt: date(item.starts_at),
      ended: boolean(item.ended),
    };
  }

  private championship(value: unknown): PublicChampionship | null {
    const item = object(value);
    const id = number(item?.id);
    const name = string(item?.name);
    if (id === null || id < 1 || !name) return null;
    const races = Array.isArray(item.races)
      ? item.races.map((race) => this.race(race, id)).filter((race): race is PublicRace => !!race)
      : [];
    return {
      id,
      name,
      game: string(item.game_name),
      startDate: date(item.start_date),
      endDate: date(item.end_date),
      image: string(item.image),
      url: string(item.url),
      registrationOpen: boolean(item.accepting_registrations),
      roundCount: number(item.rounds_count) ?? number(item.round_count) ?? (races.length || null),
      races,
    };
  }

  private async get(path: string, params?: Record<string, number>): Promise<unknown> {
    const now = Date.now();
    if (now - this.requestWindow >= 60000) {
      this.requestWindow = now;
      this.gridRequests = 0;
    }
    // Leave room for the bot's own GridOS requests within the documented 20/minute limit.
    if (this.gridRequests >= 15) {
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 60000 - (Date.now() - this.requestWindow))));
      this.requestWindow = Date.now();
      this.gridRequests = 0;
    }
    this.gridRequests++;
    const response = await this.http.axiosRef.get<unknown>(path, { params, timeout: 8000 });
    return response.data;
  }

  private async fetchAll(): Promise<PublicChampionship[]> {
    const all: PublicChampionship[] = [];
    let offset = 0;
    for (let page = 0; page < 20; page++) {
      const body = await this.get('v1/championships', { limit: 100, offset });
      const response = object(body);
      if (!response || !Array.isArray(response.data)) throw new Error('Unexpected GridOS championship collection');
      for (const raw of response.data) {
        const summary = this.championship(raw);
        if (!summary) throw new Error('Unexpected GridOS championship item');
        // The existing bot uses the championship detail response for its races.
        // Collection summaries need not include them, so enrich them from that verified route.
        if (!Array.isArray(object(raw)?.races)) {
          const detail = this.championship(await this.get(`v1/championships/${summary.id}`));
          if (!detail) throw new Error(`Unexpected GridOS championship ${summary.id} detail`);
          all.push(detail);
        } else all.push(summary);
      }
      const pagination = object(response.pagination);
      const total = number(pagination?.total_count);
      offset += response.data.length;
      if (!pagination || total === null || offset >= total || response.data.length === 0) return all;
    }
    throw new Error('GridOS championship collection exceeded page limit');
  }

  async championships(): Promise<PublicChampionship[]> {
    if (this.cache && Date.now() < this.cache.expiresAt) return this.cache.data;
    if (!this.pending)
      this.pending = this.fetchAll()
        .then((data) => {
          this.cache = { data, expiresAt: Date.now() + this.ttlMs };
          return data;
        })
        .catch((error) => {
          this.logger.warn(`GridOS website feed unavailable: ${error?.message ?? 'unknown error'}`);
          if (this.cache) {
            this.cache.expiresAt = Date.now() + 60000;
            return this.cache.data;
          }
          throw new ServiceUnavailableException('Championship information is temporarily unavailable');
        })
        .finally(() => {
          this.pending = null;
        });
    return this.pending;
  }

  async championshipById(id: number): Promise<PublicChampionship> {
    const item = (await this.championships()).find((championship) => championship.id === id);
    if (!item) throw new NotFoundException('Championship not found');
    return item;
  }

  async events(): Promise<PublicRace[]> {
    return (await this.championships())
      .flatMap((item) => item.races)
      .sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? ''));
  }

  async eventById(id: number): Promise<PublicRace> {
    const item = (await this.events()).find((event) => event.id === id);
    if (!item) throw new NotFoundException('Event not found');
    return item;
  }

  async calendar(): Promise<PublicRace[]> {
    const now = Date.now();
    return (await this.events()).filter(
      (event) => event.startsAt && Date.parse(event.startsAt) >= now && event.ended !== true,
    );
  }
}
