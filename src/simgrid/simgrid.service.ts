import { HttpService } from '@nestjs/axios';
import { Injectable, Logger, NotFoundException, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AxiosError } from 'axios';
import { catchError, firstValueFrom } from 'rxjs';
import { Track } from 'src/assetto-corsa-competizione.types';

type Championship = {
  id: number;
  name: string;
  start_date: string | Date;
  end_date: null;
  capacity: number;
  total_slots_taken: number;
  races?: Array<Race>;
  teams_enabled: boolean;
  entry_fee_required: boolean;
  entry_fee_cents: number | null;
  accepting_registrations: number;
  image: string;
  host_name: string;
  game_name: string;
  url: string;
  results_url: string;
};

export type Race = {
  id: number;
  race_name: string;
  track: string;
  in_game_name: Track;
  starts_at: string;
  results_available: boolean;
  hot_lap: boolean;
  ended: boolean;
};

type TracksResponse = Array<{
  id: number;
  game_id: number;
  name: string;
  in_game_name: Track;
}>;

type GridOsRecord = Record<string, unknown>;
export type PublicRace = Readonly<{
  id: number;
  championshipId: number;
  name: string | null;
  track: string | null;
  startsAt: string | null;
  ended: boolean | null;
}>;
export type PublicChampionship = Readonly<{
  id: number;
  name: string;
  game: string | null;
  startDate: string | null;
  endDate: string | null;
  image: string | null;
  url: string | null;
  registrationOpen: boolean | null;
  roundCount: number | null;
  races: readonly PublicRace[];
}>;
type PublicSnapshot = Readonly<{
  championships: readonly PublicChampionship[];
  events: readonly PublicRace[];
}>;

const record = (value: unknown): GridOsRecord | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as GridOsRecord) : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const integer = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
const flag = (value: unknown): boolean | null =>
  typeof value === 'boolean' ? value : value === 1 ? true : value === 0 ? false : null;
const date = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  const raw = value instanceof Date ? value.toISOString() : text(value);
  if (!raw || Number.isNaN(Date.parse(raw))) throw new Error('Unexpected GridOS date');
  return new Date(raw).toISOString();
};

@Injectable()
export class SimgridService implements OnModuleInit {
  private readonly logger = new Logger(SimgridService.name);
  private publicSnapshot: PublicSnapshot | null = null;
  private refreshingPublicFeed = false;
  private requestBudget: Readonly<{ startedAt: number; count: number }> = { startedAt: 0, count: 0 };

  constructor(private readonly http: HttpService) {}

  onModuleInit(): void {
    void this.refreshPublicFeed();
  }

  async tracks(gameId = 1): Promise<TracksResponse> {
    const { data } = await firstValueFrom(
      this.http.get<TracksResponse | { data: TracksResponse }>(`v1/games/${gameId}/tracks`).pipe(
        catchError((error: AxiosError) => {
          console.error('Error', error);
          throw error.message;
        }),
      ),
    );

    const tracks = Array.isArray(data) ? data : data?.data;
    if (!Array.isArray(tracks)) {
      throw new Error('Unexpected SimGrid tracks response: expected a tracks array');
    }

    return tracks;
  }

  async championship(id: string) {
    const { data } = await firstValueFrom(
      this.http.get<Championship>(`v1/championships/${id}`).pipe(
        catchError((error: AxiosError) => {
          console.error('Error', error);
          throw error.message;
        }),
      ),
    );
    const tracks = await this.tracks();
    return {
      ...data,
      races: data?.races?.map((item) => ({
        ...item,
        in_game_name: tracks.find((track) => track.name === item.track)?.in_game_name,
      })),
    };
  }

  async nextRaceOfChampionship(id: string): Promise<Race | null> {
    const { races } = await this.championship(id);

    const race =
      races &&
      [...races]
        .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
        .find((race) => !race.ended);

    if (!race) {
      return null;
    }

    return race;
  }

  private publicRace(value: unknown, championshipId: number): PublicRace {
    const item = record(value);
    const id = integer(item?.id);
    if (!item || id === null || id < 1) throw new Error('Unexpected GridOS race item');
    return Object.freeze({
      id,
      championshipId,
      name: text(item.race_name),
      track: text(item.track),
      startsAt: date(item.starts_at),
      ended: flag(item.ended),
    });
  }

