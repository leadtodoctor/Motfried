import { databaseConnection } from './database';

describe('databaseConnection', () => {
  it('uses DB_* first, as docker-compose sets them', () => {
    expect(databaseConnection({ DB_HOST: 'mysql', DB_PORT: '3307', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'd', DATABASE_URL: 'mysql://x:y@other:1/z' })).toEqual({
      host: 'mysql', port: 3307, username: 'u', password: 'p', database: 'd',
    });
  });

  it('reads one connection string (Railway MYSQL_URL, or DATABASE_URL referencing it), decoding the password', () => {
    expect(databaseConnection({ MYSQL_URL: 'mysql://root:p%40ss%3Aw0rd@mysql.railway.internal:3306/railway' })).toEqual({
      host: 'mysql.railway.internal', port: 3306, username: 'root', password: 'p@ss:w0rd', database: 'railway',
    });
    expect(databaseConnection({ DATABASE_URL: 'mysql://a:b@h/db', MYSQL_URL: 'mysql://x:y@other:1/z' })).toMatchObject({ host: 'h', port: 3306, database: 'db' });
  });

  it('reads Railway\'s separate MYSQL* variables', () => {
    expect(databaseConnection({ MYSQLHOST: 'h', MYSQLPORT: '1234', MYSQLUSER: 'root', MYSQLPASSWORD: 'pw', MYSQLDATABASE: 'railway' })).toEqual({
      host: 'h', port: 1234, username: 'root', password: 'pw', database: 'railway',
    });
  });

  it('refuses a connection string that is not MySQL or is incomplete, instead of connecting somewhere unexpected', () => {
    expect(() => databaseConnection({ DATABASE_URL: 'postgres://a:b@h:5432/db' })).toThrow(/mysql/);
    expect(() => databaseConnection({ DATABASE_URL: 'mysql://a:b@h:3306/' })).toThrow(/database name/);
    expect(() => databaseConnection({ DATABASE_URL: 'not a url' })).toThrow(/valid connection string/);
  });

  it('falls back to the local development database', () => {
    expect(databaseConnection({})).toEqual({ host: 'localhost', port: 3306, username: 'saas_user', password: 'saas_pass', database: 'saas_crm' });
  });
});
