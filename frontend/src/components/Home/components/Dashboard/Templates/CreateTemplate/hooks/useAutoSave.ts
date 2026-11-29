import { useState, useEffect, useRef } from 'react';
import { debounce } from 'lodash';
import type { FormInstance } from 'antd';
import type { TemplateContentData } from '../../templateTypes';

interface UseAutoSaveOptions {
  currentTemplateId?: string | number | null;
  currentDocumentId?: string | number | null;
  /** The antd form; its title field decides whether there is anything worth saving. */
  form?: FormInstance;
  contentData: TemplateContentData | null | undefined;
  /** Called with 'draft', true (auto-save) and the latest content. */
  onSave: (status: string, isAutoSave: boolean, contentData?: TemplateContentData | null) => void;
  titleField?: string;
  delay?: number;
  alwaysSave?: boolean;
}

export const useAutoSave = ({
  currentTemplateId,
  currentDocumentId,
  form,
  contentData,
  onSave,
  titleField = 'name',
  delay = 2000,
  alwaysSave = false // documents ask this hook to run even with an empty title; their own save then waits until a title exists
}: UseAutoSaveOptions) => {
  const savedEntityId = currentDocumentId ?? currentTemplateId;
  const [autoSaveTimer, setAutoSaveTimer] = useState<ReturnType<typeof setTimeout> | null>(null);
  
  // Ref to hold the latest content data to avoid stale closures in debounce
  const contentDataRef = useRef(contentData);
  const savedEntityIdRef = useRef(savedEntityId);
  useEffect(() => {
    contentDataRef.current = contentData;
  }, [contentData]);
  useEffect(() => {
    savedEntityIdRef.current = savedEntityId;
  }, [savedEntityId]);

  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  // Debounced save function (always invoke latest onSave via onSaveRef)
  const debouncedSave = useRef(
    debounce(() => {
      if (alwaysSave || savedEntityIdRef.current || (form && form.getFieldValue(titleField))) {
        onSaveRef.current?.('draft', true, contentDataRef.current);
      }
    }, delay)
  ).current;

  // Cleanup debounce on unmount
  useEffect(() => {
    return () => {
      debouncedSave.cancel();
    };
  }, [debouncedSave]);

  const performAutoSave = () => {
    onSaveRef.current?.('draft', true, contentDataRef.current);
  };

  return { 
    debouncedSave, 
    setAutoSaveTimer, 
    autoSaveTimer,
    performAutoSave 
  };
};
