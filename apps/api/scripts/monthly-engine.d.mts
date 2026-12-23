import type {Pool} from 'pg';
export function queueMonthlyAnalysis(pool:Pool):Promise<number>;
export function runMonthlyAnalysis(pool:Pool):Promise<{state:string;samples?:number}>;
