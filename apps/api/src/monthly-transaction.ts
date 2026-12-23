import type {Pool,PoolClient} from 'pg';

// A Pool owns the transaction; a caller-provided client already belongs
// to a transaction. Staff authorization, domain writes and audit commit
// together. Internal workers and existing CLI calls retain their behavior.
export type MonthlyDb=Pool|PoolClient;
export async function inMonthlyTransaction<T>(db:MonthlyDb,fn:(client:PoolClient)=>Promise<T>):Promise<T>{
 if('release' in db)return fn(db);
 const client=await db.connect();
 try{
  await client.query('BEGIN');
  const result=await fn(client);
  await client.query('COMMIT');
  return result;
 }catch(error){await client.query('ROLLBACK');throw error;}
 finally{client.release();}
}
