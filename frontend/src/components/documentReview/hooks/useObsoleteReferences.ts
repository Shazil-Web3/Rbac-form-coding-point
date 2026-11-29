/**
 * @file useObsoleteReferences.js
 * @description Hook to detect whether any referenced document has become obsolete (archived)
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { checkObsoleteReferences } from '../../../api/references';
import { asApiError } from '../../../utils/apiError';

/** A referenced document that has been archived since it was referenced. */
export interface ObsoleteReferenceDoc {
  id: string;
  title?: string;
  version?: string | number;
  [field: string]: unknown;
}

interface UseObsoleteReferencesArgs {
  sourceType?: 'document' | 'template';
  sourceId?: string | number | null;
  content?: unknown;
  elements?: unknown;
}

export function useObsoleteReferences({ sourceType = 'document', sourceId = null, content = null, elements = null }: UseObsoleteReferencesArgs) {
  const [obsoleteDocs, setObsoleteDocs] = useState<ObsoleteReferenceDoc[]>([]);
  const [hasObsolete, setHasObsolete] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const check = useCallback(async () => {
    try {
      setIsChecking(true);
      const res = await checkObsoleteReferences({
        sourceType,
        sourceId: sourceId as string | undefined,
        content: (typeof content === 'object' ? JSON.stringify(content) : content) as string | undefined,
        elements: elements as object | undefined
      });

      if (res?.success) {
        setHasObsolete(!!res.hasObsolete);
        setObsoleteDocs((res.obsoleteDocuments || []) as ObsoleteReferenceDoc[]);
      }
    } catch (err) {
      console.warn('Notice checking obsolete references:', asApiError(err).message);
    } finally {
      setIsChecking(false);
    }
  }, [sourceType, sourceId, content, elements]);

  useEffect(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    // Debounce checking to avoid excessive calls during active typing
    timeoutRef.current = setTimeout(() => {
      check();
    }, 400);

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, [check]);

  return {
    obsoleteDocs,
    hasObsolete,
    isChecking,
    recheck: check
  };
}
