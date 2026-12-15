import type { CreateQuoteRequestInput, CreateQuoteRequestResult } from '@businessplus/shared-types';

import { apiRequest } from '@/lib/api';

/** Posts the cart as a quote request (same as "Submit Quote Request" on the website). */
export function submitQuoteRequest(input: CreateQuoteRequestInput, city: string): Promise<CreateQuoteRequestResult> {
  return apiRequest<CreateQuoteRequestResult>('/api/v1/quote-requests', { method: 'POST', json: input, city });
}
