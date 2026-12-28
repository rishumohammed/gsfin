import express from 'express';
import bcrypt from 'bcryptjs';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../db/connection.js';
import { authenticateJWT, authorizeRoles } from '../middleware/auth.js';
import emailService from '../services/email.service.js';
import { WalletService } from '../services/wallet.service.js';
import { CertificateService, normalizeHexColor } from '../services/certificate.service.js';
import { ensureLegacyCertificatesTable, bulkImportLegacyCertificates, parseLegacyIssueDate } from '../services/legacy-certificates.service.js';
import { getFrontendUrl } from '../utils/url-helper.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

let orgTableEnsured = false;
export async function ensurePartnerConfig() {
  try {
    const defaultCountries = JSON.stringify([
      "India", "United Arab Emirates", "Saudi Arabia", "Qatar", "Oman",
      "Kuwait", "Bahrain", "United Kingdom", "United States", "Singapore",
      "Malaysia", "Australia", "Canada", "Germany", "Egypt", "South Africa"
    ]);
    const defaultPrograms = JSON.stringify([
      "CODEX HACCP", "ISO 22000 Food Safety", "Food Safety Manager",
      "Halal Audit Certification", "BRCGS Global Standard", "FSSC 22000 Lead Auditor",
      "Food Science & Technology", "GHP & GMP Foundation"
    ]);

    await pool.query(
      `INSERT IGNORE INTO system_config (\`key\`, \`value\`, \`group\`, is_sensitive) VALUES 
       ('partner_countries', ?, 'partner', 0),
       ('partner_training_programs', ?, 'partner', 0)`,
      [defaultCountries, defaultPrograms]
    );
  } catch (err) {
    // Non-fatal if system_config table not yet initialized or already exists
  }
}

export async function ensureOrganizationsColumns() {
  if (orgTableEnsured) return;
  try {
    const columns = [
      { name: 'country', def: "VARCHAR(100) DEFAULT 'Global Jurisdiction'" },
      { name: 'city', def: "VARCHAR(100) DEFAULT 'International'" },
      { name: 'institution_type', def: "VARCHAR(100) DEFAULT 'Authorized Training Center'" },
      { name: 'programs', def: "JSON NULL" }
    ];
    for (const col of columns) {
      try {
        await pool.query(`ALTER TABLE organizations ADD COLUMN ${col.name} ${col.def}`);
      } catch (err) {
        // Ignored if column already exists (ER_DUP_FIELDNAME / 1060)
      }
    }

    // Ensure token_purchase_requests table exists
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS token_purchase_requests (
          id CHAR(36) PRIMARY KEY,
          org_id CHAR(36) NOT NULL,
          package_id CHAR(36) NOT NULL,
          token_count INT NOT NULL DEFAULT 0,
          amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
          requested_by_user_id CHAR(36) NULL,
          status ENUM('pending', 'approved', 'rejected') DEFAULT 'pending',
          payment_reference VARCHAR(255) NULL,
          admin_notes TEXT NULL,
          approved_by_user_id CHAR(36) NULL,
          approved_at DATETIME NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_tpr_org (org_id),
          INDEX idx_tpr_status (status),
          INDEX idx_tpr_package (package_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);
    } catch (err) {
      console.error('Failed to ensure token_purchase_requests table:', err);
    }

    await ensurePartnerConfig();
    orgTableEnsured = true;
  } catch (err) {
    console.error('Error ensuring organizations columns:', err);
  }
}

// Require admin roles for all routes in this router
router.use(authenticateJWT, authorizeRoles('super_admin', 'main_admin', 'sub_admin', 'admin'));

// ─── 1. Real-Time Read-Only Dashboard & Reporting ───────────────────────────

