import { randomBytes } from 'node:crypto';
console.log(`JWT_SECRET=${randomBytes(32).toString('hex')}`);
console.log(`ENCRYPTION_KEY=${randomBytes(32).toString('hex')}`);
