import { createContext, useContext } from 'react';
import type { TrainingRole } from './trainingTypes';

/** The logged-in person as the training screens know them. */
export interface TrainingPersona {
  id: string | undefined;
  name: string;
  email: string;
}

/** What TrainingApp shares with every training screen. */
export interface TrainingContextValue {
  role: TrainingRole;
  persona: TrainingPersona;
}

export const TrainingContext = createContext<TrainingContextValue | null>(null);

export const useTrainingContext = () => {
  const context = useContext(TrainingContext);
  if (!context) throw new Error('useTrainingContext must be used inside TrainingApp');
  return context;
};
