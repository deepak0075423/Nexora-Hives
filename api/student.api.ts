import api from './axios';

export const getDashboard     = () => api.get('/student/dashboard');
export const getModules       = () => api.get('/student/modules');
export const getMyClass       = () => api.get('/student/my-class');
// `week` (any YYYY-MM-DD inside the wanted week) picks which week's covers.
export const getTimetable     = (params?: object) => api.get('/student/timetable', { params });
export const getMyAttendance  = (params?: object) => api.get('/student/my-attendance', { params });
// Attendance — one answer for the month, the year and requests (school-backend services/studentAttendanceView.js)
export const getAttendanceOverview = (params?: object) => api.get('/student/attendance/overview', { params });
// The registers of one day and my mark on each — what a correction can be about.
export const getAttendanceDay   = (params: object) => api.get('/student/attendance/day', { params });
export const getClassRanking    = () => api.get('/student/attendance-ranking');
export const getMyCorrections   = () => api.get('/student/correction');
// Multipart: date, attendance, requestedStatus, reason, attachments[] (≤3, 5 MB each)
export const submitCorrection   = (data: FormData) => api.post('/student/correction/submit', data, { headers: { 'Content-Type': 'multipart/form-data' } });
export const replyCorrection    = (id: string, data: FormData) => api.post(`/student/correction/${id}/reply`, data, { headers: { 'Content-Type': 'multipart/form-data' } });
// Withdraw my own request while it is still pending.
export const cancelCorrection   = (id: string) => api.post(`/student/correction/${id}/cancel`);
export const getExams         = () => api.get('/student/exams');
export const getAttempt       = (id: string) => api.get(`/student/exams/${id}/attempt`);
export const saveAnswer       = (id: string, data: object) => api.post(`/student/exams/${id}/save-answer`, data);
export const submitExam       = (id: string) => api.post(`/student/exams/${id}/submit`);
export const logViolation     = (id: string) => api.post(`/student/exams/${id}/violation`);
export const getExamResult    = (id: string) => api.get(`/student/exams/${id}/result`);
export const getDocuments     = (params?: object) => api.get('/student/documents', { params });
// "I have opened this", and handing work in (a multipart form, field `files`).
export const markDocumentRead   = (id: string) => api.post(`/student/documents/${id}/read`);
export const markDocumentsRead  = (ids: string[]) => api.post('/student/documents/read', { ids });
// PDF only, up to 5 of 10 MB each — longer than the 30-second default on mobile data.
export const submitAssignment   = (id: string, data: FormData) => api.post(`/student/documents/${id}/submit`, data, { timeout: 5 * 60 * 1000 });
export const getDocument      = (id: string) => api.get(`/student/documents/${id}`);
// The discussion under a document: read, ask, and edit or delete your own.
export const getDocumentComments   = (id: string)       => api.get(`/student/documents/${id}/comments`);
export const addDocumentComment    = (id: string, data: object) => api.post(`/student/documents/${id}/comments`, data);
export const updateDocumentComment = (cid: string, data: object) => api.patch(`/student/documents/comments/${cid}`, data);
export const deleteDocumentComment = (cid: string)      => api.delete(`/student/documents/comments/${cid}`);
// `{ year }`: a year id or 'all'; omitted = this academic year (Nov 2026).
export const getHolidays      = (params?: { year?: string }) => api.get('/student/holidays', { params });
export const getResults       = () => api.get('/student/results');
export const getResultDetail  = (id: string) => api.get(`/student/results/${id}`);
export const getClassTests    = () => api.get('/student/results/class-tests');

// Fees
export const getMyFees        = () => api.get('/fees/student/my-fees');
export const getMyLedger      = () => api.get('/fees/student/ledger');
export const getMyPayments    = () => api.get('/fees/student/payments');

// Library
export const getLibrary       = () => api.get('/library/student');
export const searchLibrary    = (params?: object) => api.get('/library/student/search', { params });
export const getMyBooks       = () => api.get('/library/student/my-books');
export const getMyFines       = () => api.get('/library/student/my-fines');
