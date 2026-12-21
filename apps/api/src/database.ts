import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { config } from './config.js';

@Injectable()
export class Database implements OnModuleDestroy {
  readonly pool = new pg.Pool({ connectionString: config().databaseUrl, max: config().poolMax, connectionTimeoutMillis: 5000, statement_timeout: 8000, lock_timeout: 3000, idle_in_transaction_session_timeout: 10000 });
  constructor(){
    this.pool.on('error',()=>console.error('Database connection closed unexpectedly'));
  }
  async onModuleDestroy() { await this.pool.end(); }
}
