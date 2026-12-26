process.env.TZ = 'Asia/Kolkata';

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { createServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';

import authRoutes from './routes/auth.routes.js';
import publicRoutes from './routes/public.routes.js';
import publicExamsRoutes from './routes/public-exams.routes.js';
import adminPublicExamsRoutes, { ensurePublicExamsColumns } from './routes/admin.public-exams.routes.js';
import adminConfigRoutes from './routes/admin.config.routes.js';
import adminFaqsRoutes from './routes/admin.faqs.routes.js';
import adminQualificationsRoutes from './routes/admin.qualifications.routes.js';
import { ensureQualificationsTable } from './services/qualification-seeder.service.js';
import { ExamCatalogService } from './services/exam-catalog.service.js';
import proctoringRoutes from './routes/proctoring.routes.js';
import { authenticateJWT, authorizeRoles } from './middleware/auth.js';
import { initSocket } from './socket/index.js';
import adminSystemUsersRoutes, { ensureActiveAdmin } from './routes/admin.system-users.routes.js';
import adminEmailTemplatesRoutes, { ensureEmailTemplates } from './routes/admin.email-templates.routes.js';
import adminInquiriesRoutes, { ensureInquiriesColumns } from './routes/admin.inquiries.routes.js';
import publicChatRoutes from './routes/public-chat.routes.js';
import adminChatRoutes from './routes/admin.chat.routes.js';
import { ensureChatTables } from './services/chat.service.js';
import notificationRoutes from './routes/notifications.routes.js';
import studentRoutes from './routes/student.routes.js';
import verifyRoutes from './routes/verify.routes.js';
import { initExamRemindersJob } from './jobs/exam-reminders.job.js';
import { initExamAutocompleteJob } from './jobs/exam-autocomplete.job.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import dotenv from 'dotenv';
dotenv.config({ path: path.join(__dirname, '../.env') });


const app = express();
app.set('trust proxy', 1);
const httpServer = createServer(app);
const io = initSocket(httpServer);

// Middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));

const allowedOrigins = [
  process.env.FRONTEND_URL,
  'http://localhost:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001'
].filter(Boolean);

app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization', 'x-visitor-token'],
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']
}));
app.use(morgan('dev'));
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));
app.use(cookieParser());

// Serve static uploads with explicit CORP header
app.use('/uploads', (req, res, next) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}, express.static(path.join(__dirname, '../uploads')));

// Rate Limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 2000,
  skip: (req) => {
    return process.env.NODE_ENV === 'development' ||
           process.env.NODE_ENV === 'test' || 
           req.ip?.includes('127.0.0.1') || 
           req.ip?.includes('::1') ||
           req.ip?.includes('localhost');
  }
});
app.use('/api/', limiter);

import mainAdminRoutes, { ensureOrganizationsColumns } from './routes/main-admin.routes.js';
import subCenterRoutes, { ensureStudentsColumns, ensureCertificatesColumns } from './routes/sub-center.routes.js';
import { ensureLegacyCertificatesTable } from './services/legacy-certificates.service.js';
import assignmentSessionRoutes from './routes/assignment-session.routes.js';
import publicStudentFaceRoutes from './routes/public-student-face.routes.js';
import { initBatchAutocloseJob } from './jobs/batch-autoclose.job.js';
import { initMultitenantNotificationsJob } from './jobs/multitenant-notifications.job.js';

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/public/exams', publicExamsRoutes);
app.use('/api/public/student-face', publicStudentFaceRoutes);
app.use('/api/admin/public-exams', adminPublicExamsRoutes);
app.use('/api/admin/config', adminConfigRoutes);
app.use('/api/admin/faqs', adminFaqsRoutes);
app.use('/api/admin/qualifications', adminQualificationsRoutes);
app.use('/api/proctoring', proctoringRoutes);
app.use('/api/admin/system-users', adminSystemUsersRoutes);
app.use('/api/admin/email-templates', adminEmailTemplatesRoutes);
app.use('/api/admin/inquiries', adminInquiriesRoutes);
app.use('/api/public/chat', publicChatRoutes);
app.use('/api/admin/chat', adminChatRoutes);

// Multi-Tenant Certification Platform Routes
app.use('/api/main-admin', mainAdminRoutes);
app.use('/api/sub-center', subCenterRoutes);
app.use('/api/assignment-session', assignmentSessionRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/verify', verifyRoutes);

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK', timestamp: new Date().toISOString() });
});

app.use('/api/notifications', notificationRoutes);

// Stubs for stripped CRM/LMS features to prevent 404s in frontend console
app.get('/api/dashboard/counts', (req, res) => res.json({ followups: 0, unreadMessages: 0, pendingApprovals: 0 }));

// Global certificate download alias
app.get('/api/certs/:certNumber/download', (req, res) => {
  res.redirect(`/api/main-admin/certificates/${encodeURIComponent(req.params.certNumber)}/download`);
});

const PORT = process.env.PORT || 5000;

// Initialize scheduled jobs
initExamRemindersJob();
initExamAutocompleteJob();
initBatchAutocloseJob();
initMultitenantNotificationsJob();

// Auto-heal qualifications table and seed default data if needed
ensureQualificationsTable().catch((err) => {
  console.error('[Startup] Failed to auto-initialize qualifications table:', err);
});

// Auto-heal organizations columns if missing
ensureOrganizationsColumns().catch((err) => {
  console.error('[Startup] Failed to auto-initialize organizations columns:', err);
});

// Auto-heal public exams columns if missing
ensurePublicExamsColumns().catch((err) => {
  console.error('[Startup] Failed to auto-initialize public_exams columns:', err);
});

// Auto-heal contact_submissions / leads columns if missing
ensureInquiriesColumns().catch((err) => {
  console.error('[Startup] Failed to auto-initialize inquiries columns:', err);
});

// Auto-heal and sync exams catalog with qualifications and partner programs
ExamCatalogService.ensureExamsCatalog().catch((err) => {
  console.error('[Startup] Failed to auto-initialize exams catalog:', err);
});

// Auto-heal active administrator account to prevent accidental lockout
ensureActiveAdmin().catch((err) => {
  console.error('[Startup] Failed to ensure active administrator account:', err);
});

// Auto-heal students columns if missing
ensureStudentsColumns().catch((err) => {
  console.error('[Startup] Failed to auto-initialize students columns:', err);
});

// Auto-heal certificates & legacy_certificates columns if missing
ensureCertificatesColumns().catch((err) => {
  console.error('[Startup] Failed to auto-initialize certificates columns:', err);
});
ensureLegacyCertificatesTable().catch((err) => {
  console.error('[Startup] Failed to auto-initialize legacy_certificates table:', err);
});

// Auto-heal email_templates table and seed default templates if missing
ensureEmailTemplates().catch((err) => {
  console.error('[Startup] Failed to auto-initialize email templates:', err);
});

// Auto-heal website live chat tables if missing
ensureChatTables().catch((err) => {
  console.error('[Startup] Failed to auto-initialize chat tables:', err);
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`GSFIN Certification Platform Server running on port ${PORT}`);
});

export { app, io };
export default app;
