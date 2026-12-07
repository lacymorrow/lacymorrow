import type { NextApiRequest, NextApiResponse } from "next";

import { clientIp } from "../../lib/client-ip";
import { sendViaMailService } from "../../lib/mail-service";

/**
 * Contact form submission (LAC-9922, LAC-10134).
 *
 * Sending, the content rules, the per-visitor rate limit and the test sentinel live in the shared
 * mail service (mail.lacy.sh). This route collects what only a site server can know (the
 * visitor's IP and the dwell time the browser measured), forwards it, and shows the visitor
 * whatever comes back. A refusal is never reported as a success (LAC-9707).
 */

export const SUCCESS_MESSAGE = "Your message was sent, thanks for reaching out 🚀";

/** Reply-to when the visitor gave a phone number and no usable email. */
export const NOREPLY_EMAIL = "noreply@lacymorrow.com";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
	if (req.method !== "POST") {
		return res.status(405).json({ error: "Method not allowed" });
	}

	const body = req.body && typeof req.body === "object" ? req.body : {};
	const name = text(body.name);
	const email = text(body.email);
	const tel = text(body.tel);
	const message = text(body.message);

	if (!name) {
		return res.status(422).json({ error: "Please provide your name" });
	}
	if (!email && !tel) {
		return res.status(422).json({ error: "Please provide an email or phone number" });
	}
	if (!message) {
		return res.status(422).json({ error: "Please include a message" });
	}

	// The service reply-to's the visitor, so it needs a valid address. Keep whatever contact the
	// visitor gave in the body, where the person reading the mail will see it.
	const hasEmail = EMAIL_PATTERN.test(email);
	const extras = [
		!hasEmail && email ? `Contact info given: ${email}` : "",
		tel ? `Phone: ${tel}` : "",
	].filter(Boolean);

	const rawTimeOnPage = Number(body.timeOnPageMs);

	const result = await sendViaMailService({
		name,
		email: hasEmail ? email : NOREPLY_EMAIL,
		message: extras.length ? [message, "", ...extras].join("\n") : message,
		timeOnPageMs: Number.isFinite(rawTimeOnPage) ? rawTimeOnPage : 0,
		ip: clientIp(req.headers["x-forwarded-for"], req.socket?.remoteAddress),
	});

	if (!result.ok) {
		// Already visitor-safe: mail-service maps by status and logs the raw service text itself.
		return res.status(502).json({ error: result.error });
	}
	return res.status(200).json({ ok: true, message: SUCCESS_MESSAGE });
};

export default handler;