  private publicChampionship(value: unknown): PublicChampionship {
    const item = record(value);
    const id = integer(item?.id);
    const name = text(item?.name);
    if (!item || id === null || id < 1 || !name) throw new Error('Unexpected GridOS championship item');
    const races = Object.freeze(Array.isArray(item.races) ? item.races.map((race) => this.publicRace(race, id)) : []);
    const roundCount = integer(item.rounds_count) ?? integer(item.round_count) ?? (races.length || null);
    if (roundCount !== null && roundCount < 0) throw new Error('Unexpected GridOS round count');
    return Object.freeze({
      id,
      name,
      game: text(item.game_name),
      startDate: date(item.start_date),
      endDate: date(item.end_date),
      image: text(item.image),
      url: text(item.url),
      registrationOpen: flag(item.accepting_registrations),
      roundCount,
      races,
    });
  }

  private async publicRequest(path: string, params?: Readonly<Record<string, number>>): Promise<unknown> {
    const now = Date.now();
    if (now - this.requestBudget.startedAt >= 60000) this.requestBudget = { startedAt: now, count: 0 };
    // Reserve at least five of GridOS's 20 requests/minute for Greta's existing bot features.
    if (this.requestBudget.count >= 15) {
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, 60000 - (Date.now() - this.requestBudget.startedAt))),
      );
      this.requestBudget = { startedAt: Date.now(), count: 0 };
    }
    this.requestBudget = { ...this.requestBudget, count: this.requestBudget.count + 1 };
    const { data } = await this.http.axiosRef.get<unknown>(path, { params, timeout: 8000 });
    return data;
  }

  private async publicChampionshipPage(offset = 0, page = 0): Promise<readonly PublicChampionship[]> {
    if (page >= 20) throw new Error('GridOS championship collection exceeded page limit');
    const body = record(await this.publicRequest('v1/championships', { limit: 100, offset }));
    if (!body || !Array.isArray(body.data)) throw new Error('Unexpected GridOS championship collection');
    const pagination = record(body.pagination);
    const total = integer(pagination?.total_count);
    if (total === null || total < 0) throw new Error('Unexpected GridOS pagination');

    let championships: readonly PublicChampionship[] = [];
    for (const raw of body.data) {
      const summary = this.publicChampionship(raw);
      const item = record(raw);
      const championship = Array.isArray(item?.races)
        ? summary
        : this.publicChampionship(await this.publicRequest(`v1/championships/${summary.id}`));
      championships = [...championships, championship];
    }

    const nextOffset = offset + body.data.length;
    if (nextOffset >= total) return championships;
    if (body.data.length === 0) throw new Error('GridOS pagination stopped before total count');
    return [...championships, ...(await this.publicChampionshipPage(nextOffset, page + 1))];
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async refreshPublicFeed(): Promise<void> {
    if (this.refreshingPublicFeed) return;
    this.refreshingPublicFeed = true;
    try {
      const championships = Object.freeze([...(await this.publicChampionshipPage())]);
      if (new Set(championships.map((item) => item.id)).size !== championships.length) {
        throw new Error('Duplicate GridOS championship IDs');
      }
      const events = Object.freeze(
        championships.flatMap((item) => item.races).sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? '')),
      );
      if (new Set(events.map((item) => item.id)).size !== events.length) {
        throw new Error('Duplicate GridOS race IDs');
      }
      this.publicSnapshot = Object.freeze({ championships, events });
    } catch {
      this.logger.warn('GridOS website feed refresh failed; retaining the last complete snapshot');
    } finally {
      this.refreshingPublicFeed = false;
    }
  }

  private readySnapshot(): PublicSnapshot {
    if (!this.publicSnapshot)
      throw new ServiceUnavailableException('Championship information is temporarily unavailable');
    return this.publicSnapshot;
  }

  websiteChampionships(): readonly PublicChampionship[] {
    return this.readySnapshot().championships;
  }

  websiteChampionshipById(id: number): PublicChampionship {
    const item = this.websiteChampionships().find((championship) => championship.id === id);
    if (!item) throw new NotFoundException('Championship not found');
    return item;
  }

  websiteEvents(): readonly PublicRace[] {
    return this.readySnapshot().events;
  }

  websiteEventById(id: number): PublicRace {
    const item = this.websiteEvents().find((event) => event.id === id);
    if (!item) throw new NotFoundException('Event not found');
    return item;
  }

  websiteCalendar(): readonly PublicRace[] {
    const now = Date.now();
    return this.websiteEvents().filter(
      (event) => event.startsAt && Date.parse(event.startsAt) >= now && event.ended !== true,
    );
  }
}
