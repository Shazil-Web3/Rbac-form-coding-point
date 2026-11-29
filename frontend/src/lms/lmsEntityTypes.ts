// Types for the LMS (training) records.
//
// The backend stores every LMS entity as a schema-less JSON record (backend/training/lmsRecordStore.ts),
// so there is no generated type for them. These interfaces list the fields the admin screens read and
// write; every field except `id` is optional because records are created step by step.

/** Fields the server adds to every record. */
export interface LmsRecord {
  id: string;
  created_by?: string | null;
  created_date?: string;
  updated_date?: string;
}

/** How a class is delivered. */
export type LmsContentType = 'pdf' | 'on_demand_video' | 'live_class';

/** A training class. A class in a curriculum is a linked copy of a library class (`library_class_id`). */
export interface LmsClass extends LmsRecord {
  title?: string;
  description?: string;
  content_type?: LmsContentType | string;
  /** 'required' or 'elective'. */
  type?: string;
  content_url?: string;
  live_class_link?: string;
  live_class_date?: string;
  available_timings?: string[];
  duration_minutes?: number | string;
  has_quiz?: boolean;
  curriculum_id?: string;
  curriculum_ids?: string[];
  library_class_id?: string;
  /** Name of the curriculum the class sits in (copied onto the class). */
  curriculum_name?: string;
  /** Edit waiting for manager approval: 'add', 'edit' or 'delete'. */
  pending_operation?: string | null;
  pending_library_update?: unknown;
  pending_quiz_payload?: LmsQuizPayload | null;
  pending_change_note?: string;
  quiz_pending_update?: boolean;
  quiz_snapshot?: LmsQuizPayload | null;
  trashed_at?: string | null;
  trashed_by_name?: string;
  /** Class archived together with its curriculum. */
  archived?: boolean;
  status?: string;
  order?: number | string;
  /** Quiz details copied onto a class snapshot (publish history). */
  quiz_title?: string;
  quiz_passing_score?: number;
  quiz_question_count?: number;
  quiz_questions?: Array<LmsStagedQuestion & { correct_answer?: string }>;
}

/** A class's quiz as the content tree shows it: `quiz` plus the number of questions. */
export interface LmsQuizSummary {
  quiz: LmsQuiz;
  questionCount: number;
}

/** A group of classes inside a specialty. */
export interface LmsCurriculum extends LmsRecord {
  name?: string;
  description?: string;
  status?: string;
  field_specialty_id?: string;
  field_specialty_name?: string;
  /** 'required' or 'elective'. */
  type?: string;
  has_unpublished_changes?: boolean;
  last_published_date?: string;
  archive_reason?: string;
}

/** A field of work that holds curriculums. */
export interface LmsFieldSpecialty extends LmsRecord {
  name?: string;
  description?: string;
  status?: string;
  archive_reason?: string;
}

export type LmsQuestionType = 'multiple_choice' | 'true_false' | 'fill_blank' | 'matching';

export interface LmsMatchPair {
  left?: string;
  right?: string;
}

/** One question of a quiz; which fields are used depends on `question_type`. */
export interface LmsQuizQuestion extends LmsRecord {
  quiz_id?: string;
  question_type?: LmsQuestionType;
  question?: string;
  options?: string[];
  correct_index?: number;
  acceptable_answers?: string[];
  match_pairs?: LmsMatchPair[];
  order?: number;
}

/** A question as it is staged for approval or compared between versions (no record fields). */
export type LmsStagedQuestion = Omit<LmsQuizQuestion, keyof LmsRecord | 'quiz_id' | 'order'>;

/** A quiz and its questions as they are staged for approval or kept as a snapshot. */
export interface LmsQuizPayload {
  passing_score?: number;
  questions?: LmsStagedQuestion[];
}

export interface LmsQuiz extends LmsRecord {
  class_id?: string;
  title?: string;
  passing_score?: number;
}

export type LmsRequestStatus = 'pending' | 'approved' | 'rejected';

/** A saved version of a curriculum (created when it is published or edited). */
export interface LmsCurriculumRevision extends LmsRecord {
  curriculum_id?: string;
  publish_request_id?: string;
  classes_snapshot?: Partial<LmsClass>[];
  revision_number?: number;
  name?: string;
  description?: string;
  status?: string;
}

/** A saved version of a class; `snapshot` is the class as it was. */
export interface LmsClassRevision extends LmsRecord {
  class_id?: string;
  class_title?: string;
  batch_id?: string;
  revision_number?: number;
  snapshot?: Partial<LmsClass>;
  change_note?: string;
  changed_by_id?: string;
  changed_by_name?: string;
}

/** A training matrix: a named set of specialties, curriculums and classes that can be assigned together. */
export interface LmsTrainingMatrix extends LmsRecord {
  name?: string;
  description?: string;
  /** 'new_hire', 'career_advancement' or 'general'. */
  audience?: string;
  new_hire?: boolean;
  career_advancement?: boolean;
}

