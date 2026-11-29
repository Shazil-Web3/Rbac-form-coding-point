// Adapter: exposes the slice of the Base44 SDK used by the copied SkillStream admin screens
// (lmsApi.entities.*, lmsApi.auth.me, lmsApi.users.inviteUser, lmsApi.integrations.Core.UploadPublicFile)
// and maps it onto this app's backend (generic entity store in backend/training/lmsRecordStore.ts).
import apiClient, { API_BASE_URL } from '../api/apiClient';
import type {
  LmsArchiveRequest, LmsAssignment, LmsChangeRequest, LmsClass, LmsClassRevision, LmsCurriculum, LmsCurriculumRevision,
  LmsCurriculumRename, LmsFieldSpecialty, LmsLibraryBatch, LmsLibraryBatchReview, LmsLooseRecord, LmsMatrixItem, LmsPublishRequest, LmsQuery, LmsQuiz, LmsQuizQuestion, LmsRecord,
  LmsTrainingMatrix, LmsUser,
} from './lmsEntityTypes';

const ENTITY_BASE = '/api/lms/entities';

/** Sort given as a field name ('-created_date' = newest first) or as { sort, limit, skip }. */
type SortOrOptions = string | { sort?: string; limit?: number; skip?: number };

/**
 * What list/filter return. The backend sends a plain array; the screens (copied from the Base44 app) also
 * accept a page object with `items`, so the type allows both: `page.items || page`.
 */
export type LmsResultList<T> = T[] & { items?: T[] };

/** Result of aggregate(): one row per group with the group value and its `count`. */
export interface LmsAggregateResult {
  rows?: Array<{ count: number } & Record<string, string | number>>;
}

/** The calls every entity (Class, Curriculum, Quiz, ...) offers; T is the shape of its records. */
export interface LmsEntityApi<T extends LmsRecord> {
  list: (sort?: string, limit?: number) => Promise<LmsResultList<T>>;
  filter: (query: LmsQuery, sortOrOpts?: SortOrOptions, limit?: number) => Promise<LmsResultList<T>>;
  get: (id: string) => Promise<T>;
  create: (data: Partial<T>) => Promise<T>;
  update: (id: string, data: Partial<T>) => Promise<T>;
  delete: (id: string) => Promise<unknown>;
  bulkCreate: (items: Partial<T>[]) => Promise<T[]>;
  bulkUpdate: (items: Array<Partial<T> & { id: string }>) => Promise<T[]>;
  updateMany: (query: LmsQuery, update: Partial<T>) => Promise<unknown>;
  deleteMany: (query: LmsQuery) => Promise<unknown>;
  count: (query?: LmsQuery) => Promise<number>;
  aggregate: (options?: { query?: LmsQuery; groupBy?: string }) => Promise<LmsAggregateResult>;
}

/** The entities the admin screens use by name. Entities without a type of their own use LmsLooseRecord. */
interface LmsNamedEntities {
  Class: LmsEntityApi<LmsClass>;
  Curriculum: LmsEntityApi<LmsCurriculum>;
  FieldSpecialty: LmsEntityApi<LmsFieldSpecialty>;
  Quiz: LmsEntityApi<LmsQuiz>;
  QuizQuestion: LmsEntityApi<LmsQuizQuestion>;
  ArchiveRequest: LmsEntityApi<LmsArchiveRequest>;
  ChangeRequest: LmsEntityApi<LmsChangeRequest>;
  PublishRequest: LmsEntityApi<LmsPublishRequest>;
  CurriculumRevision: LmsEntityApi<LmsCurriculumRevision>;
  ClassRevision: LmsEntityApi<LmsClassRevision>;
  TrainingMatrix: LmsEntityApi<LmsTrainingMatrix>;
  MatrixItem: LmsEntityApi<LmsMatrixItem>;
  Assignment: LmsEntityApi<LmsAssignment>;
  CurriculumRename: LmsEntityApi<LmsCurriculumRename>;
  LibraryBatch: LmsEntityApi<LmsLibraryBatch>;
  LibraryBatchReview: LmsEntityApi<LmsLibraryBatchReview>;
  User: typeof userEntity;
}

/** Every entity by name; names without a type of their own fall back to LmsLooseRecord. */
type LmsEntities = LmsNamedEntities & { [entityName: string]: LmsEntityApi<LmsLooseRecord> };

const sortAndLimit = (sortOrOpts?: SortOrOptions, limit?: number) => {
  if (sortOrOpts && typeof sortOrOpts === 'object') return { sort: sortOrOpts.sort, limit: sortOrOpts.limit, skip: sortOrOpts.skip };
  return { sort: sortOrOpts, limit };
};

// Same operators as the backend ($in, $ne, $or ...), used only for the User entity which lives in the users table.
const matchesUser = (u: LmsUser, query?: LmsQuery | null): boolean => {
  if (!query) return true;
  return Object.entries(query).every(([key, cond]) => {
    if (key === '$or') return ((cond as LmsQuery[]) || []).some((q) => matchesUser(u, q));
    const v = (u as unknown as LmsQuery)[key];
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      if ('$in' in cond) return (cond.$in as unknown[]).map(String).includes(String(v));
      if ('$ne' in cond) return String(v ?? '') !== String((cond as { $ne?: unknown }).$ne ?? '');
      return true;
    }
    return String(v ?? '') === String(cond ?? '');
  });
};