router.get('/dashboard/overview', async (req, res) => {
  try {
    const [[metrics]] = await pool.query(`
      SELECT 
        (SELECT COUNT(*) FROM organizations) as totalSubCenters,
        (SELECT COUNT(*) FROM batches WHERE status = 'open') as activeBatches,
        (SELECT COALESCE(SUM(tokens_purchased), 0) FROM sub_center_wallets) as totalTokensSold,
        (SELECT COALESCE(SUM(tokens_used), 0) FROM sub_center_wallets) as totalTokensConsumed,
        (SELECT COUNT(*) FROM token_purchase_requests WHERE status = 'pending') as pendingTokenRequests
    `);

    const [recentBatches] = await pool.query(`
      SELECT b.*, o.name as org_name, e.name as exam_name,
             COUNT(ea.id) as student_count,
             SUM(CASE WHEN ea.status = 'passed' THEN 1 ELSE 0 END) as passed_count,
             SUM(CASE WHEN ea.status = 'failed' THEN 1 ELSE 0 END) as failed_count,
             SUM(CASE WHEN ea.status = 'in_progress' THEN 1 ELSE 0 END) as in_progress_count
      FROM batches b
      JOIN organizations o ON b.org_id = o.id
      JOIN exams e ON b.exam_id = e.id
      LEFT JOIN exam_assignments ea ON b.id = ea.batch_id
      GROUP BY b.id
      ORDER BY b.created_at DESC
      LIMIT 20
    `);

    res.json({
      metrics: {
        totalSubCenters: Number(metrics.totalSubCenters) || 0,
        activeBatches: Number(metrics.activeBatches) || 0,
        totalTokensSold: Number(metrics.totalTokensSold) || 0,
        totalTokensConsumed: Number(metrics.totalTokensConsumed) || 0,
        pendingTokenRequests: Number(metrics.pendingTokenRequests) || 0
      },
      recentBatches
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/reports/analytics', async (req, res) => {
  try {
    // 1. Overview KPIs
    const [[overview]] = await pool.query(`
      SELECT 
        (SELECT COUNT(*) FROM public_exams WHERE deleted_at IS NULL) as total_exams,
        (SELECT COUNT(*) FROM public_exam_attempts) as total_attempts,
        (SELECT COUNT(*) FROM public_exam_attempts WHERE is_passed = TRUE) as passed_attempts,
        (SELECT COUNT(*) FROM public_exam_issued_certificates) as total_certificates,
        (SELECT COUNT(*) FROM qualifications WHERE deleted_at IS NULL) as total_qualifications,
        (SELECT COUNT(*) FROM organizations) as total_sub_centers,
        (SELECT COALESCE(SUM(tokens_purchased), 0) FROM sub_center_wallets) as tokens_purchased,
        (SELECT COALESCE(SUM(tokens_used), 0) FROM sub_center_wallets) as tokens_used,
        (SELECT COUNT(*) FROM proctoring_events) as proctoring_incidents
    `);

    // 2. Exam performance breakdown
    const [examBreakdown] = await pool.query(`
      SELECT e.id, e.name as title, e.category_id,
             COUNT(pea.id) as total_attempts,
             SUM(CASE WHEN pea.is_passed = 1 THEN 1 ELSE 0 END) as passed_count,
             SUM(CASE WHEN pea.is_passed = 0 THEN 1 ELSE 0 END) as failed_count,
             ROUND(AVG(pea.score_percentage), 1) as avg_score
      FROM public_exams e
      LEFT JOIN public_exam_attempts pea ON e.id = pea.exam_id
      WHERE e.deleted_at IS NULL
      GROUP BY e.id
      ORDER BY total_attempts DESC
      LIMIT 15
    `);

    // 3. Sub-center partner breakdown
    const [partnerBreakdown] = await pool.query(`
      SELECT o.id, o.name, o.code, o.city, o.country,
             COALESCE(SUM(w.tokens_remaining), 0) as tokens_remaining,
             COALESCE(SUM(w.tokens_purchased), 0) as tokens_purchased,
             COALESCE(SUM(w.tokens_used), 0) as tokens_used,
             (SELECT COUNT(*) FROM batches b WHERE b.org_id = o.id) as batch_count
      FROM organizations o
      LEFT JOIN sub_center_wallets w ON o.id = w.org_id
      GROUP BY o.id
      ORDER BY tokens_purchased DESC
      LIMIT 15
    `);

    // 4. Certificates by qualification standard
    const [certBreakdown] = await pool.query(`
      SELECT COALESCE(e.name, 'Public Exam') as qualification_name,
             COUNT(c.id) as total_issued,
             COUNT(c.id) as active_count,
             0 as revoked_count
      FROM public_exam_issued_certificates c
      JOIN public_exams e ON c.exam_id = e.id
      GROUP BY e.name
      ORDER BY total_issued DESC
    `);

    // 5. Monthly Exam Attempt Velocity
    const [monthlyTrend] = await pool.query(`
      SELECT 
        DATE_FORMAT(completed_at, '%b %Y') as month_label,
        COUNT(*) as total_attempts,
        SUM(CASE WHEN is_passed = 1 THEN 1 ELSE 0 END) as passed_attempts
      FROM public_exam_attempts
      WHERE completed_at >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
      GROUP BY DATE_FORMAT(completed_at, '%Y-%m'), DATE_FORMAT(completed_at, '%b %Y')
      ORDER BY MIN(completed_at) ASC
    `);

    res.json({
      overview: {
        total_exams: Number(overview.total_exams) || 0,
        total_attempts: Number(overview.total_attempts) || 0,
        passed_attempts: Number(overview.passed_attempts) || 0,
        pass_rate: overview.total_attempts > 0
          ? Math.round((overview.passed_attempts / overview.total_attempts) * 100)
          : 0,
        total_certificates: Number(overview.total_certificates) || 0,
        total_qualifications: Number(overview.total_qualifications) || 0,
        total_sub_centers: Number(overview.total_sub_centers) || 0,
        tokens_purchased: Number(overview.tokens_purchased) || 0,
        tokens_used: Number(overview.tokens_used) || 0,
        proctoring_incidents: Number(overview.proctoring_incidents) || 0
      },
      examBreakdown,
      partnerBreakdown,
      certBreakdown,
      monthlyTrend
    });
  } catch (error) {
    console.error('Error fetching analytics report:', error);
    res.status(500).json({ message: error.message });
  }
});

router.get('/audit-transactions', async (req, res) => {
  try {
    const [transactions] = await pool.query(`
      SELECT tt.*, o.name as org_name, tp.name as package_name
      FROM token_transactions tt
      JOIN organizations o ON tt.org_id = o.id
      LEFT JOIN sub_center_wallets w ON tt.wallet_id = w.id
      LEFT JOIN token_packages tp ON w.package_id = tp.id
      ORDER BY tt.created_at DESC
      LIMIT 100
    `);
    res.json(transactions);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ─── 2. Sub-Center Management ────────────────────────────────────────────────

router.get('/organizations', async (req, res) => {
  try {
    await ensureOrganizationsColumns();
    const [orgs] = await pool.query(`
      SELECT o.*, 
             COALESCE(w.tokens_remaining, 0) as tokens_remaining,
             COALESCE(w.tokens_purchased, 0) as tokens_purchased,
             COALESCE(w.tokens_used, 0) as tokens_used,
             COALESCE(stats.attended_students, 0) as attended_students,
             COALESCE(stats.passed_students, 0) as passed_students,
             COALESCE(stats.total_enrolled, 0) as total_enrolled
      FROM organizations o
      LEFT JOIN (
        SELECT org_id,
               SUM(tokens_remaining) as tokens_remaining,
               SUM(tokens_purchased) as tokens_purchased,
               SUM(tokens_used) as tokens_used
        FROM sub_center_wallets
        GROUP BY org_id
      ) w ON o.id = w.org_id
      LEFT JOIN (
        SELECT b.org_id,
               COUNT(ea.id) as total_enrolled,
               SUM(CASE WHEN ea.attempts_used > 0 OR ea.status IN ('passed', 'failed', 'in_progress') THEN 1 ELSE 0 END) as attended_students,
               SUM(CASE WHEN ea.status = 'passed' THEN 1 ELSE 0 END) as passed_students
        FROM batches b
        JOIN exam_assignments ea ON b.id = ea.batch_id
        GROUP BY b.org_id
      ) stats ON o.id = stats.org_id
      ORDER BY o.created_at DESC
    `);
    res.json(orgs);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/organizations/:id', async (req, res) => {
  try {
    const [[org]] = await pool.query(`
      SELECT o.*, 
             COALESCE(SUM(w.tokens_remaining), 0) as tokens_remaining,
             COALESCE(SUM(w.tokens_purchased), 0) as tokens_purchased,
             COALESCE(SUM(w.tokens_used), 0) as tokens_used
      FROM organizations o
      LEFT JOIN sub_center_wallets w ON o.id = w.org_id
      WHERE o.id = ?
      GROUP BY o.id
    `, [req.params.id]);

    if (!org) {
      return res.status(404).json({ message: 'Partner center organization not found.' });
    }

    const [batches] = await pool.query(`
      SELECT b.*, e.name as exam_name,
             COUNT(ea.id) as student_count,
             SUM(CASE WHEN ea.status = 'passed' THEN 1 ELSE 0 END) as passed_count,
             SUM(CASE WHEN ea.status = 'failed' THEN 1 ELSE 0 END) as failed_count,
             SUM(CASE WHEN ea.status = 'in_progress' THEN 1 ELSE 0 END) as in_progress_count
      FROM batches b
      JOIN exams e ON b.exam_id = e.id
      LEFT JOIN exam_assignments ea ON b.id = ea.batch_id
      WHERE b.org_id = ?
      GROUP BY b.id
      ORDER BY b.created_at DESC
    `, [req.params.id]);

    const [transactions] = await pool.query(`
      SELECT tt.*, tp.name as package_name
      FROM token_transactions tt
      LEFT JOIN sub_center_wallets w ON tt.wallet_id = w.id
      LEFT JOIN token_packages tp ON w.package_id = tp.id
      WHERE tt.org_id = ?
      ORDER BY tt.created_at DESC
      LIMIT 50
    `, [req.params.id]);

    const [staff] = await pool.query(`
      SELECT id, name, email, role, status, IF(status = 'active', 1, 0) as is_active, created_at
      FROM users
      WHERE org_id = ?
      ORDER BY created_at DESC
    `, [req.params.id]);

    const [tokenRequests] = await pool.query(`
      SELECT r.*, tp.name as package_name, u.name as requested_by_name, admin_u.name as approved_by_name
      FROM token_purchase_requests r
      JOIN token_packages tp ON r.package_id = tp.id
      LEFT JOIN users u ON r.requested_by_user_id = u.id
      LEFT JOIN users admin_u ON r.approved_by_user_id = admin_u.id
      WHERE r.org_id = ?
      ORDER BY r.created_at DESC
    `, [req.params.id]);

    res.json({
      organization: org,
      batches: batches || [],
      transactions: transactions || [],
      staff: staff || [],
      tokenRequests: tokenRequests || []
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.get('/batches/:id', async (req, res) => {
  try {
    const [batches] = await pool.query(
      `SELECT b.*, o.name as org_name, o.contact_email, o.contact_phone, o.city, o.country, e.name as exam_name, e.duration_minutes 
       FROM batches b
       JOIN organizations o ON b.org_id = o.id
       JOIN exams e ON b.exam_id = e.id
       WHERE b.id = ?`,
      [req.params.id]
    );
    if (batches.length === 0) return res.status(404).json({ message: 'Batch not found.' });

    const [assignments] = await pool.query(
      `SELECT ea.*, s.name as student_name, s.email as student_email, s.phone as student_phone, s.face_photo,
              c.id as certificate_id, c.pdf_url as certificate_url,
              COALESCE(c.certificate_number, c.cert_number, CONCAT('CERT-', UPPER(SUBSTRING(c.id, 1, 8)))) as certificate_number,
              c.issued_at, COALESCE(c.status, 'active') as cert_status,
              (SELECT id FROM exam_attempts WHERE assignment_id = ea.id ORDER BY started_at DESC LIMIT 1) as attempt_id
       FROM exam_assignments ea
       JOIN students s ON ea.student_id = s.id
       LEFT JOIN certificates c ON ea.id = c.assignment_id
       WHERE ea.batch_id = ?
       ORDER BY s.name ASC`,
      [req.params.id]
    );

    const stats = {
      total_candidates: assignments.length,
      passed_count: assignments.filter(a => a.status === 'passed').length,
      failed_count: assignments.filter(a => a.status === 'failed').length,
      in_progress_count: assignments.filter(a => a.status === 'in_progress').length,
      not_started_count: assignments.filter(a => a.status === 'not_started').length,
      certified_count: assignments.filter(a => !!a.certificate_number).length
    };

    res.json({ batch: batches[0], assignments, stats });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/organizations', async (req, res) => {
  const { name, contact_email, contact_phone, country, city, institution_type, programs, initial_password } = req.body;
  if (!name || !contact_email) {
    return res.status(400).json({ message: 'Name and contact email are required.' });
  }

  await ensureOrganizationsColumns();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const id = uuidv4();
    const programsJson = typeof programs === 'string' ? programs : JSON.stringify(programs || ['CODEX HACCP', 'ISO 22000']);
    await connection.query(
      `INSERT INTO organizations (id, name, contact_email, contact_phone, country, city, institution_type, programs, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
      [id, name, contact_email, contact_phone || null, country || 'Global Jurisdiction', city || 'International', institution_type || 'Authorized Training Center', programsJson]
    );

    // Auto-provision initial wallet with 0 tokens if not existing
    const walletId = uuidv4();
    await connection.query(
      `INSERT INTO sub_center_wallets (id, org_id, package_id, tokens_purchased, tokens_used, tokens_remaining)
       VALUES (?, ?, 'tp-starter-50', 0, 0, 0)`,
      [walletId, id]
    );

    // Check if user already exists
    const [existingUsers] = await connection.query('SELECT id FROM users WHERE email = ?', [contact_email]);
    let tempPassword = initial_password || `GSFIN-${Math.random().toString(36).slice(-8).toUpperCase()}`;

    if (existingUsers.length === 0) {
      const userId = uuidv4();
      const hashedPassword = await bcrypt.hash(tempPassword, 10);
      await connection.query(
        `INSERT INTO users (id, role, org_id, name, email, password_hash, phone, status, force_password_change)
         VALUES (?, 'sub_center_staff', ?, ?, ?, ?, ?, 'active', TRUE)`,
        [userId, id, `${name} Administrator`, contact_email, hashedPassword, contact_phone || null]
      );
      await connection.query('INSERT IGNORE INTO user_profiles (user_id) VALUES (?)', [userId]);
    } else {
      await connection.query('UPDATE users SET org_id = ?, role = "sub_center_staff" WHERE email = ?', [id, contact_email]);
    }

    await connection.commit();

    // Send credentials email
    try {
      const loginUrl = `${getFrontendUrl(req)}/login`;
      await emailService.sendMail({
        to: contact_email,
        subject: 'Welcome to GSFIN Partner Portal - Your Account Credentials',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; color: #1E293B; line-height: 1.6;">
            <h2 style="color: #E31B23; margin-top: 0;">Welcome to GSFIN Partner Network</h2>
            <p>Dear ${name} Team,</p>
            <p>Your Authorized Partner Center has been approved and registered on the GSFIN International Examination & Certification Platform.</p>
            <div style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 18px; margin: 20px 0;">
              <p style="margin: 0 0 8px 0;"><strong>Portal Login URL:</strong> <a href="${loginUrl}" style="color: #2563EB;">${loginUrl}</a></p>
              <p style="margin: 0 0 8px 0;"><strong>Username / Email:</strong> ${contact_email}</p>
              <p style="margin: 0;"><strong>Temporary Password:</strong> <code style="background: #E2E8F0; padding: 3px 8px; border-radius: 4px; font-size: 1.15em; color: #0F172A; font-weight: bold;">${tempPassword}</code></p>
            </div>
            <p>Please log in and update your password upon your first visit. You can now generate exam batches, enroll candidates, and manage wallet tokens.</p>
            <p style="color: #64748B; font-size: 0.85em; margin-top: 30px;">GSFIN Global Standards & Accreditation Authority</p>
          </div>
        `
      });
    } catch (emailErr) {
      console.warn('Failed to dispatch welcome email:', emailErr.message);
    }

    res.status(201).json({
      id,
      message: 'Partner center organization created successfully and credentials provisioned.',
      tempPassword
    });
  } catch (error) {
    await connection.rollback();
    console.error('Create organization error:', error);
    res.status(500).json({ message: error.message });
  } finally {
    connection.release();
  }
});

// Reset Password for Partner Center
router.post('/organizations/:id/reset-password', async (req, res) => {
  const orgId = req.params.id;
  const { password, email: customEmail, send_email = true } = req.body;

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const [[org]] = await connection.query('SELECT * FROM organizations WHERE id = ?', [orgId]);
    if (!org) {
      await connection.rollback();
      return res.status(404).json({ message: 'Partner center organization not found.' });
    }

    // Find staff user for this org
    let [users] = await connection.query(
      'SELECT id, name, email FROM users WHERE org_id = ? ORDER BY created_at ASC',
      [orgId]
    );

    let targetUser = users[0];
    const targetEmail = customEmail || (targetUser ? targetUser.email : org.contact_email);
    const tempPassword = password || `GSFIN-${Math.random().toString(36).slice(-8).toUpperCase()}`;
    const hashedPassword = await bcrypt.hash(tempPassword, 10);

    if (!targetUser) {
      // If no staff user exists yet for this org, create one now
      const newUserId = uuidv4();
      await connection.query(
        `INSERT INTO users (id, role, org_id, name, email, password_hash, phone, status, force_password_change)
         VALUES (?, 'sub_center_staff', ?, ?, ?, ?, ?, 'active', TRUE)`,
        [newUserId, orgId, `${org.name} Administrator`, targetEmail, hashedPassword, org.contact_phone || null]
      );
      await connection.query('INSERT IGNORE INTO user_profiles (user_id) VALUES (?)', [newUserId]);
      targetUser = { id: newUserId, name: `${org.name} Administrator`, email: targetEmail };
    } else {
      // Update existing user password
      await connection.query(
        'UPDATE users SET password_hash = ?, force_password_change = TRUE WHERE id = ?',
        [hashedPassword, targetUser.id]
      );
    }

    await connection.commit();

    if (send_email) {
      try {
        const loginUrl = `${getFrontendUrl(req)}/login`;
        await emailService.sendMail({
          to: targetEmail,
          subject: 'GSFIN Partner Center - Password Reset Credentials',
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; color: #1E293B; line-height: 1.6;">
              <h2 style="color: #E31B23; margin-top: 0;">Password Reset Notification</h2>
              <p>Dear ${org.name} Administrator,</p>
              <p>Your password for the GSFIN Partner Center portal has been reset by a system administrator.</p>
              <div style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 18px; margin: 20px 0;">
                <p style="margin: 0 0 8px 0;"><strong>Portal Login:</strong> <a href="${loginUrl}" style="color: #2563EB;">${loginUrl}</a></p>
                <p style="margin: 0 0 8px 0;"><strong>Account Email:</strong> ${targetEmail}</p>
                <p style="margin: 0;"><strong>New Temporary Password:</strong> <code style="background: #E2E8F0; padding: 3px 8px; border-radius: 4px; font-size: 1.15em; color: #0F172A; font-weight: bold;">${tempPassword}</code></p>
              </div>
              <p>Please log in and update your password immediately in Settings.</p>
              <p style="color: #64748B; font-size: 0.85em; margin-top: 30px;">GSFIN Global Standards & Accreditation Authority</p>
            </div>
          `
        });
      } catch (mailErr) {
        console.warn('Failed to send reset email:', mailErr.message);
      }
    }

    res.json({
      success: true,
      message: `Password reset successfully for ${targetEmail}.`,
      tempPassword,
      email: targetEmail
    });
  } catch (error) {
    await connection.rollback();
    console.error('Reset partner password error:', error);
    res.status(500).json({ message: error.message });
  } finally {
    connection.release();
  }
});

router.put('/organizations/:id', async (req, res) => {
  const { name, contact_email, contact_phone, country, city, institution_type, programs, status } = req.body;
  if (!name || !contact_email) {
    return res.status(400).json({ message: 'Name and contact email are required.' });
  }

  try {
    await ensureOrganizationsColumns();
    const programsJson = typeof programs === 'string' ? programs : JSON.stringify(programs || ['CODEX HACCP']);
    await pool.query(
      `UPDATE organizations SET name = ?, contact_email = ?, contact_phone = ?, country = ?, city = ?, institution_type = ?, programs = ?, status = ? WHERE id = ?`,
      [name, contact_email, contact_phone || null, country || 'Global Jurisdiction', city || 'International', institution_type || 'Authorized Training Center', programsJson, status || 'active', req.params.id]
    );
    res.json({ message: 'Partner center updated successfully.' });
  } catch (error) {
    console.error('Update organization error:', error);
    res.status(500).json({ message: error.message });
  }
});

router.patch('/organizations/:id/status', async (req, res) => {
  const { status } = req.body; // 'active' or 'suspended'
  if (!['active', 'suspended'].includes(status)) {
    return res.status(400).json({ message: 'Invalid status value.' });
  }

  try {
    await pool.query(`UPDATE organizations SET status = ? WHERE id = ?`, [status, req.params.id]);
    res.json({ message: `Sub-center status updated to ${status}.` });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.delete('/organizations/:id', async (req, res) => {
  try {
    await pool.query(`DELETE FROM organizations WHERE id = ?`, [req.params.id]);
    res.json({ message: 'Partner center deleted successfully.' });
  } catch (error) {
    console.error('Delete organization error:', error);
    res.status(500).json({ message: error.message });
  }
});

// Take back / refund tokens from a partner center
router.post('/organizations/:id/refund-tokens', async (req, res) => {
  const { amount, reason } = req.body;
  try {
    const result = await WalletService.revokeOrRefundTokens({
      orgId: req.params.id,
      amount,
      reason,
      adminUserId: req.user?.id || null
    });
    res.json({ message: `Successfully refunded ${amount} tokens from ${result.orgName}.`, ...result });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

// Manually grant bonus/complementary tokens to a partner center
router.post('/organizations/:id/grant-tokens', async (req, res) => {
  const { amount, reason } = req.body;
  try {
    const result = await WalletService.grantTokens({
      orgId: req.params.id,
      amount,
      reason,
      adminUserId: req.user?.id || null
    });
    res.json({ message: `Successfully granted ${amount} tokens to ${result.orgName}.`, ...result });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

// ─── 3. Exam Catalog Management ─────────────────────────────────────────────

router.get('/exams', async (req, res) => {
  try {
    const [exams] = await pool.query(`SELECT * FROM exams ORDER BY created_at DESC`);
    res.json(exams);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/exams', async (req, res) => {
  const { name, description, duration_minutes, max_attempts, enable_certificate, enable_proctoring } = req.body;
  if (!name) return res.status(400).json({ message: 'Exam name is required.' });

  try {
    const id = uuidv4();
    const enableCert = enable_certificate !== false && enable_certificate !== 0 ? 1 : 0;
    const enableProc = enable_proctoring !== false && enable_proctoring !== 0 ? 1 : 0;
    try {
      await pool.query(
        `INSERT INTO exams (id, name, description, duration_minutes, max_attempts, enable_certificate, enable_proctoring, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
        [id, name, description, duration_minutes || 60, max_attempts || 1, enableCert, enableProc]
      );
    } catch (_) {
      try {
        await pool.query(
          `INSERT INTO exams (id, name, description, duration_minutes, max_attempts, enable_certificate, status) VALUES (?, ?, ?, ?, ?, ?, 'active')`,
          [id, name, description, duration_minutes || 60, max_attempts || 1, enableCert]
        );
      } catch (__) {
        await pool.query(
          `INSERT INTO exams (id, name, description, duration_minutes, max_attempts, status) VALUES (?, ?, ?, ?, ?, 'active')`,
          [id, name, description, duration_minutes || 60, max_attempts || 1]
        );
      }
    }
    res.status(201).json({ id, message: 'Exam catalog item created.' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.put('/exams/:id', async (req, res) => {
  const { name, description, duration_minutes, max_attempts, status, enable_certificate, enable_proctoring } = req.body;
  const enableCert = enable_certificate !== false && enable_certificate !== 0 ? 1 : 0;
  const enableProc = enable_proctoring !== false && enable_proctoring !== 0 ? 1 : 0;
  try {
    try {
      await pool.query(
        `UPDATE exams SET name = ?, description = ?, duration_minutes = ?, max_attempts = ?, status = ?, enable_certificate = ?, enable_proctoring = ? WHERE id = ?`,
        [name, description, duration_minutes, max_attempts, status, enableCert, enableProc, req.params.id]
      );
    } catch (_) {
      try {
        await pool.query(
          `UPDATE exams SET name = ?, description = ?, duration_minutes = ?, max_attempts = ?, status = ?, enable_certificate = ? WHERE id = ?`,
          [name, description, duration_minutes, max_attempts, status, enableCert, req.params.id]
        );
      } catch (__) {
        await pool.query(
          `UPDATE exams SET name = ?, description = ?, duration_minutes = ?, max_attempts = ?, status = ? WHERE id = ?`,
          [name, description, duration_minutes, max_attempts, status, req.params.id]
        );
      }
    }
    res.json({ message: 'Exam updated successfully.' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ─── 4. Token Package Catalog Management ────────────────────────────────────

router.get('/token-packages', async (req, res) => {
  try {
    const [packages] = await pool.query(`SELECT * FROM token_packages ORDER BY created_at DESC`);
    res.json(packages);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/token-packages', async (req, res) => {
  const { name, covers, token_count, price } = req.body;
  if (!name || !token_count || !price) {
    return res.status(400).json({ message: 'Name, token_count, and price are required.' });
  }

  try {
    const id = uuidv4();
    const coversJson = JSON.stringify(covers || ["*"]);
    await pool.query(
      `INSERT INTO token_packages (id, name, covers, token_count, price, status) VALUES (?, ?, ?, ?, ?, 'active')`,
      [id, name, coversJson, token_count, price]
    );
    res.status(201).json({ id, message: 'Token package created.' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.put('/token-packages/:id', async (req, res) => {
  const { name, covers, token_count, price } = req.body;
  if (!name || !token_count || !price) {
    return res.status(400).json({ message: 'Name, token_count, and price are required.' });
  }

  try {
    const coversJson = JSON.stringify(covers || ["*"]);
    const [result] = await pool.query(
      `UPDATE token_packages SET name = ?, covers = ?, token_count = ?, price = ? WHERE id = ?`,
      [name, coversJson, token_count, price, req.params.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Token package not found.' });
    }
    res.json({ message: 'Token package updated successfully.' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.delete('/token-packages/:id', async (req, res) => {
  try {
    // Check if any partner wallet or purchase request references this package
    const [wallets] = await pool.query(
      'SELECT COUNT(*) as count FROM sub_center_wallets WHERE package_id = ?',
      [req.params.id]
    );
    if (wallets[0]?.count > 0) {
      return res.status(400).json({
        message: 'Cannot delete package because it has existing partner wallet purchase history. You can retire it instead.'
      });
    }

    const [requests] = await pool.query(
      'SELECT COUNT(*) as count FROM token_purchase_requests WHERE package_id = ?',
      [req.params.id]
    );
    if (requests[0]?.count > 0) {
      return res.status(400).json({
        message: 'Cannot delete package because purchase requests exist for it. You can retire it instead.'
      });
    }

    const [result] = await pool.query('DELETE FROM token_packages WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Token package not found.' });
    }
    res.json({ message: 'Token package deleted successfully.' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/token-packages/:id/status', async (req, res) => {
  const { status } = req.body;
  if (!['active', 'retired'].includes(status)) {
    return res.status(400).json({ message: 'Invalid status.' });
  }
  try {
    await pool.query(`UPDATE token_packages SET status = ? WHERE id = ?`, [status, req.params.id]);
    res.json({ message: `Package status updated to ${status}.` });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ─── 4b. Partner Token Purchase Requests & Approvals ──────────────────────────

router.get('/token-requests', async (req, res) => {
  const { status } = req.query;
  try {
    let query = `
      SELECT r.*, o.name as org_name, o.city as org_city, o.country as org_country,
             tp.name as package_name, u.name as requested_by_name, admin_u.name as approved_by_name
      FROM token_purchase_requests r
      JOIN organizations o ON r.org_id = o.id
      JOIN token_packages tp ON r.package_id = tp.id
      LEFT JOIN users u ON r.requested_by_user_id = u.id
      LEFT JOIN users admin_u ON r.approved_by_user_id = admin_u.id
    `;
    const params = [];
    if (status && ['pending', 'approved', 'rejected'].includes(status)) {
      query += ` WHERE r.status = ?`;
      params.push(status);
    }
    query += ` ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC`;
    const [requests] = await pool.query(query, params);

    const [counts] = await pool.query(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved,
        SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) as rejected
      FROM token_purchase_requests
    `);

    res.json({
      requests,
      counts: {
        total: Number(counts[0]?.total || 0),
        pending: Number(counts[0]?.pending || 0),
        approved: Number(counts[0]?.approved || 0),
        rejected: Number(counts[0]?.rejected || 0)
      }
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/token-requests/:id/approve', async (req, res) => {
  const { admin_notes, payment_reference } = req.body;
  try {
    const result = await WalletService.approveTokenRequest({
      requestId: req.params.id,
      adminUserId: req.user?.id || null,
      adminNotes: admin_notes || null,
      paymentReference: payment_reference || null
    });
    res.json({ message: 'Token purchase request approved and tokens credited successfully.', ...result });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

router.post('/token-requests/:id/reject', async (req, res) => {
  const { admin_notes } = req.body;
  try {
    const result = await WalletService.rejectTokenRequest({
      requestId: req.params.id,
      adminUserId: req.user?.id || null,
      adminNotes: admin_notes || null
    });
    res.json({ message: 'Token purchase request rejected.', ...result });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

// ─── 5. Certificate Governance & Audit Trail ──────────────────────────────

router.get('/certificates', async (req, res) => {
  try {
    const [platformCerts] = await pool.query(`
      SELECT 
        c.id,
        COALESCE(c.cert_number, CONCAT('CERT-', UPPER(SUBSTRING(c.id, 1, 8)))) as cert_number,
        s.id as student_id,
        s.name as student_name,
        s.email as email,
        s.phone as phone,
        e.id as exam_id,
        e.name as course_title,
        c.issued_at as issued_at,
        COALESCE(c.status, 'active') as status,
        'platform' as type,
        ea.id as assignment_id,
        ea.status as exam_status,
        ea.attempts_used,
        b.id as batch_id,
        b.status as batch_status,
        COALESCE(o.id, 'org-apex-01') as partner_id,
        COALESCE(o.name, 'Apex Testing Center') as partner_name,
        COALESCE(o.contact_email, 'contact@apexcenter.com') as partner_email,
        COALESCE(o.contact_phone, '+1-555-0199') as partner_phone,
        COALESCE(o.city, 'Dubai') as partner_city,
        COALESCE(o.country, 'UAE') as partner_country,
        COALESCE(o.institution_type, 'Authorized Testing Center') as partner_type
      FROM certificates c
      JOIN exam_assignments ea ON c.assignment_id = ea.id
      JOIN students s ON ea.student_id = s.id
      JOIN exams e ON ea.exam_id = e.id
      LEFT JOIN batches b ON ea.batch_id = b.id
      LEFT JOIN organizations o ON (b.org_id = o.id OR s.org_id = o.id)
    `);

    const [publicCerts] = await pool.query(`
      SELECT 
        c.id,
        CONCAT('CERT-PUB-', UPPER(SUBSTRING(c.id, 1, 8))) as cert_number,
        NULL as student_id,
        c.candidate_name as student_name,
        c.candidate_email as email,
        NULL as phone,
        e.id as exam_id,
        e.name as course_title,
        c.created_at as issued_at,
        'active' as status,
        'public_exam' as type,
        NULL as assignment_id,
        'passed' as exam_status,
        1 as attempts_used,
        NULL as batch_id,
        'closed' as batch_status,
        'org-gsfin-direct' as partner_id,
        'GSFIN Direct Certification' as partner_name,
        'support@gsfin.uk' as partner_email,
        '+41-44-668-0000' as partner_phone,
        'Zurich' as partner_city,
        'Switzerland' as partner_country,
        'GSFIN Authority' as partner_type
      FROM public_exam_issued_certificates c
      JOIN public_exams e ON c.exam_id = e.id
    `);

    const allCerts = [...platformCerts, ...publicCerts].sort(
      (a, b) => new Date(b.issued_at).getTime() - new Date(a.issued_at).getTime()
    );

    res.json(allCerts);
  } catch (error) {
    console.error('Fetch admin certificates error:', error);
    res.status(500).json({ message: error.message });
  }
});

router.get('/certificates/hierarchy', async (req, res) => {
  try {
    // 1. Fetch all partner organizations
    const [organizations] = await pool.query(`
      SELECT id, name, contact_email, contact_phone, country, city, institution_type, status, created_at
      FROM organizations
      ORDER BY name ASC
    `);

    // 2. Fetch all batches (conducted exams) with exam metadata
    const [batches] = await pool.query(`
      SELECT 
        b.id as batch_id,
        b.org_id,
        b.exam_id,
        b.status as batch_status,
        b.opens_at,
        b.closes_at,
        b.created_at,
        e.name as exam_name,
        e.duration_minutes,
        e.max_attempts
      FROM batches b
      JOIN exams e ON b.exam_id = e.id
      ORDER BY b.created_at DESC
    `);

    // 3. Fetch all student assignments in batches with certificate info
    const [assignments] = await pool.query(`
      SELECT 
        ea.id as assignment_id,
        ea.batch_id,
        ea.student_id,
        ea.status as exam_status,
        ea.attempts_used,
        ea.max_attempts,
        ea.created_at as enrolled_at,
        s.name as student_name,
        s.email as student_email,
        s.phone as student_phone,
        c.id as certificate_id,
        COALESCE(c.cert_number, CONCAT('CERT-', UPPER(SUBSTRING(c.id, 1, 8)))) as cert_number,
        c.issued_at,
        COALESCE(c.status, 'active') as cert_status,
        c.pdf_url
      FROM exam_assignments ea
      JOIN students s ON ea.student_id = s.id
      LEFT JOIN certificates c ON ea.id = c.assignment_id
      ORDER BY s.name ASC
    `);

    // 4. Fetch public exam certificates
    const [publicCerts] = await pool.query(`
      SELECT 
        c.id as certificate_id,
        CONCAT('CERT-PUB-', UPPER(SUBSTRING(c.id, 1, 8))) as cert_number,
        c.candidate_name as student_name,
        c.candidate_email as student_email,
        c.created_at as issued_at,
        'active' as cert_status,
        'passed' as exam_status,
        1 as attempts_used,
        1 as max_attempts,
        e.id as exam_id,
        e.name as exam_name,
        e.duration_minutes
      FROM public_exam_issued_certificates c
      JOIN public_exams e ON c.exam_id = e.id
      ORDER BY c.created_at DESC
    `);

    // Map into Partner Center Cards Hierarchy
    const partnersMap = new Map();

    organizations.forEach(org => {
      partnersMap.set(org.id, {
        id: org.id,
        name: org.name,
        email: org.contact_email,
        phone: org.contact_phone || 'N/A',
        city: org.city || 'International',
        country: org.country || 'Global Jurisdiction',
        type: org.institution_type || 'Authorized Testing Center',
        status: org.status || 'active',
        total_exams: 0,
        total_students: 0,
        total_certificates: 0,
        exams: []
      });
    });

    // Map assignments to batches
    const assignmentsByBatch = new Map();
    assignments.forEach(a => {
      if (!assignmentsByBatch.has(a.batch_id)) {
        assignmentsByBatch.set(a.batch_id, []);
      }
      assignmentsByBatch.get(a.batch_id).push(a);
    });

    // Map batches to partners
    batches.forEach(b => {
      let partner = partnersMap.get(b.org_id);
      if (!partner) {
        partner = {
          id: b.org_id,
          name: 'Partner Center (' + b.org_id.slice(0, 8) + ')',
          email: 'partner@center.org',
          phone: 'N/A',
          city: 'International',
          country: 'Global Jurisdiction',
          type: 'Authorized Testing Center',
          status: 'active',
          total_exams: 0,
          total_students: 0,
          total_certificates: 0,
          exams: []
        };
        partnersMap.set(b.org_id, partner);
      }

      const batchStudents = assignmentsByBatch.get(b.batch_id) || [];
      const certCount = batchStudents.filter(s => !!s.cert_number).length;

      partner.total_exams += 1;
      partner.total_students += batchStudents.length;
      partner.total_certificates += certCount;

      partner.exams.push({
        batch_id: b.batch_id,
        exam_id: b.exam_id,
        exam_name: b.exam_name,
        duration_minutes: b.duration_minutes,
        batch_status: b.batch_status,
        opens_at: b.opens_at,
        closes_at: b.closes_at,
        created_at: b.created_at,
        total_students: batchStudents.length,
        total_certificates: certCount,
        students: batchStudents
      });
    });

    // Also include any standalone certificates under their partner
    const [standaloneCerts] = await pool.query(`
      SELECT 
        c.id as certificate_id,
        COALESCE(c.cert_number, CONCAT('CERT-', UPPER(SUBSTRING(c.id, 1, 8)))) as cert_number,
        s.name as student_name,
        s.email as student_email,
        e.name as exam_name,
        c.issued_at,
        COALESCE(c.status, 'active') as cert_status,
        ea.batch_id,
        COALESCE(s.org_id, 'org-apex-01') as org_id
      FROM certificates c
      JOIN exam_assignments ea ON c.assignment_id = ea.id
      JOIN students s ON ea.student_id = s.id
      JOIN exams e ON ea.exam_id = e.id
      WHERE ea.batch_id NOT IN (SELECT id FROM batches)
    `);

    if (standaloneCerts.length > 0) {
      standaloneCerts.forEach(sc => {
        let partner = partnersMap.get(sc.org_id);
        if (!partner) {
          partner = partnersMap.get('org-apex-01') || {
            id: sc.org_id,
            name: 'Apex Testing Center',
            email: 'contact@apexcenter.com',
            phone: '+1-555-0199',
            city: 'Dubai',
            country: 'UAE',
            type: 'Authorized Testing Center',
            status: 'active',
            total_exams: 0,
            total_students: 0,
            total_certificates: 0,
            exams: []
          };
          partnersMap.set(sc.org_id, partner);
        }

        // Find or create exam in partner
        let examObj = partner.exams.find(e => e.exam_name === sc.exam_name);
        if (!examObj) {
          examObj = {
            batch_id: sc.batch_id || 'batch-direct',
            exam_id: 'exam-direct',
            exam_name: sc.exam_name,
            duration_minutes: 60,
            batch_status: 'closed',
            created_at: sc.issued_at,
            total_students: 0,
            total_certificates: 0,
            students: []
          };
          partner.exams.push(examObj);
          partner.total_exams += 1;
        }

        if (!examObj.students.some(s => s.cert_number === sc.cert_number)) {
          examObj.total_students += 1;
          examObj.total_certificates += 1;
          partner.total_students += 1;
          partner.total_certificates += 1;
          examObj.students.push({
            assignment_id: 'assign-' + sc.certificate_id,
            student_name: sc.student_name,
            student_email: sc.student_email,
            student_phone: 'N/A',
            exam_status: 'passed',
            attempts_used: 1,
            max_attempts: 1,
            certificate_id: sc.certificate_id,
            cert_number: sc.cert_number,
            issued_at: sc.issued_at,
            cert_status: sc.cert_status,
            pdf_url: null
          });
        }
      });
    }

    // Add GSFIN Direct Certification if public certs exist
    if (publicCerts.length > 0) {
      const directExamsMap = new Map();
      publicCerts.forEach(pc => {
        if (!directExamsMap.has(pc.exam_id)) {
          directExamsMap.set(pc.exam_id, {
            batch_id: 'direct-' + pc.exam_id,
            exam_id: pc.exam_id,
            exam_name: pc.exam_name,
            duration_minutes: pc.duration_minutes || 60,
            batch_status: 'open',
            created_at: pc.issued_at,
            total_students: 0,
            total_certificates: 0,
            students: []
          });
        }
        const examObj = directExamsMap.get(pc.exam_id);
        examObj.total_students += 1;
        examObj.total_certificates += 1;
        examObj.students.push({
          assignment_id: 'pub-' + pc.certificate_id,
          student_name: pc.student_name,
          student_email: pc.student_email,
          student_phone: 'N/A',
          exam_status: 'passed',
          attempts_used: pc.attempts_used,
          max_attempts: pc.max_attempts,
          certificate_id: pc.certificate_id,
          cert_number: pc.cert_number,
          issued_at: pc.issued_at,
          cert_status: pc.cert_status,
          pdf_url: null
        });
      });

      const directExams = Array.from(directExamsMap.values());
      const totalStudents = directExams.reduce((sum, e) => sum + e.total_students, 0);
      const totalCerts = directExams.reduce((sum, e) => sum + e.total_certificates, 0);

      partnersMap.set('gsfin-direct', {
        id: 'gsfin-direct',
        name: 'GSFIN Global Examination Board',
        email: 'support@gsfin.uk',
        phone: '+41-44-668-0000',
        city: 'Zurich / London',
        country: 'International',
        type: 'GSFIN Central Authority',
        status: 'active',
        total_exams: directExams.length,
        total_students: totalStudents,
        total_certificates: totalCerts,
        exams: directExams
      });
    }

    const partnerTree = Array.from(partnersMap.values());
    res.json(partnerTree);
  } catch (error) {
    console.error('Fetch certificate hierarchy error:', error);
    res.status(500).json({ message: error.message });
  }
});

// ─── Single Exam Batch Candidate Certificates Roster ─────────────────────────

router.get('/certificates/batches/:batchId', async (req, res) => {
  const { batchId } = req.params;
  try {
    let batch = null;
    const [batchRows] = await pool.query(`
      SELECT 
        b.id as batch_id,
        b.org_id,
        b.exam_id,
        b.status as batch_status,
        b.opens_at,
        b.closes_at,
        b.created_at,
        e.name as exam_name,
        e.duration_minutes,
        e.max_attempts,
        o.name as org_name,
        o.contact_email,
        o.contact_phone,
        o.city,
        o.country,
        o.institution_type
      FROM batches b
      JOIN exams e ON b.exam_id = e.id
      JOIN organizations o ON b.org_id = o.id
      WHERE b.id = ?
    `, [batchId]);

    if (batchRows.length > 0) {
      batch = batchRows[0];
    } else {
      if (batchId.startsWith('direct-') || batchId.startsWith('pub-')) {
        const rawExamId = batchId.replace(/^direct-/, '').replace(/^pub-/, '');
        const [pubExams] = await pool.query(
          `SELECT id as exam_id, name as exam_name, duration_minutes FROM public_exams WHERE id = ? OR slug = ? LIMIT 1`,
          [rawExamId, rawExamId]
        );
        if (pubExams.length > 0) {
          batch = {
            batch_id: batchId,
            org_id: 'gsfin-direct',
            org_name: 'GSFIN Global Examination Board',
            contact_email: 'support@gsfin.uk',
            contact_phone: '+41-44-668-0000',
            city: 'Zurich / London',
            country: 'International',
            institution_type: 'GSFIN Central Authority',
            exam_id: pubExams[0].exam_id,
            exam_name: pubExams[0].exam_name,
            duration_minutes: pubExams[0].duration_minutes || 60,
            batch_status: 'open',
            created_at: new Date()
          };
        }
      }
    }

    if (!batch) {
      return res.status(404).json({ message: 'Exam batch not found.' });
    }

    let students = [];
    if (batch.org_id === 'gsfin-direct') {
      const [pubCerts] = await pool.query(`
        SELECT 
          c.id as certificate_id,
          CONCAT('CERT-PUB-', UPPER(SUBSTRING(c.id, 1, 8))) as cert_number,
          c.candidate_name as student_name,
          c.candidate_email as student_email,
          'N/A' as student_phone,
          c.created_at as issued_at,
          'active' as cert_status,
          'passed' as exam_status,
          1 as attempts_used,
          1 as max_attempts,
          c.id as assignment_id,
          c.pdf_url
        FROM public_exam_issued_certificates c
        WHERE c.exam_id = ?
        ORDER BY c.created_at DESC
      `, [batch.exam_id]);
      students = pubCerts;
    } else {
      const [rows] = await pool.query(`
        SELECT 
          ea.id as assignment_id,
          ea.batch_id,
          ea.student_id,
          ea.status as exam_status,
          ea.attempts_used,
          ea.max_attempts,
          ea.created_at as enrolled_at,
          s.name as student_name,
          s.email as student_email,
          s.phone as student_phone,
          s.face_photo,
          c.id as certificate_id,
          COALESCE(c.cert_number, CONCAT('CERT-', UPPER(SUBSTRING(c.id, 1, 8)))) as cert_number,
          c.issued_at,
          COALESCE(c.status, 'active') as cert_status,
          c.pdf_url,
          (SELECT id FROM exam_attempts WHERE assignment_id = ea.id ORDER BY started_at DESC LIMIT 1) as attempt_id
        FROM exam_assignments ea
        JOIN students s ON ea.student_id = s.id
        LEFT JOIN certificates c ON ea.id = c.assignment_id
        WHERE ea.batch_id = ?
        ORDER BY s.name ASC
      `, [batchId]);
      students = rows;
    }

    const totalCandidates = students.length;
    const passedCount = students.filter(s => s.exam_status === 'passed').length;
    const failedCount = students.filter(s => s.exam_status === 'failed').length;
    const inProgressCount = students.filter(s => s.exam_status === 'in_progress').length;
    const notStartedCount = students.filter(s => s.exam_status === 'not_started').length;
    const certifiedCount = students.filter(s => !!s.cert_number).length;

    res.json({
      batch,
      students,
      stats: {
        total_candidates: totalCandidates,
        passed_count: passedCount,
        failed_count: failedCount,
        in_progress_count: inProgressCount,
        not_started_count: notStartedCount,
        certified_count: certifiedCount
      }
    });
  } catch (error) {
    console.error('Fetch batch certificates error:', error);
    res.status(500).json({ message: error.message });
  }
});

router.get('/certificates/partners/:partnerId', async (req, res) => {
  try {
    const { partnerId } = req.params;

    // 1. Fetch organization details
    let partner = null;
    const [orgs] = await pool.query(
      `SELECT id, name, contact_email, contact_phone, country, city, institution_type, status, created_at
       FROM organizations
       WHERE id = ? OR name = ?`,
      [partnerId, partnerId]
    );

    if (orgs.length > 0) {
      partner = orgs[0];
    } else {
      partner = {
        id: partnerId,
        name: partnerId === 'org-gsfin-direct' ? 'GSFIN Direct Certification' : 'Partner Center',
        contact_email: 'portal@gsfin.org',
        contact_phone: 'N/A',
        city: 'International',
        country: 'Global',
        institution_type: 'Authorized Testing Center',
        status: 'active'
      };
    }

    // 2. Fetch all certificates issued for this partner
    const [certificates] = await pool.query(
      `SELECT 
        c.id as certificate_id,
        COALESCE(c.cert_number, CONCAT('CERT-', UPPER(SUBSTRING(c.id, 1, 8)))) as cert_number,
        s.id as student_id,
        s.name as student_name,
        s.email as student_email,
        s.phone as student_phone,
        e.id as exam_id,
        e.name as exam_name,
        b.id as batch_id,
        ea.id as assignment_id,
        ea.status as exam_status,
        c.issued_at,
        COALESCE(c.status, 'active') as cert_status,
        c.pdf_url
      FROM certificates c
      JOIN exam_assignments ea ON c.assignment_id = ea.id
      JOIN students s ON ea.student_id = s.id
      JOIN exams e ON ea.exam_id = e.id
      LEFT JOIN batches b ON ea.batch_id = b.id
      WHERE b.org_id = ? OR s.org_id = ?
      ORDER BY c.issued_at DESC`,
      [partner.id, partner.id]
    );

    // 3. Fetch batches for this partner
    const [batches] = await pool.query(
      `SELECT 
        b.id as batch_id,
        b.exam_id,
        b.status as batch_status,
        b.opens_at,
        b.closes_at,
        b.created_at,
        e.name as exam_name,
        e.duration_minutes,
        (SELECT COUNT(*) FROM exam_assignments WHERE batch_id = b.id) as total_candidates,
        (SELECT COUNT(*) FROM certificates c JOIN exam_assignments ea ON c.assignment_id = ea.id WHERE ea.batch_id = b.id) as total_certificates
      FROM batches b
      JOIN exams e ON b.exam_id = e.id
      WHERE b.org_id = ?
      ORDER BY b.created_at DESC`,
      [partner.id]
    );

    const activeCount = certificates.filter(c => c.cert_status !== 'revoked').length;
    const revokedCount = certificates.filter(c => c.cert_status === 'revoked').length;

    res.json({
      partner,
      certificates,
      batches,
      stats: {
        total_certificates: certificates.length,
        active_count: activeCount,
        revoked_count: revokedCount,
        total_batches: batches.length
      }
    });
  } catch (error) {
    console.error('Fetch partner certificates error:', error);
    res.status(500).json({ message: error.message });
  }
});

router.post('/certificates/issue-direct', async (req, res) => {
  try {
    const { studentName, studentEmail, examId, orgId } = req.body;
    if (!studentName || !studentEmail || !examId) {
      return res.status(400).json({ message: 'Candidate name, email, and examination are required.' });
    }

    const { v4: uuidv4 } = require('uuid');

    // 1. Find or create student
    let studentId;
    const [existingStudents] = await pool.query('SELECT id FROM students WHERE email = ?', [studentEmail]);
    if (existingStudents.length > 0) {
      studentId = existingStudents[0].id;
    } else {
      studentId = uuidv4();
      await pool.query(
        'INSERT INTO students (id, name, email, org_id) VALUES (?, ?, ?, ?)',
        [studentId, studentName, studentEmail, orgId || null]
      );
    }

    // 2. Find or create default batch
    let batchId;
    const [existingBatches] = await pool.query(
      'SELECT id, wallet_id FROM batches WHERE exam_id = ? ORDER BY created_at DESC LIMIT 1',
      [examId]
    );
    let walletId;
    if (existingBatches.length > 0) {
      batchId = existingBatches[0].id;
      walletId = existingBatches[0].wallet_id;
    } else {
      // Find a wallet or fallback org
      const [wallets] = await pool.query('SELECT id, org_id FROM sub_center_wallets LIMIT 1');
      walletId = wallets.length > 0 ? wallets[0].id : uuidv4();
      const effectiveOrgId = orgId || (wallets.length > 0 ? wallets[0].org_id : uuidv4());
      batchId = uuidv4();
      await pool.query(
        'INSERT INTO batches (id, org_id, exam_id, wallet_id, status) VALUES (?, ?, ?, ?, ?)',
        [batchId, effectiveOrgId, examId, walletId, 'closed']
      );
    }

    // 3. Create assignment
    const assignmentId = uuidv4();
    await pool.query(
      `INSERT INTO exam_assignments (id, student_id, exam_id, batch_id, wallet_id, max_attempts, attempts_used, status)
       VALUES (?, ?, ?, ?, ?, 1, 1, 'passed')`,
      [assignmentId, studentId, examId, batchId, walletId]
    );

    // 4. Issue certificate
    const certId = uuidv4();
    const certNumber = `GSFIN-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
    let examMeta = {};
    try {
      const [metaRows] = await pool.query(
        `SELECT
           COALESCE(pe.qualification_number, e.qualification_number, q.qualification_number) as qualification_number,
           COALESCE(pe.qualification_subtitle, e.qualification_subtitle, q.subtitle) as qualification_subtitle,
           COALESCE(pe.cpd_points, e.cpd_points, q.cpd_points, 18) as cpd_points,
           COALESCE(pe.certificate_accent_color, e.certificate_accent_color, q.certificate_accent_color) as certificate_accent_color
         FROM exams e
         LEFT JOIN public_exams pe ON (pe.id = e.id OR LOWER(TRIM(pe.name)) = LOWER(TRIM(e.name)))
         LEFT JOIN qualifications q ON (pe.qualification_id = q.id OR LOWER(TRIM(q.name)) = LOWER(TRIM(e.name)))
         WHERE e.id = ?
         LIMIT 1`,
        [examId]
      );
      if (metaRows.length > 0) examMeta = metaRows[0];
    } catch (_) {}

    try {
      await pool.query(
        `INSERT INTO certificates (id, assignment_id, cert_number, status, issued_at, qualification_number, qualification_subtitle, cpd_points, certificate_accent_color)
         VALUES (?, ?, ?, 'active', NOW(), ?, ?, ?, ?)`,
        [
          certId,
          assignmentId,
          certNumber,
          examMeta.qualification_number || null,
          examMeta.qualification_subtitle || null,
          Number(examMeta.cpd_points ?? 18),
          examMeta.certificate_accent_color || null
        ]
      );
    } catch (_) {
      await pool.query(
        `INSERT INTO certificates (id, assignment_id, cert_number, status, issued_at)
         VALUES (?, ?, ?, 'active', NOW())`,
        [certId, assignmentId, certNumber]
      );
    }

    res.json({
      success: true,
      message: 'Certificate issued successfully.',
      certId,
      certNumber
    });
  } catch (error) {
    console.error('Issue direct certificate error:', error);
    res.status(500).json({ message: error.message });
  }
});

router.put('/certificates/:certNumber/revoke', async (req, res) => {
  try {
    await pool.query(
      `UPDATE certificates SET status = 'revoked' WHERE cert_number = ? OR id = ?`,
      [req.params.certNumber, req.params.certNumber]
    );
    res.json({ message: 'Certificate revoked successfully.' });
  } catch (error) {
    console.error('Revoke certificate error:', error);
    res.status(500).json({ message: error.message });
  }
});

router.post('/certificates/:certNumber/reissue', async (req, res) => {
  try {
    const newCertNumber = `CERT-RE-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    await pool.query(
      `UPDATE certificates SET status = 'active', cert_number = ? WHERE cert_number = ? OR id = ?`,
      [newCertNumber, req.params.certNumber, req.params.certNumber]
    );
    res.json({ message: 'Certificate re-issued successfully.', newCertNumber });
  } catch (error) {
    console.error('Re-issue certificate error:', error);
    res.status(500).json({ message: error.message });
  }
});

// Download certificate PDF by certificate number or ID
router.get('/certificates/:certNumber/download', async (req, res) => {
  try {
    const { certNumber } = req.params;

    // 1. Look in certificates table
    const [certs] = await pool.query(
      `SELECT c.*, s.name as student_name, COALESCE(e.name, pe.name, 'Certification Exam') as exam_name,
              COALESCE(pe.qualification_number, e.qualification_number, q.qualification_number, c.qualification_number) as resolved_qual_num,
              COALESCE(pe.qualification_subtitle, e.qualification_subtitle, q.subtitle, c.qualification_subtitle) as resolved_qual_sub,
              COALESCE(pe.cpd_points, e.cpd_points, q.cpd_points, c.cpd_points, 18) as resolved_cpd_points,
              COALESCE(pe.certificate_accent_color, e.certificate_accent_color, q.certificate_accent_color, c.certificate_accent_color) as resolved_accent_color
       FROM certificates c
       JOIN exam_assignments ea ON c.assignment_id = ea.id
       JOIN students s ON ea.student_id = s.id
       LEFT JOIN batches b ON ea.batch_id = b.id
       LEFT JOIN exams e ON COALESCE(ea.exam_id, b.exam_id) = e.id
       LEFT JOIN public_exams pe ON (COALESCE(ea.exam_id, b.exam_id) = pe.id OR LOWER(TRIM(pe.name)) = LOWER(TRIM(e.name)))
       LEFT JOIN qualifications q ON (pe.qualification_id = q.id OR LOWER(TRIM(q.name)) = LOWER(TRIM(COALESCE(e.name, pe.name))))
       WHERE c.cert_number = ? OR c.id = ?`,
      [certNumber, certNumber]
    );

    if (certs.length > 0) {
      const cert = certs[0];
      if (cert.pdf_url) {
        const fullPath = path.resolve(__dirname, '../../', cert.pdf_url.replace(/^\//, ''));
        if (fs.existsSync(fullPath)) {
          return res.download(fullPath, `GSFIN-Certificate-${cert.cert_number || cert.id}.pdf`);
        }
      }
      // Regenerate if file missing on disk
      try {
        const { pdfUrl } = await CertificateService.generateParticipationCertificate(
          cert.student_name,
          cert.exam_name,
          cert.issued_at || new Date(),
          null,
          cert.cert_number,
          {
            qualificationNumber: cert.resolved_qual_num || '',
            qualificationSubtitle: cert.resolved_qual_sub || '',
            cpdPoints: Number(cert.resolved_cpd_points ?? 18),
            accentColor: cert.resolved_accent_color || null,
            achievement: cert.achievement || 'DISTINCTION',
          }
        );
        await pool.query('UPDATE certificates SET pdf_url = ? WHERE id = ?', [pdfUrl, cert.id]);
        const newPath = path.resolve(__dirname, '../../', pdfUrl.replace(/^\//, ''));
        if (fs.existsSync(newPath)) {
          return res.download(newPath, `GSFIN-Certificate-${cert.cert_number || cert.id}.pdf`);
        }
      } catch (genErr) {
        console.error('Error auto-generating PDF:', genErr);
      }
    }

    // 2. Look in public_exam_issued_certificates
    const [pubCerts] = await pool.query(
      `SELECT c.*, COALESCE(e.name, 'Certification Exam') as exam_name,
              COALESCE(e.qualification_number, q.qualification_number, c.qualification_number) as resolved_qual_num,
              COALESCE(e.qualification_subtitle, q.subtitle, c.qualification_subtitle) as resolved_qual_sub,
              COALESCE(e.cpd_points, q.cpd_points, c.cpd_points, 18) as resolved_cpd_points,
              COALESCE(e.certificate_accent_color, q.certificate_accent_color, c.certificate_accent_color) as resolved_accent_color
       FROM public_exam_issued_certificates c
       LEFT JOIN public_exams e ON c.exam_id = e.id
       LEFT JOIN qualifications q ON e.qualification_id = q.id
       WHERE c.certificate_number = ? OR c.id = ? OR CONCAT('CERT-PUB-', UPPER(SUBSTRING(c.id, 1, 8))) = ?`,
      [certNumber, certNumber, certNumber]
    );

    if (pubCerts.length > 0) {
      const pubCert = pubCerts[0];
      if (pubCert.pdf_url) {
        const fullPath = path.resolve(__dirname, '../../', pubCert.pdf_url.replace(/^\//, ''));
        if (fs.existsSync(fullPath)) {
          return res.download(fullPath, `GSFIN-Certificate-${pubCert.certificate_number || pubCert.id}.pdf`);
        }
      }
      try {
        const { pdfUrl } = await CertificateService.generateParticipationCertificate(
          pubCert.candidate_name,
          pubCert.exam_name,
          pubCert.created_at || new Date(),
          null,
          pubCert.certificate_number,
          {
            qualificationNumber: pubCert.resolved_qual_num || '',
            qualificationSubtitle: pubCert.resolved_qual_sub || '',
            cpdPoints: Number(pubCert.resolved_cpd_points ?? 18),
            accentColor: pubCert.resolved_accent_color || null,
            achievement: pubCert.achievement || 'PASS',
          }
        );
        await pool.query('UPDATE public_exam_issued_certificates SET pdf_url = ? WHERE id = ?', [pdfUrl, pubCert.id]);
        const newPath = path.resolve(__dirname, '../../', pdfUrl.replace(/^\//, ''));
        if (fs.existsSync(newPath)) {
          return res.download(newPath, `GSFIN-Certificate-${pubCert.certificate_number || pubCert.id}.pdf`);
        }
      } catch (genErr) {
        console.error('Error auto-generating pub PDF:', genErr);
      }
    }

    return res.status(404).json({ message: 'Certificate file not found.' });
  } catch (error) {
    console.error('Download certificate error:', error);
    res.status(500).json({ message: error.message });
  }
});

// ─── Legacy Certificates (Isolated Registry for Verification Only) ───────────

router.get('/legacy-certificates', async (req, res) => {
  try {
    await ensureLegacyCertificatesTable();
    const { search = '', status = 'all', page = 1, limit = 50 } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (pageNum - 1) * limitNum;

    let where = 'WHERE 1=1';
    const params = [];

    if (status === 'active' || status === 'revoked') {
      where += ' AND status = ?';
      params.push(status);
    }

    const q = String(search || '').trim();
    if (q) {
      where += ' AND (certificate_id LIKE ? OR student_name LIKE ? OR qualification LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like);
    }

    const [[countRow]] = await pool.query(
      `SELECT COUNT(*) as total FROM legacy_certificates ${where}`,
      params
    );
    const [rows] = await pool.query(
      `SELECT id, certificate_id, student_name, qualification, score, center_name, DATE_FORMAT(issued_at, '%Y-%m-%d') AS issued_at, status, qualification_number, cpd_points, certificate_accent_color, created_at
       FROM legacy_certificates
       ${where}
       ORDER BY created_at DESC, certificate_id ASC
       LIMIT ? OFFSET ?`,
      [...params, limitNum, offset]
    );

    const [[statsRow]] = await pool.query(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active_count,
              SUM(CASE WHEN status = 'revoked' THEN 1 ELSE 0 END) as revoked_count
       FROM legacy_certificates`
    );

    res.json({
      items: rows,
      total: Number(countRow?.total || 0),
      page: pageNum,
      limit: limitNum,
      stats: {
        total: Number(statsRow?.total || 0),
        active: Number(statsRow?.active_count || 0),
        revoked: Number(statsRow?.revoked_count || 0)
      }
    });
  } catch (error) {
    console.error('Error fetching legacy certificates:', error);
    res.status(500).json({ message: 'Failed to fetch legacy certificates.' });
  }
});

router.post('/legacy-certificates/bulk-import', async (req, res) => {
  try {
    const { rows, duplicateMode = 'skip' } = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ message: 'No certificate rows provided for import.' });
    }
    const mode = duplicateMode === 'update' ? 'update' : 'skip';
    const summary = await bulkImportLegacyCertificates(rows, mode, req.user?.id || null);
    res.json(summary);
  } catch (error) {
    console.error('Error bulk importing legacy certificates:', error);
    res.status(500).json({ message: error.message || 'Failed to bulk import legacy certificates.' });
  }
});

router.put('/legacy-certificates/:id', async (req, res) => {
  try {
    await ensureLegacyCertificatesTable();
    const { id } = req.params;
    const certificateId = String(req.body?.certificate_id || '').trim().slice(0, 120);
    const studentName = String(req.body?.student_name || '').trim().slice(0, 255);
    const qualification = String(req.body?.qualification || '').trim().slice(0, 500);
    const scoreRaw = req.body?.score !== undefined && req.body?.score !== null ? String(req.body.score).trim() : '';
    const score = scoreRaw !== '' ? scoreRaw.slice(0, 50) : null;
    const status = req.body?.status === 'revoked' ? 'revoked' : 'active';
    const qualNumRaw = req.body?.qualification_number;
    const qualificationNumber = qualNumRaw !== undefined && qualNumRaw !== null && String(qualNumRaw).trim() !== ''
      ? String(qualNumRaw).trim().slice(0, 100)
      : null;
    const cpdRaw = req.body?.cpd_points;
    const cpdPoints = cpdRaw !== undefined && cpdRaw !== null && String(cpdRaw).trim() !== ''
      ? Math.max(0, parseInt(cpdRaw, 10) || 0)
      : null;
    const accentColor = normalizeHexColor(req.body?.certificate_accent_color);
    const issuedAt = parseLegacyIssueDate(
      req.body?.issued_at ?? req.body?.certificate_created_date ?? req.body?.issue_date
    );

    if (!certificateId || !studentName || !qualification) {
      return res.status(400).json({ message: 'Certificate ID, Student Name, and Qualification are required.' });
    }

    const [result] = await pool.query(
      `UPDATE legacy_certificates
       SET certificate_id = ?, student_name = ?, qualification = ?, score = ?, issued_at = ?, status = ?,
           qualification_number = ?, cpd_points = ?, certificate_accent_color = ?
       WHERE id = ?`,
      [certificateId, studentName, qualification, score, issuedAt, status, qualificationNumber, cpdPoints, accentColor, id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Legacy certificate not found.' });
    }

    res.json({
      id,
      certificate_id: certificateId,
      student_name: studentName,
      qualification,
      score,
      issued_at: issuedAt,
      status,
      qualification_number: qualificationNumber,
      cpd_points: cpdPoints,
      certificate_accent_color: accentColor
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ message: 'Another legacy certificate already uses this Certificate ID.' });
    }
    console.error('Error updating legacy certificate:', error);
    res.status(500).json({ message: 'Failed to update legacy certificate.' });
  }
});

router.patch('/legacy-certificates/:id/status', async (req, res) => {
  try {
    await ensureLegacyCertificatesTable();
    const { id } = req.params;
    const { status } = req.body || {};
    if (status !== 'active' && status !== 'revoked') {
      return res.status(400).json({ message: 'Status must be "active" or "revoked".' });
    }
    const [result] = await pool.query(
      'UPDATE legacy_certificates SET status = ? WHERE id = ?',
      [status, id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Legacy certificate not found.' });
    }
    res.json({ id, status });
  } catch (error) {
    console.error('Error updating legacy certificate status:', error);
    res.status(500).json({ message: 'Failed to update legacy certificate status.' });
  }
});

router.delete('/legacy-certificates/:id', async (req, res) => {
  try {
    await ensureLegacyCertificatesTable();
    const { id } = req.params;
    const [result] = await pool.query('DELETE FROM legacy_certificates WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Legacy certificate not found.' });
    }
    res.json({ deleted: true, id });
  } catch (error) {
    console.error('Error deleting legacy certificate:', error);
    res.status(500).json({ message: 'Failed to delete legacy certificate.' });
  }
});

export default router;

