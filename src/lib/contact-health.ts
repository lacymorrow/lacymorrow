import { MAIL_SECRET_ENV, MAIL_SERVICE_SITE_ID, MAIL_SERVICE_TIMEOUT_MS } from "./mail-service";

/**
 * Contact-form health check (LAC-10161; same checks as hitchhikersgalaxy.guide, LAC-9922).
 *
 * The form sends through mail.lacy.sh, so what can take it down is a missing MAIL_SECRET or the
 * service being unreachable. GET checks both without sending email. POST asks the service for its
 * guard verdicts with `dryRun`, which also proves the secret is the right one (a wrong secret is
 * a 401 there). Lifeboard's probeForm calls this every 30 minutes; fleet-health reads its verdict.
 *
 * Kept free of Next types so the pages handler is a thin adapter and this is testable directly.
 */

type Env = Record<string, string | undefined>;

export interface HealthCheck {
	name: string;
	ok: boolean;
	detail: string;
}

export interface HealthResult {
	status: number;
	body: Record<string, unknown>;
}

const mailServiceUrl = (env: Env) => env.MAIL_SERVICE_URL ?? "https://mail.lacy.sh";

/** GET is open while HEALTHCHECK_TOKEN is unset; POST never is. */
export const isAuthorized = (
	env: Env,
	provided: string | undefined,
	{ requireToken }: { requireToken: boolean }
): boolean => {
	const expected = env.HEALTHCHECK_TOKEN;
	if (!expected) return !requireToken;
	return provided === expected;
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const checkMailService = async (env: Env, fetchImpl: typeof fetch): Promise<HealthCheck> => {
	try {
		const response = await fetchImpl(`${mailServiceUrl(env)}/api/health`, {
			cache: "no-store",
			signal: AbortSignal.timeout(MAIL_SERVICE_TIMEOUT_MS),
		});
		if (!response.ok) {
			return {
				name: "mail_service",
				ok: false,
				detail: `mail service unhealthy (HTTP ${response.status})`,
			};
		}
		return { name: "mail_service", ok: true, detail: `reachable (${mailServiceUrl(env)})` };
	} catch (error) {
		return { name: "mail_service", ok: false, detail: `mail service unreachable: ${errorText(error)}` };
	}
};

export const healthGet = async (env: Env, fetchImpl: typeof fetch = fetch): Promise<HealthResult> => {
	const secret = env[MAIL_SECRET_ENV];
	const checks: HealthCheck[] = [
		{ name: "site_id", ok: true, detail: MAIL_SERVICE_SITE_ID },
		{ name: "mail_secret", ok: Boolean(secret), detail: secret ? "set" : `${MAIL_SECRET_ENV} not set` },
		await checkMailService(env, fetchImpl),
	];
	const ok = checks.every((check) => check.ok);
	return { status: ok ? 200 : 503, body: { ok, checks } };
};

/** The service's verdict string, or the reason it could not be read. */
const dryRun = async (
	env: Env,
	fetchImpl: typeof fetch,
	payload: Record<string, unknown>
): Promise<string> => {
	const secret = env[MAIL_SECRET_ENV];
	if (!secret) return `${MAIL_SECRET_ENV} not set`;
	try {
		const response = await fetchImpl(`${mailServiceUrl(env)}/api/send`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ site: MAIL_SERVICE_SITE_ID, secret, ...payload }),
			cache: "no-store",
			signal: AbortSignal.timeout(MAIL_SERVICE_TIMEOUT_MS),
		});
		const body = (await response.json().catch(() => null)) as { verdict?: string; error?: string } | null;
		if (!response.ok) return `HTTP ${response.status}: ${body?.error ?? "unknown"}`;
		return body?.verdict ?? "no verdict in response";
	} catch (error) {
		return `request failed: ${errorText(error)}`;
	}
};

export const healthPost = async (env: Env, fetchImpl: typeof fetch = fetch): Promise<HealthResult> => {
	const base = {
		name: "Health Probe",
		email: "probe@example.com",
		timeOnPageMs: 60_000,
		ip: "203.0.113.1", // RFC 5737 documentation range, never a visitor.
		dryRun: true as const,
	};
	const enquiry = "Do you build marketing sites for small law firms?";
	const cases = [
		{ name: "ordinary_enquiry_allowed", expect: "allow", payload: { ...base, message: enquiry } },
		{
			name: "honeypot_dropped",
			expect: "honeypot",
			payload: { ...base, message: enquiry, honeypot: "http://spam.example" },
		},
		{ name: "letterless_body_rejected", expect: "no_letters", payload: { ...base, message: "5115115958" } },
	];

	const checks: HealthCheck[] = [];
	for (const probe of cases) {
		const verdict = await dryRun(env, fetchImpl, probe.payload);
		const ok = verdict === probe.expect;
		checks.push({ name: probe.name, ok, detail: ok ? verdict : `expected ${probe.expect}, got ${verdict}` });
	}
	const ok = checks.every((check) => check.ok);
	return { status: ok ? 200 : 503, body: { ok, site: MAIL_SERVICE_SITE_ID, checks } };
};