/** One entry of a matrix: a specialty, a curriculum or a single class. */
export interface LmsMatrixItem extends LmsRecord {
  matrix_id?: string;
  item_type?: 'specialty' | 'curriculum' | 'class' | string;
  specialty_id?: string;
  specialty_name?: string;
  curriculum_id?: string;
  curriculum_name?: string;
  class_id?: string;
  class_name?: string;
  item_name?: string;
  order?: number;
}

/** Training given to one employee (one per curriculum, or per class). */
export interface LmsAssignment extends LmsRecord {
  employee_id?: string;
  employee_name?: string;
  manager_id?: string;
  assigned_by_id?: string;
  curriculum_id?: string;
  curriculum_name?: string;
  class_id?: string;
  class_name?: string;
  assignment_type?: 'required' | 'elective' | string;
  due_date?: string;
  completed_date?: string;
  status?: string;
  progress_percent?: number;
  quiz_passed?: boolean;
  quiz_score?: number;
}

/** One class update inside a library batch: the class content (and quiz) as it will be after approval. */
export interface LmsLibraryBatchItem {
  class_id?: string;
  class_title?: string;
  /** 'content' or 'both' (content and quiz). */
  change_type?: string;
  content_snapshot?: Partial<LmsClass>;
  quiz_snapshot?: LmsQuizPayload | null;
}

/** A set of library class changes sent together for manager approval. */
export interface LmsLibraryBatch extends LmsRecord {
  status?: LmsRequestStatus | string;
  changed_items?: LmsLibraryBatchItem[];
  requested_by_id?: string;
  requested_by_name?: string;
  summary?: string;
}

/** One curriculum's review of a library batch (a batch may affect several curriculums). */
export interface LmsLibraryBatchReview extends LmsRecord {
  batch_id?: string;
  status?: LmsRequestStatus | string;
  curriculum_id?: string;
  curriculum_name?: string;
  approver_id?: string;
  approver_name?: string;
  rolled_out?: boolean;
  decided_date?: string;
  decision_note?: string;
}

/** A rename of a curriculum, kept apart from full curriculum revisions. */
export interface LmsCurriculumRename extends LmsRecord {
  curriculum_id?: string;
  old_name?: string;
  new_name?: string;
  changed_by_id?: string;
  changed_by_name?: string;
}

/** Request to archive a curriculum, specialty or class; a manager approves it. */
export interface LmsArchiveRequest extends LmsRecord {
  target_type?: 'curriculum' | 'specialty' | 'class' | string;
  status?: LmsRequestStatus | string;
  reason?: string;
  curriculum_id?: string;
  curriculum_name?: string;
  specialty_id?: string;
  specialty_name?: string;
  class_id?: string;
  class_name?: string;
  requested_by_id?: string;
  requested_by_name?: string;
  approver_id?: string;
  approver_name?: string;
  decided_date?: string;
  decision_note?: string;
}

/** Request to change a published curriculum (add, edit or remove a class, or update its quiz). */
export interface LmsChangeRequest extends LmsRecord {
  target_type?: 'class' | 'quiz' | string;
  operation?: 'add' | 'edit' | 'delete' | string;
  /** The staged class values (class change) or the staged quiz (quiz change). */
  payload?: Partial<LmsClass> & LmsQuizPayload;
  status?: LmsRequestStatus | string;
  reason?: string;
  curriculum_id?: string;
  curriculum_name?: string;
  class_id?: string;
  class_title?: string;
  requested_by_id?: string;
  requested_by_name?: string;
  approver_id?: string;
  approver_name?: string;
  decided_date?: string;
  decision_note?: string;
}

/** Any of the three request kinds; screens that list them together read the fields of all three. */
export type LmsAnyRequest = LmsPublishRequest & LmsArchiveRequest & LmsChangeRequest;

/** Which kind of request a row in a request list came from. */
export type LmsRequestKind = 'publish' | 'archive' | 'change';

/** A request tagged with its kind, so publish, archive and change requests can share one list. */
export type LmsTaggedRequest = LmsAnyRequest & { _kind: LmsRequestKind };

/** Request to publish (or re-publish) a curriculum. */
export interface LmsPublishRequest extends LmsRecord {
  status?: LmsRequestStatus | string;
  curriculum_id?: string;
  curriculum_name?: string;
  requested_by_id?: string;
  requested_by_name?: string;
  approver_id?: string;
  approver_name?: string;
  decided_date?: string;
  decision_note?: string;
  reason?: string;
  change_note?: string;
  classes_snapshot?: Partial<LmsClass>[];
  content_snapshot?: unknown;
}

/** The logged-in user as the LMS client returns it (GET /api/lms/me and /api/lms/users). */
export interface LmsUser {
  id: string;
  email?: string;
  full_name?: string;
  /** 'admin', 'manager' or 'user' in the LMS vocabulary. */
  role?: string;
  manager_id?: string | null;
  department?: string;
  created_date?: string | null;
}

/**
 * A record of an entity that has no type of its own yet (MatrixItem, LibraryBatch, CurriculumRevision, ...).
 * Any field is allowed; these entities get exact types in the next LMS conversion step.
 */
export interface LmsLooseRecord extends LmsRecord {
  [field: string]: any;
}

/** Mongo-style filter accepted by the record store ($in, $ne, $or, ...). */
export type LmsQuery = Record<string, unknown>;
