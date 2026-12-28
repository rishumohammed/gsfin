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

export async function resolveCertificationMetadataForTitle(rawTitle) {
  const titleLower = String(rawTitle || '').toLowerCase().trim();
  const titleNorm = titleLower.replace(/[^a-z0-9]/g, '');
  if (!titleNorm) return null;

  try {
    // Query each table independently to avoid cross-table MySQL collation mismatches
    let qualRows = [];
    let publicExamRows = [];
    let examRows = [];

    try {
      const [rows] = await pool.query(`
        SELECT id, name AS qual_name, slug AS qual_slug, subtitle AS qualification_subtitle,
               qualification_number, COALESCE(cpd_points, 18) AS cpd_points, certificate_accent_color
        FROM qualifications
        WHERE deleted_at IS NULL
      `);
      qualRows = rows;
    } catch (_) {}

    try {
      const [rows] = await pool.query(`
        SELECT id, qualification_id, name AS qual_name, slug AS qual_slug, qualification_subtitle,
               qualification_number, COALESCE(cpd_points, 18) AS cpd_points, certificate_accent_color
        FROM public_exams
        WHERE deleted_at IS NULL
      `);
      publicExamRows = rows;
    } catch (_) {}

    try {
      const [rows] = await pool.query(`
        SELECT id AS qual_slug, name AS qual_name, qualification_subtitle,
               qualification_number, COALESCE(cpd_points, 18) AS cpd_points, certificate_accent_color
        FROM exams
        WHERE status = 'active'
      `);
      examRows = rows;
    } catch (_) {}

    const peByQualId = new Map();
    for (const pe of publicExamRows) {
      if (pe.qualification_id) peByQualId.set(String(pe.qualification_id), pe);
    }

    const mergedQuals = qualRows.map((q) => {
      const pe = peByQualId.get(String(q.id));
      return {
        qual_name: pe?.qual_name || q.qual_name,
        qual_slug: pe?.qual_slug || q.qual_slug,
        qualification_subtitle: pe?.qualification_subtitle || q.qualification_subtitle || '',
        qualification_number: pe?.qualification_number || q.qualification_number || null,
        cpd_points: pe?.cpd_points ?? q.cpd_points ?? 18,
        certificate_accent_color: pe?.certificate_accent_color || q.certificate_accent_color || null,
      };
    });

    const candidates = [...publicExamRows, ...mergedQuals, ...examRows];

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

async function lookupCertificateByNumber(code) {
  // 1. Check multi-tenant certificates table (no cross-table string collation joins)
  try {
    const [rows] = await pool.query(
      `SELECT
        COALESCE(c.cert_number, c.id) AS certificate_number,
        COALESCE(c.status, 'active') AS status,
        c.issued_at AS award_date,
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
      WHERE c.cert_number = ? OR c.id = ?
      LIMIT 1`,
      [code, code]
    );
    if (rows.length > 0) {
      const r = rows[0];
      const title = r.exam_name || r.exam_id || 'GSFIN Certification';
      const matched = await resolveCertificationMetadataForTitle(title);
      return {
        certificate_number: r.certificate_number,
        status: r.status,
        award_date: r.award_date,
        qualification_number: matched?.qualification_number || r.exam_qual_number || r.cert_qual_number || 'GBIA7301/3',
        qualification_subtitle: matched?.qualification_subtitle || r.exam_qual_subtitle || r.cert_qual_subtitle || '',
        cpd_points: matched?.cpd_points ?? r.exam_cpd_points ?? r.cert_cpd_points ?? 18,
        accent_color: matched?.certificate_accent_color || r.exam_accent_color || r.cert_accent_color || null,
        achievement: r.achievement,
        student_name: r.student_name,
        qualification_title: matched?.qual_name || title,
      };
    }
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
      WHERE c.certificate_number = ?
      LIMIT 1`,
      [code]
    );
    if (pubRows.length > 0) {
      const p = pubRows[0];
      const matched = await resolveCertificationMetadataForTitle(p.qualification_title);
      return {
        certificate_number: p.certificate_number,
        status: p.status,
        award_date: p.award_date,
        qualification_number: p.pe_qual_number || matched?.qualification_number || p.cert_qual_number || 'GBIA7301/3',
        qualification_subtitle: p.pe_qual_subtitle || matched?.qualification_subtitle || p.cert_qual_subtitle || '',
        cpd_points: p.pe_cpd_points ?? matched?.cpd_points ?? p.cert_cpd_points ?? 18,
        accent_color: p.pe_accent_color || matched?.certificate_accent_color || p.cert_accent_color || null,
        achievement: p.achievement,
        student_name: p.student_name,
        qualification_title: p.qualification_title,
      };
    }
  } catch (err) {
    console.warn('[Verify] public_exam_issued_certificates lookup warning:', err.message);
  }

  // 3. Check legacy_certificates
  try {
    await ensureLegacyCertificatesTable();
    const [legRows] = await pool.query(
      `SELECT
        certificate_id AS certificate_number,
        COALESCE(status, 'active') AS status,
        COALESCE(DATE_FORMAT(issued_at, '%Y-%m-%d'), created_at) AS award_date,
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

