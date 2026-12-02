import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

function key() {
	const k = process.env.ENCRYPTION_KEY;
	if (!k || k.length < 32) throw new Error('ENCRYPTION_KEY is not configured (32+ characters, npm run keys)');
	return createHash('sha256').update(k).digest();
}

export function encrypt(text: string): string {
	const iv = randomBytes(12);
	const c = createCipheriv('aes-256-gcm', key(), iv);
	const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
	return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
}

export function decrypt(blob: string): string {
	const [, iv, tag, data] = blob.split(':');
	const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
	d.setAuthTag(Buffer.from(tag, 'base64'));
	return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}
