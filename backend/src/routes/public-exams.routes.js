import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { pool, redis } from '../db/connection.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createNotification } from '../services/notification.service.js';
import { ConfigService } from '../services/config.service.js';
import EmailService from '../services/email.service.js';
import { gradeQuestion, submitExamAttempt } from '../services/exam-grading.service.js';
import { CertificateService } from '../services/certificate.service.js';
import { getFrontendUrl, getBackendUrl } from '../utils/url-helper.js';

const PUBLIC_EXAM_JWT_SECRET = process.env.PUBLIC_EXAM_JWT_SECRET || 'aems_public_exam_secret_key_2024';

// Middleware: verify candidate JWT for exam access
function verifyCandidateToken(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    req.candidate = null;
    return next();
  }
  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, PUBLIC_EXAM_JWT_SECRET);
    req.candidate = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ message: 'Invalid or expired session. Please login again.' });
  }
}

const router = express.Router();

// gradeQuestion moved to exam-grading.service.js

// 1. GET /api/public/exams/categories
router.get('/categories', async (req, res) => {
  try {
    const [categories] = await pool.query("SELECT * FROM public_exam_categories WHERE status = 'active' ORDER BY name ASC");
    res.json(categories);
  } catch (error) {
    console.error('Fetch categories error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// 2. GET /api/public/exams
router.get('/', async (req, res) => {
  try {
    const { category, search } = req.query;
    
    let query = `
      SELECT e.*, c.name as category_name, c.slug as category_slug
      FROM public_exams e
      JOIN public_exam_categories c ON e.category_id = c.id
      WHERE e.status = 'published' AND c.status = 'active'
    `;
    const params = [];

    if (category && category !== 'All') {
      query += ' AND (c.slug = ? OR c.id = ?)';
      params.push(category, category);
    }

    if (search) {
      query += ' AND (e.name LIKE ? OR e.description LIKE ?)';
      const searchPattern = `%${search}%`;
      params.push(searchPattern, searchPattern);
    }

    query += ' ORDER BY e.created_at DESC';

    const [exams] = await pool.query(query, params);
    res.json(exams);
  } catch (error) {
    console.error('Fetch exams error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /api/public/exams/terms-privacy
router.get('/terms-privacy', async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM system_config WHERE `key` IN ('terms_content', 'terms_version', 'privacy_content', 'privacy_version', 'talent_hunt_categories', 'talent_hunt_levels_1', 'talent_hunt_degrees', 'talent_hunt_courses', 'talent_hunt_levels_3', 'talent_hunt_competitive')");
    const config = {};
    rows.forEach(r => {
      config[r.key] = r.value;
    });

    const parseArray = (str, fallback) => {
      if (!str) return fallback;
      try { return JSON.parse(str); } catch (e) {
        if (typeof str === 'string') return str.split(',').map(s => s.trim()).filter(Boolean);
        return fallback;
      }
    };

    res.json({
      terms_content: config.terms_content || 'Default Terms & Conditions Content.',
      terms_version: config.terms_version || '1.0',
      privacy_content: config.privacy_content || 'Default Privacy Policy Content.',
      privacy_version: config.privacy_version || '1.0',
      talent_hunt_categories: parseArray(config.talent_hunt_categories, ['Level 1 – Higher Secondary', 'Level 2 – Degree Level', 'Level 3 – Masters / PhD', 'Level 4 – Industry Level']),
      talent_hunt_levels_1: parseArray(config.talent_hunt_levels_1, ['Higher Secondary 1st Year', 'Higher Secondary 2nd Year']),
      talent_hunt_degrees: parseArray(config.talent_hunt_degrees, ['Degree 1st Year', 'Degree 2nd Year', 'Degree 3rd Year', 'Degree 4th Year']),
      talent_hunt_courses: parseArray(config.talent_hunt_courses, ['Food Technology', 'Biotechnology', 'Biochemistry', 'Microbiology', 'Chemistry', 'Fisheries Science', 'Dairy Science', 'Home Science', 'Nutrition and Related Programs']),
      talent_hunt_levels_3: parseArray(config.talent_hunt_levels_3, ['Masters 1st Year', 'Masters 2nd Year', 'PhD']),
      talent_hunt_competitive: parseArray(config.talent_hunt_competitive, ['CUET', 'NET', 'NEET', 'JEE', 'OTHERS'])
    });
  } catch (error) {
    console.error('Fetch terms-privacy error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// 3. GET /api/public/exams/:slug
router.get('/:slug', async (req, res) => {
  try {
    const [exams] = await pool.query(`
      SELECT e.*, e.registration_status, c.name as category_name, c.slug as category_slug
      FROM public_exams e
      JOIN public_exam_categories c ON e.category_id = c.id
      WHERE e.slug = ? AND e.status = 'published' AND c.status = 'active'
    `, [req.params.slug]);

    if (exams.length === 0) {
      return res.status(404).json({ message: 'Exam not found' });
    }

    const exam = exams[0];
    res.json(exam);
  } catch (error) {
    console.error('Fetch exam error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Candidate Registration Selfie Upload — POST /api/public/exams/upload-selfie
const selfieStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const __filename = new URL(import.meta.url).pathname;
    let __dirname = path.dirname(__filename);
    if (process.platform === 'win32' && __dirname.startsWith('/')) __dirname = __dirname.substring(1);
    const dir = path.join(__dirname, '../../uploads/candidates');
    fs.promises.mkdir(dir, { recursive: true })
      .then(() => cb(null, dir))
      .catch((err) => cb(err));
  },
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    cb(null, `selfie-${timestamp}-${uuidv4().substring(0, 8)}.jpg`);
  }
});
const uploadSelfie = multer({ storage: selfieStorage });

router.post('/upload-selfie', uploadSelfie.single('image'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No image provided' });
    }
    const url = `/uploads/candidates/${req.file.filename}`;
    res.json({ message: 'Selfie uploaded successfully', url, filename: req.file.filename });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// CANDIDATE LOGIN — POST /api/public/exams/candidates/login
router.post('/candidates/login', async (req, res) => {
  try {
    const { email, password, exam_slug, is_status_check } = req.body;

    if (!email || !password || !exam_slug) {
      return res.status(400).json({ message: 'Email, password, and exam slug are required.' });
    }

    // Find exam by slug
    const [exams] = await pool.query(
      'SELECT id, name, slug, status, exam_start_date, exam_end_date, allow_retake, max_retakes, enable_proctoring FROM public_exams WHERE slug = ?',
      [exam_slug]
    );
    if (exams.length === 0) {
      return res.status(404).json({ message: 'Exam not found.' });
    }
    const exam = exams[0];

    // Check exam start date (Only for exam attempt login, NOT for face verification status check)
    if (!is_status_check && exam.exam_start_date && new Date() < new Date(exam.exam_start_date)) {
      const formattedDate = new Date(exam.exam_start_date).toLocaleString('en-US', {
        dateStyle: 'full',
        timeStyle: 'short'
      });
      return res.status(403).json({ 
        message: `This exam has not started yet. It is scheduled to begin on ${formattedDate}. Please come back then.`,
        code: 'EXAM_NOT_STARTED'
      });
    }

    // Check exam end date (Only for exam attempt login, NOT for face verification status check)
    if (!is_status_check && exam.exam_end_date && new Date() > new Date(exam.exam_end_date)) {
      const formattedDate = new Date(exam.exam_end_date).toLocaleString('en-US', {
        dateStyle: 'full',
        timeStyle: 'short'
      });
      return res.status(403).json({ 
        message: `This exam has already ended on ${formattedDate}. You can no longer take this exam.`,
        code: 'EXAM_ENDED'
      });
    }

    // Find candidate for this exam
    const [candidates] = await pool.query(
      'SELECT id, name, email, phone, password_hash, registration_status, metadata FROM public_exam_candidates WHERE email = ? AND exam_id = ?',
      [email.trim().toLowerCase(), exam.id]
    );

    if (candidates.length === 0) {
      return res.status(403).json({
        message: 'You are not registered for this examination. Please complete registration first.',
        code: 'NOT_REGISTERED'
      });
    }

    const candidate = candidates[0];

    // Verify password
    const isValid = await bcrypt.compare(password, candidate.password_hash);
    if (!isValid) {
      return res.status(401).json({ message: 'Invalid Email or Password.', code: 'INVALID_CREDENTIALS' });
    }

    // Update login stats
    try {
      await pool.query(
        'UPDATE public_exam_candidates SET login_count = IFNULL(login_count, 0) + 1, last_login_at = NOW() WHERE id = ?',
        [candidate.id]
      );
    } catch (e) {
      console.warn('Login stats update failed (missing columns?):', e.message);
    }

    // Check candidate previous attempts and retake eligibility
    const [candAttempts] = await pool.query(`
      SELECT id, status, session_expires_at, started_at
      FROM public_exam_attempts
      WHERE exam_id = ? AND candidate_id = ?
      ORDER BY started_at DESC
    `, [exam.id, candidate.id]);

    const activeAttempt = candAttempts.find(a => a.status === 'in_progress' && new Date(a.session_expires_at) > new Date());
    const completedAttempts = candAttempts.filter(a => a.status === 'submitted' || (a.status === 'in_progress' && new Date(a.session_expires_at) <= new Date()));
    const completedCount = completedAttempts.length;
    const latestAttempt = candAttempts[0] || null;

    let canAttempt = true;
    let attemptBlockReason = '';
    let attemptBlockCode = '';

    if (!activeAttempt && completedCount > 0) {
      if (!exam.allow_retake) {
        canAttempt = false;
        attemptBlockReason = 'You have already attempted this exam. Retakes are not allowed.';
        attemptBlockCode = 'RETAKES_NOT_ALLOWED';
      } else if (exam.max_retakes > 0) {
        const totalAllowed = 1 + Number(exam.max_retakes);
        if (completedCount >= totalAllowed) {
          canAttempt = false;
          attemptBlockReason = `You have reached the maximum allowed retakes (${exam.max_retakes}) for this exam.`;
          attemptBlockCode = 'MAX_RETAKES_REACHED';
        }
      }
    }

    // Issue JWT
    const token = jwt.sign(
      { candidateId: candidate.id, examId: exam.id, examSlug: exam.slug, name: candidate.name, email: candidate.email },
      PUBLIC_EXAM_JWT_SECRET,
      { expiresIn: '8h' }
    );

    const candMeta = (candidate.metadata && typeof candidate.metadata === 'string' ? JSON.parse(candidate.metadata) : candidate.metadata) || {};

    res.json({
      message: 'Login successful',
      token,
      candidate: {
        id: candidate.id,
        name: candidate.name,
        email: candidate.email,
        phone: candidate.phone,
        reference_photo_url: candMeta.reference_photo_url || null,
        reference_photo_urls: candMeta.reference_photo_urls || (candMeta.reference_photo_url ? [candMeta.reference_photo_url] : []),
        facial_descriptor: candMeta.facial_descriptor || null,
        facial_descriptors: candMeta.facial_descriptors || (candMeta.facial_descriptor ? [candMeta.facial_descriptor] : null)
      },
      exam: {
        id: exam.id,
        name: exam.name,
        slug: exam.slug,
        allow_retake: !!exam.allow_retake,
        max_retakes: exam.max_retakes || 0,
        enable_proctoring: !!exam.enable_proctoring
      },
      attempt_info: {
        can_attempt: canAttempt,
        attempt_block_reason: attemptBlockReason,
        attempt_block_code: attemptBlockCode,
        has_active_attempt: !!activeAttempt,
        active_attempt_id: activeAttempt?.id || null,
        completed_attempts_count: completedCount,
        latest_attempt_id: latestAttempt?.id || null
      }
    });
  } catch (error) {
    console.error('Candidate login error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// 3.4 POST /api/public/exams/:slug/send-otp
router.post('/:slug/send-otp', async (req, res) => {
  try {
    const { slug } = req.params;
    const { email, name } = req.body;

    if (!email) {
      return res.status(400).json({ message: 'Email is required' });
    }

    const [exams] = await pool.query('SELECT id, name, registration_status FROM public_exams WHERE slug = ?', [slug]);
    if (exams.length === 0) return res.status(404).json({ message: 'Exam not found' });
    if (exams[0].registration_status === 'closed') {
      return res.status(403).json({ message: 'Registrations are currently closed.' });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const redisKey = `exam_reg_otp:${slug}:${email.toLowerCase().trim()}`;
    
    await redis.setex(redisKey, 600, otp);

    const [tplRows] = await pool.query('SELECT subject, body FROM email_templates WHERE id = ?', ['exam_registration_otp']);
    let subject = tplRows[0].subject.replace(/{{exam_name}}/g, exams[0].name);
    
    const logoConfig = await ConfigService.getByKey('app_logo');
    const backendUrl = getBackendUrl(req);
    const logoUrl = logoConfig?.value ? (logoConfig.value.startsWith('http') ? logoConfig.value : `${backendUrl}${logoConfig.value}`) : '';

    let html = tplRows[0].body
      .replace(/{{name}}/g, name || 'Candidate')
      .replace(/{{exam_name}}/g, exams[0].name)
      .replace(/{{otp}}/g, otp)
      .replace(/{{brand_logo}}/g, logoUrl ? `<img src="${logoUrl}" alt="Logo" style="max-height: 50px; margin-bottom: 20px;" />` : '');

    // Send email asynchronously to prevent API timeouts on slow SMTP connections
    EmailService.sendEmail({
      to: email,
      subject: subject,
      html
    }).catch(err => console.error('Background OTP Email Error:', err));

    return res.json({ message: 'OTP sent successfully to your email.' });
  } catch (error) {
    console.error('Send OTP error:', error);
    res.status(500).json({ message: 'Failed to send OTP. Please try again later.' });
  }
});

// 3.5 POST /api/public/exams/:slug/register
router.post('/:slug/register', async (req, res) => {
  try {
    const { slug } = req.params;
    const { name, email, phone, password, country, state, city, qualification, college, course_stream, year_of_study, agreed_to_terms, otp, ...metadata } = req.body;

    if (!agreed_to_terms) {
      return res.status(400).json({ message: 'You must agree to the Terms & Conditions and Privacy Policy to continue.' });
    }
    
    if (!otp) {
      return res.status(400).json({ message: 'OTP is required. Please verify your email.' });
    }

    const [exams] = await pool.query('SELECT id, name, slug, status, registration_status, exam_start_date, duration_minutes FROM public_exams WHERE slug = ?', [slug]);
    if (exams.length === 0) {
      return res.status(404).json({ message: 'Exam not found' });
    }
    const exam = exams[0];

    // Block registration if closed
    if (exam.registration_status === 'closed') {
      return res.status(403).json({ message: 'Registrations for this examination are currently closed. Please contact the administrator.' });
    }

    // Check if candidate already registered for THIS exam
    const [existing] = await pool.query('SELECT id FROM public_exam_candidates WHERE email = ? AND exam_id = ?', [email, exam.id]);
    if (existing.length > 0) {
      return res.status(400).json({ message: 'You have already registered for this exam.' });
    }

    // Verify OTP
    const redisKey = `exam_reg_otp:${slug}:${email.toLowerCase().trim()}`;
    const storedOtp = await redis.get(redisKey);
    if (!storedOtp || storedOtp !== otp) {
      return res.status(400).json({ message: 'Invalid or expired OTP. Please request a new one.' });
    }

    // Fetch config versions
    const [configRows] = await pool.query("SELECT * FROM system_config WHERE `key` IN ('terms_version', 'privacy_version')");
    const config = {};
    configRows.forEach(r => { config[r.key] = r.value; });
    const termsVersion = config.terms_version || '1.0';
    const privacyVersion = config.privacy_version || '1.0';

    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(password, salt);
    const candidateId = uuidv4();
    const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || null;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(`
        INSERT INTO public_exam_candidates 
        (id, exam_id, name, email, phone, password_hash, country, state, city, qualification, college, course_stream, year_of_study, agreed_to_terms, metadata, registration_status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved')
      `, [candidateId, exam.id, name, email, phone, password_hash, country || null, state || null, city || null, qualification || null, college || null, course_stream || null, year_of_study || null, !!agreed_to_terms, Object.keys(metadata).length ? JSON.stringify(metadata) : null]);

      await connection.query(`
        INSERT INTO terms_privacy_acceptances (id, candidate_id, accepted_terms_version, accepted_privacy_version, ip_address)
        VALUES (?, ?, ?, ?, ?)
      `, [uuidv4(), candidateId, termsVersion, privacyVersion, clientIp]);

      await connection.commit();
    } catch (e) {
      await connection.rollback();
      throw e;
    } finally {
      connection.release();
    }
    
    // Clean up OTP
    await redis.del(redisKey);

    // Send Registration Success Email
    try {
      const loginUrl = `${getFrontendUrl(req)}/public-exams/${exam.slug}`;
      const examDate = exam.exam_start_date ? new Date(exam.exam_start_date).toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' }) : 'TBD';
      
      const [tplRows] = await pool.query('SELECT subject, body FROM email_templates WHERE id = ?', ['exam_registration_success']);
      let subject = tplRows[0].subject.replace(/{{exam_name}}/g, exam.name);
      
      const logoConfig = await ConfigService.getByKey('app_logo');
      const backendUrl = getBackendUrl(req);
      const logoUrl = logoConfig?.value ? (logoConfig.value.startsWith('http') ? logoConfig.value : `${backendUrl}${logoConfig.value}`) : '';

      let html = tplRows[0].body
        .replace(/{{name}}/g, name || 'Candidate')
        .replace(/{{exam_name}}/g, exam.name)
        .replace(/{{exam_date}}/g, examDate)
        .replace(/{{exam_duration}}/g, exam.duration_minutes || '--')
        .replace(/{{email}}/g, email)
        .replace(/{{password}}/g, password)
        .replace(/{{exam_link}}/g, loginUrl)
        .replace(/{{brand_logo}}/g, logoUrl ? `<img src="${logoUrl}" alt="Logo" style="max-height: 50px; margin-bottom: 20px;" />` : '');
      // Send email asynchronously to prevent API timeouts
      EmailService.sendEmail({
        to: email,
        subject: subject,
        html
      }).catch(err => console.error('Background Registration Email Error:', err));
    } catch (e) {
      console.warn('Failed to prepare registration success email:', e.message);
    }

    res.status(201).json({
      message: 'Registration Successful',
      candidate: {
        id: candidateId,
        name,
        email,
        exam_id: exam.id,
        exam_name: exam.name
      }
    });
  } catch (error) {
    console.error('Candidate registration error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// 4. POST /api/public/exams/:id/attempt  (requires candidate JWT)
router.post('/:id/attempt', verifyCandidateToken, async (req, res) => {
  try {
    const candidateFromToken = req.candidate;
    const examId = req.params.id;
    const { guest_name, guest_email, guest_phone, is_anonymous, candidate_id } = req.body;

    // If not anonymous, require valid candidate token
    if (!is_anonymous) {
      if (!candidateFromToken) {
        return res.status(401).json({ message: 'Authentication required. Please login to access this exam.' });
      }
      if (candidateFromToken.examId !== examId) {
        return res.status(403).json({ message: 'You are not authorised to access this exam. Please login with the correct credentials.' });
      }
    }

    const [exams] = await pool.query('SELECT * FROM public_exams WHERE id = ? AND status = ?', [examId, 'published']);
    if (exams.length === 0) {
      return res.status(404).json({ message: 'Exam not found or inactive' });
    }
    const exam = exams[0];

    // Check exam start and end dates
    if (exam.exam_start_date && new Date() < new Date(exam.exam_start_date)) {
      return res.status(403).json({ message: 'This exam has not started yet.' });
    }
    if (exam.exam_end_date && new Date() > new Date(exam.exam_end_date)) {
      return res.status(403).json({ message: 'This exam has already ended.' });
    }

    // Check Anonymous access restrictions
    if (!exam.anonymous_access && is_anonymous) {
      return res.status(400).json({ message: 'Anonymous access is disabled for this exam. Please provide registration details.' });
    }

    // Check attempts limit for registered candidates
    if (!is_anonymous && candidateFromToken?.candidateId) {
      const [existingAttempts] = await pool.query('SELECT COUNT(*) as count FROM public_exam_attempts WHERE exam_id = ? AND candidate_id = ?', [examId, candidateFromToken.candidateId]);
      if (existingAttempts[0].count > 0) {
        if (!exam.allow_retake) {
          return res.status(403).json({ message: 'You have already attempted this exam. Retakes are not allowed.' });
        }
        const totalAllowed = 1 + Number(exam.max_retakes || 0);
        if (exam.max_retakes > 0 && existingAttempts[0].count >= totalAllowed) {
          return res.status(403).json({ message: `You have reached the maximum allowed retakes (${exam.max_retakes}) for this exam.` });
        }
      }
    }

    // Input fields constraints checking
    if (!is_anonymous) {
      if (exam.require_name && !guest_name) {
        return res.status(400).json({ message: 'Candidate Name is required to start this exam.' });
      }
      if (exam.require_email && !guest_email) {
        return res.status(400).json({ message: 'Candidate Email is required to start this exam.' });
      }
      if (exam.require_mobile && !guest_phone) {
        return res.status(400).json({ message: 'Candidate Mobile Number is required to start this exam.' });
      }
    }

    // Compute Guest Name if anonymous
    let finalName = guest_name;
    if (is_anonymous || !guest_name) {
      const randNum = Math.floor(10000 + Math.random() * 90000);
      finalName = `Guest ${randNum}`;
    }

    const attemptId = uuidv4();
    const durationSec = exam.duration_minutes * 60;
    const sessionExpiresAt = new Date(Date.now() + (durationSec + 300) * 1000); // 5 min buffer

    // Insert attempt
    await pool.query(`
      INSERT INTO public_exam_attempts (id, exam_id, guest_name, guest_email, guest_phone, is_anonymous, started_at, status, answers_json, session_expires_at, candidate_id)
      VALUES (?, ?, ?, ?, ?, ?, NOW(), 'in_progress', '[]', ?, ?)
    `, [
      attemptId,
      examId,
      finalName,
      guest_email || null,
      guest_phone || null,
      !!is_anonymous,
      sessionExpiresAt,
      candidate_id || null
    ]);

    // If registered candidate has reference_photo_url, auto-log reference_face_registered event
    const effectiveCandidateId = candidate_id || candidateFromToken?.candidateId || null;
    if (effectiveCandidateId) {
      try {
        const [candRows] = await pool.query('SELECT metadata FROM public_exam_candidates WHERE id = ?', [effectiveCandidateId]);
        if (candRows.length > 0 && candRows[0].metadata) {
          const meta = typeof candRows[0].metadata === 'string' ? JSON.parse(candRows[0].metadata) : candRows[0].metadata;
          if (meta.reference_photo_url) {
            await pool.query(
              'INSERT INTO proctoring_events (id, attempt_id, type, metadata_json) VALUES (?, ?, ?, ?)',
              [uuidv4(), attemptId, 'reference_face_registered', JSON.stringify({ screenshot: meta.reference_photo_url, source: 'registration' })]
            );
          }
        }
      } catch (e) {
        console.warn('Failed to auto-log registration reference photo:', e.message);
      }
    }

    // Fetch questions from Question Bank pool
    let [allQuestions] = await pool.query(`
      SELECT id, question_text, type, options_json, marks, order_index
      FROM public_exam_questions
      WHERE exam_id = ?
      ORDER BY order_index ASC
    `, [examId]);

    // Random Question Sampling:
    // Randomly select exam.total_questions from the Question Bank (mandatory, no fallback)
    const targetCount = Number(exam.total_questions || 0);
    if (!targetCount || targetCount <= 0) {
      return res.status(400).json({ message: 'Exam total_questions is not configured. Please set Total Questions (> 0) for this exam.' });
    }
    let selectedQuestions = [...allQuestions];

    if (selectedQuestions.length > targetCount) {
      selectedQuestions.sort(() => Math.random() - 0.5);
      selectedQuestions = selectedQuestions.slice(0, targetCount);
    } else if (exam.randomize_questions) {
      selectedQuestions.sort(() => Math.random() - 0.5);
    }

    // Persist assigned question IDs for this attempt
    const assignedIds = selectedQuestions.map(q => q.id);
    await pool.query(
      'UPDATE public_exam_attempts SET assigned_question_ids = ? WHERE id = ?',
      [JSON.stringify(assignedIds), attemptId]
    );

    let formattedQuestions = selectedQuestions.map(q => {
      let opts = q.options_json ? (typeof q.options_json === 'string' ? JSON.parse(q.options_json) : q.options_json) : [];
      if (exam.randomize_options && Array.isArray(opts)) {
        opts = [...opts].sort(() => Math.random() - 0.5);
      }
      return {
        id: q.id,
        question_text: q.question_text,
        type: q.type,
        marks: q.marks,
        order_index: q.order_index,
        options: opts
      };
    });

    res.status(201).json({
      attempt_id: attemptId,
      guest_name: finalName,
      duration_seconds: durationSec,
      questions: formattedQuestions
    });
  } catch (error) {
    console.error('Create attempt error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// 5. POST /api/public/exams/attempts/:id/save
router.post('/attempts/:id/save', async (req, res) => {
  try {
    const { answers } = req.body;
    const attemptId = req.params.id;

    const [attempts] = await pool.query('SELECT status, session_expires_at FROM public_exam_attempts WHERE id = ?', [attemptId]);
    if (attempts.length === 0) {
      return res.status(404).json({ message: 'Attempt not found' });
    }

    if (attempts[0].status !== 'in_progress') {
      return res.status(400).json({ message: 'Exam has already been submitted' });
    }

    // Check expiration
    if (new Date() > new Date(attempts[0].session_expires_at)) {
      return res.status(400).json({ message: 'Exam session expired' });
    }

    await pool.query(
      'UPDATE public_exam_attempts SET answers_json = ? WHERE id = ?',
      [JSON.stringify(answers || []), attemptId]
    );

    res.json({ message: 'Answers saved successfully' });
  } catch (error) {
    console.error('Save answers error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// 6. POST /api/public/exams/attempts/:id/submit
router.post('/attempts/:id/submit', async (req, res) => {
  try {
    const attemptId = req.params.id;
    const { answers } = req.body; // Array of { question_id, answer }

    const result = await submitExamAttempt(attemptId, answers || []);

    res.json({
      message: 'Exam submitted successfully',
      ...result
    });
  } catch (error) {
    console.error('Submit exam error:', error);
    if (error.message === 'Attempt not found' || error.message === 'Attempt already submitted') {
      return res.status(400).json({ message: error.message });
    }
    res.status(500).json({ message: 'Internal server error' });
  }
});

// 7. GET /api/public/exams/attempts/:id/result
router.get('/attempts/:id/result', async (req, res) => {
  try {
    const attemptId = req.params.id;

    // Fetch attempt details and graded results
    const [results] = await pool.query(`
      SELECT r.*, a.guest_name, a.guest_email, a.is_anonymous, a.answers_json, a.assigned_question_ids, a.proctoring_status,
             e.name as exam_name, e.slug as exam_slug, e.passing_marks, e.total_marks, e.duration_minutes,
             e.show_correct_answers, e.show_explanations, e.allow_retake, e.enable_certificate, e.enable_proctoring
      FROM public_exam_results r
      JOIN public_exam_attempts a ON r.attempt_id = a.id
      JOIN public_exams e ON r.exam_id = e.id
      WHERE r.attempt_id = ?
    `, [attemptId]);

    if (results.length === 0) {
      return res.status(404).json({ message: 'Result not found for this attempt' });
    }

    const result = results[0];

    // Check if an issued certificate already exists for this attempt
    const [certs] = await pool.query(
      'SELECT pdf_url, certificate_number FROM public_exam_issued_certificates WHERE attempt_id = ? LIMIT 1',
      [attemptId]
    );
    const cert = certs[0] || null;

    // Fetch questions to render reviews (filtered to assigned questions for this attempt)
    const [allQuestions] = await pool.query(`
      SELECT id, question_text, type, options_json, correct_answer, explanation, marks
      FROM public_exam_questions
      WHERE exam_id = ?
      ORDER BY order_index ASC
    `, [result.exam_id]);

    let targetQuestions = allQuestions;
    if (result.assigned_question_ids) {
      try {
        const assignedIds = typeof result.assigned_question_ids === 'string'
          ? JSON.parse(result.assigned_question_ids)
          : result.assigned_question_ids;
        if (Array.isArray(assignedIds) && assignedIds.length > 0) {
          const idSet = new Set(assignedIds);
          targetQuestions = allQuestions.filter(q => idSet.has(q.id));
        }
      } catch (e) {
        console.warn('Failed to parse assigned_question_ids in result review:', e.message);
      }
    }

    const parsedAnswers = typeof result.answers_json === 'string' ? JSON.parse(result.answers_json) : (result.answers_json || []);

    const reviewQuestions = targetQuestions.map(q => {
      const gAns = parsedAnswers.find(ga => ga.question_id === q.id);
      
      const val = {
        id: q.id,
        question_text: q.question_text,
        type: q.type,
        options: q.options_json ? (typeof q.options_json === 'string' ? JSON.parse(q.options_json) : q.options_json) : [],
        marks: q.marks,
        guest_answer: gAns?.answer || null,
        is_correct: gradeQuestion(q.type, q.correct_answer, gAns?.answer)
      };

      // Security checking: hide answers and explanations if config specifies it
      if (result.show_correct_answers) {
        val.correct_answer = q.correct_answer;
      }
      if (result.show_explanations) {
        val.explanation = q.explanation;
      }

      return val;
    });

    const effectiveTotalMarks = targetQuestions.reduce((acc, q) => acc + (q.marks || 1), 0);

    res.json({
      result_id: result.id,
      attempt_id: result.attempt_id,
      guest_name: result.guest_name,
      is_anonymous: result.is_anonymous,
      exam_name: result.exam_name,
      exam_slug: result.exam_slug,
      score: result.score,
      total_marks: effectiveTotalMarks || result.total_marks,
      percentage: result.percentage,
      correct_answers: result.correct_answers,
      wrong_answers: result.wrong_answers,
      time_taken_seconds: result.time_taken_seconds,
      passed: !!result.passed,
      passing_marks: result.passing_marks,
      allow_retake: !!result.allow_retake,
      enable_certificate: !!result.enable_certificate,
      enable_proctoring: !!result.enable_proctoring,
      proctoring_status: result.proctoring_status || 'not_applicable',
      certificate_url: cert?.pdf_url || `/api/public/exams/attempts/${attemptId}/certificate`,
      certificate_number: cert?.certificate_number || null,
      questions: reviewQuestions
    });
  } catch (error) {
    console.error('Fetch result error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// 8. GET /api/public/exams/:id/leaderboard
router.get('/:id/leaderboard', async (req, res) => {
  try {
    const examId = req.params.id;
    const { filter = 'all' } = req.query;

    let dateConstraint = '';
    if (filter === 'week') {
      dateConstraint = 'AND r.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
    } else if (filter === 'month') {
      dateConstraint = 'AND r.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
    }

    const [scores] = await pool.query(`
      SELECT r.score, r.percentage, r.time_taken_seconds, a.guest_name, a.is_anonymous, r.created_at
      FROM public_exam_results r
      JOIN public_exam_attempts a ON r.attempt_id = a.id
      WHERE r.exam_id = ? ${dateConstraint}
      ORDER BY r.score DESC, r.time_taken_seconds ASC, r.created_at ASC
      LIMIT 10
    `, [examId]);

    const leaderboard = scores.map((s, idx) => ({
      rank: idx + 1,
      name: s.is_anonymous ? 'Anonymous User' : s.guest_name,
      score: s.score,
      percentage: s.percentage,
      time_taken_seconds: s.time_taken_seconds,
      date: s.created_at
    }));

    res.json(leaderboard);
  } catch (error) {
    console.error('Fetch leaderboard error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// 9. GET /api/public/exams/attempts/:id/certificate
router.get('/attempts/:id/certificate', async (req, res) => {
  try {
    const attemptId = req.params.id;

    // Fetch result & attempt details
    const [rows] = await pool.query(`
      SELECT r.*, a.guest_name, a.guest_email, a.proctoring_status, e.name as exam_name, e.total_marks, e.enable_certificate, e.enable_proctoring,
             COALESCE(e.qualification_number, q.qualification_number) as qualification_number,
             COALESCE(e.qualification_subtitle, q.subtitle) as qualification_subtitle,
             COALESCE(e.cpd_points, q.cpd_points, 18) as cpd_points,
             COALESCE(e.certificate_accent_color, q.certificate_accent_color) as certificate_accent_color
      FROM public_exam_results r
      JOIN public_exam_attempts a ON r.attempt_id = a.id
      JOIN public_exams e ON r.exam_id = e.id
      LEFT JOIN qualifications q ON e.qualification_id = q.id
      WHERE r.attempt_id = ?
    `, [attemptId]);

    if (rows.length === 0) {
      return res.status(404).json({ message: 'Attempt result not found' });
    }

    const data = rows[0];
    if (!data.passed) {
      return res.status(400).json({ message: 'Certificate only available for passed exams' });
    }

    if (!data.enable_certificate) {
      return res.status(400).json({ message: 'Certificates are disabled for this exam' });
    }

    // If proctored and still pending review, hold certificate until approved
    if (data.enable_proctoring && data.proctoring_status === 'pending_review') {
      return res.status(403).json({
        message: 'Your exam is currently undergoing AI Proctoring Audit Review. Certificate will be available once the session is approved.'
      });
    }

    // 1. Check if an issued certificate already exists in public_exam_issued_certificates
    const [issued] = await pool.query(
      'SELECT * FROM public_exam_issued_certificates WHERE attempt_id = ?',
      [attemptId]
    );

    if (issued.length > 0 && issued[0].pdf_url) {
      const relPath = issued[0].pdf_url.startsWith('/') ? issued[0].pdf_url : '/' + issued[0].pdf_url;
      const fullPath = path.join(process.cwd(), relPath);
      if (fs.existsSync(fullPath)) {
        return res.download(fullPath, `GSFIN-Certificate-${issued[0].certificate_number || attemptId}.pdf`);
      }
    }

    // 2. Generate official GSFIN Certificate
    const finalCandidateName = data.guest_name || 'Candidate';
    const finalExamName = data.exam_name || 'GSFIN Certification';

    let logoAbsPath = null;
    try {
      const [[logoRow]] = await pool.query("SELECT `value` FROM system_config WHERE `key` = 'certificate_logo'");
      if (logoRow && logoRow.value) {
        const rel = logoRow.value.startsWith('/') ? logoRow.value : '/' + logoRow.value;
        const abs = path.join(process.cwd(), rel);
        if (fs.existsSync(abs)) logoAbsPath = abs;
      }
    } catch (_) {}

    const certMeta = {
      qualificationNumber: data.qualification_number || '',
      qualificationSubtitle: data.qualification_subtitle || '',
      cpdPoints: Number(data.cpd_points ?? 18),
      accentColor: data.certificate_accent_color || null,
      achievement: Number(data.percentage || 0) >= 75 ? 'DISTINCTION' : 'PASS',
    };

    const { buffer, pdfUrl, certificateNumber } = await CertificateService.generateParticipationCertificate(
      finalCandidateName,
      finalExamName,
      new Date(),
      logoAbsPath,
      null,
      certMeta
    );

    // Save issued certificate record
    const certId = uuidv4();
    try {
      await pool.query(`
        INSERT INTO public_exam_issued_certificates 
          (id, exam_id, attempt_id, candidate_name, candidate_email, pdf_url, certificate_number, qualification_number, qualification_subtitle, cpd_points, achievement, certificate_accent_color)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          pdf_url = VALUES(pdf_url),
          certificate_number = VALUES(certificate_number),
          qualification_number = VALUES(qualification_number),
          qualification_subtitle = VALUES(qualification_subtitle),
          cpd_points = VALUES(cpd_points),
          achievement = VALUES(achievement),
          certificate_accent_color = VALUES(certificate_accent_color)
      `, [
        certId, data.exam_id, attemptId, finalCandidateName, data.guest_email || 'candidate@gsfin.org',
        pdfUrl, certificateNumber, certMeta.qualificationNumber || null, certMeta.qualificationSubtitle || null,
        certMeta.cpdPoints, certMeta.achievement, certMeta.accentColor
      ]);
    } catch (saveErr) {
      try {
        await pool.query(`
          INSERT INTO public_exam_issued_certificates 
            (id, exam_id, attempt_id, candidate_name, candidate_email, pdf_url, certificate_number)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE pdf_url = VALUES(pdf_url), certificate_number = VALUES(certificate_number)
        `, [certId, data.exam_id, attemptId, finalCandidateName, data.guest_email || 'candidate@gsfin.org', pdfUrl, certificateNumber]);
      } catch (e2) {
        console.warn('Failed to save public_exam_issued_certificates record:', e2.message);
      }
    }

    const generatedPath = path.join(process.cwd(), pdfUrl.startsWith('/') ? pdfUrl : '/' + pdfUrl);
    if (fs.existsSync(generatedPath)) {
      return res.download(generatedPath, `GSFIN-Certificate-${certificateNumber || attemptId}.pdf`);
    } else {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="GSFIN-Certificate-${certificateNumber || attemptId}.pdf"`);
      return res.send(buffer);
    }
  } catch (error) {
    console.error('Certificate error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// 10. PUT /api/public/exams/attempts/:id/guest-info
router.put('/attempts/:id/guest-info', async (req, res) => {
  try {
    const { guest_name, guest_email, guest_phone } = req.body;
    const attemptId = req.params.id;

    if (!guest_name) {
      return res.status(400).json({ message: 'Name is required' });
    }

    await pool.query(`
      UPDATE public_exam_attempts 
      SET guest_name = ?, guest_email = ?, guest_phone = ?, is_anonymous = false
      WHERE id = ?
    `, [guest_name, guest_email, guest_phone, attemptId]);

    res.json({ message: 'Guest info updated successfully' });
  } catch (error) {
    console.error('Update guest info error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// ─── CANDIDATE SINGLE-USE FACE RE-ENROLLMENT ENDPOINTS ──────────────────────

// 11. GET /api/public/exams/candidates/validate-re-enroll-token
router.get('/candidates/validate-re-enroll-token', async (req, res) => {
  try {
    const { token } = req.query;
    if (!token) return res.status(400).json({ valid: false, message: 'Token is required' });

    const [rows] = await pool.query(
      'SELECT c.id, c.name, c.email, c.metadata, e.id as exam_id, e.name as exam_name, e.slug as exam_slug FROM public_exam_candidates c JOIN public_exams e ON c.exam_id = e.id'
    );

    let foundCandidate = null;
    for (const c of rows) {
      if (!c.metadata) continue;
      const meta = typeof c.metadata === 'string' ? JSON.parse(c.metadata) : c.metadata;
      if (meta.re_enroll_token === token) {
        foundCandidate = { candidate: c, meta };
        break;
      }
    }

    if (!foundCandidate) {
      return res.status(404).json({ valid: false, message: 'This re-enrollment link is invalid or has expired.' });
    }

    const { candidate, meta } = foundCandidate;

    if (meta.re_enroll_token_used) {
      return res.status(400).json({ valid: false, message: 'This single-use re-enrollment link has already been used. Please request a new link from the administrator.' });
    }

    if (meta.re_enroll_token_expires_at) {
      const expTime = new Date(meta.re_enroll_token_expires_at).getTime();
      if (!isNaN(expTime) && Date.now() > expTime) {
        return res.status(400).json({ valid: false, message: 'This single-use re-enrollment link has expired (48 hours validity). Please request a new link from your administrator.' });
      }
    }

    res.json({
      valid: true,
      candidate: { id: candidate.id, name: candidate.name, email: candidate.email },
      exam: { id: candidate.exam_id, name: candidate.exam_name, slug: candidate.exam_slug },
      expires_at: meta.re_enroll_token_expires_at
    });
  } catch (error) {
    console.error('Validate re-enroll token error:', error);
    res.status(500).json({ valid: false, message: 'Internal server error' });
  }
});

// 12. POST /api/public/exams/candidates/re-enroll-verify-credentials
router.post('/candidates/re-enroll-verify-credentials', async (req, res) => {
  try {
    const { token, email, password } = req.body;
    if (!token) {
      return res.status(400).json({ valid: false, message: 'Re-enrollment token is required.' });
    }
    if (!password) {
      return res.status(400).json({ valid: false, message: 'Password is required to authenticate.' });
    }

    const [rows] = await pool.query(
      'SELECT c.id, c.name, c.email, c.phone, c.password_hash, c.metadata, e.id as exam_id, e.name as exam_name, e.slug as exam_slug FROM public_exam_candidates c JOIN public_exams e ON c.exam_id = e.id'
    );

    let targetCandidate = null;
    let targetMeta = null;

    for (const c of rows) {
      if (!c.metadata) continue;
      const meta = typeof c.metadata === 'string' ? JSON.parse(c.metadata) : c.metadata;
      if (meta.re_enroll_token === token) {
        targetCandidate = c;
        targetMeta = meta;
        break;
      }
    }

    if (!targetCandidate || !targetMeta) {
      return res.status(404).json({ valid: false, message: 'This re-enrollment link is invalid or has expired.' });
    }

    if (targetMeta.re_enroll_token_used) {
      return res.status(400).json({ valid: false, message: 'This single-use re-enrollment link has already been used. Please request a new link from the administrator.' });
    }

    if (targetMeta.re_enroll_token_expires_at) {
      const expTime = new Date(targetMeta.re_enroll_token_expires_at).getTime();
      if (!isNaN(expTime) && Date.now() > expTime) {
        return res.status(400).json({ valid: false, message: 'This single-use re-enrollment link has expired (48 hours validity). Please request a new link from your administrator.' });
      }
    }

    // Verify email/identifier if provided
    if (email && email.trim()) {
      const input = email.trim().toLowerCase();
      const candEmail = (targetCandidate.email || '').toLowerCase();
      const candPhone = (targetCandidate.phone || '').toLowerCase();
      if (input !== candEmail && input !== candPhone) {
        return res.status(401).json({ valid: false, message: 'The entered Username/Email does not match this re-enrollment link recipient.' });
      }
    }

    // Verify password against bcrypt hash
    const isValid = await bcrypt.compare(password, targetCandidate.password_hash);
    if (!isValid) {
      return res.status(401).json({ valid: false, message: 'Invalid Password. Please enter the password you created during registration.' });
    }

    res.json({
      valid: true,
      message: 'Candidate credentials verified successfully.',
      candidate: {
        id: targetCandidate.id,
        name: targetCandidate.name,
        email: targetCandidate.email,
        phone: targetCandidate.phone
      },
      exam: {
        id: targetCandidate.exam_id,
        name: targetCandidate.exam_name,
        slug: targetCandidate.exam_slug
      }
    });
  } catch (error) {
    console.error('Re-enroll verify credentials error:', error);
    res.status(500).json({ valid: false, message: 'Internal server error' });
  }
});

// 13. POST /api/public/exams/candidates/re-enroll-face
router.post('/candidates/re-enroll-face', async (req, res) => {
  try {
    const { token, reference_photo_url, reference_photo_urls, facial_descriptor, facial_descriptors } = req.body;
    if (!token || !facial_descriptor) {
      return res.status(400).json({ message: 'Token and facial descriptor are required.' });
    }

    const [rows] = await pool.query('SELECT id, metadata FROM public_exam_candidates');
    let targetCandidate = null;
    let targetMeta = null;

    for (const c of rows) {
      if (!c.metadata) continue;
      const meta = typeof c.metadata === 'string' ? JSON.parse(c.metadata) : c.metadata;
      if (meta.re_enroll_token === token) {
        targetCandidate = c;
        targetMeta = meta;
        break;
      }
    }

    if (!targetCandidate || !targetMeta) {
      return res.status(404).json({ message: 'Invalid or expired re-enrollment token.' });
    }

    if (targetMeta.re_enroll_token_used) {
      return res.status(400).json({ message: 'This re-enrollment link was already consumed. Please request a new link from admin.' });
    }

    if (targetMeta.re_enroll_token_expires_at) {
      const expTime = new Date(targetMeta.re_enroll_token_expires_at).getTime();
      if (!isNaN(expTime) && Date.now() > expTime) {
        return res.status(400).json({ message: 'This single-use face re-enrollment link has expired (48 hours validity). Please request a new link from your exam administrator.' });
      }
    }

    // Update candidate metadata with new face profile and IMMEDIATELY CONSUME TOKEN
    targetMeta.reference_photo_url = reference_photo_url || targetMeta.reference_photo_url;
    if (reference_photo_urls) targetMeta.reference_photo_urls = reference_photo_urls;
    targetMeta.facial_descriptor = facial_descriptor;
    if (facial_descriptors) targetMeta.facial_descriptors = facial_descriptors;
    targetMeta.re_enroll_token_used = true;
    delete targetMeta.re_enroll_token; // Permanently consume token

    await pool.query('UPDATE public_exam_candidates SET metadata = ? WHERE id = ?', [JSON.stringify(targetMeta), targetCandidate.id]);

    res.json({ message: 'Face profile successfully re-enrolled and updated!' });
  } catch (error) {
    console.error('Re-enroll face error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

export default router;
