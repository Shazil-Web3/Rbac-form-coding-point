import React from 'react';
import TipTapEditor from './TipTapEditor';
import type { TipTapEditorProps } from './TipTapEditor';

// The editor used by the review / approval / preview pages: TipTap in preview mode.
const PreviewSwitch = (props: TipTapEditorProps) => <TipTapEditor {...props} mode="preview" />;

export default PreviewSwitch;
