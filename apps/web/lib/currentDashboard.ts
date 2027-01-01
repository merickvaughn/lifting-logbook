import { cache } from 'react';
import { fetchMacrocycleDashboard } from '@/lib/api';

/**
 * The current macrocycle's dashboard, read once per request (#3395): the signed-in layout's
 * unfinished-workout reminder and the page under it share one read instead of two. Each API
 * client request carries its own abort signal, so Next's fetch memoization doesn't dedupe them.
 */
export const readMacrocycleDashboard = cache((program: string) => fetchMacrocycleDashboard(program));
