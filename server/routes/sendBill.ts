import { Router, type Request, type Response } from 'express';
import {
  assertPublicWebhookHost,
  validateSendBillRequest,
} from '../services/sendBillUtils.ts';

export const sendBillRouter = Router();

const WEBHOOK_TIMEOUT_MS = 6000;

sendBillRouter.post('/send-bill', async (req: Request, res: Response) => {
  try {
    const validated = validateSendBillRequest(req.body);
    if (!validated.valid) {
      res.status(400).json({
        ok: false,
        statusCode: 400,
        message: validated.message,
      });
      return;
    }

    const {
      webhookUrl,
      webhookApiKey,
      mobile,
      invoiceId,
      shopName,
      grandTotal,
      formattedBill,
      invoice,
      pdfUrl,
      pdfBase64,
      pdfFilename,
    } = validated.data;

    const parsedUrl = new URL(webhookUrl);
    const dnsCheck = await assertPublicWebhookHost(parsedUrl.hostname);
    if (!dnsCheck.valid) {
      res.status(400).json({
        ok: false,
        statusCode: 400,
        message: dnsCheck.message,
      });
      return;
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'MallScan-POS/1.0',
    };
    if (webhookApiKey) {
      headers.Authorization = `Bearer ${webhookApiKey}`;
    }

    const forwardBody: Record<string, unknown> = {
      to: `+91${mobile}`,
      mobile,
      invoiceId,
      shopName,
      grandTotal,
      message: formattedBill,
      invoice,
    };
    if (pdfUrl) {
      forwardBody.pdfUrl = pdfUrl;
    }
    if (pdfBase64) {
      forwardBody.pdfBase64 = pdfBase64;
    }
    if (pdfFilename) {
      forwardBody.pdfFilename = pdfFilename;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);

    try {
      const upstreamResponse = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(forwardBody),
        redirect: 'error',
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (upstreamResponse.ok) {
        res.status(200).json({
          ok: true,
          statusCode: upstreamResponse.status,
          message: `Webhook delivered bill ${invoiceId} (HTTP ${upstreamResponse.status}).`,
        });
        return;
      }

      res.status(200).json({
        ok: false,
        statusCode: upstreamResponse.status,
        message: `Webhook provider rejected request (HTTP ${upstreamResponse.status}).`,
      });
    } catch (fetchError) {
      clearTimeout(timeoutId);
      const isTimeout =
        fetchError instanceof Error && fetchError.name === 'AbortError';
      res.status(200).json({
        ok: false,
        statusCode: isTimeout ? 504 : 502,
        message: isTimeout
          ? 'Webhook timed out after 6 seconds. Use instant WhatsApp or SMS fallback.'
          : 'Could not reach webhook endpoint. Check URL or use WhatsApp/SMS fallback.',
      });
    }
  } catch {
    res.status(500).json({
      ok: false,
      statusCode: 500,
      message: 'Unexpected error dispatching bill webhook.',
    });
  }
});
