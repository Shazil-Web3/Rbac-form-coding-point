import React from 'react';
import TipTapEditor from './TipTapEditor';
import type { TipTapEditorProps } from './TipTapEditor';

// The editor used by the create / edit screens: TipTap. (Kept as a separate component so the screens
// that import it did not have to change when the old editor was removed.)
const EditorSwitch = (props: TipTapEditorProps) => <TipTapEditor {...props} />;

export default EditorSwitch;
