import express from 'express';
import { pool } from '../db/connection.js';
import { authenticateJWT, authorizeRoles } from '../middleware/auth.js';
import { CertificateService } from '../services/certificate.service.js';
import { QrService } from '../services/qr.service.js';

const router = express.Router();

// All student routes require valid JWT and student (or admin) role.
// Student identity is derived strictly from req.user — never from query/body student_id.
router.use(authenticateJWT, authorizeRoles('student', 'super_admin', 'main_admin'));

/**
 * Resolve all certificates belonging to the authenticated student (matched by req.user.email).
 */
async function findStudentCertificates(user) {
  const email = String(user?.email || '').trim().toLowerCase();
  if (!email) return [];

  const results = [];

  // 1. Multi-tenant assignment-based certificates
  try {
    const [rows] = await pool.query(
      `SELECT
        c.id,
        c.cert_number AS certificate_number,
        c.issued_at AS award_date,
        COALESCE(c.status, 'active') AS status,
        COALESCE(pe.qualification_number, e.qualification_number, q.qualification_number, c.qualification_number, 'GBIA7301/3') AS qualification_number,
        COALESCE(pe.qualification_subtitle, e.qualification_subtitle, q.subtitle, c.qualification_subtitle, '') AS qualification_subtitle,
        COALESCE(pe.cpd_points, e.cpd_points, q.cpd_points, c.cpd_points, 18) AS cpd_points,
        COALESCE(pe.certificate_accent_color, e.certificate_accent_color, q.certificate_accent_color, c.certificate_accent_color) AS accent_color,
        COALESCE(c.achievement, 'DISTINCTION') AS achievement,
        s.name AS student_name,
        COALESCE(e.name, pe.name) AS qualification_title,
        'assignment' AS source
      FROM certificates c
      JOIN exam_assignments ea ON c.assignment_id = ea.id
      JOIN students s ON ea.student_id = s.id
      LEFT JOIN exams e ON ea.exam_id = e.id
      LEFT JOIN public_exams pe ON (ea.exam_id = pe.id OR LOWER(TRIM(pe.name)) = LOWER(TRIM(e.name)))
      LEFT JOIN qualifications q ON (pe.qualification_id = q.id OR LOWER(TRIM(q.name)) = LOWER(TRIM(COALESCE(e.name, pe.name))))
      WHERE LOWER(s.email) = ?
      ORDER BY c.issued_at DESC`,
      [email]
    );
    results.push(...rows);
  } catch (err) {
    console.warn('[Student Certificates] Assignment query warning:', err.message);
  }

  // 2. Public exam issued certificates matched by candidate_email
  try {
    const [pubRows] = await pool.query(
      `SELECT
        c.id,
        c.certificate_number,
        c.created_at AS award_date,
        COALESCE(c.status, 'active') AS status,
        COALESCE(pe.qualification_number, q.qualification_number, c.qualification_number, 'GBIA7301/3') AS qualification_number,
        COALESCE(pe.qualification_subtitle, q.subtitle, c.qualification_subtitle, '') AS qualification_subtitle,
        COALESCE(pe.cpd_points, q.cpd_points, c.cpd_points, 18) AS cpd_points,
        COALESCE(pe.certificate_accent_color, q.certificate_accent_color, c.certificate_accent_color) AS accent_color,
        COALESCE(c.achievement, 'PASS') AS achievement,
        c.candidate_name AS student_name,
        pe.name AS qualification_title,
        'public_exam' AS source
      FROM public_exam_issued_certificates c
      JOIN public_exams pe ON c.exam_id = pe.id
      LEFT JOIN qualifications q ON pe.qualification_id = q.id
      WHERE LOWER(c.candidate_email) = ?
      ORDER BY c.created_at DESC`,
      [email]
    );
    results.push(...pubRows);
  } catch (err) {
    console.warn('[Student Certificates] Public exam query warning:', err.message);
  }

  return results.map((row) => ({
    id: row.id,
    certificateNumber: row.certificate_number || row.id,
    studentName: row.student_name,
    qualificationTitle: row.qualification_title,
    qualificationSubtitle: row.qualification_subtitle || '',
    qualificationNumber: row.qualification_number || 'GBIA7301/3',
    awardDate: row.award_date,
    achievement: row.achievement || 'DISTINCTION',
    cpdPoints: Number(row.cpd_points ?? 18),
    accentColor: row.accent_color || null,
    status: row.status || 'active',
    verifyUrl: QrService.getVerificationUrl(row.certificate_number || row.id),
    source: row.source,
  }));
}

async function findOwnedCertificateById(user, certId) {
  const certs = await findStudentCertificates(user);
  return certs.find((c) => c.id === certId) || null;
}

/**
 * GET /api/student/certificates
 * Returns certificates belonging strictly to the authenticated student.
 */
router.get('/certificates', async (req, res) => {
  try {
    const certificates = await findStudentCertificates(req.user);
    res.json({ success: true, certificates });
  } catch (err) {
    console.error('[Student Certificates] List error:', err);
    res.status(500).json({ message: 'Failed to load student certificates' });
  }
});

/**
 * GET /api/student/certificates/:id/preview
 * Generates and streams the A4 PDF inline for browser preview.
 */
router.get('/certificates/:id/preview', async (req, res) => {
  try {
    const cert = await findOwnedCertificateById(req.user, req.params.id);
    if (!cert) {
      return res.status(404).json({ message: 'Certificate not found' });
    }
    if (cert.status === 'revoked') {
      return res.status(403).json({ message: 'This certificate has been revoked and cannot be previewed.' });
    }

    const { buffer } = await CertificateService.generateDynamicCertificatePdf({
      studentName: cert.studentName,
      qualificationTitle: cert.qualificationTitle,
      qualificationSubtitle: cert.qualificationSubtitle,
      qualificationNumber: cert.qualificationNumber,
      awardDate: cert.awardDate,
      certificateNumber: cert.certificateNumber,
      achievement: cert.achievement,
      cpdPoints: cert.cpdPoints,
      accentColor: cert.accentColor,
      saveToDisk: false,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="GSFIN-Certificate-${cert.certificateNumber}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buffer);
  } catch (err) {
    console.error('[Student Certificates] Preview error:', err);
    res.status(500).json({ message: 'Failed to generate certificate preview' });
  }
});

/**
 * GET /api/student/certificates/:id/download
 * Generates and streams the exact same A4 PDF as a downloadable attachment.
 */
router.get('/certificates/:id/download', async (req, res) => {
  try {
    const cert = await findOwnedCertificateById(req.user, req.params.id);
    if (!cert) {
      return res.status(404).json({ message: 'Certificate not found' });
    }
    if (cert.status === 'revoked') {
      return res.status(403).json({ message: 'This certificate has been revoked and cannot be downloaded.' });
    }

    const { buffer } = await CertificateService.generateDynamicCertificatePdf({
      studentName: cert.studentName,
      qualificationTitle: cert.qualificationTitle,
      qualificationSubtitle: cert.qualificationSubtitle,
      qualificationNumber: cert.qualificationNumber,
      awardDate: cert.awardDate,
      certificateNumber: cert.certificateNumber,
      achievement: cert.achievement,
      cpdPoints: cert.cpdPoints,
      accentColor: cert.accentColor,
      saveToDisk: false,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="GSFIN-Certificate-${cert.certificateNumber}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buffer);
  } catch (err) {
    console.error('[Student Certificates] Download error:', err);
    res.status(500).json({ message: 'Failed to download certificate' });
  }
});

export default router;

