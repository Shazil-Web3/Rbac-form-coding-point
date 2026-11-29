import React from 'react';

interface EmptyStateProps {
  title?: string;
  description?: string;
  searchActive?: boolean;
  searchVal?: string;
  activeTab?: string;
  onClearSearch?: () => void;
}

export default function EmptyState({ title, description, searchActive, searchVal, activeTab, onClearSearch }: EmptyStateProps) {
  const displayTitle = title || (searchActive ? `No results found for "${searchVal || ''}"` : `No items in ${activeTab || 'this section'}`);
  const displayDesc = description || (searchActive
    ? `We couldn't find anything matching your search in "${activeTab || 'the active tab'}". Try searching with a different keyword or clear your search.`
    : `There are currently no records available in this section.`);

  return (
    <div className="text-center py-12 px-4 sm:px-6 lg:px-8 border-2 border-dashed border-outline-variant/60 rounded-xl bg-surface-container-low/40">
      <span className="material-symbols-outlined mx-auto text-on-surface-variant/40 text-[40px] block mb-2">
        {searchActive ? 'search_off' : 'folder_open'}
      </span>
      <h3 className="mt-2 text-sm font-bold text-on-surface">{displayTitle}</h3>
      <p className="mt-1 text-xs text-on-surface-variant max-w-sm mx-auto">{displayDesc}</p>
      {searchActive && onClearSearch && (
        <button
          onClick={onClearSearch}
          className="mt-4 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-lg text-xs font-semibold shadow-sm transition-all"
        >
          Clear Search
        </button>
      )}
    </div>
  );
}


