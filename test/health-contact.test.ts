import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { NextApiRequest, NextApiResponse } from "next";

import { healthGet, healthPost } from "../src/lib/contact-health";
import { MAIL_SECRET_ENV } from "../src/lib/mail-service";
import handler from "../src/pages/api/health/contact";

/**
 * LAC-10161. lacymorrow.com/api/health/contact was a 404, so Lifeboard's per-site row could not
 * see a site that lost its MAIL_SECRET. These pin the same checks hitchhikersgalaxy.guide runs.
 */

const env = { [MAIL_SECRET_ENV]: "s3cret", MAIL_SERVICE_URL: "https://mail.test" };
const reply = (status: number, body: unknown) =>
	(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

const fakeRes = () => {
	const out = { status: 0, body: undefined as unknown, headers: {} as Record<string, string> };
	const res = {
		status(code: number) {
			out.status = code;
			return res;
		},
		json(body: unknown) {
			out.body = body;
			return res;
		},
		setHeader(k: string, v: string) {
			out.headers[k] = v;
			return res;
		},
	};
	return { res: res as unknown as NextApiResponse, out };
};
const fakeReq = (method: string, token?: string) =>
	({ method, headers: token ? { "x-healthcheck-token": token } : {}, query: {} }) as unknown as NextApiRequest;

const saved = { ...process.env };
const realFetch = globalThis.fetch;
beforeEach(() => {
	delete process.env.HEALTHCHECK_TOKEN;
	Object.assign(process.env, env);
});
afterEach(() => {
	process.env = { ...saved };
	globalThis.fetch = realFetch;
});

test("GET 200 names site, secret and service when all are healthy", async () => {
	const r = await healthGet(env, reply(200, { ok: true }));
	assert.equal(r.status, 200);
	const checks = r.body.checks as { name: string; ok: boolean; detail: string }[];
	assert.deepEqual(
		checks.map((c) => c.name),
		["site_id", "mail_secret", "mail_service"]
	);
	assert.equal(checks[0].detail, "lacymorrow.com");
});

test("GET 503 when the secret is missing", async () => {
	const r = await healthGet({ MAIL_SERVICE_URL: "https://mail.test" }, reply(200, {}));
	assert.equal(r.status, 503);
	assert.match(JSON.stringify(r.body), /MAIL_SECRET_LACYMORROW_COM not set/);
});

test("GET 503 when the service is down or unreachable", async () => {
	assert.equal((await healthGet(env, reply(500, {}))).status, 503);
	const throws = (async () => {
		throw new Error("ENOTFOUND");
	}) as unknown as typeof fetch;
	assert.match(JSON.stringify((await healthGet(env, throws)).body), /unreachable: ENOTFOUND/);
});

test("POST asserts all three guard verdicts", async () => {
	const verdicts: Record<string, string> = { allow: "allow" };
	const spy = (async (_u: string, init: RequestInit) => {
		const p = JSON.parse(init.body as string);
		assert.equal(p.dryRun, true);
		assert.equal(p.site, "lacymorrow.com");
		const v = p.honeypot ? "honeypot" : /[a-z]/i.test(p.message) ? verdicts.allow : "no_letters";
		return new Response(JSON.stringify({ verdict: v }), { status: 200 });
	}) as unknown as typeof fetch;
	assert.equal((await healthPost(env, spy)).status, 200);
	verdicts.allow = "link_spam"; // an over-blocking guard must fail the probe
	assert.equal((await healthPost(env, spy)).status, 503);
});

test("POST reports a wrong secret", async () => {
	const r = await healthPost(env, reply(401, { error: "bad secret" }));
	assert.equal(r.status, 503);
	assert.match(JSON.stringify(r.body), /HTTP 401: bad secret/);
});

test("handler: GET open without a token, 401 with a wrong one once set", async () => {
	globalThis.fetch = reply(200, { ok: true });
	let { res, out } = fakeRes();
	await handler(fakeReq("GET"), res);
	assert.equal(out.status, 200);
	assert.equal(out.headers["Cache-Control"], "no-store, max-age=0");

	process.env.HEALTHCHECK_TOKEN = "tok";
	({ res, out } = fakeRes());
	await handler(fakeReq("GET", "nope"), res);
	assert.equal(out.status, 401);
	({ res, out } = fakeRes());
	await handler(fakeReq("GET", "tok"), res);
	assert.equal(out.status, 200);
});

test("handler: POST is never open without a configured token", async () => {
	const { res, out } = fakeRes();
	await handler(fakeReq("POST"), res);
	assert.equal(out.status, 401);
});

test("handler: other methods 405", async () => {
	const { res, out } = fakeRes();
	await handler(fakeReq("PUT"), res);
	assert.equal(out.status, 405);
});
