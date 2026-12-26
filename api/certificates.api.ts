import api from './axios';

/**
 * Certificates on the phone (Dec 2026) — the same endpoints the web uses
 * (school-backend controllers/certificatePortal + certificateAdmin). The
 * designer and the module's settings stay on the web, where a mouse is.
 */

// ─── Holders ─────────────────────────────────────────────────────────────────
/**
 * role: student | teacher → my certificates (every year, newest first, withdrawn
 * ones included); parent → [{ child, certificates }] (valid ones only).
 */
export const myCertificates = (role: string) => api.get(`/${role}/certificates`);
/** One of mine (or a child's) as the PDF the school issued. A withdrawn one is refused. */
export const myCertificatePdf = (role: string, id: string) =>
  api.get(`/${role}/certificates/${id}/pdf`, { params: { download: 1 }, responseType: 'blob' });

// ─── The office ──────────────────────────────────────────────────────────────
const A = '/admin/certificates';
export const certOverview = () => api.get(`${A}/overview`);
/** q, kind, status, category, template, classId, sectionId, batch, sort, page, limit */
export const certRegister = (params: Record<string, any>) => api.get(`${A}/issued`, { params });
export const certOne = (id: string) => api.get(`${A}/issued/${id}`);
export const certPdf = (id: string) => api.get(`${A}/issued/${id}/pdf`, { params: { download: 1 }, responseType: 'blob' });
export const certsPdf = (ids: string[]) => api.post(`${A}/issued/pdf`, { ids, download: true }, { responseType: 'blob' });
export const revokeCert = (id: string, reason: string) => api.post(`${A}/issued/${id}/revoke`, { reason });
export const reinstateCert = (id: string) => api.post(`${A}/issued/${id}/reinstate`);
export const reissueCert = (id: string) => api.post(`${A}/issued/${id}/reissue`);
/** Everything issued to one person, for their profile. */
export const holderCerts = (userId: string) => api.get(`${A}/holders/${userId}`);

// Issuing
export const certTemplates = (params: Record<string, any>) => api.get(`${A}/templates`, { params });
export const certTemplate = (id: string) => api.get(`${A}/templates/${id}`);
/** A published version: its design, and `inputs` — what the office types in when issuing. */
export const certVersion = (id: string, n: number | string) => api.get(`${A}/templates/${id}/versions/${n}`);
export const certClasses = (year?: string) => api.get(`${A}/classes`, { params: year ? { year } : {} });
/** type student|employee, year, classId, sectionId, kind teacher|staff, q, template, ids */
export const certPeople = (params: Record<string, any>) => api.get(`${A}/people`, { params });
export const checkIssue = (body: any) => api.post(`${A}/issue/check`, body);
export const previewIssue = (body: any) => api.post(`${A}/issue/preview`, body, { responseType: 'blob' });
export const issueCerts = (body: any) => api.post(`${A}/issue`, body);
