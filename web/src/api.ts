export type Role = 'admin' | 'member' | 'guest';
export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
}

export type ProofStatus = 'processing' | 'in_review' | 'changes_required' | 'approved' | 'approved_with_changes' | 'failed';
export type ReviewRole = 'approver' | 'reviewer' | 'viewer';
export type Decision = 'approved' | 'approved_with_changes' | 'changes_required';

export interface ProofSummary {
  id: number;
  title: string;
  status: ProofStatus;
  due_date: string | null;
  updated_at: string;
  locked: boolean;
  project_id: number;
  project_name: string;
  owner_name: string;
  version_id: number | null;
  version_number: number | null;
  version_status: string | null;
  file_type: 'pdf' | 'word' | 'image' | null;
  open_comments: number;
  reviewer_count: number;
  decided_count: number;
}

export interface Version {
  id: number;
  number: number;
  original_name: string;
  file_type: 'pdf' | 'word' | 'image';
  page_count: number;
  pages: { w: number; h: number }[];
  status: 'processing' | 'ready' | 'failed';
  error: string | null;
  created_at: string;
  created_by_name: string;
}

export interface Reviewer {
  user_id: number;
  role: ReviewRole;
  decision: Decision | null;
  decision_note: string | null;
  decided_at: string | null;
  name: string;
  email: string;
  external: boolean;
}

export interface ProofDetail {
  proof: {
    id: number;
    title: string;
    status: ProofStatus;
    due_date: string | null;
    allow_download: boolean;
    locked: boolean;
    project_id: number;
    project_name: string;
    owner_id: number;
    owner_name: string;
  };
  versions: Version[];
  reviewers: Reviewer[];
  me: { canManage: boolean; reviewRole: ReviewRole | null; canDownload: boolean };
}

export type Pt = { x: number; y: number };
export type Shape =
  | { type: 'pin'; x: number; y: number }
  | { type: 'rect'; x: number; y: number; w: number; h: number }
  | { type: 'arrow'; from: Pt; to: Pt }
  | { type: 'draw'; points: Pt[] };

export interface Comment {
  id: number;
  version_id: number;
  parent_id: number | null;
  body: string;
  page: number;
  shape: Shape | null;
  pin_number: number | null;
  color: string;
  resolved: boolean;
  created_at: string;
  author_id: number;
  author_name: string;
  author_external: boolean;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`/api${url}`, {
    method,
    credentials: 'same-origin',
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  put: <T>(url: string, body?: unknown) => request<T>('PUT', url, body ?? {}),
  patch: <T>(url: string, body?: unknown) => request<T>('PATCH', url, body ?? {}),
  del: <T>(url: string) => request<T>('DELETE', url),
};

/** Upload with progress (fetch has no upload progress, so use XHR). */
export function uploadWithProgress<T>(url: string, form: FormData, onProgress: (pct: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api${url}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let data: any = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ApiError(xhr.status, data.error ?? `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new ApiError(0, 'Network error during upload'));
    xhr.send(form);
  });
}

export const ACCEPT = '.pdf,.doc,.docx,.jpg,.jpeg,.png';

export const STATUS_LABEL: Record<ProofStatus, string> = {
  processing: 'Processing',
  in_review: 'In review',
  changes_required: 'Changes required',
  approved: 'Approved',
  approved_with_changes: 'Approved with changes',
  failed: 'Upload failed',
};

export const DECISION_LABEL: Record<Decision, string> = {
  approved: 'Approved',
  approved_with_changes: 'Approved with changes',
  changes_required: 'Changes required',
};

export function timeAgo(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDate(d: string | null) {
  if (!d) return '';
  return new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function isOverdue(d: string | null) {
  if (!d) return false;
  const due = new Date(`${d.slice(0, 10)}T23:59:59`);
  return due.getTime() < Date.now();
}
