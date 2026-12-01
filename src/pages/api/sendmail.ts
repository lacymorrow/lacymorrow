import { NextApiRequest, NextApiResponse } from 'next';
import sendEmail from '@/lib/resend';
import { isSentinel, spamReason, verifyTurnstile } from '@/lib/spam-filter';

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
	if (req.method === 'POST') {
		try {
			const body = req.body || {};
			const reason = spamReason(body);
			if (reason) {
				console.log('contact spam dropped:', reason);
				return res.status(200).json({ ok: true, message: 'Your message was sent, thanks for reaching out  🚀' });
			}
			const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0];
			if (!isSentinel(body.email) && !(await verifyTurnstile(body.turnstileToken, ip))) {
				return res.status(400).json({ message: 'Security check failed. Please reload and try again.' });
			}
			const { website, turnstileToken, ...clean } = body;
			await sendEmail(clean);
			return res
				.status(200)
				.json({ ok: true, message: 'Your message was sent, thanks for reaching out  🚀' });
		} catch (error: any) {
			console.log(error);
			return res.status(500).json({ message: error.message || 'Message failed to send.' });
		}
	}

	return res.status(404).json({ message: '404 Not Found' });
};

export default handler;
