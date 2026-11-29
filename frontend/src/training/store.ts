import { useSyncExternalStore } from 'react';
import apiClient from '../api/apiClient';
import type {
  TrainingAssignment, TrainingClass, TrainingClassProgress, TrainingCurriculum, TrainingNewQuestion,
  TrainingQuestion, TrainingQuiz, TrainingRole, TrainingSpecialty, TrainingState, TrainingUser,
} from './trainingTypes';
import { asApiError } from '../utils/apiError';

// ---- Rows as the training API sends them (only the fields the normalizers below read) ----

type ApiId = string | number;

interface UserRow {
  id: ApiId;
  first_name?: string | null;
  last_name?: string | null;
  email: string;
  training_role?: string;
  reports_to_id?: ApiId | null;
  status: string;
}

interface SpecialtyRow {
  id: ApiId;
  name: string;
  description?: string | null;
  code?: string | null;
  revision?: number;
  created_at?: string | null;
}

interface CurriculumRow {
  id: ApiId;
  name: string;
  description?: string | null;
  field_specialty_id?: ApiId | null;
  type: string;
  code?: string | null;
  revision?: number;
  created_at?: string | null;
}

interface ClassRow {
  id: ApiId;
  title: string;
  description?: string | null;
  curriculum_id?: ApiId | null;
  content_type?: string;
  training_type?: string;
  content_url?: string;
  content_name?: string;
  live_class_date?: string | null;
  live_class_link?: string;
  duration_minutes?: number;
  display_order?: number;
  has_quiz?: boolean | number;
  prerequisite_class_id?: ApiId | null;
  certificate_validity_months?: number | null;
  retraining_interval_months?: number | null;
  document_id?: string | null;
  created_at?: string | null;
  linked_document?: { document_id: string; title: string; version: string | number; updated_at: string } | null;
  // Progress fields, present when the class is listed inside an assignment.
  status?: string;
  progress_percent?: number;
  completed_date?: string | null;
  quiz_score?: number | null;
  quiz_passed?: boolean | number;
  rating?: number | null;
  validation_id?: string;
  issued_date?: string;
  expiry_date?: string;
}

interface QuizRow {
  id: ApiId;
  class_id: ApiId;
  title: string;
  passing_score: number;
  questions_per_attempt?: number | null;
  max_attempts?: number | null;
  attempts_used?: number;
  total_questions: number;
  questions?: QuestionRow[];
}

interface QuestionRow {
  id: ApiId;
  quiz_id: ApiId;
  question_type: string;
  question: string;
  options?: string[];
  correct_index: number;
  acceptable_answers?: string[];
  match_pairs?: Array<{ left: string; right: string }>;
  match_options?: string[];
  time_limit_seconds?: number | null;
}

interface AssignmentRow {
  id: ApiId;
  employee_id: ApiId;
  manager_id: ApiId;
  curriculum_id: ApiId;
  curriculum_name?: string;
  assignment_type: string;
  assigned_by_id: ApiId;
  due_date: string;
  extensions_used: number;
  created_at: string;
  classes?: ClassRow[];
}

/** One team member with their assignments (GET /api/training/manager/progress). */
interface TeamProgressRow {
  assignments?: AssignmentRow[];
}

/** An elective curriculum with its classes (GET /api/training/electives). */
interface ElectiveRow extends CurriculumRow {
  classes?: ClassRow[];
}

interface MyTrainingResponse {
  required?: AssignmentRow[];
  elective?: AssignmentRow[];
}

export const MAX_EXTENSIONS = 3;
export const EXTENSION_DAYS = 7;

const emptyState = (): TrainingState => ({
  users: [],
  fieldSpecialties: [],
  curriculums: [],
  classes: [],
  quizzes: [],
  quizQuestions: [],
  quizAttempts: [],
  assignments: [],
  classProgress: [],
});

let state = emptyState();
let currentRole: TrainingRole | null = null;
let currentUserId: string | null = null;
const listeners = new Set<() => void>();

