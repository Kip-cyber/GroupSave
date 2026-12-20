/**
 * Safaricom M-Pesa Daraja API provider adapter.
 * - Uses fixed official Safaricom HTTPS base URLs only (no user-supplied hosts).
 * - Credentials stay strictly server-side in process.env.
 * - M-Pesa PINs are NEVER requested, transmitted to, or stored by GroupSave.
 */

export type DestinationAccountType = 'daraja_paybill' | 'daraja_till' | 'bank' | 'licensed_psp';

export interface DarajaStatus {
  environment: 'sandbox' | 'production';
  configured: boolean;
  hasConsumerKey: boolean;
  hasConsumerSecret: boolean;
  hasShortcode: boolean;
  hasPasskey: boolean;
  hasCallbackUrl: boolean;
}

export interface StkCallbackItem {
  Name: string;
  Value?: string | number;
}

export interface ParsedDarajaCallback {
  merchantRequestId: string;
  checkoutRequestId: string;
  resultCode: number;
  resultDesc: string;
  amountCents?: number;
  mpesaReceiptNumber?: string;
  transactionDate?: string;
  phoneE164?: string;
}

export interface StkPushRequestInput {
  amountKesInteger: number;
  phoneE164: string;
  accountReference: string;
  transactionDesc: string;
  transactionType?: 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline';
}

export interface StkPushResponse {
  MerchantRequestID: string;
  CheckoutRequestID: string;
  ResponseCode: string;
  ResponseDescription: string;
  CustomerMessage?: string;
}

export interface StkQueryResponse {
  ResponseCode: string;
  ResponseDescription: string;
  MerchantRequestID?: string;
  CheckoutRequestID?: string;
  ResultCode?: string | number;
  ResultDesc?: string;
}

let cachedToken: { token: string; expiresAt: number; env: string } | null = null;

function getDarajaBaseUrl(): string {
  return process.env['DARAJA_ENV'] === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';
}

export function getDarajaConfigStatus(): DarajaStatus {
  const env = process.env['DARAJA_ENV'] === 'production' ? 'production' : 'sandbox';
  const hasConsumerKey = Boolean(process.env['DARAJA_CONSUMER_KEY']);
  const hasConsumerSecret = Boolean(process.env['DARAJA_CONSUMER_SECRET']);
  const hasShortcode = Boolean(process.env['DARAJA_SHORTCODE']);
  const hasPasskey = Boolean(process.env['DARAJA_PASSKEY']);
  const hasCallbackUrl = Boolean(process.env['DARAJA_CALLBACK_URL']);

  return {
    environment: env,
    configured: hasConsumerKey && hasConsumerSecret && hasShortcode && hasPasskey && hasCallbackUrl,
    hasConsumerKey,
    hasConsumerSecret,
    hasShortcode,
    hasPasskey,
    hasCallbackUrl,
  };
}

function getDarajaTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    String(date.getUTCFullYear()) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds())
  );
}

export function generateStkPassword(shortcode: string, passkey: string, timestamp: string): string {
  return Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');
}

export async function getDarajaAccessToken(): Promise<string> {
  const status = getDarajaConfigStatus();
  if (!status.hasConsumerKey || !status.hasConsumerSecret) {
    throw new Error('Daraja consumer key and secret are not configured on the server.');
  }

  if (cachedToken && cachedToken.env === status.environment && Date.now() < cachedToken.expiresAt) {
    return cachedToken.token;
  }

  const consumerKey = process.env['DARAJA_CONSUMER_KEY']!;
  const consumerSecret = process.env['DARAJA_CONSUMER_SECRET']!;
  const authHeader = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');

  const response = await fetch(
    `${getDarajaBaseUrl()}/oauth/v1/generate?grant_type=client_credentials`,
    {
      method: 'GET',
      headers: { Authorization: `Basic ${authHeader}` },
      signal: AbortSignal.timeout(15_000),
    },
  );

  if (!response.ok) {
    throw new Error('Could not authenticate with Safaricom Daraja API.');
  }

  const json = (await response.json()) as { access_token?: string; expires_in?: string };
  if (!json.access_token) {
    throw new Error('Daraja OAuth response did not include an access token.');
  }

  const ttlSeconds = Number(json.expires_in ?? 3599);
  cachedToken = {
    token: json.access_token,
    env: status.environment,
    expiresAt: Date.now() + Math.max(60, ttlSeconds - 120) * 1000,
  };
  return cachedToken.token;
}

