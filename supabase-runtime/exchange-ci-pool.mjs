// Disposable CI database only. No remote database URL or environment credentials.
import pg from 'pg';
export function createExchangeCiPool(){
 if(process.env.NODE_ENV!=='test'||process.env.POS_EXCHANGE_PG_TEST!=='1'||process.env.GITHUB_ACTIONS!=='true')throw Error('Disposable GitHub Actions PostgreSQL test only');
 return new pg.Pool({host:'127.0.0.1',port:54329,database:'paanagam_exchange_ci',user:'postgres',password:'exchange-ci-fixture-only',ssl:false,max:4,connectionTimeoutMillis:5000});
}
