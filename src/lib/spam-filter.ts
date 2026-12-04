export interface ContactPayload {
	name?: string;
	email?: string;
	message?: string;
	website?: string; // honeypot
	turnstileToken?: string;
	[key: string]: unknown;
}

const BOT_NAME = /^[A-Z][a-z]+[A-Z][a-z]{2,4}$/;
const URL_RE = /https?:\/\/|www\./gi;

// RFC 2606 reserved domains: form-test sentinel senders.
export function isSentinel(email?: string) {
	return /@(test|example)\.com$/i.test((email || '').trim());
}

export function spamReason(p: ContactPayload): string | null {
	if (p.website) return 'honeypot';
	const name = (p.name || '').trim();
	if (name && (name.toLowerCase() === 'undefined' || BOT_NAME.test(name))) return 'bot-name';
	const urls = ((p.message as string) || '').match(URL_RE);
	if (urls && urls.length > 1) return 'many-urls';
	return null;
}

export async function verifyTurnstile(token: string | undefined, ip?: string) {
	const secret = process.env.TURNSTILE_SECRET_KEY;
	if (!secret) return true; // not configured: skip
	if (!token) return false;
	const body = new URLSearchParams({ secret, response: token });
	if (ip) body.set('remoteip', ip);
	const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
		method: 'POST',
		body,
	});
	const data = await res.json();
	return Boolean(data.success);
}
