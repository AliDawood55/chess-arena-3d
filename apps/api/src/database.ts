import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { config } from './config.js';

@Injectable()
export class Database implements OnModuleDestroy {
  readonly pool = new pg.Pool({ connectionString: config().databaseUrl, max: 10, connectionTimeoutMillis: 5000 });
  async onModuleDestroy() { await this.pool.end(); }
}