const commit = (patch: Partial<TrainingState> | ((prev: TrainingState) => TrainingState)) => {
  state = typeof patch === 'function' ? patch(state) : { ...state, ...patch };
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useTrainingState = () => useSyncExternalStore(subscribe, () => state);

// ==================== Shape normalizers ====================
// The UI (selectors.js + every page) was built against the flat mock shape in
// data/seed.js. These normalizers translate real API rows into that exact shape
// so no page component needs to change.

const dateOnly = (value?: string | null) => (value ? String(value).slice(0, 10) : '');

// Route params (useParams) and persisted ids are always strings; the API returns
// numeric ids, so every id / foreign-key field is normalized to a string here —
// matching the original mock's string-id convention — so `.find(x => x.id === param)`
// comparisons across every page keep working unchanged.
const id = (value?: ApiId | null): string | null => (value === null || value === undefined ? null : String(value));

const toUser = (row: UserRow): TrainingUser => ({
  id: id(row.id)!,
  name: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
  email: row.email,
  role: row.training_role || 'employee',
  reports_to: id(row.reports_to_id),
  status: row.status,
});

const toSpecialty = (row: SpecialtyRow): TrainingSpecialty => ({
  id: id(row.id)!,
  name: row.name,
  description: row.description || '',
  code: row.code || null,
  revision: row.revision ?? 1,
  created_at: row.created_at || null,
});

const toCurriculum = (row: CurriculumRow, fieldSpecialtyId?: ApiId | null): TrainingCurriculum => ({
  id: id(row.id)!,
  name: row.name,
  description: row.description || '',
  field_specialty_id: id(fieldSpecialtyId ?? row.field_specialty_id),
  type: row.type,
  code: row.code || null,
  revision: row.revision ?? 1,
  created_at: row.created_at || null,
});

const toClass = (row: ClassRow): TrainingClass => ({
  id: id(row.id)!,
  title: row.title,
  description: row.description || '',
  curriculum_id: id(row.curriculum_id),
  content_type: row.content_type || 'pdf',
  training_type: row.training_type || '',
  content_url: row.content_url || '',
  content_name: row.content_name || '',
  live_class_date: row.live_class_date ? String(row.live_class_date).slice(0, 16) : '',
  live_class_link: row.live_class_link || '',
  duration_minutes: row.duration_minutes || 0,
  order: row.display_order ?? 0,
  has_quiz: Boolean(row.has_quiz),
  prerequisite_class_id: id(row.prerequisite_class_id),
  certificate_validity_months: row.certificate_validity_months ?? null,
  retraining_interval_months: row.retraining_interval_months ?? null,
  document_id: row.document_id || null,
  created_at: row.created_at || null,
  linked_document: row.linked_document
    ? { id: row.linked_document.document_id, title: row.linked_document.title, version: row.linked_document.version, updated_at: row.linked_document.updated_at }
    : null,
});

const toQuiz = (row: QuizRow): TrainingQuiz => ({
  id: id(row.id)!,
  class_id: id(row.class_id),
  title: row.title,
  passing_score: row.passing_score,
  questions_per_attempt: row.questions_per_attempt ?? null,
  max_attempts: row.max_attempts ?? null,
  attempts_used: row.attempts_used ?? 0,
  total_questions: row.total_questions,
});

const toQuestion = (row: QuestionRow): TrainingQuestion => ({
  id: id(row.id)!,
  quiz_id: id(row.quiz_id),
  question_type: row.question_type,
  question: row.question,
  options: row.options || [],
  correct_index: row.correct_index,
  acceptable_answers: row.acceptable_answers || [],
  match_pairs: row.match_pairs || [],
  match_options: row.match_options || [],
  time_limit_seconds: row.time_limit_seconds ?? null,
});

const toAssignment = (row: AssignmentRow): TrainingAssignment => ({
  id: id(row.id)!,
  employee_id: id(row.employee_id),
  manager_id: id(row.manager_id),
  curriculum_id: id(row.curriculum_id),
  assignment_type: row.assignment_type,
  assigned_by_id: id(row.assigned_by_id),
  due_date: dateOnly(row.due_date),
  extensions_used: row.extensions_used,
  created_at: row.created_at,
});

const toClassProgress = (row: ClassRow, employeeId: ApiId, classId: ApiId): TrainingClassProgress => ({
  id: `${employeeId}-${classId}`,
  employee_id: id(employeeId),
  class_id: id(classId),
  status: row.status!,
  progress_percent: row.progress_percent || 0,
  completed_date: dateOnly(row.completed_date),
  quiz_score: row.quiz_score ?? null,
  quiz_passed: Boolean(row.quiz_passed),
  rating: row.rating ?? null,
  certificate: row.validation_id
    ? { validation_id: row.validation_id, issued_date: row.issued_date!, expiry_date: row.expiry_date! }
    : null,
});

// ==================== Hydration (load real data into the flat shape) ====================

async function hydrateAdministrator() {
  const [{ data: specialties }, { data: users }, { data: assignmentRows }] = await Promise.all([
    apiClient.get<SpecialtyRow[]>('/api/training/specialties'),
    apiClient.get<UserRow[]>('/api/training/users'),
    apiClient.get<AssignmentRow[]>('/api/training/assignments'),
  ]);

  const curriculums: TrainingCurriculum[] = [];
  const classes: TrainingClass[] = [];
  const quizzes: TrainingQuiz[] = [];
  const quizQuestions: TrainingQuestion[] = [];

  for (const specialty of specialties) {
    const { data: curricula } = await apiClient.get<CurriculumRow[]>(`/api/training/specialties/${specialty.id}/curricula`);
    curricula.forEach((entry) => curriculums.push(toCurriculum(entry, specialty.id)));
    for (const curriculum of curricula) {
      const { data: classRows } = await apiClient.get<ClassRow[]>(`/api/training/curricula/${curriculum.id}/classes`);
      classRows.forEach((entry) => classes.push(toClass(entry)));
      for (const classRow of classRows) {
        if (!classRow.has_quiz) continue;
        try {
          const { data: quiz } = await apiClient.get<QuizRow>(`/api/training/classes/${classRow.id}/quiz`);
          quizzes.push(toQuiz(quiz));
          (quiz.questions || []).forEach((question) => quizQuestions.push(toQuestion(question)));
        } catch (error) {
          // No quiz created yet for this class — leave it out.
        }
      }
    }
  }

  const assignments: TrainingAssignment[] = [];
  const classProgress: TrainingClassProgress[] = [];
  assignmentRows.forEach((row) => {
    assignments.push(toAssignment(row));
    (row.classes || []).forEach((entry) => {
      if (entry.status) classProgress.push(toClassProgress(entry, row.employee_id, entry.id));
    });
  });

  commit({
    ...emptyState(),
    users: users.map(toUser),
    fieldSpecialties: specialties.map(toSpecialty),
    curriculums,
    classes,
    quizzes,
    quizQuestions,
    assignments,
    classProgress,
  });
}

async function hydrateManager(managerId: string | null) {
  const [{ data: team }, { data: progress }, { data: specialties }] = await Promise.all([
    apiClient.get<UserRow[]>('/api/training/manager/team'),
    apiClient.get<TeamProgressRow[]>('/api/training/manager/progress'),
    apiClient.get<SpecialtyRow[]>('/api/training/specialties'),
  ]);

  const users = team.map((row) => toUser({ ...row, training_role: 'employee', reports_to_id: managerId }));

  const curriculums: TrainingCurriculum[] = [];
  for (const specialty of specialties) {
    const { data: curricula } = await apiClient.get<CurriculumRow[]>(`/api/training/specialties/${specialty.id}/curricula`);
    curricula.forEach((entry) => curriculums.push(toCurriculum(entry, specialty.id)));
  }

  const assignments: TrainingAssignment[] = [];
  const classes: TrainingClass[] = [];
  const classProgress: TrainingClassProgress[] = [];
  progress.forEach((member) => {
    (member.assignments || []).forEach((assignment) => {
      assignments.push(toAssignment(assignment));
      (assignment.classes || []).forEach((entry) => {
        classes.push(toClass({ ...entry, curriculum_id: assignment.curriculum_id }));
        if (entry.status) classProgress.push(toClassProgress(entry, assignment.employee_id, entry.id));
      });
    });
  });

  commit({
    ...emptyState(),
    users,
    fieldSpecialties: specialties.map(toSpecialty),
    curriculums,
    classes,
    assignments,
    classProgress,
  });
}

async function hydrateEmployee(employeeId: string | null) {
  const [{ data: myTraining }, { data: electives }] = await Promise.all([
    apiClient.get<MyTrainingResponse>('/api/training/employee/my-training'),
    apiClient.get<ElectiveRow[]>('/api/training/electives'),
  ]);

  const assignments: TrainingAssignment[] = [];
  const classes: TrainingClass[] = [];
  const classProgress: TrainingClassProgress[] = [];
  const curriculums: TrainingCurriculum[] = [];

  [...(myTraining.required || []), ...(myTraining.elective || [])].forEach((assignment) => {
    assignments.push(toAssignment(assignment));
    curriculums.push({
      id: id(assignment.curriculum_id)!,
      name: assignment.curriculum_name!,
      description: '',
      field_specialty_id: null,
      type: assignment.assignment_type,
    });
    (assignment.classes || []).forEach((entry) => {
      classes.push(toClass({ ...entry, curriculum_id: assignment.curriculum_id }));
      if (entry.status) classProgress.push(toClassProgress(entry, employeeId!, entry.id));
    });
  });

  electives.forEach((curriculum) => {
    if (!curriculums.some((entry) => entry.id === id(curriculum.id))) {
      curriculums.push(toCurriculum(curriculum, curriculum.field_specialty_id));
    }
    (curriculum.classes || []).forEach((entry) => {
      if (!classes.some((existing) => existing.id === id(entry.id))) {
        classes.push(toClass({ ...entry, curriculum_id: curriculum.id }));
      }
    });
  });

  const quizzes: TrainingQuiz[] = [];
  const quizQuestions: TrainingQuestion[] = [];
  for (const classRow of classes.filter((entry) => entry.has_quiz)) {
    try {
      const { data: quiz } = await apiClient.get<QuizRow>(`/api/training/classes/${classRow.id}/quiz`);
      quizzes.push(toQuiz(quiz));
      (quiz.questions || []).forEach((question) => quizQuestions.push(toQuestion(question)));
    } catch (error) {
      // Not enrolled, or no quiz yet — skip.
    }
  }

  commit((prev) => ({
    ...emptyState(),
    assignments,
    classes,
    classProgress,
    curriculums,
    quizzes,
    quizQuestions,
    quizAttempts: prev.quizAttempts, // keep this session's local attempt-count bumps
  }));
}

async function hydrateCurrentRole() {
  if (!currentRole || !currentUserId) return;
  if (currentRole === 'administrator') return hydrateAdministrator();
  if (currentRole === 'manager') return hydrateManager(currentUserId);
  return hydrateEmployee(currentUserId);
}

// Records a just-submitted attempt locally so the "Attempt N" counter in the UI
// stays accurate without needing a dedicated attempt-history endpoint.
const bumpLocalAttemptCount = (employeeId: string | null, quizId: string | null, classId: string | null) => {
  commit((prev) => ({
    ...prev,
    quizAttempts: [...prev.quizAttempts, { id: `local-${Date.now()}`, employee_id: employeeId, quiz_id: quizId, class_id: classId }],
  }));
};

export const defaultQuestion = (type: string): TrainingNewQuestion => {
  const base: Omit<TrainingNewQuestion, 'question'> = { question_type: type, options: [], correct_index: 0, acceptable_answers: [], match_pairs: [] };
  if (type === 'multiple_choice') return { ...base, question: 'New question?', options: ['Option A', 'Option B', 'Option C', 'Option D'] };
  if (type === 'true_false') return { ...base, question: 'New statement?', options: ['True', 'False'] };
  if (type === 'fill_blank') return { ...base, question: 'The missing word is ____.', options: ['Option A', 'Option B', 'Option C', 'Option D'] };
  return {
    ...base,
    question: 'Match each item with its pair.',
    match_pairs: [
      { left: 'Item 1', right: 'Match 1' },
      { left: 'Item 2', right: 'Match 2' },
    ],
  };
};

// ==================== trainingService ====================
/** Values typed into the specialty form. */
export interface SpecialtyValues {
  name: string;
  description: string;
}

/** Values typed into the curriculum form. */
export interface CurriculumValues extends SpecialtyValues {
  /** 'required' or 'elective'. */
  type: string;
}

/** Values typed into the class form (the same fields as TrainingClass, minus what the server sets). */
export interface ClassValues extends Partial<Omit<TrainingClass, 'id' | 'created_at' | 'linked_document' | 'prerequisite_class_id' | 'certificate_validity_months' | 'retraining_interval_months' | 'document_id'>> {
  title: string;
  order?: number;
  // The form sends '' for "not set", so these accept text as well as numbers/ids.
  prerequisite_class_id?: string | null;
  certificate_validity_months?: number | string | null;
  retraining_interval_months?: number | string | null;
  document_id?: string | null;
}

/** A document numbering rule (fields depend on the rule form). */
export interface NumberingRuleValues {
  [field: string]: string | number | boolean | null | undefined;
}

// Every function here calls the real Training API, then re-hydrates the local
// state so the UI (unchanged) re-renders with fresh data via useSyncExternalStore.

export const trainingService = {
  // Called once by TrainingApp.tsx whenever the resolved role/user changes.
  async hydrate(role: TrainingRole, userId: string | number | null) {
    currentRole = role;
    currentUserId = id(userId);
    commit(emptyState());
    await hydrateCurrentRole();
  },

  async resetDemo() {
    await hydrateCurrentRole();
  },

  async createSpecialty(values: SpecialtyValues) {
    await apiClient.post('/api/training/specialties', { name: values.name, description: values.description });
    await hydrateCurrentRole();
  },
  async updateSpecialty(id: string, values: SpecialtyValues) {
    await apiClient.put(`/api/training/specialties/${id}`, { name: values.name, description: values.description });
    await hydrateCurrentRole();
  },
  async deleteSpecialty(id: string) {
    await apiClient.delete(`/api/training/specialties/${id}`);
    await hydrateCurrentRole();
  },

  async createCurriculum(specialtyId: string, values: CurriculumValues) {
    await apiClient.post(`/api/training/specialties/${specialtyId}/curricula`, {
      name: values.name, description: values.description, type: values.type,
    });
    await hydrateCurrentRole();
  },
  async updateCurriculum(id: string, values: CurriculumValues) {
    await apiClient.put(`/api/training/curricula/${id}`, {
      name: values.name, description: values.description, type: values.type,
    });
    await hydrateCurrentRole();
  },
  async deleteCurriculum(id: string) {
    await apiClient.delete(`/api/training/curricula/${id}`);
    await hydrateCurrentRole();
  },

  async createClass(curriculumId: string, values: ClassValues) {
    const { data } = await apiClient.post(`/api/training/curricula/${curriculumId}/classes`, {
      ...values,
      display_order: values.order,
    });
    await hydrateCurrentRole();
    return id(data.id);
  },
  async uploadClassContent(classId: string, file: File) {
    const formData = new FormData();
    formData.append('file', file);
    await apiClient.post(`/api/training/classes/${classId}/upload`, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
    await hydrateCurrentRole();
  },
  async updateClass(id: string, values: Partial<ClassValues>) {
    await apiClient.put(`/api/training/classes/${id}`, {
      ...values,
      display_order: values.order,
    });
    await hydrateCurrentRole();
  },
  async deleteClass(id: string) {
    await apiClient.delete(`/api/training/classes/${id}`);
    await hydrateCurrentRole();
  },

  async setPassingScore(classId: string, score: number) {
    await apiClient.put(`/api/training/classes/${classId}/quiz`, { passing_score: score });
    await hydrateCurrentRole();
  },
  async setMaxAttempts(classId: string, count: number | null) {
    await apiClient.put(`/api/training/classes/${classId}/quiz`, { max_attempts: count });
    await hydrateCurrentRole();
  },
  async setQuestionsPerAttempt(classId: string, count: number | null) {
    await apiClient.put(`/api/training/classes/${classId}/quiz`, { questions_per_attempt: count });
    await hydrateCurrentRole();
  },
  async addQuestion(classId: string, type: string) {
    await apiClient.post(`/api/training/classes/${classId}/quiz/questions`, defaultQuestion(type));
    await hydrateCurrentRole();
  },
  async updateQuestion(id: string, patch: Partial<TrainingQuestion>) {
    await apiClient.put(`/api/training/questions/${id}`, patch);
    await hydrateCurrentRole();
  },
  async deleteQuestion(id: string) {
    await apiClient.delete(`/api/training/questions/${id}`);
    await hydrateCurrentRole();
  },

  // `assignedById` is passed by the assign screen but the server takes the manager from the login token.
  async assignTraining({ employeeIds, curriculumId, dueDate }: { employeeIds: string[]; curriculumId: string; dueDate: string; assignedById?: string }) {
    const { data } = await apiClient.post('/api/training/manager/assignments', { employeeIds, curriculumId, dueDate });
    await hydrateCurrentRole();
    return data.created;
  },
  // `employeeId` is passed by the elective screen but the server takes the user from the login token.
  async enroll({ curriculumId, dueDate }: { employeeId?: string; curriculumId: string; dueDate: string }) {
    await apiClient.post(`/api/training/electives/${curriculumId}/enroll`, { dueDate });
    await hydrateCurrentRole();
  },
  async extendDueDate(assignmentId: string) {
    await apiClient.put(`/api/training/assignments/${assignmentId}/extend`);
    await hydrateCurrentRole();
  },

  async fetchPublishedDocuments() {
    const { data } = await apiClient.get('/api/training/documents/published');
    return data;
  },
  async fetchNumberingRules() {
    const { data } = await apiClient.get('/api/training/numbering-rules');
    return data;
  },
  async saveNumberingRule(rule: NumberingRuleValues) {
    await apiClient.post('/api/training/numbering-rules', rule);
  },
  async updateNumberingRule(id: string | number, rule: NumberingRuleValues) {
    await apiClient.put(`/api/training/numbering-rules/${id}`, rule);
  },
  async deleteNumberingRule(id: string | number) {
    await apiClient.delete(`/api/training/numbering-rules/${id}`);
  },
  async fetchRecords(filters: { employeeId?: string; scope?: string } = {}) {
    const params: Record<string, string> = {};
    if (filters.employeeId) params.employeeId = filters.employeeId;
    if (filters.scope) params.scope = filters.scope;
    const { data } = await apiClient.get('/api/training/records', { params });
    return data;
  },
  async fetchReport(filters: { managerId?: string; employeeId?: string; status?: string } = {}) {
    const params: Record<string, string> = {};
    if (filters.managerId) params.managerId = filters.managerId;
    if (filters.employeeId) params.employeeId = filters.employeeId;
    if (filters.status) params.status = filters.status;
    const { data } = await apiClient.get('/api/training/reports', { params });
    return data;
  },
  async logClassTime(classId: string, seconds: number) {
    await apiClient.post(`/api/training/classes/${classId}/time`, { seconds });
  },
  async rateClass(classId: string, rating: number) {
    await apiClient.post(`/api/training/classes/${classId}/rating`, { rating });
    await hydrateCurrentRole();
  },
  async openClass(employeeId: string, classId: string) {
    await apiClient.get(`/api/training/classes/${classId}`);
    await hydrateCurrentRole();
  },
  async markClassComplete(employeeId: string, classId: string) {
    await apiClient.post(`/api/training/classes/${classId}/complete`);
    await hydrateCurrentRole();
  },
  async submitQuiz({ employeeId, classId, answers }: { employeeId: string; classId: string; answers: Record<string, unknown> }) {
    const { data } = await apiClient.post(`/api/training/classes/${classId}/quiz/submit`, { answers });
    bumpLocalAttemptCount(employeeId, null, classId);
    await hydrateCurrentRole();
    return {
      attempt: { score: data.score, passed: data.passed },
      results: (data.results || []).map((entry: { id?: string | number | null; [field: string]: unknown }) => ({ ...entry, id: id(entry.id) })),
      correct: data.correct,
      total: data.total,
      required: data.required,
      passingScore: data.passingScore,
    };
  },

  async setUserRole(userId: string, role: string) {
    await apiClient.put(`/api/training/users/${userId}/role`, { role });
    await hydrateCurrentRole();
  },
  async setReportsTo(userId: string, managerId: string | null) {
    await apiClient.put(`/api/training/users/${userId}/manager`, { managerId: managerId || null });
    await hydrateCurrentRole();
  },
  async inviteUser({ email, role }: { email: string; role: string }) {
    try {
      const { data } = await apiClient.post('/api/training/users/invite', { email, role });
      await hydrateCurrentRole();
      return { user: data };
    } catch (error) {
      return { error: asApiError(error).response?.data?.error || 'Could not invite user. Please try again.' };
    }
  },
};
