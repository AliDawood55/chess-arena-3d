import pg from 'pg';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
const client=await pool.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(17381234)');
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const dir=fileURLToPath(new URL('../migrations/',import.meta.url));
  for (const name of (await readdir(dir)).filter(x=>/^\d+_.*\.sql$/.test(x)).sort()) {
    const {rowCount}=await client.query('SELECT 1 FROM schema_migrations WHERE name=$1',[name]);
    if(rowCount)continue;
    await client.query(await readFile(join(dir,name),'utf8'));
    await client.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);
    console.log('Applied '+name);
  }
  await client.query('COMMIT');
} catch(error) {await client.query('ROLLBACK');throw error;}
finally {client.release();await pool.end();}
