import express from 'express';
import rateLimit from 'express-rate-limit';
import { pool } from '../db/connection.js';
import { CertificateService } from '../services/certificate.service.js';

const router = express.Router();

const verifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { valid: false, message: 'Too many verification requests. Please try again later.' },
});

/**
 * Format safe public verification payload without exposing private student contact info.
 */
function formatPublicVerification(row) {
  const isRevoked = String(row.status || 'active').toLowerCase() === 'revoked';
  return {
    valid: !isRevoked,
    status: isRevoked ? 'revoked' : 'active',
    certificateNumber: row.certificate_number,
    studentName: row.student_name,
    qualificationTitle: row.qualification_title,
    qualificationSubtitle: row.qualification_subtitle || '',
    qualificationNumber: row.qualification_number || 'GBIA7301/3',
    awardDate: row.award_date,
    achievement: row.achievement || 'PASS',
    cpdPoints: Number(row.cpd_points ?? 18),
    accentColor: row.accent_color || null,
  };
}

async function lookupCertificateByNumber(code) {
  // 1. Check multi-tenant certificates table
  try {
    const [rows] = await pool.query(
      `SELECT
        c.cert_number AS certificate_number,
        COALESCE(c.status, 'active') AS status,
        c.issued_at AS award_date,
        COALESCE(pe.qualification_number, e.qualification_number, q.qualification_number, c.qualification_number, 'GBIA7301/3') AS qualification_number,
        COALESCE(pe.qualification_subtitle, e.qualification_subtitle, q.subtitle, c.qualification_subtitle, '') AS qualification_subtitle,
        COALESCE(pe.cpd_points, e.cpd_points, q.cpd_points, c.cpd_points, 18) AS cpd_points,
        COALESCE(pe.certificate_accent_color, e.certificate_accent_color, q.certificate_accent_color, c.certificate_accent_color) AS accent_color,
        COALESCE(c.achievement, 'DISTINCTION') AS achievement,
        s.name AS student_name,
        COALESCE(e.name, pe.name) AS qualification_title
      FROM certificates c
      JOIN exam_assignments ea ON c.assignment_id = ea.id
      JOIN students s ON ea.student_id = s.id
      LEFT JOIN exams e ON ea.exam_id = e.id
      LEFT JOIN public_exams pe ON (ea.exam_id = pe.id OR LOWER(TRIM(pe.name)) = LOWER(TRIM(e.name)))
      LEFT JOIN qualifications q ON (pe.qualification_id = q.id OR LOWER(TRIM(q.name)) = LOWER(TRIM(COALESCE(e.name, pe.name))))
      WHERE c.cert_number = ?
      LIMIT 1`,
      [code]
    );
    if (rows.length > 0) return rows[0];
  } catch (err) {
    console.warn('[Verify] certificates table lookup warning:', err.message);
  }

  // 2. Check public_exam_issued_certificates
  try {
    const [pubRows] = await pool.query(
      `SELECT
        c.certificate_number,
        COALESCE(c.status, 'active') AS status,
        c.created_at AS award_date,
        COALESCE(pe.qualification_number, q.qualification_number, c.qualification_number, 'GBIA7301/3') AS qualification_number,
        COALESCE(pe.qualification_subtitle, q.subtitle, c.qualification_subtitle, '') AS qualification_subtitle,
        COALESCE(pe.cpd_points, q.cpd_points, c.cpd_points, 18) AS cpd_points,
        COALESCE(pe.certificate_accent_color, q.certificate_accent_color, c.certificate_accent_color) AS accent_color,
        COALESCE(c.achievement, 'PASS') AS achievement,
        c.candidate_name AS student_name,
        pe.name AS qualification_title
      FROM public_exam_issued_certificates c
      JOIN public_exams pe ON c.exam_id = pe.id
      LEFT JOIN qualifications q ON pe.qualification_id = q.id
      WHERE c.certificate_number = ?
      LIMIT 1`,
      [code]
    );
    if (pubRows.length > 0) return pubRows[0];
  } catch (err) {
    console.warn('[Verify] public_exam_issued_certificates lookup warning:', err.message);
  }

  // 3. Check legacy_certificates
  try {
    const [legRows] = await pool.query(
      `SELECT
        certificate_id AS certificate_number,
        COALESCE(status, 'active') AS status,
        COALESCE(issued_at, created_at) AS award_date,
        'GBIA7301/3' AS qualification_number,
        '' AS qualification_subtitle,
        18 AS cpd_points,
        NULL AS accent_color,
        CASE WHEN score IS NOT NULL AND score <> '' THEN score ELSE 'PASS' END AS achievement,
        student_name,
        qualification AS qualification_title
      FROM legacy_certificates
      WHERE certificate_id = ?
      LIMIT 1`,
      [code]
    );
    if (legRows.length > 0) return legRows[0];
  } catch (err) {
    console.warn('[Verify] legacy_certificates lookup warning:', err.message);
  }

  return null;
}

/**
 * GET /api/verify/:certificateNumber/pdf
 * Streams the generated A4 PDF for an active verified certificate (?download=1 for attachment).
 */
router.get('/:certificateNumber/pdf', verifyLimiter, async (req, res) => {
  const code = String(req.params.certificateNumber || '').trim();
  if (!code || code.length > 100) {
    return res.status(400).json({ valid: false, message: 'Invalid certificate number' });
  }

  try {
    const row = await lookupCertificateByNumber(code);
    if (!row) {
      return res.status(404).json({ valid: false, message: 'Certificate not found' });
    }
    if (String(row.status || 'active').toLowerCase() === 'revoked') {
      return res.status(403).json({ valid: false, message: 'This certificate has been revoked.' });
    }

    const { buffer } = await CertificateService.generateDynamicCertificatePdf({
      studentName: row.student_name,
      qualificationTitle: row.qualification_title,
      qualificationSubtitle: row.qualification_subtitle || '',
      qualificationNumber: row.qualification_number || 'GBIA7301/3',
      awardDate: row.award_date,
      certificateNumber: row.certificate_number,
      achievement: row.achievement || 'PASS',
      cpdPoints: Number(row.cpd_points ?? 18),
      accentColor: row.accent_color || null,
      saveToDisk: false,
    });

    const isDownload = req.query.download === '1' || req.query.download === 'true';
    res.removeHeader('X-Frame-Options');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${isDownload ? 'attachment' : 'inline'}; filename="GSFIN-Certificate-${row.certificate_number}.pdf"`
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buffer);
  } catch (err) {
    console.error('[Verify] PDF stream error:', err);
    return res.status(500).json({ valid: false, message: 'Failed to render certificate PDF' });
  }
});

/**
 * GET /api/verify/:certificateNumber
 * Public certificate verification endpoint.
 */
router.get('/:certificateNumber', verifyLimiter, async (req, res) => {
  const code = String(req.params.certificateNumber || '').trim();
  if (!code || code.length > 100) {
    return res.status(400).json({ valid: false, message: 'Invalid certificate number' });
  }

  try {
    const row = await lookupCertificateByNumber(code);
    if (row) {
      return res.json(formatPublicVerification(row));
    }

    return res.status(404).json({
      valid: false,
      status: 'not_found',
      message: 'Certificate not found',
    });
  } catch (err) {
    console.error('[Verify] Public verify error:', err);
    return res.status(500).json({ valid: false, message: 'Internal server error' });
  }
});

export default router;

