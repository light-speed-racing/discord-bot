import { Type } from 'class-transformer';
import { IsIP, IsNumber, IsOptional, IsString, IsUrl, ValidateNested } from 'class-validator';
import { DatabaseConfig } from './database.config';
import { DiscordConfig } from './discord.config';
import { GiphyConfig } from './giphy.config';
import { OpenGamePanelConfig } from './open-game-panel.config';
import { SimgridConfig } from './simgrid.config';
import { OpenWeatherApiConfig } from './open-weather-api.config';
import { OpenaiConfig } from './openai.config';

export class RootConfig {
  @IsString()
  readonly env: 'production' | 'development' = 'production';

  @IsNumber()
  @Type(() => Number)
  readonly port: number;

  @IsOptional()
  @IsUrl({ require_tld: true, require_protocol: true })
  readonly websiteOrigin?: string;

  @IsOptional()
  @IsIP()
  readonly trustedProxyIp?: string;

  @Type(() => DiscordConfig)
  @ValidateNested()
  readonly discord: DiscordConfig;

  @Type(() => DatabaseConfig)
  @ValidateNested()
  readonly database: DatabaseConfig;

  @Type(() => GiphyConfig)
  @ValidateNested()
  readonly giphy: GiphyConfig;

  @Type(() => SimgridConfig)
  @ValidateNested()
  readonly simgrid: SimgridConfig;

  @Type(() => OpenGamePanelConfig)
  @ValidateNested()
  readonly openGamePanel: OpenGamePanelConfig;

  @Type(() => OpenWeatherApiConfig)
  @ValidateNested()
  readonly openWeatherApi: OpenWeatherApiConfig;

  @Type(() => OpenaiConfig)
  @ValidateNested()
  readonly openai: OpenaiConfig;
}
