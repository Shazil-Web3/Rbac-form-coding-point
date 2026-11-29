/**
 * @file PinnedSection.jsx
 * @description Pinned items section delegating rendering to DashboardTable and DashboardCardGrid to match active tab schemas
 * @dependencies react, DashboardTable, DashboardCardGrid
 * @author Codegen
 */

import React from 'react';
import DashboardTable from './DashboardTable';
import DashboardCardGrid from './DashboardCardGrid';
import type { DashboardListProps } from '../hubTypes';
import type { DashboardViewMode } from '../../../../components/new/tailwind/ViewToggle';

interface PinnedSectionProps extends DashboardListProps {
  viewMode: DashboardViewMode;
}

export default function PinnedSection({
  items,
  viewMode,
  activeTab,
  ...sharedProps
}: PinnedSectionProps) {
  if (!items || items.length === 0) return null;

  return (
    <div className="mb-8 select-none">
      <div className="flex items-center gap-2 mb-4">
        <span className="material-symbols-outlined text-blue-700" style={{ fontSize: '20px' }}>keep</span>
        <h3 className="font-title-lg text-title-lg font-bold text-on-surface">Pinned Files</h3>
      </div>
      
      {viewMode === 'blocks' ? (
        <DashboardCardGrid items={items} activeTab={activeTab} {...sharedProps} />
      ) : (
        <DashboardTable items={items} activeTab={activeTab} {...sharedProps} />
      )}
      
      <div className="h-[8px] w-full bg-blue-700 rounded-xl my-6" />
    </div>
  );
}

