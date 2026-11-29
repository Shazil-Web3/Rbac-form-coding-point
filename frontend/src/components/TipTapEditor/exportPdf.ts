import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import type { EditorApprover } from './editorTypes';

// Captures the paginated editor and writes one PDF page per editor page. The gaps between the page sheets are cut
// out; the page boundaries come from the sheets' position in the document.
// The old editor's "Document Approvers" sign-off page (same layout), added after the last page.
async function addApproversPage(pdf: jsPDF, { approvers, documentTitle, totalPages }: { approvers: EditorApprover[]; documentTitle?: string; totalPages: number }) {
  const widthPx = 794;
  const heightPx = Math.round(widthPx * (297 / 210));
  const el = document.createElement('div');
  el.className = 'page portrait a4 approvers-signoff-page';
  el.style.cssText = `position: fixed; left: -9999px; top: 0; width: ${widthPx}px; min-height: ${heightPx}px; background-color: #ffffff; color: #1e293b; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; padding: 44px 48px; box-sizing: border-box; z-index: -9999; display: flex; flex-direction: column; justify-content: space-between;`;
  const esc = (v: unknown) => String(v == null ? '' : v).replace(/[&<>"]/g, (c: string) => (({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Record<string, string>)[c]));
  const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  const rows = approvers.map((person) => {
    const isReviewer = String(person.role || '').toLowerCase().includes('review');
    const roleLabel = isReviewer ? 'Reviewer' : 'Approver';
    const roleBg = isReviewer ? '#e6fffa' : '#fef3c7';
    const roleColor = isReviewer ? '#0d9488' : '#b45309';
    const roleBorder = isReviewer ? '#99f6e4' : '#fde68a';
    const dept = person.department || person.selectedDepartment || 'Engineering';
    const stage = person.stage ? `Stage ${person.stage}` : 'Stage 1';
    return `
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-left: 5px solid #52c41a; border-radius: 6px; padding: 14px 18px; margin-bottom: 14px; box-sizing: border-box;">
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px 24px;">
          <div style="font-size: 13px; color: #64748b;">Name: <strong style="color: #0f172a; margin-left: 4px;">${esc(person.name || person.email || 'Participant')}</strong></div>
          <div style="font-size: 13px; color: #64748b;">Email: <span style="color: #334155; margin-left: 4px;">${esc(person.email || '—')}</span></div>
          <div style="font-size: 13px; color: #64748b; display: flex; align-items: center; gap: 6px;">Department:
            <span style="padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; background: #e0f2fe; color: #0284c7; border: 1px solid #bae6fd;">${esc(dept)}</span>
            <span style="padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; background: #f3e8ff; color: #7e22ce; border: 1px solid #e9d5ff;">${esc(stage)}</span>
          </div>
          <div style="font-size: 13px; color: #64748b; display: flex; align-items: center; gap: 6px;">Role:
            <span style="padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; background: ${roleBg}; color: ${roleColor}; border: 1px solid ${roleBorder};">${roleLabel}</span>
          </div>
        </div>
      </div>`;
  }).join('');
  el.innerHTML = `
    <div style="display: flex; flex-direction: column;">
      <div style="margin-bottom: 20px;">
        <div style="display: inline-block; padding: 4px 12px; background: #e0f2fe; color: #0369a1; border-radius: 9999px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 8px;">Document Approvers</div>
        <h1 style="font-size: 22px; font-weight: 800; color: #0f172a; margin: 0 0 6px 0; line-height: 1.3;">${esc(documentTitle || 'Document')}</h1>
        <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: #64748b; padding-bottom: 12px; border-bottom: 2px solid #e2e8f0;">
          <span>Generated on ${date}</span>
          <span><strong>${approvers.length}</strong> Configured Approver${approvers.length === 1 ? '' : 's'}</span>
        </div>
      </div>
      <div style="margin-bottom: 16px;">
        <div style="font-size: 13px; font-weight: 700; color: #1e293b; margin-bottom: 14px;">Configured Approvers (Pre-set from Template)</div>
        ${rows}
      </div>
    </div>
    <div style="display: flex; justify-content: space-between; align-items: center; border-top: 1px solid #e2e8f0; padding-top: 14px; font-size: 11px; color: #94a3b8; margin-top: 24px;">
      <span>ProDoc Enterprise &bull; Official Record</span>
      <span>Page ${totalPages} of ${totalPages}</span>
    </div>`;
  document.body.appendChild(el);
  try {
    const canvas = await html2canvas(el, { scale: 2, useCORS: true, allowTaint: true, logging: false, backgroundColor: '#ffffff' });
    pdf.addPage('a4', 'portrait');
    const w = pdf.internal.pageSize.getWidth();
    const h = pdf.internal.pageSize.getHeight();
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.98), 'JPEG', 0, 0, w, Math.min(h, w / (canvas.width / canvas.height)));
  } finally {
    if (el.parentNode) el.parentNode.removeChild(el);
  }
}

interface ExportPdfOptions {
  orientation?: 'portrait' | 'landscape';
  filename?: string;
  includeApprovers?: boolean;
  approvers?: EditorApprover[];
  documentTitle?: string;
}

export async function exportPageToPdf(pageEl: HTMLElement | null, { orientation = 'portrait', filename = 'document.pdf', includeApprovers = false, approvers = [], documentTitle = '' }: ExportPdfOptions = {}) {
  const pm = pageEl && pageEl.querySelector<HTMLElement>('.ProseMirror');
  if (!pm) throw new Error('Editor page element not found.');

  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch (e) {
      // continue without waiting for fonts
    }
  }

  const rect = pm.getBoundingClientRect();
  // every sheet: top / bottom / left / width in CSS px; a sheet wider than tall is a landscape page (pages can differ)
  const sheets = Array.from(pm.querySelectorAll(':scope > .tt-page-sheet')).map((sheet) => {
    const r = sheet.getBoundingClientRect();
    return { from: r.top - rect.top, to: r.bottom - rect.top, left: r.left - rect.left, width: r.width, landscape: r.width > r.height };
  });

  const canvas = await html2canvas(pm, {
    scale: 2,
    useCORS: true,
    backgroundColor: '#ffffff',
    logging: false
  });
  const k = canvas.height / rect.height;

  const pdf = new jsPDF({ orientation: sheets.length && sheets[0].landscape ? 'landscape' : orientation, unit: 'mm', format: 'a4' });

  sheets.forEach((sheet, i) => {
    const sy = Math.round(sheet.from * k);
    const sx = Math.max(0, Math.round(sheet.left * k));
    const h = Math.min(Math.round((sheet.to - sheet.from) * k), canvas.height - sy);
    const w = Math.min(Math.round(sheet.width * k), canvas.width - sx);
    if (h <= 0 || w <= 0) return;
    const slice = document.createElement('canvas');
    slice.width = w;
    slice.height = h;
    const ctx = slice.getContext('2d');
    ctx!.fillStyle = '#ffffff';
    ctx!.fillRect(0, 0, w, h);
    ctx!.drawImage(canvas, sx, sy, w, h, 0, 0, w, h);
    if (i > 0) pdf.addPage('a4', sheet.landscape ? 'landscape' : 'portrait');
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    pdf.addImage(slice.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, pageW, Math.min(pageH, (h * pageW) / w));
  });

  if (includeApprovers && approvers.length) {
    await addApproversPage(pdf, { approvers, documentTitle, totalPages: sheets.length + 1 });
  }

  pdf.save(filename);
}
