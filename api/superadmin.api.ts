import api from './axios';

// ── Dashboard ────────────────────────────────────────────────────────────────
export const getDashboard = () => api.get('/super-admin/dashboard');

// ── Schools ──────────────────────────────────────────────────────────────────
export const getSchools   = (params?: object) => api.get('/super-admin/schools', { params });
export const getSchool    = (id: string)       => api.get(`/super-admin/schools/${id}`);
export const pincodeLookup = (pin: string)     => api.get(`/super-admin/pincode/${pin}`);
export const createSchool = (data: object)     => api.post('/super-admin/schools', data);
export const updateSchool = (id: string, data: object) => api.put(`/super-admin/schools/${id}`, data);
export const deleteSchool = (id: string)       => api.delete(`/super-admin/schools/${id}`);
// What the delete dialog needs before it will offer the button: a school that
// still has accounts cannot be deleted, and the blocking accounts are listed.
export const checkSchoolDeletable = (id: string) => api.get(`/super-admin/schools/${id}/delete-check`);

// ── Users ────────────────────────────────────────────────────────────────────
export const getUsers          = (params?: object) => api.get('/super-admin/users', { params });
export const getUser           = (id: string)       => api.get(`/super-admin/users/${id}`);
export const createUser        = (data: object)     => api.post('/super-admin/users', data);
export const updateUser        = (id: string, data: object) => api.put(`/super-admin/users/${id}`, data);
export const deleteUser        = (id: string)       => api.delete(`/super-admin/users/${id}`);
export const toggleUser        = (id: string)       => api.patch(`/super-admin/users/${id}/toggle`);
export const generateLoginLink = (id: string)       => api.post(`/super-admin/users/${id}/login-link`);

// ── Permissions (per-school module flags) ────────────────────────────────────
export const getPermissions    = ()             => api.get('/super-admin/permissions');
export const updatePermissions = (data: object) => api.put('/super-admin/permissions', data);

// ── Logs ─────────────────────────────────────────────────────────────────────
export const getLogs = (params?: object) => api.get('/super-admin/logs', { params });

// ── Notifications ────────────────────────────────────────────────────────────
export const getNotifications = ()             => api.get('/super-admin/notifications');
export const sendNotification = (data: object) => api.post('/super-admin/notifications/send', data);

// ── File storage — where every school's files are kept (Zata, or the server) ─
// The same endpoints as the web's Storage screens (school-backend
// controllers/storageAdmin). A connection is proven against the store before it
// is saved, so those calls get longer than the app's usual thirty seconds.
const SLOW = { timeout: 90000 };
export const getStorage        = ()             => api.get('/super-admin/storage');
export const testStorage       = (data: object) => api.post('/super-admin/storage/test', data, SLOW);
export const connectStorage    = (data: object) => api.put('/super-admin/storage', data, SLOW);
export const disconnectStorage = ()             => api.post('/super-admin/storage/disconnect');
export const reconnectStorage  = ()             => api.post('/super-admin/storage/reconnect', null, SLOW);
export const removeStorage     = ()             => api.delete('/super-admin/storage');
export const checkStorage      = ()             => api.post('/super-admin/storage/check', null, SLOW);
// `store`: an earlier bucket's id, with direction 'from_older' — its files go to wherever new files go now.
export const moveStorage       = (direction: string, store?: string) => api.post('/super-admin/storage/move', store ? { direction, store } : { direction });
// A bucket connected before the present one that still holds files: does it answer; give its files up.
export const checkStorageOlder  = (id: string)  => api.post(`/super-admin/storage/older/${id}/check`, null, SLOW);
export const forgetStorageOlder = (id: string)  => api.post(`/super-admin/storage/older/${id}/forget`);
export const cancelStorageMove = ()             => api.post('/super-admin/storage/move/cancel');
// Reads every record of every school to find each older file's owner — no time limit.
export const organiseStorage   = ()             => api.post('/super-admin/storage/organise', null, { timeout: 0 });
export const retryStorage      = ()             => api.post('/super-admin/storage/retry', null, { timeout: 0 });
export const getStorageSchools = ()             => api.get('/super-admin/storage/schools');
export const getStorageFiles   = (params?: object) => api.get('/super-admin/storage/files', { params });
export const deleteStorageFile  = (id: string)    => api.delete(`/super-admin/storage/files/${id}`);
export const deleteStorageFiles = (ids: string[]) => api.post('/super-admin/storage/files/delete', { ids });
/** Where one kept file is read from — asked for with the session, never opened as a plain link. */
export const storageFilePath   = (id: string, download = false) => `/super-admin/storage/files/${id}/content${download ? '?download=1' : ''}`;
