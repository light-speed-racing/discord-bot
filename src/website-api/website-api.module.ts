import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { SimgridHttpConfig } from '../simgrid/simgrid-http.config';
import { WebsiteApiController } from './website-api.controller';
import { WebsiteApiService } from './website-api.service';

@Module({
  imports: [HttpModule.registerAsync({ useClass: SimgridHttpConfig })],
  controllers: [WebsiteApiController],
  providers: [WebsiteApiService],
})
export class WebsiteApiModule {}