export async function initiateDarajaStkPush(input: StkPushRequestInput): Promise<StkPushResponse> {
  const status = getDarajaConfigStatus();
  if (!status.configured) {
    throw new Error('Daraja Sandbox credentials are not configured on the server.');
  }

  const shortcode = process.env['DARAJA_SHORTCODE']!;
  const passkey = process.env['DARAJA_PASSKEY']!;
  const callbackUrl = process.env['DARAJA_CALLBACK_URL']!;
  const timestamp = getDarajaTimestamp();
  const password = generateStkPassword(shortcode, passkey, timestamp);
  const accessToken = await getDarajaAccessToken();

  const body = {
    BusinessShortCode: shortcode,
    Password: password,
    Timestamp: timestamp,
    TransactionType: input.transactionType ?? 'CustomerPayBillOnline',
    Amount: Math.max(1, Math.round(input.amountKesInteger)),
    PartyA: input.phoneE164,
    PartyB: shortcode,
    PhoneNumber: input.phoneE164,
    CallBackURL: callbackUrl,
    AccountReference: input.accountReference.slice(0, 12),
    TransactionDesc: input.transactionDesc.slice(0, 13),
  };

  const response = await fetch(`${getDarajaBaseUrl()}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });

  const json = (await response.json()) as Partial<StkPushResponse> & { errorMessage?: string };
  if (!response.ok || json.ResponseCode !== '0' || !json.CheckoutRequestID) {
    throw new Error(json.errorMessage || json.ResponseDescription || 'Daraja rejected the STK Push request.');
  }

  return json as StkPushResponse;
}

export async function queryDarajaStkStatus(checkoutRequestId: string): Promise<StkQueryResponse> {
  const status = getDarajaConfigStatus();
  if (!status.configured) {
    throw new Error('Daraja Sandbox credentials are not configured on the server.');
  }

  const shortcode = process.env['DARAJA_SHORTCODE']!;
  const passkey = process.env['DARAJA_PASSKEY']!;
  const timestamp = getDarajaTimestamp();
  const password = generateStkPassword(shortcode, passkey, timestamp);
  const accessToken = await getDarajaAccessToken();

  const response = await fetch(`${getDarajaBaseUrl()}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const json = (await response.json()) as StkQueryResponse;
  if (!response.ok) {
    throw new Error(json.ResponseDescription || 'Could not query Daraja transaction status.');
  }
  return json;
}

/**
 * Validates and extracts Safaricom Daraja STK Push callback payload fields.
 */
export function parseStkCallbackPayload(body: unknown): ParsedDarajaCallback | null {
  if (!body || typeof body !== 'object') return null;
  const stk = (body as { Body?: { stkCallback?: Record<string, unknown> } }).Body?.stkCallback;
  if (!stk || typeof stk !== 'object') return null;

  const merchantRequestId = typeof stk['MerchantRequestID'] === 'string' ? stk['MerchantRequestID'] : '';
  const checkoutRequestId = typeof stk['CheckoutRequestID'] === 'string' ? stk['CheckoutRequestID'] : '';
  const resultCode = typeof stk['ResultCode'] === 'number' ? stk['ResultCode'] : Number.NaN;
  const resultDesc = typeof stk['ResultDesc'] === 'string' ? stk['ResultDesc'] : '';

  if (!checkoutRequestId || Number.isNaN(resultCode)) {
    return null;
  }

  const parsed: ParsedDarajaCallback = {
    merchantRequestId,
    checkoutRequestId,
    resultCode,
    resultDesc,
  };

  if (resultCode === 0) {
    const items = (stk['CallbackMetadata'] as { Item?: StkCallbackItem[] } | undefined)?.Item;
    if (Array.isArray(items)) {
      for (const item of items) {
        if (item.Name === 'Amount' && typeof item.Value === 'number') {
          parsed.amountCents = Math.round(item.Value * 100);
        } else if (item.Name === 'MpesaReceiptNumber' && item.Value !== undefined) {
          parsed.mpesaReceiptNumber = String(item.Value);
        } else if (item.Name === 'TransactionDate' && item.Value !== undefined) {
          parsed.transactionDate = String(item.Value);
        } else if (item.Name === 'PhoneNumber' && item.Value !== undefined) {
          parsed.phoneE164 = String(item.Value);
        }
      }
    }
  }

  return parsed;
}
