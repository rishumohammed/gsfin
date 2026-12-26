import express from 'express';
import { pool } from '../db/connection.js';
import { authenticateJWT, authorizeRoles } from '../middleware/auth.js';
import { CertificateService } from '../services/certificate.service.js';
import { QrService } from '../services/qr.service.js';
import { resolveCertificationMetadataForTitle } from './verify.routes.js';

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

  // 1. Multi-tenant assignment-based certificates (no cross-table string collation joins)
  try {
    const [rows] = await pool.query(
      `SELECT
        c.id,
        COALESCE(c.cert_number, c.id) AS certificate_number,
        c.issued_at AS award_date,
        COALESCE(c.status, 'active') AS status,
        c.qualification_number AS cert_qual_number,
        c.qualification_subtitle AS cert_qual_subtitle,
        c.cpd_points AS cert_cpd_points,
        c.certificate_accent_color AS cert_accent_color,
        COALESCE(c.achievement, 'DISTINCTION') AS achievement,
        s.name AS student_name,
        ea.exam_id,
        e.name AS exam_name,
        e.qualification_number AS exam_qual_number,
        e.qualification_subtitle AS exam_qual_subtitle,
        e.cpd_points AS exam_cpd_points,
        e.certificate_accent_color AS exam_accent_color
      FROM certificates c
      JOIN exam_assignments ea ON c.assignment_id = ea.id
      JOIN students s ON ea.student_id = s.id
      LEFT JOIN exams e ON ea.exam_id = e.id
      WHERE LOWER(s.email) = ?
      ORDER BY c.issued_at DESC`,
      [email]
    );
    for (const r of rows) {
      const title = r.exam_name || r.exam_id || 'GSFIN Certification';
      const matched = await resolveCertificationMetadataForTitle(title);
      results.push({
        id: r.id,
        certificate_number: r.certificate_number,
        award_date: r.award_date,
        status: r.status,
        qualification_number: matched?.qualification_number || r.exam_qual_number || r.cert_qual_number || 'GBIA7301/3',
        qualification_subtitle: matched?.qualification_subtitle || r.exam_qual_subtitle || r.cert_qual_subtitle || '',
        cpd_points: matched?.cpd_points ?? r.exam_cpd_points ?? r.cert_cpd_points ?? 18,
        accent_color: matched?.certificate_accent_color || r.exam_accent_color || r.cert_accent_color || null,
        achievement: r.achievement,
        student_name: r.student_name,
        qualification_title: matched?.qual_name || title,
        source: 'assignment',
      });
    }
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
        c.qualification_number AS cert_qual_number,
        c.qualification_subtitle AS cert_qual_subtitle,
        c.cpd_points AS cert_cpd_points,
        c.certificate_accent_color AS cert_accent_color,
        COALESCE(c.achievement, 'PASS') AS achievement,
        c.candidate_name AS student_name,
        pe.name AS qualification_title,
        pe.qualification_number AS pe_qual_number,
        pe.qualification_subtitle AS pe_qual_subtitle,
        pe.cpd_points AS pe_cpd_points,
        pe.certificate_accent_color AS pe_accent_color
      FROM public_exam_issued_certificates c
      JOIN public_exams pe ON c.exam_id = pe.id
      WHERE LOWER(c.candidate_email) = ?
      ORDER BY c.created_at DESC`,
      [email]
    );
    for (const p of pubRows) {
      const matched = await resolveCertificationMetadataForTitle(p.qualification_title);
      results.push({
        id: p.id,
        certificate_number: p.certificate_number,
        award_date: p.award_date,
        status: p.status,
        qualification_number: p.pe_qual_number || matched?.qualification_number || p.cert_qual_number || 'GBIA7301/3',
        qualification_subtitle: p.pe_qual_subtitle || matched?.qualification_subtitle || p.cert_qual_subtitle || '',
        cpd_points: p.pe_cpd_points ?? matched?.cpd_points ?? p.cert_cpd_points ?? 18,
        accent_color: p.pe_accent_color || matched?.certificate_accent_color || p.cert_accent_color || null,
        achievement: p.achievement,
        student_name: p.student_name,
        qualification_title: p.qualification_title,
        source: 'public_exam',
      });
    }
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

