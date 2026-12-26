import express from 'express';
import rateLimit from 'express-rate-limit';
import { pool } from '../db/connection.js';
import { CertificateService } from '../services/certificate.service.js';
import { ensureLegacyCertificatesTable } from '../services/legacy-certificates.service.js';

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

async function resolveCertificationMetadataForTitle(rawTitle) {
  const titleLower = String(rawTitle || '').toLowerCase().trim();
  const titleNorm = titleLower.replace(/[^a-z0-9]/g, '');
  if (!titleNorm) return null;

  try {
    const [catalogRows] = await pool.query(`
      SELECT
        q.name AS qual_name,
        q.slug AS qual_slug,
        COALESCE(pe.qualification_number, q.qualification_number) AS qualification_number,
        COALESCE(pe.cpd_points, q.cpd_points, 18) AS cpd_points,
        COALESCE(pe.certificate_accent_color, q.certificate_accent_color) AS certificate_accent_color
      FROM qualifications q
      LEFT JOIN public_exams pe ON pe.qualification_id = q.id AND pe.deleted_at IS NULL
      WHERE q.deleted_at IS NULL
    `);

    const [publicExamRows] = await pool.query(`
      SELECT
        pe.name AS qual_name,
        pe.slug AS qual_slug,
        pe.qualification_number,
        COALESCE(pe.cpd_points, 18) AS cpd_points,
        pe.certificate_accent_color
      FROM public_exams pe
      WHERE pe.deleted_at IS NULL
    `);

    const [examRows] = await pool.query(`
      SELECT
        e.name AS qual_name,
        e.id AS qual_slug,
        e.qualification_number,
        COALESCE(e.cpd_points, 18) AS cpd_points,
        e.certificate_accent_color
      FROM exams e
      WHERE e.status = 'active'
    `);

    const candidates = [...catalogRows, ...publicExamRows, ...examRows];

    // 1. Direct or normalized substring match (prefer longest matching name)
    let bestMatch = null;
    let bestScore = 0;
    for (const row of candidates) {
      const nName = String(row.qual_name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const nSlug = String(row.qual_slug || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (nName && (titleNorm === nName || titleNorm.includes(nName) || nName.includes(titleNorm))) {
        const score = nName.length + (titleNorm === nName ? 100 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestMatch = row;
        }
      } else if (nSlug && titleNorm.includes(nSlug)) {
        const score = nSlug.length;
        if (score > bestScore) {
          bestScore = score;
          bestMatch = row;
        }
      }
    }
    if (bestMatch) return bestMatch;

    // 2. Ordered keyword match for legacy title variations (e.g. "GMP & GHP", "HACCP", "FSSC 22000")
    const keywordGroups = [
      ['fssc22000', 'fssc'],
      ['iso22000', '22000', 'fsms'],
      ['17025'],
      ['haccp'],
      ['brcgs', 'brc'],
      ['gmp', 'ghp'],
      ['halal'],
      ['microbiology', 'micro'],
      ['foodtechnology', 'technology'],
      ['foodsafety'],
    ];

    for (const group of keywordGroups) {
      if (group.some((kw) => titleNorm.includes(kw))) {
        const found = candidates.find((row) => {
          const rn = String(row.qual_name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          const rs = String(row.qual_slug || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          return group.some((kw) => rn.includes(kw) || rs.includes(kw));
        });
        if (found) return found;
      }
    }
  } catch (err) {
    console.warn('[Verify] Certification metadata match warning:', err.message);
  }
  return null;
}

  // 3. Check legacy_certificates
  try {
    await ensureLegacyCertificatesTable();
    const [legRows] = await pool.query(
      `SELECT
        certificate_id AS certificate_number,
        COALESCE(status, 'active') AS status,
        COALESCE(issued_at, created_at) AS award_date,
        qualification_number,
        cpd_points,
        certificate_accent_color,
        CASE WHEN score IS NOT NULL AND score <> '' THEN score ELSE 'PASS' END AS achievement,
        student_name,
        qualification AS qualification_title
      FROM legacy_certificates
      WHERE certificate_id = ?
      LIMIT 1`,
      [code]
    );
    if (legRows.length > 0) {
      const leg = legRows[0];
      const matched = await resolveCertificationMetadataForTitle(leg.qualification_title);
      return {
        certificate_number: leg.certificate_number,
        status: leg.status,
        award_date: leg.award_date,
        qualification_number: leg.qualification_number || matched?.qualification_number || 'GBIA7301/3',
        qualification_subtitle: '',
        cpd_points: leg.cpd_points ?? matched?.cpd_points ?? 18,
        accent_color: leg.certificate_accent_color || matched?.certificate_accent_color || null,
        achievement: leg.achievement,
        student_name: leg.student_name,
        qualification_title: leg.qualification_title,
      };
    }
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

