// Types for the Training module (admin, manager and employee screens).
// The store (store.ts) turns the backend's rows into these flat shapes; every id is a string.

/** Role inside the training module (not the same as the site role). */
export type TrainingRole = 'administrator' | 'manager' | 'employee';

export type TrainingContentType = 'pdf' | 'video' | 'live' | 'document' | 'linked_document';

export type TrainingQuestionType = 'multiple_choice' | 'true_false' | 'fill_blank' | 'matching';

export interface TrainingUser {
  id: string;
  name: string;
  email: string;
  role: TrainingRole | string;
  /** Id of the manager this employee reports to. */
  reports_to: string | null;
  status: string;
}

export interface TrainingSpecialty {
  id: string;
  name: string;
  description: string;
  code: string | null;
  revision: number;
  created_at: string | null;
}

export interface TrainingCurriculum {
  id: string;
  name: string;
  description: string;
  field_specialty_id: string | null;
  /** 'required' or 'elective'. */
  type: string;
  code?: string | null;
  revision?: number;
  created_at?: string | null;
}

/** A document from the Documents module that a class links to. */
export interface TrainingLinkedDocument {
  id: string;
  title: string;
  version: string | number;
  updated_at: string;
}

export interface TrainingClass {
  id: string;
  title: string;
  description: string;
  curriculum_id: string | null;
  content_type: TrainingContentType | string;
  training_type: string;
  content_url: string;
  content_name: string;
  live_class_date: string;
  live_class_link: string;
  duration_minutes: number;
  order: number;
  has_quiz: boolean;
  prerequisite_class_id: string | null;
  certificate_validity_months: number | null;
  retraining_interval_months: number | null;
  document_id: string | null;
  created_at: string | null;
  linked_document: TrainingLinkedDocument | null;
}

export interface TrainingQuiz {
  id: string;
  class_id: string | null;
  title: string;
  passing_score: number;
  questions_per_attempt: number | null;
  max_attempts: number | null;
  attempts_used: number;
  total_questions: number;
}

export interface TrainingMatchPair {
  left: string;
  right: string;
}

export interface TrainingQuestion {
  id: string;
  quiz_id: string | null;
  question_type: TrainingQuestionType | string;
  question: string;
  options: string[];
  correct_index: number;
  acceptable_answers: string[];
  match_pairs: TrainingMatchPair[];
  match_options: string[];
  time_limit_seconds: number | null;
}

/** A question as it is sent when it is created (no id yet). */
export type TrainingNewQuestion = Pick<TrainingQuestion, 'question_type' | 'question' | 'options' | 'correct_index' | 'acceptable_answers' | 'match_pairs'>;

export interface TrainingAssignment {
  id: string;
  employee_id: string | null;
  manager_id: string | null;
  curriculum_id: string | null;
  /** 'required' or 'elective'. */
  assignment_type: string;
  assigned_by_id: string | null;
  due_date: string;
  extensions_used: number;
  created_at: string;
}

export interface TrainingCertificate {
  validation_id: string;
  issued_date: string;
  expiry_date: string;
}

export interface TrainingClassProgress {
  id: string;
  employee_id: string | null;
  class_id: string | null;
  status: string;
  progress_percent: number;
  completed_date: string;
  quiz_score: number | null;
  quiz_passed: boolean;
  rating: number | null;
  certificate: TrainingCertificate | null;
}

/** An attempt recorded in this browser session, only to count attempts. */
export interface TrainingQuizAttempt {
  id: string;
  employee_id: string | null;
  quiz_id: string | null;
  class_id: string | null;
}

/** Everything the training screens read; filled by store.ts for the logged-in role. */
export interface TrainingState {
  users: TrainingUser[];
  fieldSpecialties: TrainingSpecialty[];
  curriculums: TrainingCurriculum[];
  classes: TrainingClass[];
  quizzes: TrainingQuiz[];
  quizQuestions: TrainingQuestion[];
  quizAttempts: TrainingQuizAttempt[];
  assignments: TrainingAssignment[];
  classProgress: TrainingClassProgress[];
}

/** 'assigned' | 'in_progress' | 'overdue' | 'completed' */
export type AssignmentStatus = 'assigned' | 'in_progress' | 'overdue' | 'completed';

/** The result of submitting a quiz (what store.submitQuiz returns). */
export interface TrainingQuizResult {
  attempt: { score: number; passed: boolean };
  /** Per question: whether the answer was right (fields beyond `id` depend on the question). */
  results: Array<{ id: string | null; [field: string]: unknown }>;
  correct: number;
  total: number;
  required: number;
  passingScore: number;
}

/** The menu icon name of a Material Symbols icon, e.g. 'inbox'. */
export type MaterialIconName = string;
