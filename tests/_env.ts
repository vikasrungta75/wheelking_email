/** Imported first by every test: points the app at the throw-away test database and away from .env. */
process.env.ENV_FILE = '/nonexistent/.env';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://wk:wk@localhost:5432/wk_test';
process.env.JWT_SECRET = 'test-jwt-secret-0123456789abcdef0123456789abcdef';
process.env.ENCRYPTION_KEY = 'test-enc-key-0123456789abcdef0123456789abcdef';
process.env.AI_PROVIDER = 'offline';
process.env.MAIL_SOURCE = 'test';
process.env.WORKER = 'false';
process.env.MAILBOXES = '';
process.env.ADMIN_EMAIL = '';
export {};
