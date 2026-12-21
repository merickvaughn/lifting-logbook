'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { localToday } from '@lifting-logbook/core';
import { fetchFocusBlocks } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

/**
 * The program page's way into the Focus page (#2560). With a block running or queued, the link
 * says it edits them; otherwise, and until the blocks load, it says it sets focus work up. The
 * blocks load here, in the browser, because the list is read for the lifter's own calendar day.
 */
export default function FocusWorkLink() {
  const [hasBlocks, setHasBlocks] = useState(false);

  useEffect(() => {
    let live = true;
    fetchFocusBlocks(localToday())
      .then((blocks) => {
        if (live) setHasBlocks(blocks.some((block) => block.status !== 'ended'));
      })
      // A failed read leaves the setup wording; the link goes to the same page either way.
      .catch((err: unknown) => logClientError('fetchFocusBlocks', err, { on: 'program page' }));
    return () => {
      live = false;
    };
  }, []);

  return <Link href="/programs/focus">{hasBlocks ? 'Edit focus blocks' : 'Set up focus work'}</Link>;
}
