/**
 * Where the MySQL database is, from whichever variables the deployment provides. Shared by the running app
 * (app.module.ts) and the migration CLI (data-source.ts) so the two can never point at different databases.
 *
 * In order, the first that is set wins:
 *   1. DB_HOST (+ DB_PORT, DB_USERNAME, DB_PASSWORD, DB_DATABASE): what docker-compose and a hand-written .env use.
 *   2. DATABASE_URL or MYSQL_URL: one connection string, mysql://user:password@host:port/database. Railway's MySQL
 *      service exposes MYSQL_URL; reference it from the backend service as DATABASE_URL=${{MySQL.MYSQL_URL}}.
 *   3. MYSQLHOST (+ MYSQLPORT, MYSQLUSER, MYSQLPASSWORD, MYSQLDATABASE): Railway's separate variables.
 *   4. Local development defaults.
 */
export interface DatabaseConnection {
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
}

type Env = Record<string, string | undefined>;

const set = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);

export function databaseConnection(env: Env = process.env): DatabaseConnection {
  if (set(env.DB_HOST)) {
    return {
      host: env.DB_HOST!.trim(),
      port: Number(env.DB_PORT) || 3306,
      username: env.DB_USERNAME ?? 'saas_user',
      password: env.DB_PASSWORD ?? 'saas_pass',
      database: env.DB_DATABASE ?? 'saas_crm',
    };
  }
  const url = set(env.DATABASE_URL) ?? set(env.MYSQL_URL);
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('DATABASE_URL / MYSQL_URL is not a valid connection string (expected mysql://user:password@host:port/database)');
    }
    if (!/^mysql2?:$/.test(parsed.protocol)) throw new Error(`DATABASE_URL / MYSQL_URL must be a mysql:// URL, got ${parsed.protocol}//`);
    const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    if (!parsed.hostname || !database) throw new Error('DATABASE_URL / MYSQL_URL needs a host and a database name');
    return {
      host: parsed.hostname,
      port: Number(parsed.port) || 3306,
      username: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database,
    };
  }
  if (set(env.MYSQLHOST)) {
    return {
      host: env.MYSQLHOST!.trim(),
      port: Number(env.MYSQLPORT) || 3306,
      username: env.MYSQLUSER ?? 'root',
      password: env.MYSQLPASSWORD ?? '',
      database: env.MYSQLDATABASE ?? 'railway',
    };
  }
  return { host: 'localhost', port: 3306, username: 'saas_user', password: 'saas_pass', database: 'saas_crm' };
}
