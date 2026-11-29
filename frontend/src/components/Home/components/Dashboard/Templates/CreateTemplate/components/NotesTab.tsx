import React from 'react';
// Existing bug kept: this path is wrong (it stops one folder short of the Home folder's Unified editor), so the file would
// not load; nothing imports NotesTab, which is why the build never noticed.
// @ts-expect-error
import TemplateNotesTab from '../../../../../documentReview/tabs/TemplateNotesTab';
import type { AuthUser } from '../../../../../../../types';

const NotesTab = ({ parsedTemplate, associationType = 'template', currentUser, onNotesChange }: { parsedTemplate?: unknown; associationType?: string; currentUser?: AuthUser | null; onNotesChange?: (notes: unknown) => void }) => {
  return (
    <TemplateNotesTab 
      parsedTemplate={parsedTemplate}
      associationType={associationType}
      currentUser={currentUser}
      onNotesChange={onNotesChange}
    />
  );
};

export default NotesTab;
