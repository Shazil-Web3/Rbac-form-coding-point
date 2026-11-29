// [start, end] of every page in px from the top of the editor element: a page is a sheet of the page layout.
export const getPageRanges = (pm: HTMLElement): Array<[number, number]> => {
  const rect = pm.getBoundingClientRect();
  return Array.from(pm.querySelectorAll(':scope > .tt-page-sheet')).map((sheet) => {
    const r = sheet.getBoundingClientRect();
    return [r.top - rect.top, r.bottom - rect.top] as [number, number];
  });
};

export default getPageRanges;
