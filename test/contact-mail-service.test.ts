import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { NextApiRequest, NextApiResponse } from "next";

import {
	GENERIC_FAILURE,
	MAIL_SECRET_ENV,
	MAIL_SERVICE_SITE_ID,
	sendViaMailService,
} from "../src/lib/mail-service";
import handler, { NOREPLY_EMAIL, SUCCESS_MESSAGE } from "../src/pages/api/sendmail";

/**
 * LAC-9922 / LAC-10134. lacymorrow.com sends through mail.lacy.sh. The client authenticates,
 * forwards what only this server knows, and never turns a refusal into a success (LAC-9707).
 */

const submission = {
	name: "Dana Whitfield",
	email: "dana@client.co",
	message: "Do you take freelance work?",
	timeOnPageMs: 9000,
	ip: "203.0.113.50",
};
const env = { [MAIL_SECRET_ENV]: "s3cret", MAIL_SERVICE_URL: "https://mail.test" };

const reply = (status: number, body: unknown) =>
	(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test("site id matches the mail service row", () => {
	assert.equal(MAIL_SERVICE_SITE_ID, "lacymorrow.com");
	assert.equal(MAIL_SECRET_ENV, "MAIL_SECRET_LACYMORROW_COM");
});

test("posts site id, secret and fields with no Origin header", async () => {
	let url: string | undefined;
	let init: RequestInit | undefined;
	const spy = (async (u: string, i: RequestInit) => {
		url = u;
		init = i;
		return new Response(JSON.stringify({ ok: true, id: "em_1" }), { status: 200 });
	}) as unknown as typeof fetch;

	assert.deepEqual(await sendViaMailService(submission, env, spy), { ok: true, id: "em_1" });
	assert.equal(url, "https://mail.test/api/send");
	assert.deepEqual(Object.keys(init?.headers as Record<string, string>), ["Content-Type"]);
	assert.deepEqual(JSON.parse(init?.body as string), {
		site: "lacymorrow.com",
		secret: "s3cret",
		...submission,
	});
	assert.ok(init?.signal instanceof AbortSignal);
});

test("LAC-9707: a refusal is a failure and internal text stays internal", async () => {
	const result = await sendViaMailService(
		submission,
		env,
		reply(502, { ok: false, error: "Resend refused: domain not verified" })
	);
	assert.deepEqual(result, { ok: false, error: GENERIC_FAILURE });
});

test("a 200 that is not ok:true is still a failure", async () => {
	assert.equal((await sendViaMailService(submission, env, reply(200, {}))).ok, false);
});

test("a content rejection tells the visitor what to change", async () => {
	const result = await sendViaMailService(
		submission,
		env,
		reply(422, { ok: false, reason: "link_spam" })
	);
	assert.equal(result.ok, false);
	assert.match((result as { error: string }).error, /links/);
});

test("a missing secret fails instead of pretending to send", async () => {
	let called = false;
	const spy = (async () => {
		called = true;
		return new Response("{}");
	}) as unknown as typeof fetch;
	assert.equal((await sendViaMailService(submission, {}, spy)).ok, false);
	assert.equal(called, false);
});

test("a network failure is a failure", async () => {
	const boom = (async () => {
		throw new Error("ECONNRESET");
	}) as unknown as typeof fetch;
	assert.deepEqual(await sendViaMailService(submission, env, boom), {
		ok: false,
		error: GENERIC_FAILURE,
	});
});

// --- the /api/sendmail route -------------------------------------------------------------

const realFetch = globalThis.fetch;
const savedSecret = process.env[MAIL_SECRET_ENV];
afterEach(() => {
	globalThis.fetch = realFetch;
	if (savedSecret === undefined) delete process.env[MAIL_SECRET_ENV];
	else process.env[MAIL_SECRET_ENV] = savedSecret;
});

const sent: Record<string, unknown>[] = [];
const stubService = (status: number, body: unknown) => {
	sent.length = 0;
	process.env[MAIL_SECRET_ENV] = "s3cret";
	globalThis.fetch = (async (_u: string, init: RequestInit) => {
		sent.push(JSON.parse(init.body as string));
		return new Response(JSON.stringify(body), { status });
	}) as unknown as typeof fetch;
};

const call = async (body: Record<string, unknown>, method = "POST") => {
	const out: { status?: number; json?: Record<string, unknown> } = {};
	const res = {
		status(code: number) {
			out.status = code;
			return this;
		},
		json(payload: Record<string, unknown>) {
			out.json = payload;
			return this;
		},
	} as unknown as NextApiResponse;
	const req = {
		method,
		body,
		headers: { "x-forwarded-for": "198.51.100.7, 10.0.0.1" },
		socket: { remoteAddress: "10.0.0.1" },
	} as unknown as NextApiRequest;
	await handler(req, res);
	return out;
};

test("route forwards visitor IP and dwell time, answers 200 on success", async () => {
	stubService(200, { ok: true, id: "em_1" });
	const out = await call({ name: "Dana", email: "dana@client.co", message: "Hi", timeOnPageMs: 4200 });
	assert.equal(out.status, 200);
	assert.equal(out.json?.message, SUCCESS_MESSAGE);
	assert.equal(sent[0]?.ip, "198.51.100.7");
	assert.equal(sent[0]?.timeOnPageMs, 4200);
});

test("LAC-9707: route reports a service refusal as a failure", async () => {
	stubService(502, { ok: false, error: "Resend refused" });
	const out = await call({ name: "Dana", email: "dana@client.co", message: "Hi" });
	assert.equal(out.status, 502);
	assert.equal(out.json?.error, GENERIC_FAILURE);
});

test("route delivers a phone-only enquiry with the number in the body", async () => {
	stubService(200, { ok: true });
	const out = await call({ name: "Dana", tel: "555-0100", message: "Call me" });
	assert.equal(out.status, 200);
	assert.equal(sent[0]?.email, NOREPLY_EMAIL);
	assert.match(String(sent[0]?.message), /Phone: 555-0100/);
	assert.equal(sent[0]?.timeOnPageMs, 0);
});

test("route rejects missing fields and non-POST before calling the service", async () => {
	stubService(200, { ok: true });
	assert.equal((await call({ email: "a@b.co", message: "Hi" })).status, 422);
	assert.equal((await call({ name: "Dana", message: "Hi" })).status, 422);
	assert.equal((await call({ name: "Dana", email: "a@b.co" })).status, 422);
	assert.equal((await call({}, "GET")).status, 405);
	assert.equal(sent.length, 0);
});
