// The reviewers / approvers configured for this template or document, as the old editor resolved them
// (EditorCore.resolvedApproversList): one entry per person, whatever shape the page passes them in.
import type { EditorApprover, EditorApproverSources } from './editorTypes';

export const resolveApprovers = (props: EditorApproverSources = {}, initialContent: EditorApproverSources = {}): EditorApprover[] => {
  const raw =
    props.workflowApprovers ||
    props.approvers ||
    props.templateApprovers ||
    props.template_approvers ||
    initialContent.approvers ||
    initialContent.template_approvers ||
    (props.document && props.document.approvers) ||
    (props.template && props.template.template_approvers);

  const fromObject = (o: { reviewers?: unknown; approvers?: unknown }): EditorApprover[] => [...(Array.isArray(o.reviewers) ? o.reviewers : []), ...(Array.isArray(o.approvers) ? o.approvers : [])];
  let list: EditorApprover[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === 'object') list = fromObject(raw);
  else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
      else if (parsed && typeof parsed === 'object') list = fromObject(parsed);
    } catch (e) {
      // not JSON: no approvers
    }
  }

  const seen = new Set();
  const unique: EditorApprover[] = [];
  list.forEach((person) => {
    if (!person) return;
    if (!(person.email || person.name || person.userName || person.first_name)) return; // department rules, not people
    const key = String(person.userId || person.id || person.email || '').trim().toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      unique.push({
        ...person,
        name: person.name || (person.first_name ? `${person.first_name} ${person.last_name || ''}`.trim() : person.email),
        email: person.email || '',
        department: person.department || person.selectedDepartment || 'Engineering',
        role: person.role || 'Reviewer',
        stage: person.stage || 1,
        status: person.status || 'Configured'
      });
    }
  });
  return unique;
};

export default resolveApprovers;
