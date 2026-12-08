import type { NextApiRequest, NextApiResponse } from "next";

import { healthGet, healthPost, isAuthorized } from "../../../lib/contact-health";

/** Contact-form health check (LAC-10161). Logic and rationale: src/lib/contact-health.ts. */
const handler = async (req: NextApiRequest, res: NextApiResponse) => {
	if (req.method !== "GET" && req.method !== "POST") {
		res.setHeader("Allow", "GET, POST");
		return res.status(405).json({ ok: false, error: "Method not allowed" });
	}

	const header = req.headers["x-healthcheck-token"];
	const provided = (Array.isArray(header) ? header[0] : header) ?? (typeof req.query.token === "string" ? req.query.token : undefined);
	if (!isAuthorized(process.env, provided, { requireToken: req.method === "POST" })) {
		return res.status(401).json({ ok: false, error: "Unauthorized" });
	}

	const result = req.method === "GET" ? await healthGet(process.env) : await healthPost(process.env);
	res.setHeader("Cache-Control", "no-store, max-age=0");
	return res.status(result.status).json(result.body);
};

export default handler;