const TRAINING_ROLE: Record<string, string> = { admin: 'administrator', manager: 'manager', employee: 'employee' };

const userEntity = {
  async list() {
    const { data } = await apiClient.get<LmsUser[]>('/api/lms/users');
    return data;
  },
  async filter(query?: LmsQuery) {
    const { data } = await apiClient.get<LmsUser[]>('/api/lms/users');
    return data.filter((u) => matchesUser(u, query));
  },
  async get(id: string | number) {
    const { data } = await apiClient.get<LmsUser[]>('/api/lms/users');
    return data.find((u) => String(u.id) === String(id)) || null;
  },
  async update(id: string | number, fields: Partial<LmsUser>) {
    if (fields.role !== undefined) await apiClient.put(`/api/training/users/${id}/role`, { role: TRAINING_ROLE[fields.role] || fields.role });
    if (fields.manager_id !== undefined) await apiClient.put(`/api/training/users/${id}/manager`, { managerId: fields.manager_id || null });
    return { id, ...fields };
  },
};

const makeEntity = (name: string): LmsEntityApi<LmsLooseRecord> => {
  const url = `${ENTITY_BASE}/${name}`;
  return {
    list: async (sort?: string, limit?: number) => (await apiClient.post(`${url}/query`, { sort, limit })).data,
    filter: async (query: LmsQuery, sortOrOpts?: SortOrOptions, limit?: number) => (await apiClient.post(`${url}/query`, { query, ...sortAndLimit(sortOrOpts, limit) })).data,
    get: async (id: string) => (await apiClient.get(`${url}/${id}`)).data,
    create: async (data: Partial<LmsLooseRecord>) => (await apiClient.post(url, data)).data,
    update: async (id: string, data: Partial<LmsLooseRecord>) => (await apiClient.put(`${url}/${id}`, data)).data,
    delete: async (id: string) => (await apiClient.delete(`${url}/${id}`)).data,
    bulkCreate: async (items: Partial<LmsLooseRecord>[]) => (await apiClient.post(`${url}/bulk`, { items })).data,
    bulkUpdate: async (items: Array<Partial<LmsLooseRecord> & { id: string }>) => (await apiClient.post(`${url}/bulk-update`, { items })).data,
    updateMany: async (query: LmsQuery, update: Partial<LmsLooseRecord>) => (await apiClient.post(`${url}/update-many`, { query, update })).data,
    deleteMany: async (query: LmsQuery) => (await apiClient.post(`${url}/delete-many`, { query })).data,
    count: async (query?: LmsQuery) => (await apiClient.post(`${url}/count`, { query })).data.count,
    aggregate: async ({ query, groupBy }: { query?: LmsQuery; groupBy?: string } = {}) => (await apiClient.post(`${url}/aggregate`, { query, groupBy })).data,
  };
};

const entityCache: Record<string, LmsEntityApi<LmsLooseRecord>> = {};
const entities = new Proxy({} as LmsEntities, {
  get(_, name) {
    if (typeof name !== 'string') return undefined;
    if (name === 'User') return userEntity;
    if (!entityCache[name]) entityCache[name] = makeEntity(name);
    return entityCache[name];
  },
});

export const lmsApi = {
  entities,
  auth: {
    me: async () => (await apiClient.get<LmsUser>('/api/lms/me')).data,
    logout: async () => {},
    isAuthenticated: async () => true,
  },
  classes: {
    // Time-spent heartbeat (seconds, capped on the server) used by the Reports page.
    logTime: async (classId: string, seconds: number) => (await apiClient.post(`/api/lms/classes/${classId}/time`, { seconds })).data,
    // Rate a completed class (1-5). Returns { success, rating }.
    rate: async (classId: string, rating: number) => (await apiClient.post(`/api/lms/classes/${classId}/rating`, { rating })).data,
  },
  documents: {
    // Published documents from the Documents module (for the "Linked Document" class type; staff only).
    published: async () => (await apiClient.get('/api/lms/documents/published')).data,
    // Current published version of a linked document: { id, title, version, updated_at } or null.
    latest: async (documentId: string) => (await apiClient.get(`/api/lms/documents/${documentId}/latest`)).data,
  },
  quiz: {
    // Server-side grading: returns { score, passed, correct, total, passing_score }.
    submit: async (classId: string, answers: unknown) => (await apiClient.post(`/api/lms/quiz/${classId}/submit`, { answers })).data,
  },
  users: {
    inviteUser: async (email: string, role: string) => (await apiClient.post('/api/training/users/invite', { email, role: TRAINING_ROLE[role] || role })).data,
  },
  integrations: {
    Core: {
      UploadPublicFile: async ({ file }: { file: File }) => {
        const form = new FormData();
        form.append('file', file);
        const { data } = await apiClient.post('/api/lms/upload', form, { headers: { 'Content-Type': 'multipart/form-data' } });
        return { file_url: `${API_BASE_URL}${data.file_url}`, file_name: data.file_name };
      },
    },
  },
};

export default lmsApi;
