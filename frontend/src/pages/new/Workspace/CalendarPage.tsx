import React from 'react';
import MainLayout from '../../../components/new/tailwind/MainLayout';
import GanttHome from '../../../gantt/pages/GanttHome';

// Calendar page: hosts the Base44 Gantt / Calendar / Workload UI (frontend/src/gantt),
// wired to this app's backend through gantt/ganttClient.js.
export default function CalendarPage() {
  return (
    <MainLayout showSearch={false} fullWidth hideTopbar>
      <GanttHome />
    </MainLayout>
  );
}
